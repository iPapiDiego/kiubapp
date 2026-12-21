# Arquitectura

Guía técnica de la estructura, capas y contratos de `whatsapp-app`: cliente de escritorio para WhatsApp Web en **macOS** y **Linux**, construido con **Tauri v2 (Rust)** y **Astro + Tailwind CSS + TypeScript**, usando **Bun** como runtime, gestor de paquetes y runner de tests.

> Reglas de desarrollo y convenciones obligatorias: [`CLAUDE.md`](../CLAUDE.md) y [`AGENTS.md`](../AGENTS.md). Seguridad y caché: [`SECURITY_AND_CACHE.md`](./SECURITY_AND_CACHE.md).

## Visión general

```text
┌────────────────────────────── Frontend (src/) ──────────────────────────────┐
│  pages/  layouts/  components/{ui,whatsapp}  scripts/  styles/global.css    │
│  lib/tauri/* (wrappers tipados)  lib/platform.ts  lib/logger.ts  types/    │
└───────────────────────────────┬─────────────────────────────────────────────┘
                                │  invoke / listen (IPC tipado)
┌───────────────────────────────▼─────────────────────────────────────────────┐
│                         Backend Tauri v2 (src-tauri/)                      │
│  commands/{app,whatsapp}   services/{cache,navigation,window,notifications}│
│  platform/{macos,linux}    utils/error.rs   capabilities/                  │
└─────────────────────────────────────────────────────────────────────────────┘
```

- **Frontend**: Astro genera la interfaz estática (`dist/`) y Tailwind CSS v4 aporta estilos. El JS de cliente se mantiene mínimo y ligero.
- **Backend**: Rust gestiona ventana, ciclo de vida, instancia única, caché, permisos y código específico por SO.
- **Comunicación**: todo cruza por comandos `#[tauri::command]` con wrapper tipado en `src/lib/tauri/` y tipos compartidos en `src/types/`.

## Frontend (`src/`)

| Ruta | Responsabilidad |
| :--- | :--- |
| `pages/` | Rutas de Astro (`index.astro`, futuras vistas como `settings.astro`). |
| `layouts/Layout.astro` | Layout base HTML (`lang="es"`), título e importación de `styles/global.css`. |
| `components/ui/` | Componentes reutilizables (botones, modales, inputs). |
| `components/whatsapp/` | Componentes del shell y de la vista de WhatsApp Web. |
| `scripts/` | Lógica cliente TypeScript ligera (eventos, atajos de teclado). |
| `lib/tauri/` | Wrappers tipados sobre `invoke` (`app.ts`, `whatsapp.ts`, `index.ts`). |
| `lib/platform.ts` | Detección de plataforma, runtime Tauri y modificador nativo (`Cmd`/`Ctrl`). |
| `lib/logger.ts` | Logging ligero sin datos sensibles. |
| `styles/global.css` | Entrada de Tailwind CSS v4 y variables de tema (`--wa-accent`, etc.). |
| `types/` | Tipos TypeScript compartidos (`AppInfo`, `ClearCacheResult`, `WhatsAppConfig`). |

## Backend Rust (`src-tauri/src/`)

| Archivo | Responsabilidad |
| :--- | :--- |
| `main.rs` | Entrypoint binario; llama a `whatsapp_app_lib::run()`. |
| `lib.rs` | Builder de Tauri: plugins (`single-instance`, `opener`, `notification`), `MemoryCache` gestionado, handlers de menú/ventana, `setup`, `invoke_handler` y bucle de eventos por plataforma. |
| `commands/app.rs` | `get_app_info`, `clear_app_cache` y `logout_and_clear_data` (con confirmación). |
| `commands/whatsapp.rs` | `get_whatsapp_config`, `is_allowed_whatsapp_url` y `validate_whatsapp_url` (lista blanca de dominios HTTPS oficiales). |
| `services/cache.rs` | `MemoryCache` (capacidad máxima + TTL), `ensure_private_dir` (permisos `0700` en Unix) y `clear_disk_cache`. |
| `services/navigation.rs` | Política de navegación principal, ventanas nuevas y user agent por plataforma. |
| `services/window.rs` | Ventana `main` (UA, navegación restringida, `show_once` a los 4 s y `on_document_title_changed` para badge/tooltip/aviso), menú macOS (app + Edición con `PredefinedMenuItem`) y cierre = ocultar. |
| `services/unread.rs` | `unread_from_title`, `should_notify` y `notification_body`: contador sin leer a partir del título y decisión de aviso genérico. |
| `services/tray.rs` | Bandeja y menú de acciones de ventana y datos. |
| `services/session.rs` | Confirmación nativa y coordinación asíncrona del borrado y recarga. |
| `services/notifications.rs` | Placeholder de notificaciones nativas. |
| `platform/mod.rs` | `apply_platform_setup`, `handle_run_event` y `current_platform`. |
| `platform/macos.rs` | Ajustes específicos de macOS (WKWebView, dock, menús, Keychain) y `RunEvent::Reopen` para mostrar/enfocar la ventana. |
| `platform/linux.rs` | Ajustes específicos de Linux (WebKitGTK, tray, Secret Service). |
| `utils/error.rs` | `AppError` (`thiserror` + `Serialize`) y alias `AppResult<T>`. |

