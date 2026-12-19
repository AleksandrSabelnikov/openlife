fn main() {
    let app =
        tauri_build::AppManifest::new().commands(&["desktop_mode", "system_audio", "background"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(app)).unwrap();
}
