# CLAUDE.md

Reglas, stack y arquitectura de **KiubApp**, cliente de escritorio no oficial para WhatsApp (repositorio `whatsapp-app`, que pasará a `kiubapp`). El identificador, las carpetas de datos, el llavero, los eventos `wa://*` y el binario conservan el nombre antiguo a propósito (ver `docs/ARCHITECTURE.md`, «Nombre e icono»).

> Mantener este archivo y `AGENTS.md` sincronizados ante cualquier cambio de reglas o arquitectura.

## 1. Uso obligatorio de `codebase-memory-mcp`

- **Prioridad absoluta**: usar siempre el MCP `codebase-memory-mcp` para explorar el código, buscar símbolos, analizar dependencias, trazar llamadas y planificar o verificar modificaciones.
- **Orden de uso**:
  1. `list_projects` / `index_status` al iniciar o tras cambios grandes.
  2. `search_graph` para encontrar funciones, componentes, comandos Tauri, structs y módulos.
  3. `trace_path` para revisar llamadores y dependencias antes de modificar o refactorizar.
  4. `get_code_snippet` para leer el código exacto de los símbolos relevantes.
  5. `check_index_coverage` para validar rutas candidatas y detectar rangos sin indexar.
  6. `query_graph` / `get_architecture` para consultas estructurales o vista general.
- **Mantenerlo siempre actualizado**: ejecutar `index_repository` (o verificar con `detect_changes` / `index_status`) antes de hacer cambios importantes y después de crear, mover o modificar archivos, para que el grafo refleje siempre el estado real del repo.
- Solo recurrir a `grep`/`glob`/búsqueda directa de archivos para literales de texto, errores, configuraciones no-código o si el MCP no cubre un rango reportado.

## 2. Reglas de Git

- **Preguntar siempre** antes de ejecutar `git commit`, `git push`, `git merge`, `git rebase`, `git reset`, `git tag`, `git stash` o cualquier comando que altere el historial o el remoto.
- **No crear ramas** (`git branch`, `git checkout -b`, `git switch -c`) a menos que el usuario lo pida explícitamente. Trabajar sobre la rama actual (`main` por defecto).
- Se pueden ejecutar comandos de solo lectura (`git status`, `git diff`, `git log`) sin preguntar.

## 3. Stack Tecnológico

- **Desktop**: Tauri v2 (backend en **Rust**) con sidecar **Go** (`sidecar/`, whatsmeow, SQLite cifrado con Adiantum sin CGO, protocolo NDJSON v1) para la sesión de WhatsApp; la ventana no carga WhatsApp Web.
- **Frontend**: **Astro** + **Tailwind CSS** + **TypeScript/Svelte**.
- **Integración**: puente Rust↔sidecar por stdin/stdout (NDJSON v1) y eventos `wa://*`; clave de cifrado por tubería heredada (`--key-fd`), nunca en argumentos, entorno ni protocolo; descargas multimedia en caché privada.
- **Avisos en macOS**: `UNUserNotificationCenter` (`objc2-user-notifications`), solo dentro de un `.app`; en desarrollo lo monta `src-tauri/scripts/macos-dev-run.sh`. Linux usa D-Bus (`org.freedesktop.Notifications`, con `zbus`).
- **Notas de voz**: captura nativa CPAL y codificación Ogg/Opus en Rust; libopus se compila estáticamente con CMake y el sidecar Go permanece sin CGO.
- **Actualizador**: `tauri-plugin-updater` 2.14.1 con firma minisign (`requireSignedVersion: true`), permiso de GitHub de solo lectura **opcional** (solo si el repositorio es privado) en el llavero (`github-updater-token`), API de GitHub con `reqwest`/`rustls` (HTTPS y hosts de GitHub permitidos) y `scripts/release/latest-json.ts` (textos de licencias de terceros con `scripts/release/third-party-licenses.ts`); instaladores `.dmg` (macOS), `.deb`, `.rpm`, `.pkg.tar.zst` (Arch) y AppImage (Linux). En `.deb`, `.rpm` y Arch el botón **Actualizar** descarga el paquete firmado (`linux-x86_64-deb`, `linux-x86_64-rpm`, `linux-x86_64-pacman`) y lo instala con el ayudante fijo `/usr/lib/kiubapp/kiubapp-update-helper` mediante `pkexec` y el gestor del sistema (`apt`, `dnf`/`zypper`, `pacman`); la contraseña la pide polkit y la app no la ve. La instalación automática de fondo sigue solo en macOS y AppImage; si falla el paquete, GitHub queda como respaldo.
- **Package Manager / Runtime / Tests**: **Bun** (ya instalado en el entorno).
  - Usar `bun` en lugar de `npm`, `yarn` o `pnpm` (`bun install`, `bun run`, `bunx`).
  - Tests simples de frontend/TS: `bun test`.
  - Tests de backend Rust: `cargo test` dentro de `src-tauri`.