## Contratos IPC

| Comando Rust | Wrapper TypeScript | Tipos | Descripción |
| :--- | :--- | :--- | :--- |
| `get_app_info` | `getAppInfo()` | `AppInfo` | Nombre, versión y plataforma actual. |
| `clear_app_cache` | `clearAppCache()` | `ClearCacheResult` | Limpia caché en memoria y disco sin cerrar sesión. |
| `logout_and_clear_data` | `logoutAndClearData()` | `LogoutResult` | Confirma y borra los datos de navegación. |
| `get_whatsapp_config` | `getWhatsAppConfig()` | `WhatsAppConfig` | URL base y dominios permitidos de WhatsApp Web. |
| `is_allowed_whatsapp_url(url)` | `isAllowedWhatsAppUrl(url)` | `boolean` | Valida si una URL es navegable internamente. |

Reglas para nuevos comandos:

1. Añadir el `#[tauri::command]` en `src-tauri/src/commands/` y registrarlo en `invoke_handler` (`lib.rs`).
2. Crear su wrapper tipado en `src/lib/tauri/` y re-exportarlo en `src/lib/tauri/index.ts`.
3. Declarar los tipos de entrada/salida en `src/types/`.
4. Devolver errores con `AppError`/`AppResult`; evitar `.unwrap()`/`.expect()` en producción.
5. Documentar el comando con comentarios `///` y añadir pruebas cuando corresponda.

## Flujo de arranque

1. `tauri-plugin-single-instance` muestra y enfoca la ventana principal si se intenta abrir una segunda instancia (evita escrituras concurrentes en sesión/caché).
2. `lib.rs` registra `MemoryCache` (256 entradas, TTL 300 s) como estado gestionado y los handlers globales de menú (`handle_menu_event`) y ventana (`handle_window_event`: `CloseRequested` se cancela y oculta la ventana).
3. `setup` aplica ajustes de plataforma, asegura directorios privados (`0700`), registra el menú de app solo en macOS (submenú de app y submenú «Edición» con `PredefinedMenuItem` para Cmd+C/V/X/A/Z; atajos `Cmd+R` recarga, `Cmd+W` oculta, `Cmd+Q` sale), crea la ventana `main` oculta con WhatsApp Web y su política de navegación, y crea la bandeja (icono PNG/template, «Mostrar», «Recargar», «Salir»; clic izquierdo muestra/enfoca).
4. La ventana se muestra al finalizar la carga o tras 4 s como respaldo; Linux usa un perfil privado dentro de `app_data_dir()` y macOS el almacén predeterminado de WKWebView.
5. `on_document_title_changed` extrae el prefijo `(N)` del título, actualiza el badge del Dock (macOS) y el tooltip de la bandeja, y muestra un aviso nativo genérico (`tauri-plugin-notification`, solo en Rust) si el conteo sube y la ventana no tiene foco.
6. Cerrar la ventana la oculta sin destruir la sesión; la salida real solo ocurre desde «Salir» de la bandeja/menú o `Cmd/Ctrl+Q`. En macOS, `RunEvent::Reopen` (`platform/macos.rs`) vuelve a mostrar y enfocar la ventana al pulsar el Dock.
7. `invoke_handler` expone los comandos IPC.

