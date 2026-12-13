#[cfg(desktop)]
mod desktop;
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
        rust_version_note: "Tauri v2 + rustls + hermitstream + intake".to_string(),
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

    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            eprintln!("[HermitDesktop] single-instance args: {args:?}");
            desktop::focus_main_window(app);
        }));
    }

    builder = builder
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_share_receiver::init());

    #[cfg(desktop)]
    {
        builder = builder.plugin(desktop::init_global_shortcut());
    }

    builder
        .setup(|app| {
            #[cfg(desktop)]
            desktop::setup_desktop(app);
            Ok(())
        })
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

#[cfg(test)]
mod tests {
    #[test]
    fn share_receiver_plugin_types_roundtrip() {
        let item = tauri_plugin_share_receiver::SharedItem {
            id: "share-1".to_string(),
            raw_text: "Check out https://www.tiktok.com/t/ZP812345/".to_string(),
            extracted_url: Some("https://www.tiktok.com/t/ZP812345/".to_string()),
            mime_type: "text/plain".to_string(),
            source: "cold_start".to_string(),
            received_at_ms: 1734050000000,
        };
        let json = serde_json::to_string(&item).unwrap();
        let decoded: tauri_plugin_share_receiver::SharedItem =
            serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, item);
    }
}
