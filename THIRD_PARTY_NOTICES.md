# Avisos de terceros

Componentes que van dentro de la app 1.3.0 (macOS arm64 y Linux x86_64). Las licencias se leyeron de los archivos
locales de cada dependencia (`node_modules`, caché de módulos Go y metadatos de Cargo). No es asesoramiento legal.

## Licencia del proyecto y avisos pendientes

El proyecto se publica con **GPL-3.0-only** ([`LICENSE`](./LICENSE)). Se eligió «solo la versión 3» porque
`go.mau.fi/libsignal`, enlazada dentro del sidecar, trae el texto de la GPL 3 sin declarar «o posterior».

1. El código fuente de cada versión está en su etiqueta `vX.Y.Z`; los módulos de terceros, en las versiones de
   `sidecar/go.mod`, `Cargo.lock` y `bun.lock`.
2. Los textos completos y avisos de copyright los reúne `scripts/release/third-party-licenses.ts` en
   `THIRD_PARTY_LICENSES.txt` antes de empaquetar (`beforeBundleCommand`) y van dentro de cada instalador; la
   compilación falla si falta alguno. Varios crates se publican sin archivo de licencia: ahí va el texto estándar de su
   licencia declarada y sus autores, sin inventar avisos.
3. **AppImage** (`bundleMediaFramework: true`) mete bibliotecas del sistema, entre ellas WebKitGTK, GTK y complementos
   de GStreamer (LGPL y, según el complemento, GPL). **No se ha podido revisar su contenido**: nunca se ha construido
   en un Linux real desde este equipo. El `.deb` usa las bibliotecas del sistema y no las incluye.
4. **Marca**: el nombre «WhatsApp» y el icono imitan una marca de Meta. Repartirlo así puede infringirla.

Las licencias MPL-2.0 son copyleft por archivo: obligan a ofrecer el código de esos archivos (y de sus cambios).
Apache-2.0, MPL-2.0, MIT y BSD son compatibles con la GPL-3.0.

## Principales

| Componente | Licencia | Código |
| :--- | :--- | :--- |
| whatsmeow (sin modificar) | MPL-2.0 | <https://github.com/tulir/whatsmeow>, revisión `64f7de68a738`; la versión exacta está en `sidecar/go.mod` |
| `go.mau.fi/util` | MPL-2.0 | <https://github.com/mautrix/go-util> |
| `go.mau.fi/libsignal` | **GPL-3.0** | <https://github.com/tulir/libsignal-protocol-go>, etiqueta `v0.2.3` |
| libopus (compilada estáticamente vía `opusic-sys` 0.7.9) | BSD-3-Clause, con licencias de patentes de Xiph.Org, Microsoft y Broadcom | <https://opus-codec.org> · texto en `opus/COPYING` del crate |
| Tauri v2, wry, tao | Apache-2.0 o MIT (tao: Apache-2.0) | <https://github.com/tauri-apps> |
| Svelte 5.63.0 (con devalue, clsx, esm-env) | MIT | <https://github.com/sveltejs/svelte> |
| Astro 7.5.3 y `@astrojs/svelte` 9.1.7 (compilan la interfaz) | MIT | <https://github.com/withastro/astro> |
| Tailwind CSS 4.3.5 (genera el CSS) | MIT | <https://github.com/tailwindlabs/tailwindcss> |
| `@tauri-apps/api` 2.13.0 | Apache-2.0 o MIT | <https://github.com/tauri-apps/tauri> |
| Iconos Material Symbols Outlined (modificados) | Apache-2.0, © Google LLC | [`src/assets/icons/LICENSE.md`](./src/assets/icons/LICENSE.md) |

**Tipografías:** no se distribuye ninguna. La app usa las del sistema.

## Módulos Go del sidecar

La biblioteca estándar de Go (BSD-3-Clause) también va dentro del binario.