## 4. UI y Diseño (Skill Obligatoria)

- **Siempre usar la skill `ui-ux-pro-max`** (`~/.agents/skills/ui-ux-pro-max/SKILL.md`) al diseñar, crear, revisar o mejorar cualquier interfaz, componente, layout, paleta, tipografía, interacción o ajuste de accesibilidad.
- Priorizar accesibilidad (contraste, estados de foco, navegación por teclado) y atajos nativos por plataforma (`Cmd` en macOS, `Ctrl` en Linux).

## 5. Plataformas y Rendimiento (Linux + macOS)

- La aplicación **debe funcionar correctamente en Linux y macOS**.
- **Linux: siempre Wayland, nunca X11.** Decisión de Diego (2026-12-24): X11 es viejo y no se usa. No añadir, probar, medir ni arreglar nada para X11 o XWayland, ni forzar `GDK_BACKEND=x11`. La app exige una sesión Wayland real (socket de `WAYLAND_DISPLAY` o `WAYLAND_SOCKET` presente; `XDG_SESSION_TYPE=wayland` no basta) antes de iniciar GTK: sin ella muestra un aviso claro y sale con código 1. El AppImage ya no depende de X11 para arrancar: la app fija `GDK_BACKEND=wayland` antes de GTK.
- **Rendimiento prioritario en ambas plataformas**:
  - Minimizar JS en el cliente y evitar dependencias pesadas innecesarias (justificar cada crate o paquete nuevo antes de agregarlo).
  - Cuidar diferencias de renderizado y rendimiento entre **WebKitGTK (Linux)** y **WKWebView (macOS)**: limitar `backdrop-filter`, sombras pesadas y animaciones continuas.
  - Evitar polling innecesario; preferir eventos (`listen`/`emit`) de Tauri y limpiar listeners al desmontar.
  - Mantener los comandos IPC (`invoke`) livianos, tipados y asíncronos para no bloquear la UI ni el hilo principal de Rust.
  - Aislar cualquier lógica específica de SO con `#[cfg(target_os = "macos")]` y `#[cfg(target_os = "linux")]` en Rust.
  - Gestionar correctamente notificaciones nativas, bandeja del sistema (tray) y ciclo de vida (ocultar ventana sin perder la sesión activa, cierre ordenado).

## 6. Caché y Persistencia Local

- **Sesión local**: almacenar los datos persistentes de la WebView/sesión de WhatsApp Web en el directorio privado de la app (`app_data_dir()` de Tauri), nunca dentro del repo ni en rutas públicas.
- **Copia de chats**: la copia local vive en `wa/copia` y solo copia `chats.db` (nunca `session.db`); mientras exista `copia/restaurando.json` no se abre ni se crea ninguna base.
- **Caché para máxima velocidad**:
  - Mantener caché HTTP/recursos de WebView en `app_cache_dir()` para acelerar arranques y recargas.
  - Usar caché ligera en memoria en Rust (con límite de tamaño y TTL) para estado/preferencias/metadatos frecuentes y evitar lecturas repetidas a disco.
  - Precargar configuración crítica antes de mostrar la ventana principal (inicio rápido y sin parpadeos).
  - Exponer una acción explícita para **borrar la caché** sin borrar la sesión ni los chats, y otra separada para **cerrar sesión y borrar datos locales**. La caché multimedia (`wa-media`) tiene límite LRU de **10 GiB** (100 MiB por archivo, margen de 1 GiB libre y colchón de 200 MiB), se muestra su uso por tipo en Ajustes > Almacenamiento y se puede vaciar sin cerrar sesión.
  - El historial local (`chats.db`) se guarda sin tope de 2.000 mensajes por chat; el límite de 10 GiB es solo de la caché multimedia.
