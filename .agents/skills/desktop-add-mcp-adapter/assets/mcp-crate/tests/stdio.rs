//! 验证真实服务进程的 MCP stdio 生命周期。

use std::{error::Error, process::Stdio, time::Duration};

use serde_json::{Value, json};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
    time::timeout,
};

const EXECUTABLE: &str = env!("CARGO_BIN_EXE_example_tool_mcp");

fn request(id: u32, method: &str, params: Value) -> Value {
    json!({"jsonrpc": "2.0", "id": id, "method": method, "params": params})
}

#[tokio::test]
async fn lists_and_calls_status_over_stdio() -> Result<(), Box<dyn Error>> {
    let mut process = Command::new(EXECUTABLE)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .kill_on_drop(true)
        .spawn()?;
    let mut input = process.stdin.take().expect("server stdin must be piped");
    let mut output = BufReader::new(process.stdout.take().expect("server stdout must be piped"));

    timeout(Duration::from_secs(10), async {
        let mut line = String::new();
        for (message, id) in [
            (
                request(
                    1,
                    "initialize",
                    json!({
                        "protocolVersion": "2025-11-25",
                        "capabilities": {},
                        "clientInfo": {"name": "stdio-test", "version": "1"}
                    }),
                ),
                Some(1),
            ),
            (
                json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
                None,
            ),
            (request(2, "tools/list", json!({})), Some(2)),
            (
                request(3, "tools/call", json!({"name": "status", "arguments": {}})),
                Some(3),
            ),
            (
                request(
                    4,
                    "tools/call",
                    json!({"name": "status", "arguments": {"unexpected": true}}),
                ),
                Some(4),
            ),
        ] {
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
                    assert_eq!(result["protocolVersion"], "2025-11-25", "{response}");
                    assert_eq!(
                        result["serverInfo"]["name"],
                        env!("CARGO_PKG_NAME"),
                        "{response}"
                    );
                    assert_eq!(
                        result["serverInfo"]["version"],
                        env!("CARGO_PKG_VERSION"),
                        "{response}"
                    );
                }
                2 => {
                    assert_eq!(
                        result["tools"].as_array().map(Vec::len),
                        Some(1),
                        "{response}"
                    );
                    let tool = &result["tools"][0];
                    assert_eq!(tool["name"], "status", "{response}");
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
