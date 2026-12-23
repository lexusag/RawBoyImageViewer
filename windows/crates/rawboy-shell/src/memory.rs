use std::time::Duration;

use windows::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};

/// Bytes: what the computer has, what of it is free, and how much programs can still ask for (with the page file).
#[derive(Clone, Copy)]
pub struct Memory {
    pub total: u64,
    pub free: u64,
    pub left: u64,
}

impl Memory {
    pub fn now() -> Option<Self> {
        let mut status = MEMORYSTATUSEX { dwLength: size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        unsafe { GlobalMemoryStatusEx(&mut status) }.ok()?;
        Some(Self { total: status.ullTotalPhys, free: status.ullAvailPhys, left: status.ullAvailPageFile })
    }

    /// Windows has a notification of its own, but only for the last 64 MB: one photo is more.
    fn is_low(self) -> bool {
        const MB: u64 = 1 << 20;
        self.free < (self.total / 16).clamp(256 * MB, 1024 * MB) || self.left < 1024 * MB
    }
}

/// Calls [on_low] when little memory is left, and again every half a minute while that lasts.
pub fn watch(on_low: impl Fn() + Send + 'static) {
    std::thread::spawn(move || loop {
        let is_low = Memory::now().is_some_and(Memory::is_low);
        if is_low {
            on_low();
        }
        std::thread::sleep(Duration::from_secs(if is_low { 30 } else { 3 }));
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_when_it_gets_tight() {
        const GB: u64 = 1 << 30;
        let is_low = |total, free, left| Memory { total, free, left }.is_low();
        assert!(!is_low(8 * GB, GB, 4 * GB));
        assert!(is_low(8 * GB, GB / 3, 4 * GB));
        assert!(is_low(8 * GB, 2 * GB, GB / 2));
        // Never more than 1 GB, or a large computer would always be short of it.
        assert!(!is_low(128 * GB, 2 * GB, 64 * GB));
        assert!(Memory::now().unwrap().total > 0);
    }
}
