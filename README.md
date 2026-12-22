<div align="center">

# 💬 WhatsApp

**Cliente de escritorio para WhatsApp en macOS y Linux.**

Construido con **Tauri v2**, **Rust**, **Go**, **Astro**, **Tailwind CSS**, **TypeScript** y **Bun**.

![Tauri v2](https://img.shields.io/badge/Tauri-v2-24C8DB?style=flat-square&logo=tauri&logoColor=white)
![Rust](https://img.shields.io/badge/Rust-Backend-000000?style=flat-square&logo=rust&logoColor=white)
![Go](https://img.shields.io/badge/Go-Sidecar-00ADD8?style=flat-square&logo=go&logoColor=white)
![Astro](https://img.shields.io/badge/Astro-Frontend-FF5D01?style=flat-square&logo=astro&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Bun](https://img.shields.io/badge/Bun-Runtime_%26_Tests-FBF0DF?style=flat-square&logo=bun&logoColor=black)
![Platforms](https://img.shields.io/badge/OS-macOS_%7C_Linux-4A5568?style=flat-square)

</div>

---

## Qué hace

La app vincula tu cuenta de WhatsApp en este equipo y guarda los datos en tu ordenador. No usa la página web de WhatsApp: usa un motor propio en Go (`sidecar/`, con la librería no oficial whatsmeow) y una interfaz local en Rust y Astro.

- **Chats, Canales y Comunidades aparte.** Chats muestra personas, grupos normales y difusiones. Los canales y las comunidades tienen su propia sección en la barra lateral, con contador de no leídos. Los canales son de solo lectura.
- **Conversación completa.** Texto, fotos, vídeos, documentos, notas de voz, stickers, audios, encuestas, ubicaciones y contactos; citas, reacciones, mensajes fijados, búsqueda local en el historial y reintento de envíos fallidos.
- **Adjuntos con vista previa.** Arrastrar archivos, el botón «+» y el de foto abren la misma bandeja (hasta 20 archivos): se ven las fotos y vídeos, se pueden quitar o añadir más, y nada se envía hasta pulsar enviar o Intro. El texto escrito va como pie del primer archivo que lo admite (con solo audios sale como mensaje aparte). Si un archivo falla, su burbuja ofrece reintentar o descartar. Los fallidos se pierden al bloquear o cerrar la app.
- **Clic derecho y acciones de chat.** Sobre un chat (o con Shift+F10): abrir, marcar como leído o no leído, fijar, silenciar (8 horas, 1 semana o siempre), archivar y ver información; si se hace sobre la foto de perfil, además «Ver foto». En las fotos y vídeos de una conversación, el menú empieza por «Ver» y abre el visor con anterior y siguiente. Los silencios con plazo terminan solos. En canales y difusiones solo se ofrece abrir y ver información. Sin conexión, las acciones quedan desactivadas.
- **Panel de información.** Al pulsar el nombre o la foto de la cabecera se abre a la derecha (en ventanas estrechas, encima del chat): foto grande, teléfono o miembros, llamada, silencio, fotos y vídeos, y mensajes destacados. Las fotos abiertas desde el panel permiten pasar a la anterior o siguiente y «Guardar como».
- **Animaciones suaves** en mensajes nuevos, «escribiendo…», reacciones y menús. Se apagan si el sistema tiene activado «reducir movimiento».
- **Fotos, galería y destacados.** Galería y Destacados cargan de 100 en 100 sin tope fijo. Las fotos visibles de hasta 5 MiB se descargan solas (tres a la vez) y se reintentan hasta tres veces. Si un archivo caducó, la app se lo pide al teléfono; si ya no existe, lo dice.
- **Chats anteriores.** Al vincular se pide el historial completo y se muestra el avance. Al llegar arriba en un chat se piden mensajes anteriores al teléfono. El historial se guarda en el equipo sin el antiguo tope de 2.000 mensajes por chat.
- **Llamadas, Estados, Perfil, Comunidades y Ajustes.** Las llamadas se abren en la app oficial de WhatsApp. Estados, perfil y comunidades se ven dentro de la app; algunas acciones que WhatsApp no permite desde un cliente externo siguen marcadas como «Próximamente».
- **Notas de voz.** Grabación nativa con pausa, cancelación, límite de 15 minutos y envío Ogg/Opus como nota de voz.
- **Notificaciones, bloqueo y bandeja.** Notificaciones nativas (genéricas por defecto; en macOS, al pulsarlas se abre el chat), bloqueo opcional por PIN con el llavero del sistema, cierre de ventana que oculta sin cerrar sesión y bandeja del sistema.
- **Apariencia.** Siete temas (Claro, Oscuro y cinco de escritorio con cristal), tamaño de texto ajustable y ajustes de transparencia y material en macOS.
- **Caché de 10 GB.** Se ve cuánto ocupa y de qué tipo en Ajustes > Almacenamiento, y se puede borrar sin perder chats ni cerrar sesión.
- **Actualizador dentro de la app.** Busca versiones firmadas en GitHub, descarga, verifica la firma e instala, con reinicio ordenado. En Linux AppImage y macOS; en `.deb` solo avisa y muestra el comando oficial.

## Instalar en Mac

Requisitos: Mac con Apple Silicon (arm64) y macOS 13 o posterior.

1. Abre el archivo `.dmg` y arrastra **WhatsApp** a la carpeta **Aplicaciones**.
2. La app no está notarizada con una cuenta de pago de Apple. La primera vez macOS la bloqueará: abre **Ajustes del Sistema > Privacidad y seguridad**, busca el aviso de WhatsApp y pulsa **Abrir igualmente** (también suele funcionar hacer clic derecho en la app > **Abrir**).
3. Ábrela y vincula tu cuenta escaneando el QR o con el código por número de teléfono.

Si la app está firmada con el certificado local **WhatsApp Dev**, el llavero y el micrófono recordarán el permiso entre versiones. Si se firma de forma ad hoc, macOS puede volver a pedir esos permisos en cada versión. Para generar un `.dmg` en tu Mac, consulta [Publicar una versión](#publicar-una-versión-paso-a-paso).

## Instalar, actualizar y desinstalar en Linux

Requisitos: Linux x86_64 con **GitHub CLI** (`gh`) y sesión iniciada (`gh auth login`), porque el repositorio es privado. No hace falta clonar el repositorio. Cada comando descarga el script `whatsapp.sh` de la última versión publicada, lo muestra para que lo leas (sales con `q`) y lo ejecuta; el script explica qué va a hacer y pide confirmación antes de tocar nada.

**Instalar** (si hay `apt`, instala el `.deb` y sus dependencias; si no, guarda el AppImage en `~/.local/bin` y crea el acceso en el menú):

```bash
gh release download -R iPapiDiego/whatsapp-app -p whatsapp.sh --clobber && less whatsapp.sh && bash whatsapp.sh install
```

**Actualizar** (añade `--forzar` para reinstalar la misma versión):

```bash
gh release download -R iPapiDiego/whatsapp-app -p whatsapp.sh --clobber && less whatsapp.sh && bash whatsapp.sh update
```

**Desinstalar** (conserva tus datos; añade `--borrar-datos` si también quieres borrar sesión, mensajes y caché, pide escribir `BORRAR`):

```bash
gh release download -R iPapiDiego/whatsapp-app -p whatsapp.sh --clobber && less whatsapp.sh && bash whatsapp.sh uninstall
```

Las descargas se comprueban con `SHA256SUMS`: sirve para detectar archivos dañados o cambiados por el camino, pero no es una firma criptográfica. El AppImage está configurado para incluir los complementos multimedia necesarios para audio y vídeo.

## Actualizar desde la app

La actualización integrada funciona en macOS (`.app`) y en Linux cuando la app se abrió desde el AppImage. En la instalación `.deb` no puede instalarse sola: muestra el comando de `whatsapp.sh update` para copiarlo y ejecutarlo en una terminal. En modo de desarrollo se puede buscar, pero no instalar.

1. En GitHub crea un **permiso de GitHub** de solo lectura: **Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token**. Elige como propietario `iPapiDiego`, acceso **Only select repositories > `iPapiDiego/whatsapp-app`** y permiso **Contents: Read-only** (el permiso de metadatos se añade solo). Cópialo.
2. En la app abre **Ajustes > Acerca de > Actualizaciones > Permiso de GitHub**, pega el permiso y pulsa **Guardar**. La app lo comprueba contra GitHub y lo guarda en el llavero del sistema; el botón **Quitar** lo borra. La interfaz solo sabe si hay permiso o no, nunca lo muestra de vuelta.
3. Pulsa **Buscar actualizaciones**. Si hay una versión más nueva y firmada, aparece **Descargar e instalar**; al terminar, **Reiniciar para actualizar**. La app espera a que terminen los envíos pendientes, cierra el motor ordenadamente sin cerrar sesión y se reinicia.
4. El interruptor **Buscar al iniciar** (activado por defecto) hace una sola búsqueda diaria, 30 segundos después de abrir la app. No consulta periódicamente. Con la app bloqueada no se busca ni se instala. Si hay versión nueva, aparece un punto en Ajustes y en «Acerca de».

La app solo acepta versiones firmadas con la clave pública configurada en `plugins.updater.pubkey` y solo descarga desde HTTPS de la API y los servidores de descargas de GitHub. Mientras nadie haya configurado esa clave, la app arranca igual y muestra «Aún no configurada».

## Chats anteriores y volver a vincular

Al vincular un dispositivo nuevo, la app pide a WhatsApp el historial completo (hasta 3.650 días y 10 GB como petición; WhatsApp decide qué envía). Mientras llegan los bloques se muestra el avance («Trayendo tus chats anteriores…») y, si el teléfono deja de enviar, un aviso con **Seguir**.

Al abrir un chat y subir hasta el principio, la app pide al teléfono los 50 mensajes anteriores al más antiguo guardado. Si no hay mensaje guardado del que tirar (chat sin historial previo), indica que hay que volver a vincular para traer sus mensajes. Además, sin volver a vincular, la app recupera chats con historial de forma automática: empieza 60 segundos después de conectar, pide un chat cada 10 segundos, hace como máximo 40 peticiones por sesión vinculada y nunca se adelanta a una petición tuya.

Si faltan chats antiguos o quieres volver a traerlos, pulsa **Volver a vincular** en el aviso de historial. Hay que confirmarlo: se cierra la sesión en este equipo y se vuelve a pedir el QR. En el teléfono no se borra nada y los datos de este equipo no se eliminan al cerrar sesión salvo que elijas borrar los datos locales. El historial se guarda en tu equipo sin el antiguo recorte de 2.000 mensajes por chat; el límite de 10 GB de abajo es solo de la caché de archivos multimedia.

## Caché de 10 GB

La caché guarda los archivos multimedia ya descargados (fotos, vídeos, audios, documentos y otros como stickers) para no volver a bajarlos. Vive en la carpeta de caché de la app, separada de los chats y la sesión.

- **Ajustes > Almacenamiento** muestra el uso total de la caché sobre su límite de **10 GB**, el desglose por tipo (fotos, vídeos, audios, documentos y otros) con una barra de colores, y aparte lo que ocupan los chats y la sesión. El desglose se lee también con colores distinguibles para daltonismo y contraste suficiente.
- La caché se gestiona como LRU: al superar los 10 GB se borra lo más antiguo. También intenta dejar libre al menos 1 GB en el disco y, si hay poco espacio, borra solo lo necesario; si aun así no cabe un archivo, lo rechaza sin dejar temporales. Cada archivo tiene un máximo de 100 MiB.
- **Borrar caché** (con confirmación) vacía la caché multimedia sin borrar los chats ni cerrar sesión. Las fotos se vuelven a descargar al abrirlas.
- Cerrar sesión y borrar datos elimina además la sesión, los chats, los avatares y la caché.

## Publicar una versión paso a paso

Estos pasos se hacen una vez (certificado, clave y secretos) y después se repiten solo al publicar cada versión. No guardes nunca claves privadas, contraseñas ni tokens dentro del repositorio.

### 1. Certificado «WhatsApp Dev» (macOS)

Sirve para que la app tenga una firma estable en tu Mac (el llavero y el micrófono no piden permiso en cada compilación) y, si lo exportas, para que GitHub firme los `.dmg`.

1. Abre **Acceso a Llaveros > Asistente para certificados > Crear un certificado…**.
2. Nombre exacto: `WhatsApp Dev`. Tipo de identidad: **Raíz autofirmada**. Tipo de certificado: **Firma de código**.
3. Abre el certificado en Acceso a Llaveros, entra en **Confianza** y marca **Firma de código** como **Confiar siempre** (pide la contraseña del Mac).
4. Comprueba que `security find-identity -p codesigning` muestra `WhatsApp Dev`.
5. Para usarlo en tu Mac solo hace falta que exista. Para usarlo en GitHub, expórtalo como `.p12` con contraseña y crea los secretos opcionales `MACOS_CERTIFICATE_P12_BASE64` (el `.p12` codificado en base64) y `MACOS_CERTIFICATE_PASSWORD`. Si no existen, GitHub firma el `.dmg` de forma ad hoc y avisa de que macOS pedirá autorizar la app la primera vez.

Para generar el `.dmg` en tu Mac hace falta CMake (`brew install cmake`), además de Bun, Go, Rust y las herramientas de compilación de Xcode. Después ejecuta `scripts/build-macos.sh`: compila el sidecar y la app, firma con «WhatsApp Dev» si está disponible (si no, en ad hoc), genera el `.dmg`, lo verifica y comprueba la firma del sidecar, el permiso de micrófono y el texto de micrófono.

### 2. Clave de firma del actualizador

La clave privada firma `latest.json` y los paquetes que descarga el actualizador; la pública va dentro de la app y sirve para comprobar la firma. Es distinta del certificado de macOS.

1. Genera el par de claves fuera del repositorio: `bunx tauri signer generate -w ~/.tauri/whatsapp-app.key`. Te pedirá una contraseña para la clave privada. Guarda una copia segura de la clave privada y de la contraseña; si se pierden, las versiones nuevas no podrán actualizar a las instaladas.
2. Copia **todo el contenido** del archivo público `~/.tauri/whatsapp-app.key.pub` dentro de `src-tauri/tauri.conf.json`, en `plugins.updater.pubkey` (una sola línea entre las comillas). Déjalo vacío solo mientras no se publique ninguna versión.
3. La clave nunca se sube al repositorio. En la app actual, el archivo `scripts/release/latest-json.ts` prepara `latest.json` con las URLs de la API de GitHub y los artefactos firmados; `release.yml` lo sube al borrador junto con `.app.tar.gz`, `.app.tar.gz.sig` y `.AppImage.sig`.

### 3. Secretos en GitHub (solo por nombre)

En GitHub, **Settings > Secrets and variables > Actions > New repository secret**:

| Nombre | Obligatorio | Valor |
| :--- | :--- | :--- |
| `TAURI_SIGNING_PRIVATE_KEY` | Sí, para el actualizador | Contenido completo del archivo privado `~/.tauri/whatsapp-app.key`. |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Sí, para el actualizador | Contraseña elegida al generar la clave. |
| `MACOS_CERTIFICATE_P12_BASE64` | No | Certificado «WhatsApp Dev» exportado como `.p12` y codificado en base64. Sin él, el `.dmg` se firma ad hoc. |
| `MACOS_CERTIFICATE_PASSWORD` | No | Contraseña del `.p12`. |

Si faltan los dos secretos de firma o la clave pública está vacía, el workflow de publicación avisa y crea los instaladores sin actualizador.

### 4. Permiso de GitHub de solo lectura en la app

Crea el token fine-grained como se explica en [Actualizar desde la app](#actualizar-desde-la-app) (solo el repositorio `iPapiDiego/whatsapp-app`, permiso **Contents: Read-only**) y pégalo una sola vez en **Ajustes > Acerca de > Actualizaciones > Permiso de GitHub > Guardar**. No es un secreto del repositorio: vive en el llavero de cada equipo que vaya a buscar actualizaciones.

### 5. Publicar la versión

1. Iguala la versión en tres sitios: `package.json`, `src-tauri/Cargo.toml` y `src-tauri/tauri.conf.json`. Comprueba que coinciden con `scripts/check-version.sh vX.Y.Z` (la etiqueta debe ser `vX.Y.Z`).
2. Sube una etiqueta `vX.Y.Z` o lanza **Actions > Release > Run workflow** a mano. El workflow `release.yml` construye macOS (`.dmg` y, si hay firma, `.app.tar.gz` con su `.sig`) y Linux (`.deb`, AppImage y `.AppImage.sig` si hay firma), prueba el `.deb` en Ubuntu 22.04 y 24.04 y crea un **borrador** con los instaladores, `whatsapp.sh`, `SHA256SUMS` y `latest.json` si el actualizador está activado.
3. Revisa el borrador y **publícalo** a mano. La app solo ve versiones publicadas: los borradores no aparecen como última versión.

## Lo que todavía no se ha probado

- **Adjuntos, acciones de chat y panel:** se probaron con pruebas automáticas y datos de ejemplo, no contra una cuenta real de WhatsApp. Falta comprobar en la app nativa el arrastre, el selector de archivos y las vistas previas. El motor Go (sidecar) hay que recompilarlo con `scripts/build-sidecar.sh` para que funcionen.
- **Linux real:** no se ha usado la app en un equipo Linux real. El script de Linux se probó con un simulacro en macOS; la ruta `.deb` con `apt` y el AppImage con audio/vídeo no se han ejecutado; el workflow de publicación y la prueba de humo en Ubuntu no se han ejecutado en GitHub todavía.
- **Actualización real:** no se ha instalado una versión firmada desde la app ni se ha reiniciado en macOS o Linux reales; `release.yml` no se ha ejecutado en GitHub, no se ha usado una clave de firma real ni el permiso de GitHub con una cuenta real. Las pruebas del actualizador usan el plugin real con una app simulada y un servidor local.
- **Teléfono real:** no se ha comprobado con un teléfono vinculado que WhatsApp responda al historial completo, a las peticiones de mensajes anteriores, a la recuperación de fotos caducadas ni a los eventos de comunidad; las capturas y pruebas de interfaz usan datos simulados. Tampoco se ha abierto la app generada desde el `.dmg` ni probado el llavero nativo real en ambos sistemas.
- Las bases locales todavía no están cifradas (pendiente del resto de la Fase 6).

## Seguridad y privacidad

- **Datos locales:** `session.db` y `chats.db` viven en la carpeta privada de datos de la app (directorio `0700`, archivos `0600`) y todavía no están cifradas: quien tenga acceso a tu cuenta local puede leerlas. La caché multimedia está en la carpeta de caché de la app, separada de la sesión.
- **Secretos en el llavero:** el PIN se guarda como hash Argon2id en el llavero del sistema (macOS Keychain o Linux Secret Service) y el permiso de GitHub del actualizador también. La app nunca devuelve el token a la interfaz, no lo escribe en logs y solo cachea en memoria si existe o no.
- **Firma del actualizador:** la búsqueda valida las URLs de GitHub, exige HTTPS y dominios de GitHub, limita las redirecciones a 5 saltos sin reenviar `Authorization` a otro dominio, valida la segunda lectura del manifiesto antes de descargar y solo instala versiones firmadas con minisign cuya versión coincida con la mostrada. Con la app bloqueada no se busca ni se instala.
- **Navegación y CSP:** la interfaz no carga scripts remotos ni imágenes remotas; los iconos y el fondo son locales. La política de navegación solo permite `web.whatsapp.com` por HTTPS y los enlaces externos se abren en el navegador del sistema. Las capacidades de Tauri son mínimas.
- **Notificaciones:** por defecto muestran «WhatsApp» / «Mensaje nuevo», sin nombre ni texto. El ajuste «Mostrar nombre y texto» está apagado de inicio y solo se aplica con la app desbloqueada.
- **Logs:** no se registran cookies, tokens, contenido de mensajes, números, QR, códigos ni rutas privadas. El texto buscado no se guarda ni se registra.

El detalle técnico está en [`docs/SECURITY_AND_CACHE.md`](./docs/SECURITY_AND_CACHE.md).

## Límites de whatsmeow

- Es una librería **no oficial**: puede dejar de funcionar con cambios de WhatsApp y su uso tiene riesgo para la cuenta.
- Las llamadas se abren en WhatsApp oficial tras confirmación, no dentro de la app.
- No se puede cambiar la foto de perfil desde la app ni crear comunidades (solo se listan las existentes).
- `gallery_list` no devuelve enlaces de descarga; cada archivo se obtiene a partir de su mensaje.
- El historial puede llegar parcial o faltante (`missing`, `partial` o `complete`); la app avisa y ofrece volver a vincular.

## Desarrollo

Requisitos: [Bun](https://bun.sh/) 1.5 o posterior, Rust estable y CMake, Go según `sidecar/go.mod`, y las dependencias de Tauri v2 de tu sistema. En Linux, para notas de voz, `libasound2-dev` y `pkg-config` al compilar y `libasound2` al ejecutar.

```bash
# Instalar dependencias
bun install

# Levantar el servidor de desarrollo de Astro
bun run dev

# Generar el binario del sidecar para el triple actual
scripts/build-sidecar.sh

# Ejecutar la app de escritorio
bun run tauri dev

# Compilar frontend para producción
bun run build
```

| Comando | Qué hace |
| :--- | :--- |
| `bun test` | Pruebas de TypeScript/frontend. |
| `bunx tsc --noEmit` | Comprobación de tipos TypeScript. |
| `bun run check` | Comprobación de componentes Svelte. |
| `go test -race ./...` / `go vet ./...` | Pruebas y análisis del sidecar (dentro de `sidecar/`). |
| `cargo fmt --check` / `cargo clippy --all-targets -- -D warnings` / `cargo test` | Formato, lint estricto y pruebas de Rust (dentro de `src-tauri/`). |
| `scripts/check-version.sh vX.Y.Z` | Verifica que las tres versiones coinciden con la etiqueta. |
| `scripts/build-macos.sh` | Genera y verifica el `.dmg` para Apple Silicon. |
| `scripts/build-sidecar.sh` | Genera `src-tauri/binaries/wa-sidecar-<triple>`. |

El workflow [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) ejecuta en Ubuntu y macOS las pruebas, tipos, build, Go, Rust y el empaquetado Linux sin firmar (`.deb` y AppImage como artefacto `linux-bundles`). El workflow [`.github/workflows/release.yml`](./.github/workflows/release.yml) solo se lanza a mano o al subir una etiqueta `v*`.

## Documentación

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — capas, módulos, contratos IPC, protocolo del sidecar, actualizador y publicación.
- [`docs/SECURITY_AND_CACHE.md`](./docs/SECURITY_AND_CACHE.md) — persistencia local, caché de 10 GB, llavero, firma, dominios permitidos y pruebas.
- [`docs/THEMES.md`](./docs/THEMES.md) — temas, tokens, cristal, opacidad de diálogos y cómo añadir un tema.
- [`CLAUDE.md`](./CLAUDE.md) y [`AGENTS.md`](./AGENTS.md) — reglas de desarrollo, Git, UI, modularidad y verificación.

<div align="center">
  <sub>Hecho con cuidado para macOS y Linux • Rendimiento y privacidad primero</sub>
</div>
