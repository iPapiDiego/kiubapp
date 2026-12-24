use super::*;
use std::fs;

fn dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("kiub-desktop-{name}-{}", uuid::Uuid::new_v4()));
    fs::create_dir_all(&dir).unwrap();
    dir
}

const ENTRY: DesktopEntry = DesktopEntry {
    name: "Mi \\ chat",
    exec: "/opt/con espacio/app",
    icon: "/home/u/icon.png",
};

#[test]
fn writes_an_escaped_user_entry_and_removes_it_on_restore() {
    let apps = dir("new").join("applications");
    write_entry(&apps, "KiubApp.desktop", &ENTRY).unwrap();
    let text = fs::read_to_string(apps.join("KiubApp.desktop")).unwrap();
    assert!(text.contains("Name=Mi \\\\ chat\n"));
    assert!(text.contains("Exec=\"/opt/con espacio/app\"\n"));
    assert!(text.contains("StartupWMClass=whatsapp-app\n"));
    write_entry(&apps, "KiubApp.desktop", &ENTRY).unwrap();
    restore_entry(&apps, "KiubApp.desktop").unwrap();
    assert!(!apps.join("KiubApp.desktop").exists());
}

#[test]
fn an_entry_made_by_someone_else_comes_back_on_restore() {
    let apps = dir("installer");
    fs::write(apps.join("whatsapp-app.desktop"), "original").unwrap();
    write_entry(&apps, "whatsapp-app.desktop", &ENTRY).unwrap();
    write_entry(&apps, "whatsapp-app.desktop", &ENTRY).unwrap();
    restore_entry(&apps, "whatsapp-app.desktop").unwrap();
    assert_eq!(
        fs::read_to_string(apps.join("whatsapp-app.desktop")).unwrap(),
        "original"
    );
}

#[test]
fn restore_never_deletes_a_file_it_did_not_write() {
    let apps = dir("foreign");
    fs::write(apps.join("KiubApp.desktop"), "ajeno").unwrap();
    restore_entry(&apps, "KiubApp.desktop").unwrap();
    assert!(apps.join("KiubApp.desktop").exists());
}
