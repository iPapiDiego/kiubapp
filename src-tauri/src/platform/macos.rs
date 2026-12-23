//! Ajustes específicos para macOS (WKWebView, dock, menús y Keychain).

use std::sync::{Mutex, MutexGuard};
use tauri::window::{Effect, EffectState, EffectsBuilder};
use tauri::{App, AppHandle, RunEvent, Theme, Window};

/// Material nativo del shell. `UnderWindowBackground` es el material semántico
/// detrás de toda la ventana (dinámico según `NSAppearance`: claro u oscuro);
/// `Sidebar` está pensado para barras laterales y `HudWindow` es oscuro fijo.
/// `Active` mantiene el cristal estable al perder el foco.
const WINDOW_EFFECT: Effect = Effect::UnderWindowBackground;

/// Configuración del material nativo de la ventana para ambos esquemas.
pub(crate) fn window_effects() -> tauri::utils::config::WindowEffectsConfig {
    EffectsBuilder::new()
        .effect(WINDOW_EFFECT)
        .state(EffectState::Active)
        .build()
}

/// Configuración inicial específica para macOS.
pub fn setup(app: &App) -> Result<(), Box<dyn std::error::Error>> {
    use objc2_foundation::{ns_string, NSUserDefaults};

    let defaults = NSUserDefaults::standardUserDefaults();
    defaults.setBool_forKey(true, ns_string!("ApplePersistenceIgnoreState"));
    defaults.setBool_forKey(false, ns_string!("NSQuitAlwaysKeepsWindows"));
    observe_app_hide(app.handle().clone());
    observe_suspend(app.handle().clone());
    Ok(())
}

/// Prepara la ventana transparente con material nativo de macOS.
pub(crate) fn macos_window_builder(
    builder: tauri::window::WindowBuilder<'_, tauri::Wry, tauri::App>,
) -> tauri::window::WindowBuilder<'_, tauri::Wry, tauri::App> {
    builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .transparent(true)
        .effects(window_effects())
}

/// Plan de una actualización de apariencia nativa.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ThemePlan {
    /// Cambiar `NSApp.appearance` (claro/oscuro) o volver a seguir al sistema.
    set_theme: bool,
    /// Registrar la sincronización inicial del material creado por el builder.
    set_effects: bool,
}

/// Último estado aplicado a la ventana principal.
#[derive(Debug, Default)]
struct NativeThemeState {
    applied: Option<Option<Theme>>,
    effects_applied: bool,
}

impl NativeThemeState {
    fn plan(&self, target: Option<Theme>) -> ThemePlan {
        ThemePlan {
            set_theme: self.applied != Some(target),
            set_effects: !self.effects_applied,
        }
    }
}

static NATIVE_THEME: Mutex<NativeThemeState> = Mutex::new(NativeThemeState {
    applied: None,
    effects_applied: false,
});

fn lock_native_theme() -> MutexGuard<'static, NativeThemeState> {
    match NATIVE_THEME.lock() {
        Ok(guard) => guard,
        Err(poisoned) => poisoned.into_inner(),
    }
}

/// Aplica el scheme resuelto (`Some(Light/Dark)`) o «Sistema» (`None`) a la
/// apariencia de macOS. La vista nativa creada por el builder se conserva;
/// el material se actualiza por separado sin recrearla.
pub(crate) fn apply_window_theme(window: &Window, theme: Option<Theme>) -> tauri::Result<()> {
    let plan = lock_native_theme().plan(theme);
    if plan.set_theme {
        window.set_theme(theme)?;
        lock_native_theme().applied = Some(theme);
    }
    if plan.set_effects {
        // El builder ya instaló el efecto. No lo recreamos al sincronizar:
        // Tauri elimina la vista anterior antes de añadir la siguiente.
        lock_native_theme().effects_applied = true;
    }
    Ok(())
}

