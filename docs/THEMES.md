# Temas

Sistema de temas de `whatsapp-app`: cada tema es un archivo CSS con sus tokens y una entrada en el registro tipado. El estilo de cristal (`html[data-glass="satin" | "translucent" | "arctic"]`, `html[data-specular]` y las opacidades/desenfoques globales) es independiente del tema y no se toca al añadir uno nuevo. Un tema puede aportar, opcionalmente, valores de cristal propios (`--theme-glass-*`, ver más abajo) para reproducir un mockup concreto sin romper esos selectores.

## Piezas

| Pieza | Ruta | Responsabilidad |
| :--- | :--- | :--- |
| Tokens de cada tema | `src/styles/themes/<id>.css` | Selector `html[data-theme="<id>"]` con todos los tokens del contrato y, si aplica, cristal propio y fondo de escritorio. |
| Plantilla | `src/styles/themes/_template.css` | Copia comentada del contrato para crear temas nuevos. |
| Registro | `src/scripts/themes.ts` | `id`, `label`, `note`, `scheme`, `backdrop`, `swatches` y helpers de lista, validación, resolución de «Sistema», esquema y fondo. |
| Arranque sin parpadeo | `public/theme-init.js` | Aplica `data-theme`, `data-scheme` y `data-window-backdrop` antes de pintar con tablas `id → scheme` e `id → backdrop` duplicadas del registro. |
| Entrada CSS | `src/styles/global.css` | Importa los temas, registra los tokens en Tailwind (`@theme static`), define `@custom-variant dark` según `data-scheme` y mantiene el cristal global, el fondo prisma y el modo escritorio. |
| Ajustes | `src/components/whatsapp/settings/SettingsAppearance.astro` + `src/scripts/settings.ts` | Genera las tarjetas desde el registro, con swatches, `aria-pressed` y navegación por teclado; «Sistema» es una opción aparte. |

## Temas incluidos

| id | Nombre en Ajustes | Esquema | Fondo | Cristal / notas |
| :--- | :--- | :--- | :--- | :--- |
| `light` | Claro | claro | prisma | Tema claro original; sin cambios. |
| `dark` | Oscuro | oscuro | prisma | Tema oscuro original; sin cambios. Es el tema de «Sistema» en oscuro. |
| `grafito-oscuro` | Grafito oscuro | oscuro | escritorio | Paneles negros translúcidos, controles y burbuja saliente de vidrio blanco, acentos verdes. Respaldo sólido `#191c1f`. |
| `oled` | OLED | oscuro | escritorio | Negro casi opaco (ventana 85 %, rail 95 %, panel 90 %, principal 95 %) con vidrio blanco muy tenue; sin oscurecimiento extra del escritorio. Respaldo `#000000`. |
| `cristal-oscuro` | Cristal oscuro | oscuro | escritorio | Superficies ahumadas (`surface-container-low`/`high`), cabecera y composer elevados y burbuja saliente verde esmeralda. Respaldo `#0f1510`. |
| `cristal-puro` | Cristal puro | oscuro | escritorio | Ultra transparente: ventana y panel principal sin tinte, rail/lista al 5 % blanco, cabecera/composer/burbujas al 10–15 %. Respaldo `#0a1018`. |
| `macos` | Liquid Glass macOS | oscuro | escritorio | Ventana al 10 % blanco, rail/lista al 20 % negro, principal transparente, cabecera/composer al 25 % negro y burbujas al 30–45 % negro. Respaldo `#0c1626`. |

Los cinco temas nuevos son oscuros, sin `systemDefault`, y se inspiran en los mockups `mockup/theme/chats_principales_*.html`. Todos parten de la paleta oscura de esos mockups (`#7bda9a`, `#2c4e36`, `#dfe4dc`, etc.); `--color-fondo`, contenedores, contornos e inversos son los mismos que en `dark.css`.

## Esquema claro/oscuro (`data-scheme`)

`<html>` lleva atributos coordinados:

- `data-theme="<id>"`: identificador del tema registrado.
- `data-scheme="light" | "dark"`: esquema del tema, declarado en el registro (`scheme`).
- `data-window-backdrop="prism" | "desktop"`: origen del fondo de ventana, declarado en el registro (`backdrop`).

