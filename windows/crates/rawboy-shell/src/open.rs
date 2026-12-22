use std::collections::BTreeMap;
use std::path::Path;

/// What the app is asked to open. The second argument of `ShellHost.onOpenPaths`' callback says what options are.
#[derive(Clone, Debug, Default, PartialEq, serde::Serialize)]
pub struct Open {
    pub paths: Vec<String>,
    pub options: BTreeMap<String, Vec<String>>,
}

impl Open {
    pub fn is_empty(&self) -> bool {
        self.paths.is_empty() && self.options.is_empty()
    }
}

/// Reads a command line, without the program's name: paths, then options with their values (`--auto a.raf folder`). Paths are
/// taken from [folder], where the app was started. A path that isn't there is left out; an option's value may be something
/// else, and stays as it is.
pub fn from_args(args: &[String], folder: &Path) -> Open {
    let mut open = Open::default();
    let mut option = None;
    for arg in args {
        if let Some(name) = arg.strip_prefix("--") {
            open.options.entry(name.to_string()).or_default();
            option = Some(name);
            continue;
        }
        let path = std::path::absolute(folder.join(arg)).ok().filter(|p| !arg.is_empty() && p.exists());
        let path = path.map(|p| p.to_string_lossy().into_owned());
        match option {
            Some(name) => open.options.get_mut(name).unwrap().push(path.unwrap_or_else(|| arg.clone())),
            None => open.paths.extend(path),
        }
    }
    open
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_command_line() {
        let dir = tempfile::tempdir().unwrap();
        let at = |name: &str| dir.path().join(name).to_string_lossy().into_owned();
        std::fs::write(at("Київ 1.raf"), "").unwrap();
        std::fs::create_dir(at("sub")).unwrap();
        let read = |args: &[&str]| from_args(&args.iter().map(|a| a.to_string()).collect::<Vec<_>>(), dir.path());

        assert!(read(&[]).is_empty());
        let open = read(&["Київ 1.raf", &at("sub"), "none.raf", "", r"sub\..\sub"]);
        assert_eq!(open.paths, [at("Київ 1.raf"), at("sub"), at("sub")]);
        assert!(open.options.is_empty());

        let open = read(&["--auto", "Київ 1.raf", "sub", "--import-as", "film", "--quiet"]);
        assert!(open.paths.is_empty());
        let options: Vec<_> = open.options.into_iter().collect();
        assert_eq!(
            options,
            [
                ("auto".into(), vec![at("Київ 1.raf"), at("sub")]),
                ("import-as".into(), vec!["film".into()]),
                ("quiet".into(), vec![]),
            ]
        );
    }
}
