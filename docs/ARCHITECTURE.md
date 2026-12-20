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
│  commands/{app,whatsapp}   services/{cache,notifications}                  │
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
| `lib.rs` | Builder de Tauri: `tauri-plugin-single-instance`, `MemoryCache` gestionado, `setup`, `invoke_handler`. |
| `commands/app.rs` | `get_app_info` (metadatos/plataforma) y `clear_app_cache` (limpia caché de memoria y disco). |
| `commands/whatsapp.rs` | `get_whatsapp_config`, `is_allowed_whatsapp_url` y `validate_whatsapp_url` (lista blanca de dominios HTTPS oficiales). |
| `services/cache.rs` | `MemoryCache` (capacidad máxima + TTL), `ensure_private_dir` (permisos `0700` en Unix) y `clear_disk_cache`. |
| `services/navigation.rs` | Política de navegación principal, ventanas nuevas y user agent por plataforma. |
| `services/notifications.rs` | Placeholder de notificaciones nativas. |
| `platform/mod.rs` | `apply_platform_setup` y `current_platform`. |
| `platform/macos.rs` | Ajustes específicos de macOS (WKWebView, dock, menús, Keychain). |
| `platform/linux.rs` | Ajustes específicos de Linux (WebKitGTK, tray, Secret Service). |
| `utils/error.rs` | `AppError` (`thiserror` + `Serialize`) y alias `AppResult<T>`. |

## Contratos IPC

| Comando Rust | Wrapper TypeScript | Tipos | Descripción |
| :--- | :--- | :--- | :--- |
| `get_app_info` | `getAppInfo()` | `AppInfo` | Nombre, versión y plataforma actual. |
| `clear_app_cache` | `clearAppCache()` | `ClearCacheResult` | Limpia caché en memoria y disco sin cerrar sesión. |
| `get_whatsapp_config` | `getWhatsAppConfig()` | `WhatsAppConfig` | URL base y dominios permitidos de WhatsApp Web. |
| `is_allowed_whatsapp_url(url)` | `isAllowedWhatsAppUrl(url)` | `boolean` | Valida si una URL es navegable internamente. |

Reglas para nuevos comandos:

1. Añadir el `#[tauri::command]` en `src-tauri/src/commands/` y registrarlo en `invoke_handler` (`lib.rs`).
2. Crear su wrapper tipado en `src/lib/tauri/` y re-exportarlo en `src/lib/tauri/index.ts`.
3. Declarar los tipos de entrada/salida en `src/types/`.
4. Devolver errores con `AppError`/`AppResult`; evitar `.unwrap()`/`.expect()` en producción.
5. Documentar el comando con comentarios `///` y añadir pruebas cuando corresponda.

## Flujo de arranque

1. `tauri-plugin-single-instance` enfoca la ventana principal si se intenta abrir una segunda instancia (evita escrituras concurrentes en sesión/caché).
2. `lib.rs` registra `MemoryCache` (256 entradas, TTL 300 s) como estado gestionado.
3. `setup` aplica ajustes de plataforma y crea la ventana `main` oculta con WhatsApp Web y navegación controlada.
4. La ventana se muestra al finalizar la carga; Linux utiliza un perfil privado y macOS el almacén predeterminado de WKWebView.
5. `invoke_handler` expone los comandos IPC.

## Configuración del proyecto

- `astro.config.mjs`: integra Tailwind CSS v4 mediante `@tailwindcss/vite`.
- `package.json`: los scripts de Astro usan el runtime de Bun (`bunx --bun astro ...`); `bun test` ejecuta las pruebas y `cargo tauri` lanza la app de escritorio.
- `src-tauri/tauri.conf.json`: CSP estricta (la ventana `main` de 1200×800, mínima 800×560, se crea en Rust), `devUrl` en `http://localhost:4321`, `frontendDist` en `../dist` e iconos para macOS/Linux/Windows.
- `src-tauri/capabilities/default.json`: permisos mínimos de Tauri v2 para la ventana principal.
- `src-tauri/icons/`: iconos generados con `cargo tauri icon public/favicon.svg` (macOS `.icns`, Windows `.ico`, PNG y recursos de escritorio).

## Pruebas y verificación

- Frontend/TS: `tests/unit/` y `tests/integration/` con `bun test`.
- Backend Rust: pruebas unitarias inline con `#[cfg(test)]` en `commands/whatsapp.rs` y `services/cache.rs`; ejecutar `cargo test` dentro de `src-tauri/`.
- Antes de cerrar una tarea ejecutar el checklist de [`CLAUDE.md`](../CLAUDE.md) y re-indexar `codebase-memory-mcp`.

## Estado actual y pendientes

Implementado: esqueleto completo, Tailwind, Tauri v2, instancia única, caché en memoria y limpieza de caché en disco, validación de URL de WhatsApp Web, comandos IPC base, iconos, tests y documentación.

Implementado también: WebView de WhatsApp, navegación externa y bloqueo de popups.

Pendiente para próximas iteraciones: tray y ocultación de ventana, notificaciones nativas, llavero del SO (`keyring`), bloqueo local opcional, comando separado para cerrar sesión y borrar datos locales, y actualizador firmado.
