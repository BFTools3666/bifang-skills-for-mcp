# Rust stdio MCP 接口与验证基线

## 新项目默认实现

- 默认采用单 Crate 扁平结构。中性 `status` 工具在本地返回初始化状态，不强制预先拆出 `_core`；仅当业务需要 Rust 实现且可能被其他程序或入口复用时再提取到共享领域库 `framework/`。
- 使用官方 `rmcp` 的 `server`、`macros` 和 `transport-io` 特性，以及 Tokio current-thread runtime。服务由本地客户端启动，标准输出用于 JSON-RPC，诊断使用标准错误。 [官方 SDK](https://github.com/modelcontextprotocol/rust-sdk)
- 当前模板声明 `rmcp 3.17.1`、`serde 1.0.230` 和 `serde_json 1.0.158` 兼容下界。Tokio 由共用 Cargo 工作区声明。现有项目通过 `rust.dependency-review` 核对 registry、最小特性和实际工具链。 [rmcp 3.17.1](https://crates.io/crates/rmcp/3.17.1)
- 宿主以绝对路径启动二进制。关闭 stdin 应使服务退出。HTTP 传输须按项目明确的部署和授权需求设计。 [MCP 传输规范](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports)

## 工具契约

记录目标宿主、工具名与场景、输入与输出 schema、core 用例、错误标识，以及会触达的文件、网络或进程。涉及写入或执行时，确认在真实执行边界落实授权，并验证超时、取消、重试和部分结果。

输入结构不合法时，在调用 core 前返回错误。值域、跨字段关系、业务权限和资源状态由 core 判断。工具输出使用结构化字段，复用业务错误标识。保留协议 stdout 的纯净性，把诊断写入 stderr 并去除敏感数据。

生成工程另附 `examples/product_tool.rs`。既有项目可从 [产品工具示例](product_tool.rs) 取得同一份代码。运行 `cargo run --example product_tool --manifest-path <MCP 成员 Cargo.toml>` 可从客户端试用只读 `read_note`。`noteId: "demo/welcome"` 返回标题，`"demo/missing"` 返回 `note.notFound`，`"private/welcome"` 返回 `note.forbidden`。业务失败写入 `structuredContent` 并设置 `isError`。参数类型不符时由 SDK 在调用业务代码前拒绝，并返回 `isError`。未知工具或消息格式无效时返回 JSON-RPC 错误。示例把授权置于实际读取边界，并让异步读取遵守请求取消和超时。真实写入应在提交前检查取消，记录已完成的结果，并根据业务语义判断是否允许重试。 [MCP 工具错误规范](https://modelcontextprotocol.io/specification/2026-07-28/server/tools#error-handling)

## 验收

生成工程的 `cargo test --workspace` 会启动实际二进制。测试覆盖 `2025-11-25` 的 `initialize` 和 `2026-07-28` 的 `server/discover`，核对工具列表和 schema、工具结果、额外参数拒绝以及 stdin 关闭。 [MCP 版本规范](https://modelcontextprotocol.io/docs/2026-07-28/learn/versioning)

开发时运行 `pnpm run dev <成员 ID> mcp-stdio` 启动服务，stdio 由客户端接管。也可运行 Cargo 构建并从 `compiler-artifact.executable` 取得实际绝对路径。如需验证归档制品，使用 Harness 清单里的副本绝对路径。宿主配置示例中的 `command` 为文件路径，路径包含空格时保留在同一个字符串中。

```json
{
  "mcpServers": {
    "demo-tool": {
      "command": "/absolute/path/demo_tool_mcp",
      "args": []
    }
  }
}
```

根据选定宿主的配置格式设置 `command`、`args` 和需要的环境变量。Windows 使用归档的 `.exe` 路径。凭据由宿主运行环境提供，项目配置只登记非敏感启动参数。在真实宿主看见工具列表并调用业务工具后，记录宿主版本、系统与架构。 [官方 Inspector](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector)

新项目根内的 `mcp-smoke.json` 声明用于自动验收的协议版本和一个已确认可安全重复执行的工具。发布前把示例 `status` 配置改为产品实际只读工具和固定验收参数。可选 `expectedStructuredContent` 按 JSON 值核对完整结构化结果，可选 `serverArgs` 同时供 `mcp-stdio` 和验收脚本运行服务。脚本还会验证未知工具被拒绝，并等候子进程在 stdin 关闭后正常退出。

```sh
node /absolute/path/stdio-smoke.mjs /absolute/path/demo_tool_mcp /absolute/path/project
```

已有服务缺少 `mcp-smoke.json` 时只做协议发现及工具列表核对，清单标记 `incomplete`，不会猜测可调用的产品工具。
