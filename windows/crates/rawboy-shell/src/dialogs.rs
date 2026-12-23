use rawboy_host::com::{on_shell_thread, take_string};
use rawboy_host::{ErrorCode, HostError, HostPath, Result};
use windows::core::{w, GUID, HSTRING, PCWSTR};
use windows::Win32::Foundation::{ERROR_CANCELLED, HWND};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Controls::{
    TaskDialogIndirect, TASKDIALOGCONFIG, TASKDIALOG_BUTTON, TDCBF_CANCEL_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION,
    TDF_POSITION_RELATIVE_TO_WINDOW, TD_WARNING_ICON,
};
use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
use windows::Win32::UI::Shell::{
    FileOpenDialog, IFileOpenDialog, ShellExecuteW, FOS_ALLOWMULTISELECT, FOS_FORCEFILESYSTEM, FOS_PICKFOLDERS,
    SIGDN_FILESYSPATH,
};
use windows::Win32::UI::WindowsAndMessaging::{MessageBoxW, IDCANCEL, MB_ICONERROR, MB_OK, SW_SHOWNORMAL};

use crate::main_window::Handle;

/// `FileFilter` in `ShellHost.ts`.
#[derive(serde::Deserialize)]
pub struct Filter {
    name: String,
    extensions: Vec<String>,
}

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Picker {
    Folder,
    SaveFolder,
    Files { filters: Vec<Filter>, multiple: bool },
}

impl Picker {
    /// Windows remembers the last folder and the size of the dialog for each of these.
    fn id(&self) -> GUID {
        GUID::from_u128(match self {
            Self::Folder => 0x6d1f0a52_3c0b_4e0e_9a53_0b9a4c1e7f01,
            Self::SaveFolder => 0x6d1f0a52_3c0b_4e0e_9a53_0b9a4c1e7f02,
            Self::Files { .. } => 0x6d1f0a52_3c0b_4e0e_9a53_0b9a4c1e7f03,
        })
    }
}

/// Paths, or none when it was cancelled.
pub fn pick(owner: Handle, picker: Picker) -> Result<Vec<String>> {
    match on_shell_thread(move || show_picker(owner, &picker)) {
        Some(Ok(paths)) => paths.iter().map(|p| Ok(HostPath::parse(p)?.to_string())).collect(),
        Some(Err(e)) if e.code() == ERROR_CANCELLED.to_hresult() => Ok(Vec::new()),
        Some(Err(e)) => Err(HostError::new(ErrorCode::Io, format!("The dialog can't be shown: {e}"))),
        None => Err(HostError::new(ErrorCode::Io, "The dialog can't be shown")),
    }
}

fn show_picker(owner: Handle, picker: &Picker) -> windows::core::Result<Vec<String>> {
    unsafe {
        let dialog: IFileOpenDialog = CoCreateInstance(&FileOpenDialog, None, CLSCTX_INPROC_SERVER)?;
        dialog.SetClientGuid(&picker.id())?;
        let mut options = dialog.GetOptions()? | FOS_FORCEFILESYSTEM;
        if let Picker::Files { filters, multiple } = picker {
            if *multiple {
                options |= FOS_ALLOWMULTISELECT;
            }
            let texts: Vec<(HSTRING, HSTRING)> = filters.iter().map(|f| (f.name.as_str().into(), pattern(f))).collect();
            let specs: Vec<COMDLG_FILTERSPEC> = texts
                .iter()
                .map(|(name, types)| COMDLG_FILTERSPEC {
                    pszName: PCWSTR(name.as_ptr()),
                    pszSpec: PCWSTR(types.as_ptr()),
                })
                .collect();
            if !specs.is_empty() {
                dialog.SetFileTypes(&specs)?;
            }
        } else {
            options |= FOS_PICKFOLDERS;
        }
        dialog.SetOptions(options)?;
        dialog.Show(Some(owner.get()))?;
        let items = dialog.GetResults()?;
        (0..items.GetCount()?)
            .map(|i| {
                let path = items.GetItemAt(i)?.GetDisplayName(SIGDN_FILESYSPATH)?;
                take_string(path).ok_or_else(windows::core::Error::empty)
            })
            .collect()
    }
}

/// `*.dng;*.cr3`
fn pattern(filter: &Filter) -> HSTRING {
    let types: Vec<String> = filter.extensions.iter().map(|e| format!("*.{e}")).collect();
    types.join(";").into()
}

/// True for [confirm], false for Cancel, which is also what Return and Escape do.
pub fn ask_quit(owner: Handle, title: &str, message: &str, confirm: &str) -> Result<bool> {
    const CONFIRM: i32 = 100;
    let (heading, title) = (HSTRING::from(format!("Quit {title}?")), HSTRING::from(title));
    let (message, confirm) = (HSTRING::from(message), HSTRING::from(confirm));
    let chosen = on_shell_thread(move || unsafe {
        let buttons = [TASKDIALOG_BUTTON { nButtonID: CONFIRM, pszButtonText: PCWSTR(confirm.as_ptr()) }];
        let mut config = TASKDIALOGCONFIG {
            cbSize: size_of::<TASKDIALOGCONFIG>() as u32,
            hwndParent: owner.get(),
            dwFlags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW,
            dwCommonButtons: TDCBF_CANCEL_BUTTON,
            pszWindowTitle: PCWSTR(title.as_ptr()),
            pszMainInstruction: PCWSTR(heading.as_ptr()),
            pszContent: PCWSTR(message.as_ptr()),
            cButtons: buttons.len() as u32,
            pButtons: buttons.as_ptr(),
            nDefaultButton: IDCANCEL.0,
            ..Default::default()
        };
        config.Anonymous1.pszMainIcon = TD_WARNING_ICON;
        let mut chosen = 0;
        TaskDialogIndirect(&config, Some(&mut chosen), None, None).map(|()| chosen)
    });
    match chosen {
        Some(Ok(button)) => Ok(button == CONFIRM),
        Some(Err(e)) => Err(HostError::new(ErrorCode::Io, format!("The question can't be shown: {e}"))),
        None => Err(HostError::new(ErrorCode::Io, "The question can't be shown")),
    }
}

/// Tells the user something, and waits until they have read it. For when there is no page to say it.
pub fn tell(title: &str, heading: &str, message: &str) {
    let (title, text) = (HSTRING::from(title), HSTRING::from(format!("{heading}\n\n{message}")));
    unsafe { MessageBoxW(None, &text, &title, MB_OK | MB_ICONERROR) };
}

/// [url] is a checked https address: anything else could start a program.
pub fn open_in_browser(url: &str) -> Result<()> {
    let address = HSTRING::from(url);
    let result = on_shell_thread(move || unsafe {
        ShellExecuteW(Some(HWND::default()), w!("open"), &address, None, None, SW_SHOWNORMAL).0 as usize
    });
    // As documented: 32 or less is an error.
    match result {
        Some(code) if code > 32 => Ok(()),
        code => Err(HostError::new(ErrorCode::Io, format!("No browser opened {url} ({code:?})"))),
    }
}
