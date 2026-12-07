import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { mcpWorkspace, nativePlatform } from '../../desktop-add-mcp-adapter/scripts/workspace.mjs';
import { probeStdio } from '../../desktop-add-mcp-adapter/references/stdio-smoke.mjs';

const nativeArch = { arm64: 'aarch64', x64: 'x86_64', ia32: 'i686' }[process.arch];
const triplePlatform = { macos: 'darwin', windows: 'windows', linux: 'linux' }[nativePlatform];

export async function packageTargets(context) {
  const { targetPlatforms } = await mcpWorkspace(context.root, context.skillResource, context.rustAdapterBinding);
  return nativeArch && nativePlatform && targetPlatforms.includes(nativePlatform) ? ['mcp-' + nativePlatform] : [];
}

export async function ship({ root, target, skillResource, rustAdapterBinding }) {
  if (!nativePlatform || target !== 'mcp-' + nativePlatform) {
    throw new Error('MCP 打包需要与目标系统匹配的原生宿主');
  }
  const { member, binary, targetPlatforms, manifestPath } = await mcpWorkspace(root, skillResource, rustAdapterBinding);
  if (!targetPlatforms.includes(nativePlatform)) throw new Error('项目未启用 MCP 打包目标：' + target);
  const { assertDependencyLocks } = await import(skillResource('rust.dependency-review', 'scripts/project_lock_policy.mjs').href);
  const { policy } = assertDependencyLocks(root, { rustTestManifests: [manifestPath] });
  const { resolveCargoDeviceTarget } = await import(skillResource('rust.core', 'scripts/cargo_device_config.mjs').href);
  const artifactRoot = resolveCargoDeviceTarget({ projectRoot: root, manifestPath, buildDirectory: '.' });
  const rustc = spawnSync('rustc', ['-vV'], { cwd: root, encoding: 'utf8', timeout: 30_000 });
  const triple = /^host: ([a-z0-9_-]+)$/mu.exec(rustc.stdout ?? '')?.[1];
  if (rustc.status !== 0 || !triple) throw new Error('无法识别当前 Rust 原生目标：' + (rustc.error?.message ?? rustc.stderr));
  const [arch, ...tripleParts] = triple.split('-');
  if (arch !== nativeArch || !tripleParts.includes(triplePlatform)) {
    throw new Error('Rust 原生目标与本机系统或架构不一致：' + triple);
  }
  const args = ['build', '--release', '--manifest-path', manifestPath, '--target', triple,
    '--package', member.name, '--bin', binary, '--message-format=json'];
  if (policy === 'tracked') args.push('--locked');
  return { target, triple, artifactRoot, command: 'cargo', cwd: root, args,
    cargo: { manifestPath, buildDirectory: '.' }, binary, packageId: member.id, adoptedBinary: Boolean(rustAdapterBinding) };
}

export function collectArtifacts({ route, stdout }) {
  const expected = path.join(fs.realpathSync(route.artifactRoot), route.triple, 'release',
    route.binary + (process.platform === 'win32' ? '.exe' : ''));
  for (const line of stdout.split(/\r?\n/u)) {
    if (!line.startsWith('{')) continue;
    const message = JSON.parse(line);
    if (message.reason === 'compiler-artifact' && message.package_id === route.packageId &&
        message.target.name === route.binary && message.target.kind.includes('bin') &&
        message.executable && fs.realpathSync(message.executable) === expected && fs.lstatSync(expected).isFile()) {
      return [expected];
    }
  }
  throw new Error('Cargo 未报告本次 MCP 原生可执行文件：' + expected);
}

export async function verifyArtifacts({ root, route, identity, artifacts }) {
  if (artifacts.length !== 1) throw new Error('预期 MCP 原生二进制制品一份');
  const version = String(identity.version).replace(/^v/u, '');
  if (route.adoptedBinary) {
    const stdio = await probeStdio(artifacts[0], root ?? route.cwd, { expectedVersion: version });
    return { version, triple: route.triple, stdio };
  }
  const result = spawnSync(artifacts[0], ['--version'], { encoding: 'utf8', timeout: 10_000 });
  const expected = route.binary + ' v' + version;
  const actual = result.stdout?.trim();
  if (result.status !== 0 || actual !== expected || result.stderr?.trim()) {
    const detail = result.error?.message || result.stderr?.trim() || actual || `退出状态 ${result.status}`;
    throw new Error('MCP 归档制品预期版本 ' + expected + '，实际结果：' + detail);
  }
  return { version: actual, triple: route.triple, stdio: await probeStdio(artifacts[0], root ?? route.cwd, { expectedVersion: version }) };
}
