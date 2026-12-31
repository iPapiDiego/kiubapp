# Temas

Sistema de temas de `whatsapp-app`: cada tema es un archivo CSS con sus tokens y una entrada en el registro tipado. El cristal (`html[data-glass="satin" | "translucent" | "arctic"]`, `html[data-glass-extreme]`, la transparencia y el material) se guarda **por tema** y se aplica en caliente al cambiar de tema; los reflejos especulares (`html[data-specular]`) siguen siendo globales. En los temas de escritorio, la transparencia controla las capas y el estilo sigue ajustando los desenfoques y reflejos.

## Piezas

| Pieza | Ruta | Responsabilidad |
| :--- | :--- | :--- |
| Tokens de cada tema | `src/styles/themes/<id>.css` | Selector `html[data-theme="<id>"]` con todos los tokens del contrato y, si aplica, cristal propio y fondo de escritorio. |
| Plantilla | `src/styles/themes/_template.css` | Copia comentada del contrato para crear temas nuevos. |
| Registro | `src/scripts/themes.ts` | `id`, `label`, `note`, `scheme`, `backdrop`, `swatches` y helpers de lista, validación, resolución de «Sistema», esquema y fondo. |
| Arranque sin parpadeo | `public/theme-init.js` | Aplica `data-theme`, `data-scheme`, `data-window-backdrop`, `data-text-scale` y las preferencias de cristal del tema activo (`data-glass`, `data-glass-extreme`, `--glass-transparency`, material) antes de pintar con tablas `id → scheme` e `id → backdrop` duplicadas del registro; migra las antiguas preferencias globales al tema efectivo y serializa los IPC nativos. |
| Preferencias de cristal | `src/scripts/glass-preferences.ts` | Valida, migra y guarda estilo, transparencia, transparencia extrema y material por tema en `localStorage` (`glass-themes`); resuelve los valores por defecto del mockup de cada tema y aplica controles/atributos en caliente. |
| Entrada CSS | `src/styles/global.css` | Solo importa las hojas en orden de cascada: temas, cristal global (`base.css`, `glass.css`, `accessibility.css`, `ui.css`), la fórmula única de menús y diálogos (`glass-menu.css`) y los estados de interfaz (`ui-states.css`). |
| Fórmula de menús y diálogos | `src/styles/glass-menu.css` y `scripts/menu-holes.ts` | `glass-menu.css` es la receta única de diálogos, capas flotantes y menús sin hueco: color de la misma receta que burbujas/tarjetas (base + tinte + tono + velo del tema; sin tinte de acento en la superficie), opacidad viva en escritorio con `--desktop-dense`/`--desktop-fade`, siempre decreciente al subir la Transparencia, filtro de backdrop con `--desktop-blur`, saturación × 2,2 y `brightness(0.42)`, resaltado del color activo/acento y «Eliminar» en rojo; diálogos con mucho texto más opacos (mínimo `--theme-glass-dialog-o`), bloqueo al 96 %, Linux opaco y sin filtro en diálogos y menús sin hueco, y `prefers-reduced-transparency`/`prefers-contrast` al 100 % sin filtro. En macOS y Linux de escritorio, los menús usan `scripts/menu-holes.ts`: recortan el contenido de debajo (`clip-path` en `#shell-content` y `#nav-rail`) y copian la superficie de la burbuja recibida (`--theme-glass-bubble-in-*`) sin relleno ni `backdrop-filter`. |
| Controles de Ajustes | `src/styles/settings-controls.css` | Receta compartida de desplegables, horas, botones y casillas de `#settings-panel`: superficie `.glass-field`, 44 px de alto, radio `--radius-lg`, colores del tema y foco visible `--color-primary`. |
| Ajustes | `src/components/whatsapp/settings/SettingsAppearance.astro` + `src/scripts/settings.ts` | Genera las tarjetas desde el registro, con swatches, `aria-pressed` y navegación por teclado; «Sistema» es una opción aparte. Incluye el botón «Restablecer este tema», sincroniza los cuatro controles de cristal al cambiar de tema y ofrece «Tamaño del texto» (`scripts/text-scale.ts` y `styles/app-text-scale.css`). |

## Temas incluidos

| id | Nombre en Ajustes | Esquema | Fondo | Cristal / notas |
| :--- | :--- | :--- | :--- | :--- |
| `light` | Claro | claro | prisma | Tema claro original; fila activa y selección verde suave accesible. |
| `dark` | Oscuro | oscuro | prisma | Tema oscuro original; fila activa y selección verde suave accesible. Es el tema de «Sistema» en oscuro. |
| `grafito-oscuro` | Grafito oscuro | oscuro | escritorio | Material `hud` («Panel flotante»), velo de ventana 86 %, respaldo `#1a1c1e`. |
| `oled` | OLED | oscuro | escritorio | Material `hud` («Panel flotante»), velo de ventana 94 %, respaldo `#000000`. |
| `cristal-oscuro` | Cristal oscuro | oscuro | escritorio | Material `sidebar` («Barra lateral»), velo de ventana 82 %, respaldo `#0f1510`. |
| `cristal-puro` | Cristal puro | oscuro | escritorio | Material `popover` («Ventana emergente»), velo de ventana negro 45 %, respaldo `#10161c`. |
| `macos` | Liquid Glass macOS | oscuro | escritorio | Material `popover` («Ventana emergente»), velo de ventana 82 %, respaldo `#0e1624`. |