Lo que depende de claro/oscuro usa `data-scheme`, nunca el id del tema:

- `@custom-variant dark` en `global.css`: `[data-scheme="dark"]`, así un tema oscuro nuevo activa las variantes `dark:` sin tocar CSS global.
- `color-scheme`: reglas `html[data-scheme="light"]` / `html[data-scheme="dark"]`.

`public/theme-init.js` y `src/scripts/settings.ts` aplican los tres atributos antes de pintar y al cambiar de preferencia. La ventana nativa (`set_window_theme`) solo entiende `light`, `dark` y `system`; el frontend envía el `scheme` del tema elegido (todos los temas nuevos envían `dark`) y conserva `system` cuando la preferencia es «Sistema».

## Fondo de ventana: prisma o escritorio

Cada tema declara en el registro si pinta su propio fondo prisma (`backdrop: 'prism'`, Claro y Oscuro) o si deja ver el escritorio (`backdrop: 'desktop'`, los cinco temas nuevos). El atributo `html[data-window-backdrop]` se aplica desde `theme-init.js` y `settings.ts`.

### Temas con `backdrop: 'desktop'`

- El CSS del tema declara `--window-backdrop: desktop`, `--window-fallback: <color sólido>`, `--prism-base: transparent` y `--prism-image: none`.
- `global.css` oculta por completo `.prism-backdrop` (también su `::after` de ruido): no se pinta ninguna imagen, mancha ni textura propia. El fondo es el escritorio o lo que haya detrás de la ventana.
- **macOS nativo**: `theme-init.js` añade `html.platform-macos` solo cuando hay runtime Tauri y UA de macOS. En ese caso `html`/`body` quedan transparentes y se ve el escritorio/vibrancy a través de los paneles de cristal; la ventana aplica además `blur(var(--glass-blur-window)) brightness(var(--theme-glass-dim, 1))` en `.glass-window` para oscurecer el material lo justo para que el texto claro cumpla AA tanto sobre un escritorio claro como oscuro (valores de `--theme-glass-dim`: `0.20` grafito, `1` OLED, `0.40` cristal oscuro, `0.15` cristal puro, `0.16` macOS).
- **Respaldo sin transparencia nativa**: Linux/WebKitGTK y el navegador de desarrollo no tienen `.platform-macos`; en ese caso `html[data-window-backdrop="desktop"]` pinta el respaldo sólido `--window-fallback` del tema (nunca queda un fondo blanco/negro roto) y los paneles de cristal se dibujan encima sin el oscurecimiento de macOS.
- **`prefers-reduced-transparency: reduce`**: los temas de escritorio dejan de usar el escritorio y pintan superficies opacas derivadas de `--window-fallback`, sin `backdrop-filter`.
- Los valores `--prism-base`/`--prism-image` siguen presentes en el contrato (ahora `transparent`/`none`) para que las pruebas de tokens y el resto del CSS no cambien.

### Temas con `backdrop: 'prism'`

Claro y Oscuro mantienen exactamente su `.prism-backdrop` con `--prism-base`/`--prism-image` y el ruido `::after`. No llevan atributo en su CSS (el valor por defecto y el de `theme-init.js` es `prism`).

### Nota para el material nativo (macOS)

El esquema viaja por `set_window_theme`; una vez cargado el CSS, `theme-init.js` lee `--window-material` y envía su valor por `set_window_material`, también al cambiar de tema. Rust autoriza solo la webview local y acepta una lista cerrada de materiales; `none` se conserva por compatibilidad y se interpreta como `under-window`, sin retirar el desenfoque. Cristal puro usa `under-page`; Cristal oscuro y macOS usan `sidebar`; Grafito y OLED usan `hud`; Claro, Oscuro y Sistema conservan `under-window`. La vista nativa permanece activa al perder el foco y su material se actualiza en el hilo principal sin retirarla. `--window-tint` aporta una capa estable sobre el material. Linux y el navegador conservan el fondo sólido.

## Preferencia y «Sistema»

