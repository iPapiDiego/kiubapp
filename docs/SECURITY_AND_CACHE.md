# Seguridad, privacidad y caché

Guía de las medidas de seguridad, persistencia local y estrategia de caché de `whatsapp-app`. Contexto general de capas en [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Persistencia local y sesión

- **Datos de sesión/WebView**: Linux usa un directorio privado `webview` dentro de `app_data_dir()`; macOS usa el almacén persistente predeterminado de WKWebView para mantener compatibilidad anterior a macOS 14, sin `profile_identifier`.
- **Permisos en Unix (macOS/Linux)**: `services/cache.rs::ensure_private_dir` crea los directorios con `0700`. Se aplica a `app_data_dir()` y `app_cache_dir()` durante el `setup` de `lib.rs`.
- **Secretos propios** (PIN/bloqueo local, tokens de integraciones futuras): usar el llavero del sistema operativo (macOS Keychain / Linux Secret Service vía `keyring`), nunca archivos en texto plano.
- **Logs**: `src/lib/logger.ts` y los errores de Rust solo registran mensajes estáticos; nunca cookies, tokens, contenido de mensajes ni rutas privadas del usuario.

## Caché

Capas previstas y su estado actual:

1. **Caché de recursos WebView**: la gestiona el motor de la plataforma; no se ha conectado su limpieza a `clear_app_cache`, que limpia únicamente el directorio de caché de la aplicación.
2. **Caché en memoria (Rust)**: `MemoryCache` en `src-tauri/src/services/cache.rs`.
   - Capacidad máxima y TTL configurados en `lib.rs`: `MEMORY_CACHE_CAPACITY = 256`, `MEMORY_CACHE_TTL = 300 s`.
   - Expiración perezosa al leer/escribir y límite de entradas con desalojo simple.
   - Uso previsto: estado, preferencias y metadatos frecuentes. **Nunca** almacenar cookies, tokens ni contenido de mensajes.
3. **Arranque rápido**: la ventana principal se crea oculta (`visible: false`) y se muestra al finalizar la carga de la página, evitando parpadeos. La precarga de configuración crítica se ampliará antes del trabajo pesado de la WebView.

### Control de datos: dos acciones separadas

| Acción | Comando | Efecto |
| :--- | :--- | :--- |
| **Limpiar caché** | `clear_app_cache` (`clearAppCache()`) | Vacía `MemoryCache` y elimina el contenido de `app_cache_dir()`. **No** borra la sesión ni `app_data_dir()`. Devuelve `ClearCacheResult` con los conteos. |
| **Cerrar sesión y borrar datos locales** | *Pendiente* | Deberá eliminar sesión/WebView data en `app_data_dir()` y la caché en memoria; irá en un comando separado para no confundir ambas acciones. |

`clear_disk_cache` itera los hijos del directorio de caché y elimina archivos/carpetas, sin tocar el directorio raíz ni la sesión. `ensure_private_dir` mantiene los permisos `0700` en Unix.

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
- El aviso nativo usa `tauri-plugin-notification` únicamente desde Rust: título fijo «WhatsApp App» y cuerpo genérico «1 mensaje sin leer» / «N mensajes sin leer», sin remitente ni contenido. Solo se emite cuando el conteo sube y la ventana no tiene foco.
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
- Limpieza segura de la sesión al cerrar sesión.
- Actualizador firmado para distribución.
