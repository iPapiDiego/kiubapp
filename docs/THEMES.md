# Temas

Sistema de temas de `whatsapp-app`: cada tema es un archivo CSS con sus tokens y una entrada en el registro tipado. El cristal (`html[data-glass="satin" | "translucent" | "arctic"]`, `html[data-glass-extreme]`, la transparencia y el material) se guarda **por tema** y se aplica en caliente al cambiar de tema; los reflejos especulares (`html[data-specular]`) siguen siendo globales. En los temas de escritorio, la transparencia controla las capas y el estilo sigue ajustando los desenfoques y reflejos.

## Piezas

| Pieza | Ruta | Responsabilidad |
| :--- | :--- | :--- |
| Tokens de cada tema | `src/styles/themes/<id>.css` | Selector `html[data-theme="<id>"]` con todos los tokens del contrato y, si aplica, cristal propio y fondo de escritorio. |
| Plantilla | `src/styles/themes/_template.css` | Copia comentada del contrato para crear temas nuevos. |
| Registro | `src/scripts/themes.ts` | `id`, `label`, `note`, `scheme`, `backdrop`, `swatches` y helpers de lista, validación, resolución de «Sistema», esquema y fondo. |
| Arranque sin parpadeo | `public/theme-init.js` | Aplica `data-theme`, `data-scheme`, `data-window-backdrop` y las preferencias de cristal del tema activo (`data-glass`, `data-glass-extreme`, `--glass-transparency`, material) antes de pintar con tablas `id → scheme` e `id → backdrop` duplicadas del registro; migra las antiguas preferencias globales al tema efectivo y serializa los IPC nativos. |
| Preferencias de cristal | `src/scripts/glass-preferences.ts` | Valida, migra y guarda estilo, transparencia, transparencia extrema y material por tema en `localStorage` (`glass-themes`); resuelve los valores por defecto del mockup de cada tema y aplica controles/atributos en caliente. |
| Entrada CSS | `src/styles/global.css` | Importa los temas, registra los tokens en Tailwind (`@theme static`), define `@custom-variant dark` según `data-scheme` y mantiene el cristal global, el fondo prisma y el modo escritorio. |
| Ajustes | `src/components/whatsapp/settings/SettingsAppearance.astro` + `src/scripts/settings.ts` | Genera las tarjetas desde el registro, con swatches, `aria-pressed` y navegación por teclado; «Sistema» es una opción aparte. Incluye el botón «Restablecer este tema» y sincroniza los cuatro controles de cristal al cambiar de tema. |

## Temas incluidos

| id | Nombre en Ajustes | Esquema | Fondo | Cristal / notas |
| :--- | :--- | :--- | :--- | :--- |
| `light` | Claro | claro | prisma | Tema claro original; sin cambios. |
| `dark` | Oscuro | oscuro | prisma | Tema oscuro original; sin cambios. Es el tema de «Sistema» en oscuro. |
| `grafito-oscuro` | Grafito oscuro | oscuro | escritorio | HUD, tinte 25 %, ventana negra 25 %, respaldo `#191c1f`; fiel al mockup. |
| `oled` | OLED | oscuro | escritorio | HUD, tinte 40 %, ventana negra 85 %, respaldo `#000000`; fiel al mockup. |
| `cristal-oscuro` | Cristal oscuro | oscuro | escritorio | Sidebar, tinte CSS 0 %, ventana `#181d18` 50 %, respaldo `#0f1510`; fiel al mockup. |
| `cristal-puro` | Cristal puro | oscuro | escritorio | Popover, tinte CSS 0 %, ventana transparente, respaldo `#0a1018`; fiel al mockup. |
| `macos` | Liquid Glass macOS | oscuro | escritorio | Popover, tinte 25 %, ventana blanca 10 % (19 % en respaldo web), respaldo `#0c1626`; fiel al mockup. |

Los cinco temas nuevos son oscuros, sin `systemDefault`, y se inspiran en los mockups `mockup/theme/chats_principales_*.html`. Todos parten de la paleta oscura de esos mockups (`#7bda9a`, `#2c4e36`, `#dfe4dc`, etc.); `--color-fondo`, contenedores, contornos e inversos son los mismos que en `dark.css`.

