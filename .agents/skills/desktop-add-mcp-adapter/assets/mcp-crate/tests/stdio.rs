//! 验证真实服务进程的 MCP stdio 生命周期。

use std::{error::Error, process::Stdio, time::Duration};

use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    time::timeout,
};

const EXECUTABLE: &str = env!("CARGO_BIN_EXE_example_tool_mcp_bin");
const LEGACY: &str = "2025-11-25";
const MODERN: &str = "2026-07-28";

enum Protocol {
    Legacy,
    Modern,
}

fn request(id: u32, method: &str, params: Value) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})
}

#[tokio::test]
async fn legacy_client_lists_and_calls_status() -> Result<(), Box<dyn Error>> {
    lists_and_calls_status(Protocol::Legacy).await
}

#[tokio::test]
async fn modern_client_lists_and_calls_status() -> Result<(), Box<dyn Error>> {
    lists_and_calls_status(Protocol::Modern).await
}

async fn lists_and_calls_status(protocol: Protocol) -> Result<(), Box<dyn Error>> {
    let mut process = Command::new(EXECUTABLE)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .kill_on_drop(true)
        .spawn()?;
    let mut input = process.stdin.take().expect("server stdin must be piped");
    let mut output = BufReader::new(process.stdout.take().expect("server stdout must be piped"));

    let client = json!({"name": "stdio-test", "version": "1"});
    let modern = matches!(protocol, Protocol::Modern);
    let modern_meta = json!({
        "io.modelcontextprotocol/protocolVersion": MODERN,
        "io.modelcontextprotocol/clientInfo": client,
        "io.modelcontextprotocol/clientCapabilities": {},
    });
    let init = if modern {
        request(1, "server/discover", json!({"_meta": modern_meta}))
    } else {
        request(
            1,
            "initialize",
            json!({
                "protocolVersion": LEGACY,
                "capabilities": {},
                "clientInfo": client,
            }),
        )
    };
    let mut list = json!({});
    let mut call = json!({"name": "status", "arguments": {}});
    let mut invalid = json!({"name": "status", "arguments": {"unexpected": true}});
    if modern {
        for params in [&mut list, &mut call, &mut invalid] {
            params["_meta"] = modern_meta.clone();
        }
    }
    timeout(Duration::from_secs(10), async {
        let mut line = String::new();
        let mut messages = vec![(init, Some(1))];
        if !modern {
            messages.push((
                json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
                None,
            ));
        }
        messages.extend([
            (request(2, "tools/list", list), Some(2)),
            (request(3, "tools/call", call), Some(3)),
            (request(4, "tools/call", invalid), Some(4)),
        ]);
        for (message, id) in messages {
            input.write_all(format!("{message}\n").as_bytes()).await?;
            input.flush().await?;
            let Some(id) = id else { continue };
            line.clear();
            assert_ne!(output.read_line(&mut line).await?, 0, "EOF for {message}");
            let response: Value = serde_json::from_str(&line)?;
            assert_eq!(response["jsonrpc"], "2.0", "{response}");
            assert_eq!(response["id"], id, "{response}");

            let result = &response["result"];
            match id {
                1 => {
                    let server = if modern {
                        assert!(
                            result["supportedVersions"]
                                .as_array()
                                .is_some_and(|versions| versions
                                    .iter()
                                    .any(|version| version == MODERN)),
                            "{response}"
                        );
                        &result["_meta"]["io.modelcontextprotocol/serverInfo"]
                    } else {
                        assert_eq!(result["protocolVersion"], LEGACY, "{response}");
                        &result["serverInfo"]
                    };
                    assert_eq!(server["name"], "example_tool_mcp_bin", "{response}");
                    assert_eq!(server["version"], env!("CARGO_PKG_VERSION"), "{response}");
                }
                2 => {
                    let tool = result["tools"]
                        .as_array()
                        .and_then(|tools| tools.iter().find(|tool| tool["name"] == "status"))
                        .expect("tool list must include status");
                    assert_eq!(tool["annotations"]["readOnlyHint"], true, "{response}");
                    assert_eq!(
                        tool["inputSchema"]["additionalProperties"], false,
                        "{response}"
                    );
                    assert_eq!(
                        tool["outputSchema"]["properties"]["initialized"]["type"], "boolean",
                        "{response}"
                    );
                }
                3 => assert_eq!(
                    result["structuredContent"],
                    json!({
                        "initialized": true,
                        "product_definition_required": true
                    }),
                    "{response}"
                ),
                4 => assert!(
                    response["error"].is_object() || result["isError"] == true,
                    "{response}"
                ),
                _ => unreachable!("only initialize, list, call and invalid call are sent"),
            }
        }
        drop(input);
        line.clear();
        assert_eq!(
            output.read_line(&mut line).await?,
            0,
            "unexpected output: {line}"
        );
        assert!(process.wait().await?.success(), "server failed after EOF");
        Ok::<(), Box<dyn Error>>(())
    })
    .await??;

    Ok(())
}

#[tokio::test]
async fn exits_cleanly_if_stdin_closes_before_initialize() -> Result<(), Box<dyn Error>> {
    let output = timeout(
        Duration::from_secs(10),
        Command::new(EXECUTABLE)
            .stdin(Stdio::null())
            .kill_on_drop(true)
            .output(),
    )
    .await??;
    assert!(output.status.success(), "{output:?}");
    assert!(output.stdout.is_empty(), "{output:?}");
    Ok(())
}
