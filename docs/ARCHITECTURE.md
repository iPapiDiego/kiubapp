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
| `components/whatsapp/` | Componentes del shell, vinculación (`LinkDevice`, `ComingSoon`) y bloqueo (`LockScreen`). |
| `scripts/` | Lógica cliente TypeScript ligera (vinculación, secciones, bloqueo, atajos). |
| `lib/tauri/` | Wrappers tipados sobre `invoke` (`app.ts`, `lock.ts`, `shell.ts`, `wa.ts`, `whatsapp.ts`). |
| `lib/platform.ts` | Detección de plataforma, runtime Tauri y modificador nativo (`Cmd`/`Ctrl`). |
| `lib/logger.ts` | Logging ligero sin datos sensibles. |
| `styles/global.css` | Entrada de Tailwind CSS v4 y variables de tema (`--wa-accent`, etc.). |
| `types/` | Tipos TypeScript compartidos (`AppInfo`, `ClearCacheResult`, `WhatsAppConfig`). |

## Backend Rust (`src-tauri/src/`)

| Archivo | Responsabilidad |
| :--- | :--- |
| `main.rs` | Entrypoint binario; llama a `whatsapp_app_lib::run()`. |
| `lib.rs` | Builder de Tauri: plugins (`single-instance`, `opener`, `notification`), `MemoryCache` gestionado, handlers de menú/ventana, `setup`, `invoke_handler` y bucle de eventos por plataforma. |
| `commands/app.rs` | `get_app_info`, `clear_app_cache` y `logout_and_clear_data` (confirmación y cierre de sesión). |
| `commands/wa.rs` | `wa_status`, `wa_pair_qr`, `wa_pair_phone` y `wa_logout`; `confirm_and_logout` compartido con bandeja y menú. |
| `commands/whatsapp.rs` | `get_whatsapp_config`, `is_allowed_whatsapp_url` y `validate_whatsapp_url` (lista blanca de dominios HTTPS oficiales). |
| `services/cache.rs` | `MemoryCache` (capacidad máxima + TTL), `ensure_private_dir` (permisos `0700` en Unix) y `clear_disk_cache`. |
| `services/navigation.rs` | Política de navegación principal, ventanas nuevas y user agent por plataforma. |
| `services/window.rs` | Ventana `main` (UA, navegación restringida, `show_once` a los 4 s y reenvío de foco a notificaciones), menú macOS (app + Edición con `PredefinedMenuItem`) y cierre = ocultar. |
| `services/unread.rs` | Helpers históricos basados en el título `(N)`; solo se compilan con `#[cfg(test)]` para sus pruebas y no forman parte del binario: el contador y los avisos actuales vienen del sidecar. |
| `services/tray.rs` | Bandeja y menú de acciones de ventana y datos. |
| `services/session.rs` | Confirmación nativa, borrado de la WebView y `clear_legacy_session` del almacén anterior al cerrar sesión. |
| `services/wa_bridge.rs` | Supervisor del sidecar (`--data-dir`, espera creciente, `shutdown` al salir; arranque perezoso con `ensure_started` si el llavero está disponible), correlación de órdenes con plazo de 30 s y entrega de eventos a notificaciones y contador antes del filtro de bloqueo. |
| `services/wa_bridge_state.rs` | Estado comprobable del puente: pendientes, reconexión (`reconnecting`), supresión de `qr`/`pair_code` con bloqueo y errores tipados. |
| `services/wa_protocol.rs` | Mensajes NDJSON v1 (`Request`, `Message`) y límite de 1 MiB. |
| `services/notifications.rs` | Servicio de notificaciones nativas: preferencias privadas, permiso al activar, hilo de agrupación, textos y clic que muestra la ventana; `apply_unread` actualiza Dock/lanzador y bandeja. |
| `services/notifications_rules.rs` | Reglas puras: `should_notify`, `notification_text`, `Grouping` (límite de 3 s y resumen de ráfaga al conectar o reconectar) y `unread_display`/`parse_unread_event`. |
| `services/lock/keyring.rs` | `PinStore`, implementación `keyring` y detección de disponibilidad (`is_unavailable`). |
| `services/lock/storage.rs` | Carga/escritura atómica 0600 de `lock-preferences.json` (plazo e intentos). |
| `commands/notifications.rs` | `get_notification_preferences`, `set_notification_preferences` y `wa_set_active_chat`. |
| `platform/mod.rs` | `apply_platform_setup`, `handle_run_event` y `current_platform`. |
| `platform/macos.rs` | Ajustes específicos de macOS (WKWebView, dock, menús, Keychain), `RunEvent::Reopen` y `clear_legacy_store` (WKWebsiteDataStore). |
| `platform/linux.rs` | Ajustes específicos de Linux (WebKitGTK, tray, Secret Service) y `clear_legacy_store` del perfil `webview`. |
| `utils/error.rs` | `AppError` (`thiserror` + `Serialize`, incluido `SidecarUnavailable`) y alias `AppResult<T>`. |

## Contratos IPC

