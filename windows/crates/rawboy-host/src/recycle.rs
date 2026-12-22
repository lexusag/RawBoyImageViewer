use std::fs;
use std::sync::{Arc, Mutex};

use windows::core::{implement, Ref, HRESULT, HSTRING, PCWSTR};
use windows::Win32::Foundation::E_ABORT;
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Shell::*;

use crate::change::held_or;
use crate::com::{on_shell_thread, take_string};
use crate::path::same_name;
use crate::{move_to, stat, ErrorCode, HostError, HostPath, Result};

/// What [`restore`] needs to bring a file back: where it is in the bin, and where it was.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct RestoreToken {
    binned: HostPath,
    original: HostPath,
}

impl RestoreToken {
    /// Reads what `to_string` wrote. The page keeps tokens, so this makes sure that it names something in a Recycle Bin.
    pub fn parse(token: &str) -> Result<Self> {
        let invalid = || HostError::new(ErrorCode::Invalid, "Not a token from the Recycle Bin");
        let (binned, original) = token.split_once('|').ok_or_else(invalid)?;
        let (binned, original) = (HostPath::parse(binned)?, HostPath::parse(original)?);
        if !is_binned(&binned) {
            return Err(invalid());
        }
        Ok(Self { binned, original })
    }
}

/// No path has a `|` in it.
impl std::fmt::Display for RestoreToken {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}|{}", self.binned, self.original)
    }
}

/// `C:\$Recycle.Bin\<user>\$R….jpg`: the file or folder itself. Its name and date are in `$I….jpg` beside it.
fn is_binned(path: &HostPath) -> bool {
    let parts: Vec<&str> = path.parts().collect();
    matches!(parts[..], [_, bin, _, name] if same_name(bin, "$Recycle.Bin") && name.starts_with("$R"))
}

/// Puts files and folders into the Recycle Bin, and says for each, in order, how it went: some may fail (open elsewhere)
/// while others are in the bin already. Never deletes for good: where there is no bin (network drives, memory cards), a
/// path fails with `NoRecycleBin`.
pub fn recycle(paths: &[HostPath]) -> Vec<Result<RestoreToken>> {
    let owned = paths.to_vec();
    let results = on_shell_thread(move || {
        let mut results = recycle_together(&owned);
        // One that can't be recycled stops the rest of them, so those get a turn each.
        for (path, result) in owned.iter().zip(&mut results) {
            if result.is_none() {
                *result = recycle_together(std::slice::from_ref(path)).pop().flatten();
            }
        }
        results
    });
    let mut results = results.unwrap_or_default().into_iter();
    paths
        .iter()
        .map(|path| {
            let failed = || Err(HostError::new(ErrorCode::Io, format!("{path} could not be put into the Recycle Bin")));
            results.next().flatten().unwrap_or_else(failed)
        })
        .collect()
}

/// Out of the Recycle Bin, back to where it was or to [to]; `Exists` when that name is taken now.
pub fn restore(token: &RestoreToken, to: Option<&HostPath>) -> Result<()> {
    let RestoreToken { binned, original } = token;
    move_to(binned, to.unwrap_or(original), false)?;
    // Without its other half, the bin forgets about it.
    if let Some(rest) = binned.name().and_then(|n| n.strip_prefix("$R")) {
        let _ = fs::remove_file(binned.beside(&format!("$I{rest}")).verbatim().to_os_string());
    }
    Ok(())
}

/// How it went for one path; `None` until the shell has said.
type Outcome = Arc<Mutex<Option<Result<RestoreToken>>>>;

fn recycle_together(paths: &[HostPath]) -> Vec<Option<Result<RestoreToken>>> {
    let outcomes: Vec<Outcome> = paths.iter().map(|_| Outcome::default()).collect();
    if let Err(e) = perform(paths, &outcomes) {
        // Also what comes back after a single one was refused, which its outcome says better.
        if let [path] = paths {
            outcomes[0].lock().unwrap().get_or_insert_with(|| Err(HostError::windows(&e, path)));
        }
    }
    outcomes.iter().map(|o| o.lock().unwrap().take()).collect()
}

fn perform(paths: &[HostPath], outcomes: &[Outcome]) -> windows::core::Result<()> {
    unsafe {
        let operation: IFileOperation = CoCreateInstance(&FileOperation, None, CLSCTX_INPROC_SERVER)?;
        // No questions, except before something is deleted for good after all. Without FOF_NO_CONNECTED_ELEMENTS, "a.html"
        // takes the folder "a_files" with it. FOFX_EARLYFAILURE would stop at the first file that is open elsewhere.
        operation.SetOperationFlags(
            FOFX_RECYCLEONDELETE | FOF_ALLOWUNDO | FOF_NO_UI | FOF_WANTNUKEWARNING | FOF_NO_CONNECTED_ELEMENTS,
        )?;
        let mut any = false;
        for (path, outcome) in paths.iter().zip(outcomes) {
            match find(path) {
                Ok(item) => {
                    let sink: IFileOperationProgressSink = Sink { path: path.clone(), outcome: outcome.clone() }.into();
                    operation.DeleteItem(&item, &sink)?;
                    any = true;
                }
                Err(e) => *outcome.lock().unwrap() = Some(Err(e)),
            }
        }
        if any {
            operation.PerformOperations()?;
        }
        Ok(())
    }
}

