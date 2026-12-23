fn main() {
    // `npm run build:app-page` in web/packages/viewer makes the page. Without it the app still compiles.
    std::fs::create_dir_all("page").expect("a folder for the page");
    println!("cargo:rerun-if-changed=page");
    // The page may call these only as the capability allows.
    let commands = tauri_build::AppManifest::new().commands(&["has_rawboy", "open_in_rawboy", "send_to_auto"]);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(commands)).expect("the app's settings are right")
}
