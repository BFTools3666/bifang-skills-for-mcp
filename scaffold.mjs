#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { check, initialize, nativePlatform, validateOptions } from './.agents/skills/desktop-add-mcp-adapter/scripts/workspace.mjs';

try {
  const { positionals: [action, suppliedRoot, projectId, ...extra], values } = parseArgs({
    allowPositionals: true, options: { 'rust-core': { type: 'string' } },
  });
  if (!['create', 'check'].includes(action) || !suppliedRoot || !projectId || extra.length) {
    throw new Error('用法：node scaffold.mjs create|check <项目目录> <项目ID> [--rust-core <共用 Rust 能力包目录>]');
  }
  const sibling = fileURLToPath(new URL('../bifang-skills-for-rust/', import.meta.url));
  const rustCore = path.resolve(values['rust-core'] ?? sibling, '.agents/skills/bifang-rust-core');
  const skillResource = (id, relative) => {
    if (id !== 'rust.core') throw new Error('未知能力：' + id);
    return pathToFileURL(path.join(rustCore, relative));
  };
  const requested = path.resolve(suppliedRoot);
  const root = path.join(fs.realpathSync(path.dirname(requested)), path.basename(requested));
  let result;
  if (action === 'create') {
    const identity = { projectId, targetPlatforms: [nativePlatform] };
    validateOptions({ identity });
    if (fs.lstatSync(root, { throwIfNoEntry: false })) throw new Error('创建目标已存在：' + root);
    // Prepare the whole scaffold before making it visible at the requested path.
    const staging = fs.mkdtempSync(path.join(path.dirname(root), '.mcp-scaffold-'));
    try {
      await initialize({ root: staging, identity, skillResource });
      result = await check({ root: staging, skillResource });
      if (fs.lstatSync(root, { throwIfNoEntry: false })) throw new Error('创建目标已存在：' + root);
      fs.renameSync(staging, root);
    } catch (error) {
      fs.rmSync(staging, { recursive: true, force: true });
      throw error;
    }
  } else {
    result = await check({ root, skillResource });
  }
  if (result.member !== projectId + '_mcp') throw new Error('项目 ID 与现有 MCP 成员不一致');
  process.stdout.write(JSON.stringify({ root, ...result }, null, 2) + '\n');
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
