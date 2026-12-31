---
name: desktop-add-mcp-adapter
description: 创建或开发本地 stdio MCP 服务，定义工具契约并验证宿主进程与真实协议交互，按需提取共享 Rust Core。
---

# 开发 Rust stdio MCP

先读 [MCP 接口与验证基线](references/mcp-baseline.md)，确认目标宿主及已批准的工具范围。新项目使用 Harness 选取 `mcp.adapter`，默认采用单 Crate 扁平结构，不强制预先拆分 `_core`；仅当业务需要 Rust 实现且会被其他程序或入口复用时再提取共享领域库到 `framework/`。已有项目沿用其结构、工具链和公开二进制名称。

1. 定义稳定的工具名、用途、输入和输出 schema。一个工具调用一个明确用例。输入结构、协议错误和结果映射由适配器处理；仅当需要跨程序共享时再把值域、权限和状态规则抽到共享库。
2. 使用项目既定 SDK，并使 stdio 生命周期由客户端管理。诊断写 stderr。工具注解用于描述行为，实际授权在执行边界落实。
3. 用 [stdio 验收脚本](references/stdio-smoke.mjs)、生成工程的 Cargo 测试及确认的客户端核对实际二进制。产物的 `mcp-smoke.json` 声明允许执行的无副作用工具，覆盖所支持协议、工具发现、成功结果、错误和关闭 stdin 后退出。修改有副作用的工具时单独验证授权和取消行为。

交付工具到核心用例的映射、验收命令及实际运行的宿主。
