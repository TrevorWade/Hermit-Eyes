use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct SharedItem {
    pub id: String,
    pub raw_text: String,
    pub extracted_url: Option<String>,
    pub mime_type: String,
    pub source: String,
    pub received_at_ms: i64,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct PendingSharesResponse {
    #[serde(default)]
    pub items: Vec<SharedItem>,
}