| Comando Rust | Wrapper TypeScript | Tipos | Descripción |
| :--- | :--- | :--- | :--- |
| `get_app_info` | `getAppInfo()` | `AppInfo` | Nombre, versión y plataforma actual. |
| `clear_app_cache` | `clearAppCache()` | `ClearCacheResult` | Limpia caché en memoria y disco sin cerrar sesión. |
| `logout_and_clear_data` | `logoutAndClearData()` | `LogoutResult` | Confirma, cierra sesión en el sidecar y limpia el almacén anterior. |
| `get_whatsapp_config` | `getWhatsAppConfig()` | `WhatsAppConfig` | URL base y dominios permitidos de WhatsApp Web. |
| `is_allowed_whatsapp_url(url)` | `isAllowedWhatsAppUrl(url)` | `boolean` | Valida si una URL es navegable internamente. |
| `wa_status` | `waStatus()` | `WaStateEvent` | Estado local del sidecar; error `sidecar_unavailable` si no está disponible. |
| `wa_pair_qr` | `waPairQr()` | `Record<string, unknown>` | Inicia o renueva el QR; idempotente si ya hay un QR activo. |
| `wa_pair_phone(phone)` | `waPairPhone(phone)` | `Record<string, unknown>` | Inicia vinculación por teléfono (8–15 dígitos con prefijo). |
| `wa_logout` | `waLogout()` | `boolean` | Confirmación nativa, cierre remoto con plazo y limpieza del almacén anterior. |
| `get_notification_preferences` | `getNotificationPreferences()` | `NotificationPreferences` | Preferencias privadas de notificaciones (`enabled`, `showContent`, `sound`). |
| `set_notification_preferences(prefs)` | `setNotificationPreferences(prefs)` | `NotificationPreferences` | Valida (camelCase, sin campos desconocidos), guarda y pide permiso solo al activar. |
| `wa_set_active_chat(chatJid)` | `waSetActiveChat(chatJid)` | `void` | Chat abierto para no notificarlo con la ventana enfocada; `null` lo limpia. |
| `retry_lock` | `retryLock()` | `LockStatus` | Reintento manual del llavero; arranca el sidecar solo si vuelve a estar disponible. |

Reglas para nuevos comandos:

1. Añadir el `#[tauri::command]` en `src-tauri/src/commands/` y registrarlo en `invoke_handler` (`lib.rs`).
2. Crear su wrapper tipado en `src/lib/tauri/` y re-exportarlo en `src/lib/tauri/index.ts`.
3. Declarar los tipos de entrada/salida en `src/types/`.
4. Devolver errores con `AppError`/`AppResult`; evitar `.unwrap()`/`.expect()` en producción.
5. Documentar el comando con comentarios `///` y añadir pruebas cuando corresponda.

## Flujo de arranque

1. `tauri-plugin-single-instance` muestra y enfoca la ventana principal si se intenta abrir una segunda instancia (evita escrituras concurrentes en sesión/caché).
2. `lib.rs` registra `MemoryCache` (256 entradas, TTL 300 s) como estado gestionado y los handlers globales de menú (`handle_menu_event`) y ventana (`handle_window_event`: `CloseRequested` se cancela y oculta la ventana).
3. `setup` aplica ajustes de plataforma, asegura directorios privados (`0700`), crea `LockService` (si el llavero falla queda fail-closed con `keyringUnavailable: true`), inicia `NotificationService` con `app_data_dir()/notifications.json`, registra el clic de la notificación (`tap` muestra la ventana, sin abrir ni marcar chats), crea `WaBridge` (el supervisor se arranca con `ensure_started` solo si el llavero está disponible), registra el menú de app solo en macOS (submenú de app y submenú «Edición» con `PredefinedMenuItem` para Cmd+C/V/X/A/Z; atajos `Cmd+R` recarga, `Cmd+W` oculta, `Cmd+Q` sale), crea la ventana `main` oculta con el shell local (en la Fase 1 no se crea la webview remota de WhatsApp Web), emite el estado inicial de bloqueo y crea la bandeja (icono PNG/template, «Mostrar», «Recargar», «Limpiar caché», «Cerrar sesión», «Salir»; clic izquierdo muestra/enfoca).
4. La ventana se muestra al finalizar la carga del shell o tras 4 s como respaldo; al salir (`RunEvent::Exit`) se llama a `WaBridge::shutdown`, que envía `shutdown` al sidecar y lo mata si no termina.
5. Los eventos del sidecar se procesan en `WaBridge::read_output` con el estado de bloqueo atómico: `message_upsert` en vivo, `state` y `unread` llegan a `NotificationService` aunque la UI esté bloqueada, mientras que `BridgeState::handle` sigue suprimiendo todo lo sensible hacia el shell. El contador `unread` calculado por el sidecar actualiza el badge del Dock (macOS), el lanzador (Linux) y el tooltip de la bandeja; los avisos nativos se agrupan y respetan privacidad y foco.
6. Cerrar la ventana la oculta sin destruir la sesión; la salida real solo ocurre desde «Salir» de la bandeja/menú o `Cmd/Ctrl+Q`. En macOS, `RunEvent::Reopen` (`platform/macos.rs`) vuelve a mostrar y enfocar la ventana al pulsar el Dock.
7. `invoke_handler` expone los comandos IPC.

## Configuración del proyecto

- `astro.config.mjs`: integra Tailwind CSS v4 mediante `@tailwindcss/vite`.
- `package.json`: los scripts de Astro usan el runtime de Bun (`bunx --bun astro ...`); `bun test` ejecuta las pruebas y `bun run tauri` (script `tauri`, con `@tauri-apps/cli` en devDependencies) lanza la app de escritorio.
- `.github/workflows/ci.yml`: CI en GitHub Actions con `checks` (Ubuntu 22.04 y macOS) y `linux-bundle` (`.deb` + AppImage sin firmar como artefacto `linux-bundles`, 14 días); ver la sección CI del [`README.md`](../README.md).
- `src-tauri/tauri.conf.json`: CSP estricta con protocolo de assets limitado a `$APPCACHE/wa-media/**` (la ventana `main` de 1200×800, mínima 800×560, se crea en Rust), `devUrl` en `http://localhost:4321`, `frontendDist` en `../dist` e iconos para macOS/Linux/Windows.
- `src-tauri/capabilities/default.json`: capacidad `shell` mínima (escuchar/desuscribir eventos) para la webview local; la webview remota no existe en la Fase 1.
- `src-tauri/icons/`: iconos generados con `cargo tauri icon public/favicon.svg` (macOS `.icns`, Windows `.ico`, PNG y recursos de escritorio).