Los cinco temas de escritorio son oscuros y sin `systemDefault`. Los mockups definieron su disposición y formas, pero **el color ya no sigue la fidelidad al mockup**: mandan la paleta y la legibilidad descritas en «Paleta, velo y muestras».

Los cinco usan **Transparencia 60 por defecto** (`--theme-glass-transparency-default: 0.6`): a 60 `--desktop-fade = 1` y `--desktop-dense = 0`, y la ventana lleva exactamente el velo del tema.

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
- **macOS nativo**: `theme-init.js` añade `html.platform-macos` en Tauri/macOS. La ventana pinta sobre el material nativo una sola capa del color `--window-fallback` con la opacidad del velo del tema; rail, lista y conversación quedan transparentes. `--theme-glass-dim` vale 1 en estos temas.
- **Linux**: `styles/linux.css` quita los desenfoques y, si la ventana es transparente y el escritorio desenfoca, usa por defecto el menor entre el velo de macOS y un mínimo AA por tema; sin desenfoque, el valor por defecto no baja de 84 %. El desenfoque de Linux no oscurece como el material de macOS: en Cristal puro, sobre un fondo blanco, el texto principal queda en 3,3:1, el secundario en 2,1:1 y el acento en 1,4:1. Ver «Gráficos en Linux» en `ARCHITECTURE.md`.
- **Respaldo sin transparencia nativa**: Linux/WebKitGTK y el navegador de desarrollo no tienen `.platform-macos`; en ese caso `html[data-window-backdrop="desktop"]` pinta el respaldo sólido `--window-fallback` del tema (nunca queda un fondo blanco/negro roto) y los paneles de cristal se dibujan encima sin el oscurecimiento de macOS.
- **`prefers-reduced-transparency: reduce`**: los temas de escritorio dejan de usar el escritorio y pintan superficies opacas derivadas de `--window-fallback`, sin `backdrop-filter`.
- Los valores `--prism-base`/`--prism-image` siguen presentes en el contrato (ahora `transparent`/`none`) para que las pruebas de tokens y el resto del CSS no cambien.

### Temas con `backdrop: 'prism'`

Claro y Oscuro mantienen exactamente su `.prism-backdrop` con `--prism-base`/`--prism-image` y el ruido `::after`. No llevan atributo en su CSS (el valor por defecto y el de `theme-init.js` es `prism`).

### Transparencia y material del cristal

En Ajustes → Apariencia, **Estilo de ventana**, **Transparencia** (0–100), **Transparencia extrema** y **Efecto de fondo** se guardan por tema en `localStorage` bajo `glass-themes` (mapa JSON `id de tema → { style?, transparency?, extreme?, material? }`; los campos ausentes usan el mockup del tema). Un tema sin valores guardados usa **Translúcido** (neutro), la transparencia de `--theme-glass-transparency-default` (60 en los cinco temas ajustados a mockup; es el punto del modelo `--desktop-fade = 1`, `--desktop-dense = 0` donde sus rellenos coinciden con el mockup), **Transparencia extrema apagada** y el material de `--window-material` del tema. Los ids de material no cambian; en la interfaz se muestran con nombres sencillos («Ventana», «Panel flotante», «Ventana emergente», «Sin efecto»…). Lo que se ajusta en un tema se recuerda solo para ese tema; al cambiarlo en caliente se actualizan los controles (selección, porcentaje, interruptor, desplegable y la insignia «Cristal …»), `data-glass`, `data-glass-extreme`, la variable `--glass-transparency` (solo si hay valor guardado; si no, manda el CSS del tema) y la llamada nativa de material + transparencia. Con «Sistema» se usa el tema efectivo y su preferencia. Claro y Oscuro ocultan Transparencia/Extrema/Efecto de fondo como antes, pero el Estilo de ventana también es por tema.

**Migración:** al arrancar, las antiguas claves globales (`glass`, `glass-transparency`, `glass-intensity`, `glass-material`, `glass-extreme`) se validan campo a campo y se asignan **solo al tema efectivo activo en ese momento** (resolviendo «Sistema» con `prefers-color-scheme`); los demás temas arrancan con sus valores por defecto. Los valores inválidos se descartan sin romper los válidos y las claves antiguas se eliminan tras migrar; la antigua intensidad se convierte invirtiendo su sentido. `theme-init.js` restaura los valores del tema antes del primer pintado. El botón **«Restablecer este tema»** de la tarjeta «Estilo de ventana» borra la entrada del tema activo y vuelve a sus valores de mockup, aplicándolos también en caliente.

El **modelo común** de `src/styles/desktop-glass.css` emplea una sola capa en la ventana (`--window-fallback` a `--theme-window-veil-o`) y deja rail, lista y conversación transparentes; los temas no rellenan esas columnas. La opacidad de ventana es `velo × fade + (100 % − velo) × dense`: 100 % con transparencia 0, el velo del tema a 60 y 0 % a 100. Los bloques se velan con `--glass-base`. Ártico suma transparencia y saturación. El desenfoque de la ventana es nativo en macOS, sin filtro CSS de ventana ni filtros en listas o burbujas. **Excepción, Cristal puro:** ver la sección siguiente.

Satinado resta hasta 12 puntos y Ártico suma hasta 12 puntos a la transparencia efectiva sin modificar el valor guardado; ambos desplazamientos se atenúan hasta desaparecer al 100 %. El material nativo sigue esa misma transparencia efectiva. Claro, Oscuro y Sistema conservan sus estilos. `prefers-reduced-transparency` usa superficies opacas y desactiva el filtro.

