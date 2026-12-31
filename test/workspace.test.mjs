import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { detect } from '../.agents/skills/desktop-add-mcp-adapter/scripts/workspace.mjs';

const entry = fileURLToPath(new URL('../scaffold.mjs', import.meta.url));

test('creates a flat single-crate MCP workspace without generating a _core crate', t => {
  const parent = fs.mkdtempSync(path.join(os.tmpdir(), 'bifang-mcp-scaffold-'));
  t.after(() => fs.rmSync(parent, { recursive: true, force: true }));
  const root = path.join(parent, 'demo_tool');
  const run = (...args) => spawnSync(process.execPath, [entry, ...args], { encoding: 'utf8', timeout: 45_000 });
  const created = run('create', root, 'demo_tool');
  assert.equal(created.status, 0, created.error?.message ?? created.stderr);
  const report = JSON.parse(created.stdout);
  assert.equal(report.member, '.');
  assert.equal(report.binary, 'demo_tool_mcp');
  assert.equal(report.rustCore, undefined);
  assert.equal(report.unit.includeFrameworkCore, undefined);
  assert.deepEqual(report.unit.args, ['test', '--manifest-path', 'Cargo.toml', '-p', 'demo_tool_mcp']);
  assert.equal(report.workspace.development.find(route => route.default).id, 'mcp-version');
  assert.equal(fs.existsSync(path.join(root, 'demo_tool_core')), false);
  assert.deepEqual(JSON.parse(run('check', root, 'demo_tool').stdout), report);
});

test('adoption detects flat single-crate and legacy nested MCP workspaces', () => {
  const base = {
    technologies: new Set(['Rust']),
    cargoFacts: { projectId: 'demo_tool', interfaces: ['mcp'], platforms: ['macos'] },
  };
  const nested = { mark: file => ['Cargo.toml', 'demo_tool_mcp/Cargo.toml'].includes(file) };
  assert.deepEqual(detect({ ...base, directory: 'demo_tool_mcp', files: nested }),
    { selection: ['mcp.adapter'], targets: ['macos'] });
  assert.equal(detect({ ...base, directory: '.', files: nested }), null);

  const flat = { mark: file => file === 'Cargo.toml' };
  assert.deepEqual(detect({ ...base, directory: '.', files: flat }),
    { selection: ['mcp.adapter'], targets: ['macos'] });
});