## Pruebas y verificación

- Frontend/TS: `tests/unit/` (plataforma, PIN/atajos, pairing, secciones locales, chats, conversación, multimedia, galería, destacados, perfil, estados, comunidades, llamadas, tema, bloqueo fail-closed y estado de vinculación) y `tests/integration/` con `bun test`; `bunx tsc --noEmit` y `bun run build` en CI.
- Backend Rust: pruebas unitarias en `commands/whatsapp.rs`, `services/cache.rs`, `services/window.rs`, `services/lock*.rs`, `services/notifications*_tests.rs`, `services/wa_bridge_state_tests.rs` (reconexión, `sidecar_unavailable`, supresión con bloqueo) y `services/wa_bridge_lock_tests.rs`; de integración en `tests/navigation_policy.rs`; `cargo test` dentro de `src-tauri/`.
- Sidecar Go: `go vet ./...` y `go test -race ./...` en `sidecar/` (protocolo, almacén, contador `UnreadTotal` en SQL, metadatos `live/muted/archived` de `message_upsert`, eventos `unread` y agrupación de 5.000 eventos en `waclient`); `scripts/build-sidecar.sh` genera el binario antes de compilar Tauri; todo se ejecuta en el job `checks` del CI.
- Antes de cerrar una tarea ejecutar el checklist de [`CLAUDE.md`](../CLAUDE.md).

## Estado actual y pendientes

Implementado: esqueleto completo, Tailwind, Tauri v2, instancia única, caché en memoria y limpieza de caché en disco, validación de URL de WhatsApp Web, comandos IPC base, iconos, tests y documentación.

Implementado también: WebView de WhatsApp (conservada para llamadas), navegación externa y bloqueo de popups, ciclo de vida con ocultación al cerrar, bandeja del sistema, menú macOS con «Edición» nativa, contador de no leídos del sidecar (badge/tooltip), avisos nativos generados en Rust con agrupación y privacidad, reapertura desde el Dock en macOS y vinculación con el sidecar Go y el puente Rust.

Implementadas las fases 2–5 del cliente nativo: chats, conversación, multimedia, galería, destacados, perfil, estados, comunidades, llamadas, historial y revinculación, y tema/ventana (ver «Fases 2–5: cliente nativo»).

Pendiente para próximas iteraciones: cifrado local de `session.db` y `chats.db` (Fase 6), validación en Linux en un equipo real y actualizador firmado.

La limpieza de datos usa los callbacks de WKWebsiteDataStore (macOS) y WebsiteDataManager (Linux), con `tauri-plugin-dialog` para confirmación nativa. Linux está sin validar en un equipo real.

### Bloqueo local opcional

`services::lock` consulta el llavero y carga el plazo y los intentos al arrancar; si existe el hash arranca bloqueado. Si el llavero no está disponible (por ejemplo, Linux sin Secret Service), el servicio arranca igualmente fail-closed (`locked: true`, `enabled: false`, `keyringUnavailable: true`), la UI muestra el aviso con «Reintentar» en lugar del PIN y el sidecar no se inicia; `retry_lock` solo reintenta cuando el usuario lo pide y, si el llavero responde, arranca el sidecar y muestra el PIN o desbloquea según haya hash. `keyring::Error::NoEntry` significa que el llavero respondió sin entrada (no que esté caído), así que no marca `keyringUnavailable`. El llavero y la persistencia viven en `services/lock/keyring.rs` y `services/lock/storage.rs`. Al cambiar el estado se emite `app-lock-changed` con `LockStatus` (`enabled`, `locked`, `timeoutMinutes`, `retryAfterSeconds`, `keyringUnavailable`) y se sincroniza la visibilidad de la webview remota cuando exista. Los comandos `wa_*` y `whatsapp_navigate` rechazan llamadas bloqueadas; `unlock` verifica el PIN y muestra la ventana principal. La UI aplica bloqueo fail-closed: `LockScreen` se renderiza visible por defecto sobre toda la ventana, `#app-shell` queda `inert` y `shell.ts` consulta `lockStatus()` al iniciar con un plazo de 3 s (`scripts/lock-state.ts`); si falla o vence el plazo sigue bloqueada y solo se oculta cuando `lockStatus` confirma `locked: false` (`enabled: false`). Una respuesta tardía se aplica salvo que un evento de bloqueo más reciente la haya sustituido (`lockRevision`). Los listeners de `app-lock-changed` actualizan el overlay y la espera entre intentos.

Los comandos asíncronos `lock_status`, `enable_pin`, `change_pin`, `disable_pin`, `unlock`, `lock_now` y `set_lock_timeout` tienen wrappers en `src/lib/tauri/lock.ts`; `commands/lock.rs::authorize` solo admite la webview local `shell` con URL local. Timeout: 1–1440 minutos, 5 por defecto. Solo se detecta tiempo sin foco/oculto, no inactividad real mientras WhatsApp conserva el foco; al cambiar el timeout se reinicia ese contador; un solo temporizador asíncrono cancelable gestiona los cambios de foco. El puente lee el estado de bloqueo de forma atómica con `with_lock_state` para suprimir eventos sensibles.

