# Temas

Sistema de temas de `whatsapp-app`: cada tema es un archivo CSS con sus tokens y una entrada en el registro tipado. El estilo de cristal (`html[data-glass="satin" | "translucent" | "arctic"]` y `html[data-specular]`) es independiente del tema. En los temas de escritorio nativos, la intensidad usa las opacidades del tema para mantener sus límites de contraste; el estilo sigue ajustando los desenfoques y los reflejos.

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
| `grafito-oscuro` | Grafito oscuro | oscuro | escritorio | HUD, tinte 35 %, respaldo `#191c1f`. |
| `oled` | OLED | oscuro | escritorio | HUD, tinte 40 %, respaldo `#000000`. |
| `cristal-oscuro` | Cristal oscuro | oscuro | escritorio | Sidebar, tinte 32 %, respaldo `#0f1510`. |
| `cristal-puro` | Cristal puro | oscuro | escritorio | Popover, tinte 20 %, respaldo `#0a1018`. |
| `macos` | Liquid Glass macOS | oscuro | escritorio | Popover, tinte 25 %, respaldo `#0c1626`. |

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
- **macOS nativo**: `theme-init.js` añade `html.platform-macos` en Tauri/macOS. La ventana aplica el tinte del tema sobre el material nativo y los paneles locales oscuros protegen la legibilidad. `--theme-glass-dim` vale 1 en estos temas: no añade oscurecimiento por brillo.
- **Respaldo sin transparencia nativa**: Linux/WebKitGTK y el navegador de desarrollo no tienen `.platform-macos`; en ese caso `html[data-window-backdrop="desktop"]` pinta el respaldo sólido `--window-fallback` del tema (nunca queda un fondo blanco/negro roto) y los paneles de cristal se dibujan encima sin el oscurecimiento de macOS.
- **`prefers-reduced-transparency: reduce`**: los temas de escritorio dejan de usar el escritorio y pintan superficies opacas derivadas de `--window-fallback`, sin `backdrop-filter`.
- Los valores `--prism-base`/`--prism-image` siguen presentes en el contrato (ahora `transparent`/`none`) para que las pruebas de tokens y el resto del CSS no cambien.

### Temas con `backdrop: 'prism'`

Claro y Oscuro mantienen exactamente su `.prism-backdrop` con `--prism-base`/`--prism-image` y el ruido `::after`. No llevan atributo en su CSS (el valor por defecto y el de `theme-init.js` es `prism`).

### Material e intensidad del cristal (macOS)

En Ajustes → Apariencia, los temas de escritorio muestran un deslizador continuo de 0 a 100 (50 por defecto) y el selector avanzado de material. `glass-intensity` y `glass-material` se guardan por separado en `localStorage`; valores no válidos vuelven a 50 y al material predeterminado del tema. El inicio aplica la intensidad antes de pintar y el material al cargar CSS. El deslizador aplica en caliente un factor de 0,85 a 1,15 al alfa del tinte y a las opacidades de rail, lista, principal, flotantes, campos, tarjetas y burbujas. El selector solo afecta a temas de escritorio; `auto` sigue `--window-material`. En Linux/navegador se mantiene el respaldo sólido.

El IPC `set_window_material` acepta únicamente `under-window`, `under-page`, `sheet`, `titlebar`, `window-background`, `content-background`, `tooltip`, `full-screen-ui`, `menu`, `popover`, `sidebar` y `hud`; `none` sigue aceptado por compatibilidad y significa `under-window`. La webview local es la única autorizada. La vista nativa existente cambia de material en el hilo principal con `EffectState::Active`, sin retirarse. Claro, Oscuro y Sistema mantienen su material y comportamiento anteriores. La selección de valores por defecto sigue el criterio de macOS acordado para esta tarea; no se presenta como una medida de paso de color.

#### Intento de medición

Se situó una ventana propia con franjas blanca, negra, roja, verde, azul, cian, magenta y amarilla exactamente detrás de la app real y se capturó cada ventana con `screencapture -x -l`. La captura aislada de la app dio un único RGB para todas las franjas: no conservó el fondo y no permite medir transmisión, saturación ni desenfoque del material. Se eliminaron las capturas. La tabla siguiente registra solo ese resultado aislado, no un factor de paso ni una comparación visual válida:

| Material | RGB uniforme en captura aislada | Paso de color |
| :--- | :--- | :--- |
| Popover | 96, 97, 98 | No medible |
| Menu | 82, 82, 84 | No medible |
| Sidebar / Tooltip | 67, 68, 70 | No medible |
| HudWindow | 125, 126, 128 | No medible |
| UnderPageBackground | 20, 21, 22 | No medible |
| Sheet | 29, 30, 33 | No medible |
| Titlebar | 83, 83, 85 | No medible |
| WindowBackground / ContentBackground | 29, 30, 32 | No medible |
| FullScreenUI | 110, 111, 112 | No medible |
| UnderWindowBackground | No capturado en esta serie | No medible |

Queda pendiente validar visualmente los materiales con el escritorio real y el cambio de foco y movimiento de ventanas; el selector permite ajustar la elección en la app.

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
- `--window-tint`, `--window-tint-rgb` y `--window-tint-o`: color y alfa base coherentes entre sí; la intensidad modula el alfa en macOS. El contraste del texto se protege con paneles locales.
- `--window-backdrop: desktop` (y su par `--window-fallback: #rrggbb`) es el contrato para los temas transparentes sobre el escritorio; los temas con prisma pueden omitirlo. Se documenta en `_template.css` y se refleja en `backdrop` del registro y `html[data-window-backdrop]`.
- **Cristal propio opcional** (`--theme-glass-*`): si un mockup pide opacidades, tonos o desenfoques distintos del cristal global, el CSS del tema puede declarar `--theme-glass-<superficie>-c` y `--theme-glass-<superficie>-o` para `window`, `rail`, `panel`, `main`, `float`, `field`, `field-focus`, `menu`, `row`, `card`, `bubble-in`, `bubble-out`, `chip`, `chip-active` (más `chip-active-text`) y `button` (más `button-hover-o`, `theme-glass-button-o`), además de `--theme-glass-blur-window`, `--theme-glass-blur-float`, `--theme-glass-blur-menu` y `--theme-glass-dim`. `global.css` los lee con `var(--theme-glass-…, valor global)`; en macOS/escritorio las opacidades del tema se modulan por intensidad, mientras `data-glass` ajusta los desenfoques y `data-specular` los reflejos. `prefers-reduced-transparency` conserva el respaldo opaco. Los nombres con prefijo `--glass-` están reservados al cristal global: los archivos de tema solo pueden declarar `--glass-base` con ese prefijo (la prueba existente lo exige).

Radios, espaciado, tipografía y transiciones tampoco forman parte del contrato.

## Contraste del cristal

La prueba `tests/unit/window-tint.test.ts` compone fondos blanco, negro y saturados → material → tinte → panel local. A intensidad 50 usa un **factor de paso supuesto de 0,6** para el material (aproximación de atenuación, no medición nativa); exige ≥ 4,5:1 para texto y ≥ 3:1 para iconos. A intensidad 0 usa paso **1,0** (sin atenuación) y exige ≥ 3:1 para ambos. El blanco es el peor caso de estos fondos. No incluye reflejos ni todas las capas o estados, y no sustituye la comprobación visual con el escritorio real.

| Tema | Texto / icono a 50 | Texto / icono a 0 | Paneles | Flotantes / tarjetas | Burbuja entrante / saliente |
| :--- | ---: | ---: | ---: | ---: | ---: |
| Grafito oscuro | 8,55 / 8,55 | 3,82 / 3,82 | 47 % | 50 % | 51 / 60 % |
| OLED | 10,29 / 10,29 | 4,67 / 4,67 | 43 % | 48 % | 46 / 57 % |
| Cristal oscuro | 8,16 / 8,16 | 3,66 / 3,66 | 49 % | 52 % | 53 / 62 % |
| Cristal puro | 8,29 / 8,29 | 3,58 / 3,58 | 55 % | 55 % | 55 / 64 % |
| macOS | 8,14 / 8,14 | 3,55 / 3,55 | 52 % | 53 % | 53 / 62 % |

