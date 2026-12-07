# Rust stdio MCP 接口与验证基线

## 新项目默认实现

- 复用共享 Rust Core。中性 `status` 工具调用 `scaffold_status`，初始化前保留这一只读结果。工具实现放在单独的 Cargo 二进制成员。
- 使用官方 `rmcp` 的 `server`、`macros` 和 `transport-io` 特性，以及 Tokio current-thread runtime。服务由本地客户端启动，标准输出用于 JSON-RPC，诊断使用标准错误。 [官方 SDK](https://github.com/modelcontextprotocol/rust-sdk)
- 当前模板声明 `rmcp 3.12.1`、`serde 1.0.229` 和 `serde_json 1.0.154` 兼容下界。Tokio 由共用 Cargo 工作区声明。现有项目通过 `rust.dependency-review` 核对 registry、最小特性和实际工具链。 [rmcp 3.12.1](https://crates.io/crates/rmcp/3.12.1)
- 宿主以绝对路径启动二进制并留空参数。关闭 stdin 应使服务退出。HTTP 传输须按项目明确的部署和授权需求设计。 [MCP 传输规范](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports)

## 工具契约

记录目标宿主、工具名与场景、输入与输出 schema、core 用例、错误标识，以及会触达的文件、网络或进程。涉及写入或执行时，确认在真实执行边界落实授权，并验证超时、取消、重试和部分结果。

输入结构不合法时，在调用 core 前返回错误。值域、跨字段关系、业务权限和资源状态由 core 判断。工具输出使用结构化字段，复用业务错误标识。保留协议 stdout 的纯净性，把诊断写入 stderr 并去除敏感数据。

## 验收

生成工程的 `cargo test --workspace` 会启动实际二进制，核对握手、工具列表和 schema、工具结果、额外参数拒绝以及 stdin 关闭。发布前在目标客户端重复实际使用路径，并记录经过验证的系统、架构与工具链。