## Configuración del proyecto

- `astro.config.mjs`: integra Tailwind CSS v4 mediante `@tailwindcss/vite`.
- `package.json`: los scripts de Astro usan el runtime de Bun (`bunx --bun astro ...`); `bun test` ejecuta las pruebas y `bun run tauri` (script `tauri`, con `@tauri-apps/cli` en devDependencies) lanza la app de escritorio.
- `.github/workflows/ci.yml`: CI en GitHub Actions con `checks` (Ubuntu 22.04 y macOS) y `linux-bundle` (`.deb` + AppImage sin firmar como artefacto `linux-bundles`, 14 días); ver la sección CI del [`README.md`](../README.md).
- `src-tauri/tauri.conf.json`: CSP estricta (la ventana `main` de 1200×800, mínima 800×560, se crea en Rust), `devUrl` en `http://localhost:4321`, `frontendDist` en `../dist` e iconos para macOS/Linux/Windows.
- `src-tauri/capabilities/default.json`: permisos mínimos de Tauri v2 para la ventana principal.
- `src-tauri/icons/`: iconos generados con `cargo tauri icon public/favicon.svg` (macOS `.icns`, Windows `.ico`, PNG y recursos de escritorio).

## Pruebas y verificación

- Frontend/TS: `tests/unit/` y `tests/integration/` con `bun test`.
- Backend Rust: pruebas unitarias inline con `#[cfg(test)]` en `commands/whatsapp.rs`, `services/cache.rs` y `services/window.rs`; pruebas de integración en `tests/navigation_policy.rs`; ejecutar `cargo test` dentro de `src-tauri/`.
- Antes de cerrar una tarea ejecutar el checklist de [`CLAUDE.md`](../CLAUDE.md) y re-indexar `codebase-memory-mcp`.

## Estado actual y pendientes

Implementado: esqueleto completo, Tailwind, Tauri v2, instancia única, caché en memoria y limpieza de caché en disco, validación de URL de WhatsApp Web, comandos IPC base, iconos, tests y documentación.

Implementado también: WebView de WhatsApp, navegación externa y bloqueo de popups, ciclo de vida con ocultación al cerrar, bandeja del sistema, menú macOS con «Edición» nativa, contador de no leídos (badge/tooltip) y avisos nativos genéricos, y reapertura desde el Dock en macOS.

Pendiente para próximas iteraciones: validación completa en Linux y actualizador firmado.

La limpieza de datos usa los callbacks de WKWebsiteDataStore (macOS) y WebsiteDataManager (Linux), con `tauri-plugin-dialog` para confirmación nativa. La implementación de Linux aún no se ha compilado en Linux.

### Bloqueo local opcional

`services::lock` consulta el llavero y carga el plazo y los intentos antes de crear la ventana remota; si existe el hash arranca bloqueado. Las rutas de mostrar desde carga, bandeja, menú, segunda instancia y activación consultan el mismo estado sincronizado. Al bloquear se oculta `main` y se emite `app-lock-changed` con `LockStatus` (`enabled`, `locked`, `timeoutMinutes`, `retryAfterSeconds`). La futura UI local debe consultar `lock_status` al iniciar (el evento inicial puede haberse producido antes de que escuche). `unlock` muestra WhatsApp después de verificar el PIN.

Los comandos asíncronos `lock_status`, `enable_pin`, `change_pin`, `disable_pin`, `unlock`, `lock_now` y `set_lock_timeout` tienen wrappers en `src/lib/tauri/lock.ts`. Solo aceptan ventanas locales etiquetadas `settings` o `lock`; la ventana remota no está autorizada. Es necesario crear esas ventanas locales y sus capabilities mínimas al implementar la UI; todavía no existen. Timeout: 1–1440 minutos, 5 por defecto. Solo se detecta tiempo sin foco/oculto, no inactividad real mientras WhatsApp conserva el foco; al cambiar el timeout se reinicia ese contador; un solo temporizador asíncrono cancelable gestiona los cambios de foco.

### Shell y WhatsApp en webviews separadas

