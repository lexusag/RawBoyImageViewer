use std::fmt;

use windows::Win32::Foundation::*;

pub type Result<T> = std::result::Result<T, HostError>;

/// Why a call failed: `HostErrorCode` in `HostError.ts`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "tauri", derive(serde::Serialize), serde(rename_all = "camelCase"))]
pub enum ErrorCode {
    NotFound,
    Exists,
    WrongKind,
    Denied,
    /// Another program has the file open.
    Busy,
    NoRecycleBin,
    Unsupported,
    Invalid,
    Io,
}

impl ErrorCode {
    /// The name TypeScript knows it by.
    pub fn as_str(self) -> &'static str {
        match self {
            Self::NotFound => "notFound",
            Self::Exists => "exists",
            Self::WrongKind => "wrongKind",
            Self::Denied => "denied",
            Self::Busy => "busy",
            Self::NoRecycleBin => "noRecycleBin",
            Self::Unsupported => "unsupported",
            Self::Invalid => "invalid",
            Self::Io => "io",
        }
    }

    fn from_win32(code: u32) -> Self {
        match WIN32_ERROR(code) {
            // A drive without a disc or card, and a server that isn't there, count as missing.
            ERROR_FILE_NOT_FOUND | ERROR_PATH_NOT_FOUND | ERROR_INVALID_DRIVE | ERROR_NOT_READY | ERROR_BAD_NETPATH
            | ERROR_BAD_NET_NAME => Self::NotFound,
            ERROR_FILE_EXISTS | ERROR_ALREADY_EXISTS => Self::Exists,
            ERROR_DIRECTORY => Self::WrongKind,
            ERROR_ACCESS_DENIED | ERROR_WRITE_PROTECT => Self::Denied,
            ERROR_SHARING_VIOLATION | ERROR_LOCK_VIOLATION => Self::Busy,
            ERROR_INVALID_NAME | ERROR_BAD_PATHNAME => Self::Invalid,
            // What some network drives and memory cards answer.
            ERROR_INVALID_FUNCTION | ERROR_NOT_SUPPORTED => Self::Unsupported,
            _ => Self::Io,
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
#[cfg_attr(feature = "tauri", derive(serde::Serialize), serde(rename_all = "camelCase"))]
pub struct HostError {
    pub code: ErrorCode,
    pub message: String,
}

impl HostError {
    pub fn new(code: ErrorCode, message: impl Into<String>) -> Self {
        Self { code, message: message.into() }
    }

    /// What Windows said about [path].
    pub(crate) fn windows(error: &windows::core::Error, path: impl fmt::Display) -> Self {
        let code = match WIN32_ERROR::from_error(error) {
            Some(e) => ErrorCode::from_win32(e.0),
            None => ErrorCode::Io,
        };
        Self::new(code, format!("{path}: {}", error.message()))
    }

    pub(crate) fn io(error: &std::io::Error, path: impl fmt::Display) -> Self {
        let code = match error.raw_os_error() {
            Some(e) => ErrorCode::from_win32(e as u32),
            None => ErrorCode::Io,
        };
        Self::new(code, format!("{path}: {error}"))
    }
}

impl fmt::Display for HostError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.write_str(&self.message)
    }
}

impl std::error::Error for HostError {}