/// Identificador usado por window-vibrancy 0.8 para su NSVisualEffectView.
/// Si cambia la vista, se conserva el efecto anterior y se devuelve error.
const VIBRANCY_VIEW_TAG: isize = 91376254;

fn native_material(
    material: crate::commands::shell::WindowMaterial,
) -> objc2_app_kit::NSVisualEffectMaterial {
    use crate::commands::shell::WindowMaterial;
    use objc2_app_kit::NSVisualEffectMaterial as M;
    match material {
        // `None` oculta la vista; este valor solo actúa como respaldo al restaurarla.
        WindowMaterial::None | WindowMaterial::UnderWindow => M::UnderWindowBackground,
        WindowMaterial::Sidebar => M::Sidebar,
        WindowMaterial::Hud => M::HUDWindow,
        WindowMaterial::Popover => M::Popover,
        WindowMaterial::Menu => M::Menu,
        WindowMaterial::UnderPage => M::UnderPageBackground,
        WindowMaterial::Sheet => M::Sheet,
        WindowMaterial::Titlebar => M::Titlebar,
        WindowMaterial::WindowBackground => M::WindowBackground,
        WindowMaterial::ContentBackground => M::ContentBackground,
        WindowMaterial::Tooltip => M::ToolTip,
        WindowMaterial::FullScreenUi => M::FullScreenUI,
    }
}

/// Intensidad del efecto nativo: constante hasta 25 %, después lineal hasta cero.
fn native_effect_alpha(transparency: f64) -> f64 {
    ((100.0 - transparency.clamp(0.0, 100.0)) / 75.0).clamp(0.0, 1.0)
}

/// Alfa de la vista de efecto. Con alfa menor que 1 el fondo sin desenfocar se filtra,
/// así que «Acrílico» (`Hud`) se queda en 1 y la transparencia solo cambia el velo CSS.
fn material_alpha(material: crate::commands::shell::WindowMaterial, transparency: f64) -> f64 {
    match material {
        crate::commands::shell::WindowMaterial::Hud => 1.0,
        _ => native_effect_alpha(transparency),
    }
}

/// Cambia el material existente en el hilo principal; `None` oculta la vista de efecto.
fn update_material_view(
    window: &Window,
    material: crate::commands::shell::WindowMaterial,
    transparency: Option<u8>,
) -> Result<(), ()> {
    use objc2_app_kit::{NSView, NSVisualEffectState, NSVisualEffectView};
    let ptr = window.ns_view().map_err(|_| ())?;
    // SAFETY: Tauri entrega el NSView de esta ventana viva y la llamada se
    // ejecuta en el hilo principal. Se comprueba el tipo antes de usar la vista.
    let view = unsafe { (ptr as *const NSView).as_ref() }.ok_or(())?;
    let effect = view.viewWithTag(VIBRANCY_VIEW_TAG).ok_or(())?;
    let effect = effect.downcast::<NSVisualEffectView>().map_err(|_| ())?;
    let hidden = matches!(material, crate::commands::shell::WindowMaterial::None);
    effect.setAlphaValue(material_alpha(
        material,
        f64::from(transparency.unwrap_or(0)),
    ));
    effect.setHidden(hidden);
    if !hidden {
        effect.setState(NSVisualEffectState::Active);
        effect.setMaterial(native_material(material));
    }
    Ok(())
}

/// Aplica materiales de la lista permitida o desactiva su vista con `None`.
pub(crate) fn apply_window_material(
    window: &Window,
    material: crate::commands::shell::WindowMaterial,
    transparency: Option<u8>,
) -> Result<(), ()> {
    if objc2::MainThreadMarker::new().is_some() {
        return update_material_view(window, material, transparency);
    }
    let (tx, rx) = std::sync::mpsc::sync_channel(1);
    let target = window.clone();
    window
        .run_on_main_thread(move || {
            let _ = tx.send(update_material_view(&target, material, transparency));
        })
        .map_err(|_| ())?;
    rx.recv().map_err(|_| ())?
}

