# bifang-skills-for-mcp

本规则适用于 Rust stdio MCP 能力包源码。

- 每轮改源码前同步实际远端主线。获准后按当前 Harness 源码仓规则提交和推送。
- 辅助脚本仅使用 Node.js 标准库。Rust 项目沿用设备的共享 Cargo 输出路径。
- 修改后验证受影响的模板、真实 stdio 协议和打包入口。