- **Una sola instancia**: usar instancia única (`tauri-plugin-single-instance`) para evitar que dos procesos escriban a la vez en el mismo perfil/sesión o caché.

## 7. Seguridad y Privacidad

- **Datos sensibles y secretos**:
  - Nunca loguear ni exponer cookies, tokens, contenido de mensajes ni rutas privadas en logs, errores o consola.
  - Si se almacenan secretos propios de la app (clave maestra de cifrado, PIN/bloqueo local, tokens de integraciones), usar el **llavero del SO** (macOS Keychain / Linux Secret Service `libsecret` vía `keyring`), nunca texto plano. La clave maestra vive en `com.whatsapp-app.desktop` / `data-key`, solo se entrega al sidecar por `--key-fd` y nunca va a logs; sin clave o llavero no se abre ni crea una base en claro (la persona ve Reintentar o Vincular de nuevo, que aparta sin borrar hasta cerrar sesión).
- **Seguridad al inicio y en runtime**:
  - Mantener `src-tauri/capabilities/` bajo el principio de mínimo privilegio (sin permisos wildcard innecesarios).
  - Configurar **CSP** estricta y evitar `eval` o scripts remotos no autorizados.
  - Restringir la navegación interna de la WebView de WhatsApp a los dominios oficiales necesarios (`web.whatsapp.com` y subdominios requeridos); abrir cualquier enlace externo en el navegador del sistema y bloquear popups no confiables.
  - Validar y sanear siempre cualquier entrada que cruce la frontera IPC (frontend -> Rust).
  - Usar permisos restrictivos de directorio en Unix (`0700`) para los datos de sesión local.
- **Actualizador**: solo HTTPS hacia los hosts permitidos de GitHub (`api.github.com`, `github.com`, `release-assets.githubusercontent.com`, `objects.githubusercontent.com`), redirecciones limitadas a 5 saltos sin reenviar `Authorization` a otro dominio, sin búsqueda ni instalación con la app bloqueada, segunda lectura del manifiesto validada (URL, versión y firma) antes de descargar y firma minisign verificada. El token de GitHub (`github-updater-token`) vive en el llavero, no se expone a la interfaz ni a logs, y solo se cachea en memoria si existe o no.

## 8. Contratos IPC y Manejo de Errores

- Todo comando `#[tauri::command]` nuevo debe tener:
  - Su wrapper tipado en `src/lib/tauri/`.
  - Sus tipos de entrada/salida compartidos en `src/types/`.
- En Rust:
  - Evitar `.unwrap()` / `.expect()` en código de producción; devolver errores tipados y serializables (`thiserror` + `serde`) desde `src-tauri/src/utils/error.rs`.
- En frontend/TS:
  - Tipado estricto y manejo explícito de errores provenientes de `invoke`.

## 9. Arquitectura de Carpetas y Modularidad Obligatoria

- **Seguir siempre esta arquitectura**: respetar la separación de responsabilidades en cada capa. No mezclar lógica de negocio en componentes de UI ni lógica específica de SO fuera de `src-tauri/src/platform/`.
- **Orden y componentización**:
  - Un componente o servicio principal por archivo, con una sola responsabilidad clara.
  - Extraer componentes/módulos cuando se reutilicen, tengan lógica/estado propio o empiecen a crecer; evitar sobre-fragmentar en micro-archivos sin motivo.
  - Mantener funciones concisas (objetivo: < 60–80 líneas) y legibles, con nombres descriptivos (`PascalCase.astro` para componentes, `kebab-case.ts` / `camelCase.ts` según utilidad, `snake_case.rs` en Rust).