/// Deja pasar el material nativo a través de la webview local.
pub(crate) fn macos_shell_builder(
    builder: tauri::webview::WebviewBuilder<tauri::Wry>,
) -> tauri::webview::WebviewBuilder<tauri::Wry> {
    builder.transparent(true)
}

/// Muestra y enfoca la ventana principal cuando macOS reabre la aplicación desde el Dock.
pub fn handle_run_event(app: &AppHandle, event: &RunEvent) {
    if let RunEvent::Reopen { .. } = event {
        crate::services::window::show_main_window(app);
    }
    if matches!(event, RunEvent::Exit) {
        remove_hide_observer();
        SUSPEND_OBSERVERS.with(|slot| slot.borrow_mut().clear());
    }
}

thread_local! {
    static HIDE_OBSERVER: std::cell::RefCell<Option<objc2::rc::Retained<objc2::runtime::ProtocolObject<dyn objc2_foundation::NSObjectProtocol>>>> = const { std::cell::RefCell::new(None) };
}

fn observe_app_hide(app: AppHandle) {
    use block2::RcBlock;
    use objc2_app_kit::NSApplicationWillHideNotification;
    use objc2_foundation::{NSNotification, NSNotificationCenter};
    use std::ptr::NonNull;
    use tauri::Manager;

    let callback = RcBlock::new(move |_: NonNull<NSNotification>| {
        if let Some(voice) = app.try_state::<crate::services::voice::VoiceService>() {
            voice.set_visible(false);
        }
    });
    // SAFETY: the notification name is provided by AppKit and the block owns its AppHandle.
    let observer = unsafe {
        NSNotificationCenter::defaultCenter().addObserverForName_object_queue_usingBlock(
            Some(NSApplicationWillHideNotification),
            None,
            None,
            &callback,
        )
    };
    HIDE_OBSERVER.with(|slot| *slot.borrow_mut() = Some(observer));
}

fn remove_hide_observer() {
    HIDE_OBSERVER.with(|slot| {
        if let Some(observer) = slot.borrow_mut().take() {
            // SAFETY: this is the exact observer returned by NSNotificationCenter.
            unsafe {
                objc2_foundation::NSNotificationCenter::defaultCenter()
                    .removeObserver((*observer).as_ref());
            }
        }
    });
}

/// Observador de un aviso del sistema; se retira al soltarlo.
struct Observer {
    center: objc2::rc::Retained<objc2_foundation::NSNotificationCenter>,
    token:
        objc2::rc::Retained<objc2::runtime::ProtocolObject<dyn objc2_foundation::NSObjectProtocol>>,
}
impl Drop for Observer {
    fn drop(&mut self) {
        // SAFETY: es el objeto que devolvió este mismo centro al registrarse.
        unsafe { self.center.removeObserver((*self.token).as_ref()) }
    }
}

thread_local! {
    static SUSPEND_OBSERVERS: std::cell::RefCell<Vec<Observer>> = const { std::cell::RefCell::new(Vec::new()) };
}

fn observe(
    center: objc2::rc::Retained<objc2_foundation::NSNotificationCenter>,
    name: &objc2_foundation::NSString,
    action: impl Fn() + 'static,
) -> Observer {
    let callback = block2::RcBlock::new(
        move |_: std::ptr::NonNull<objc2_foundation::NSNotification>| action(),
    );
    // SAFETY: sin objeto ni cola; el bloque posee todo lo que captura y los
    // avisos del sistema llegan en el hilo principal.
    let token = unsafe {
        center.addObserverForName_object_queue_usingBlock(Some(name), None, None, &callback)
    };
    Observer { center, token }
}

