# Temas

Sistema de temas de `whatsapp-app`: cada tema es un archivo CSS con sus tokens y una entrada en el registro tipado. El estilo de cristal (`html[data-glass="satin" | "translucent" | "arctic"]` y `html[data-specular]`) es independiente del tema. En los temas de escritorio, la transparencia controla las capas y el estilo sigue ajustando los desenfoques y reflejos.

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
- **macOS nativo**: `theme-init.js` añade `html.platform-macos` en Tauri/macOS. La ventana aplica el tinte del tema sobre el material nativo; las columnas no pintan superficies propias y los bloques protegen la legibilidad. `--theme-glass-dim` vale 1 en estos temas: no añade oscurecimiento por brillo.
- **Respaldo sin transparencia nativa**: Linux/WebKitGTK y el navegador de desarrollo no tienen `.platform-macos`; en ese caso `html[data-window-backdrop="desktop"]` pinta el respaldo sólido `--window-fallback` del tema (nunca queda un fondo blanco/negro roto) y los paneles de cristal se dibujan encima sin el oscurecimiento de macOS.
- **`prefers-reduced-transparency: reduce`**: los temas de escritorio dejan de usar el escritorio y pintan superficies opacas derivadas de `--window-fallback`, sin `backdrop-filter`.
- Los valores `--prism-base`/`--prism-image` siguen presentes en el contrato (ahora `transparent`/`none`) para que las pruebas de tokens y el resto del CSS no cambien.

### Temas con `backdrop: 'prism'`

Claro y Oscuro mantienen exactamente su `.prism-backdrop` con `--prism-base`/`--prism-image` y el ruido `::after`. No llevan atributo en su CSS (el valor por defecto y el de `theme-init.js` es `prism`).

### Transparencia y material del cristal

En Ajustes → Apariencia, los temas de escritorio muestran un deslizador de 0 a 100. Sin una preferencia guardada, Cristal puro usa 80 y los demás temas de escritorio 60; `--theme-glass-transparency-default` define el valor opcional del tema. Al cambiar de tema se actualiza el control hasta que el usuario lo mueve; entonces se guarda `glass-transparency` y se respeta en todos los temas. Si existe la antigua intensidad, se migra invirtiendo su sentido. `theme-init.js` restaura los valores guardados y el estilo antes del primer pintado.

El **fondo único** en `src/styles/desktop-glass.css` aplica el velo oscuro y el tinte una sola vez en la ventana, con rail, lista y conversación transparentes para compartir exactamente el mismo fondo. Al valor predeterminado de Cristal puro, el tinte es 8 %, el panel 15 % y los bloques 5–7,5 %. Los otros temas parten de tinte 45 %, panel 35 % y bloques 10–15 %. La opacidad disminuye continuamente hasta cero al 100; los bloques conservan sus bordes y no agregan filtros anidados.

El estilo de ventana modifica la transparencia efectiva sin cambiar el valor guardado ni el indicador: Satinado resta hasta 12 puntos y usa desenfoque de hasta 26 px; Translúcido es neutro y usa hasta 17 px; Ártico suma hasta 12 puntos, aclara el tinte, aumenta la saturación hasta 160 % y destaca el divisor. Los ajustes de estilo y el filtro de ventana se atenúan hasta desaparecer al 100 %, cuando solo queda el material nativo. El resultado se limita a 0–100. Claro, Oscuro y Sistema mantienen sus estilos anteriores. `prefers-reduced-transparency` usa superficies opacas y desactiva el filtro.

Las cabeceras y barras (`.glass-bar`) y las superficies translúcidas reutilizables (`.glass-tint`) siguen la misma receta y el mismo deslizador; en los temas de escritorio el relleno llega a alfa 0 al 100 sin `backdrop-filter` anidado. «Transparencia extrema» es un interruptor opcional junto al deslizador (apagado por defecto, guardado en `glass-extreme`, aplicado al instante y restaurado antes de pintar por `theme-init.js`, solo visible en los cinco temas de escritorio): al acercarse a 100 reduce además borde, brillo interior, reflejo especular y sombras de los bloques a un mínimo, conservando el halo del texto.

