import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { probeStdio } from '../.agents/skills/desktop-add-mcp-adapter/references/stdio-smoke.mjs';

const childSource = `
import { writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const mode = process.argv[2];
const serverInfo = { name: 'smoke-test', version: 'v1.0.0' };
const capabilities = { tools: {} };
if (mode === 'banner') process.stdout.write('unexpected banner\\n');
for await (const line of createInterface({ input: process.stdin })) {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) continue;
  const response = { jsonrpc: '2.0', id };
  if (method === 'initialize') {
    response.result = { protocolVersion: params.protocolVersion, serverInfo, capabilities };
  } else if (method === 'server/discover') {
    response.result = {
      supportedVersions: [params._meta['io.modelcontextprotocol/protocolVersion']],
      capabilities,
      _meta: { 'io.modelcontextprotocol/serverInfo': serverInfo },
    };
  } else if (method === 'tools/list') {
    response.result = { tools: [{ name: 'lookup', inputSchema: { type: 'object' }, annotations: { readOnlyHint: mode !== 'write' } }] };
  } else if (method === 'tools/call' && params.name === 'lookup') {
    writeFileSync('tool-invoked', params.arguments.name);
    response.result = { structuredContent: { name: params.arguments.name } };
  } else {
    response.error = { code: -32602, message: 'Unknown tool' };
  }
  process.stdout.write(JSON.stringify(response) + '\\n');
}
`;

function fixture(t, mode) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'bifang-stdio-smoke-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const child = path.join(root, 'server.mjs');
  writeFileSync(child, childSource);
  writeFileSync(path.join(root, 'mcp-smoke.json'), JSON.stringify({
    schemaVersion: 1, protocols: ['2025-11-25', '2026-07-28'], serverArgs: [child, mode],
    tool: { name: 'lookup', arguments: { name: 'demo' }, expectedStructuredContent: { name: 'demo' } },
  }));
  return root;
}

test('validates both protocols, product-specific inputs, error, version and EOF', async t => {
  const root = fixture(t, 'read');
  const { status, checks } = await probeStdio(process.execPath, root, { expectedVersion: '1.0.0' });
  assert.equal(status, 'passed');
  assert.deepEqual(checks.map(({ protocol, tool }) => [protocol, tool]), [
    ['2025-11-25', 'lookup'], ['2026-07-28', 'lookup'],
  ]);
});

test('rejects a conflicting write declaration before calling the tool', async t => {
  const root = fixture(t, 'write');
  await assert.rejects(probeStdio(process.execPath, root), /写入或破坏性行为/u);
  assert.equal(existsSync(path.join(root, 'tool-invoked')), false);
});

test('rejects stdout banners before attempting a product call', async t => {
  const root = fixture(t, 'banner');
  await assert.rejects(probeStdio(process.execPath, root), /非 JSON-RPC 文本/u);
  assert.equal(existsSync(path.join(root, 'tool-invoked')), false);
});