/// Bloquea (solo si hay PIN) al suspender, bloquear la pantalla o cambiar de usuario.
fn observe_suspend(app: AppHandle) {
    use objc2_app_kit::{
        NSWorkspace, NSWorkspaceDidWakeNotification, NSWorkspaceSessionDidResignActiveNotification,
        NSWorkspaceWillSleepNotification,
    };
    use objc2_foundation::{ns_string, NSDistributedNotificationCenter};
    let waking = app.clone();
    let wake = move || {
        use tauri::Manager;
        if let Some(updater) = waking.try_state::<crate::services::updater::UpdaterService>() {
            updater.wake();
        }
    };
    let lock = move || {
        use tauri::Manager;
        if let Some(service) = app.try_state::<crate::services::lock::LockService>() {
            let _ = service.apply(&app, crate::services::lock::Operation::Lock);
        }
    };
    let workspace = NSWorkspace::sharedWorkspace().notificationCenter();
    let session = NSDistributedNotificationCenter::defaultCenter().into_super();
    // SAFETY: nombres constantes que publica AppKit.
    let (sleep, resign, woke) = unsafe {
        (
            NSWorkspaceWillSleepNotification,
            NSWorkspaceSessionDidResignActiveNotification,
            NSWorkspaceDidWakeNotification,
        )
    };
    let observers = vec![
        observe(workspace.clone(), woke, wake),
        observe(workspace.clone(), sleep, lock.clone()),
        observe(workspace, resign, lock.clone()),
        observe(session, ns_string!("com.apple.screenIsLocked"), lock),
    ];
    SUSPEND_OBSERVERS.with(|slot| *slot.borrow_mut() = observers);
}

/// Limpia los tipos solicitados en el almacén de WKWebView y avisa al terminar.
pub fn clear_webview_data(
    webview: tauri::webview::PlatformWebview,
    all: bool,
    finished: impl FnOnce(bool) + Send + 'static,
) {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_foundation::{NSDate, NSSet};
    use objc2_web_kit::{
        WKWebView, WKWebsiteDataStore, WKWebsiteDataTypeDiskCache, WKWebsiteDataTypeMemoryCache,
        WKWebsiteDataTypeOfflineWebApplicationCache,
    };
    use std::sync::Mutex;

    let Some(mtm) = MainThreadMarker::new() else {
        finished(false);
        return;
    };
    // Tauri garantiza que with_webview ejecuta este cierre en el hilo principal
    // y entrega un WKWebView válido durante el cierre.
    unsafe {
        let Some(view) = (webview.inner() as *const WKWebView).as_ref() else {
            finished(false);
            return;
        };
        let store = view.configuration().websiteDataStore();
        let types = if all {
            WKWebsiteDataStore::allWebsiteDataTypes(mtm)
        } else {
            NSSet::from_slice(&[
                WKWebsiteDataTypeDiskCache,
                WKWebsiteDataTypeMemoryCache,
                WKWebsiteDataTypeOfflineWebApplicationCache,
            ])
        };
        let callback = Mutex::new(Some(finished));
        let block = RcBlock::new(move || {
            if let Ok(mut callback) = callback.lock() {
                if let Some(callback) = callback.take() {
                    callback(true);
                }
            }
        });
        let since = NSDate::dateWithTimeIntervalSince1970(0.0);
        store.removeDataOfTypes_modifiedSince_completionHandler(&types, &since, &block);
    }
}

/// Limpia el almacén WKWebView compartido sin crear la vista antigua.
pub(crate) fn clear_legacy_store(finished: impl FnOnce(bool) + Send + 'static) {
    use block2::RcBlock;
    use objc2::MainThreadMarker;
    use objc2_foundation::NSDate;
    use objc2_web_kit::WKWebsiteDataStore;
    use std::sync::Mutex;
    let Some(mtm) = MainThreadMarker::new() else {
        finished(false);
        return;
    };
    // El llamador usa run_on_main_thread; el almacén predeterminado es el que usaba la vista antigua.
    unsafe {
        let store = WKWebsiteDataStore::defaultDataStore(mtm);
        let types = WKWebsiteDataStore::allWebsiteDataTypes(mtm);
        let callback = Mutex::new(Some(finished));
        let block = RcBlock::new(move || {
            if let Ok(mut callback) = callback.lock() {
                if let Some(callback) = callback.take() {
                    callback(true);
                }
            }
        });
        let since = NSDate::dateWithTimeIntervalSince1970(0.0);
        store.removeDataOfTypes_modifiedSince_completionHandler(&types, &since, &block);
    }
}

