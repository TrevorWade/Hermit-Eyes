const COMMANDS: &[&str] = &["get_pending_shares"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
