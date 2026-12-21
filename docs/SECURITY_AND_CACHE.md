# Seguridad, privacidad y caché

Guía de las medidas de seguridad, persistencia local y estrategia de caché de `whatsapp-app`. Contexto general de capas en [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Persistencia local y sesión

- **Bases locales del sidecar (fases 1–5)**: `session.db` (sesión de WhatsApp) y `chats.db` (resúmenes de chats, hasta 2000 mensajes por chat, descriptores de medios, destacados y metadatos; los avatares se guardan en `avatars/`) viven en `app_data_dir()/wa`, gestionadas por `wa-sidecar`; el almacén `webview` (Linux) o WKWebView (macOS) anterior solo se conserva como legado y se limpia al cerrar sesión. Ninguna de las dos bases está cifrada todavía (pendiente de Fase 6): quien tenga acceso a la cuenta local puede leerlas.
- **Permisos en Unix (macOS/Linux)**: `services/cache.rs::ensure_private_dir` crea con `0700` `app_data_dir()`, `app_cache_dir()` (en `setup`) y `app_data_dir()/wa` (en cada arranque del supervisor); el sidecar refuerza `0700` en el directorio y `0600` en `session.db`, `chats.db` y los archivos de `wa-media`.
- **Secretos propios** (PIN/bloqueo local, tokens de integraciones futuras): usar el llavero del sistema operativo (macOS Keychain / Linux Secret Service vía `keyring`), nunca archivos en texto plano.
- **Preferencias locales**: `app_data_dir()/lock-preferences.json` (plazo e intentos de bloqueo) y `app_data_dir()/notifications.json` (`enabled`, `showContent`, `sound`) se escriben de forma atómica con permisos `0600` en Unix dentro de un directorio `0700`; no contienen secretos ni contenido de mensajes. Si el JSON de notificaciones falta, es inválido o trae campos desconocidos se usan valores seguros (notificaciones apagadas, «Mostrar nombre y texto» apagado, sonido activado).
- **Logs**: `src/lib/logger.ts` y los errores de Rust solo registran mensajes estáticos; nunca cookies, tokens, contenido de mensajes ni rutas privadas del usuario. El sidecar usa whatsmeow con logger noop, los errores de protocolo son genéricos, Rust descarta su stderr y nunca guarda stdout; los QR, códigos y números no entran en logs.

## Caché

Capas previstas y su estado actual:

1. **Caché de recursos WebView**: se limpia mediante el almacén nativo de cada motor, seleccionando solo memoria, disco y caché de aplicación offline; no se seleccionan cookies ni IndexedDB.
2. **Caché en memoria (Rust)**: `MemoryCache` en `src-tauri/src/services/cache.rs`.
   - Capacidad máxima y TTL configurados en `lib.rs`: `MEMORY_CACHE_CAPACITY = 256`, `MEMORY_CACHE_TTL = 300 s`.
   - Expiración perezosa al leer/escribir y límite de entradas con desalojo simple.
   - Uso previsto: estado, preferencias y metadatos frecuentes. **Nunca** almacenar cookies, tokens ni contenido de mensajes.
3. **Caché multimedia (`wa-media`)**: el sidecar descifra los archivos en `app_cache_dir/wa-media` (directorio privado `0700`, archivos `0600`) con límite LRU de 500 MiB. `clear_app_cache` envía `clear_media_cache` al sidecar y `clear_disk_cache` borra el directorio; cerrar sesión también la elimina. `assetProtocol` solo permite leer `$APPCACHE/wa-media/**` y la CSP incluye `asset: http://asset.localhost`.
4. **Arranque rápido**: la ventana principal se crea oculta (`visible: false`) y se muestra al finalizar la carga de la página, evitando parpadeos. La precarga de configuración crítica se ampliará antes del trabajo pesado de la WebView.

Las preferencias visuales de cristal (estilo de ventana, transparencia 0–100, transparencia extrema y material) se guardan **por tema** como valores no sensibles en `localStorage` bajo `glass-themes` (migrando solo al tema efectivo activo las antiguas claves `glass`, `glass-transparency`, `glass-intensity`, `glass-material` y `glass-extreme`, que se eliminan después); se validan antes de aplicarse y el material cruza IPC mediante una lista cerrada. No contienen datos de sesión ni mensajes.

### Control de datos: dos acciones separadas

| Acción | Comando | Efecto |
| :--- | :--- | :--- |
| **Limpiar caché** | `clear_app_cache` (`clearAppCache()`) | Vacía `MemoryCache`, pide `clear_media_cache` al sidecar para la caché `wa-media`, limpia el contenido de `app_cache_dir()` y los tipos de caché de la WebView si existe; no selecciona cookies ni IndexedDB ni toca `session.db`/`chats.db`. |
| **Cerrar sesión y borrar datos locales** | `logout_and_clear_data` (`logoutAndClearData()`) / `wa_logout` | Pide confirmación nativa y envía `logout` al sidecar (que borra `session.db`, `chats.db`, `avatars/` y la caché `wa-media`): plazo remoto de 15 s; si expira, borra el dispositivo local con plazo de 5 s (`local_delete_failed` si falla, `logout_timeout` si el borrado tuvo éxito, `logout_busy` si ya había un cierre en curso). Tras el cierre correcto limpia el almacén de la WebView anterior (`clear_legacy_session`: macOS `WKWebsiteDataStore` predeterminado con plazo de 30 s; Linux `app_data_dir()/webview` validado); cancelar no modifica datos. |

`clear_disk_cache` valida rutas canónicas y rechaza componentes ascendentes y enlaces simbólicos antes de eliminar archivos/carpetas en el directorio de caché. `ensure_private_dir` mantiene los permisos `0700` en Unix.

### Instancia única

`tauri-plugin-single-instance` (`lib.rs`) enfoca la ventana principal ante un segundo lanzamiento, evitando que dos procesos escriban a la vez en la misma sesión o caché.

### Reconexión y errores del puente

`WaBridge` supervisa el sidecar con espera creciente (1–30 s; vuelve a 1 s si el proceso fue estable ≥60 s). Al morir el proceso tras una conexión previa emite `wa://state` con `{"state":"connecting","reconnecting":true}`; si el puente no está disponible o agota el plazo de la operación, devuelve `AppError::SidecarUnavailable`, serializado como `sidecar_unavailable` sin detalles internos. La interfaz local muestra los datos guardados sin esperar conexión (con aviso «Conectando…» si se pierde), reintenta `wa_status` con esperas cortas ante `sidecar_unavailable` y muestra el error de motor con Reintentar si el estado falla por otra causa.

## Seguridad en runtime

### CSP y WebView

`src-tauri/tauri.conf.json` define una CSP estricta:

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: https: asset: http://asset.localhost;
media-src 'self' asset: http://asset.localhost;
connect-src 'self' ipc: http://ipc.localhost;
object-src 'none'; frame-ancestors 'none'; base-uri 'self'
```

- `unsafe-inline` en estilos es necesario para los estilos con scope de Astro (`<style>` incrustado).
- Sin `eval` ni scripts remotos. `object-src`/`frame-ancestors` bloqueados.
- `assetProtocol` está activado solo para `$APPCACHE/wa-media/**`; las rutas se validan sin componentes ascendentes ni symlinks antes de abrir, guardar o abrir documentos (solo PDF y texto plano saneados).
- El fondo prisma (degradados radiales CSS), las utilidades de cristal y los iconos Material Symbols Outlined (SVG locales en `src/assets/icons/` con licencia Apache 2.0) forman parte del bundle local; la interfaz no carga imágenes remotas ni añade orígenes a la CSP. Los temas de escritorio no incrustan fondos ni imágenes: su CSS solo declara transparencia, un color de respaldo sólido y glass tints; en macOS transparente el escritorio se ve a través del material nativo y en Linux/navegador se pinta el respaldo sólido.

### Capabilities (mínimo privilegio)

`src-tauri/capabilities/default.json` define la capacidad `shell` para la webview local con `core:event:allow-listen` y `core:event:allow-unlisten` (escuchar/desuscribir eventos); en la Fase 1 no existe webview remota. Los comandos de vinculación (`wa_*`), `whatsapp_navigate` y cierre de sesión validan etiqueta `shell`, URL local y estado desbloqueado. Cualquier permiso nuevo debe justificarse y evitar wildcards.

### Avisos nativos, badge y bandeja

- Las notificaciones nativas se generan **en Rust** (`services/notifications.rs` + `services/notifications_rules.rs`) al recibir eventos del puente, dentro del mismo estado atómico de bloqueo (`LockService::with_lock_state`), por lo que funcionan con la ventana oculta o bloqueada aunque la UI no reciba eventos. Solo notifican `message_upsert` en vivo marcados por el sidecar (`live`, `muted`, `archived`, `chat_name`, `chat_kind`, `preview`); `should_notify` descarta mensajes propios, historial/sincronización, chats silenciados o archivados, reacciones, ediciones, borrados, estados, canales/difusiones y el chat abierto con la ventana enfocada (`wa_set_active_chat` + foco del `WindowEvent`).
- **Privacidad**: por defecto el título es «WhatsApp» y el cuerpo «Mensaje nuevo» (o «N mensajes nuevos»), sin nombre ni texto. El ajuste «Mostrar nombre y texto» (`showContent`, apagado de inicio) añade nombre del chat, remitente en grupos y texto/preview. Con la app bloqueada el texto es siempre genérico, incluso si el ajuste está activado. Los textos y el contenido nunca se registran en logs.
- **Agrupación**: `Grouping` entrega como máximo una notificación por chat cada 3 s con recuento de los mensajes acumulados; una ráfaga tras conectar o reconectar se resume en un único aviso (silencio de 700 ms, tope de 5 s).
- **Ajustes y permiso**: `get_notification_preferences`/`set_notification_preferences` exigen shell local desbloqueado, validan el struct con serde `deny_unknown_fields` (`enabled`, `showContent`, `sound`) y guardan en `app_data_dir()/notifications.json` (`0600`). El permiso del sistema (`tauri-plugin-notification`) se pide únicamente cuando el usuario pasa `enabled` de false a true; no se pide al arrancar. `sound` usa el sonido del sistema si está activado.
- **Clic**: el manejador `on_action` del plugin solo atiende `tap` y muestra/enfoca la ventana principal (`show_main_window`); no abre ni marca como leído ningún chat.
- **Contador**: el sidecar calcula `unread` con SQL (`Store.UnreadTotal`: `SUM` sobre `json_extract` de chats no silenciados ni archivados) y agrupa los eventos en una goroutine fuera del manejador de eventos con como máximo un recálculo cada 500 ms y uno final garantizado, sin temporizadores ni goroutines vivos al cerrar o cerrar sesión; emite `unread` con `{"count": N}` cuando cambia. Rust actualiza el badge del Dock (macOS), el del lanzador (Linux vía `set_badge_count` de Tauri) y el tooltip de la bandeja (`TRAY_ID`) con tope visible 999. El título de WhatsApp Web ya no se usa para badge ni avisos; los helpers históricos de `services/unread.rs` solo se compilan con `#[cfg(test)]` para sus pruebas. `get_notification_preferences` exige desbloqueo y Ajustes recarga las preferencias al recibir `shell-lock-changed` desbloqueado.
- No se añaden capabilities ni permisos nuevos para la página remota de WhatsApp Web.

### Navegación y URLs

- La política de `services/navigation.rs` permite internamente solo HTTPS con host exacto `web.whatsapp.com` y `about:blank`; bloquea hosts similares y esquemas peligrosos.
- HTTP, HTTPS externos y `mailto:` se abren fuera mediante `tauri-plugin-opener`; las ventanas nuevas se deniegan.
- No hay capabilities remotas: WhatsApp Web no obtiene acceso IPC. La CSP local permanece intacta.
- En la Fase 1 la webview remota `whatsapp` no se crea al arrancar; esta política y `create_remote_view` se conservan para fases siguientes.

### Frontera IPC y errores

- Los comandos validan la entrada (p. ej. `is_allowed_whatsapp_url` rechaza URLs vacías con `AppError::InvalidInput`).
- `AppError` (`thiserror`) se serializa como cadena hacia el frontend; los mensajes no exponen rutas privadas ni secretos. Los fallos del puente se reducen a `AppError::SidecarUnavailable` (`sidecar_unavailable`, incluido el timeout) o a un error genérico, sin reenviar datos del protocolo.
- Los eventos `qr` y `pair_code` se consultan y emiten de forma atómica con el estado de bloqueo (`LockService::with_lock_state`); si la app está bloqueada se descartan y no llegan a la UI. `wa://state` solo transporta el estado de conexión y sigue llegando.
- Código específico de SO aislado en `src-tauri/src/platform/` mediante `#[cfg(target_os = "macos")]` y `#[cfg(target_os = "linux")]`.
- Los comandos de chats, conversación, multimedia y fases 2–5 reutilizan `authorize` (shell local `shell` desbloqueado); las rutas de adjuntos y de la caché se validan contra `app_cache_dir/wa-media` sin componentes ascendentes ni symlinks.

## Límites de whatsmeow

- Es una librería **no oficial**: puede dejar de funcionar con cambios de WhatsApp y su uso tiene riesgo para la cuenta.
- Las llamadas se abren en WhatsApp oficial tras confirmación, no dentro de la app.
- Sin cambio de foto de perfil (`profile_set_photo` devuelve `unsupported`) ni creación de comunidades (solo `communities_list`).
- `gallery_list` no devuelve enlaces de descarga; cada archivo se obtiene a partir de su mensaje y pasa por la caché `wa-media`.
- El historial puede llegar parcial o faltante (`wa_status.history`: `missing`, `partial` o `complete`); la UI avisa y ofrece revincular.

## Verificación de seguridad y pruebas

- Pruebas Rust (`cargo test` en `src-tauri/`): validación de URLs, `MemoryCache`, visibilidad única, PIN/backoff, llavero no disponible con reintento manual (`services/lock_availability_tests.rs`), `NoEntry` sin marcar unavailable (`lock/keyring.rs`), reglas puras de notificaciones, agrupación, textos y contador (`services/notifications_rules_tests.rs`), validación/persistencia privada de preferencias (`services/notifications_prefs_tests.rs`) y `services/wa_bridge_state_tests.rs` (reconexión, `sidecar_unavailable`, supresión de eventos con bloqueo).
- Pruebas Go (`go test -race ./...` y `go vet ./...` en `sidecar/`): protocolo, almacén, `UnreadTotal` en SQL sin silenciados ni archivados, metadatos de notificación en `message_upsert` (historial sin consultar chat), evento `unread` y agrupación de 5.000 eventos en `waclient`.
- Pruebas TS (`bun test`): helpers de plataforma, pairing, secciones locales, bloqueo fail-closed, llavero no disponible y preferencias de notificaciones.
- Checklist completo antes de cerrar cambios en [`CLAUDE.md`](../CLAUDE.md).

## Pendientes recomendados

- Cifrar `session.db` y `chats.db` (Fase 6).
- Verificar en sesión real macOS el borrado del almacén antiguo al cerrar sesión y los plazos de logout.
- Validar Linux en un equipo real (WebKitGTK, Secret Service, multimedia y bandeja).
- Actualizador firmado para distribución.

El cierre de sesión del sidecar elimina su dispositivo local, `chats.db`, `avatars/` y la caché `wa-media`; además `clear_legacy_session` limpia el almacén de la WebView anterior aunque ya no exista: en macOS usa `WKWebsiteDataStore.defaultDataStore` (plazo de 30 s en el hilo principal) y en Linux borra `app_data_dir()/webview` tras validar que está dentro del directorio raíz, no es symlink y no tiene componentes ascendentes. Un fallo de limpieza devuelve error genérico. Linux está sin validar en un equipo real.

### PIN local

El PIN opcional admite 4–8 dígitos ASCII. Argon2id genera un hash con sal aleatoria; únicamente el hash se guarda en Keychain (macOS) o Secret Service (Linux) mediante `keyring`. Las preferencias no secretas se guardan en `app_data_dir` con directorio 0700 y archivo 0600 en Unix. El estado activado se deriva de la presencia del hash en el llavero: si el archivo JSON no existe o es inválido se usan valores por defecto y, si hay hash, se inicia bloqueada. Si el llavero no está disponible (por ejemplo Linux sin Secret Service), la app abre en la pantalla de bloqueo con un aviso claro y botón «Reintentar» en lugar del teclado de PIN; sigue siendo fail-closed (`locked: true`, `enabled: false`, `keyringUnavailable: true`), no muestra datos, no inicia el sidecar y no hace reintentos automáticos en bucle. El botón llama a `retry_lock`, que vuelve a consultar el llavero solo a petición del usuario; si responde, arranca el sidecar y muestra el PIN o desbloquea según haya hash. Solo los fallos reales de acceso marcan el llavero como no disponible: `NoEntry` indica que el llavero responde sin hash guardado. Tras cinco intentos fallidos se espera 30 segundos y la espera se duplica con cada fallo posterior; el contador y la fecha de reintento se persisten en el JSON. Las operaciones devuelven errores genéricos y el PIN solo se desactiva tras eliminar el hash del llavero.

El bloqueo de la Fase 1 es fail-closed: `LockScreen` se renderiza visible por defecto cubriendo toda la ventana, `#app-shell` queda `inert` y `shell.ts` consulta `lockStatus()` al inicio con un plazo de 3 s (`scripts/lock-state.ts`). Si la consulta falla o tarda más, la pantalla sigue bloqueada; solo se oculta cuando `lockStatus` confirma `locked: false` (`enabled: false`) y una respuesta tardía se aplica salvo que un evento `app-lock-changed` más reciente la haya sustituido. Mientras está bloqueado, los comandos `wa_*` y `whatsapp_navigate` se rechazan y el puente suprime `qr` y `pair_code` hacia la UI. El bloqueo no sustituye el cifrado de disco ni protege frente a modificación local o borrado del JSON de intentos, ni frente a cambios del reloj del sistema. La interfaz local permite configurar y verificar el PIN, sin mostrar detalles internos de los errores; la espera entre intentos se presenta mediante una cuenta atrás. Linux requiere un servicio Secret Service disponible y no se ha validado aquí en una sesión Linux real.

### Aislamiento de webviews

En la Fase 1 solo existe la webview local `shell`, con capacidad mínima para escuchar/desuscribir eventos; la webview remota `whatsapp` no se crea al arrancar y su código de navegación (lista de destinos, incluidas Llamadas y Multimedia, política de enlaces externos y tema CSS sujeto a CSP) se conserva sin uso para fases siguientes. Los comandos de vinculación (`wa_*`), `whatsapp_navigate` y cierre de sesión validan la etiqueta del llamador, la URL local y el estado desbloqueado. El bloqueo cubre la interfaz local con el overlay opaco de `LockScreen` y mantiene `#app-shell` inerte; los eventos `qr` y `pair_code` no se reenvían con la app bloqueada.

En macOS se habilita la API privada de Tauri para transparencia y el material nativo de la ventana; el shell usa superficies translúcidas (los temas con `backdrop: 'desktop'` dejan ver el escritorio/vibrancy y aplican su propio oscurecido de cristal para contraste AA) y Linux conserva superficies sólidas con el color de respaldo `--window-fallback` del tema. Esta configuración corresponde a distribución personal, no a Mac App Store.

## Sesión del sidecar

El sidecar guarda `session.db` y `chats.db` en el directorio privado suministrado por `--data-dir`, con permisos 0700 para el directorio y 0600 para ambas bases; también recibe `--cache-dir` (`app_cache_dir/wa-media`) para la caché multimedia. SQLite usa `modernc.org/sqlite`, implementado en Go sin CGO, con claves foráneas activadas; ninguna de las dos bases está cifrada en disco todavía (pendiente de Fase 6) y quien tenga acceso a la cuenta local puede leerlas. Las ediciones y borrados entrantes solo se aplican si el remitente coincide con el autor del mensaje guardado (resolviendo alias LID/número y mensajes propios de otro dispositivo); los eventos no válidos se ignoran sin emitir cambios. Como el sidecar no conserva administradores de grupo, un borrado de grupo de un tercero no se aplica. El cierre de sesión remoto tiene un plazo de 15 s y no bloquea el lector de órdenes (`logout_busy` si ya hay un cierre en curso); si expira, desconecta y borra el dispositivo local con un plazo de 5 s: si el borrado local falla devuelve `local_delete_failed` sin confirmar el cierre; si expira el plazo con borrado local correcto emite `logged_out` y responde `logout_timeout`; un fallo remoto sin timeout conserva los datos (`logout_failed`). `pair_qr` es idempotente con un QR activo y el canal QR de whatsmeow rota los códigos sin reconectar. Los QR y códigos viajan únicamente por el canal de eventos (`qr` y `pair_code` se suprimen con la app bloqueada), nunca por logs; los errores y logs técnicos son genéricos. La variable `WA_SIDECAR_LOG` controla el umbral de stderr, por defecto `warn`. No debe guardarse stdout en registros, pues transporta datos de vinculación sensibles.

Los eventos `message_upsert` de mensajes nuevos en vivo incluyen `live: true` (falso para historial y ediciones), `muted`, `archived`, `chat_name`, `chat_kind` y `preview` para que Rust decida las notificaciones sin depender de la UI; los mensajes propios enviados desde el sidecar no llevan `live` y el historial no consulta el chat. El evento `unread` solo transporta `{"count": N}` con la suma SQL de chats no silenciados ni archivados, calculada como máximo cada 500 ms y con recálculo final garantizado. Con la app bloqueada estos eventos se procesan internamente en Rust para avisos genéricos y contador, pero no se reenvían al shell.

El puente entrega al sidecar `app_data_dir()/wa`, preparado con permisos 0700, y `app_cache_dir()/wa-media` como `--cache-dir`; la sesión permanece separada de la caché, por lo que limpiarla no elimina `session.db` ni `chats.db`. El proceso se inicia desde Rust sin permisos de shell para el frontend y stderr se descarta. Las respuestas de error se convierten en errores genéricos (`sidecar_unavailable` cuando el puente no está disponible o agota el plazo, sin detalles internos); los datos de vinculación no se escriben en logs. Tras un cierre de sesión correcto, Rust limpia el almacén de la WebView anterior con `session::clear_legacy_session`.

Limpiar la caché multimedia no espera a las descargas en curso: invalida su generación para que no puedan volver a publicar archivos después del borrado.

El filtro de eventos durante el bloqueo deja pasar únicamente el estado de conexión sin identificadores; al desbloquear se recargan chats, estados, llamadas, galería, destacados, comunidades y perfil, la conversación se cierra al bloquear y recarga la primera página al reabrirse, la vinculación reconsulta el estado y el QR, y se descarta el progreso de sincronización anterior. La limpieza de caché requiere una ventana autorizada y la aplicación desbloqueada.

El puente limita la memoria dedicada a cada línea y descarta líneas excesivas sin dejar de procesar las siguientes.

El borrado de sesión vacía todas las tablas de datos de whatsmeow, incluidas las tablas sin clave foránea de LID y tokens de privacidad, y conserva solamente la versión del esquema.

Los envíos, descargas, eventos y recuperación de cuenta admitidos se cancelan y agotan antes de eliminar datos. La desvinculación remota confirmada borra chats, historial, avatares, medios, identidad y datos de sesión; los fallos de conexión sin una razón de desvinculación no activan ese borrado. Si no es posible agotar el trabajo dentro del plazo, se mantiene bloqueada la admisión y no se declara completada la limpieza.

## Notas de voz: captura y temporales

La captura nativa empieza únicamente a petición del shell local autorizado y desbloqueado. El permiso de macOS se pide explícitamente después de esa petición; si se deniega o no hay dispositivo se comunica un código sin detalles ni rutas privadas. El acceso al micrófono se invalida al bloquear, ocultar, cambiar de chat, cerrar sesión o salir, y también ante errores o al llegar a 15 minutos. Un envío en curso (`sending`) ya tiene el micrófono liberado y continúa en segundo plano si cambia el chat, se oculta la ventana o se bloquea la app; solo lo cancelan `wa_voice_cancel` explícito, el cierre de sesión y la salida de la app. Solo se permite un grabador y el destino queda fijado al comienzo; canales y difusiones no son destinos válidos.

El PCM se procesa incrementalmente y el Ogg/Opus se conserva en memoria hasta el envío. El archivo temporal de carga se crea con `0600` en el directorio privado `voice-tmp` (`0700`), no se expone por IPC y se elimina al finalizar o cancelar; al arrancar se eliminan únicamente restos con nombres UUID creados por el grabador. La cola de captura es acotada y un desbordamiento cancela la grabación. Ni las muestras, las rutas temporales ni los contenidos de notas se registran en logs.

En el frontend, `scripts/voice-recorder.svelte.ts` solo usa los wrappers tipados de `lib/tauri/voice.ts`, no recibe ni muestra rutas temporales y traduce los errores a mensajes locales; `listenVoice` y los temporizadores se liberan al desmontar, cambiar de chat o bloquear, y durante un envío en segundo plano se limpia la vista local sin llamar a `waVoiceCancel`. El modo demo simula niveles en memoria sin invocar IPC ni solicitar el micrófono.

`chats.db` emplea WAL con archivos auxiliares `-wal` y `-shm` privados (0600, como la base). Al borrar la cuenta se cierran las conexiones de lectura, se abandona WAL para consolidar los borrados y se eliminan ambos archivos auxiliares antes de habilitar de nuevo WAL para una cuenta futura. Los alias LID/número también se eliminan al cerrar sesión.

El IPC `set_window_material` acepta únicamente el enum de materiales documentado en `THEMES.md` y exige la webview local autorizada; no recibe rutas ni código y en Linux no aplica efectos.

El comando autorizado `set_window_material` valida `transparency` como entero opcional de 0 a 100; no amplía capacidades ni accede a datos de sesión. Los temas sin fondo de escritorio omiten el campo y restauran el alpha nativo a 1.
