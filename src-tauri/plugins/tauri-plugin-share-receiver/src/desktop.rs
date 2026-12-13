use serde::de::DeserializeOwned;
use tauri::{plugin::PluginApi, AppHandle, Runtime};

use crate::models::SharedItem;

pub fn init<R: Runtime, C: DeserializeOwned>(
    app: &AppHandle<R>,
    _api: PluginApi<R, C>,
) -> crate::Result<ShareReceiver<R>> {
    Ok(ShareReceiver(app.clone()))
}

pub struct ShareReceiver<R: Runtime>(#[allow(dead_code)] AppHandle<R>);

impl<R: Runtime> ShareReceiver<R> {
    pub async fn get_pending_shares(&self) -> crate::Result<Vec<SharedItem>> {
        Ok(Vec::new())
    }
}
