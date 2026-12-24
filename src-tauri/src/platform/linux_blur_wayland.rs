//! Desenfoque de fondo en Wayland nativo: `ext-background-effect-v1` (KWin 6.7+) o el
//! protocolo de KWin. Usa la conexión de GDK con una cola propia: no le quita eventos.
//! Sin dependencias de GTK: recibe los punteros nativos.

use std::ffi::c_void;
use wayland_client::backend::{Backend, ObjectId};
use wayland_client::globals::{registry_queue_init, GlobalListContents};
use wayland_client::protocol::{
    wl_compositor::WlCompositor, wl_region::WlRegion, wl_registry::WlRegistry,
    wl_surface::WlSurface,
};
use wayland_client::{delegate_noop, Connection, Dispatch, EventQueue, Proxy, QueueHandle, WEnum};
use wayland_protocols::ext::background_effect::v1::client::{
    ext_background_effect_manager_v1::{self, Capability, ExtBackgroundEffectManagerV1},
    ext_background_effect_surface_v1::ExtBackgroundEffectSurfaceV1,
};
use wayland_protocols_plasma::blur::client::{
    org_kde_kwin_blur::OrgKdeKwinBlur, org_kde_kwin_blur_manager::OrgKdeKwinBlurManager,
};

/// Zona en coordenadas de la superficie: x, y, ancho, alto.
pub type Rect = [i32; 4];

#[derive(Default)]
struct State {
    blur_capability: bool,
}

enum Manager {
    Standard(ExtBackgroundEffectManagerV1),
    Kde(OrgKdeKwinBlurManager),
}

enum Effect {
    Standard(ExtBackgroundEffectSurfaceV1),
    Kde(OrgKdeKwinBlur),
}

pub struct WaylandBlur {
    connection: Connection,
    queue: EventQueue<State>,
    state: State,
    compositor: WlCompositor,
    manager: Manager,
    /// Superficie (puntero), zona y efecto vigentes: evita repetir peticiones.
    current: Option<(usize, Vec<Rect>, Effect, WlSurface)>,
}

impl WaylandBlur {
    /// `None` si el compositor no anuncia ningún desenfoque.
    ///
    /// # Safety
    /// `display` debe ser el `wl_display` vivo de GDK y seguir vivo mientras exista `Self`.
    pub unsafe fn connect(display: *mut c_void) -> Option<Self> {
        if display.is_null() {
            return None;
        }
        // SAFETY: lo garantiza quien llama; la conexión ajena no se cierra al soltarla.
        let backend = unsafe { Backend::from_foreign_display(display.cast()) };
        let connection = Connection::from_backend(backend);
        let (globals, mut queue) = registry_queue_init::<State>(&connection).ok()?;
        let handle = queue.handle();
        let compositor: WlCompositor = globals.bind(&handle, 1..=4, ()).ok()?;
        let mut state = State::default();
        let standard: Option<ExtBackgroundEffectManagerV1> = globals.bind(&handle, 1..=1, ()).ok();
        let mut manager = None;
        if let Some(standard) = standard {
            // Las capacidades llegan al enlazar el global.
            queue.roundtrip(&mut state).ok()?;
            if state.blur_capability {
                manager = Some(Manager::Standard(standard));
            }
        }
        let manager = match manager {
            Some(manager) => manager,
            None => Manager::Kde(globals.bind(&handle, 1..=1, ()).ok()?),
        };
        Some(Self {
            connection,
            queue,
            state,
            compositor,
            manager,
            current: None,
        })
    }

    /// Desenfoca `rects` detrás de la superficie. Se aplica con el siguiente commit de GTK.
    ///
    /// # Safety
    /// `surface` debe ser un `wl_surface` vivo de la misma conexión.
    pub unsafe fn apply(&mut self, surface: *mut c_void, rects: &[Rect]) -> bool {
        let key = surface as usize;
        if matches!(&self.current, Some((s, r, ..)) if *s == key && r == rects) {
            return false;
        }
        let _ = self.queue.dispatch_pending(&mut self.state);
        if !matches!(&self.current, Some((s, ..)) if *s == key) {
            self.clear();
            // SAFETY: puntero vivo según el contrato de esta función.
            let id = unsafe { ObjectId::from_ptr(WlSurface::interface(), surface.cast()) };
            let Ok(surface) = id.and_then(|id| WlSurface::from_id(&self.connection, id)) else {
                return false;
            };
            let handle = self.queue.handle();
            let effect = match &self.manager {
                Manager::Standard(m) => {
                    Effect::Standard(m.get_background_effect(&surface, &handle, ()))
                }
                Manager::Kde(m) => Effect::Kde(m.create(&surface, &handle, ())),
            };
            self.current = Some((key, Vec::new(), effect, surface));
        }
        let handle = self.queue.handle();
        let region = self.compositor.create_region(&handle, ());
        for rect in rects {
            region.add(rect[0], rect[1], rect[2], rect[3]);
        }
        if let Some((_, current, effect, _)) = &mut self.current {
            *current = rects.to_vec();
            match effect {
                Effect::Standard(effect) => effect.set_blur_region(Some(&region)),
                Effect::Kde(effect) => {
                    effect.set_region(Some(&region));
                    effect.commit();
                }
            }
        }
        region.destroy();
        let _ = self.connection.flush();
        true
    }

    /// Suelta el efecto. Solo destruye el objeto propio: vale aunque GTK ya haya
    /// destruido la superficie al ocultar la ventana.
    pub fn clear(&mut self) {
        match self.current.take() {
            Some((_, _, Effect::Standard(effect), _)) => effect.destroy(),
            Some((_, _, Effect::Kde(effect), _)) => effect.release(),
            None => return,
        }
        let _ = self.connection.flush();
    }

    /// Quita el desenfoque de una superficie que sigue viva (ajuste apagado).
    pub fn disable(&mut self) {
        if let (Manager::Kde(manager), Some((.., surface))) = (&self.manager, &self.current) {
            manager.unset(surface);
        }
        self.clear();
    }
}

impl Dispatch<WlRegistry, GlobalListContents> for State {
    fn event(
        _: &mut Self,
        _: &WlRegistry,
        _: <WlRegistry as Proxy>::Event,
        _: &GlobalListContents,
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
    }
}

impl Dispatch<ExtBackgroundEffectManagerV1, ()> for State {
    fn event(
        state: &mut Self,
        _: &ExtBackgroundEffectManagerV1,
        event: ext_background_effect_manager_v1::Event,
        _: &(),
        _: &Connection,
        _: &QueueHandle<Self>,
    ) {
        if let ext_background_effect_manager_v1::Event::Capabilities {
            flags: WEnum::Value(flags),
        } = event
        {
            state.blur_capability = flags.contains(Capability::Blur);
        }
    }
}

delegate_noop!(State: WlCompositor);
delegate_noop!(State: WlRegion);
delegate_noop!(State: ignore WlSurface);
delegate_noop!(State: ExtBackgroundEffectSurfaceV1);
delegate_noop!(State: OrgKdeKwinBlur);
delegate_noop!(State: OrgKdeKwinBlurManager);