**Menús de escritorio (macOS y Linux):** el menú no se oscurece. Mientras está abierto, `scripts/menu-holes.ts` deja de pintar el contenido bajo su rectángulo (`clip-path: path(evenodd, …)` en `#shell-content` y, si lo pisa, `#nav-rail`; el velo de `#app-shell` no se recorta) y copia al menú la superficie calculada de la burbuja recibida (color, borde y brillo con `--theme-glass-bubble-in-c`, `--theme-glass-bubble-in-border` y `--theme-glass-bubble-in-shadow`), sin relleno, `backdrop-filter` ni `text-shadow`. En Linux la muestra conserva el brillo de la burbuja recibida (marca `menu-hole-sample`) y nunca se usa `backdrop-filter`. Lo usan el menú de chat y su submenú («Silenciar»), el de mensaje, la barra de reacciones, adjuntos, emojis, stickers, menciones, frases rápidas y «Más opciones», también sobre fotos. Los huecos se quitan al cerrar, bloquear o redimensionar; sin escritorio, en temas con prisma, bloqueada o con transparencia reducida o alto contraste no se abren (Linux conserva entonces su superficie opaca y sin filtro). La opción resaltada usa el estado seleccionado del tema (`--glass-menu-row-bg`, la fila de chat activa), teñido con el acento si lo hay, y «Eliminar» conserva su rojo. Con ratón no se dibuja aro de foco; con teclado (flechas, Tab, Shift+F10) la opción enfocada muestra un contorno de 2 px con el color primario del menú. Los emergentes sin hueco (paleta, avisos) conservan la burbuja sobre un relleno de lectura (`--glass-menu-fill-o`, siempre decreciente con la Transparencia) y solo desenfoque.

Los diálogos, la tarjeta de bloqueo y las capas flotantes sin hueco usan **una sola fórmula** en `src/styles/glass-menu.css` (`.glass-menu`, `dialog.glass-float`, `dialog.glass-menu`, `[role='dialog'].glass-menu`, `[role='alertdialog'].glass-menu`, `.glass-float.fixed`, avisos flotantes y `#lock-screen > .glass-float`): el material del tema (`--theme-glass-menu-base` o `--window-fallback`/`--glass-base`) se tiñe con `--window-tint-rgb`/`--window-tint-o` y recibe el tono del cristal (`--theme-glass-menu-tone-mix`, 12 % por defecto); el acento vive en el resaltado y en los iconos. En escritorio se añade encima el velo del tema (`--theme-glass-menu-veil`; en Cristal puro, blanco 14 % que se mezcla con negro según `--desktop-dense`). **Cristal puro** usa como base el mismo velo de la ventana (`--window-veil-color`, negro en macOS) con ese velo blanco del 14 % encima, sin mezcla de tono ni acento en la superficie (`tone-mix: 0%`), y con el acento en el resaltado (`--color-primary-container`).

La opacidad de esa fórmula sigue en vivo a la ventana y **nunca sube al subir la Transparencia**: `--glass-menu-panel-o` interpola con `--desktop-fade` y `--desktop-dense` entre `--theme-glass-menu-o` (Transparencia 60), `--theme-glass-menu-dense-o` (0) y `--theme-glass-menu-end-o` (100), sin suelos AA. Valores base de diálogos y capas sin hueco: **Cristal puro 95 % a 0, 28 % a 60 y 15 % a 100**; **macOS y Cristal oscuro 90 %, 50 % y 35 %**; **Grafito oscuro y OLED 100 %, 90 % y 0 %**; Claro y Oscuro quedan al 96 %. En estilo Ártico la ventana deja pasar más escritorio y la superficie recupera solo el relleno justo para leer sobre blanco (`--theme-glass-menu-lift-o`, 40 % en Cristal puro; el resto 0 %), manteniendo la curva decreciente. `--desktop-blur` y `--desktop-saturation` alimentan su `backdrop-filter`, que aviva primero el color con `saturate(var(--desktop-saturation) × 2,2)` y después baja la luz con `brightness(0.42)` (Grafito/OLED 0.38; `contrast` opcional, 1 por defecto).

Lectura: se exige AA completo (texto ≥ 4,5:1 e iconos ≥ 3:1) sobre contenido web blanco, negro y fotos blanca y amarilla saturada detrás (con el filtro real pintado) y sobre escritorio blanco o negro con su velo, en los tres estilos, incluidos resaltado y «Eliminar»; los menús con hueco copian la superficie calculada de la burbuja recibida. Los valores medidos de texto e iconos de Cristal puro (`muted: #fafafa`, `error: #fff7f7`, `error-icon: #ffc4bc`) están ajustados para superar AA también sobre la foto blanca y la amarilla saturada a 100.

