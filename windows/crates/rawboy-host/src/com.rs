use windows::core::{PCWSTR, PWSTR};
use windows::Win32::System::Com::*;

/// Runs [work] on a thread of its own with the kind of COM apartment the shell's objects want, whatever the caller's
/// thread is. `None` if it panicked.
pub(crate) fn on_shell_thread<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    std::thread::spawn(|| {
        let started = unsafe { CoInitializeEx(None, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE) }.is_ok();
        let result = work();
        if started {
            unsafe { CoUninitialize() };
        }
        result
    })
    .join()
    .ok()
}

/// Reads a string the shell allocated, and frees it.
pub(crate) fn take_string(text: PWSTR) -> Option<String> {
    let read = unsafe { PCWSTR(text.0).to_string() }.ok();
    unsafe { CoTaskMemFree(Some(text.0.cast())) };
    read
}
