---
name: desktop-add-mcp-adapter
description: 创建或开发复用 Rust Core 的本地 stdio MCP 服务，定义工具契约并验证宿主进程与真实协议交互。
---

# 开发 Rust stdio MCP

先读 [MCP 接口与验证基线](references/mcp-baseline.md)，确认目标宿主及已批准的工具范围。新项目使用 Harness 选取 `mcp.adapter`，复用 `rust.core` 和 `rust.dependency-review`。已有项目沿用其核心、工具链和公开二进制名称。

1. 定义稳定的工具名、用途、输入和输出 schema。一个工具调用一个 core 用例。输入结构、协议错误和结果映射由适配器处理。业务值域、权限、状态与重试由 core 处理。
2. 使用项目既定 SDK，并使 stdio 生命周期由客户端管理。诊断写 stderr。工具注解用于描述行为，实际授权在执行边界落实。
3. 运行生成工程的 Cargo 测试，并在确认的客户端启动实际二进制。核对工具发现、成功结果、无效输入和 stdin 关闭后的退出。修改有副作用的工具时验证授权和取消行为。

交付工具到核心用例的映射、验收命令及实际运行的宿主。
