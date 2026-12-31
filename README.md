# bifang-skills-for-mcp

Rust MCP 能力包，用于生成由本地宿主通过 stdio 启动的工具服务。默认采用单 Crate 扁平结构，仅当需要多程序共享 Rust 业务时再提取共享领域库到 `framework/`。模板使用官方 Rust MCP SDK 和 Tokio，提供一个只读 `status` 工具用于验证接线。 [官方 Rust MCP SDK](https://github.com/modelcontextprotocol/rust-sdk)

- [MCP 适配器](.agents/skills/desktop-add-mcp-adapter/SKILL.md)负责创建、结构核对、接入检测、版本与工具契约。
- [原生二进制打包](.agents/skills/bifang-package-rust-mcp/SKILL.md)负责构建与验收。

同一产品同时提供 CLI 与 MCP 时，两端调用同一份领域库。 [CLI 与 MCP 共用领域库](https://github.com/BFTools3666/bifang-skills-for-cli/blob/main/.agents/skills/desktop-add-cli-adapter/references/cli-mcp-shared-core.md)

## 通过 Harness 使用

在已登记 `mcp` 能力包的 Harness 目录中运行以下命令。同步会自动拉取依赖。把返回的 `cache` 路径传给加载命令，并沿用到选定能力后的创建表单与项目创建。 [毕方 Harness](https://github.com/BFTools3666/bifang-harness)

```sh
node scripts/harness.mjs packs sync --pack mcp
node scripts/harness.mjs load --role developer --select mcp.adapter --cache-dir '<同步返回的 cache 路径>'
node scripts/harness.mjs form create --workspace-members --phase capabilities
```

创建时选择 `mcp.adapter`。Workspace 的 `mcp-version` 开发入口可快速构建并显示服务器版本。`pnpm run dev <成员 ID> mcp-stdio` 启动真实 stdio 服务，等待宿主发送协议消息。构建所选标签或提交时选择 `mcp.package` 和对应的原生目标，由 Harness 收集二进制和校验清单。使用同级检出的包联调时，传入 `--packs-dir` 指向它们的共同父目录。

自动接入既有项目时，Harness 优先识别 Cargo Workspace 的 `interfaces` 中登记的 `mcp` 成员，核对二进制及其 `rmcp`、共享 Core 依赖和版本。其他 Cargo 项目可按已有 rmcp stdio 二进制识别，沿用包名、公开二进制名和现有目录。候选需要明确选择时，用 `upgrade --adopt --adoption-bindings <映射 JSON>` 完成接入预览。

## 直接创建与验证

在本包目录执行。项目目录须为新目录，其父目录须已存在。同级的 `bifang-skills-for-rust` 是默认共用包，也可以传 `--rust-core <能力包目录>`。直接创建默认选用当前系统。

```sh
node scaffold.mjs create /absolute/path/demo_tool demo_tool
node scaffold.mjs check /absolute/path/demo_tool demo_tool
cd /absolute/path/demo_tool
cargo test --workspace
cargo build --release -p demo_tool_mcp --message-format=json
```

从 Cargo `compiler-artifact` 消息中匹配 `target.name` 为 `demo_tool_mcp` 且 `target.kind` 含 `bin` 的记录，读取 `executable` 绝对路径。Windows 使用对应 `.exe`。归档交付时用 Harness 清单里的副本路径。将该路径作为宿主的 stdio `command`，`args` 使用空数组。连接后列出工具并调用 `status`，返回 `initialized: true` 和 `productDefinitionRequired: true`。

用共用验收脚本验证开发二进制或归档副本。最后一个参数是含 `mcp-smoke.json` 的项目根，在该根目录运行时也可省略。 [宿主配置与产品验收](.agents/skills/desktop-add-mcp-adapter/references/mcp-baseline.md)

```sh
node /绝对路径/stdio-smoke.mjs /Cargo报告中的绝对路径/demo_tool_mcp /项目绝对路径/demo_tool
```
