//! Load an explicit X-Plane installation's effective airport definitions.
use super::{airport_index::AirportIndex, airports};
use std::{
    collections::HashSet,
    fs,
    io::{self, BufReader, Read},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
};

const APT: &str = "Earth nav data/apt.dat";
const GLOBAL: &str = "*GLOBAL_AIRPORTS*";

fn invalid(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message.into())
}

struct Pack {
    path: PathBuf,
    enabled: bool,
}

fn packs(root: &Path, version: i32, text: &str) -> io::Result<Vec<Pack>> {
    if !(11000..13000).contains(&version) {
        return Err(invalid("Unsupported X-Plane version"));
    }
    let mut result = Vec::new();
    let mut global_seen = false;
    for row in text.lines() {
        let row = row.trim().trim_start_matches('\u{feff}');
        if row.is_empty()
            || row == "I"
            || row == "A"
            || row == "SCENERY"
            || row.starts_with('#')
            || row.starts_with("1000 Version")
        {
            continue;
        }
        let (enabled, path) = if let Some(path) = row.strip_prefix("SCENERY_PACK_DISABLED ") {
            (false, path.trim())
        } else if let Some(path) = row.strip_prefix("SCENERY_PACK ") {
            (true, path.trim())
        } else {
            return Err(invalid(format!("Unknown scenery_packs.ini row: {row}")));
        };
        if path.is_empty() {
            return Err(invalid("Empty scenery pack path"));
        }
        let path = if path == GLOBAL {
            if version < 12000 || global_seen {
                return Err(invalid("Invalid global airports entry"));
            }
            global_seen = true;
            root.join("Global Scenery/Global Airports")
        } else {
            root.join(path)
        };
        result.push(Pack { path, enabled });
    }
    if version >= 12000 && !global_seen {
        // Do not invent the precedence of XP12's global-airport marker.
        return Err(invalid(
            "X-Plane 12 scenery order has no global airports entry; refresh it in X-Plane",
        ));
    }
    if version < 12000 {
        result.push(Pack {
            path: root.join("Resources/default scenery/default apt dat"),
            enabled: true,
        });
    }
    Ok(result)
}

/// Caller selects the installation; this never searches arbitrary drives or changes scenery files.
pub fn load(root: &Path, version: i32) -> io::Result<AirportIndex> {
    load_cancellable(root, version, Arc::new(AtomicBool::new(false)))
}

fn check_cancelled(signal: &AtomicBool) -> io::Result<()> {
    if signal.load(Ordering::Acquire) {
        Err(io::Error::other("Scenery load cancelled"))
    } else {
        Ok(())
    }
}

struct CancellableRead<R>(R, Arc<AtomicBool>);
impl<R: Read> Read for CancellableRead<R> {
    fn read(&mut self, bytes: &mut [u8]) -> io::Result<usize> {
        check_cancelled(&self.1)?;
        self.0.read(bytes)
    }
}

