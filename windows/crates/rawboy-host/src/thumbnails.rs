use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;

use crate::{ErrorCode, HostError, HostPath, Result};

/// Finished thumbnails on the disk, as JPEG, in a folder of their own. The page names them by what they were made from
/// (path, size, date), so a changed file gets a new one. The oldest go when there are too many: from time to time by
/// itself, and by [`ThumbnailCache::trim`].
pub struct ThumbnailCache {
    folder: PathBuf,
    limit: AtomicU64,
    writes: AtomicU64,
}

impl ThumbnailCache {
    /// Writes between two trims.
    const TRIM_EVERY: u64 = 200;

    /// Keeps up to [limit] bytes in [folder], which is made if needed.
    pub fn new(folder: &HostPath, limit: u64) -> Result<Self> {
        crate::make_folder(folder)?;
        let folder = folder.verbatim().to_os_string().into();
        Ok(Self { folder, limit: limit.into(), writes: 0.into() })
    }

    /// The thumbnail called [key], if it is there.
    pub fn read(&self, key: &str) -> Result<Option<Vec<u8>>> {
        Ok(fs::read(self.file(key)?).ok().filter(|b| !b.is_empty()))
    }

    /// Keeps [jpeg] as [key]. Nothing is lost if it can't, so that is no error.
    pub fn write(&self, key: &str, jpeg: &[u8]) -> Result<()> {
        let file = self.file(key)?;
        // Under another name first, or somebody could read half of it. The disk may take its time with the bytes: at
        // worst a thumbnail is empty after a power cut, which counts as missing.
        let count = self.writes.fetch_add(1, Ordering::Relaxed) + 1;
        let temporary = self.folder.join(format!("{key}-{}-{count}.tmp", std::process::id()));
        if fs::write(&temporary, jpeg).and_then(|()| fs::rename(&temporary, &file)).is_err() {
            let _ = fs::remove_file(&temporary);
        }
        if count.is_multiple_of(Self::TRIM_EVERY) {
            self.trim();
        }
        Ok(())
    }

    /// Keeps up to [limit] bytes from now on.
    pub fn set_limit(&self, limit: u64) {
        self.limit.store(limit, Ordering::Relaxed);
        self.trim();
    }

    /// The bytes it takes.
    pub fn size(&self) -> u64 {
        self.files().iter().map(|f| f.1).sum()
    }

    pub fn clear(&self) {
        for (path, ..) in self.files() {
            let _ = fs::remove_file(path);
        }
    }

    /// Deletes the oldest until the rest is within the limit.
    pub fn trim(&self) {
        let limit = self.limit.load(Ordering::Relaxed);
        let mut files = self.files();
        let mut total: u64 = files.iter().map(|f| f.1).sum();
        files.sort_by_key(|f| f.2);
        for (path, size, _) in files {
            if total <= limit {
                break;
            }
            let _ = fs::remove_file(path);
            total -= size;
        }
    }

    /// Path, size and date of everything in the folder: only the listing is read.
    fn files(&self) -> Vec<(PathBuf, u64, SystemTime)> {
        let entries = fs::read_dir(&self.folder).into_iter().flatten().flatten();
        let files = entries.filter_map(|e| {
            let data = e.metadata().ok().filter(fs::Metadata::is_file)?;
            Some((e.path(), data.len(), data.modified().unwrap_or(SystemTime::UNIX_EPOCH)))
        });
        files.collect()
    }

    /// [key] comes from the page, so it must not be able to name anything else.
    fn file(&self, key: &str) -> Result<PathBuf> {
        if key.len() < 16 || key.len() > 64 || !key.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b)) {
            return Err(HostError::new(ErrorCode::Invalid, "Not a thumbnail's key"));
        }
        Ok(self.folder.join(format!("{key}.jpg")))
    }
}
