# Seguridad, privacidad y caché

Guía de las medidas de seguridad, persistencia local y estrategia de caché de `whatsapp-app`. Contexto general de capas en [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Persistencia local y sesión

- **Datos de sesión/WebView**: Linux usa un directorio privado `webview` dentro de `app_data_dir()`; macOS usa el almacén persistente predeterminado de WKWebView para mantener compatibilidad anterior a macOS 14, sin `profile_identifier`.
- **Permisos en Unix (macOS/Linux)**: `services/cache.rs::ensure_private_dir` crea los directorios con `0700`. Se aplica a `app_data_dir()` y `app_cache_dir()` durante el `setup` de `lib.rs`.
- **Secretos propios** (PIN/bloqueo local, tokens de integraciones futuras): usar el llavero del sistema operativo (macOS Keychain / Linux Secret Service vía `keyring`), nunca archivos en texto plano.
- **Logs**: `src/lib/logger.ts` y los errores de Rust solo registran mensajes estáticos; nunca cookies, tokens, contenido de mensajes ni rutas privadas del usuario.

## Caché

Capas previstas y su estado actual:

1. **Caché de recursos WebView**: se limpia mediante el almacén nativo de cada motor, seleccionando solo memoria, disco y caché de aplicación offline; no se seleccionan cookies ni IndexedDB.
2. **Caché en memoria (Rust)**: `MemoryCache` en `src-tauri/src/services/cache.rs`.
   - Capacidad máxima y TTL configurados en `lib.rs`: `MEMORY_CACHE_CAPACITY = 256`, `MEMORY_CACHE_TTL = 300 s`.
   - Expiración perezosa al leer/escribir y límite de entradas con desalojo simple.
   - Uso previsto: estado, preferencias y metadatos frecuentes. **Nunca** almacenar cookies, tokens ni contenido de mensajes.
3. **Arranque rápido**: la ventana principal se crea oculta (`visible: false`) y se muestra al finalizar la carga de la página, evitando parpadeos. La precarga de configuración crítica se ampliará antes del trabajo pesado de la WebView.

### Control de datos: dos acciones separadas

| Acción | Comando | Efecto |
| :--- | :--- | :--- |
| **Limpiar caché** | `clear_app_cache` (`clearAppCache()`) | Vacía `MemoryCache`, el contenido de `app_cache_dir()` y los tipos de caché de la WebView; recarga tras el callback nativo. No selecciona cookies ni IndexedDB. |
| **Cerrar sesión y borrar datos locales** | `logout_and_clear_data` (`logoutAndClearData()`) | Pide confirmación, elimina todos los tipos del almacén WebView y navega a WhatsApp Web tras el callback; cancelar no modifica datos. |

`clear_disk_cache` valida rutas canónicas y rechaza componentes ascendentes y enlaces simbólicos antes de eliminar archivos/carpetas en el directorio de caché. `ensure_private_dir` mantiene los permisos `0700` en Unix.

### Instancia única

`tauri-plugin-single-instance` (`lib.rs`) enfoca la ventana principal ante un segundo lanzamiento, evitando que dos procesos escriban a la vez en la misma sesión o caché.

## Seguridad en runtime

### CSP y WebView

`src-tauri/tauri.conf.json` define una CSP estricta:

```text
default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
img-src 'self' data: https:; connect-src 'self' ipc: http://ipc.localhost;
font-src 'self' data:; object-src 'none'; frame-ancestors 'none'; base-uri 'self'
```

- `unsafe-inline` en estilos es necesario para los estilos con scope de Astro (`<style>` incrustado).
- Sin `eval` ni scripts remotos. `object-src`/`frame-ancestors` bloqueados.

### Capabilities (mínimo privilegio)

`src-tauri/capabilities/default.json` concede a la ventana `main` únicamente:

- `core:default`
- `core:window:allow-show`, `core:window:allow-hide`, `core:window:allow-set-focus`

Cualquier permiso nuevo debe justificarse y evitar wildcards.

### Avisos nativos, badge y bandeja

- `on_document_title_changed` (`services/window.rs`) solo extrae el prefijo `(N)` del título mediante `services/unread.rs` (tope 999); el título no se registra ni se guarda.
- El aviso nativo usa `tauri-plugin-notification` únicamente desde Rust: título fijo «WhatsApp» y cuerpo genérico «1 mensaje sin leer» / «N mensajes sin leer», sin remitente ni contenido. Solo se emite cuando el conteo sube y la ventana no tiene foco.
- El badge del Dock (solo macOS) y el tooltip de la bandeja (`TRAY_ID`) muestran únicamente el número; nunca datos de conversaciones.
- No se añaden capabilities ni permisos nuevos para la página remota de WhatsApp Web.

### Navegación y URLs

- La política de `services/navigation.rs` permite internamente solo HTTPS con host exacto `web.whatsapp.com` y `about:blank`; bloquea hosts similares y esquemas peligrosos.
- HTTP, HTTPS externos y `mailto:` se abren fuera mediante `tauri-plugin-opener`; las ventanas nuevas se deniegan.
- No hay capabilities remotas: WhatsApp Web no obtiene acceso IPC. La CSP local permanece intacta.

### Frontera IPC y errores

- Los comandos validan la entrada (p. ej. `is_allowed_whatsapp_url` rechaza URLs vacías con `AppError::InvalidInput`).
- `AppError` (`thiserror`) se serializa como cadena hacia el frontend; los mensajes no exponen rutas privadas ni secretos.
- Código específico de SO aislado en `src-tauri/src/platform/` mediante `#[cfg(target_os = "macos")]` y `#[cfg(target_os = "linux")]`.

## Verificación de seguridad y pruebas

- Pruebas Rust (`cargo test` en `src-tauri/`): validación de URLs oficiales/bloqueadas, comportamiento de `MemoryCache` (TTL, capacidad, limpieza), lógica de no leídos (título, aviso genérico) y visibilidad única de la ventana.
- Pruebas TS (`bun test`): helpers de plataforma y exportación de wrappers IPC.
- Checklist completo antes de cerrar cambios en [`CLAUDE.md`](../CLAUDE.md).

## Pendientes recomendados

- Bloqueo local opcional al inicio/inactividad (PIN o biometría del SO).
- Verificar la implementación de WebKitGTK mediante compilación y pruebas en Linux.
- Actualizador firmado para distribución.

En macOS, WKWebsiteDataStore administra por separado los tipos de caché, cookies e IndexedDB; en Linux WebsiteDataManager los administra en el perfil WebKitGTK. El borrado de sesión usa la API nativa del almacén y no elimina el perfil Linux mientras está abierto. Para cerrar sesión, primero se descarga la página navegando a about:blank y se espera su carga; después se borra el almacén y se recarga tras el callback nativo. Los fallos o tiempos de espera se notifican sin confirmar el borrado; debe verificarse el flujo completo en una prueba de integración. El código Linux aún no se ha compilado en Linux.

### PIN local

El PIN opcional admite 4–8 dígitos ASCII. Argon2id genera un hash con sal aleatoria; únicamente el hash se guarda en Keychain (macOS) o Secret Service (Linux) mediante `keyring`. Las preferencias no secretas se guardan en `app_data_dir` con directorio 0700 y archivo 0600 en Unix. El estado activado se deriva de la presencia del hash en el llavero: si el archivo JSON no existe o es inválido se usan valores por defecto y, si hay hash, se inicia bloqueada. Si el llavero no está disponible, el arranque falla sin mostrar WhatsApp. Tras cinco intentos fallidos se espera 30 segundos y la espera se duplica con cada fallo posterior; el contador y la fecha de reintento se persisten en el JSON. Las operaciones devuelven errores genéricos y el PIN solo se desactiva tras eliminar el hash del llavero.

El bloqueo mantiene oculta la ventana remota y no sustituye el cifrado de disco ni protege frente a modificación local o borrado del JSON de intentos, ni frente a cambios del reloj del sistema. La interfaz local permite configurar y verificar el PIN, sin mostrar detalles internos de los errores; la espera entre intentos se presenta mediante una cuenta atrás. Linux requiere un servicio Secret Service disponible y no se ha validado aquí en una sesión Linux real.

### Aislamiento de webviews

La capacidad `shell` se limita a la webview local y a escuchar eventos; `whatsapp` no tiene capacidad remota. Los comandos de navegación y bloqueo validan la etiqueta y URL local del llamador. La navegación de WhatsApp mantiene la lista de destinos, incluidas Llamadas y Multimedia, y la política de enlaces externos; no se recibe JavaScript del frontend. El tema se empaqueta como CSS y se inserta al cargar mediante un script local, sujeto a la CSP de la página remota. El bloqueo oculta la webview remota, manteniendo visible la interfaz local.

En macOS se habilita la API privada de Tauri para transparencia y el material nativo de la ventana; el shell usa superficies translúcidas y Linux conserva superficies sólidas. Esta configuración corresponde a distribución personal, no a Mac App Store.

## Sesión del sidecar

El sidecar guarda `session.db` en el directorio privado suministrado por `--data-dir`, con permisos 0700 para el directorio y 0600 para la base de datos. SQLite usa `modernc.org/sqlite`, implementado en Go sin CGO, con claves foráneas activadas; los datos de sesión no están cifrados en disco en esta fase y quien tenga acceso a la cuenta local puede leerlos. El cierre de sesión remota elimina la sesión si WhatsApp confirma la operación; un fallo remoto conserva los datos y devuelve un error. Los QR y códigos viajan únicamente por el canal de eventos, nunca por logs; los errores y logs técnicos son genéricos. La variable `WA_SIDECAR_LOG` controla el umbral de stderr, por defecto `warn`. No debe guardarse stdout en registros, pues transporta datos de vinculación sensibles.

El puente entrega al sidecar `app_data_dir()/wa`, preparado con permisos 0700; esta ruta permanece separada de la caché, por lo que limpiarla no elimina la sesión. El proceso se inicia desde Rust sin permisos de shell para el frontend y stderr se descarta. Las respuestas de error se convierten en errores genéricos; los datos de vinculación no se escriben en logs.