| Módulo | Versión | Licencia |
| :--- | :--- | :--- |
| `filippo.io/edwards25519` | v1.2.0 | BSD-3-Clause |
| `github.com/beeper/argo-go` | v1.1.2 | MIT |
| `github.com/coder/websocket` | v1.8.16 | ISC |
| `github.com/dustin/go-humanize` | v1.1.0 | MIT |
| `github.com/elliotchance/orderedmap/v3` | v3.1.0 | MIT |
| `github.com/google/uuid` | v1.6.0 | BSD-3-Clause |
| `github.com/mattn/go-colorable` | v0.1.14 | MIT |
| `github.com/mattn/go-isatty` | v0.0.24 | MIT |
| `github.com/ncruces/go-strftime` | v1.1.0 | MIT |
| `github.com/nyaruka/phonenumbers` | v1.8.1 | MIT |
| `github.com/petermattis/goid` | v0.0.0-20261216001037-62aa10022a66 | Apache-2.0 |
| `github.com/remyoudompheng/bigfft` | v0.0.0-20230129092748-24d4a6f8daec | BSD-3-Clause |
| `github.com/rs/zerolog` | v1.35.1 | MIT |
| `github.com/skip2/go-qrcode` | v0.0.0-20200617195104-da1b6568686e | MIT |
| `github.com/vektah/gqlparser/v2` | v2.5.27 | MIT |
| `go.mau.fi/libsignal` | v0.2.3 | **GPL-3.0** ⚠️ |
| `go.mau.fi/util` | v0.12.0 | MPL-2.0 |
| `go.mau.fi/whatsmeow` | v0.0.0-20261222190848-64f7de68a738 | MPL-2.0 |
| `golang.org/x/crypto` | v0.62.0 | BSD-3-Clause |
| `golang.org/x/exp` | v0.0.0-20261214193729-c46b427933ef | BSD-3-Clause |
| `golang.org/x/net` | v0.65.0 | BSD-3-Clause |
| `golang.org/x/sync` | v0.25.0 | BSD-3-Clause |
| `golang.org/x/sys` | v0.51.0 | BSD-3-Clause |
| `golang.org/x/text` | v0.45.0 | BSD-3-Clause |
| `google.golang.org/protobuf` | v1.36.12 | BSD-3-Clause |
| `modernc.org/libc` | v1.80.1 | BSD-3-Clause (incluye partes MIT) |
| `modernc.org/mathutil` | v1.7.1 | BSD-3-Clause |
| `modernc.org/memory` | v1.12.1 | BSD-3-Clause |
| `modernc.org/sqlite` | v1.64.0 | BSD-3-Clause (SQLite, de dominio público; ver su LICENSE-3RD-PARTY.md) |

## Crates de Rust

404 dependencias normales (sin las de pruebas) para macOS arm64 y Linux x86_64, según `cargo tree`
con el `Cargo.lock` actual; incluye macros que solo actúan al compilar. El código de cada una está en
<https://crates.io>. MPL-2.0: `cssparser`, `cssparser-macros`, `dtoa-short`, `option-ext` y `selectors` (sin modificar).
No aparece ningún crate GPL, LGPL ni AGPL. En Linux, los crates de GTK y WebKit enlazan bibliotecas LGPL del sistema.

<details>
<summary>Ver la lista completa</summary>

