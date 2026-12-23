//! Files and folders on Windows for RawBoy Viewer and RawBoy Desktop: the Rust side of `FileHost`
//! (`web/packages/viewer/src/host/FileHost.ts`), whose types and error codes have the same names here.
//!
//! - **Listing and [`stat`] never read a file's contents**, and don't open the file either: photo folders are often cloud
//!   sync folders, where reading an online-only file downloads it. Only [`read_file`] and [`read_range`] read.
//! - **Nothing is overwritten unless the caller says so**, and a file is written, copied or replaced whole or not at all.
//! - Paths are absolute, with a drive letter or a network share; [`HostPath`] refuses everything else.
//! - **Every call blocks**, on a sleeping disk or a slow network for seconds. Call them from a blocking pool, never from
//!   the UI thread.
//! - [`decode_picture`] and [`ThumbnailCache`] are for the screens: photos as pixels, by Windows' own codecs.
//!
//! With the feature `tauri`, [`init`] makes all of it a Tauri plugin; `TauriFileHost` in the web package is its other end.
//!
//! Which files are photos, and which belong together, is decided by the Kit (`web/packages/viewer/src/kit`), not here.
#![cfg(windows)]

mod change;
/// For `rawboy-shell`.
#[doc(hidden)]
pub mod com;
mod error;
mod folder;
mod path;
mod picture;
mod places;
mod read;
mod recycle;
mod reveal;
#[cfg(feature = "tauri")]
mod tauri_plugin;
mod thumbnails;
mod watch;

pub use change::{copy, make_folder, move_to, write_file_atomic};
pub use error::{ErrorCode, HostError, Result};
pub use folder::{list_folder, stat, EntryKind, FileStat, FolderEntry};
pub use path::HostPath;
pub use picture::{decode_picture, encode_jpeg, system_thumbnail, Crop, Part, PictureRequest, PictureSize};
pub use places::{places, Place, PlaceKind};
pub use read::{read_file, read_range};
pub use recycle::{recycle, restore, RestoreToken};
pub use reveal::reveal;
#[cfg(feature = "tauri")]
pub use tauri_plugin::{init, SharedBytes, SharedRef};
pub use thumbnails::ThumbnailCache;
pub use watch::{watch, FileChange, Watcher};