/// The shell takes only plain paths, and tidies them: "a.jpg." would find "a.jpg".
fn find(path: &HostPath) -> Result<IShellItem> {
    stat(path)?;
    if path.is_top() {
        return Err(HostError::new(ErrorCode::Denied, format!("{path} can't be deleted")));
    }
    if path.parts().any(|n| n.ends_with(['.', ' '])) {
        let message = format!("The Recycle Bin can't take names that end in a dot or a space: {path}");
        return Err(HostError::new(ErrorCode::Unsupported, message));
    }
    unsafe { SHCreateItemFromParsingName(&HSTRING::from(path.to_string()), None) }
        .map_err(|e| HostError::windows(&e, path))
}

/// Hears from the shell about one path.
#[implement(IFileOperationProgressSink)]
struct Sink {
    path: HostPath,
    outcome: Outcome,
}

impl Sink {
    fn set(&self, outcome: Result<RestoreToken>) {
        self.outcome.lock().unwrap().get_or_insert(outcome);
    }
}

impl IFileOperationProgressSink_Impl for Sink_Impl {
    /// Before anything happens, the shell says whether it is going to recycle or to delete.
    fn PreDeleteItem(&self, flags: u32, _: Ref<IShellItem>) -> windows::core::Result<()> {
        if flags & TSF_DELETE_RECYCLE_IF_POSSIBLE.0 as u32 != 0 {
            return Ok(());
        }
        let message = format!("There is no Recycle Bin for {}", self.path);
        self.set(Err(HostError::new(ErrorCode::NoRecycleBin, message)));
        Err(E_ABORT.into())
    }

    fn PostDeleteItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        result: HRESULT,
        binned: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        let path = &self.path;
        if result == E_ABORT {
            // Refused above, or stopped by another one that was.
            return Ok(());
        }
        if result.is_err() {
            let error = match result {
                COPYENGINE_E_SHARING_VIOLATION_SRC => {
                    HostError::new(ErrorCode::Busy, format!("{path} is open in another program"))
                }
                COPYENGINE_E_ACCESS_DENIED_SRC | COPYENGINE_E_ACCESSDENIED_READONLY => {
                    held_or(HostError::new(ErrorCode::Denied, format!("{path} can't be deleted")), &[path])
                }
                _ => HostError::windows(&result.into(), path),
            };
            self.set(Err(error));
            return Ok(());
        }
        let binned = binned
            .as_ref()
            .and_then(|item| unsafe { item.GetDisplayName(SIGDN_FILESYSPATH) }.ok())
            .and_then(take_string)
            .and_then(|p| HostPath::parse(&p).ok())
            .filter(is_binned);
        self.set(match binned {
            Some(binned) => Ok(RestoreToken { binned, original: path.clone() }),
            None => Err(HostError::new(ErrorCode::Io, format!("{path} was deleted, but isn't in the Recycle Bin"))),
        });
        Ok(())
    }

    fn StartOperations(&self) -> windows::core::Result<()> {
        Ok(())
    }
    fn FinishOperations(&self, _: HRESULT) -> windows::core::Result<()> {
        Ok(())
    }
    fn PreRenameItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }
    fn PostRenameItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn PreMoveItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }
    fn PostMoveItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn PreCopyItem(&self, _: u32, _: Ref<IShellItem>, _: Ref<IShellItem>, _: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }
    fn PostCopyItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn PreNewItem(&self, _: u32, _: Ref<IShellItem>, _: &PCWSTR) -> windows::core::Result<()> {
        Ok(())
    }
    fn PostNewItem(
        &self,
        _: u32,
        _: Ref<IShellItem>,
        _: &PCWSTR,
        _: &PCWSTR,
        _: u32,
        _: HRESULT,
        _: Ref<IShellItem>,
    ) -> windows::core::Result<()> {
        Ok(())
    }
    fn UpdateProgress(&self, _: u32, _: u32) -> windows::core::Result<()> {
        Ok(())
    }
    fn ResetTimer(&self) -> windows::core::Result<()> {
        Ok(())
    }
    fn PauseTimer(&self) -> windows::core::Result<()> {
        Ok(())
    }
    fn ResumeTimer(&self) -> windows::core::Result<()> {
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_only_tokens_from_the_bin() {
        let token = r"C:\$Recycle.Bin\S-1-5-21-1\$RABC123.jpg|C:\Photos\a.jpg";
        assert_eq!(RestoreToken::parse(token).unwrap().to_string(), token);
        for token in [
            "",
            r"C:\Photos\a.jpg",
            r"C:\Photos\a.jpg|C:\Photos\b.jpg",
            r"C:\$Recycle.Bin\S-1-5-21-1\$IABC123.jpg|C:\Photos\a.jpg",
            r"C:\$Recycle.Bin\S-1-5-21-1\$RABC123\a.jpg|C:\Photos\a.jpg",
            r"C:\$Recycle.Bin\S-1-5-21-1\$RABC123.jpg|a.jpg",
        ] {
            assert_eq!(RestoreToken::parse(token).map_err(|e| e.code), Err(ErrorCode::Invalid), "{token}");
        }
    }
}
