//! 将 stdio MCP 工具请求转给共享核心。

use std::{env, error::Error, process::ExitCode};

use rmcp::{
    Json, ServerHandler, ServiceExt,
    handler::server::wrapper::Parameters,
    model::{Implementation, ServerCapabilities, ServerConfig},
    schemars::{self, JsonSchema},
    service::ServerInitializeError,
    tool, tool_handler, tool_router,
    transport::stdio,
};
use serde::{Deserialize, Serialize};

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields)]
struct StatusRequest {}

#[derive(Serialize, JsonSchema)]
#[serde(rename_all = "camelCase")]
struct StatusResponse {
    initialized: bool,
    product_definition_required: bool,
}

#[derive(Clone)]
struct ScaffoldServer;

#[tool_router]
impl ScaffoldServer {
    #[tool(
        name = "status",
        description = "Read the scaffold status.",
        annotations(
            read_only_hint = true,
            destructive_hint = false,
            idempotent_hint = true,
            open_world_hint = false
        )
    )]
    async fn status(&self, Parameters(_): Parameters<StatusRequest>) -> Json<StatusResponse> {
        let status = example_tool_core::scaffold_status().await;
        Json(StatusResponse {
            initialized: status.initialized,
            product_definition_required: status.product_definition_required,
        })
    }
}

#[tool_handler]
impl ServerHandler for ScaffoldServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build()).with_server_info(
            Implementation::new(env!("CARGO_BIN_NAME"), env!("CARGO_PKG_VERSION")),
        )
    }
}

async fn serve() -> Result<(), Box<dyn Error>> {
    match ScaffoldServer.serve(stdio()).await {
        Ok(server) => server.waiting().await.map(|_| ()).map_err(Into::into),
        Err(ServerInitializeError::ConnectionClosed(_)) => Ok(()),
        Err(error) => Err(error.into()),
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> ExitCode {
    let mut args = env::args_os().skip(1);
    match (args.next().as_deref(), args.next()) {
        (Some(flag), None) if flag == "--version" => {
            println!("{} v{}", env!("CARGO_BIN_NAME"), env!("CARGO_PKG_VERSION"));
            ExitCode::SUCCESS
        }
        (None, None) => match serve().await {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("MCP stdio: {error}");
                ExitCode::FAILURE
            }
        },
        _ => {
            eprintln!("Usage: {} [--version]", env!("CARGO_BIN_NAME"));
            ExitCode::FAILURE
        }
    }
}