### Shell local y vista remota (fases siguientes)

En la Fase 1 la ventana nativa `main` contiene solo el shell local `shell` a tamaño completo: la webview remota `whatsapp` no se crea al arrancar y `create_remote_view` (junto con `whatsapp_navigate`, sus selectores fijos y la política de navegación externa) se conserva sin uso para futuras llamadas. `show_panel` mantiene el panel seleccionado (`whatsapp` o `settings`), `panel-changed` publica el cambio y `app-lock-changed` el bloqueo. Al cambiar el tamaño se ajusta el shell y se ignoran las vistas ausentes.

Cuando se reactive la vista remota, el CSS de `resources/whatsapp-theme.css` se instalará al cargar el DOM (sujeto a la CSP de WhatsApp) y `navigation.rs` mantendrá solo `web.whatsapp.com` como host interno. En macOS la ventana y la webview local son transparentes sobre el material nativo UnderWindowBackground (API privada autorizada para uso personal); Linux mantiene superficies sólidas.

### Interfaz local del shell

`AppShell.astro` compone la barra de 72 px, el área de contenido, el panel de ajustes y la pantalla de bloqueo. `index.astro` muestra `LinkDevice.astro` o las vistas Svelte de cada sección (chats y conversación, llamadas, estados, comunidades, galería, destacados y perfil) según el estado del sidecar, y `ComingSoon.astro` para Canales y Ajustes de WhatsApp. Las secciones de la barra son locales mediante `scripts/sections.ts`; Cmd/Ctrl+1–4 (chats, llamadas, estados, galería) y Cmd/Ctrl+, (ajustes) navegan y `showPanel` sincroniza el panel con Rust. Los scripts `shell`, `settings`, `lock-screen`, `link-device` y los stores/controladores de chats y conversación conectan los controles con los wrappers IPC y escuchan los eventos; listeners y temporizadores se liberan al salir. Fuera de Tauri los controles nativos quedan deshabilitados sin romper la vista.

`link-device.ts` escucha `wa://state`, `wa://qr` y `wa://pair-code`: solo `unpaired`, `pairing` y `logged_out` muestran la vinculación y vacían datos; `starting`, `connecting`, `disconnected` y `connected` muestran la interfaz local y cargan chats, galería, destacados, llamadas, estados y conversación desde el sidecar sin esperar conexión, con reintentos de 100, 200, 400 ms… (`scripts/retry.ts`). Si se pierde la conexión se conserva todo y aparece «Conectando…» en la cabecera de la lista; al reconectar se refresca sin vaciar, conservando scroll, chat abierto y borrador. Los últimos mensajes de hasta 20 chats abiertos quedan en una caché en memoria (`scripts/conversation-cache.ts`) que se vacía al bloquear o cambiar de cuenta; mientras carga la primera página se muestran esqueletos y los errores de envío sin conexión se avisan en la conversación. Los helpers puros de visibilidad viven en `scripts/data-state.ts`. Mientras la app está bloqueada no solicita QR; al desbloquear reconsulta el estado si no lo tenía y reintenta el QR si sigue en vinculación. `waStatus()` con `sidecar_unavailable` se reintenta sola; otros errores de estado muestran el error de motor con Reintentar. Al caducar la cuenta atrás del QR no se invoca `wa_pair_qr`: se muestra «Actualizando código…» y se espera el siguiente `wa://qr`; solo tras 30 s sin código nuevo (`QR_REFRESH_FALLBACK_MS`) se pide una vez, aprovechando que `pair_qr` es idempotente con un QR activo. La validación del número (8–15 dígitos), el formato del código y los helpers de estado viven en `scripts/pairing.ts` y `scripts/link-device-state.ts`.

## Fases 2–5: cliente nativo