Los tokens `--theme-glass-menu-*` son **ajustes opcionales**: un tema nuevo funciona sin declararlos (valores por defecto 35 %/95 %/25 %, texto e iconos derivados del tema, rojo aclarado en escritorio oscuro, `brightness(0.42)`). `--theme-glass-menu-text`, `-muted`, `-primary`, `-error`, `-error-icon`, `-active`, `-focus-mix`, `-focus-o`, `-focus-bg`, `-danger-focus-bg`, `-border`, `-shadow`, `-base`, `-veil`, `-tone-mix`, `-accent-mix`, `-lift-o`, `-brightness` (0.42; 0.38 en Grafito/OLED) y `-contrast` (1) ajustan texto, iconos, resaltado, borde, sombra y filtro; `--theme-glass-dialog-o` fija la opacidad mínima de diálogos con mucho texto (92 % por defecto). Los menús de escritorio (macOS y Linux) con hueco copian la superficie de la burbuja recibida (`--theme-glass-bubble-in-*`). La opción resaltada sale del color activo o del acento en translúcido, nunca de un gris fijo; «Eliminar» conserva su rojo (`--theme-glass-menu-error` / `-error-icon`) y su resaltado rojizo. `data-specular='off'` quita el reflejo y la sombra, y `data-glass-extreme='on'` atenúa borde, reflejo y sombra con `--desktop-extreme`. `tests/unit/glass-menu-theme.test.ts`, `tests/unit/r2-menu-appearance.test.ts`, `tests/unit/glass-menu-desktop.test.ts` y `tests/unit/menu-holes.test.ts` comprueban la opacidad decreciente, el AA, el color frente a la burbuja, los huecos y su limpieza.

En Linux los diálogos y los menús sin hueco (temas con prisma, bloqueo, transparencia reducida o alto contraste) llevan el fondo opaco (`--glass-menu-alpha: 100%`) con la misma fórmula de color viva y sin filtro; los menús de escritorio con hueco usan la superficie copiada de la burbuja recibida, igual que en macOS. `prefers-reduced-transparency` y `prefers-contrast: more` usan el 100 % opaco y sin desenfoque (alto contraste añade borde `on-surface`). La tarjeta de bloqueo conserva su opacidad (96 % por defecto, 100 % en los modos anteriores) y `#lock-screen` sigue siendo opaca. Las burbujas y selecciones conservan sus rellenos sólidos semánticos con cualquier nivel de transparencia. Los botones principales de enviar y reproducir y los contadores de no leídos conservan su color sólido como acentos.


**Contraste del modelo conservador:** ver «Contraste del cristal».

### Acrílico y esquinas

«Acrílico» (material `hud`) es la primera opción de «Efecto de fondo» y el material por defecto de los temas de cristal sin preferencia guardada (`--window-material: hud` en `desktop-glass.css`); quien tenía «Panel flotante» queda en Acrílico. Su alfa nativo es siempre 1, así que el fondo se ve desenfocado a cualquier transparencia. El resto de materiales está en «Avanzados» y puede verse nítido; «Sin efecto» es nítido a propósito. En Linux el selector se oculta y se explica que el fondo es sólido. En macOS (`.platform-macos`) los temas de cristal no ponen radio, borde ni sombra en `.glass-window`: la única esquina es la nativa. Donde las tablas de abajo citan otro material por defecto para un tema, manda Acrílico.

### Color de acento y tono del cristal

Ajustes → Apariencia ofrece **Color de acento** (original del tema, verde, azul, turquesa, morado, rosa o naranja) y **Tono del cristal** (neutro, azul noche, verde bosque, violeta o vino). Se guardan en `accent-color` y `glass-tone` y se aplican con `html[data-accent]` / `html[data-glass-tone]` (`styles/accent.css`) antes de pintar. Sin elegir nada no hay atributo y cada tema queda igual. No cambian los colores de error ni los ticks. El tono es un velo del 12 % sobre `.glass-window` y, en los temas que lo mezclan, sobre la superficie de diálogos y menús sin hueco (`glass-menu.css`); los menús de escritorio (macOS y Linux) con hueco copian la superficie de la burbuja recibida. Su tarjeta se oculta en Claro y Oscuro. `tests/unit/accent-color.test.ts` comprueba contraste ≥ 4,5:1.

### Controles de Ajustes y tarjeta de enlace

Los desplegables, horas, botones y casillas de **Ajustes** usan una sola receta en `src/styles/settings-controls.css`: heredan la superficie de `.glass-field` (cristal del tema en escritorio y campo teñido en Claro/Oscuro), miden 44 px de alto con radio `--radius-lg`, toman `--color-on-surface` y `--color-primary` del tema, y marcan el foco con un contorno `--color-primary`. La casilla es de 20 px, con borde `--color-outline`, relleno `--color-primary` y marca `--color-on-primary` al marcarse.

La tarjeta de enlace (`LinkCard.svelte`) sigue el color del tema: fondo `--color-primary` al 12 % y borde al 28 %; en la ventana de escritorio de Cristal puro usa su cristal blanco (`--cp-10` y `--cp-line-10`), como la cita. La burbuja con enlace limita su ancho al de la tarjeta (372 px en propias y 364 px en recibidas), igual que el contenedor de la cápsula, para que no sobren huecos.

### Cristal puro

Sigue `mockup/theme/chats_principales_cristal_puro_ultra_transparente_whatsapp_liquid_glass.html`.

- **Velo:** en macOS, negro al 45 % (`--window-veil-color`, por defecto `--window-fallback`). `--window-fallback #10161c` opaco sigue siendo el respaldo de Linux y de `prefers-reduced-transparency`.
- **Superficies:** blanco translúcido (`--cp-05/10/15/20`): barra lateral y lista 5 %; botones, buscador, chips, cabecera, compositor, tarjetas y burbuja recibida 10 %; fila activa y burbuja propia 15 %; chip y opción activa 20 %. A 60 o más son constantes (a 100 desaparece el velo); hacia 0 se mezclan con negro.
- **Variables compartidas con `desktop-glass.css`:** `--window-veil-color`, `--field-focus-border` (foco blanco 25 %) y `--bubble-meta-color` (hora recibida 75 %). El resto de temas usa los valores por defecto.
- **`--color-active-container`:** `#3a3a3a` es solo el respaldo opaco; fila, chip, burbuja y opción activas lo redefinen en el propio elemento.

