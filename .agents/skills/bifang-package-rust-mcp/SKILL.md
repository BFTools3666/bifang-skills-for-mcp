---
name: bifang-package-rust-mcp
description: 为确认的原生系统构建并核对 Rust stdio MCP 发布二进制，适用于从标签或 Git 提交交付本地 MCP 服务。
---

# 打包 Rust stdio MCP

先确认构建源码、原生宿主的系统和架构，然后依据 [打包表单](references/package-form.json) 选择目标。

Harness 使用 Cargo release 构建该项目的 MCP 二进制，从当次编译报告中确认实际制品，在副本上核对版本和 stdio 协议。使用项目根的 `mcp-smoke.json` 确认需要验证的协议及一个能安全重复执行的工具。旧项目缺少该文件时，清单记录协议发现并标记工具验收未完成。真实交付在选定的 MCP 客户端再次验证工具发现和调用。交付时给出实际二进制、Harness 清单、版本及经过验证的宿主。

归档副本的命令、客户端启动配置和真实工具调用步骤见 [MCP 接口与验证基线](../desktop-add-mcp-adapter/references/mcp-baseline.md#验收)。
