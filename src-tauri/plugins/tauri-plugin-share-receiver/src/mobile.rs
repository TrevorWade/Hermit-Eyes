use std::sync::{Arc, Mutex};

use serde::de::DeserializeOwned;
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::plugin::{PluginApi, PluginHandle};
use tauri::{AppHandle, Emitter, Runtime};

use crate::models::{PendingSharesResponse, SharedItem};
use crate::{merge_pending_shares, ShareBuffer};

#[derive(Serialize)]
struct RegisterListenerPayload {
    event: &'static str,
    handler: Channel<InvokeResponseBody>,
}

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<ShareReceiver<R>> {
    #[cfg(target_os = "android")]
    {
        let handle =
            api.register_android_plugin("com.hermiteyes.sharereceiver", "ShareReceiverPlugin")?;

        let buffer = Arc::new(Mutex::new(ShareBuffer::new()));
        let emitter = app.clone();
        let listener_buffer = Arc::clone(&buffer);
        let channel = Channel::new(move |body| {
            if let InvokeResponseBody::Json(json) = body {
                if let Ok(item) = serde_json::from_str::<SharedItem>(&json) {
                    let live_item = {
                        let mut guard = listener_buffer
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        guard.push(item).err()
                    };
                    if let Some(live_item) = live_item {
                        let _ = emitter.emit("share-receiver://received", live_item);
                    }
                }
            }
            Ok(())
        });

        let listener_handle = handle.clone();
        tauri::async_runtime::spawn(async move {
            if let Err(err) = listener_handle
                .run_mobile_plugin_async::<serde_json::Value>(
                    "registerListener",
                    RegisterListenerPayload {
                        event: "share-receiver://received",
                        handler: channel,
                    },
                )
                .await
            {
                eprintln!("[share-receiver] failed to register listener: {err}");
            }
        });

        Ok(ShareReceiver { handle, buffer })
    }

    #[cfg(target_os = "ios")]
    {
        let _ = (app, api);
        Err(crate::Error::UnsupportedPlatform)
    }
}

pub struct ShareReceiver<R: Runtime> {
    handle: PluginHandle<R>,
    buffer: Arc<Mutex<ShareBuffer>>,
}

impl<R: Runtime> ShareReceiver<R> {
    pub async fn get_pending_shares(&self) -> crate::Result<Vec<SharedItem>> {
        let resp: PendingSharesResponse = self
            .handle
            .run_mobile_plugin_async("getPendingShares", ())
            .await?;
        let buffered = {
            let mut guard = self
                .buffer
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.mark_ready_and_drain()
        };
        Ok(merge_pending_shares(resp.items, buffered))
    }
}