- **Chats**: `wa_chats_list` (filtros, búsqueda sin distinguir mayúsculas ni acentos y paginación por cursor) y `wa_chat_avatar`. La lista devuelve solo chats reales; los contactos sin conversación aparecen únicamente al buscar y llegan marcados con `contact_only`. Los canales y difusiones sin mensajes guardados se ocultan de la lista normal y solo aparecen al buscar por nombre (sin `contact_only`); los grupos sí aparecen aunque no tengan mensajes. En modo real la lista no selecciona ni marca como leído ningún chat sin clic o Enter explícitos (las flechas solo mueven el foco; cambiar filtro o búsqueda conserva el chat abierto mientras siga en la lista, y solo el bloqueo o que desaparezca de activos y archivados lo cierra; abrir un archivado usa la misma ChatRow y conserva la conversación al volver a Chats); Estados tampoco marca `status_seen` sin abrir un estado. El almacén local `chats.db` guarda hasta 2000 mensajes por chat y metadatos con avatares en `avatars/` (caducidad de 24 h).
- **Conversación** (`commands/wa_conversation.rs`): `wa_messages_list`, `wa_send_text`, `wa_react`, `wa_mark_read`, `wa_subscribe_presence`, `wa_set_presence`, `wa_set_typing` y `wa_open_link`; los eventos de mensajes, recibos, presencia y escritura llegan desde el sidecar. Los canales (`@newsletter`) y listas de difusión (`@broadcast`) se aceptan solo en comandos de lectura y su conversación se muestra en modo solo lectura, sin barra de escritura ni llamadas; los comandos de envío los rechazan. `wa_mark_read` envía recibos solo de los mensajes entrantes no leídos más recientes (como máximo `chat.Unread`; con 0 no hace red) y la UI lo pide tras cargar la primera página y, con mensajes en vivo, solo al estar al final de la conversación. `wa_subscribe_presence` solo se suscribe; la disponibilidad propia se publica con `wa_set_presence` (envuelto en `scripts/presence.ts`) únicamente con la ventana enfocada, visible, desbloqueada y conectada, y se apaga al perder el foco 3 s, ocultar, bloquear o cerrar. El controlador informa del chat visible mediante `wa_set_active_chat` (envuelto en `scripts/notification-settings.ts`/`lib/tauri/notifications.ts`) y lo limpia al bloquear, cambiar de sección o cerrar. La presencia de contactos se limita a chats directos (los grupos solo muestran «Escribiendo…»), y el sidecar clasifica los tipos de mensaje y descarta los de control sin contenido con `classifyMessage`. Al abrir un chat, la primera página reintenta con esperas cortas y, tras varios fallos, muestra «No se pudieron cargar los mensajes» con Reintentar; mientras carga muestra esqueletos y el texto de conversación vacía solo aparece cuando la carga terminó bien sin mensajes.
- **Multimedia** (`commands/wa_media.rs`): `wa_message_thumb`, `wa_gallery_list`, `wa_starred_list`, `wa_star`, `wa_pick_and_send`, `wa_send_dropped`, `wa_media_open`, `wa_media_save_as` y `wa_open_document`. Los archivos descifrados se guardan en `app_cache_dir/wa-media` con caché LRU de 500 MiB gestionada por el sidecar; `wa_media_open` expone la ruta mediante el protocolo de assets, cuyo scope en `tauri.conf.json` se limita a `$APPCACHE/wa-media/**` y la CSP admite `asset:`/`http://asset.localhost`. `clear_app_cache` pide `clear_media_cache` al sidecar y vacía también la caché en disco. Los stickers menores de 1 MB se descargan solos al entrar en pantalla (IntersectionObserver, máximo 3 a la vez) y se muestran a 176 px sin burbuja y con fondo transparente, reutilizando la caché; si falla la descarga ofrecen reintentar. Fotos, vídeos y documentos no se descargan solos: la foto muestra su miniatura y un clic abre el original.
- **Perfil, estados, comunidades y llamadas** (`commands/wa_f5.rs`): `wa_profile_get`, `wa_profile_set_name`, `wa_profile_set_about`, `wa_profile_qr`, `wa_profile_qr_revoke`, `wa_pick_profile_photo`, `wa_statuses_list`, `wa_status_seen`, `wa_status_reply`, `wa_status_post_text`, `wa_communities_list`, `wa_calls_list`, `wa_call_reject` y `wa_open_official_call` (abre WhatsApp oficial tras confirmación). En Estados, la miniatura y el archivo se piden en paralelo; mientras carga se muestra la miniatura desenfocada con progreso y la barra no avanza hasta que la foto o el vídeo están listos. Los vídeos se reproducen solos con sonido o silenciados si el sistema lo bloquea, sin controles nativos y con la miniatura como póster; la barra sigue la duración real y el estado solo se marca visto cuando su contenido se ve. Si falla la carga se muestra «No se pudo cargar este estado» con Reintentar, las fotos y vídeos usan `object-contain` a tamaño completo con el pie debajo, y la lista, la cabecera y la precarga del siguiente estado usan la foto de perfil. El visor de la galería añade póster e indicador de carga en vídeo y audio.
- **Historial y revinculación**: `wa_status.history` informa `missing`, `partial` o `complete`; la UI muestra un aviso y ofrece revincular cuando falta historial. Al reconectar se solicitan hasta diez páginas de 50 mensajes anteriores a anclas guardadas. `HistorySync` no restaura `Unread`/`Pinned`/`Archived`/`Muted` si el chat tiene actividad local más reciente (mensaje en vivo o lectura); un bloque `FULL` con `progress == 100` y sin fallos marca `complete` aunque no traiga conversaciones.
- **Tema y ventana**: `set_window_theme` aplica `light`, `dark` o `system` a la ventana nativa; en macOS se usa barra integrada (`TitleBarStyle::Overlay`) y material nativo, y Linux mantiene superficies sólidas.
- **Límites de whatsmeow**: librería no oficial que puede dejar de funcionar y con riesgo para la cuenta; las llamadas se abren en la app oficial; sin cambio de foto de perfil (`profile_set_photo` devuelve `unsupported`); sin crear comunidades; `gallery_list` no devuelve enlaces de descarga; el historial puede llegar parcial.

## Fase 6: notificaciones nativas y contador

