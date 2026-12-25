use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

use crate::db::Database;

pub const QUICK_ADD_SHORTCUT: &str = "Ctrl+Shift+H";

pub fn validate_shortcut(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Global shortcut cannot be empty".to_string());
    }
    trimmed
        .parse::<Shortcut>()
        .map(|_| trimmed.to_string())
        .map_err(|err| format!("Invalid global shortcut '{trimmed}': {err}"))
}

pub fn apply_shortcut(app: &AppHandle, old: Option<&str>, new_shortcut: &str) -> Result<(), String> {
    let validated = validate_shortcut(new_shortcut)?;
    if old.map(str::trim) == Some(validated.as_str()) {
        return Ok(());
    }

    let new_sc = validated
        .parse::<Shortcut>()
        .map_err(|err| format!("Invalid global shortcut '{validated}': {err}"))?;

    if let Some(old_raw) = old {
        if let Ok(old_sc) = old_raw.trim().parse::<Shortcut>() {
            if old_sc == new_sc {
                return Ok(());
            }
        }
    }

    app.global_shortcut()
        .register(new_sc)
        .map_err(|err| format!("Failed to register global shortcut '{validated}': {err}"))?;

    if let Some(old_raw) = old {
        let old_trimmed = old_raw.trim();
        if !old_trimmed.is_empty() {
            if let Ok(old_sc) = old_trimmed.parse::<Shortcut>() {
                if old_sc != new_sc {
                    if let Err(err) = app.global_shortcut().unregister(old_sc) {
                        tracing::warn!(
                            shortcut = old_trimmed,
                            error = %err,
                            "Failed to unregister previous global shortcut"
                        );
                    }
                }
            }
        }
    }

    tracing::info!(shortcut = %validated, "Applied global shortcut");
    Ok(())
}

pub fn focus_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

pub fn emit_quick_add_open(app: &AppHandle) {
    focus_main_window(app);
    let _ = app.emit("quick-add://open", ());
}

pub fn init_global_shortcut() -> tauri::plugin::TauriPlugin<tauri::Wry> {
    tauri_plugin_global_shortcut::Builder::new()
        .with_handler(|app, shortcut, event| {
            if event.state == ShortcutState::Pressed {
                tracing::info!(shortcut = ?shortcut, "Global quick-add shortcut triggered");
                emit_quick_add_open(app);
            }
        })
        .build()
}

pub fn setup_desktop(app: &tauri::App) {
    match app.deep_link().register_all() {
        Ok(_) => tracing::info!("Registered deep-link schemes (hermiteyes://)"),
        Err(err) => tracing::warn!(error = %err, "Deep-link register_all skipped/error"),
    }

    let saved_shortcut = app
        .try_state::<Database>()
        .and_then(|db| db.get_settings().ok())
        .map(|settings| settings.global_shortcut)
        .filter(|s| validate_shortcut(s).is_ok())
        .unwrap_or_else(|| QUICK_ADD_SHORTCUT.to_string());

    if let Err(err) = apply_shortcut(app.handle(), None, &saved_shortcut) {
        tracing::warn!(shortcut = %saved_shortcut, error = %err, "Initial global shortcut registration failed");
        if saved_shortcut != QUICK_ADD_SHORTCUT {
            if let Err(fallback_err) = apply_shortcut(app.handle(), None, QUICK_ADD_SHORTCUT) {
                tracing::warn!(
                    shortcut = QUICK_ADD_SHORTCUT,
                    error = %fallback_err,
                    "Fallback global shortcut registration failed"
                );
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validate_shortcut_accepts_valid_chords_and_rejects_empty_or_invalid() {
        assert!(validate_shortcut("Ctrl+Shift+H").is_ok());
        assert!(validate_shortcut("  Alt+Shift+K  ").is_ok());
        assert!(validate_shortcut("").is_err());
        assert!(validate_shortcut("   ").is_err());
        assert!(validate_shortcut("NotARealKey+Banana").is_err());
    }
}
