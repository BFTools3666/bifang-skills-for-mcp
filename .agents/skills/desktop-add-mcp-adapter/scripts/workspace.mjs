import fs from 'node:fs';
import path from 'node:path';
import { stdioArguments } from '../references/stdio-smoke.mjs';

const assets = new URL('../assets/', import.meta.url);
const platforms = ['macos', 'windows', 'linux'];
export const nativePlatform = { darwin: 'macos', win32: 'windows', linux: 'linux' }[process.platform];
const crateName = projectId => projectId.endsWith('_mcp') ? projectId : projectId + '_mcp';

export function sharedWorkspace(skillResource) {
  return import(skillResource('rust.core', 'scripts/workspace.mjs').href);
}

export function validateOptions({ identity, options = {} }) {
  const { projectId, targetPlatforms } = identity;
  if (typeof projectId !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/u.test(projectId)) {
    throw new Error('MCP 项目 ID 须以小写字母开头，最多 48 字符，仅含小写字母、数字和下划线');
  }
  if (!Array.isArray(targetPlatforms) || !targetPlatforms.length ||
      targetPlatforms.some(platform => !platforms.includes(platform)) ||
      new Set(targetPlatforms).size !== targetPlatforms.length) {
    throw new Error('MCP 目标须为去重的 macos、windows 或 linux');
  }
  if (Object.keys(options).length) throw new Error('Rust stdio MCP 没有额外的创建参数');
}

export async function initialize({ root, identity, options, skillResource }) {
  validateOptions({ identity, options });
  if (fs.readdirSync(root).length) throw new Error('MCP 初始化需要空项目目录');
  const { projectId, targetPlatforms } = identity;
  const packageName = crateName(projectId);
  for (const relative of ['Cargo.toml', 'src/main.rs', 'tests/stdio.rs']) {
    const target = path.join(root, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    let content = fs.readFileSync(new URL('mcp-crate/' + relative, assets), 'utf8')
      .replace(/example_tool_mcp_bin|example_tool_mcp|example_tool/gu, placeholder =>
        placeholder === 'example_tool' ? projectId : packageName);
    if (relative === 'Cargo.toml') {
      content = content.replace('target-platforms = []', 'target-platforms = ' + JSON.stringify(targetPlatforms));
    }
    fs.writeFileSync(target, content, { flag: 'wx' });
  }
  if (skillResource) {
    const ignore = new URL('assets/core-workspace/.gitignore', skillResource('rust.core', 'SKILL.md'));
    if (fs.lstatSync(ignore, { throwIfNoEntry: false })?.isFile()) {
      fs.copyFileSync(ignore, path.join(root, '.gitignore'), fs.constants.COPYFILE_EXCL);
    }
  }
  const examples = path.join(root, 'examples');
  fs.mkdirSync(examples);
  fs.copyFileSync(new URL('../references/product_tool.rs', import.meta.url), path.join(examples, 'product_tool.rs'),
    fs.constants.COPYFILE_EXCL);
  fs.copyFileSync(new URL('mcp-smoke.json', assets), path.join(root, 'mcp-smoke.json'), fs.constants.COPYFILE_EXCL);
  return { member: '.', packageName, binary: packageName };
}

export async function mcpWorkspace(root, skillResource, rustAdapterBinding) {
  if (rustAdapterBinding) {
    const { member, manifestPath, binary, targetPlatforms } = rustAdapterBinding;
    if (!member.dependencies.some(dependency => dependency.name === 'rmcp' && dependency.kind === null)) {
      throw new Error('所选 MCP 二进制的 Cargo 包缺少 rmcp 普通依赖');
    }
    return { member, manifestPath, binary, targetPlatforms };
  }
  const shared = await sharedWorkspace(skillResource);
  const { facts, members, core } = shared.workspace(root);
  const projectId = facts['project-id'];
  const expected = crateName(projectId);
  const member = members.find(pkg => pkg.name === expected) ?? members.find(pkg => pkg.name === projectId + '_mcp');
  const binaries = member?.targets.filter(target => target.kind.includes('bin') &&
    (target.name === member.name || target.name === expected || (projectId.endsWith('_mcp') && target.name === projectId)));
  if (!facts.interfaces.includes('mcp') || binaries?.length !== 1 ||
      !member.dependencies.some(dependency => dependency.name === 'rmcp' && dependency.kind === null)) {
    throw new Error('项目缺少匹配的 Rust stdio MCP 成员或 rmcp 依赖');
  }
  if (core) {
    if (!member.dependencies.some(dependency => dependency.name === core.name && dependency.kind === null)) {
      throw new Error('项目缺少共享核心依赖：' + core.name);
    }
    if (member.version !== core.version) throw new Error('MCP 成员的 Cargo 版本与共享核心不一致');
  }
  return { member, core, binary: binaries[0].name, targetPlatforms: facts['target-platforms'],
    manifestPath: path.relative(root, member.manifest_path).split(path.sep).join('/') };
}

export async function check({ root, skillResource, expectedProjectId, rustAdapterBinding }) {
  const { member, core, binary, targetPlatforms, manifestPath } = await mcpWorkspace(root, skillResource, rustAdapterBinding);
  if (expectedProjectId !== undefined && member.name !== crateName(expectedProjectId) && member.name !== expectedProjectId + '_mcp') {
    throw new Error('项目 ID 与现有 MCP 成员不一致');
  }
  const manifest = ['--manifest-path', manifestPath];
  const rustCore = core ? path.relative(root, path.dirname(core.manifest_path)).split(path.sep).join('/') : undefined;
  const launch = stdioArguments(root);
  const hasCoreLayout = Boolean(core) || !rustAdapterBinding;
  return {
    status: 'structure-verified',
    member: path.posix.dirname(manifestPath),
    binary,
    platforms: targetPlatforms,
    ...(rustCore ? { rustCore } : {}),
    unit: { cwd: '.', command: 'cargo', args: ['test', ...manifest, '-p', member.name, ...(core ? ['-p', core.name] : [])], reporter: 'cargo',
      cargo: { manifestPath, buildDirectory: '.' }, ...(rustCore ? { includeFrameworkCore: true } : {}) },
    workspace: { technologies: ['Rust', 'MCP'], development: [
      ...(hasCoreLayout ? [{ id: 'mcp-version', default: true, cwd: '.', command: 'cargo',
        args: ['run', ...manifest, '--bin', binary, '--', '--version'] }] : []),
      { id: 'mcp-stdio', cwd: '.', command: 'cargo', args: ['run', '--quiet', ...manifest, '--bin', binary,
        ...(launch.length ? ['--', ...launch] : [])] },
    ] },
  };
}

export async function version(context) {
  if (context.rustAdapterBinding) return context.rustAdapterBinding.member.version;
  return (await sharedWorkspace(context.skillResource)).version(context);
}

export async function renderVersion(context) {
  return (await sharedWorkspace(context.skillResource)).renderVersion(context);
}

export function detect({ directory, technologies, cargoFacts, files }) {
  if (!cargoFacts.projectId || !technologies.has('Rust') || !cargoFacts.interfaces.includes('mcp')) return null;
  if (directory === cargoFacts.projectId + '_mcp' && files.mark(path.posix.join(directory, 'Cargo.toml'))) {
    return { selection: ['mcp.adapter'], targets: cargoFacts.platforms };
  }
  if (directory === '.' && !files.mark(path.posix.join(cargoFacts.projectId + '_mcp', 'Cargo.toml')) &&
      files.mark('Cargo.toml')) {
    return { selection: ['mcp.adapter'], targets: cargoFacts.platforms };
  }
  return null;
}
