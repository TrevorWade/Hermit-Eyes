pub mod models;

#[cfg(desktop)]
mod desktop;
#[cfg(mobile)]
mod mobile;

use std::collections::{HashSet, VecDeque};

use tauri::{
    plugin::{Builder, TauriPlugin},
    AppHandle, Manager, Runtime,
};

pub use models::{PendingSharesResponse, SharedItem};

pub const MAX_BUFFERED_SHARES: usize = 32;

/// Bounded warm-start share buffer that holds items until JS invokes `get_pending_shares`.
#[derive(Debug, Default)]
pub struct ShareBuffer {
    items: VecDeque<SharedItem>,
    js_ready: bool,
}

impl ShareBuffer {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn should_emit_live(&self) -> bool {
        self.js_ready
    }

    /// Buffers `item` while JS is not yet ready, dropping the oldest entry past `MAX_BUFFERED_SHARES`.
    /// Returns `Err(item)` once JS is ready so the caller can emit it immediately.
    pub fn push(&mut self, item: SharedItem) -> std::result::Result<(), SharedItem> {
        if self.js_ready {
            return Err(item);
        }
        if self.items.len() >= MAX_BUFFERED_SHARES {
            self.items.pop_front();
        }
        self.items.push_back(item);
        Ok(())
    }

    /// Marks JS as ready for live emissions and drains buffered items in FIFO order.
    pub fn mark_ready_and_drain(&mut self) -> Vec<SharedItem> {
        self.js_ready = true;
        self.items.drain(..).collect()
    }
}

/// Combines drained Kotlin-queued shares and Rust-buffered shares in FIFO order without duplicate IDs.
pub fn merge_pending_shares(
    kotlin_items: Vec<SharedItem>,
    buffered_items: Vec<SharedItem>,
) -> Vec<SharedItem> {
    let mut seen = HashSet::with_capacity(kotlin_items.len() + buffered_items.len());
    let mut combined = Vec::with_capacity(kotlin_items.len() + buffered_items.len());
    for item in kotlin_items.into_iter().chain(buffered_items) {
        if seen.insert(item.id.clone()) {
            combined.push(item);
        }
    }
    combined
}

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

    fn make_item(id: &str) -> SharedItem {
        SharedItem {
            id: id.to_string(),
            raw_text: format!("https://example.com/{id}"),
            extracted_url: Some(format!("https://example.com/{id}")),
            mime_type: "text/plain".to_string(),
            source: "warm_start".to_string(),
            received_at_ms: 1_734_050_000_000,
        }
    }

    #[test]
    fn share_buffer_buffers_fifo_until_ready() {
        let mut buf = ShareBuffer::new();
        assert!(!buf.should_emit_live());
        assert_eq!(buf.push(make_item("share-1")), Ok(()));
        assert_eq!(buf.push(make_item("share-2")), Ok(()));
        assert_eq!(buf.push(make_item("share-3")), Ok(()));

        let drained = buf.mark_ready_and_drain();
        let ids: Vec<&str> = drained.iter().map(|item| item.id.as_str()).collect();
        assert_eq!(ids, vec!["share-1", "share-2", "share-3"]);
        assert!(buf.mark_ready_and_drain().is_empty());
    }

    #[test]
    fn share_buffer_caps_at_32_dropping_oldest() {
        let mut buf = ShareBuffer::new();
        for i in 0..35 {
            assert_eq!(buf.push(make_item(&format!("share-{i}"))), Ok(()));
        }

        let drained = buf.mark_ready_and_drain();
        assert_eq!(drained.len(), 32);
        assert_eq!(drained.first().map(|i| i.id.as_str()), Some("share-3"));
        assert_eq!(drained.last().map(|i| i.id.as_str()), Some("share-34"));
    }

    #[test]
    fn share_buffer_emits_live_after_ready() {
        let mut buf = ShareBuffer::new();
        let _ = buf.mark_ready_and_drain();
        assert!(buf.should_emit_live());

        let item = make_item("live-1");
        assert_eq!(buf.push(item.clone()), Err(item));
    }

    #[test]
    fn merge_pending_shares_deduplicates_preserving_order() {
        let kotlin = vec![make_item("a"), make_item("b")];
        let buffered = vec![make_item("b"), make_item("c")];
        let merged = merge_pending_shares(kotlin, buffered);
        let ids: Vec<&str> = merged.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(ids, vec!["a", "b", "c"]);
    }
}