- **Origen en Rust**: `WaBridge::read_output` entrega `message_upsert`, `state` y `unread` a `NotificationService` dentro del mismo cerrojo atómico de bloqueo, aunque la UI no reciba eventos. El sidecar marca `message_upsert` con `live: true` solo para mensajes nuevos en vivo, además de `muted`, `archived`, `chat_name`, `chat_kind` y `preview`; historial, ediciones, reacciones y borrados no se notifican. `emitMessage` solo consulta el chat para eventos en vivo (el historial evita esa lectura).
- **Reglas**: `should_notify` descarta mensajes propios, no vivos, silenciados, archivados, editados, canales/difusiones/estados y el chat abierto con la ventana enfocada (chat activo informado por la UI y foco del `WindowEvent`). `Grouping` muestra como máximo un aviso por chat cada 3 s con recuento de los acumulados, y al reconectar (transición a `connected` tras una conexión previa) resume hasta 5 s de mensajes en un único aviso.
- **Privacidad y ajustes**: textos por defecto «WhatsApp» / «Mensaje nuevo» (o «N mensajes nuevos»); el ajuste «Mostrar nombre y texto» (apagado por defecto) añade nombre del chat, remitente en grupos y texto/preview solo si la app está desbloqueada; con la app bloqueada el texto siempre es genérico. `NotificationPreferences` (`enabled`, `showContent`, `sound`) se valida con serde `deny_unknown_fields` en `get/set_notification_preferences`, se guarda en `app_data_dir()/notifications.json` (0600) y el permiso del sistema se pide únicamente al pasar `enabled` de false a true. `get_notification_preferences` exige desbloqueo: si Ajustes la llama bloqueada al arrancar, la UI muestra el aviso y recarga y lo limpia al recibir `shell-lock-changed` desbloqueado. El clic de la notificación (`tap` vía `on_action`) solo muestra la ventana principal, sin abrir ni marcar como leído ningún chat.
- **Contador**: el sidecar calcula `Store.UnreadTotal` con SQL (`SUM` sobre `json_extract(data,'$.unread')`, excluyendo silenciados, archivados y estados) y agrupa los avisos de `chat_upsert`/`message_upsert`/`state` en una goroutine propia: como máximo un recálculo cada 500 ms, con uno final garantizado y sin temporizadores ni goroutines vivos al cerrar o cerrar sesión (el logout cancela lo pendiente y publica el total final). Emite `unread` con `{"count": N}` cuando cambia; Rust lo traduce a badge del Dock (macOS), badge del lanzador (Linux vía `set_badge_count` de Tauri) y tooltip de la bandeja con tope visible 999. El código basado en el título de WhatsApp Web ya no se usa para badge ni avisos.

## Sidecar de WhatsApp (fase 1)

El proceso Go `wa-sidecar` gestiona la sesión de whatsmeow de forma aislada. El puente lo inicia con `--data-dir` y se comunica mediante NDJSON UTF-8 por stdin/stdout, con líneas de hasta 1 MiB y protocolo versionado `v:1`. Las órdenes `status`, `pair_qr`, `pair_phone`, `logout`, `shutdown`, `mark_read`, `subscribe_presence` y `set_presence` reciben respuestas identificadas por `id`; los eventos independientes notifican estado, QR, código de vinculación, vinculación y errores, además de `message_upsert` con metadatos de notificación y `unread` con el total de no leídos. `mark_read` solo agrupa por remitente los mensajes entrantes no leídos más recientes (hasta `chat.Unread`) y no hace ninguna petición de red si el contador es 0; `set_presence` publica `available`/`unavailable` a petición de la UI y `subscribe_presence` ya no altera la disponibilidad propia. Un único escritor serializa respuestas y eventos concurrentes. La sesión se reanuda al arrancar y whatsmeow gestiona la reconexión automática. `chat_avatar` encola en un pool de 4 trabajadores, agrupa peticiones repetidas del mismo JID y recuerda ausencias (1 h) y errores (5 min) en marcadores privados de `avatars/` para no repetirlas en cada arranque, sin bloquear el bucle de órdenes.

`pair_qr` es idempotente: si ya hay una vinculación por QR activa, responde `ok` sin reconectar ni reiniciar el canal; el canal QR de whatsmeow rota los códigos por la misma conexión. `pair_phone` reinicia la vinculación con el número validado (8–15 dígitos) y emite `pair_code`. `logout` se ejecuta de forma asíncrona (`BeginLogout`) para no bloquear el lector de órdenes: responde `logout_busy` si ya hay un cierre en curso; el cierre remoto tiene un plazo de 15 s y, si expira, desconecta y borra el dispositivo local con un plazo propio de 5 s. Si el borrado local falla devuelve `local_delete_failed` y no confirma el cierre; si el cierre remoto falla sin timeout devuelve `logout_failed` conservando la sesión; si expira el plazo con borrado local correcto emite `logged_out` y responde `logout_timeout`. Un cierre correcto emite `logged_out` y responde `ok`.

El puente Rust inicia el ejecutable nativo con `--data-dir`, correlaciona órdenes por UUID con plazos según la operación y limita cada línea a 1 MiB. El estado de transporte vive en `services/wa_bridge_state.rs`: guarda fallos y si ya hubo conexión (`ever_connected`); tras un corte publica `wa://state` con `connecting` (y `reconnecting: true` si ya hubo conexión), reinicia la espera creciente a 1 s cuando el proceso fue estable ≥60 s. Si el puente no está disponible o agota el plazo, `wa_status` devuelve `AppError::SidecarUnavailable`, serializado como `sidecar_unavailable`, y la UI reintenta la consulta con esperas cortas hasta que responda. La vista local recibe `wa://state`, `wa://qr` y `wa://pair-code`; los eventos `qr` y `pair_code` se consultan y reenvían de forma atómica con el estado de bloqueo (`LockService::with_lock_state`) y se suprimen si la app está bloqueada, mientras que `wa://state` sigue llegando. Los comandos `wa_status`, `wa_pair_qr`, `wa_pair_phone` y `wa_logout` solo admiten el shell local desbloqueado; `wa_logout` pide confirmación nativa y, tras el cierre correcto del sidecar, llama a `session::clear_legacy_session` para borrar el almacén de la WebView anterior (macOS `WKWebsiteDataStore` predeterminado con plazo de 30 s; Linux `app_data_dir()/webview` validado sin enlaces ni componentes ascendentes). En la salida, `WaBridge::shutdown` envía `shutdown` y fuerza la terminación si hace falta.