Los cinco temas de escritorio con mockup propio usan **Transparencia 60 por defecto** (`--theme-glass-transparency-default: 0.6`): a 60 `--desktop-fade = 1` y `--desktop-dense = 0`, el punto en que sus rellenos coinciden con el mockup. Los valores finales, desviaciones y avisos de contraste están en «Fidelidad al mockup de los cinco temas».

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
- **macOS nativo**: `theme-init.js` añade `html.platform-macos` en Tauri/macOS. La ventana aplica el tinte del tema sobre el material nativo; cada tema pinta rail/lista (y conversación en OLED, Cristal oscuro y Grafito oscuro) con los valores de su mockup y los bloques protegen la legibilidad. `--theme-glass-dim` vale 1 en estos temas: no añade oscurecimiento por brillo.
- **Respaldo sin transparencia nativa**: Linux/WebKitGTK y el navegador de desarrollo no tienen `.platform-macos`; en ese caso `html[data-window-backdrop="desktop"]` pinta el respaldo sólido `--window-fallback` del tema (nunca queda un fondo blanco/negro roto) y los paneles de cristal se dibujan encima sin el oscurecimiento de macOS.
- **`prefers-reduced-transparency: reduce`**: los temas de escritorio dejan de usar el escritorio y pintan superficies opacas derivadas de `--window-fallback`, sin `backdrop-filter`.
- Los valores `--prism-base`/`--prism-image` siguen presentes en el contrato (ahora `transparent`/`none`) para que las pruebas de tokens y el resto del CSS no cambien.

### Temas con `backdrop: 'prism'`

Claro y Oscuro mantienen exactamente su `.prism-backdrop` con `--prism-base`/`--prism-image` y el ruido `::after`. No llevan atributo en su CSS (el valor por defecto y el de `theme-init.js` es `prism`).

### Transparencia y material del cristal

En Ajustes → Apariencia, **Estilo de ventana**, **Transparencia** (0–100), **Transparencia extrema** y **Material del cristal** se guardan por tema en `localStorage` bajo `glass-themes` (mapa JSON `id de tema → { style?, transparency?, extreme?, material? }`; los campos ausentes usan el mockup del tema). Un tema sin valores guardados usa **Translúcido** (neutro), la transparencia de `--theme-glass-transparency-default` (60 en los cinco temas ajustados a mockup; es el punto del modelo `--desktop-fade = 1`, `--desktop-dense = 0` donde sus rellenos coinciden con el mockup, y en Cristal puro los `--desktop-block-o` coinciden 1:1 con las opacidades Tailwind 5, 10, 15 y 20 %), **Transparencia extrema apagada** y el material de `--window-material` del tema. Lo que se ajusta en un tema se recuerda solo para ese tema; al cambiarlo en caliente se actualizan los controles (selección, porcentaje, interruptor, desplegable y la insignia «Cristal …»), `data-glass`, `data-glass-extreme`, la variable `--glass-transparency` (solo si hay valor guardado; si no, manda el CSS del tema) y la llamada nativa de material + transparencia. Con «Sistema» se usa el tema efectivo y su preferencia. Claro y Oscuro ocultan Transparencia/Extrema/Material como antes, pero el Estilo de ventana también es por tema.

**Migración:** al arrancar, las antiguas claves globales (`glass`, `glass-transparency`, `glass-intensity`, `glass-material`, `glass-extreme`) se validan campo a campo y se asignan **solo al tema efectivo activo en ese momento** (resolviendo «Sistema» con `prefers-color-scheme`); los demás temas arrancan con sus valores por defecto. Los valores inválidos se descartan sin romper los válidos y las claves antiguas se eliminan tras migrar; la antigua intensidad se convierte invirtiendo su sentido. `theme-init.js` restaura los valores del tema antes del primer pintado. El botón **«Restablecer este tema»** de la tarjeta «Estilo de ventana» borra la entrada del tema activo y vuelve a sus valores de mockup, aplicándolos también en caliente.

