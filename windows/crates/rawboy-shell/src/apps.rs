use rawboy_host::com::{on_shell_thread, shell_path, take_string};
use rawboy_host::{stat, EntryKind, ErrorCode, HostError, HostPath, Result};
use windows::core::{Error, HSTRING, PCWSTR};
use windows::Win32::System::Com::{CoTaskMemFree, IDataObject};
use windows::Win32::UI::Shell::Common::ITEMIDLIST;
use windows::Win32::UI::Shell::{
    AssocIsDangerous, BHID_DataObject, IAssocHandler, SHAssocEnumHandlers, SHCreateShellItemArrayFromIDLists,
    SHOpenWithDialog, SHParseDisplayName, ShellExecuteExW, ASSOC_FILTER_RECOMMENDED, OAIF_EXEC, OAIF_HIDE_REGISTRATION,
    OPENASINFO, SEE_MASK_FLAG_NO_UI, SEE_MASK_NOASYNC, SHELLEXECUTEINFOW,
};
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

use crate::main_window::Handle;

/// `App` in `ShellHost.ts`.
#[derive(serde::Serialize)]
pub struct App {
    id: String,
    name: String,
}

/// [paths] as the shell takes them, all of them there.
pub fn shell_paths(paths: &[String]) -> Result<Vec<HSTRING>> {
    let checked = |path: &String| {
        let path = HostPath::parse(path)?;
        stat(&path)?;
        shell_path(&path)
    };
    if paths.is_empty() {
        return Err(HostError::new(ErrorCode::Invalid, "No files"));
    }
    paths.iter().map(checked).collect()
}

/// A file's type with its dot. Files of types that can run something are refused: only photos and the like are opened from
/// here, whatever a page asks for.
fn harmless_type(path: &str) -> Result<HSTRING> {
    let path = HostPath::parse(path)?;
    let name = path.to_string();
    let name = name.rsplit('\\').next().unwrap_or_default();
    let kind = name.rfind('.').map(|dot| HSTRING::from(&name[dot..]));
    match kind {
        Some(kind) if stat(&path)?.kind == EntryKind::File && !unsafe { AssocIsDangerous(&kind) }.as_bool() => Ok(kind),
        _ => Err(HostError::new(ErrorCode::Denied, format!("{path} can't be opened from here"))),
    }
}

/// What came of [work] on the shell, or that it failed.
fn shell<T: Send + 'static>(work: impl FnOnce() -> windows::core::Result<T> + Send + 'static) -> Result<T> {
    let done = on_shell_thread(work).unwrap_or_else(|| Err(Error::empty()));
    done.map_err(|e| HostError::new(ErrorCode::Io, e.message()))
}

/// Opens each file with the program it belongs to.
pub fn open(paths: &[String]) -> Result<()> {
    for path in paths {
        harmless_type(path)?;
    }
    for file in shell_paths(paths)? {
        shell(move || unsafe {
            ShellExecuteExW(&mut SHELLEXECUTEINFOW {
                cbSize: size_of::<SHELLEXECUTEINFOW>() as u32,
                // This thread is gone right after.
                fMask: SEE_MASK_NOASYNC | SEE_MASK_FLAG_NO_UI,
                lpFile: PCWSTR(file.as_ptr()),
                nShow: SW_SHOWNORMAL.0,
                ..Default::default()
            })
        })?;
    }
    Ok(())
}

/// The programs that offer to open files such as [path].
pub fn for_file(path: &str) -> Result<Vec<App>> {
    let kind = harmless_type(path)?;
    shell(move || {
        let app = |handler: IAssocHandler| unsafe {
            Some(App { id: take_string(handler.GetName().ok()?)?, name: take_string(handler.GetUIName().ok()?)? })
        };
        Ok(handlers(&kind)?.into_iter().filter_map(app).collect())
    })
}

/// Opens the files with the program called [app] by [`for_file`]: no other can be started.
pub fn open_with(paths: &[String], app: String) -> Result<()> {
    for path in paths {
        harmless_type(path)?;
    }
    let files = shell_paths(paths)?;
    let kind = harmless_type(&paths[0])?;
    shell(move || unsafe {
        let is_it = |handler: &IAssocHandler| handler.GetName().ok().and_then(take_string).as_ref() == Some(&app);
        let handler = handlers(&kind)?.into_iter().find(is_it).ok_or_else(Error::empty)?;
        handler.Invoke(&data_object(&files)?)
    })
}

/// Lets the user choose the program for one file.
pub fn choose(owner: Handle, path: &str) -> Result<()> {
    harmless_type(path)?;
    let file = shell_path(&HostPath::parse(path)?)?;
    // Cancelled is no failure, and the dialog tells of others itself.
    let _ = shell(move || unsafe {
        let info = OPENASINFO {
            pcszFile: PCWSTR(file.as_ptr()),
            pcszClass: PCWSTR::null(),
            oaifInFlags: OAIF_EXEC | OAIF_HIDE_REGISTRATION,
        };
        SHOpenWithDialog(Some(owner.get()), &info)
    });
    Ok(())
}

fn handlers(kind: &HSTRING) -> windows::core::Result<Vec<IAssocHandler>> {
    let all = unsafe { SHAssocEnumHandlers(kind, ASSOC_FILTER_RECOMMENDED) }?;
    let next = || {
        let mut one = [None];
        let _ = unsafe { all.Next(&mut one, None) };
        one[0].take()
    };
    Ok(std::iter::from_fn(next).collect())
}

/// The files as other programs take them, from a drag or to open them. They may be in different folders.
pub fn data_object(files: &[HSTRING]) -> windows::core::Result<IDataObject> {
    struct Ids(Vec<*const ITEMIDLIST>);
    impl Drop for Ids {
        fn drop(&mut self) {
            for id in &self.0 {
                unsafe { CoTaskMemFree(Some(id.cast())) };
            }
        }
    }
    let mut ids = Ids(Vec::new());
    unsafe {
        for file in files {
            let mut id = std::ptr::null_mut();
            SHParseDisplayName(file, None, &mut id, 0, None)?;
            ids.0.push(id);
        }
        SHCreateShellItemArrayFromIDLists(&ids.0)?.BindToHandler(None, &BHID_DataObject)
    }
}
