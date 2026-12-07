---
name: bifang-package-rust-mcp
description: 为确认的原生系统构建并核对 Rust stdio MCP 发布二进制，适用于从标签或 Git 提交交付本地 MCP 服务。
---

# 打包 Rust stdio MCP

先确认构建源码、原生宿主的系统和架构，然后依据 [打包表单](references/package-form.json) 选择目标。

Harness 使用 Cargo release 构建该项目的 MCP 二进制，从当次编译报告中确认实际制品，收集后在副本上运行 `--version`。真实交付还需用选定 MCP 客户端运行收集的文件，核对工具发现与调用。交付时给出实际二进制、Harness 清单、版本及已验证的宿主。