El **modelo común** de `src/styles/desktop-glass.css` emplea una sola capa oscura en la ventana y deja rail, lista y conversación transparentes; sobre esa base, cada uno de los cinco temas con mockup propio sobreescribe los fondos de rail/lista (y de la conversación en OLED, Cristal oscuro y Grafito oscuro) con los valores finales de su mockup (ver la tabla de «Fidelidad al mockup de los cinco temas»). En Translúcido el alfa común de ventana es 90 %, 69,4 %, 30 %, 10,8 % y 0 % para 0, 25, 60, 83 y 100 respectivamente. La curva es continua y monótona. El velo de los bloques usa el color oscuro de base; Ártico aclara intencionalmente la capa de ventana. El desenfoque de la ventana es nativo en macOS, sin filtro CSS de ventana ni filtros en listas o burbujas.

Satinado resta hasta 12 puntos y Ártico suma hasta 12 puntos a la transparencia efectiva sin modificar el valor guardado; ambos desplazamientos se atenúan hasta desaparecer al 100 %. El material nativo sigue esa misma transparencia efectiva. Claro, Oscuro y Sistema conservan sus estilos. `prefers-reduced-transparency` usa superficies opacas y desactiva el filtro.

Los menús y diálogos flotantes usan un fondo oscuro al 78 % y desenfoque de 20 px, con borde y halo; se mantienen legibles aunque el deslizador llegue al 100 %. Las burbujas conservan un relleno oscuro mínimo de 7 % y un halo de texto cuando Transparencia extrema está apagada. Con Transparencia extrema activada, bordes, reflejos y sombras se atenúan al acercarse a 100. Los botones principales de enviar y reproducir y los contadores de no leídos conservan su color sólido como acentos.

**Contraste del modelo conservador:** el modelo de `tests/unit/window-tint.test.ts` no mide el material nativo. En Satinado/Translúcido exige ≥4,5:1 y en Ártico >2,5:1 a todos los temas, salvo las excepciones acotadas por orden de Diego (fidelidad al mockup): Cristal puro (sin AA; mínimos 1,50 / 1,00 / 1,00) y Cristal oscuro (suelos fijados en los valores medidos 4,36 / 3,02 / 2,13 para que no empeoren sin avisar). Ver «Fidelidad al mockup de los cinco temas». El halo no sustituye el contraste WCAG y el resultado real depende del escritorio y del material nativo; por encima del 60 % rige el aviso del deslizador.

### Fidelidad al mockup de los cinco temas

Cada mockup es la especificación exacta de su tema. Los valores se aplican con reglas limitadas a `html[data-window-backdrop='desktop'][data-theme='<id>']`, sin afectar al resto de temas ni a Claro/Oscuro/Sistema (salvo la nota de selectores de Grafito oscuro). Los mapas bloque a bloque están en `.pipeline/logs/*-mapa.md` (fuera de git).

| Tema | Ventana a 60 | Rail / lista / conversación a 60 | Tinte CSS | Respaldo · material | Contraste modelado mínimo (Satinado / Translúcido / Ártico) |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `cristal-puro` | transparente (blur 12 px en respaldo) | blanco 5 % / blanco 5 % / 0 % | 0 % | `#0a1018` · `popover` | 1,50 / 1,00 / 1,00 — sin AA (fidelidad) |
| `macos` | blanca 10 % (19 % en respaldo web sin macOS), blur 40 px solo en respaldo | negro 20 % / negro 20 % / 0 % | 25 % | `#0c1626` · `popover` | 9,41 / 5,96 / 3,90 — cumple |
| `oled` | negra 85 %, blur 40 px solo en respaldo | negro 95 % / negro 90 % / negro 95 % | 40 % | `#000000` · `hud` | 9,41 / 5,96 / 3,90 — cumple |
| `cristal-oscuro` | `#181d18` 50 %, blur 40 px solo en respaldo; blur 12 px en conversación | `#181d18` 45 % / `#181d18` 50 % / `#181d18` 30 % | 0 % | `#0f1510` · `sidebar` | 4,36 / 3,02 / 2,13 — bajo AA (fidelidad) |
| `grafito-oscuro` | negra 25 %, blur 40 px solo en respaldo | negro 40 % / negro 40 % / negro 32,5 % | 25 % | `#191c1f` · `hud` | 8,21 / 5,20 / 3,41 — cumple |