La ventana nativa `main` contiene el shell local `shell` a tamaño completo y la webview remota `whatsapp` a la derecha de una barra de 72 puntos lógicos. Al cambiar el tamaño se actualizan ambas geometrías. `show_panel` selecciona WhatsApp o ajustes; `whatsapp_navigate` admite únicamente secciones enumeradas y ejecuta selectores fijos sobre atributos de la página oficial. Las secciones incluyen Llamadas y Multimedia; Cmd/Ctrl+1–8 sigue el orden de la barra. El CSS oculta el contenedor de navegación nativo y conserva sus botones para el puente. Esos selectores pueden dejar de funcionar si WhatsApp cambia su interfaz. `panel-changed` publica el panel seleccionado y `app-lock-changed` el bloqueo; al bloquear se oculta la webview remota y se conserva el panel para el desbloqueo. La limpieza de datos opera sobre la webview remota.

El CSS compilado desde `resources/whatsapp-theme.css` se instala mediante un script de inicialización local en cada navegación, al estar disponible el DOM. La política CSP de WhatsApp puede impedir estilos insertados dinámicamente; debe comprobarse contra la versión real de la página. En macOS la ventana y la webview local son transparentes sobre el material nativo UnderWindowBackground; se habilita la API privada autorizada para esta aplicación personal, mientras Linux mantiene el fondo sólido. La API multiwebview de Tauri requiere la característica `unstable`.

### Interfaz local del shell

`AppShell.astro` compone la barra de 72 px, el panel de ajustes y la pantalla de bloqueo. Los scripts `shell`, `settings` y `lock-screen` conectan los controles a los wrappers IPC y escuchan los eventos de panel y bloqueo; los listeners se liberan al salir. Los atajos usan Cmd en macOS y Ctrl en Linux; el PIN admite de cuatro a ocho dígitos y la pantalla de bloqueo muestra el tiempo de espera. Fuera de Tauri los controles nativos permanecen deshabilitados.

`index.astro` muestra `LinkDevice.astro` o `ConnectedPlaceholder.astro` en el área de contenido según el estado recibido por `link-device.ts`; abrir Ajustes oculta esa área. `wa://state`, `wa://qr` y `wa://pair-code` actualizan la pantalla: QR con cuenta atrás y refresco, pestaña para vincular con número, código copiable, estados con `aria-live` y cierre de sesión. La validación del número (8–15 dígitos) y el formato del código viven en `scripts/pairing.ts`. Fuera de Tauri los controles de vinculación quedan deshabilitados.

## Sidecar de WhatsApp (fase 1)

El proceso Go `wa-sidecar` gestiona la sesión de whatsmeow de forma aislada. El puente lo inicia con `--data-dir` y se comunica mediante NDJSON UTF-8 por stdin/stdout, con líneas de hasta 1 MiB y protocolo versionado `v:1`. Las órdenes `status`, `pair_qr`, `pair_phone`, `logout` y `shutdown` reciben respuestas identificadas por `id`; los eventos independientes notifican estado, QR, código de vinculación, vinculación y errores. Un único escritor serializa respuestas y eventos concurrentes. La sesión se reanuda al arrancar y whatsmeow gestiona la reconexión automática; QR y códigos se generan bajo demanda. `scripts/build-sidecar.sh` genera el ejecutable para el triple anfitrión de Rust antes de compilar Tauri.

El puente Rust inicia el ejecutable nativo con `--data-dir`, correlaciona órdenes por UUID con plazo de 30 s y limita cada línea a 1 MiB. Si el proceso termina, publica `wa://state` con `connecting` y reintenta con espera creciente; en la salida envía `shutdown` y limita el tiempo de espera. La vista local recibe `wa://state`, `wa://qr` y `wa://pair-code`. Los comandos `wa_status`, `wa_pair_qr`, `wa_pair_phone` y `wa_logout` solo admiten el shell local desbloqueado; el último pide confirmación nativa. El shell ocupa toda la ventana y la vista web remota se conserva para futuras llamadas sin crearse al inicio.

Para desarrollo, ejecutar `scripts/build-sidecar.sh` antes de arrancar: genera `src-tauri/binaries/wa-sidecar-<triple>`. El bundle declara `bundle.externalBin` y Tauri instala `wa-sidecar` junto al ejecutable. Si falta el binario, las pruebas Rust de desarrollo siguen compilando, pero la vinculación queda indisponible y el supervisor reintenta; el empaquetado de distribución requiere generarlo primero.
