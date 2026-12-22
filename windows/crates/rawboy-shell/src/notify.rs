use rawboy_host::{ErrorCode, HostError, Result};
use windows::core::HSTRING;
use windows::UI::Notifications::{ToastNotification, ToastNotificationManager, ToastTemplateType};

/// Shows a notification from the app [id], called [name] there.
pub fn show(id: &str, name: &str, title: &str, body: &str) -> Result<()> {
    let failed =
        |e: windows::core::Error| HostError::new(ErrorCode::Io, format!("The notification can't be shown: {e}"));
    // Windows shows none for an app it doesn't know, and one that was never installed is unknown.
    windows_registry::CURRENT_USER
        .create(format!(r"Software\Classes\AppUserModelId\{id}"))
        .and_then(|key| key.set_string("DisplayName", name))
        .map_err(|e| HostError::new(ErrorCode::Io, format!("The notification can't be shown: {e}")))?;
    let show = || {
        let content = ToastNotificationManager::GetTemplateContent(ToastTemplateType::ToastText02)?;
        let texts = content.GetElementsByTagName(&HSTRING::from("text"))?;
        for (i, text) in [title, body].into_iter().enumerate() {
            texts.Item(i as u32)?.AppendChild(&content.CreateTextNode(&HSTRING::from(text))?)?;
        }
        let toast = ToastNotification::CreateToastNotification(&content)?;
        ToastNotificationManager::CreateToastNotifierWithId(&HSTRING::from(id))?.Show(&toast)
    };
    show().map_err(failed)
}