- **Valor por defecto 60**: los cinco declaran `--theme-glass-transparency-default: 0.6`. A 60 `--desktop-fade = 1` y `--desktop-dense = 0`; por encima de 60 los velos se desvanecen proporcionalmente hasta 0 en 100 y por debajo se vuelven más opacos (hasta 90 %; Cristal puro oscurece la ventana y vira sus velos a la base oscura). Satinado (−12) y Ártico (+12) siguen desplazando la transparencia efectiva. Los rellenos de la tabla son los del modelo propio de cada tema; los bloques (cabecera, campos, chips, botones, fila activa, burbujas, cita, reacción, voz y composer) usan sus alfas Tailwind y colores exactos del mockup (p. ej. en OLED: negros 85–95 % en superficies y velos blancos 5/10/15/20 %; en Grafito oscuro, rellenos equivalentes al compuesto renderizado: riel/lista 40 %, conversación 32,5 %, bloques oscuros 32,5/37/59,5 % y grises equivalentes para blancos).
- **Desviaciones compartidas** (rendimiento WebKit y decisión de Diego): (1) sin `backdrop-filter` anidados en rail, lista, campos, botones, chips, cabecera, composer ni burbujas; el mockup usa `blur(12/24/40 px)` y se aproxima con relleno + borde + sombra. Solo se conserva `blur(40 px)` en `.glass-window` como respaldo sin macOS (con `.platform-macos` manda el material nativo) y, en Cristal oscuro, `blur(12 px)` en la columna de conversación. (2) Fuente del sistema en los cinco temas por decisión de Diego (el mockup usa Instrument Sans, Alata y Red Hat Mono; puede variar anchos y alturas de texto); solo se ajustan pesos como `headline-lg` a 400. (3) Los tres puntos de ventana del mockup son los controles nativos en macOS; en el respaldo web se dibujan con CSS. (4) Fotos, avatares y contenido de demo son de la app, no tokens de tema.
- **Contraste (avisos)**: `tests/unit/window-tint.test.ts` registra las dos excepciones acotadas de fidelidad: `cristal-puro` no alcanza AA (texto blanco sobre velos blancos, 1,50/1,00/1,00) y `cristal-oscuro` queda en 4,36/3,02/2,13 con suelos fijados en los valores medidos para que no empeoren sin avisar; el resto de temas cumple los umbrales del modelo. En `cristal-oscuro` los pares semánticos reales sobre sus superficies oscuras sí cumplen AA (`on-surface #dfe4dc` 9,55–14,98:1; `on-surface-variant #becabd` 7,27–11,39:1; `read/tick #7bda9a` ≥5,48:1). El resultado real depende del escritorio visible y del material nativo; por encima de 60 rige el aviso del deslizador.
- **Nota de Grafito oscuro**: sus fondos de rail/lista/conversación y su regla de `prefers-reduced-transparency` usan selectores `html[data-theme='grafito-oscuro']:root:root:root:root #app-shell …` (sin `data-window-backdrop`) para vencer por especificidad a `desktop-glass.css`. La prueba de contenedores solo evalúa selectores con `data-window-backdrop` y `desktop`, por lo que esas reglas quedan fuera de su comprobación (ver informe de la tarea AE); el resto de selectores del tema sí se evalúan.

#### Cristal puro: detalle

El mockup `chats_principales_cristal_puro_ultra_transparente_whatsapp_liquid_glass.html` es la especificación exacta de este tema. Sus valores se aplican con reglas limitadas a `html[data-window-backdrop='desktop'][data-theme='cristal-puro']` en `src/styles/themes/cristal-puro.css`, sin tocar el resto de temas ni Claro/Oscuro/Sistema. El mapa bloque a bloque con archivo y línea está en `.pipeline/logs/cristal-puro-mapa.md` (fuera de git).