pub fn load_cancellable(
    root: &Path,
    version: i32,
    cancelled: Arc<AtomicBool>,
) -> io::Result<AirportIndex> {
    check_cancelled(&cancelled)?;
    let root = root.canonicalize()?;
    let custom = root.join("Custom Scenery");
    let mut text = String::new();
    fs::File::open(custom.join("scenery_packs.ini"))?
        .take(4_194_305)
        .read_to_string(&mut text)?;
    if text.len() > 4_194_304 {
        return Err(invalid("Scenery order exceeds 4 MiB"));
    }
    let packs = packs(&root, version, &text)?;
    let mut listed = HashSet::new();
    let mut files = Vec::new();
    for pack in packs {
        check_cancelled(&cancelled)?;
        // Disabled or removed packs must not be loaded as an enabled fallback.
        if !pack.path.exists() {
            if pack.enabled {
                return Err(invalid(format!(
                    "Enabled scenery directory is missing: {}",
                    pack.path.display()
                )));
            }
            continue;
        }
        let path = pack.path.canonicalize()?;
        if !listed.insert(path.clone()) {
            return Err(invalid("Duplicate scenery directory"));
        }
        if !pack.enabled {
            continue;
        }
        let apt = path.join(APT);
        match fs::File::open(&apt) {
            Ok(file) => {
                let parsed =
                    airports::parse(BufReader::new(CancellableRead(file, cancelled.clone())))
                        .map_err(|e| invalid(format!("{}: {e}", apt.display())))?;
                files.push((apt.to_string_lossy().into_owned(), parsed));
            }
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                // Ordinary mesh/overlay packs need not contain airport records.
                if path.ends_with("Global Airports") || path.ends_with("default apt dat") {
                    return Err(invalid(format!(
                        "Default airport data is missing: {}",
                        apt.display()
                    )));
                }
            }
            Err(e) => return Err(e),
        }
    }
    // X-Plane adds newly installed packs to the order on startup. Refuse a stale
    // order instead of silently using a different airport layout for monitoring.
    for entry in fs::read_dir(&custom)? {
        check_cancelled(&cancelled)?;
        let path = entry?.path();
        if path.is_dir() && path.join(APT).is_file() && !listed.contains(&path.canonicalize()?) {
            return Err(invalid(format!(
                "Airport scenery is absent from scenery_packs.ini: {}",
                path.display()
            )));
        }
    }
    if files.is_empty() {
        return Err(invalid("No airport data was loaded"));
    }
    check_cancelled(&cancelled)?;
    AirportIndex::from_priority(files)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let root =
                std::env::temp_dir().join(format!("ciallo-scenery-{}", uuid::Uuid::new_v4()));
            fs::create_dir_all(root.join("Custom Scenery")).unwrap();
            Self(root)
        }
        fn pack(&self, path: &str, name: &str) {
            let apt = self.0.join(path).join(APT);
            fs::create_dir_all(apt.parent().unwrap()).unwrap();
            fs::write(apt, format!("I\n1200 synthetic\n1 0 0 0 TEST {name}\n99\n")).unwrap();
        }
        fn order(&self, text: &str) {
            fs::write(self.0.join("Custom Scenery/scenery_packs.ini"), text).unwrap();
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn xp12_priority_disabled_packs_and_spaces_are_preserved() {
        let f = Fixture::new();
        f.pack("Custom Scenery/Disabled Airport", "Disabled");
        f.pack("Custom Scenery/Custom Airport", "Custom");
        f.pack("Global Scenery/Global Airports", "Global");
        f.order("I\n1000 Version\nSCENERY\nSCENERY_PACK_DISABLED Custom Scenery/Disabled Airport/\nSCENERY_PACK Custom Scenery/Custom Airport/\nSCENERY_PACK *GLOBAL_AIRPORTS*\n");
        let data = load(&f.0, 12000).unwrap();
        assert_eq!(data.airports().len(), 1);
        assert_eq!(data.airports()[0].airport.name, "Custom");
        assert!(data.airports()[0].source.contains("Custom Airport"));
        f.order("SCENERY_PACK *GLOBAL_AIRPORTS*\nSCENERY_PACK Custom Scenery/Custom Airport/\nSCENERY_PACK_DISABLED Custom Scenery/Disabled Airport/\n");
        assert_eq!(
            load(&f.0, 12000).unwrap().airports()[0].airport.name,
            "Global"
        );
    }

    #[test]
    fn xp11_uses_legacy_default_after_custom_order() {
        let f = Fixture::new();
        f.pack("Resources/default scenery/default apt dat", "Default11");
        f.order("I\n1000 Version\nSCENERY\n");
        assert_eq!(
            load(&f.0, 11550).unwrap().airports()[0].airport.name,
            "Default11"
        );
    }

    #[test]
    fn missing_corrupt_or_unlisted_airport_data_never_silently_falls_back() {
        let f = Fixture::new();
        f.pack("Global Scenery/Global Airports", "Global");
        f.order("SCENERY_PACK *GLOBAL_AIRPORTS*\nSCENERY_PACK Custom Scenery/Missing/\n");
        assert!(load(&f.0, 12000).is_err());
        f.order("SCENERY_PACK *GLOBAL_AIRPORTS*\n");
        f.pack("Custom Scenery/New Airport", "New");
        assert!(load(&f.0, 12000).is_err());
        f.order("SCENERY_PACK Custom Scenery/New Airport/\nSCENERY_PACK *GLOBAL_AIRPORTS*\n");
        fs::write(f.0.join("Custom Scenery/New Airport").join(APT), "broken").unwrap();
        assert!(load(&f.0, 12000).is_err());
    }
}
