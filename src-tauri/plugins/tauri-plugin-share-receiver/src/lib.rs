pub mod models;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

pub use models::{PendingSharesResponse, SharedItem};

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error(transparent)]
    Tauri(#[from] tauri::Error),
    #[cfg(mobile)]
    #[error(transparent)]
    PluginInvoke(#[from] tauri::plugin::mobile::PluginInvokeError),
    #[error("unsupported mobile platform")]
    UnsupportedPlatform,
}

pub type Result<T> = std::result::Result<T, Error>;

#[cfg(desktop)]
use desktop as platform_impl;
#[cfg(mobile)]
use mobile as platform_impl;

#[tauri::command]
async fn get_pending_shares<R: Runtime>(app: AppHandle<R>) -> std::result::Result<Vec<SharedItem>, String> {
    app.state::<platform_impl::ShareReceiver<R>>()
        .get_pending_shares()
        .await
        .map_err(|e| e.to_string())
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("share-receiver")
        .invoke_handler(tauri::generate_handler![get_pending_shares])
        .setup(|app, api| {
            let receiver = platform_impl::init(app, api)?;
            app.manage(receiver);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn serializes_shared_item_contract() {
        let item = SharedItem {
            id: "share-1".to_string(),
            raw_text: "Watch https://www.tiktok.com/t/ZP812345/".to_string(),
            extracted_url: Some("https://www.tiktok.com/t/ZP812345/".to_string()),
            mime_type: "text/plain".to_string(),
            source: "cold_start".to_string(),
            received_at_ms: 1734050000000,
        };
        let json = serde_json::to_string(&item).unwrap();
        let decoded: SharedItem = serde_json::from_str(&json).unwrap();
        assert_eq!(decoded, item);

        let resp_json = format!(r#"{{"items":[{json}]}}"#);
        let resp: PendingSharesResponse = serde_json::from_str(&resp_json).unwrap();
        assert_eq!(resp.items.len(), 1);
        assert_eq!(
            resp.items[0].extracted_url.as_deref(),
            Some("https://www.tiktok.com/t/ZP812345/")
        );
    }
}