#[cfg(test)]
#[path = "macos_suspend_tests.rs"]
mod suspend_tests;

#[cfg(test)]
mod window_material_tests {
    use super::*;

    #[test]
    fn legacy_none_keeps_blur_and_materials_are_mapped() {
        use crate::commands::shell::WindowMaterial;
        use objc2_app_kit::NSVisualEffectMaterial as M;
        assert_eq!(
            native_material(WindowMaterial::None),
            M::UnderWindowBackground
        );
        assert_eq!(
            native_material(WindowMaterial::UnderPage),
            M::UnderPageBackground
        );
        assert_eq!(native_material(WindowMaterial::Hud), M::HUDWindow);
        assert_eq!(native_material(WindowMaterial::Sidebar), M::Sidebar);
    }

    #[test]
    fn material_is_under_window_background_and_stays_active() {
        let effects = window_effects();
        assert_eq!(effects.effects, vec![Effect::UnderWindowBackground]);
        assert_eq!(effects.state, Some(EffectState::Active));
    }

    #[test]
    fn transparency_curve_is_bounded_and_monotone() {
        assert_eq!(native_effect_alpha(-1.0), 1.0);
        assert_eq!(native_effect_alpha(0.0), 1.0);
        assert_eq!(native_effect_alpha(25.0), 1.0);
        assert_eq!(native_effect_alpha(100.0), 0.0);
        assert_eq!(native_effect_alpha(110.0), 0.0);
        for value in 0..100 {
            assert!(native_effect_alpha(value as f64) >= native_effect_alpha((value + 1) as f64));
        }
    }

    #[test]
    fn acrylic_never_lets_the_sharp_background_through() {
        use crate::commands::shell::WindowMaterial;
        for value in 0..=100 {
            assert_eq!(material_alpha(WindowMaterial::Hud, f64::from(value)), 1.0);
        }
        assert_eq!(material_alpha(WindowMaterial::Popover, 100.0), 0.0);
    }

    #[test]
    fn first_sync_applies_theme_and_material_once() {
        let state = NativeThemeState::default();
        assert_eq!(
            state.plan(Some(Theme::Dark)),
            ThemePlan {
                set_theme: true,
                set_effects: true,
            }
        );
        assert_eq!(
            state.plan(None),
            ThemePlan {
                set_theme: true,
                set_effects: true,
            }
        );
    }

    #[test]
    fn later_theme_changes_only_update_appearance_without_recreating_material() {
        let state = NativeThemeState {
            applied: Some(Some(Theme::Light)),
            effects_applied: true,
        };
        assert_eq!(
            state.plan(Some(Theme::Dark)),
            ThemePlan {
                set_theme: true,
                set_effects: false,
            }
        );
        assert_eq!(
            state.plan(None),
            ThemePlan {
                set_theme: true,
                set_effects: false,
            }
        );
    }

    #[test]
    fn repeated_scheme_is_a_noop() {
        let state = NativeThemeState {
            applied: Some(Some(Theme::Dark)),
            effects_applied: true,
        };
        assert_eq!(
            state.plan(Some(Theme::Dark)),
            ThemePlan {
                set_theme: false,
                set_effects: false,
            }
        );
        let system = NativeThemeState {
            applied: Some(None),
            effects_applied: true,
        };
        assert_eq!(
            system.plan(None),
            ThemePlan {
                set_theme: false,
                set_effects: false,
            }
        );
    }
}