`ThemePreference = ThemeId | 'system'` (se amplía solo al añadir entradas al registro). `parseTheme` valida el valor guardado en `localStorage` (`theme`): si el id ya no existe o no es válido, vuelve a `light` y `settings.ts` reescribe el valor guardado. `resolveTheme` / `resolveThemeAttributes` resuelven `system` a un tema registrado del esquema que pida `prefers-color-scheme` (`systemDefault: true`; si no hay, el primero de ese esquema). `themeBackdrop(id)` devuelve `desktop` o `prism` (y `prism` para ids desconocidos).

## Contrato de tokens

Un tema debe declarar en `html[data-theme="<id>"]` **todos** los tokens siguientes. Los valores de `light` y `dark` actuales viven en `themes/light.css` y `themes/dark.css`; `_template.css` contiene la lista completa comentada.

### Colores Material semánticos (38)

| Grupo | Tokens |
| :--- | :--- |
| Primario | `--color-primary`, `--color-on-primary`, `--color-primary-container`, `--color-on-primary-container` |
| Secundario | `--color-secondary`, `--color-on-secondary`, `--color-secondary-container`, `--color-on-secondary-container` |
| Terciario | `--color-tertiary`, `--color-on-tertiary`, `--color-tertiary-container`, `--color-on-tertiary-container` |
| Error | `--color-error`, `--color-on-error`, `--color-error-container`, `--color-on-error-container` |
| Fondo y superficie | `--color-background`, `--color-on-background`, `--color-surface`, `--color-surface-dim`, `--color-surface-bright`, `--color-surface-container-lowest`, `--color-surface-container-low`, `--color-surface-container`, `--color-surface-container-high`, `--color-surface-container-highest`, `--color-on-surface`, `--color-surface-variant`, `--color-on-surface-variant` |
| Contorno e inversos | `--color-outline`, `--color-outline-variant`, `--color-inverse-surface`, `--color-inverse-on-surface`, `--color-inverse-primary`, `--color-shadow`, `--color-scrim` |
| Estados de mensaje | `--color-read`, `--color-tick` |

### Fondo prisma (2)

- `--prism-base`: color de fondo de `.prism-backdrop` (`transparent` en temas de escritorio).
- `--prism-image`: degradados radiales (lista de `radial-gradient(...)`; `none` en temas de escritorio).

### Cristal y acento (3)

- `--glass-base`: color base de las superficies de cristal (normalmente `var(--color-surface-container-lowest)`; en los temas nuevos es un negro/azul oscuro coherente con su respaldo).
- `--color-glass-specular`: tono de reflejos y bordes especulares (claro/oscuro puede variar).
- `--wa-accent`: acento verde de WhatsApp.

Total: **43 tokens**. `--color-whatsapp-accent` es una constante global de marca en `@theme static` y no se define por tema.

### Tokens opcionales de fondo de escritorio y cristal por tema

- `--window-material`: material nativo permitido (por defecto `under-window`); `none` se interpreta como `under-window`.
- `--window-tint`: color con alfa para teñir el fondo macOS del tema de escritorio; debe conservar el contraste sobre escritorios claros y oscuros.
- `--window-backdrop: desktop` (y su par `--window-fallback: #rrggbb`) es el contrato para los temas transparentes sobre el escritorio; los temas con prisma pueden omitirlo. Se documenta en `_template.css` y se refleja en `backdrop` del registro y `html[data-window-backdrop]`.
- **Cristal propio opcional** (`--theme-glass-*`): si un mockup pide opacidades, tonos o desenfoques distintos del cristal global, el CSS del tema puede declarar `--theme-glass-<superficie>-c` y `--theme-glass-<superficie>-o` para `window`, `rail`, `panel`, `main`, `float`, `field`, `field-focus`, `menu`, `row`, `card`, `bubble-in`, `bubble-out`, `chip`, `chip-active` (más `chip-active-text`) y `button` (más `button-hover-o`, `theme-glass-button-o`), además de `--theme-glass-blur-window`, `--theme-glass-blur-float`, `--theme-glass-blur-menu` y `--theme-glass-dim`. `global.css` los lee con `var(--theme-glass-…, valor global)`; el selector global `data-glass` (`satin`/`translucent`/`arctic`), `data-specular` y `prefers-reduced-transparency` siguen teniendo prioridad. Los nombres con prefijo `--glass-` están reservados al cristal global: los archivos de tema solo pueden declarar `--glass-base` con ese prefijo (la prueba existente lo exige).

