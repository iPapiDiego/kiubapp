//! Pruebas de aislamiento para rutas de caché con directorios temporales.

use std::fs;
use std::time::{SystemTime, UNIX_EPOCH};
use whatsapp_app_lib::services::cache::path_is_within_root;

#[test]
fn rejects_parent_components_and_symlinks_outside_root() -> Result<(), Box<dyn std::error::Error>> {
    let id = SystemTime::now().duration_since(UNIX_EPOCH)?.as_nanos();
    let base =
        std::env::temp_dir().join(format!("whatsapp-cache-guard-{}-{id}", std::process::id()));
    let root = base.join("cache");
    let outside = base.join("outside");
    fs::create_dir_all(&root)?;
    fs::create_dir_all(&outside)?;
    let inside = root.join("entry");
    fs::write(&inside, b"test")?;
    assert!(path_is_within_root(&inside, &root));
    assert!(!path_is_within_root(&root, &root));
    assert!(!path_is_within_root(
        &root.join("..").join("outside"),
        &root
    ));
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&outside, root.join("link"))?;
        assert!(!path_is_within_root(&root.join("link"), &root));
    }
    fs::remove_dir_all(base)?;
    Ok(())
}
