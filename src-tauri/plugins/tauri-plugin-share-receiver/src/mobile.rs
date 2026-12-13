use serde::de::DeserializeOwned;
use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::plugin::{PluginApi, PluginHandle};
use tauri::{AppHandle, Emitter, Runtime};

use crate::models::{PendingSharesResponse, SharedItem};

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
    let handle = api.register_android_plugin("com.hermiteyes.sharereceiver", "ShareReceiverPlugin")?;
    #[cfg(target_os = "ios")]
    let handle = return Err(crate::Error::UnsupportedPlatform);

    let emitter = app.clone();
    let channel = Channel::new(move |body| {
        if let InvokeResponseBody::Json(json) = body {
            if let Ok(item) = serde_json::from_str::<SharedItem>(&json) {
                let _ = emitter.emit("share-receiver://received", item);
            }
        }
        Ok(())
    });

    let listener_handle = handle.clone();
    tauri::async_runtime::spawn(async move {
        let _ = listener_handle
            .run_mobile_plugin_async::<serde_json::Value>(
                "registerListener",
                RegisterListenerPayload {
                    event: "share-receiver://received",
                    handler: channel,
                },
            )
            .await;
    });

    Ok(ShareReceiver(handle))
}

pub struct ShareReceiver<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> ShareReceiver<R> {
    pub async fn get_pending_shares(&self) -> crate::Result<Vec<SharedItem>> {
        let resp: PendingSharesResponse = self
            .0
            .run_mobile_plugin_async("getPendingShares", ())
            .await?;
        Ok(resp.items)
    }
}
