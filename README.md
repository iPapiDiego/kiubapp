<div align="center">

# 💬 WhatsApp

**Cliente de escritorio ligero, rápido y seguro para WhatsApp Web en Linux y macOS.**

Construido con **Tauri v2**, **Rust**, **Astro**, **Tailwind CSS**, **TypeScript** y **Bun**.

![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Backend-000000?style=flat-square&logo=rust&logoColor=white)
![Astro](https://img.shields.io/badge/Astro-Frontend-FF5D01?style=flat-square&logo=astro&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-UI-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Bun](https://img.shields.io/badge/Bun-Runtime_%26_Tests-FBF0DF?style=flat-square&logo=bun&logoColor=black)
![Platforms](https://img.shields.io/badge/OS-macOS_%7C_Linux-4A5568?style=flat-square)

</div>

---

> [!NOTE]
> El esqueleto base ya está configurado: **Bun**, **Astro + Tailwind CSS v4**, **Tauri v2** con permisos mínimos, estructura de carpetas, tests y documentación en [`docs/`](./docs). Las reglas de desarrollo, seguridad, caché y rendimiento están en [`CLAUDE.md`](./CLAUDE.md) y [`AGENTS.md`](./AGENTS.md).

## 🗺️ Estado del proyecto

- ✅ **Configuración base lista**: Bun + lockfile, Tailwind CSS v4, Tauri v2 (`src-tauri/`), capabilities mínimas, iconos macOS/Linux/Windows, tests base y documentación técnica.
- ✅ **Backend inicial**: instancia única, caché en memoria con TTL y límite, limpieza de caché en disco, validación de URLs oficiales de WhatsApp Web y comandos IPC tipados.
- ✅ **WhatsApp Web**: ventana nativa con sesión persistente, navegación restringida y enlaces externos en el navegador del sistema.
- ✅ **Ciclo de vida y bandeja**: cerrar la ventana la oculta sin perder la sesión, bandeja con Mostrar/Recargar/Limpiar caché/Cerrar sesión/Salir, atajos Cmd/Ctrl+R/W/Q y reapertura desde el Dock en macOS.
- 🚧 **Próximos pasos**: llavero del SO y actualización firmada.

## ✨ Objetivos y Características

- ⚡ **Alto rendimiento en Linux y macOS**: mínimo JavaScript en el cliente, comandos IPC asíncronos y optimizaciones específicas para **WebKitGTK** (Linux) y **WKWebView** (macOS).
- 🚀 **Caché inteligente y arranque rápido**: caché de recursos gestionada por la WebView, caché ligera en memoria en Rust (con límite y TTL) y precarga de configuración antes de mostrar la ventana.
- 🔒 **Privacidad y seguridad local**: sesión persistente en el perfil privado de Linux o el almacén predeterminado de WKWebView en macOS, CSP estricta, permisos mínimos en Tauri v2 (`capabilities/`), navegación restringida a dominios oficiales y sin logs de datos sensibles.
- 🧱 **Instancia única y ciclo de vida nativo**: `tauri-plugin-single-instance`, bandeja del sistema con menú, ocultación de ventana al cerrar sin perder la sesión y salida real solo desde «Salir»/`Cmd/Ctrl+Q`.
- 🧹 **Control de datos**: la bandeja permite limpiar la caché sin cerrar sesión o borrar todos los datos de navegación tras confirmación nativa. La implementación de Linux no se ha compilado en Linux.
- 🧩 **Arquitectura modular**: separación estricta por capas y archivos mantenibles (objetivo 150–300 líneas, tope máximo 500 líneas).

## 🛠️ Stack Tecnológico

| Capa | Tecnología |
| :--- | :--- |
| **Desktop / Core** | [Tauri v2](https://v2.tauri.app/) + **Rust** |
| **Frontend** | [Astro](https://astro.build/) + [Tailwind CSS](https://tailwindcss.com/) + **TypeScript** |
| **Integración** | **WhatsApp Web** (gestionado desde Tauri v2) |
| **Runtime / Gestor / Tests** | [Bun](https://bun.sh/) (`bun test`) + `cargo test` |
| **Plataformas objetivo** | **macOS** (WKWebView) y **Linux** (WebKitGTK) |

## 📁 Arquitectura del Proyecto

```text
whatsapp-app/
├── CLAUDE.md                   # Reglas y arquitectura del proyecto
├── AGENTS.md                   # Espejo de CLAUDE.md
├── README.md                   # Este documento
├── astro.config.mjs
├── package.json
├── tsconfig.json
├── docs/                       # Documentación técnica
│   ├── ARCHITECTURE.md         # Capas, módulos, IPC y flujo de arranque
│   └── SECURITY_AND_CACHE.md   # Seguridad, privacidad y caché
├── public/                     # Assets estáticos (iconos, favicons)
├── src/                        # Frontend (Astro + Tailwind + TypeScript)
│   ├── assets/                 # Imágenes/SVG procesados por Astro
│   ├── components/
│   │   ├── ui/                 # Botones, modales, inputs reutilizables
│   │   └── whatsapp/           # Componentes del shell / WhatsApp Web
│   ├── layouts/                # Layouts base de Astro
│   ├── pages/                  # Rutas de Astro (index, settings, etc.)
│   ├── scripts/                # Lógica cliente TS ligera (eventos, shortcuts)
│   ├── lib/
│   │   ├── tauri/              # Wrappers tipados sobre `invoke` y `listen`
│   │   ├── platform.ts         # Detección y ajustes Linux / macOS
│   │   └── logger.ts           # Logging ligero sin datos sensibles
│   ├── styles/
│   │   └── global.css          # Entrada de Tailwind y variables de tema
│   └── types/                  # Tipos TypeScript compartidos
├── tests/                      # Tests con `bun test`
│   ├── unit/
│   └── integration/
└── src-tauri/                  # Backend Tauri v2 (Rust)
    ├── Cargo.toml
    ├── tauri.conf.json
    ├── capabilities/           # Permisos Tauri v2 (mínimo privilegio)
    ├── icons/                  # Iconos macOS (.icns), Windows (.ico) y PNG
    └── src/
        ├── main.rs             # Entrypoint binario
        ├── lib.rs              # Builder de Tauri, plugins, setup y handlers
        ├── commands/           # Comandos #[tauri::command] (app, whatsapp)
        ├── services/           # Ventana, bandeja, navegación, caché y estado
        ├── platform/           # Código específico por SO (Reopen en macOS, linux.rs)
        └── utils/              # Utilidades y errores tipados (error.rs)
```

## 📚 Documentación

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — capas, módulos Rust/frontend, contratos IPC, flujo de arranque y pruebas.
- [`docs/SECURITY_AND_CACHE.md`](./docs/SECURITY_AND_CACHE.md) — persistencia local, caché en memoria/disco, CSP, capabilities y navegación permitida.
- [`CLAUDE.md`](./CLAUDE.md) y [`AGENTS.md`](./AGENTS.md) — reglas obligatorias de desarrollo, Git, UI (`ui-ux-pro-max`), modularidad y checklist de verificación.

## 🚀 Primeros Pasos

### Prerrequisitos

- [Bun](https://bun.sh/) (`>= 1.5`)
- [Rust & Cargo](https://www.rust-lang.org/) *(para `src-tauri/`)*; la CLI de Tauri v2 (`@tauri-apps/cli`) se instala con `bun install`
- Dependencias del sistema para **Tauri v2** según tu SO ([guía oficial](https://v2.tauri.app/start/prerequisites/)).

### Instalación y desarrollo

```bash
# Instalar dependencias
bun install

# Levantar servidor de desarrollo de Astro
bun run dev

# Ejecutar la app de escritorio (Tauri v2 + frontend)
bun run tauri dev

# Compilar frontend para producción
bun run build
```

> Los scripts de Astro usan el runtime de Bun (`bunx --bun astro ...`), por lo que no dependen de la versión de Node del sistema.

### Firma local en macOS

En macOS, WKWebView guarda `com.apple.WebKit.WebCrypto.master+whatsapp-app` en el llavero atado a la firma del binario; si la firma cambia en cada compilación, el llavero vuelve a pedir permiso. Para evitarlo, `src-tauri/.cargo/config.toml` configura `scripts/macos-dev-run.sh` como runner de Cargo para `aarch64-apple-darwin` y `x86_64-apple-darwin` (la ruta es relativa a `src-tauri/`, el directorio de trabajo con el que Cargo ejecuta el runner). El script firma el binario con el certificado local **WhatsApp Dev** antes de ejecutarlo (`cargo run`, `cargo test`); si la identidad no existe, avisa por stderr y lo ejecuta sin firmar, por lo que en CI no falla. `bundle.macOS.signingIdentity` también usa `WhatsApp Dev`; el CI solo empaqueta en Linux, así que no se ve afectado.

Crear el certificado una sola vez:

1. Abre **Acceso a Llaveros** → **Asistente para certificados** → **Crear un certificado…**.
2. Nombre: `WhatsApp Dev`; Identidad: **Raíz autofirmada**; Tipo de certificado: **Firma de código**.
3. Si es necesario, abre el certificado en Acceso a Llaveros y en **Confianza** marca **Firma de código** como **Confiar siempre**.
4. Comprueba que aparece en `security find-identity -p codesigning` (sin `-v`: un certificado autofirmado recién creado puede no salir como identidad de confianza aunque `codesign` sí lo use).

## 🧪 Comandos Útiles

| Comando | Descripción |
| :--- | :--- |
| `bun install` | Instala las dependencias del proyecto |
| `bun run dev` | Inicia el servidor de desarrollo de Astro |
| `bun run build` | Compila el frontend a `./dist/` |
| `bun run preview` | Previsualiza el build de producción |
| `bun run tauri dev` | Ejecuta la app de escritorio en modo desarrollo |
| `bun run tauri build` | Compila la app de escritorio para distribución |
| `bun test` | Ejecuta los tests de TypeScript/frontend |
| `cargo check` | Verifica compilación de Rust *(en `src-tauri/`)* |
| `cargo test` | Ejecuta los tests del backend Rust *(en `src-tauri/`)* |
| `cargo fmt --check` | Comprueba formato de Rust *(en `src-tauri/`)* |
| `cargo clippy -- -D warnings` | Lint estricto de Rust *(en `src-tauri/`)* |

## ⚙️ Integración Continua (CI)

El workflow [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) se ejecuta en `push` a `main`, en cada `pull_request` y de forma manual (`workflow_dispatch`); `concurrency` cancela las corridas anteriores del mismo ref. Usa versiones mayores fijas de las actions y no necesita secretos ni firma.

- **`checks`** (matriz `ubuntu-22.04` y `macos-latest`): en Ubuntu instala las dependencias de Tauri v2 (`libwebkit2gtk-4.1-dev` con `webkit2gtk-4.1 >= 2.38` por la feature `v2_38`, `libayatana-appindicator3-dev`, `librsvg2-dev`, `libxdo-dev`, `libssl-dev`, `libdbus-1-dev`, `patchelf`, `build-essential`, `curl`, `wget`, `file`, `pkg-config`) y luego ejecuta `bun install --frozen-lockfile`, `bun run build`, `bun test` y, dentro de `src-tauri/`, `cargo fmt --check`, `cargo clippy --all-targets -- -D warnings` y `cargo test`.
- **`linux-bundle`** (Ubuntu 22.04, tras `checks`): compila los paquetes **sin firmar** `.deb` y `.AppImage` con `bun run tauri build --bundles deb,appimage` y los sube al artefacto **`linux-bundles`** (retención de 14 días).

**Descargar los paquetes de Linux**: en GitHub, abre **Actions** → selecciona la corrida → sección **Artifacts** → descarga **`linux-bundles`** (contiene `deb/*.deb` y `appimage/*.AppImage`). También puedes usar `gh run download -n linux-bundles`.

## 🔐 Seguridad y Privacidad

- La sesión persiste en el perfil privado de `app_data_dir()` en Linux (`0700`) y en el almacén predeterminado de WKWebView en macOS.
- Los secretos propios de la app (si se añaden, como PIN o tokens) se guardan en el **llavero del sistema** (macOS Keychain / Linux Secret Service vía `keyring`).
- No se registran cookies, tokens, contenido de mensajes ni rutas privadas en logs.
- La navegación interna se restringe a el host HTTPS exacto `web.whatsapp.com`; los enlaces externos se abren en el navegador del sistema y los popups no confiables se bloquean.
- CSP estricta y capabilities de mínimo privilegio en Tauri v2 (`src-tauri/capabilities/default.json`).

## 📐 Convenciones

Las reglas completas de desarrollo, Git, modularidad, diseño UI (`ui-ux-pro-max`) y verificación están documentadas en [`CLAUDE.md`](./CLAUDE.md) y [`AGENTS.md`](./AGENTS.md).

---

<div align="center">
  <sub>Hecho con cuidado para macOS y Linux • Rendimiento y privacidad primero</sub>
</div>

El shell incluye navegación lateral (Chats, Llamadas, Estados, Canales, Comunidades, Multimedia, Archivados y Destacados con Cmd/Ctrl+1–8), ajustes locales y bloqueo opcional por PIN (desactivado por defecto). En Ajustes se puede activar o cambiar el PIN, configurar el tiempo de inactividad, limpiar la caché y cerrar sesión; la pantalla de bloqueo admite teclado físico y numérico en pantalla.

En macOS el shell utiliza transparencia y material nativo mediante la API privada de Tauri, autorizada para uso personal; en Linux emplea superficies sólidas.

### Sidecar de vinculación

El sidecar de WhatsApp requiere la versión de Go indicada en `sidecar/go.mod`. Ejecuta `scripts/build-sidecar.sh` para generar el binario local que necesita Tauri; su protocolo y la protección de la sesión se describen en `docs/ARCHITECTURE.md` y `docs/SECURITY_AND_CACHE.md`. Las comprobaciones independientes se ejecutan en `sidecar/` con `go vet ./...` y `go test ./...`.

### Sidecar de vinculación

Ejecuta `scripts/build-sidecar.sh` antes de iniciar o empaquetar la aplicación para generar el binario del triple Rust anfitrión. Sin él las pruebas Rust de desarrollo pueden compilar, pero la conexión permanece indisponible hasta generar el ejecutable. La sesión se guarda en el directorio privado de datos de la aplicación, separada de la caché.