- **Ventana**: transparente (`background-color` alfa 0 en el valor por defecto), `backdrop-filter: blur(12px)` (en macOS el desenfoque es el material nativo `popover`, controlado por Rust y por el deslizador; el CSS no añade filtro), borde `1px solid rgb(255 255 255 / 0.15)`, radio 28 px, `shadow-2xl` (`0 25px 50px -12px rgb(0 0 0 / 0.25)`), sin tinte CSS (`--window-tint-o: 0%`).
- **Rail y lista**: `background-color: rgb(255 255 255 / 0.05)`, borde derecho `rgb(255 255 255 / 0.10)`, padding original. Se omite `backdrop-filter: blur(16px)` del mockup por rendimiento WebKit (regla de no añadir filtros en listas ni anidados) y se aproxima con relleno + borde.
- **Bloques**: todos usan relleno blanco con el alfa Tailwind exacto del mockup y sombras Tailwind (`sm`, `md`, `lg`, `xl`): campos/botones/flotantes 10 %, chips 10 % (activo 20 %), fila activa 15 %, burbuja entrante 10 %, saliente 15 %, nota de voz/cita 10 %, reacción negra al 55 %. Bordes: 10 % en campos, burbuja entrante, fila activa y pastillas; 15 % en cabecera, composer y burbuja saliente; chips y botones sin borde. Se desactivan el bisel especular (`::before`), el degradado de reflejo y el `text-shadow` globales para igualar el mockup. Fuente: se mantiene la del sistema por decisión de Diego (el mockup usa Instrument Sans/Alata); el grosor de `headline-lg` se ajusta a 400.
- **Deslizador**: valor por defecto **60** (antes 80 «a ojo»). A 60 la ventana es transparente y cada bloque tiene exactamente el alfa del mockup. Por encima de 60 los velos blancos se atenúan proporcionalmente hasta 0 en 100; por debajo de 60 la ventana se oscurece (`--desktop-panel-o` propio del tema, hasta 90 % en 0) y el velo vira a la base oscura. Satinado/Ártico conservan su desplazamiento de −12/+12 sobre la transparencia efectiva. Medido en Chrome: a 0 ventana 90 %, burbuja entrante 85 %; a 25 ventana 52,5 %; a 60 burbujas 10/15 %, fila 15 %, chips 20 %; a 83 burbujas 4,25/6,375 %; a 100 todos los bloques 0 %.
- **Desviaciones documentadas**: (1) sin `backdrop-filter` en rail, lista, campos, cabecera, burbujas ni composer (rendimiento WebKit); el mockup usa `blur(16/24px)` y aquí se aproxima con relleno + borde; solo la ventana lleva `blur(12px)` en el respaldo sin macOS. (2) Fuente del sistema por decisión de Diego. (3) Los controles de ventana del mockup (tres puntos decorativos) son los botones nativos de macOS; en el respaldo sin macOS queda el espacio de 12 px. (4) Las fotos/avatares y el icono de reacción son contenido de la app, no tokens de tema.
- **Contraste (aviso)**: el mockup es texto blanco sobre velos blancos (`bg-white/10`–`15`) y ventana transparente. Sobre escritorio blanco el peor caso a 60 es **1,00:1** en Translúcido y Ártico y **1,50:1** en Satinado, por debajo de AA. La fidelidad al mockup manda en este tema; `tests/unit/window-tint.test.ts` registra ese valor medido para Cristal puro y mantiene el resto de temas en AA salvo la excepción acotada de Cristal oscuro. Sobre fondos oscuros (como el wallpaper del mockup con su velo negro al 45 %) el contraste es alto, pero depende del escritorio real.

El material se guarda dentro de la entrada de cada tema (en `glass-themes`): sin valor guardado se muestra y aplica el `--window-material` del tema (`hud`, `popover`, `sidebar`…); `auto` usa el material del tema y `none` desactiva el material nativo. Cambiar transparencia o estilo no cambia el material. Linux y el navegador conservan el respaldo sólido de ventana porque no usan material nativo de macOS. La vista de Ajustes aplica la misma receta de tema que Chats: su columna de categorías usa el relleno de rail/lista del tema y los controles activos y los iconos recuperan los acentos del tema en lugar del velo genérico.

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

La prueba `tests/unit/window-tint.test.ts` modela escritorio blanco → material (paso supuesto 0,6) → fondo → velo → reflejo. El modelo es conservador y no mide el material nativo; cumple el umbral AA en todos los escenarios exigidos salvo las excepciones acotadas de Cristal puro y Cristal oscuro (ver «Fidelidad al mockup de los cinco temas»). El contraste de menús sobre blanco directo alcanza al menos 8,49:1 para los colores de texto de los cinco temas. El resultado real depende del escritorio visible y del material nativo.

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