Para desarrollo, ejecutar `scripts/build-sidecar.sh` antes de arrancar: genera `src-tauri/binaries/wa-sidecar-<triple>`. El bundle declara `bundle.externalBin` y Tauri instala `wa-sidecar` junto al ejecutable. Si falta el binario, las pruebas Rust de desarrollo siguen compilando, pero la vinculación queda indisponible y la UI reintenta el estado y ofrece Reintentar ante un error del motor; el empaquetado de distribución requiere generarlo primero.

La caché multimedia coordina las descargas simultáneas de un mismo archivo sin mantener su mutex durante la red. La limpieza cambia la generación de caché e impide publicar resultados de descargas anteriores.

Los comandos de información y limpieza exigen la webview local autorizada; la limpieza también exige desbloqueo, incluido el acceso desde el menú nativo. El puente filtra los eventos bajo el mismo bloqueo del estado de privacidad y, mientras la app está bloqueada, solo comunica el estado de conexión sin identificadores; al desbloquear, chats, estados, llamadas, galería, destacados, comunidades y perfil cargan sus datos locales sin esperar a `connected`, conservan lo visible si se pierde la conexión (aviso «Conectando…» y refresco al reconectar), la conversación se cierra al bloquear y vuelve a pedir la primera página al reabrirse, y el estado de mensajes propios nunca retrocede (`resolveMessageStatus` en `conversation-logic.ts`).

El lector de protocolo descarta tramas sobredimensionadas por bloques y continúa con la siguiente línea. Los estados de salida se actualizan condicionalmente en SQLite para conservar los recibos más avanzados, incluidos los recibos tardíos tras un fallo de envío. Si no quedan mensajes entrantes guardados, marcar el chat como leído limpia el contador de la instantánea sin enviar recibos.

El sidecar mantiene una barrera de operaciones de cuenta: al iniciar el cierre de sesión cancela el trabajo admitido, rechaza nuevas operaciones y espera su terminación antes de borrar datos; si vence el plazo, informa del error y mantiene cerrada la barrera. La desvinculación confirmada por whatsmeow usa el mismo borrado local y la revinculación desde `logged_out` lo repite antes de iniciar el emparejamiento.

Los REVOKE de grupo ajenos al autor se comprueban de forma asíncrona contra los administradores obtenidos de `GetGroupInfo`; la verificación usa una caché de cinco segundos, invalidación ante cambios de grupo y límites de concurrencia y frecuencia. Las ediciones siguen exigiendo al autor.

Los eventos llevan una generación de conexión: al sustituir una sesión se ignoran los callbacks que lleguen tarde desde la conexión anterior. La lectura local de un chat sin mensajes entrantes guardados también elimina el contador obsoleto sin conexión ni recibos.

La limpieza de cuenta y la sustitución de conexión viven en `waclient/account_cleanup.go`; `sync/receipt.go` concentra la aplicación de recibos de mensaje.

## Backend de notas de voz

El compositor puede utilizar `src/lib/tauri/voice.ts`: `waVoiceStart(chatJid)`, `waVoicePause()`, `waVoiceResume()`, `waVoiceCancel()` y `waVoiceStatus()` devuelven `VoiceStatus`; `waVoiceSend(clientId, replyTo)` devuelve `{ message }`. El listener `listenVoice` recibe `wa://voice` y debe desmontarse al cerrar la vista. El estado contiene `state` (`idle`, `recording`, `paused`, `sending`), `elapsed_ms`, `level` (0–100) y opcionalmente `error` (`mic_denied`, `mic_missing`, `limit`, `failed`); los eventos se agrupan a un máximo de diez por segundo. El UUID del cliente debe ser canónico, `replyTo` es nulo o un identificador de mensaje válido y el JID debe ser escribible: se rechazan canales y difusiones. El chat se fija al iniciar y no hay un argumento de destino al enviar.

