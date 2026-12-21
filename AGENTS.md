# AGENTS.md

Espejo de `CLAUDE.md`. Reglas, stack y arquitectura del proyecto `whatsapp-app`.

> Mantener este archivo y `CLAUDE.md` sincronizados ante cualquier cambio de reglas o arquitectura.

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

- **Desktop**: Tauri v2 (backend en **Rust**).
- **Frontend**: **Astro** + **Tailwind CSS** + **TypeScript**.
- **Integración**: **WhatsApp Web** (gestionado/integrado mediante Tauri v2 y Rust).
- **Notas de voz**: captura nativa CPAL y codificación Ogg/Opus en Rust; libopus se compila estáticamente con CMake y el sidecar Go permanece sin CGO.
- **Package Manager / Runtime / Tests**: **Bun** (ya instalado en el entorno).
  - Usar `bun` en lugar de `npm`, `yarn` o `pnpm` (`bun install`, `bun run`, `bunx`).
  - Tests simples de frontend/TS: `bun test`.
  - Tests de backend Rust: `cargo test` dentro de `src-tauri`.

## 4. UI y Diseño (Skill Obligatoria)

- **Siempre usar la skill `ui-ux-pro-max`** (`/Users/diego/.agents/skills/ui-ux-pro-max/SKILL.md`) al diseñar, crear, revisar o mejorar cualquier interfaz, componente, layout, paleta, tipografía, interacción o ajuste de accesibilidad.
- Priorizar accesibilidad (contraste, estados de foco, navegación por teclado) y atajos nativos por plataforma (`Cmd` en macOS, `Ctrl` en Linux).

## 5. Plataformas y Rendimiento (Linux + macOS)

- La aplicación **debe funcionar correctamente en Linux y macOS**.
- **Rendimiento prioritario en ambas plataformas**:
  - Minimizar JS en el cliente y evitar dependencias pesadas innecesarias (justificar cada crate o paquete nuevo antes de agregarlo).
  - Cuidar diferencias de renderizado y rendimiento entre **WebKitGTK (Linux)** y **WKWebView (macOS)**: limitar `backdrop-filter`, sombras pesadas y animaciones continuas.
  - Evitar polling innecesario; preferir eventos (`listen`/`emit`) de Tauri y limpiar listeners al desmontar.
  - Mantener los comandos IPC (`invoke`) livianos, tipados y asíncronos para no bloquear la UI ni el hilo principal de Rust.
  - Aislar cualquier lógica específica de SO con `#[cfg(target_os = "macos")]` y `#[cfg(target_os = "linux")]` en Rust.
  - Gestionar correctamente notificaciones nativas, bandeja del sistema (tray) y ciclo de vida (ocultar ventana sin perder la sesión activa, cierre ordenado).

## 6. Caché y Persistencia Local

- **Sesión local**: almacenar los datos persistentes de la WebView/sesión de WhatsApp Web en el directorio privado de la app (`app_data_dir()` de Tauri), nunca dentro del repo ni en rutas públicas.
- **Caché para máxima velocidad**:
  - Mantener caché HTTP/recursos de WebView en `app_cache_dir()` para acelerar arranques y recargas.
  - Usar caché ligera en memoria en Rust (con límite de tamaño y TTL) para estado/preferencias/metadatos frecuentes y evitar lecturas repetidas a disco.
  - Precargar configuración crítica antes de mostrar la ventana principal (inicio rápido y sin parpadeos).
  - Exponer una acción explícita para **limpiar caché** sin borrar la sesión, y otra separada para **cerrar sesión y borrar datos locales**.
- **Una sola instancia**: usar instancia única (`tauri-plugin-single-instance`) para evitar que dos procesos escriban a la vez en el mismo perfil/sesión o caché.

## 7. Seguridad y Privacidad

- **Datos sensibles y secretos**:
  - Nunca loguear ni exponer cookies, tokens, contenido de mensajes ni rutas privadas en logs, errores o consola.
  - Si se almacenan secretos propios de la app (PIN/bloqueo local, tokens de integraciones), usar el **llavero del SO** (macOS Keychain / Linux Secret Service `libsecret` vía `keyring`), nunca texto plano.
