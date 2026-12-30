//! Respaldo de renombrado exclusivo con errores de sistema de archivos simulados.
use super::*;

#[test]
fn respaldo_mueve_solo_si_el_destino_no_existe() {
    for code in [libc::EINVAL, libc::ENOSYS, libc::ENOTSUP] {
        let root = std::env::temp_dir().join(format!("kiub-rename-{}", uuid::Uuid::new_v4()));
        fs::create_dir(&root).unwrap();
        let from = root.join("origen");
        let to = root.join("destino");
        fs::write(&from, "origen").unwrap();
        fs::write(&to, "destino").unwrap();
        assert_eq!(
            finish_rename(&from, &to, Err(io::Error::from_raw_os_error(code)))
                .unwrap_err()
                .kind(),
            io::ErrorKind::AlreadyExists
        );
        assert_eq!(fs::read_to_string(&from).unwrap(), "origen");
        assert_eq!(fs::read_to_string(&to).unwrap(), "destino");
        fs::remove_file(&to).unwrap();
        finish_rename(&from, &to, Err(io::Error::from_raw_os_error(code))).unwrap();
        assert!(!from.exists());
        assert_eq!(fs::read_to_string(&to).unwrap(), "origen");
        fs::remove_dir_all(root).unwrap();
    }
}

#[test]
fn un_error_ajeno_no_activa_respaldo() {
    let error = finish_rename(
        Path::new("origen"),
        Path::new("destino"),
        Err(io::Error::from_raw_os_error(libc::EACCES)),
    )
    .unwrap_err();
    assert_eq!(error.raw_os_error(), Some(libc::EACCES));
}
