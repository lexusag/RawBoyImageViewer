fn main() {
    // `npm run build:contract-page` in web/packages/viewer makes the page. Without it the app still compiles.
    std::fs::create_dir_all("page").expect("a folder for the page");
    println!("cargo:rerun-if-changed=page");
    tauri_build::build()
}