- **Verdes y rojos (como WhatsApp):** `primary #21c063` para texto y rellenos (contadores, icono activo, reproducir, enviar, botones, interruptor, progreso, ondas), con letra e icono `#0a0a0a` en los rellenos. «En línea» y anillo de Estados `#25d366`; avatares verdes `#128846` con blanco. Contadores de la barra, «1 perdida» y botones de borrar `#d92d38` con blanco; texto de llamada perdida y error `#ff6b74`. En el chat activo ya leído la hora y la vista previa van en blanco/gris; «Escribiendo…» siempre en verde. El corazón de reacción conserva `#ffb2b7`.

### Paleta, velo y muestras

| Token | macos | cristal-puro | grafito-oscuro | oled |
| :--- | :--- | :--- | :--- | :--- |
| `background` / `--window-fallback` | `#0e1624` | `#10161c` | `#1a1c1e` | `#000000` |
| `on-surface` (principal) | `#dfe6f0` | `#ffffff` | `#e2e4e5` | `#dfe3e0` |
| `on-surface-variant` (secundario) | `#b4c0d0` | `#cccccc` | `#bcc0c3` | `#b3b8b4` |
| `outline` | `#7f8da1` | `#84909a` | `#8a8f93` | `#7f8580` |
| `outline-variant` | `#38465a` | blanco 10-15 % | `#42474b` | `#343835` |
| `primary` (acento) | `#86d3b4` | `#21c063` | `#8fcfa6` | `#78cf95` |
| `on-primary` | `#00382a` | `#0a0a0a` | `#06381f` | `#00391c` |
| `active-container` (selección y burbuja propia) | `#21463d` | `#3a3a3a` (respaldo; ver Cristal puro) | `#30493a` | `#1e3b2a` |
| `on-active-container` | `#dcebe5` | `#ffffff` | `#dfeae2` | `#dbe8df` |
| `secondary-container` | `#2b394c` | `#2e343c` | `#363b3f` | `#262a27` |
| `on-secondary-container` | `#c9d6e8` | `#cbd6dd` | `#d5d9dc` | `#cbd1cd` |
| Burbuja recibida (`--theme-glass-bubble-in-c`) | `#222c3b` | blanco 10 % | `#292c2f` | `#1a1c1b` |

- **Cristal oscuro** usa los `--color-*` de Oscuro, con `active-container #2c4e36`, `on-active-container #dcebdf`, burbuja recibida `#262b26` y `--color-tick #b0bbb5` (más claro que el de Oscuro, para llegar a 4,5:1 sobre el verde).
- **Ticks:** `--color-read #6cc7ff` y `--color-tick #a8b3ad` salvo en Cristal oscuro (tick propio) y Cristal puro (`read #21c063`, `#21c063` dentro de burbujas; `tick #d9d9d9`). `desktop-glass.css` no los redefine.
- **Velo de ventana** (`--theme-window-veil-o`): macos 82 %, cristal-puro 45 % (negro, `--window-veil-color`), cristal-oscuro 82 %, grafito-oscuro 86 %, oled 94 %. A la transparencia por defecto el fondo de pantalla solo se insinúa.
- **Sin halo:** ningún texto lleva `text-shadow` ni usa `#ffffff` (salvo Cristal puro, como su mockup); la jerarquía es principal, secundario y acento. El brillo especular es `0.10`, como en Oscuro.
- **Muestras de Ajustes:** fondo, primario, `active-container` y texto (`swatches` de `themes.ts`, iguales a los tokens). Se dibujan con SVG y atributo `fill`: la CSP de Tauri añade un nonce y bloquea el atributo `style` en línea, que dejaba las muestras vacías en la app nativa.
- **Pruebas:** `tests/unit/theme-palettes.test.ts` comprueba contraste, halo, blanco puro, muestras y ausencia de `style`.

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

## Tamaño del texto