El tinte y los alfas se multiplican por 0,85–1,15 según el control existente; no cambian las claves ni los valores guardados. Los textos e iconos se han aclarado para mantener legibilidad. El cristal añade bisel degradado, brillo superior, sombras suaves, reflexión en controles y saturación con desenfoque limitado; no añade animaciones. La preferencia de transparencia reducida conserva superficies sólidas y elimina los filtros y reflejos interiores. Los valores son orientativos y requieren validar los materiales y el deslizador sobre el escritorio real de macOS.

## Añadir un tema paso a paso

1. **Crea el archivo** `src/styles/themes/<id>.css` copiando `_template.css` y sustituyendo `<id>` por un identificador en minúsculas (`kebab-case`). Usa el selector `html[data-theme="<id>"]` y define los 43 tokens del contrato. Si es un tema de escritorio, añade `--window-backdrop: desktop`, `--window-fallback`, `--prism-base: transparent` y `--prism-image: none`; si necesita cristal propio, declara los `--theme-glass-*` que correspondan. No toques `global.css` ni las variables `--glass-*` globales.
2. **Regístralo** en `src/scripts/themes.ts` (`THEMES`): `id`, `label`, `note`, `scheme` (`light` o `dark`), `backdrop` (`prism` o `desktop`), `swatches` (colores de vista previa de la tarjeta; usa colores reales del tema, p. ej. fondo, primario, contenedor y texto) y, solo si debe ser el elegido por «Sistema» para su esquema, `systemDefault: true`. `ThemeId`, `ThemePreference` y los helpers se amplían automáticamente.
3. **Actualiza las tablas de arranque** en `public/theme-init.js`: añade `"<id>": "light" | "dark"` en `THEME_SCHEMES` y `"<id>": "prism" | "desktop"` en `THEME_BACKDROPS` (y en `SYSTEM_THEME` si cambias el tema por defecto de «Sistema»). `tests/unit/themes.test.ts` y `tests/unit/themes-mockups.test.ts` verifican que coinciden con el registro.
4. **Comprueba el contraste AA** antes de dar el tema por bueno. Mide con una herramienta de contraste WCAG (por ejemplo WebAIM Contrast Checker o un script de luminancia relativa):
   - Texto normal: **≥ 4,5:1**; texto grande (≥ 24 px o ≥ 19 px en negrita) y componentes/iconos: **≥ 3:1**.
   - Pares obligatorios: cada `--color-on-X` sobre su `--color-X` y su `--color-X-container`; `--color-on-surface` y `--color-on-surface-variant` sobre `--color-surface`, `--color-surface-container*` y `--color-background`; `--color-outline` sobre superficies; `--color-read` y `--color-tick` sobre las burbujas (`--color-secondary-container` / `--glass-base`) y el fondo; `--color-error` / `--color-on-error`; texto de botones y chips (`--color-on-primary` sobre `--color-primary`, `--color-on-secondary-container` sobre `--color-secondary-container`).
   - En temas de escritorio, mide además el texto renderizado sobre fondos claros, oscuros y multicolores simulados detrás de la ventana transparente, y sobre el respaldo sólido; ajusta las opacidades de los paneles si hace falta.
5. **Vista previa y verificación**: con la app en marcha (`bun run tauri dev`, Astro en `http://localhost:4321`) o `bun run dev`, abre Ajustes → Apariencia y Cristal y elige el tema. Verifica `data-theme`, `data-scheme` y `data-window-backdrop` en `<html>`, que no hay parpadeo al recargar (lo aplica `theme-init.js`), que las tarjetas muestran swatches, `aria-pressed` y selección con teclado (Tab, flechas, Inicio/Fin, Intro/Espacio), y que el estilo de cristal (Satinado / Translúcido / Ártico) sigue funcionando igual.
6. **Pruebas y build**: `bun test tests/unit/themes.test.ts tests/unit/themes-mockups.test.ts tests/unit/theme.test.ts tests/unit/settings.test.ts`, `bun run check` y `bun run build`. Actualiza la documentación si cambia el contrato o el registro.

## Quitar o renombrar un tema

Elimina su archivo, su entrada del registro y sus filas en `theme-init.js`. Si un usuario tenía guardado ese id, `parseTheme` y `theme-init.js` vuelven a `light` sin romper la UI; `settings.ts` reescribe la preferencia guardada al arrancar.
