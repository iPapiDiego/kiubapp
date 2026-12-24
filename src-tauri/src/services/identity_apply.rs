//! Lleva el nombre y el icono elegidos a la ventana, los menús, la bandeja y el sistema.

use crate::services::identity::IdentityService;
use crate::services::window::MAIN_WINDOW_LABEL;
use crate::services::{tray, window};
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager};

/// Aplica la identidad guardada y avisa a la interfaz.
pub fn apply(app: &AppHandle) {
    let service = app.state::<IdentityService>();
    service.publish();
    let view = service.view();
    let icon = service.icon_file().unwrap_or_else(|_| {
        eprintln!("No se pudo preparar el icono elegido");
        None
    });
    if let Some(main) = app.get_window(MAIN_WINDOW_LABEL) {
        let _ = main.set_title(&view.name);
    }
    if window::create_app_menu(app).is_err() || tray::refresh(app, icon.as_deref()).is_err() {
        eprintln!("No se pudo actualizar el menú o la bandeja");
    }
    apply_system_icon(app, icon, view.customized.then_some(view.name.as_str()));
    let _ = app.emit("identity://changed", view);
}

#[cfg(target_os = "macos")]
fn apply_system_icon(app: &AppHandle, icon: Option<PathBuf>, _custom_name: Option<&str>) {
    let _ = app.run_on_main_thread(move || crate::platform::set_dock_icon(icon.as_deref()));
}

/// Icono de la ventana y entrada del menú de aplicaciones del usuario.
#[cfg(target_os = "linux")]
fn apply_system_icon(app: &AppHandle, icon: Option<PathBuf>, custom_name: Option<&str>) {
    use crate::platform::desktop_entry::{restore_entry, write_entry, DesktopEntry};

    let image = match &icon {
        Some(path) => tauri::image::Image::from_path(path).ok(),
        None => app.default_window_icon().cloned(),
    };
    if let (Some(main), Some(image)) = (app.get_window(MAIN_WINDOW_LABEL), image) {
        let _ = main.set_icon(image);
    }
    let Ok(apps) = app.path().data_dir().map(|dir| dir.join("applications")) else {
        return;
    };
    let appimage = std::env::var("APPIMAGE").ok();
    // El instalador del AppImage crea su propia entrada: se tapa esa para no duplicarla.
    let file = if appimage.is_some() && apps.join("whatsapp-app.desktop").exists() {
        "whatsapp-app.desktop"
    } else {
        "KiubApp.desktop"
    };
    let result = match custom_name {
        None => restore_entry(&apps, file),
        Some(name) => {
            let exec = appimage.or_else(|| {
                std::env::current_exe()
                    .ok()
                    .map(|path| path.to_string_lossy().into_owned())
            });
            let icon = icon.map(|path| path.to_string_lossy().into_owned());
            exec.map_or(Ok(()), |exec| {
                let entry = DesktopEntry {
                    name,
                    exec: &exec,
                    icon: icon.as_deref().unwrap_or("whatsapp-app"),
                };
                write_entry(&apps, file, &entry)
            })
        }
    };
    if result.is_err() {
        eprintln!("No se pudo actualizar la entrada del menú de aplicaciones");
    }
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn apply_system_icon(_app: &AppHandle, _icon: Option<PathBuf>, _custom_name: Option<&str>) {}
