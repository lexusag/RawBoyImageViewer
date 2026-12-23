//! Opens a window whose page (`web/packages/viewer/test/tauri`) checks the plugins: the `FileHost` contract, then what is
//! around the files. Prints what it reports, and ends with 0 if everything passed and the window closed as it should.

#[cfg(windows)]
mod outside;
#[cfg(windows)]
mod shared;

#[cfg(windows)]
fn main() {
    use std::sync::atomic::{AtomicI32, Ordering};
    use std::time::Duration;
    use tauri::{command, generate_context, generate_handler, Builder, State, Window};

    static RESULT: AtomicI32 = AtomicI32::new(1);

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

    /// Closes the window as the user would.
    #[command]
    fn close(window: Window) -> tauri::Result<()> {
        window.close()
    }

    #[command]
    fn finish(failed: u32) {
        RESULT.store(i32::from(failed > 0), Ordering::Relaxed);
    }

    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(240));
        println!("The page didn't finish, or the window didn't close, in four minutes.");
        std::process::exit(1);
    });
    rawboy_shell::add(Builder::default())
        .plugin(rawboy_host::init())
        .manage(tempfile::tempdir().expect("a temporary folder"))
        .invoke_handler(generate_handler![
            test_folder,
            report,
            close,
            finish,
            outside::start_again,
            outside::cancel_dialog,
            outside::files_on_clipboard,
            shared::share,
            shared::share_and_drop,
            shared::memory_in_use
        ])
        .build(generate_context!())
        .expect("the window opens")
        .run_return(|_, _| {});
    std::process::exit(RESULT.load(Ordering::Relaxed));
}

#[cfg(not(windows))]
fn main() {
    println!("This needs Windows.");
}
