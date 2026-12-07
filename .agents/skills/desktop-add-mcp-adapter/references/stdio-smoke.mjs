import { spawn } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const legacy = '2025-11-25';
const modern = '2026-07-28';
const versions = [legacy, modern];
const clientInfo = { name: 'bifang-stdio-smoke', version: '1.0.0' };
const maxStdout = 1024 * 1024;
const timeoutMs = 10_000;
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function requireCheck(condition, message) {
  if (!condition) throw new Error(message);
}

function readPlan(root) {
  const file = path.join(root, 'mcp-smoke.json');
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat) return undefined;
  requireCheck(stat.isFile() && stat.size <= 64 * 1024, 'mcp-smoke.json 必须为不超过 64 KiB 的普通文件');
  const plan = JSON.parse(readFileSync(file, 'utf8'));
  requireCheck(object(plan) && plan.schemaVersion === 1 &&
    Object.keys(plan).every(key => ['schemaVersion', 'protocols', 'serverArgs', 'tool'].includes(key)),
    'mcp-smoke.json 格式无效');
  requireCheck(Array.isArray(plan.protocols) && plan.protocols.length > 0 &&
    new Set(plan.protocols).size === plan.protocols.length && plan.protocols.every(version => versions.includes(version)),
    'mcp-smoke.json 的 protocols 须为支持版本的非空去重数组');
  requireCheck(plan.serverArgs === undefined || (Array.isArray(plan.serverArgs) &&
    plan.serverArgs.every(argument => typeof argument === 'string' && !argument.includes('\0'))),
    'mcp-smoke.json 的 serverArgs 须为字符串数组');
  const tool = plan.tool;
  requireCheck(object(tool) && typeof tool.name === 'string' && /^[A-Za-z0-9_.-]{1,128}$/u.test(tool.name) &&
    object(tool.arguments) && Object.keys(tool).every(key => ['name', 'arguments', 'expectedStructuredContent'].includes(key)),
    'mcp-smoke.json 须声明安全工具名与参数对象');
  return plan;
}

export function stdioArguments(root) {
  return readPlan(root)?.serverArgs ?? [];
}

function stopped(message) {
  const error = new Error(message);
  error.processStopped = true;
  return error;
}