- **Límite de tamaño de archivos**:
  - **Objetivo ideal**: **150–300 líneas** por archivo de código.
  - **Señal de refactor**: a partir de **~400 líneas**, evaluar cómo dividir en subcomponentes, helpers o servicios.
  - **Tope máximo**: **500 líneas** por archivo (salvo archivos generados, configs o lockfiles).

```text
whatsapp-app/
├── CLAUDE.md
├── AGENTS.md
├── README.md                   # Guía en lenguaje sencillo: instalar, actualizar, publicar
├── astro.config.mjs
├── package.json
├── tsconfig.json
├── docs/                       # Documentación técnica y decisiones
│   ├── ARCHITECTURE.md         # Capas, IPC, protocolo del sidecar, actualizador y release
│   ├── SECURITY_AND_CACHE.md   # Seguridad, llavero, firma, caché de 10 GB e historial
│   └── THEMES.md               # Temas, tokens, cristal, opacidad y tamaño del texto
├── .github/workflows/          # ci.yml (pruebas y paquetes Linux) y release.yml (borrador)
├── public/                     # Assets estáticos (iconos, favicons, theme-init.js)
├── packaging/arch/             # PKGBUILD que reempaqueta el .deb para Arch
├── scripts/                    # build-macos.sh, build-sidecar.sh, check-version.sh, icons.ts
│   ├── sounds/generate.ts      # Sintetiza los sonidos de aviso
│   ├── linux/kiubapp.sh       # Instalar/actualizar/desinstalar en Linux (smoke.sh: arranque; test-update-helper*.sh: ayudante)
│   ├── release/                # latest-json.ts y third-party-licenses.ts
│   └── perf/                   # Medición de velocidad: interfaz sin ventana (run.ts) y arranque del sidecar
├── src/                        # Frontend (Astro + Tailwind + TypeScript/Svelte)
│   ├── assets/                 # Imágenes/SVG procesados por Astro
│   ├── data/                   # app-icons.json (generado por scripts/icons.ts)
│   ├── components/
│   │   ├── ui/                 # Botones, modales, inputs, PinPad, Toggle…
│   │   └── whatsapp/           # Shell y secciones: chats, nuevo chat, canales, communities, calls,
│   │                           # conversation, info, gallery, starred, status, profile, settings,
│   │                           # command (paleta), export (PDF), presentation (modo presentación)
│   ├── layouts/                # Layouts base de Astro
│   ├── pages/                  # index.astro
│   ├── scripts/                # Lógica cliente TS/Svelte (stores, secciones, temas, updater…)
│   ├── lib/
│   │   ├── tauri/              # Wrappers tipados de invoke/listen (app, wa, voice, updater, chat-backup, failure-report, new-chat…)
│   │   ├── platform.ts         # Detección y ajustes para Linux / macOS
│   │   └── logger.ts           # Logging ligero sin datos sensibles
│   ├── styles/
│   │   ├── global.css          # Tailwind, tokens, cristal y reglas de diálogos
│   │   ├── glass-menu.css      # Fórmula de menús, diálogos y capas flotantes
│   │   ├── settings-controls.css # Controles compartidos de Ajustes
│   │   ├── desktop-glass.css   # Cristal de los temas de escritorio
│   │   ├── linux.css           # Fluidez y transparencia solo en Linux
│   │   ├── app-text-scale.css  # Escala de texto y altura de filas
│   │   ├── motion.css          # Animaciones del chat
│   │   └── themes/             # 7 temas (light, dark, macos, oled…) y _template.css
│   └── types/                  # Tipos TypeScript compartidos (wa, app, updater, voice, chat-backup, failure-report, new-chat…)
├── tests/                      # Tests con `bun test`
│   ├── unit/
│   ├── integration/
│   └── fixtures/           # Datos sintéticos compartidos por las pruebas
├── sidecar/                    # Sidecar Go (whatsmeow + protocolo NDJSON v1)
│   ├── main.go
│   └── internal/
│       ├── protocol/           # Validación/parseo de órdenes y respuestas
│       ├── waclient/           # Cliente WhatsApp: historial, medios, grupos, voz, nuevo chat, copia…
│       ├── store/              # SQLite privada: chats, mensajes, historial, búsquedas
│       ├── sync/               # Sincronización de historial, comunidades y progreso
│       ├── securedb/           # SQLite cifrado (Adiantum), claves y migración recuperable
│       ├── backup/             # Copia y restauración de chats: Ensure, Restore, estado y limpieza
│       ├── linkpreview/        # Vista previa de enlaces: red segura, extracción y caché
│       ├── vcard/              # Tarjetas de contacto: construcción escapada y lectura acotada
│       └── media/              # Caché LRU de 10 GiB, miniaturas, stickers y foto de estado
└── src-tauri/                  # Backend Tauri v2 (Rust)
    ├── Cargo.toml
    ├── tauri.conf.json         # Ventana, CSP, assets, bundle y plugins.updater
    ├── capabilities/           # Permisos Tauri v2 (mínimo privilegio)
    ├── icons/                  # source/ (SVG), builtin/ y los generados por scripts/icons.ts
    ├── resources/              # Sonidos, archivos de escritorio y ayudante/diagnóstico de Linux
    └── src/
        ├── main.rs
        ├── lib.rs              # Builder, plugins, setup, UpdaterService y handlers
        ├── commands/           # #[tauri::command]: app, storage, wa*, voice, lock,
        │                       # notifications, shell, updater, chat_backup, failure_report…
        ├── services/           # cache, wa_bridge*, notifications*, lock/, updater/,
        │                       # voice/, session, tray, navigation, window, chat_backup, failure_report…
        ├── platform/           # Código por SO (macos.rs, linux.rs, voice_permission.rs)
        └── utils/              # Utilidades y errores tipados (error.rs)
```