- **Seguridad al inicio y en runtime**:
  - Mantener `src-tauri/capabilities/` bajo el principio de mínimo privilegio (sin permisos wildcard innecesarios).
  - Configurar **CSP** estricta y evitar `eval` o scripts remotos no autorizados.
  - Restringir la navegación interna de la WebView de WhatsApp a los dominios oficiales necesarios (`web.whatsapp.com` y subdominios requeridos); abrir cualquier enlace externo en el navegador del sistema y bloquear popups no confiables.
  - Validar y sanear siempre cualquier entrada que cruce la frontera IPC (frontend -> Rust).
  - Usar permisos restrictivos de directorio en Unix (`0700`) para los datos de sesión local.
- **Opcional recomendado**: bloqueo local de la app al inicio/inactividad (PIN o biometría del SO) y actualización segura firmada cuando se distribuya la app.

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
├── astro.config.mjs
├── package.json
├── tsconfig.json
├── docs/                       # Documentación técnica y decisiones
│   ├── ARCHITECTURE.md         # Capas, módulos, contratos IPC y flujo de arranque
│   └── SECURITY_AND_CACHE.md   # Seguridad, privacidad, caché y persistencia
├── public/                     # Assets estáticos (iconos, favicons)
├── src/                        # Frontend (Astro + Tailwind + TypeScript)
│   ├── assets/                 # Imágenes/SVG procesados por Astro
│   ├── components/             # Componentes reutilizables
│   │   ├── ui/                 # Botones, modales, inputs, etc.
│   │   └── whatsapp/           # Componentes específicos de WhatsApp Web / shell
│   ├── layouts/                # Layouts base de Astro
│   ├── pages/                  # Rutas de Astro (index, settings, etc.)
│   ├── scripts/                # Lógica cliente TS ligera (eventos, shortcuts)
│   ├── lib/
│   │   ├── tauri/              # Wrappers tipados sobre `invoke` y `listen`
│   │   ├── platform.ts         # Detección y ajustes para Linux / macOS
│   │   └── logger.ts           # Logging ligero en frontend (sin datos sensibles)
│   ├── styles/
│   │   ├── global.css          # Entrada de Tailwind, tokens y cristal
│   │   └── themes/             # Temas por archivo (light.css, dark.css, _template.css)
│   └── types/                  # Tipos TypeScript compartidos
├── tests/                      # Tests simples con `bun test`
│   ├── unit/
│   └── integration/
└── src-tauri/                  # Backend Tauri v2 (Rust)
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/           # Permisos Tauri v2 (mínimo privilegio)
    ├── icons/                  # Iconos para macOS (.icns) y Linux (.png)
    └── src/
        ├── main.rs             # Entrypoint binario
        ├── lib.rs              # Builder de Tauri, plugins, setup y handlers
        ├── commands/           # Comandos expuestos con #[tauri::command]
        │   ├── mod.rs
        │   ├── app.rs          # Info de app, ventana, preferencias, caché
        │   ├── whatsapp.rs     # Acciones y puente con WhatsApp Web
        │   └── wa_voice.rs     # IPC autorizado para notas de voz
        ├── services/           # Lógica de negocio / estado / notificaciones / caché
        │   ├── mod.rs
        │   ├── cache.rs        # Caché en memoria y limpieza de caché en disco
        │   ├── notifications.rs
        │   └── voice/          # Captura, estados, codificación y temporales privados
        ├── platform/           # Código específico por SO
        │   ├── mod.rs
        │   ├── voice_permission.rs # Permiso nativo de micrófono
        │   ├── macos.rs        # Ajustes WKWebView, menús, dock, keychain
        │   └── linux.rs        # Ajustes WebKitGTK, env vars, tray, secret service
        └── utils/              # Utilidades y manejo de errores
            ├── mod.rs
            └── error.rs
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

- Respetar lo indicado en `CLAUDE.md` (espejo de este archivo).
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
