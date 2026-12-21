# Temas

Sistema de temas de `whatsapp-app`: cada tema es un archivo CSS con sus tokens y una entrada en el registro tipado. El estilo de cristal (`html[data-glass="satin" | "translucent" | "arctic"]`, `html[data-specular]` y las opacidades/desenfoques `--glass-*`) es independiente del tema y no se toca al añadir uno nuevo.

## Piezas

| Pieza | Ruta | Responsabilidad |
| :--- | :--- | :--- |
| Tokens de cada tema | `src/styles/themes/<id>.css` | Selector `html[data-theme="<id>"]` con todos los tokens del contrato. |
| Plantilla | `src/styles/themes/_template.css` | Copia comentada del contrato para crear temas nuevos. |
| Registro | `src/scripts/themes.ts` | `id`, `label`, `note`, `scheme`, `swatches` y helpers de lista, validación y resolución de «Sistema». |
| Arranque sin parpadeo | `public/theme-init.js` | Aplica `data-theme` y `data-scheme` antes de pintar con una tabla `id → scheme` duplicada del registro. |
| Entrada CSS | `src/styles/global.css` | Importa los temas, registra los tokens en Tailwind (`@theme static`), define `@custom-variant dark` según `data-scheme` y mantiene el cristal global. |
| Ajustes | `src/components/whatsapp/settings/SettingsAppearance.astro` + `src/scripts/settings.ts` | Genera las tarjetas desde el registro, con swatches, `aria-pressed` y navegación por teclado; «Sistema» es una opción aparte. |

## Esquema claro/oscuro (`data-scheme`)

`<html>` lleva dos atributos coordinados:

- `data-theme="<id>"`: identificador del tema registrado.
- `data-scheme="light" | "dark"`: esquema del tema, declarado en el registro (`scheme`).

Lo que depende de claro/oscuro usa `data-scheme`, nunca el id del tema:

- `@custom-variant dark` en `global.css`: `[data-scheme="dark"]`, así un tema oscuro nuevo activa las variantes `dark:` sin tocar CSS global.
- `color-scheme`: reglas `html[data-scheme="light"]` / `html[data-scheme="dark"]`.

`public/theme-init.js` y `src/scripts/settings.ts` aplican ambos atributos antes de pintar y al cambiar de preferencia. La ventana nativa (`set_window_theme`) solo entiende `light`, `dark` y `system`; el frontend envía el `scheme` del tema elegido y conserva `system` cuando la preferencia es «Sistema».

## Preferencia y «Sistema»

`ThemePreference = ThemeId | 'system'` (se amplía solo al añadir entradas al registro). `parseTheme` valida el valor guardado en `localStorage` (`theme`): si el id ya no existe o no es válido, vuelve a `light` y `settings.ts` reescribe el valor guardado. `resolveTheme` / `resolveThemeAttributes` resuelven `system` a un tema registrado del esquema que pida `prefers-color-scheme` (`systemDefault: true`; si no hay, el primero de ese esquema).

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

- `--prism-base`: color de fondo de `.prism-backdrop`.
- `--prism-image`: degradados radiales (lista de `radial-gradient(...)`).

### Cristal y acento (3)

- `--glass-base`: color base de las superficies de cristal (normalmente `var(--color-surface-container-lowest)`).
- `--color-glass-specular`: tono de reflejos y bordes especulares (claro/oscuro puede variar).
- `--wa-accent`: acento verde de WhatsApp.

Total: **43 tokens**. `--color-whatsapp-accent` es una constante global de marca en `@theme static` y no se define por tema. Las opacidades y desenfoques `--glass-*-o`, `--glass-blur-*`, `--glass-border`, `--glass-divider`, `--glass-ring*`, `--glass-highlight` y `--glass-shadow-*` viven en `global.css` y se controlan con `data-glass` / `data-specular`: un tema no debe redefinirlos. Radios, espaciado, tipografía y transiciones tampoco forman parte del contrato.

## Añadir un tema paso a paso

1. **Crea el archivo** `src/styles/themes/<id>.css` copiando `_template.css` y sustituyendo `<id>` por un identificador en minúsculas (`kebab-case`). Usa el selector `html[data-theme="<id>"]` y define los 43 tokens del contrato. No toques `global.css` ni las variables de cristal.
2. **Regístralo** en `src/scripts/themes.ts` (`THEMES`): `id`, `label`, `note`, `scheme` (`light` o `dark`), `swatches` (colores de vista previa de la tarjeta; usa colores reales del tema, p. ej. fondo, primario, contenedor y texto) y, solo si debe ser el elegido por «Sistema» para su esquema, `systemDefault: true`. `ThemeId` y `ThemePreference` se amplían automáticamente.
3. **Actualiza la tabla de arranque** en `public/theme-init.js`: añade `"<id>": "light"` o `"<id>": "dark"` en `THEME_SCHEMES` (y en `SYSTEM_THEME` si cambias el tema por defecto de «Sistema»). `tests/unit/themes.test.ts` verifica que coincide con el registro.
4. **Comprueba el contraste AA** antes de dar el tema por bueno. Mide con una herramienta de contraste WCAG (por ejemplo WebAIM Contrast Checker o un script de luminancia relativa):
   - Texto normal: **≥ 4,5:1**; texto grande (≥ 24 px o ≥ 19 px en negrita) y componentes/iconos: **≥ 3:1**.
   - Pares obligatorios: cada `--color-on-X` sobre su `--color-X` y su `--color-X-container`; `--color-on-surface` y `--color-on-surface-variant` sobre `--color-surface`, `--color-surface-container*` y `--color-background`; `--color-outline` sobre superficies; `--color-read` y `--color-tick` sobre las burbujas (`--color-secondary-container` / `--glass-base`) y el fondo; `--color-error` / `--color-on-error`; texto de botones y chips (`--color-on-primary` sobre `--color-primary`, `--color-on-secondary-container` sobre `--color-secondary-container`).
   - Revisa también los degradados del prisma con texto encima y el modo oscuro real.
5. **Vista previa y verificación**: con la app en marcha (`bun run tauri dev`, Astro en `http://localhost:4321`) o `bun run dev`, abre Ajustes → Apariencia y Cristal y elige el tema. Verifica `data-theme` y `data-scheme` en `<html>`, que no hay parpadeo al recargar (lo aplica `theme-init.js`), que las tarjetas muestran swatches, `aria-pressed` y selección con teclado (Tab, flechas, Inicio/Fin, Intro/Espacio), y que el estilo de cristal (Satinado / Translúcido / Ártico) sigue funcionando igual.
6. **Pruebas y build**: `bun test tests/unit/themes.test.ts tests/unit/theme.test.ts tests/unit/settings.test.ts`, `bun run check` y `bun run build`. Actualiza la documentación si cambia el contrato o el registro.

## Quitar o renombrar un tema

Elimina su archivo, su entrada del registro y su fila en `theme-init.js`. Si un usuario tenía guardado ese id, `parseTheme` y `theme-init.js` vuelven a `light` sin romper la UI; `settings.ts` reescribe la preferencia guardada al arrancar.