| Crate | Versión | Licencia declarada |
| :--- | :--- | :--- |
| `adler2` | 2.0.1 | 0BSD OR MIT OR Apache-2.0 |
| `aho-corasick` | 1.1.5 | Unlicense OR MIT |
| `alloc-no-stdlib` | 3.0.0 | BSD-3-Clause |
| `alloc-stdlib` | 0.3.0 | BSD-3-Clause |
| `alsa` | 0.11.0 | Apache-2.0/MIT |
| `alsa-sys` | 0.4.0 | MIT |
| `anyhow` | 1.0.105 | MIT OR Apache-2.0 |
| `argon2` | 0.5.3 | MIT OR Apache-2.0 |
| `async-broadcast` | 0.7.2 | MIT OR Apache-2.0 |
| `async-channel` | 2.5.0 | Apache-2.0 OR MIT |
| `async-executor` | 1.14.1 | Apache-2.0 OR MIT |
| `async-io` | 2.7.0 | Apache-2.0 OR MIT |
| `async-lock` | 3.5.0 | Apache-2.0 OR MIT |
| `async-process` | 2.6.0 | Apache-2.0 OR MIT |
| `async-recursion` | 1.2.0 | MIT OR Apache-2.0 |
| `async-signal` | 0.2.15 | Apache-2.0 OR MIT |
| `async-task` | 4.8.0 | Apache-2.0 OR MIT |
| `async-trait` | 0.1.92 | MIT OR Apache-2.0 |
| `atk` | 0.19.0 | MIT |
| `atk-sys` | 0.19.0 | MIT |
| `atomic-waker` | 1.1.2 | Apache-2.0 OR MIT |
| `base64` | 0.21.7 | MIT OR Apache-2.0 |
| `base64` | 0.23.1 | MIT OR Apache-2.0 |
| `base64ct` | 1.8.3 | Apache-2.0 OR MIT |
| `bit-set` | 0.11.1 | Apache-2.0 OR MIT |
| `bit-vec` | 0.10.2 | Apache-2.0 OR MIT |
| `bitflags` | 2.13.2 | MIT OR Apache-2.0 |
| `blake2` | 0.10.6 | MIT OR Apache-2.0 |
| `block-buffer` | 0.10.4 | MIT OR Apache-2.0 |
| `block-buffer` | 0.12.3 | MIT OR Apache-2.0 |
| `block2` | 0.6.2 | MIT |
| `blocking` | 1.7.0 | Apache-2.0 OR MIT |
| `brotli` | 9.1.6 | BSD-3-Clause AND MIT |
| `brotli-decompressor` | 6.4.2 | BSD-3-Clause/MIT |
| `bytemuck` | 1.25.2 | Zlib OR Apache-2.0 OR MIT |
| `byteorder` | 1.5.1 | Unlicense OR MIT |
| `byteorder-lite` | 0.1.0 | Unlicense OR MIT |
| `bytes` | 1.12.2 | MIT |
| `cairo-rs` | 0.22.11 | MIT |
| `cairo-sys-rs` | 0.22.9 | MIT |
| `camino` | 1.2.6 | MIT OR Apache-2.0 |
| `cargo-platform` | 0.3.3 | MIT OR Apache-2.0 |
| `cargo_metadata` | 0.23.1 | MIT |
| `cfb` | 0.14.0 | MIT |
| `cfg-if` | 1.0.5 | MIT OR Apache-2.0 |
| `chacha20` | 0.10.2 | MIT OR Apache-2.0 |
| `concurrent-queue` | 2.5.0 | Apache-2.0 OR MIT |
| `const-oid` | 0.10.3 | Apache-2.0 OR MIT |
| `cookie` | 0.18.4 | MIT OR Apache-2.0 |
| `core-foundation` | 0.10.1 | MIT OR Apache-2.0 |
| `core-foundation-sys` | 0.8.7 | MIT OR Apache-2.0 |
| `core-graphics` | 0.25.0 | MIT OR Apache-2.0 |
| `core-graphics-types` | 0.2.0 | MIT OR Apache-2.0 |
| `coreaudio-rs` | 0.14.2 | MIT/Apache-2.0 |
| `cpal` | 0.17.3 | Apache-2.0 |
| `cpufeatures` | 0.2.17 | MIT OR Apache-2.0 |
| `cpufeatures` | 0.3.2 | MIT OR Apache-2.0 |
| `crc32fast` | 1.5.6 | MIT OR Apache-2.0 |
| `crossbeam-channel` | 0.5.17 | MIT OR Apache-2.0 |
| `crossbeam-utils` | 0.8.23 | MIT OR Apache-2.0 |
| `crypto-common` | 0.1.7 | MIT OR Apache-2.0 |
| `crypto-common` | 0.2.2 | MIT OR Apache-2.0 |
| `cssparser` | 0.38.0 | MPL-2.0 |
| `cssparser-macros` | 0.7.1 | MPL-2.0 |
| `ctor` | 1.0.15 | Apache-2.0 OR MIT |
| `darling` | 0.24.1 | MIT |
| `darling_core` | 0.24.1 | MIT |
| `darling_macro` | 0.24.1 | MIT |
| `dasp_sample` | 0.11.0 | MIT OR Apache-2.0 |
| `dbus` | 0.9.12 | Apache-2.0/MIT |
| `dbus-secret-service` | 4.2.1 | MIT OR Apache-2.0 |
| `deranged` | 0.5.9 | MIT OR Apache-2.0 |
| `derive_more` | 2.1.1 | MIT |
| `derive_more-impl` | 2.1.1 | MIT |
| `digest` | 0.10.7 | MIT OR Apache-2.0 |
| `digest` | 0.11.3 | MIT OR Apache-2.0 |
| `dirs` | 7.0.0 | MIT OR Apache-2.0 |
| `dirs-sys` | 0.5.0 | MIT OR Apache-2.0 |
| `dispatch2` | 0.3.1 | Zlib OR Apache-2.0 OR MIT |
| `displaydoc` | 0.2.7 | MIT OR Apache-2.0 |
| `dlib` | 0.5.3 | MIT |
| `dlopen2` | 0.8.2 | MIT |
| `dlopen2_derive` | 0.4.3 | MIT |
| `dom_query` | 0.30.1 | MIT |
| `downcast-rs` | 1.2.1 | MIT/Apache-2.0 |
| `dpi` | 0.1.2 | Apache-2.0 AND MIT |
| `dtoa` | 1.0.11 | MIT OR Apache-2.0 |
| `dtoa-short` | 0.3.5 | MPL-2.0 |
| `dunce` | 1.0.5 | CC0-1.0 OR MIT-0 OR Apache-2.0 |
| `dyn-clone` | 1.0.20 | MIT OR Apache-2.0 |
| `embed_plist` | 1.2.2 | MIT OR Apache-2.0 |
| `endi` | 1.1.1 | MIT |
| `enumflags2` | 0.7.12 | MIT OR Apache-2.0 |
| `enumflags2_derive` | 0.7.12 | MIT OR Apache-2.0 |
| `equivalent` | 1.0.3 | Apache-2.0 OR MIT |
| `erased-serde` | 0.4.12 | MIT OR Apache-2.0 |
| `errno` | 0.3.15 | MIT OR Apache-2.0 |
| `event-listener` | 5.4.2 | Apache-2.0 OR MIT |
| `event-listener-strategy` | 0.5.4 | Apache-2.0 OR MIT |
| `fastrand` | 2.5.0 | Apache-2.0 OR MIT |
| `fdeflate` | 0.3.7 | MIT OR Apache-2.0 |
| `field-offset` | 0.3.7 | MIT OR Apache-2.0 |
| `filetime` | 0.2.30 | MIT/Apache-2.0 |
| `flate2` | 1.1.11 | MIT OR Apache-2.0 |
| `fnv` | 1.0.7 | Apache-2.0 / MIT |
| `foldhash` | 0.2.0 | Zlib |
| `foreign-types` | 0.5.0 | MIT/Apache-2.0 |
| `foreign-types-macros` | 0.2.4 | MIT/Apache-2.0 |
| `foreign-types-shared` | 0.3.1 | MIT/Apache-2.0 |
| `form_urlencoded` | 1.2.3 | MIT OR Apache-2.0 |
| `futures-channel` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-core` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-executor` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-io` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-lite` | 2.7.0 | Apache-2.0 OR MIT |
| `futures-macro` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-sink` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-task` | 0.3.34 | MIT OR Apache-2.0 |
| `futures-util` | 0.3.34 | MIT OR Apache-2.0 |
| `gdk` | 0.19.0 | MIT |
| `gdk-pixbuf` | 0.22.11 | MIT |
| `gdk-pixbuf-sys` | 0.22.9 | MIT |
| `gdk-sys` | 0.19.0 | MIT |
| `gdkwayland-sys` | 0.19.0 | MIT |
| `gdkx11` | 0.19.0 | MIT |
| `gdkx11-sys` | 0.19.0 | MIT |
| `generic-array` | 0.14.7 | MIT |
| `getrandom` | 0.2.17 | MIT OR Apache-2.0 |
| `getrandom` | 0.3.4 | MIT OR Apache-2.0 |
| `getrandom` | 0.4.4 | MIT OR Apache-2.0 |
| `gio` | 0.22.11 | MIT |
| `gio-sys` | 0.22.11 | MIT |
| `glib` | 0.22.11 | MIT |
| `glib-macros` | 0.22.11 | MIT |
| `glib-sys` | 0.22.11 | MIT |
| `glob` | 0.3.4 | MIT OR Apache-2.0 |
| `gobject-sys` | 0.22.9 | MIT |
| `gtk` | 0.19.0 | MIT |
| `gtk-sys` | 0.19.0 | MIT |
| `gtk3-macros` | 0.19.0 | MIT |
| `hashbrown` | 0.12.3 | MIT OR Apache-2.0 |
| `hashbrown` | 0.17.2 | MIT OR Apache-2.0 |
| `heck` | 0.5.0 | MIT OR Apache-2.0 |
| `hex` | 0.4.3 | MIT OR Apache-2.0 |
| `html5ever` | 0.40.1 | MIT OR Apache-2.0 |
| `http` | 1.6.0 | MIT OR Apache-2.0 |
| `http-body` | 1.1.0 | MIT |
| `http-body-util` | 0.1.5 | MIT |
| `http-range` | 0.1.7 | MIT |
| `httparse` | 1.10.1 | MIT OR Apache-2.0 |
| `hybrid-array` | 0.4.16 | MIT OR Apache-2.0 |
| `hyper` | 1.13.1 | MIT |
| `hyper-rustls` | 0.27.11 | Apache-2.0 OR ISC OR MIT |
| `hyper-util` | 0.1.22 | MIT |
| `ico` | 0.6.0 | MIT |
| `icu_collections` | 2.4.0 | Unicode-3.0 |
| `icu_locale_core` | 2.4.0 | Unicode-3.0 |
| `icu_normalizer` | 2.4.0 | Unicode-3.0 |
| `icu_normalizer_data` | 2.4.0 | Unicode-3.0 |
| `icu_properties` | 2.4.0 | Unicode-3.0 |
| `icu_properties_data` | 2.4.0 | Unicode-3.0 |
| `icu_provider` | 2.4.0 | Unicode-3.0 |
| `ident_case` | 1.0.1 | MIT/Apache-2.0 |
| `idna` | 1.1.0 | MIT OR Apache-2.0 |
| `idna_adapter` | 1.2.2 | Apache-2.0 OR MIT |
| `image` | 0.25.10 | MIT OR Apache-2.0 |
| `indexmap` | 1.9.3 | Apache-2.0 OR MIT |
| `indexmap` | 2.15.0 | Apache-2.0 OR MIT |
| `infer` | 0.22.0 | MIT |
| `ipnet` | 2.12.3 | MIT OR Apache-2.0 |
| `is-docker` | 0.2.0 | MIT |
| `is-wsl` | 0.4.0 | MIT |
| `itoa` | 1.0.19 | MIT OR Apache-2.0 |
| `javascriptcore-rs` | 2.1.0 | MIT |
| `javascriptcore-rs-sys` | 2.1.0 | MIT |
| `json-patch` | 5.0.0 | MIT/Apache-2.0 |
| `jsonptr` | 0.8.2 | MIT OR Apache-2.0 |
| `keyboard-types` | 0.8.3 | MIT OR Apache-2.0 |
| `keyring` | 3.6.3 | MIT OR Apache-2.0 |
| `libappindicator` | 0.10.0 | Apache-2.0 OR MIT |
| `libappindicator-sys` | 0.10.0 | Apache-2.0 OR MIT |
| `libc` | 0.2.192 | MIT OR Apache-2.0 |
| `libdbus-sys` | 0.2.7 | Apache-2.0/MIT |
| `libloading` | 0.8.9 | ISC |
| `libloading` | 0.9.1 | ISC |
| `linux-keyutils` | 0.2.6 | Apache-2.0 OR MIT |
| `linux-raw-sys` | 0.12.1 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `litemap` | 0.8.3 | Unicode-3.0 |
| `lock_api` | 0.4.14 | MIT OR Apache-2.0 |
| `log` | 0.4.35 | MIT OR Apache-2.0 |
| `mac-notification-sys` | 0.6.16 | MIT/Apache-2.0 |
| `mach2` | 0.5.0 | BSD-2-Clause OR MIT OR Apache-2.0 |
| `markup5ever` | 0.40.0 | MIT OR Apache-2.0 |
| `memchr` | 2.8.4 | Unlicense OR MIT |
| `memoffset` | 0.9.1 | MIT |
| `mime` | 0.3.18 | MIT OR Apache-2.0 |
| `minisign-verify` | 0.3.2 | MIT |
| `miniz_oxide` | 0.8.9 | MIT OR Zlib OR Apache-2.0 |
| `miniz_oxide` | 0.9.1 | MIT OR Zlib OR Apache-2.0 |
| `mio` | 1.2.6 | MIT |
| `moxcms` | 0.8.2 | BSD-3-Clause OR Apache-2.0 |
| `muda` | 0.22.3 | Apache-2.0 OR MIT |
| `new_debug_unreachable` | 1.0.6 | MIT |
| `notify-rust` | 4.19.0 | MIT OR Apache-2.0 |
| `num-conv` | 0.2.2 | MIT OR Apache-2.0 |
| `num-traits` | 0.2.19 | MIT OR Apache-2.0 |
| `objc2` | 0.6.5 | MIT |
| `objc2-app-kit` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-audio-toolbox` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-av-foundation` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-audio` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-audio-types` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-foundation` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-core-graphics` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-encode` | 4.1.0 | MIT |
| `objc2-exception-helper` | 0.1.1 | Zlib OR Apache-2.0 OR MIT |
| `objc2-foundation` | 0.3.2 | MIT |
| `objc2-osa-kit` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-quartz-core` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-uniform-type-identifiers` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-user-notifications` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `objc2-web-kit` | 0.3.2 | Zlib OR Apache-2.0 OR MIT |
| `ogg` | 0.9.2 | BSD-3-Clause |
| `once_cell` | 1.21.4 | MIT OR Apache-2.0 |
| `open` | 5.4.5 | MIT |
| `openssl-probe` | 0.2.2 | MIT OR Apache-2.0 |
| `option-ext` | 0.2.0 | MPL-2.0 |
| `opus` | 0.4.0 | MIT/Apache-2.0 |
| `opusic-sys` | 0.7.9 | BSD-3-Clause |
| `ordered-stream` | 0.2.1 | MIT OR Apache-2.0 |
| `osakit` | 0.3.1 | MIT OR Apache-2.0 |
| `pango` | 0.22.9 | MIT |
| `pango-sys` | 0.22.11 | MIT |
| `parking` | 2.2.1 | Apache-2.0 OR MIT |
| `parking_lot` | 0.12.5 | MIT OR Apache-2.0 |
| `parking_lot_core` | 0.9.12 | MIT OR Apache-2.0 |
| `password-hash` | 0.5.0 | MIT OR Apache-2.0 |
| `percent-encoding` | 2.3.2 | MIT OR Apache-2.0 |
| `phf` | 0.14.0 | MIT |
| `phf_generator` | 0.14.0 | MIT |
| `phf_macros` | 0.14.0 | MIT |
| `phf_shared` | 0.14.0 | MIT |
| `pin-project-lite` | 0.2.19 | Apache-2.0 OR MIT |
| `piper` | 0.2.5 | MIT OR Apache-2.0 |
| `plist` | 1.10.5 | MIT |
| `png` | 0.18.1 | MIT OR Apache-2.0 |
| `polling` | 3.12.0 | Apache-2.0 OR MIT |
| `potential_utf` | 0.1.6 | Unicode-3.0 |
| `powerfmt` | 0.2.1 | MIT OR Apache-2.0 |
| `precomputed-hash` | 0.1.1 | MIT |
| `proc-macro-crate` | 3.5.0 | MIT OR Apache-2.0 |
| `proc-macro2` | 1.0.107 | MIT OR Apache-2.0 |
| `pxfm` | 0.2.2 | BSD-3-Clause OR Apache-2.0 |
| `quick-xml` | 0.41.0 | MIT |
| `quick-xml` | 0.42.0 | MIT |
| `quote` | 1.0.47 | MIT OR Apache-2.0 |
| `rand` | 0.10.5 | MIT OR Apache-2.0 |
| `rand_core` | 0.10.1 | MIT OR Apache-2.0 |
| `rand_core` | 0.6.4 | MIT OR Apache-2.0 |
| `raw-window-handle` | 0.6.2 | MIT OR Apache-2.0 OR Zlib |
| `regex` | 1.13.2 | MIT OR Apache-2.0 |
| `regex-automata` | 0.4.19 | MIT OR Apache-2.0 |
| `regex-syntax` | 0.8.12 | MIT OR Apache-2.0 |
| `reqwest` | 0.13.5 | MIT OR Apache-2.0 |
| `rfd` | 0.18.0 | MIT |
| `ring` | 0.17.14 | Apache-2.0 AND ISC |
| `rustc-hash` | 2.1.5 | Apache-2.0 OR MIT |
| `rustix` | 1.1.6 | Apache-2.0 WITH LLVM-exception OR Apache-2.0 OR MIT |
| `rustls` | 0.23.49 | Apache-2.0 OR ISC OR MIT |
| `rustls-native-certs` | 0.8.5 | Apache-2.0 OR ISC OR MIT |
| `rustls-pki-types` | 1.16.0 | MIT OR Apache-2.0 |
| `rustls-platform-verifier` | 0.7.1 | MIT OR Apache-2.0 |
| `rustls-webpki` | 0.103.17 | ISC |
| `same-file` | 1.0.6 | Unlicense/MIT |
| `schemars` | 0.8.22 | MIT |
| `schemars_derive` | 0.8.22 | MIT |
| `scoped-tls` | 1.0.1 | MIT/Apache-2.0 |
| `scopeguard` | 1.2.0 | MIT OR Apache-2.0 |
| `security-framework` | 3.7.0 | MIT OR Apache-2.0 |
| `security-framework-sys` | 2.17.0 | MIT OR Apache-2.0 |
| `selectors` | 0.41.0 | MPL-2.0 |
| `semver` | 1.0.28 | MIT OR Apache-2.0 |
| `serde` | 1.0.230 | MIT OR Apache-2.0 |
| `serde-untagged` | 0.1.9 | MIT OR Apache-2.0 |
| `serde_core` | 1.0.230 | MIT OR Apache-2.0 |
| `serde_derive` | 1.0.230 | MIT OR Apache-2.0 |
| `serde_derive_internals` | 0.29.1 | MIT OR Apache-2.0 |
| `serde_json` | 1.0.157 | MIT OR Apache-2.0 |
| `serde_repr` | 0.1.21 | MIT OR Apache-2.0 |
| `serde_spanned` | 1.1.3 | MIT OR Apache-2.0 |
| `serde_with` | 3.25.0 | MIT OR Apache-2.0 |
| `serde_with_macros` | 3.25.0 | MIT OR Apache-2.0 |
| `serialize-to-javascript` | 0.1.2 | MIT OR Apache-2.0 |
| `serialize-to-javascript-impl` | 0.1.2 | MIT OR Apache-2.0 |
| `servo_arc` | 0.5.0 | MIT OR Apache-2.0 |
| `sha2` | 0.11.3 | MIT OR Apache-2.0 |
| `signal-hook-registry` | 1.4.9 | MIT OR Apache-2.0 |
| `simd-adler32` | 0.3.10 | MIT |
| `siphasher` | 1.0.5 | MIT OR Apache-2.0 |
| `slab` | 0.4.12 | MIT |
| `smallvec` | 1.16.7 | MIT OR Apache-2.0 |
| `socket2` | 0.6.7 | MIT OR Apache-2.0 |
| `soup3` | 0.9.0 | MIT |
| `soup3-sys` | 0.9.0 | MIT |
| `stable_deref_trait` | 1.2.1 | MIT OR Apache-2.0 |
| `string_cache` | 0.11.0 | MIT OR Apache-2.0 |
| `strsim` | 0.11.1 | MIT |
| `subtle` | 2.6.1 | BSD-3-Clause |
| `swift-rs` | 1.0.9 | MIT OR Apache-2.0 |
| `syn` | 2.0.119 | MIT OR Apache-2.0 |
| `syn` | 3.0.10 | MIT OR Apache-2.0 |
| `sync_wrapper` | 1.0.3 | Apache-2.0 |
| `synstructure` | 0.14.0 | MIT |
| `system-configuration` | 0.8.0 | MIT OR Apache-2.0 |
| `system-configuration-sys` | 0.6.0 | MIT OR Apache-2.0 |
| `tao` | 0.38.0 | Apache-2.0 |
| `tar` | 0.4.47 | MIT OR Apache-2.0 |
| `tauri` | 2.13.1 | Apache-2.0 OR MIT |
| `tauri-codegen` | 2.8.1 | Apache-2.0 OR MIT |
| `tauri-macros` | 2.8.1 | Apache-2.0 OR MIT |
| `tauri-plugin-dialog` | 2.9.0 | Apache-2.0 OR MIT |
| `tauri-plugin-fs` | 2.8.0 | Apache-2.0 OR MIT |
| `tauri-plugin-notification` | 2.8.1 | Apache-2.0 OR MIT |
| `tauri-plugin-opener` | 2.7.3 | Apache-2.0 OR MIT |
| `tauri-plugin-single-instance` | 2.5.5 | Apache-2.0 OR MIT |
| `tauri-plugin-updater` | 2.14.1 | Apache-2.0 OR MIT |
| `tauri-runtime` | 2.13.1 | Apache-2.0 OR MIT |
| `tauri-runtime-wry` | 2.14.0 | Apache-2.0 OR MIT |
| `tauri-utils` | 2.11.1 | Apache-2.0 OR MIT |
| `tempfile` | 3.27.0 | MIT OR Apache-2.0 |
| `tendril` | 0.5.1 | MIT OR Apache-2.0 |
| `thiserror` | 2.0.21 | MIT OR Apache-2.0 |
| `thiserror-impl` | 2.0.21 | MIT OR Apache-2.0 |
| `time` | 0.3.55 | MIT OR Apache-2.0 |
| `time-core` | 0.1.9 | MIT OR Apache-2.0 |
| `time-macros` | 0.2.32 | MIT OR Apache-2.0 |
| `tinystr` | 0.8.5 | Unicode-3.0 |
| `tokio` | 1.55.0 | MIT |
| `tokio-rustls` | 0.26.6 | MIT OR Apache-2.0 |
| `tokio-util` | 0.7.20 | MIT |
| `toml` | 1.2.3+spec-1.1.0 | MIT OR Apache-2.0 |
| `toml_datetime` | 1.1.3+spec-1.1.0 | MIT OR Apache-2.0 |
| `toml_edit` | 0.25.22+spec-1.1.0 | MIT OR Apache-2.0 |
| `toml_parser` | 1.1.7+spec-1.1.0 | MIT OR Apache-2.0 |
| `toml_writer` | 1.2.0+spec-1.1.0 | MIT OR Apache-2.0 |
| `tower` | 0.5.3 | MIT |
| `tower-http` | 0.6.11 | MIT |
| `tower-layer` | 0.3.3 | MIT |
| `tower-service` | 0.3.3 | MIT |
| `tracing` | 0.1.45 | MIT |
| `tracing-attributes` | 0.1.32 | MIT |
| `tracing-core` | 0.1.37 | MIT |
| `tray-icon` | 0.27.0 | MIT OR Apache-2.0 |
| `try-lock` | 0.2.5 | MIT |
| `typeid` | 1.0.3 | MIT OR Apache-2.0 |
| `typenum` | 1.20.1 | MIT OR Apache-2.0 |
| `unicode-ident` | 1.0.27 | (MIT OR Apache-2.0) AND Unicode-3.0 |
| `untrusted` | 0.9.0 | ISC |
| `url` | 2.5.9 | MIT OR Apache-2.0 |
| `urlpattern` | 0.6.0 | MIT |
| `utf8_iter` | 1.1.0 | Apache-2.0 OR MIT |
| `utf_types` | 1.0.0 | Apache-2.0 OR MIT |
| `uuid` | 1.29.3 | Apache-2.0 OR MIT |
| `walkdir` | 2.5.1 | Unlicense/MIT |
| `want` | 0.3.2 | MIT |
| `wayland-backend` | 0.3.17 | MIT |
| `wayland-client` | 0.31.15 | MIT |
| `wayland-protocols` | 0.32.12 | MIT |
| `wayland-protocols-plasma` | 0.3.12 | MIT |
| `wayland-scanner` | 0.31.11 | MIT |
| `wayland-sys` | 0.31.11 | MIT |
| `web-time` | 1.1.0 | MIT OR Apache-2.0 |
| `web_atoms` | 0.3.0 | MIT OR Apache-2.0 |
| `webkit2gtk` | 3.1.0 | MIT |
| `webkit2gtk-sys` | 3.1.0 | MIT |
| `window-vibrancy` | 0.8.1 | Apache-2.0 OR MIT |
| `winnow` | 1.0.5 | MIT |
| `writeable` | 0.6.4 | Unicode-3.0 |
| `wry` | 0.58.2 | Apache-2.0 OR MIT |
| `x11` | 2.21.0 | MIT |
| `x11-dl` | 2.21.0 | MIT |
| `xattr` | 1.7.0 | MIT OR Apache-2.0 |
| `yoke` | 0.8.4 | Unicode-3.0 |
| `yoke-derive` | 0.8.4 | Unicode-3.0 |
| `zbus` | 5.19.0 | MIT |
| `zbus` | 6.8.0 | MIT |
| `zbus_macros` | 5.19.0 | MIT |
| `zbus_macros` | 6.8.0 | MIT |
| `zbus_names` | 4.3.5 | MIT |
| `zbus_utils` | 6.2.0 | MIT |
| `zcheapstr` | 1.4.0 | MIT |
| `zerofrom` | 0.1.8 | Unicode-3.0 |
| `zerofrom-derive` | 0.1.8 | Unicode-3.0 |
| `zeroize` | 1.9.2 | Apache-2.0 OR MIT |
| `zeroize_derive` | 1.5.0 | Apache-2.0 OR MIT |
| `zerotrie` | 0.2.5 | Unicode-3.0 |
| `zerovec` | 0.11.9 | Unicode-3.0 |
| `zerovec-derive` | 0.11.7 | Unicode-3.0 |
| `zmij` | 1.0.23 | MIT |
| `zocket` | 0.2.1 | MIT |
| `zruntime` | 0.2.5 | MIT |
| `zvariant` | 5.15.1 | MIT |
| `zvariant_derive` | 5.15.1 | MIT |
| `zvariant_utils` | 4.2.0 | MIT |

</details>
