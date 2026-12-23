use windows::core::{w, HSTRING};
use windows::Win32::System::EventLog::{
    EvtClose, EvtNext, EvtQuery, EvtQueryChannelPath, EvtQueryReverseDirection, EvtRender, EvtRenderEventXml,
    EVT_HANDLE,
};

/// How often a program stopped that is told of.
const MOST: usize = 5;

/// A line of Windows' own record of programs that crashed or hung.
#[derive(Debug, PartialEq, Eq)]
pub struct Event {
    /// As `crash::stamp`.
    pub stamp: String,
    pub what: String,
}

/// The last times [program] stopped, the newest first. None if Windows doesn't say.
pub fn of(program: &str) -> Vec<Event> {
    // It goes into a query between quotes.
    if program.is_empty() || program.contains(['\'', '"', '&', '<']) {
        return Vec::new();
    }
    read(program).unwrap_or_default().iter().filter_map(|xml| parse(xml)).collect()
}

fn read(program: &str) -> windows::core::Result<Vec<String>> {
    let query = HSTRING::from(format!(
        "*[System[Provider[@Name='Application Error' or @Name='Application Hang']] and EventData[Data='{program}']]"
    ));
    let flags = EvtQueryChannelPath.0 | EvtQueryReverseDirection.0;
    unsafe {
        let results = Handle(EvtQuery(None, w!("Application"), &query, flags)?);
        let mut found = [0isize; MOST];
        let mut count = 0;
        if EvtNext(results.0, &mut found, 2000, 0, &mut count).is_err() {
            return Ok(Vec::new()); // no more of them
        }
        let events: Vec<Handle> = found[..count as usize].iter().map(|h| Handle(EVT_HANDLE(*h))).collect();
        Ok(events.iter().filter_map(|event| render(event).ok()).collect())
    }
}

unsafe fn render(event: &Handle) -> windows::core::Result<String> {
    // An event has at most 64 KB.
    let mut text = vec![0u16; 1 << 16];
    let (mut used, mut properties) = (0, 0);
    let size = (text.len() * 2) as u32;
    EvtRender(None, event.0, EvtRenderEventXml.0, size, Some(text.as_mut_ptr().cast()), &mut used, &mut properties)?;
    text.truncate((used as usize / 2).saturating_sub(1));
    Ok(String::from_utf16_lossy(&text))
}

struct Handle(EVT_HANDLE);

impl Drop for Handle {
    fn drop(&mut self) {
        let _ = unsafe { EvtClose(self.0) };
    }
}

/// Its values have names in some versions of Windows and none in others, but always the same order.
fn parse(xml: &str) -> Option<Event> {
    let after = |text: &'_ str, mark: &str| text.split_once(mark).map(|(_, rest)| rest.to_string());
    let time = after(xml, "SystemTime=")?;
    let stamp: String =
        time.chars().skip(1).take_while(|c| *c != '\'' && *c != '"').filter(char::is_ascii_digit).collect();
    let stamp = format!("{stamp:0<17}").chars().take(17).collect();
    let values: Vec<&str> = xml
        .split("<Data")
        .skip(1)
        .map(|part| {
            part.split_once('>').and_then(|(_, rest)| rest.split_once("</Data>")).map_or("", |(value, _)| value)
        })
        .collect();
    let value = |i: usize| values.get(i).copied().unwrap_or("?");
    let what = if xml.contains("Application Hang") {
        "The window didn't answer and was closed".to_string()
    } else {
        let hex = |i| format!("0x{}", value(i).trim_start_matches("0x"));
        format!("The app crashed in {} at {}, code {}", value(3), hex(7), hex(6))
    };
    Some(Event { stamp, what })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_what_windows_wrote() {
        let old = "<Event><System><Provider Name='Application Error'/><TimeCreated SystemTime='2026-12-23T20:14:05.1234567Z'/>\
            </System><EventData><Data>rawboy-desktop.exe</Data><Data>1.0.0.0</Data><Data>67</Data><Data>rawboy_native.dll</Data>\
            <Data>0.0.0.0</Data><Data>67</Data><Data>c0000005</Data><Data>00000000001a2b3c</Data></EventData></Event>";
        let event = Event {
            stamp: "20261223201405123".into(),
            what: "The app crashed in rawboy_native.dll at 0x00000000001a2b3c, code 0xc0000005".into(),
        };
        assert_eq!(parse(old), Some(event));
        // Windows 11 names them, and writes the numbers its own way.
        let new = "<Event><System><Provider Name='Application Error'/><TimeCreated SystemTime='2026-12-23T20:14:05Z'/></System>\
            <EventData><Data Name='AppName'>a.exe</Data><Data Name='AppVersion'>1</Data><Data Name='AppTimeStamp'>6</Data>\
            <Data Name='ModuleName'>b.dll</Data><Data Name='ModuleVersion'/><Data Name='ModuleTimeStamp'>6</Data>\
            <Data Name='ExceptionCode'>0xc0000409</Data><Data Name='FaultingOffset'>0x12</Data></EventData></Event>";
        let event = parse(new).unwrap();
        assert_eq!(
            (event.stamp.as_str(), event.what.as_str()),
            ("20261223201405000", "The app crashed in b.dll at 0x12, code 0xc0000409")
        );
        assert_eq!(parse("<Event/>"), None);
    }

    #[test]
    fn asks_windows() {
        assert!(read("no-such-program.exe").unwrap().is_empty());
        assert!(of("a' or 'b").is_empty());
    }
}