`services/voice/` mantiene un solo hilo de captura y una máquina de estados; el dispositivo solo se solicita al iniciar. CPAL usa CoreAudio en macOS y ALSA en Linux, independientemente de la versión de WKWebView/WebKitGTK ([CPAL](https://github.com/RustAudio/cpal)). Una cola acotada pasa muestras al codificador, que mezcla canales, remuestrea a 48 kHz mono y codifica paquetes Opus de 20 ms incrementalmente. `opus` usa `opusic-sys` con libopus incluida y enlazada estáticamente mediante CMake; `ogg` produce `OpusHead`, `OpusTags`, pre-skip, granule position y EOS ([libopus](https://github.com/xiph/opus), [ogg](https://github.com/RustAudio/ogg)). La forma de onda contiene 64 valores 0–100; el límite es 15 minutos de captura activa: al alcanzarlo se libera el dispositivo, el estado pasa a `paused` con `error: limit` y la nota se conserva en memoria para enviarla o cancelarla. Se eligió esta ruta para no depender del soporte y formato de MediaRecorder del motor web. `platform/voice_permission.rs` usa `objc2-av-foundation` para solicitar el permiso de micrófono en macOS; `objc2-app-kit` observa la ocultación nativa de la aplicación. La configuración incluye una descripción en español y el entitlement de entrada de audio para binarios firmados con hardened runtime.

Los comandos comprueban autorización y bloqueo; una captura en `recording`/`paused` se detiene al cancelar, cambiar de chat, bloquear, ocultar, cerrar sesión, salir, alcanzar el límite o fallar. Un envío en `sending` ya tiene el micrófono suelto: cambiar de chat, ocultar o bloquear no lo cancelan y termina en segundo plano hacia el chat fijado (tampoco se reautoriza contra el bloqueo a mitad del envío); solo lo cancelan `wa_voice_cancel` explícito, el cierre de sesión y la salida de la app. También se detiene la captura ante la notificación de ocultación de AppKit y las señales GTK de ocultación o minimización; se verifica la visibilidad al perder foco como respaldo. Mientras se graba, el Ogg permanece en memoria; solo para enviar se crea un archivo privado en `app_data_dir()/voice-tmp`, cuyo nombre no llega al frontend. El sidecar recibe `send_voice` con el chat fijado, la ruta interna, UUID, respuesta, segundos y waveform; valida los campos y reutiliza la carga multimedia para crear un `AudioMessage` con `PTT=true` y `audio/ogg; codecs=opus`. Un mensaje pendiente se guarda antes de cargar y pasa a fallido si falla el envío. El audio temporal se elimina al completarse el envío o al cancelarlo y se limpian restos propios al iniciar. El sidecar permanece compilado sin CGO.

Las pruebas del backend usan una fuente falsa y PCM sintético; verifican la máquina de estados, cancelación y fallo, limpieza y permisos, cabeceras, duración mediante decodificación Opus y límites de waveform. No ejercitan dispositivos reales, el permiso del sistema ni el envío a WhatsApp.

Versiones verificadas en crates.io y Context7: CPAL 0.17.3 (API ALSA/CoreAudio usada por esta implementación; la rama más reciente 0.18.2 cambia la API y requiere Rust 1.85), `opus` 0.4.0 con `opusic-sys` 0.7.9 y `ogg` 0.9.2. El proyecto CPAL publica versiones activamente y `opusic-sys` incluye libopus; `ogg` 0.9.2 tiene un ciclo de publicación más lento y queda fijado por `Cargo.lock`. GTK 0.19 ya es una dependencia de Tauri y se declara directamente solo para observar señales nativas de ventana en Linux. Las comprobaciones en este equipo no sustituyen una compilación y prueba en Linux.

## Frontend de notas de voz

`scripts/voice-logic.ts` concentra la lógica pura: el reductor `VoiceView` (`idle`, `starting`, `recording`, `paused`, `sending`), el límite de 15 minutos (`limited`), los últimos `VOICE_WAVE_BARS` niveles y alturas de la onda, la duración `m:ss`, los textos de error por plataforma (`mic_denied` con texto propio en macOS y Linux, `mic_missing`, `limit` y `failed`), el anuncio de `aria-live` que solo cambia con el estado y `createPendingVoiceMessage` (`kind: 'voice'`, Ogg/Opus, duración y cita).

`scripts/voice-recorder.svelte.ts` es el único controlador del grabador: el botón del micrófono del compositor llama a `waVoiceStart(chat)` y sustituye el formulario por `VoiceRecorder.svelte`, una barra «liquid glass» con descartar, punto y duración, onda, pausar/reanudar y enviar (objetivos de 44 px, foco visible, contraste y `motion-safe`). Al empezar el foco pasa a la barra y al terminar vuelve al campo de texto; Esc cancela, Enter envía y Espacio pausa o reanuda con el foco en la barra, y `aria-live` solo anuncia cambios de estado. Enviar usa un UUID nuevo, crea la burbuja pendiente igual que los demás envíos, cita la respuesta si existe y reconcilia con `reconcileSent` o la marca como `failed`; mientras dura el envío se muestra «Enviando…» y se evita el doble envío. `listenVoice` y `waVoiceStatus` se consultan al montar y al desbloquear; al desmontar, cambiar de chat o bloquear durante una captura se llama a `waVoiceCancel` y se limpian los listeners. Durante `sending`, cambiar de chat o bloquear limpia la vista local sin cancelar el envío nativo (el resultado llega por los eventos de mensajes); si se intenta grabar otra mientras tanto se muestra «Se está enviando otra nota de voz. Espera un momento.» y se habilita al volver a `idle`. Con texto escrito el compositor muestra enviar y sin texto el micrófono; canales y difusiones no muestran compositor. Fuera de Tauri (modo demo) los niveles se simulan cada 100 ms sin pedir micrófono. `tests/unit/voice-logic.test.ts` y `tests/unit/voice-sending.test.ts` cubren la máquina de estados, formato, onda, errores, envío en segundo plano y la burbuja pendiente.

### Lecturas locales y sincronización

`status`, `chats_list` y `messages_list` consultan datos locales sin esperar la conexión. `chats.db` usa WAL con `synchronous=NORMAL` y un pool de lectura separado; las lecturas no adquieren el mutex de escritura. Las vistas previas antiguas se reparan en la respuesta sin sobrescribir cambios concurrentes. Los LID se reconcilian en segundo plano al arrancar, al conectar y en los eventos, y los alias fusionados se guardan para consultar mensajes por el identificador anterior incluso sin red. La descarga de avatares no ocupa el lector de órdenes. Si el proceso aún no acepta órdenes, el puente espera hasta 500 ms para que aparezca el proceso y hasta 1 s por su respuesta; si vence el plazo devuelve `sidecar_unavailable` para reintentar.

El benchmark opcional `WA_SYNTH_BENCH=1 go test ./internal/store -run TestSyntheticHistoryLatency -count=1 -v` usa únicamente datos sintéticos y mide las latencias máximas durante 50.000 escrituras; el conjunto normal de tests lo omite.