Radios, espaciado, tipografía y transiciones tampoco forman parte del contrato.

## Contraste y desviaciones de los temas nuevos

Medido con luminancia relativa WCAG 2.x:

- Pares semánticos de los 5 temas: `on-X`/`X`, `on-X-container`/`X-container`, `on-surface` y `on-surface-variant` sobre todas las superficies, `on-background`/`background`, inversos, error y `on-error` ≥ 4,5:1 (mínimo 4,54:1 en `on-secondary-container`/`secondary-container` de `cristal-oscuro`). `outline` sobre `surface-container-highest` da 3,90:1 (≥ 3:1 para contornos/iconos); es el mismo valor heredado de la paleta de `dark.css`.
- Ticks/leído: `--color-tick` = `#7bda9a` en todos (el color de `done_all` de los mockups); `--color-read` = `#aeffc4` en `cristal-puro` y `macos` (el tick claro de sus burbujas salientes) y `#7bda9a` en el resto. Contraste mínimo sobre burbuja/contenedor: 5,48:1 sobre `secondary-container` y 10,05–17,90:1 sobre `--glass-base`; en la UI renderizada los ticks miden entre 5,31:1 y 12,95:1.
- **Desviación deliberada**: en `grafito-oscuro`, `oled`, `cristal-puro` y `macos` la burbuja saliente es de vidrio blanco/negro y el texto de hora/estado usa `on-secondary-container`. Con el `#99bea0` literal del mockup, la hora sobre la burbuja blanca de grafito daba 4,40:1 (< 4,5); se subió ese token a `#c6dcc9` (≥ 6,2:1 en la UI) manteniendo el resto de la paleta. `cristal-oscuro` conserva `#99bea0` (4,55:1) porque usa la burbuja verde del mockup.
- Legibilidad sobre escritorio: auditoría automática con Playwright/Chrome headless de 99 elementos de texto y estados (Chats + Ajustes, 1200×800) en cada tema nuevo y en cuatro escenarios —respaldo sólido sin transparencia, escritorio blanco, negro y degradado multicolor—: **0 fallos AA**, mínimo 4,54:1 en todos los escenarios (en macOS simulado se añade `platform-macos` y un fondo CSS detrás de la página transparente).
- **Fidelidad de mockups**: `cristal-oscuro` y `oled` sí cargan su PNG incrustado y se usaron para muestrear colores; los otros tres mockups referencian imágenes remotas de `lh3.googleusercontent.com` que redirigen a inicio de sesión de Google en Chrome headless, por lo que su captura sale sin wallpaper y el diseño de paneles/cristal se toma de las clases `bg-*`/`backdrop-*` del HTML. Al ser todos temas de escritorio, el fondo real es el escritorio del usuario y no se incrusta ninguna imagen.

## Verificación manual pendiente en la app real (`bun run tauri dev`)

En la app macOS real se probaron Cristal puro (`none`), macOS (`sidebar`) y Grafito (`hud`) sobre un patrón multicolor: los tres dejan pasar color, aunque los materiales y el filtro de brillo lo atenúan. Con la misma franja blanca se midieron RGB 50/50/50 (Cristal puro), 47/49/50 (macOS), 27/28/28 (Grafito) y 13/13/14 con el material anterior under-window en Cristal puro; estas cifras incluyen el CSS de cada tema y no son una medida aislada del material. En Cristal puro, muestras del fondo claro detrás de la superficie y de una tarjeta dieron RGB (50,50,50) y (74,75,75); con el texto secundario #becabd el contraste calculado es 7,55:1 y 5,16:1. Sobre un fondo oscuro muestreado (1,5,14) es 12,02:1. Son muestras puntuales, no una auditoría completa de todos los estados.

Pendiente de verificación adicional:

