//! Files and folders on Windows for RawBoy Viewer and RawBoy Desktop: the Rust side of `FileHost`
//! (`web/packages/viewer/src/host/FileHost.ts`), whose types and error codes have the same names here.
//!
//! - **Listing and [`stat`] never read a file's contents**, and don't open the file either: photo folders are often cloud
//!   sync folders, where reading an online-only file downloads it. Only [`read_file`] and [`read_range`] read.
//! - Paths are absolute, with a drive letter or a network share; [`HostPath`] refuses everything else.
//! - **Every call blocks**, on a sleeping disk or a slow network for seconds. Call them from a blocking pool, never from
//!   the UI thread.
//!
//! Which files are photos, and which belong together, is decided by the Kit (`web/packages/viewer/src/kit`), not here.
#![cfg(windows)]

mod error;
mod folder;
mod path;
mod places;
mod read;

pub use error::{ErrorCode, HostError, Result};
pub use folder::{list_folder, stat, EntryKind, FileStat, FolderEntry};
pub use path::HostPath;
pub use places::{places, Place, PlaceKind};
pub use read::{read_file, read_range};