El contraste conservador modelado sobre un escritorio blanco atenuado al 60 % no garantiza AA para el predeterminado de Cristal puro (mínimo 3,00:1 en Translúcido y 2,61:1 en Ártico), ni para Ártico en los demás temas (mínimo 3,34:1). Un halo oscuro ayuda a la legibilidad, pero no sustituye el contraste AA y el aviso de transparencia permanece visible; el resultado real depende del escritorio y del material nativo.

El selector `glass-material` se guarda aparte: `auto` usa el material del tema y `none` desactiva el material nativo. Cambiar transparencia no cambia el material. Linux y el navegador conservan el respaldo sólido de ventana porque no usan material nativo de macOS.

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

- `--window-material`: material nativo permitido (por defecto `under-window`); `none` oculta la vista de efecto nativo sin eliminarla; otro material la vuelve a mostrar.
- `--window-tint`, `--window-tint-rgb` y `--window-tint-o`: color y alfa base coherentes entre sí; la transparencia controla el tinte efectivo en macOS. El contraste del texto se protege con los bloques locales.
- `--window-backdrop: desktop` (y su par `--window-fallback: #rrggbb`) es el contrato para los temas transparentes sobre el escritorio; los temas con prisma pueden omitirlo. Se documenta en `_template.css` y se refleja en `backdrop` del registro y `html[data-window-backdrop]`.
- **Cristal propio opcional** (`--theme-glass-*`): si un mockup pide opacidades, tonos o desenfoques distintos del cristal global, el CSS del tema puede declarar `--theme-glass-<superficie>-c` y `--theme-glass-<superficie>-o` para `window`, `rail`, `panel`, `main`, `float`, `field`, `field-focus`, `menu`, `row`, `card`, `bubble-in`, `bubble-out`, `chip`, `chip-active` (más `chip-active-text`) y `button` (más `button-hover-o`, `theme-glass-button-o`), además de `--theme-glass-blur-window`, `--theme-glass-blur-float`, `--theme-glass-blur-menu` y `--theme-glass-dim`. `global.css` los lee con `var(--theme-glass-…, valor global)`; en temas de escritorio `desktop-glass.css` sustituye las opacidades de bloque por la receta de transparencia, mientras `data-glass` modifica transparencia efectiva, tinte y desenfoque y `data-specular` los reflejos. `prefers-reduced-transparency` conserva el respaldo opaco. Los nombres con prefijo `--glass-` están reservados al cristal global: los archivos de tema solo pueden declarar `--glass-base` con ese prefijo (la prueba existente lo exige).

Radios, espaciado y transiciones tampoco forman parte del contrato. La tipografía es una única familia del sistema (`--font-app`) con alias hacia ella en `global.css` (ver «Tipografía» en [`ARCHITECTURE.md`](./ARCHITECTURE.md)); un tema no debe declarar fuentes.

## Contraste del cristal

La prueba `tests/unit/window-tint.test.ts` modela escritorio blanco → material (paso supuesto 0,6) → tinte → panel → velo → reflejo. Para los cinco temas y todos los pasos hasta 60 exige ≥ 4,5:1 para texto y ≥ 3:1 para iconos, y verifica monotonía y extremos. Es un modelo, no una medición del material nativo; por encima de 60 la legibilidad depende del escritorio y la interfaz lo advierte.

El modelo incluye un botón de cristal sobre un flotante y un reflejo máximo del 2 %. El material y los resultados reales requieren comprobación visual sobre el escritorio de macOS.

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

En macOS, la transparencia efectiva también modula el material nativo: hasta 25 % su alpha es 1; desde ahí baja linealmente hasta 0 en 100 %. La transparencia efectiva aplica el desplazamiento del estilo (−12, 0 o +12 puntos), atenuado cerca de 100 %, igual que el CSS. Los temas Claro, Oscuro y Sistema mantienen alpha 1. El contraste depende del escritorio visible.