- `Ajustes > Apariencia > Tamaño del texto` guarda en `localStorage` la clave `text-scale` con `small`, `normal`, `large` o `xlarge` (por defecto `normal`), se valida al leer y se aplica antes de pintar con `data-text-scale` en `<html>`.
- `src/scripts/text-scale.ts` define los factores `--app-text-scale` (0,875 / 1 / 1,125 / 1,25), las alturas de fila de chats `--chat-row-height` (60 / 64 / 72 / 80 px, vía `chatRowHeight()`) y el evento `wa-text-scale-change`; `src/styles/app-text-scale.css` escala lista de chats, burbujas y cuadro de escribir. `Normal` equivale al aspecto anterior. Detalle en [`ARCHITECTURE.md`](./ARCHITECTURE.md#tamaño-del-texto).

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

Tokens opcionales adicionales (no forman parte de los 43 obligatorios y no llevan prefijo `--glass-*`):

- `--color-active-container` y `--color-on-active-container`: fondo y texto de estados activos directos (fila activa, chip o categoría pulsada, pestañas de emoji y reacciones seleccionadas). `macos`, `oled` y `grafito-oscuro` las declaran con el verde de acento (Cristal puro usa cristal blanco); `global.css` y `desktop-glass.css` las usan con fallback a `--color-secondary-container`/`--color-on-surface` para Claro, Oscuro y Cristal oscuro, que conservan su aspecto.
- `--color-storage-photos`, `--color-storage-videos`, `--color-storage-audios`, `--color-storage-documents` y `--color-storage-others`: colores del desglose y la barra de Ajustes > Almacenamiento. Los siete temas las declaran (Claro: `#0b2e66`, `#a66a00`, `#9d2c8b`, `#0f766e`, `#a11b1b`; oscuros: `#7db8ff`, `#f5d76e`, `#e08be0`, `#4fd1b0`, `#ff7f66`), con contraste ≥ 3:1 sobre `--color-surface-container-high`, separación suficiente para daltonismo (distancia mínima > 25 en canales RGB) y fallback en `global.css`. La barra usa tramos con `gap: 2px` y `min-width: 3px` para que los tramos pequeños se vean sin falsear el total.

### Tokens opcionales de fondo de escritorio y cristal por tema

- `--window-material`: material nativo permitido (por defecto `under-window`); `none` oculta la vista de efecto nativo sin eliminarla; otro material la vuelve a mostrar.
- `--window-tint`, `--window-tint-rgb` y `--window-tint-o`: color y alfa base coherentes entre sí; la transparencia controla el tinte efectivo en macOS. El contraste del texto se protege con los bloques locales.
- `--window-backdrop: desktop` (y su par `--window-fallback: #rrggbb`) es el contrato para los temas transparentes sobre el escritorio; los temas con prisma pueden omitirlo. Se documenta en `_template.css` y se refleja en `backdrop` del registro y `html[data-window-backdrop]`.
- **Cristal propio opcional** (`--theme-glass-*`): si un mockup pide opacidades, tonos o desenfoques distintos del cristal global, el CSS del tema puede declarar `--theme-glass-<superficie>-c` y `--theme-glass-<superficie>-o` para `window`, `rail`, `panel`, `main`, `float`, `field`, `field-focus`, `row`, `card`, `bubble-in`, `bubble-out`, `chip`, `chip-active` (más `chip-active-text`) y `button` (más `button-hover-o`, `theme-glass-button-o`), además de `--theme-glass-blur-window`, `--theme-glass-blur-float`, `--theme-glass-blur-menu` y `--theme-glass-dim`. Los diálogos y los menús sin hueco no admiten color fijo propio: el color sale de la fórmula única de `glass-menu.css` y los tokens `--theme-glass-menu-*` son ajustes opcionales (ningún tema necesita declararlos para cumplir AA); los menús de escritorio (macOS y Linux) con hueco copian la superficie de la burbuja recibida (`--theme-glass-bubble-in-*`) mediante `scripts/menu-holes.ts`: `--theme-glass-menu-o`, `--theme-glass-menu-dense-o` y `--theme-glass-menu-end-o` fijan la opacidad base a Transparencia 60, 0 y 100 (35 %/95 %/25 % por defecto; Cristal puro 28 %/95 %/15 %; siempre decreciente), `--theme-glass-menu-lift-o` el relleno extra de Ártico (0 % por defecto; 40 % en Cristal puro), `--theme-glass-menu-base` y `-veil` el material y su velo (blanco 14 % en Cristal puro), `--theme-glass-menu-tone-mix` y `-accent-mix` las mezclas de tono y acento en la superficie (12 % y 0 %), `--theme-glass-dialog-o` la opacidad mínima de diálogos (92 % por defecto) y el resto ajusta texto, iconos, resaltado (`-active`, `-focus-mix`, `-focus-o`, `-focus-bg`), borde, sombra, filtro y rojo de Eliminar. `global.css` lee los tokens con `var(--theme-glass-…, valor global)`; en temas de escritorio `desktop-glass.css` sustituye las opacidades de bloque por la receta de transparencia, mientras `data-glass` modifica transparencia efectiva, tinte y desenfoque y `data-specular` los reflejos. `prefers-reduced-transparency` conserva el respaldo opaco. Los nombres con prefijo `--glass-` están reservados al cristal global: los archivos de tema solo pueden declarar `--glass-base` con ese prefijo (la prueba existente lo exige).

Radios, espaciado y transiciones tampoco forman parte del contrato, salvo la regla de forma: **ningún tema ni CSS global impone `border-radius: 9999px` o `var(--radius-full)` a `.glass-float` en general** (lo comprueba `tests/unit/ui-screens.test.ts`). La forma la decide cada componente: `rounded-full` en las píldoras (cabecera de conversación, composer, grabadora y aviso de Estados) y `rounded-2xl` en tarjetas y diálogos (`LinkDevice`, `LockScreen`, `ProfileQrDialog`, `ComingSoon`, `SettingsPinDialog`). El marco de los QR es blanco (`bg-white p-3`, imagen de hasta 240 px, `image-rendering: pixelated`) y nunca usa `glass-tint`. La tipografía es una única familia del sistema (`--font-app`) con alias hacia ella en `global.css` (ver «Tipografía» en [`ARCHITECTURE.md`](./ARCHITECTURE.md)); un tema no debe declarar fuentes.

## Contraste del cristal

La prueba `tests/unit/window-tint.test.ts` modela escritorio blanco → velo de ventana (leído del CSS del tema) → velo de bloque → reflejo, con transparencia 0–60 y los tres estilos. Exige texto ≥ 4,5:1 en Satinado y Translúcido y > 2,5:1 en Ártico, con una única excepción: **Cristal puro**. Su modelo es material nativo → velo negro → cristal blanco, y con fondos de pantalla muy claros **no llega a 4,5:1** en el acento y el texto secundario. Diego acepta esa pérdida de legibilidad para mantener el diseño. Las pruebas (`window-tint`, `theme-palettes` y `desktop-bubble-contrast`) exigen en ese tema 4,5:1 con un fondo de pantalla oscuro (`#1a1d30` antes del velo) y, con fondo blanco (× 0,6 por el material), como mínimo el valor medido al aceptarlo, redondeado hacia abajo a una décima, para que no empeore (Satinado 4,9, Translúcido 3,1, Ártico 2,4; el menor valor por superficie es 2,1, el acento sobre la burbuja propia). El contraste real depende del escritorio visible y del material nativo.

### Opacidad, estados activos y almacenamiento (cambios recientes)

- **Menús y diálogos que siguen la Apariencia en vivo:** en macOS y Linux de escritorio los menús usan huecos y copian la superficie de la burbuja recibida (ver «Menús de escritorio (macOS y Linux)»), incluidas la opción resaltada con el acento y «Eliminar» en rojo; el foco con ratón no dibuja aro y con teclado usa un contorno de 2 px con el primario del menú. Diálogos, bloqueo y capas sin hueco siguen la fórmula única de `src/styles/glass-menu.css`: opacidad continua y siempre decreciente con la Transparencia, `backdrop-filter` con el desenfoque y la saturación del tema, AA, `data-specular='off'` y `data-glass-extreme='on'`; en Linux los diálogos y menús sin hueco son opacos y sin filtro, y `prefers-reduced-transparency`/`prefers-contrast: more` van al 100 % sin filtro. `tests/unit/glass-menu-theme.test.ts`, `tests/unit/r2-menu-appearance.test.ts`, `tests/unit/glass-menu-desktop.test.ts`, `tests/unit/menu-holes.test.ts` y `tests/unit/menu-holes-linux.test.ts` comprueban opacidad decreciente, contraste, color frente a la burbuja, huecos, foco, limpieza y que no reaparezcan fondos de menú fuera de `glass-menu.css`.
- **Superficies por tema:** `macos`, `cristal-puro`, `oled` y `grafito-oscuro` tienen `background`, `surface*`, `outline*`, `inverse*`, `secondary*` y sus `on-*` propios (azules o neutros) y verde solo en `primary*`/`--color-active-container`; el PinPad usa `--color-surface-container-high/highest` y texto `on-surface` con contraste ≥ 4,5:1 en los siete temas. En OLED se sustituyeron verdes fijos por variables del tema.
- **Almacenamiento:** `--color-storage-*` y la barra con separación de 2 px y tramos mínimos de 3 px; leyenda siempre con texto y cantidad, no solo color.
- **`.glass-float`:** sin radio forzado por los temas; lo decide el componente (`rounded-full` en píldoras, `rounded-2xl` en tarjetas/diálogos). En tema claro, los paneles interiores de Vincular dispositivo usan `--color-surface-container-low` y borde de `outline` para separarse de la tarjeta blanca.

## Añadir un tema paso a paso

1. **Crea el archivo** `src/styles/themes/<id>.css` copiando `_template.css` y sustituyendo `<id>` por un identificador en minúsculas (`kebab-case`). Usa el selector `html[data-theme="<id>"]` y define los 43 tokens del contrato. Si es un tema de escritorio, añade `--window-backdrop: desktop`, `--window-fallback`, `--prism-base: transparent` y `--prism-image: none`; si necesita cristal propio, declara los `--theme-glass-*` que correspondan. No toques `global.css` ni las variables `--glass-*` globales.
2. **Regístralo** en `src/scripts/themes.ts` (`THEMES`): `id`, `label`, `note`, `scheme` (`light` o `dark`), `backdrop` (`prism` o `desktop`), `swatches` (colores de vista previa de la tarjeta; usa colores reales del tema, p. ej. fondo, primario, contenedor y texto) y, solo si debe ser el elegido por «Sistema» para su esquema, `systemDefault: true`. `ThemeId`, `ThemePreference` y los helpers se amplían automáticamente.
3. **Actualiza las tablas de arranque** en `public/theme-init.js`: añade `"<id>": "light" | "dark"` en `THEME_SCHEMES` y `"<id>": "prism" | "desktop"` en `THEME_BACKDROPS` (y en `SYSTEM_THEME` si cambias el tema por defecto de «Sistema»). `tests/unit/themes.test.ts` y `tests/unit/themes-mockups.test.ts` verifican que coinciden con el registro.
4. **Comprueba el contraste AA** antes de dar el tema por bueno. Mide con una herramienta de contraste WCAG (por ejemplo WebAIM Contrast Checker o un script de luminancia relativa):
   - Texto normal: **≥ 4,5:1**; texto grande (≥ 24 px o ≥ 19 px en negrita) y componentes/iconos: **≥ 3:1**.
   - Pares obligatorios: cada `--color-on-X` sobre su `--color-X` y su `--color-X-container`; `--color-on-surface` y `--color-on-surface-variant` sobre `--color-surface`, `--color-surface-container*` y `--color-background`; `--color-outline` sobre superficies; `--color-read` y `--color-tick` sobre las burbujas (`--color-secondary-container` / `--glass-base`) y el fondo; `--color-error` / `--color-on-error`; texto de botones y chips (`--color-on-primary` sobre `--color-primary`, `--color-on-secondary-container` sobre `--color-secondary-container`).
   - En temas de escritorio, mide además el texto renderizado sobre fondos claros, oscuros y multicolores simulados detrás de la ventana transparente, y sobre el respaldo sólido; ajusta las opacidades de los paneles si hace falta.
5. **Vista previa y verificación**: con la app en marcha (`bun run tauri dev`, Astro en `http://localhost:4321`) o `bun run dev`, abre Ajustes → Apariencia → Tema y elige el tema. Verifica `data-theme`, `data-scheme` y `data-window-backdrop` en `<html>`, que no hay parpadeo al recargar (lo aplica `theme-init.js`), que las tarjetas muestran swatches, `aria-pressed` y selección con teclado (Tab, flechas, Inicio/Fin, Intro/Espacio), y que el estilo de cristal (Satinado / Translúcido / Ártico) sigue funcionando igual.
6. **Pruebas y build**: `bun test tests/unit/themes.test.ts tests/unit/themes-mockups.test.ts tests/unit/theme.test.ts tests/unit/settings.test.ts`, `bun run check` y `bun run build`. Actualiza la documentación si cambia el contrato o el registro.

## Quitar o renombrar un tema

Elimina su archivo, su entrada del registro y sus filas en `theme-init.js`. Si un usuario tenía guardado ese id, `parseTheme` y `theme-init.js` vuelven a `light` sin romper la UI; `settings.ts` reescribe la preferencia guardada al arrancar.

En macOS, la transparencia efectiva también modula el material nativo: hasta 25 % su alpha es 1; desde ahí baja linealmente hasta 0 en 100 %. La transparencia efectiva aplica el desplazamiento del estilo (−12, 0 o +12 puntos), atenuado cerca de 100 %, igual que el CSS. Los temas Claro, Oscuro y Sistema mantienen alpha 1. El contraste depende del escritorio visible.

### Selección y mensajes de escritorio

En los cinco temas de escritorio, la selección, los estados activos y la burbuja propia usan `--color-active-container` con `--color-on-active-container` (remitente de cita y enlaces en `--color-primary`); la burbuja recibida usa `--theme-glass-bubble-in-c`. Son superficies opacas, así que se distinguen y se leen sobre cualquier escritorio, incluso con transparencia extrema. Los botones principales y el icono activo de navegación usan `primary`/`on-primary`, y el perfil activo incorpora un contorno `primary`. Los ticks usan `--color-read` y `--color-tick` del tema. Linux y el navegador siguen con el respaldo sólido; el material nativo de macOS se verifica en la aplicación.

### Selección, avatares y contraste (T9b)

- **Fila activa en Claro y Oscuro:** ambos declaran `--theme-glass-row-c: var(--color-secondary-container)` y `--theme-glass-row-o: 90%`; `.glass-row-active` y `#settings-panel .settings-category[aria-current]` usan el mismo verde suave que el chip/filtro activo. En Claro el fondo compuesto es `#caeed0` (texto `on-surface` 13,56:1; `on-surface-variant` 7,44:1; `primary` 6,12:1; `error` 5,12:1) y en Oscuro `#294832` (`on-surface` 7,87:1; `on-surface-variant` 5,98:1; `primary` 5,97:1; `error` 5,98:1). Los iconos quedan en ≥5,97:1. En los cinco temas de escritorio la fila activa usa `var(--color-active-container, var(--color-secondary-container))`: verde de acento en `macos`, `oled` y `grafito-oscuro`, cristal blanco en `cristal-puro`, y `secondary-container` verde en `cristal-oscuro`.
- **Contador de llamadas perdidas:** `text-error` sobre `bg-error-container`: Claro `#ba1a1a`/`#ffdad6` 5,00:1; Oscuro y los temas de escritorio `#ffb4ab`/`#93000a` 5,51:1. Cristal puro usa `#ffffff` sobre `#d92d38`.
- **Iniciales de avatar:** en Estados el avatar lleva `.status-avatar` con fondo opaco `--color-primary-container` en escritorio y texto `--color-on-primary-container` del tema. En Claro `--color-on-secondary-container` es `#35523e` (6,69:1 sobre `#c5eccc` y 6,87:1 sobre el 90 % compuesto).
- **Subtítulo de Llamadas:** «Se abre en la app oficial de WhatsApp» usa `text-on-surface-variant` en lugar de `text-primary`.
- **Muestras de tema en Ajustes:** cada muestra lleva borde/anillo con tokens (`outline`/`on-surface`); en la tarjeta elegida de Claro y Oscuro el borde es `on-primary` (7,72:1 y 7,70:1 frente al fondo `primary`), de modo que ninguna muestra se funde con el fondo.

## Legibilidad y contornos

- Fondo de pantalla claro: lo contiene el velo de ventana de cada tema (ver «Paleta, velo y muestras»).
- Campos de texto con `.field-outline` (`src/styles/fields.css`, contorno ≥ 3:1); el visor de foto usa `portalToShell` (`src/scripts/portal.ts`) para colgar de `#app-shell`.

## Color de autor en grupos

Cada tema define `--color-author-0` a `--color-author-5` en `src/styles/author-colors.css`. Deben tener contraste ≥ 4,5:1 sobre la burbuja entrante y no usar el color de error ni el de enlaces; un tema nuevo se añade ahí y en `tests/unit/group-authors.test.ts`.