1. Con macOS real, confirmar que cada tema deja ver el escritorio sin prisma ni ruido y que el material elegido corresponde al token del tema.
2. Probar con un escritorio/fondo claro y otro oscuro: el texto debe seguir legible; si el material nativo se ve demasiado oscuro o claro, ajustar `--theme-glass-dim` del tema o el material desde la tarea nativa.
3. Confirmar que Claro/Oscuro mantienen su fondo prisma y que al cambiar de tema y recargar se conserva el tema elegido.
4. En Linux/WebKitGTK o navegador, confirmar que se ve el respaldo sólido del tema y no un fondo roto.

## Añadir un tema paso a paso

1. **Crea el archivo** `src/styles/themes/<id>.css` copiando `_template.css` y sustituyendo `<id>` por un identificador en minúsculas (`kebab-case`). Usa el selector `html[data-theme="<id>"]` y define los 43 tokens del contrato. Si es un tema de escritorio, añade `--window-backdrop: desktop`, `--window-fallback`, `--prism-base: transparent` y `--prism-image: none`; si necesita cristal propio, declara los `--theme-glass-*` que correspondan. No toques `global.css` ni las variables `--glass-*` globales.
2. **Regístralo** en `src/scripts/themes.ts` (`THEMES`): `id`, `label`, `note`, `scheme` (`light` o `dark`), `backdrop` (`prism` o `desktop`), `swatches` (colores de vista previa de la tarjeta; usa colores reales del tema, p. ej. fondo, primario, contenedor y texto) y, solo si debe ser el elegido por «Sistema» para su esquema, `systemDefault: true`. `ThemeId`, `ThemePreference` y los helpers se amplían automáticamente.
3. **Actualiza las tablas de arranque** en `public/theme-init.js`: añade `"<id>": "light" | "dark"` en `THEME_SCHEMES` y `"<id>": "prism" | "desktop"` en `THEME_BACKDROPS` (y en `SYSTEM_THEME` si cambias el tema por defecto de «Sistema»). `tests/unit/themes.test.ts` y `tests/unit/themes-mockups.test.ts` verifican que coinciden con el registro.
4. **Comprueba el contraste AA** antes de dar el tema por bueno. Mide con una herramienta de contraste WCAG (por ejemplo WebAIM Contrast Checker o un script de luminancia relativa):
   - Texto normal: **≥ 4,5:1**; texto grande (≥ 24 px o ≥ 19 px en negrita) y componentes/iconos: **≥ 3:1**.
   - Pares obligatorios: cada `--color-on-X` sobre su `--color-X` y su `--color-X-container`; `--color-on-surface` y `--color-on-surface-variant` sobre `--color-surface`, `--color-surface-container*` y `--color-background`; `--color-outline` sobre superficies; `--color-read` y `--color-tick` sobre las burbujas (`--color-secondary-container` / `--glass-base`) y el fondo; `--color-error` / `--color-on-error`; texto de botones y chips (`--color-on-primary` sobre `--color-primary`, `--color-on-secondary-container` sobre `--color-secondary-container`).
   - En temas de escritorio, mide además el texto renderizado sobre fondos claros, oscuros y multicolores simulados detrás de la ventana transparente, y sobre el respaldo sólido; ajusta `--theme-glass-dim` u opacidades si hace falta.
5. **Vista previa y verificación**: con la app en marcha (`bun run tauri dev`, Astro en `http://localhost:4321`) o `bun run dev`, abre Ajustes → Apariencia y Cristal y elige el tema. Verifica `data-theme`, `data-scheme` y `data-window-backdrop` en `<html>`, que no hay parpadeo al recargar (lo aplica `theme-init.js`), que las tarjetas muestran swatches, `aria-pressed` y selección con teclado (Tab, flechas, Inicio/Fin, Intro/Espacio), y que el estilo de cristal (Satinado / Translúcido / Ártico) sigue funcionando igual.
6. **Pruebas y build**: `bun test tests/unit/themes.test.ts tests/unit/themes-mockups.test.ts tests/unit/theme.test.ts tests/unit/settings.test.ts`, `bun run check` y `bun run build`. Actualiza la documentación si cambia el contrato o el registro.

## Quitar o renombrar un tema

Elimina su archivo, su entrada del registro y sus filas en `theme-init.js`. Si un usuario tenía guardado ese id, `parseTheme` y `theme-init.js` vuelven a `light` sin romper la UI; `settings.ts` reescribe la preferencia guardada al arrancar.
