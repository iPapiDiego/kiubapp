use super::*;

#[test]
fn startup_removes_only_the_old_staged_folder_without_following_links() {
    let cache = std::env::temp_dir().join(format!("legacy-staged-{}", uuid::Uuid::new_v4()));
    let staged = cache.join("wa-media").join("staged");
    fs::create_dir_all(staged.join("old")).unwrap();
    fs::write(staged.join("old/private.pdf"), b"synthetic").unwrap();
    fs::write(cache.join("wa-media/downloaded.jpg"), b"synthetic").unwrap();
    DroppedFiles::purge_legacy(&cache);
    assert!(!staged.exists());
    assert!(cache.join("wa-media/downloaded.jpg").exists());

    #[cfg(unix)]
    {
        use std::os::unix::fs::symlink;
        let outside = cache.join("outside");
        fs::create_dir_all(outside.join("staged")).unwrap();
        fs::write(outside.join("staged/keep"), b"synthetic").unwrap();
        // La propia carpeta es un enlace.
        symlink(outside.join("staged"), &staged).unwrap();
        DroppedFiles::purge_legacy(&cache);
        assert!(outside.join("staged/keep").exists());
        // Un enlace dentro de la carpeta se quita sin seguirlo.
        fs::remove_file(&staged).unwrap();
        fs::create_dir_all(&staged).unwrap();
        symlink(&outside, staged.join("link")).unwrap();
        DroppedFiles::purge_legacy(&cache);
        assert!(!staged.exists());
        assert!(outside.join("staged/keep").exists());
        // La carpeta superior es un enlace.
        fs::remove_dir_all(cache.join("wa-media")).unwrap();
        symlink(&outside, cache.join("wa-media")).unwrap();
        DroppedFiles::purge_legacy(&cache);
        assert!(outside.join("staged/keep").exists());
    }
    fs::remove_dir_all(cache).unwrap();
}
