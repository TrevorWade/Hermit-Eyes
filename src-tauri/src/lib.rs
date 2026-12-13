pub mod models;
pub mod proxy;
pub mod resolver;

use serde::Serialize;
use tauri::State;

use crate::models::{ResolveDiagnostics, ResolvedMedia};
use crate::proxy::{handle_protocol_request, StreamProxyState, STREAM_SCHEME};
use crate::resolver::LinkResolver;

#[derive(Debug, Serialize)]
pub struct Phase0Health {
    pub app_name: String,
    pub target_os: String,
    pub target_arch: String,
    pub rust_version_note: String,
}

#[tauri::command]
fn phase0_health() -> Phase0Health {
    Phase0Health {
        app_name: "Hermit Eyes".to_string(),
        target_os: std::env::consts::OS.to_string(),
        target_arch: std::env::consts::ARCH.to_string(),
        rust_version_note: "Tauri v2 + rustls + hermitstream proxy".to_string(),
    }
}

#[tauri::command]
fn get_stream_proxy_url(token: String) -> String {
    StreamProxyState::proxy_url_for_token(&token)
}

#[tauri::command]
async fn resolve_url(
    raw_input: String,
    resolver: State<'_, LinkResolver>,
) -> Result<ResolvedMedia, String> {
    resolver
        .resolve_raw_input(&raw_input)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn re_resolve_media(
    id: String,
    resolver: State<'_, LinkResolver>,
) -> Result<ResolvedMedia, String> {
    resolver
        .re_resolve_by_id(&id)
        .await
        .map_err(|err| err.to_string())
}

#[tauri::command]
fn get_resolver_diagnostics(
    id: String,
    resolver: State<'_, LinkResolver>,
) -> Option<ResolveDiagnostics> {
    resolver.get_diagnostics(&id)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let proxy_state = StreamProxyState::new();
    let resolver_state = LinkResolver::new(proxy_state.clone());
    let protocol_proxy = proxy_state.clone();

    tauri::Builder::default()
        .manage(proxy_state)
        .manage(resolver_state)
        .register_asynchronous_uri_scheme_protocol(STREAM_SCHEME, move |_ctx, request, responder| {
            handle_protocol_request(protocol_proxy.clone(), request, responder);
        })
        .invoke_handler(tauri::generate_handler![
            phase0_health,
            get_stream_proxy_url,
            resolve_url,
            re_resolve_media,
            get_resolver_diagnostics
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
