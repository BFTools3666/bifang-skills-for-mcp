//! Read-only product tool with a permission and time boundary.

use std::{error::Error, time::Duration};

use rmcp::{
    ErrorData, RoleServer, ServerHandler, ServiceExt,
    handler::server::{tool::schema_for_type, wrapper::Parameters},
    model::{CallToolResult, Implementation, ServerCapabilities, ServerConfig},
    schemars::{self, JsonSchema},
    service::RequestContext,
    tool, tool_handler, tool_router,
    transport::stdio,
};
use serde::{Deserialize, Serialize};

const LOOKUP_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Deserialize, JsonSchema)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct ReadNote {
    /// The note ID within the viewer's permitted collection.
    note_id: String,
}

/// Stable failure codes, layered with `.` like the service error codes.
#[derive(Serialize, JsonSchema)]
enum NoteError {
    #[serde(rename = "note.forbidden")]
    Forbidden,
    #[serde(rename = "note.notFound")]
    NotFound,
    #[serde(rename = "note.timedOut")]
    TimedOut,
    #[serde(rename = "note.cancelled")]
    Cancelled,
}

#[derive(Serialize, JsonSchema)]
#[serde(tag = "kind", rename_all = "snake_case")]
enum NoteResult {
    Found { title: &'static str },
    Failed { code: NoteError },
}

struct NoteCatalog {
    // Set by the host's application configuration. A tool call cannot grant access.
    permitted_prefix: &'static str,
}

impl NoteCatalog {
    async fn read(&self, id: &str) -> Result<&'static str, NoteError> {
        if !id.starts_with(self.permitted_prefix) {
            return Err(NoteError::Forbidden);
        }
        // Replace this in-memory lookup with the product's shared Core operation.
        match id {
            "demo/welcome" => Ok("Welcome"),
            _ => Err(NoteError::NotFound),
        }
    }
}

struct NoteServer {
    catalog: NoteCatalog,
}

#[tool_router]
impl NoteServer {
    #[tool(
        name = "read_note",
        description = "Read the title of a note within the permitted collection.",
        output_schema = schema_for_type::<NoteResult>(),
        annotations(read_only_hint = true, destructive_hint = false, idempotent_hint = true)
    )]
    async fn read_note(
        &self,
        Parameters(request): Parameters<ReadNote>,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResult, ErrorData> {
        let result = tokio::select! {
            biased;
            _ = context.ct.cancelled() => Err(NoteError::Cancelled),
            outcome = tokio::time::timeout(LOOKUP_TIMEOUT, self.catalog.read(&request.note_id)) => {
                outcome.unwrap_or(Err(NoteError::TimedOut))
            }
        };
        let response = match result {
            Ok(title) => NoteResult::Found { title },
            Err(code) => NoteResult::Failed { code },
        };
        let value = serde_json::to_value(&response)
            .map_err(|_| ErrorData::internal_error("could not serialize note result", None))?;
        Ok(match response {
            NoteResult::Found { .. } => CallToolResult::structured(value),
            NoteResult::Failed { .. } => CallToolResult::structured_error(value),
        })
    }
}

#[tool_handler]
impl ServerHandler for NoteServer {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build()).with_server_info(
            Implementation::new("product-tool-example", env!("CARGO_PKG_VERSION")),
        )
    }
}

#[tokio::main(flavor = "current_thread")]
async fn main() -> Result<(), Box<dyn Error>> {
    NoteServer {
        catalog: NoteCatalog {
            permitted_prefix: "demo/",
        },
    }
    .serve(stdio())
    .await?
    .waiting()
    .await?;
    Ok(())
}