async function withServer(binary, args, root, exercise) {
  const child = spawn(binary, args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let stdout = Buffer.alloc(0);
  let stdoutBytes = 0;
  let pending;
  let failure;
  let nextId = 1;

  function killServer() {
    child.kill('SIGKILL');
    child.stdin.destroy();
    child.stdout.destroy();
    child.stderr.destroy();
  }

  function fail(error) {
    failure ??= error;
    pending?.reject(failure);
    pending = undefined;
    killServer();
  }

  const timer = setTimeout(() => fail(stopped('MCP stdio 验收超时')), timeoutMs);
  const closed = new Promise(resolve => child.once('close', (code, signal) => {
    clearTimeout(timer);
    if (stdout.length) fail(new Error('MCP stdout 最后一行缺少换行符'));
    if (pending) fail(stopped('MCP 进程在响应 ' + pending.method + ' 前结束'));
    resolve({ code, signal });
  }));
  child.once('error', () => fail(new Error('无法启动 MCP 归档或开发二进制')));
  child.stdin.on('error', () => fail(stopped('MCP 进程提前关闭 stdin')));
  child.stdout.on('error', () => fail(new Error('无法读取 MCP stdout')));
  child.stderr.resume();
  child.stdout.on('data', chunk => {
    if (failure) return;
    try {
      stdoutBytes += chunk.length;
      requireCheck(stdoutBytes <= maxStdout, 'MCP stdout 超出验收读取上限');
      stdout = Buffer.concat([stdout, chunk]);
      for (let newline = stdout.indexOf(10); newline >= 0; newline = stdout.indexOf(10)) {
        const line = stdout.subarray(0, newline);
        stdout = stdout.subarray(newline + 1);
        let message;
        try { message = JSON.parse(decoder.decode(line)); }
        catch { throw new Error('MCP stdout 包含非 JSON-RPC 文本'); }
        requireCheck(object(message) && message.jsonrpc === '2.0', 'MCP stdout 的 JSON-RPC 帧无效');
        if (typeof message.method === 'string' && !('id' in message)) continue;
        requireCheck(pending && message.id === pending.id && (('error' in message) !== ('result' in message)),
          'MCP stdout 包含未请求或无效的 JSON-RPC 响应');
        const response = pending;
        pending = undefined;
        response.resolve(message);
      }
    } catch (error) {
      fail(error);
    }
  });

  function notify(method, params) {
    if (failure) throw failure;
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
  }

  function request(method, params) {
    if (failure) throw failure;
    const id = nextId++;
    return new Promise((resolve, reject) => {
      pending = { id, method, resolve, reject };
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });
  }

  try {
    const evidence = await exercise(request, notify);
    child.stdin.end();
    const { code, signal } = await closed;
    if (failure) throw failure;
    requireCheck(code === 0 && signal === null, 'MCP 进程未在 stdin 关闭后正常退出');
    return evidence;
  } catch (error) {
    killServer();
    await closed;
    throw error;
  }
}

async function listTools(request, params) {
  const tools = [];
  const cursors = new Set();
  let cursor;
  do {
    const { result } = await request('tools/list', { ...params, ...(cursor === undefined ? {} : { cursor }) });
    requireCheck(Array.isArray(result?.tools) && result.tools.every(tool => typeof tool?.name === 'string' && object(tool.inputSchema)),
      'MCP tools/list 未返回有效工具 schema');
    tools.push(...result.tools);
    cursor = result.nextCursor;
    if (cursor !== undefined) {
      requireCheck(typeof cursor === 'string' && !cursors.has(cursor), 'MCP tools/list 返回无效或重复游标');
      cursors.add(cursor);
    }
  } while (cursor !== undefined);
  return tools;
}

async function exercise(request, notify, protocol, plan, expectedVersion) {
  let params = {};
  let negotiated = protocol;
  let capabilities;
  let serverInfo;
  if (protocol === modern) {
    params = { _meta: {
      'io.modelcontextprotocol/protocolVersion': modern,
      'io.modelcontextprotocol/clientInfo': clientInfo,
      'io.modelcontextprotocol/clientCapabilities': {},
    } };
    const response = await request('server/discover', params);
    if (!plan && response.error?.code === -32601) return { protocol, status: 'unavailable' };
    const { result } = response;
    requireCheck(Array.isArray(result?.supportedVersions) && result.supportedVersions.includes(modern), 'MCP 未通告现代协议');
    capabilities = result.capabilities;
    serverInfo = result._meta?.['io.modelcontextprotocol/serverInfo'];
  } else {
    const response = await request('initialize', { protocolVersion: legacy, clientInfo, capabilities: {} });
    if (!plan && response.error?.code === -32601) return { protocol, status: 'unavailable' };
    const { result } = response;
    negotiated = result?.protocolVersion;
    requireCheck(negotiated === legacy || (!plan && /^\d{4}-\d{2}-\d{2}$/u.test(negotiated) && negotiated < legacy),
      'MCP legacy 握手未返回预期版本');
    capabilities = result.capabilities;
    serverInfo = result.serverInfo;
    notify('notifications/initialized');
  }

  requireCheck(object(capabilities), 'MCP 未通告有效服务能力');
  requireCheck(typeof serverInfo?.name === 'string' && typeof serverInfo.version === 'string', 'MCP 未通告服务标识和版本');
  if (expectedVersion !== undefined) requireCheck(serverInfo.version.replace(/^v/u, '') === expectedVersion,
    'MCP 协议返回的服务版本与 Cargo 版本不一致');
  const evidence = { protocol, negotiated, version: serverInfo.version };
  if (!plan && !object(capabilities.tools)) return { ...evidence, status: 'discovered' };
  requireCheck(object(capabilities.tools), 'MCP 未通告 tools 能力');
  const tools = await listTools(request, params);
  if (!plan) return { ...evidence, status: 'discovered', tools: tools.length };

  const tool = plan.tool;
  const declared = tools.find(candidate => candidate.name === tool.name);
  requireCheck(declared, 'MCP 工具列表缺少验收配置声明的工具');
  requireCheck(declared.annotations?.readOnlyHint !== false && declared.annotations?.destructiveHint !== true,
    'MCP 声明的验收工具通告了写入或破坏性行为');
  const response = await request('tools/call', { ...params, name: tool.name, arguments: tool.arguments });
  const result = response.result;
  requireCheck(!response.error && object(result) && result.isError !== true &&
    (Array.isArray(result.content) || 'structuredContent' in result), 'MCP 声明的验收工具未成功返回');
  if ('expectedStructuredContent' in tool) requireCheck(isDeepStrictEqual(result.structuredContent, tool.expectedStructuredContent),
    'MCP 验收工具的结构化结果与声明不一致');

  let unknownTool = '_bifang_smoke_missing_tool';
  while (tools.some(candidate => candidate.name === unknownTool)) unknownTool += '_';
  const invalid = await request('tools/call', { ...params, name: unknownTool, arguments: {} });
  requireCheck(invalid.error?.code === -32602 || invalid.result?.isError === true, 'MCP 未按协议拒绝未知工具');
  return { ...evidence, status: 'passed', tools: tools.length, tool: tool.name };
}

export async function probeStdio(binary, root, { expectedVersion } = {}) {
  requireCheck(path.isAbsolute(binary), '请使用 MCP 二进制的绝对路径');
  const plan = readPlan(root);
  const checks = [];
  for (const protocol of plan?.protocols ?? versions) {
    try {
      checks.push(await withServer(binary, plan?.serverArgs ?? [], root,
        (request, notify) => exercise(request, notify, protocol, plan, expectedVersion)));
    } catch (error) {
      if (!plan && error.processStopped) {
        checks.push({ protocol, status: 'unavailable' });
      } else throw new Error(`${protocol} MCP stdio 验收失败：${error.message}`, { cause: error });
    }
  }
  if (!plan) requireCheck(checks.some(check => check.status === 'discovered'), '未能完成 MCP stdio 协议发现');
  return plan ? { status: 'passed', checks } : { status: 'incomplete', reason: '缺少 mcp-smoke.json，已验证协议发现，未调用产品工具', checks };
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const [, , binary, root = process.cwd(), ...extra] = process.argv;
  try {
    requireCheck(binary && extra.length === 0, '用法：node stdio-smoke.mjs <二进制绝对路径> [项目根]');
    process.stdout.write(JSON.stringify(await probeStdio(binary, path.resolve(root)), null, 2) + '\n');
  } catch (error) {
    process.stderr.write(error.message + '\n');
    process.exitCode = 1;
  }
}
