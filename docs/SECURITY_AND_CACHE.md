# Seguridad, privacidad y caché

Guía de las medidas de seguridad, persistencia local y estrategia de caché de `whatsapp-app`. Contexto general de capas en [`ARCHITECTURE.md`](./ARCHITECTURE.md).

## Persistencia local y sesión

- **Datos de sesión/WebView**: se almacenan en el directorio privado de la app (`app_data_dir()` de Tauri), nunca dentro del repositorio ni en rutas públicas o compartidas.
- **Permisos en Unix (macOS/Linux)**: `services/cache.rs::ensure_private_dir` crea los directorios con `0700`. Se aplica a `app_data_dir()` y `app_cache_dir()` durante el `setup` de `lib.rs`.
- **Secretos propios** (PIN/bloqueo local, tokens de integraciones futuras): usar el llavero del sistema operativo (macOS Keychain / Linux Secret Service vía `keyring`), nunca archivos en texto plano.
- **Logs**: `src/lib/logger.ts` y los errores de Rust solo registran mensajes estáticos; nunca cookies, tokens, contenido de mensajes ni rutas privadas del usuario.

## Caché

Capas previstas y su estado actual:

1. **Caché de recursos WebView** en `app_cache_dir()`: acelera arranques y recargas de WhatsApp Web (la gestiona el WebView; el comando `clear_app_cache` limpia su contenido en disco).
2. **Caché en memoria (Rust)**: `MemoryCache` en `src-tauri/src/services/cache.rs`.
   - Capacidad máxima y TTL configurados en `lib.rs`: `MEMORY_CACHE_CAPACITY = 256`, `MEMORY_CACHE_TTL = 300 s`.
   - Expiración perezosa al leer/escribir y límite de entradas con desalojo simple.
   - Uso previsto: estado, preferencias y metadatos frecuentes. **Nunca** almacenar cookies, tokens ni contenido de mensajes.
3. **Arranque rápido**: la ventana principal se crea oculta (`visible: false`) y se muestra tras ejecutar el `setup` (ajustes de plataforma + directorios privados), evitando parpadeos. La precarga de configuración crítica se ampliará antes del trabajo pesado de la WebView.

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

### Navegación y URLs

- Dominios permitidos (`commands/whatsapp.rs`): `web.whatsapp.com`, `www.whatsapp.com` y `faq.whatsapp.com`; además se exige esquema `https://`.
- `validate_whatsapp_url` rechaza `http://`, dominios externos, hosts tipo `web.whatsapp.com.evil.com` y esquemas como `javascript:`.
- El frontend puede consultar `isAllowedWhatsAppUrl(url)` antes de navegar internamente.
- **Pendiente**: enganchar el manejo de navegación de la WebView para abrir enlaces externos en el navegador del sistema y bloquear popups no confiables.

### Frontera IPC y errores

- Los comandos validan la entrada (p. ej. `is_allowed_whatsapp_url` rechaza URLs vacías con `AppError::InvalidInput`).
- `AppError` (`thiserror`) se serializa como cadena hacia el frontend; los mensajes no exponen rutas privadas ni secretos.
- Código específico de SO aislado en `src-tauri/src/platform/` mediante `#[cfg(target_os = "macos")]` y `#[cfg(target_os = "linux")]`.

## Verificación de seguridad y pruebas

- Pruebas Rust (`cargo test` en `src-tauri/`): validación de URLs oficiales/bloqueadas y comportamiento de `MemoryCache` (TTL, capacidad, limpieza).
- Pruebas TS (`bun test`): helpers de plataforma y exportación de wrappers IPC.
- Checklist completo antes de cerrar cambios en [`CLAUDE.md`](../CLAUDE.md).

## Pendientes recomendados

- Bloqueo local opcional al inicio/inactividad (PIN o biometría del SO).
- Aislamiento real de la sesión de WhatsApp Web en la WebView y limpieza segura al cerrar sesión.
- Notificaciones nativas reales (`services/notifications.rs` es placeholder) y bandeja del sistema.
- Actualizador firmado para distribución.
