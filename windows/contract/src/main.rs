//! Opens a window whose page (`web/packages/viewer/test/tauri`) runs the `FileHost` contract against the plugin, prints
//! what it reports, and ends with 0 if everything passed.
#![cfg_attr(not(windows), allow(dead_code))]

#[cfg(windows)]
fn main() {
    use std::time::Duration;
    use tauri::{command, generate_context, generate_handler, AppHandle, Builder, State};

    /// A new, empty folder for one test.
    #[command]
    fn test_folder(all: State<'_, tempfile::TempDir>) -> Result<String, String> {
        let folder = tempfile::tempdir_in(all.path()).map_err(|e| e.to_string())?;
        Ok(folder.keep().to_string_lossy().into_owned())
    }

    #[command]
    fn report(line: String) {
        println!("{line}");
    }

    #[command]
    fn finish(app: AppHandle, failed: u32) {
        app.exit(i32::from(failed > 0));
    }

    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(120));
        println!("The page didn't finish in two minutes.");
        std::process::exit(1);
    });
    Builder::default()
        .plugin(rawboy_host::init())
        .manage(tempfile::tempdir().expect("a temporary folder"))
        .invoke_handler(generate_handler![test_folder, report, finish])
        .run(generate_context!())
        .expect("the window opens");
}

#[cfg(not(windows))]
fn main() {
    println!("This needs Windows.");
}
