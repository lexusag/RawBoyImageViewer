use std::collections::HashMap;
use std::sync::Mutex;

use tauri::menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Result, Runtime, Window};

/// `MenuEntry` in `ShellHost.ts`.
#[derive(serde::Deserialize)]
#[serde(untagged)]
pub enum Entry {
    Group {
        label: String,
        items: Vec<Entry>,
    },
    #[serde(rename_all = "camelCase")]
    Command {
        id: String,
        label: String,
        keys: Option<String>,
        #[serde(default = "yes")]
        enabled: bool,
        checked: Option<bool>,
    },
    Separator {
        #[serde(rename = "separator")]
        _separator: bool,
    },
}

fn yes() -> bool {
    true
}

#[derive(serde::Deserialize)]
pub struct Change {
    enabled: Option<bool>,
    checked: Option<bool>,
}

pub type Changes = HashMap<String, Change>;

enum Item<R: Runtime> {
    Plain(MenuItem<R>),
    Check(CheckMenuItem<R>),
}

/// The commands in the menu bar, by id.
pub struct Items<R: Runtime>(Mutex<HashMap<String, Item<R>>>);

impl<R: Runtime> Default for Items<R> {
    fn default() -> Self {
        Self(Mutex::default())
    }
}

impl<R: Runtime> Items<R> {
    pub fn update(&self, changes: &Changes) -> Result<()> {
        let items = self.0.lock().unwrap();
        for (id, change) in changes {
            match items.get(id) {
                Some(Item::Plain(item)) => {
                    change.enabled.map_or(Ok(()), |on| item.set_enabled(on))?;
                }
                Some(Item::Check(item)) => {
                    change.enabled.map_or(Ok(()), |on| item.set_enabled(on))?;
                    change.checked.map_or(Ok(()), |on| item.set_checked(on))?;
                }
                None => {}
            }
        }
        Ok(())
    }
}

pub fn set<R: Runtime>(window: &Window<R>, items: &Items<R>, entries: &[Entry]) -> Result<()> {
    let mut found = HashMap::new();
    let entries = build(window, entries, &mut found)?;
    let menu = Menu::with_items(window, &refs(&entries))?;
    *items.0.lock().unwrap() = found;
    if entries.is_empty() {
        window.remove_menu()?;
    } else {
        window.set_menu(menu)?;
    }
    Ok(())
}

type Built<R> = Vec<Box<dyn IsMenuItem<R>>>;

fn refs<R: Runtime>(items: &Built<R>) -> Vec<&dyn IsMenuItem<R>> {
    items.iter().map(|i| i.as_ref()).collect()
}

fn build<R: Runtime>(window: &Window<R>, entries: &[Entry], found: &mut HashMap<String, Item<R>>) -> Result<Built<R>> {
    let mut built: Built<R> = Vec::new();
    for entry in entries {
        built.push(match entry {
            Entry::Separator { .. } => Box::new(PredefinedMenuItem::separator(window)?),
            Entry::Group { label, items } => {
                Box::new(Submenu::with_items(window, label, true, &refs(&build(window, items, found)?))?)
            }
            Entry::Command { id, label, keys, enabled, checked } => {
                // Only shown: the page has the keyboard and handles the keys, so an accelerator here would never hear them.
                let label = keys.as_ref().map_or(label.clone(), |keys| format!("{label}\t{keys}"));
                if let Some(checked) = *checked {
                    let item = CheckMenuItem::with_id(window, id, label, *enabled, checked, None::<&str>)?;
                    found.insert(id.clone(), Item::Check(item.clone()));
                    Box::new(item)
                } else {
                    let item = MenuItem::with_id(window, id, label, *enabled, None::<&str>)?;
                    found.insert(id.clone(), Item::Plain(item.clone()));
                    Box::new(item)
                }
            }
        });
    }
    Ok(built)
}
