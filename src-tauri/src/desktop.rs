use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

pub const QUICK_ADD_SHORTCUT: &str = "Ctrl+Shift+H";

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
        .with_handler(|app, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                eprintln!("[HermitDesktop] Global shortcut {QUICK_ADD_SHORTCUT} triggered");
                emit_quick_add_open(app);
            }
        })
        .build()
}

pub fn setup_desktop(app: &tauri::App) {
    match app.deep_link().register_all() {
        Ok(_) => eprintln!("[HermitDesktop] Registered deep-link schemes (hermiteyes://)"),
        Err(err) => eprintln!("[HermitDesktop] Deep-link register_all skipped/error: {err}"),
    }

    match app.global_shortcut().register(QUICK_ADD_SHORTCUT) {
        Ok(_) => eprintln!("[HermitDesktop] Registered global shortcut {QUICK_ADD_SHORTCUT}"),
        Err(err) => {
            eprintln!("[HermitDesktop] Global shortcut {QUICK_ADD_SHORTCUT} error: {err}")
        }
    }
}