## 10. Documentación Siempre Actualizada (Obligatorio)

- **Documentar siempre**: cada módulo, servicio, comando IPC (`#[tauri::command]`), tipo compartido, decisión arquitectónica o flujo importante debe quedar documentado de forma clara y concisa.
- **Mantenerla sincronizada con el código**: al añadir, cambiar o eliminar funcionalidad, actualizar en el mismo cambio:
  - `README.md` (estado, instalación, comandos y arquitectura visible).
  - `docs/ARCHITECTURE.md` (capas, módulos, contratos IPC y flujo de arranque) y `docs/SECURITY_AND_CACHE.md` (seguridad, privacidad, caché y persistencia); añadir nuevas guías en `docs/` cuando corresponda.
  - Comentarios doc estándar en código público (`///` en Rust, JSDoc en TypeScript cuando aporte contexto no obvio).
  - `CLAUDE.md` y `AGENTS.md` si cambian reglas, stack o estructura de carpetas.
- La documentación nunca debe incluir secretos, tokens, cookies ni rutas privadas del usuario.

## 11. Convenciones de Desarrollo y Checklist de Verificación

- Respetar lo indicado en `AGENTS.md` (espejo de este archivo).
- Cuando se necesite levantar el dev server de Astro, usar modo background:
  ```bash
  astro dev --background
  ```
  Gestionarlo con `astro dev stop`, `astro dev status` y `astro dev logs`.
- Consultar la documentación oficial de Astro (`https://docs.astro.build`) antes de tocar routing, componentes, integraciones de framework, content collections, estilos/Tailwind o i18n.
- Formato y linting recomendados: `biome` (o `eslint`/`prettier`) para TS/Astro, y `cargo fmt` + `cargo clippy` para Rust.
- Preferir cambios pequeños, verificables y con tipos estrictos tanto en TypeScript como en Rust.
- **Checklist antes de dar por terminada una tarea** (según los archivos que existan en ese momento):
  1. `bun run build`
  2. `bun test`
  3. `cargo check` / `cargo fmt --check` / `cargo clippy` / `cargo test` (dentro de `src-tauri`)
  4. Actualizar la documentación afectada (`README.md`, `docs/`, doc comments).
  5. Actualizar el índice de `codebase-memory-mcp` (`index_repository` o verificar con `detect_changes`).
