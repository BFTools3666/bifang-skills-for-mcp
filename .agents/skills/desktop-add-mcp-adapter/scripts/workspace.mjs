import fs from 'node:fs';
import path from 'node:path';

const assets = new URL('../assets/', import.meta.url);
const platforms = ['macos', 'windows', 'linux'];
export const nativePlatform = { darwin: 'macos', win32: 'windows', linux: 'linux' }[process.platform];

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

// The shared Rust initializer writes these two single-line arrays.
function addToArray(source, key, value) {
  const pattern = new RegExp('^(' + key + ' = )\\[([^\\]\\r\\n]*)\\]$', 'mu');
  if (!pattern.test(source)) throw new Error('共享 Cargo 工作区缺少 ' + key);
  return source.replace(pattern, (_, prefix, entries) =>
    prefix + '[' + [entries.trim(), JSON.stringify(value)].filter(Boolean).join(', ') + ']');
}

export async function initialize({ root, identity, options, skillResource }) {
  validateOptions({ identity, options });
  const { projectId } = identity;
  const shared = await sharedWorkspace(skillResource);
  const file = path.join(root, 'Cargo.toml');
  if (!fs.lstatSync(file, { throwIfNoEntry: false })) shared.initialize({ root, identity });
  const member = projectId + '_mcp';
  const state = shared.workspace(root);
  if (state.facts['project-id'] !== projectId || state.facts.interfaces.includes('mcp')) {
    throw new Error('MCP 只能初始化到对应的共享核心，且同一项目只登记一次');
  }
  let manifest = addToArray(fs.readFileSync(file, 'utf8'), 'members', member);
  manifest = addToArray(manifest, 'interfaces', 'mcp');
  const dependencies = fs.readFileSync(new URL('workspace-dependencies.toml', assets), 'utf8').trimEnd();
  for (const dependency of dependencies.split('\n')) {
    const name = dependency.split(' = ', 1)[0];
    if (!new RegExp('^' + name + ' = ', 'mu').test(manifest)) {
      manifest = manifest.replace(/^\[workspace\.dependencies\]$/mu, table => table + '\n' + dependency);
    }
  }
  fs.mkdirSync(path.join(root, member));
  for (const relative of ['Cargo.toml', 'src/main.rs', 'tests/stdio.rs']) {
    const target = path.join(root, member, relative);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, fs.readFileSync(new URL('mcp-crate/' + relative, assets), 'utf8')
      .replaceAll('example_tool', projectId), { flag: 'wx' });
  }
  fs.writeFileSync(file, manifest);
  return { member };
}

export async function mcpWorkspace(root, skillResource) {
  const shared = await sharedWorkspace(skillResource);
  const { facts, members, core } = shared.workspace(root);
  const name = facts['project-id'] + '_mcp';
  const member = members.find(pkg => pkg.name === name);
  if (!facts.interfaces.includes('mcp') || !member?.targets.some(target => target.name === name && target.kind.includes('bin')) ||
      !member.dependencies.some(dependency => dependency.name === 'rmcp' && dependency.kind === null) ||
      !member.dependencies.some(dependency => dependency.name === core.name && dependency.kind === null)) {
    throw new Error('项目缺少匹配的 Rust stdio MCP 成员、rmcp 或共享核心依赖');
  }
  return { facts, member, core, manifestPath: path.relative(root, member.manifest_path).split(path.sep).join('/') };
}

export async function check({ root, skillResource }) {
  const { facts, member, core, manifestPath } = await mcpWorkspace(root, skillResource);
  const manifest = ['--manifest-path', manifestPath];
  return {
    status: 'structure-verified',
    member: member.name,
    platforms: facts['target-platforms'],
    unit: { cwd: '.', command: 'cargo', args: ['test', ...manifest, '-p', member.name, '-p', core.name], reporter: 'cargo',
      cargo: { manifestPath, buildDirectory: '.' } },
    workspace: { technologies: ['Rust', 'MCP'], development: [
      { id: 'mcp-version', cwd: '.', command: 'cargo', args: ['run', ...manifest, '--bin', member.name, '--', '--version'] },
    ] },
  };
}

export async function version(context) {
  return (await sharedWorkspace(context.skillResource)).version(context);
}

export async function renderVersion(context) {
  return (await sharedWorkspace(context.skillResource)).renderVersion(context);
}

export function detect({ directory, technologies, cargoFacts, files }) {
  if (!technologies.has('Rust') || !cargoFacts.interfaces.includes('mcp') || !cargoFacts.projectId) return null;
  const member = path.posix.join(directory, cargoFacts.projectId + '_mcp');
  const manifest = files.readText(path.posix.join(member, 'Cargo.toml'));
  const source = files.mark(path.posix.join(member, 'src/main.rs'));
  const detected = manifest && /^rmcp\.workspace\s*=\s*true\b/mu.test(manifest) && source;
  return {
    selection: ['mcp.adapter'],
    targets: cargoFacts.platforms,
    ...(!detected ? { reason: '需要已登记的 stdio MCP 成员及其 rmcp 依赖' } : {}),
  };
}
