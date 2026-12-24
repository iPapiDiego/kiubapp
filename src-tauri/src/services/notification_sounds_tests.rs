//! Validación de archivos elegidos y resolución de elecciones.
use super::*;

fn dir() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("wa-sounds-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

/// WAV PCM mono de 8 bits a 100 Hz: `seconds` * 100 bytes de datos.
fn wav(seconds: u32) -> Vec<u8> {
    let data = seconds * 100;
    let mut out = b"RIFF".to_vec();
    out.extend((36 + data).to_le_bytes());
    out.extend(b"WAVEfmt ");
    out.extend(16u32.to_le_bytes());
    out.extend([1, 0, 1, 0]);
    out.extend(100u32.to_le_bytes());
    out.extend(100u32.to_le_bytes());
    out.extend([1, 0, 8, 0]);
    out.extend(b"data");
    out.extend(data.to_le_bytes());
    out.resize(out.len() + data as usize, 128);
    out
}

#[test]
fn imports_only_short_supported_regular_files() {
    let dir = dir();
    let library = SoundLibrary::new(&dir);
    let good = dir.join("campana.wav");
    fs::write(&good, wav(2)).unwrap();
    let sound = library.import(&good).unwrap();
    assert_eq!(
        (sound.label.as_str(), sound.ext.as_str()),
        ("campana", "wav")
    );
    let copy = library.custom_path(&sound);
    assert!(copy.is_file() && !copy.to_string_lossy().contains("campana"));
    for (name, bytes) in [
        ("largo.wav", wav(30)),
        ("texto.wav", b"no soy audio, de verdad".to_vec()),
    ] {
        fs::write(dir.join(name), bytes).unwrap();
        assert!(library.import(&dir.join(name)).is_err(), "{name}");
    }
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(&good, dir.join("enlace.wav")).unwrap();
        assert!(library.import(&dir.join("enlace.wav")).is_err());
    }
    library.remove(&sound);
    assert!(!copy.exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn choices_resolve_to_files_and_missing_ones_fall_back() {
    let dir = dir();
    let library = SoundLibrary::new(&dir);
    assert_eq!(library.resolve("none", Kind::Direct, &[]), None);
    let key = |choice: &str, kind| library.resolve(choice, kind, &[]).unwrap().key;
    assert_eq!(key("default", Kind::Direct), "builtin-mensaje");
    assert_eq!(key("default", Kind::Calls), "builtin-llamada");
    assert_eq!(key("builtin:cristal", Kind::Groups), "builtin-cristal");
    assert_eq!(key("custom:falta", Kind::Direct), "builtin-mensaje");
    assert!(!valid_choice("system:../../etc", &[]));
    assert!(!valid_choice("builtin:otro", &[]));
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn builtin_sounds_pass_the_same_validation() {
    for (name, bytes) in BUILTIN {
        let (seconds, ext) = crate::services::notification_audio_format::duration(bytes).unwrap();
        assert!(
            seconds > 0.4 && seconds <= 3.0 && ext == "wav",
            "{name} {seconds}"
        );
    }
}
