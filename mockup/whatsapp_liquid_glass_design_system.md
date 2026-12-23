---
name: "WhatsApp Liquid Glass"
description: "Sistema de diseño estilo Apple Liquid Glass para una aplicación de mensajería personal y multimedia en escritorio, con capas translúcidas, bordes especulares y acentos esmeralda."
---

## Overview

WhatsApp Liquid Glass combina la calidez y cercanía de la mensajería personal diaria con la profundidad óptica del lenguaje visual **Liquid Glass** de Apple para escritorio. La interfaz se siente ligera, luminosa y táctil: paneles translúcidos flotan sobre un fondo orgánico desenfocado, dejando que la luz y el color se refracten suavemente a través de barras de búsqueda, burbujas de chat y controles tipo cápsula.

El estilo mezcla **Glassmorphism** de alta precisión (desenfoques multicapa, reflejos especulares en los bordes superiores y sombras ambientales suaves) con **Modernismo funcional** inspirado en macOS, priorizando la legibilidad del texto, las miniaturas multimedia nítidas y una jerarquía visual serena.

## Colors

La paleta parte de un verde esmeralda profundo (`#006033`) heredado de la identidad de WhatsApp, optimizado para cumplir con contraste WCAG AA sobre superficies translúcidas claras y oscuras, acompañado de tonos neutros ligeramente teñidos de salvia para una lectura descansada.

- **Primary:** Verde esmeralda para acciones principales, indicadores de mensajes no leídos, controles activos y acentos de estado.
- **Secondary:** Verde salvia suave para contenedores de filtros activos, chips y estados secundarios.
- **Surface & Glass:** Superficies claras luminosas (`#F6FBF3` / `#FFFFFF`) pensadas para usarse con opacidad translúcida (`bg-light-surface-container-lowest/75`, `backdrop-blur-2xl`) y bordes especulares blancos.

```yaml
colors:
  whatsapp-accent: "#25D366"
  glass-specular: "#FFFFFF"
  light:
    primary: "#006033"
    on-primary: "#FFFFFF"
    primary-container: "#0F7B45"
    on-primary-container: "#AEFFC4"
    secondary: "#44664D"
    on-secondary: "#FFFFFF"
    secondary-container: "#C5ECCC"
    on-secondary-container: "#496C53"
    tertiary: "#8E3440"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#AD4C57"
    on-tertiary-container: "#FFE8E8"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#F6FBF3"
    on-background: "#181D18"
    surface: "#F6FBF3"
    surface-dim: "#D6DBD4"
    surface-bright: "#F6FBF3"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F0F5ED"
    surface-container: "#EAEFE8"
    surface-container-high: "#E5EAE2"
    surface-container-highest: "#DFE4DC"
    on-surface: "#181D18"
    surface-variant: "#DAE6D9"
    on-surface-variant: "#3F4940"
    outline: "#6F7A6F"
    outline-variant: "#BECABD"
    inverse-surface: "#2C322D"
    inverse-on-surface: "#EDF2EA"
    inverse-primary: "#7BDA9A"
    shadow: "#000000"
    scrim: "#000000"
  dark:
    primary: "#7BDA9A"
    on-primary: "#00391C"
    primary-container: "#0F7B45"
    on-primary-container: "#AEFFC4"
    secondary: "#AAD0B1"
    on-secondary: "#153721"
    secondary-container: "#2C4E36"
    on-secondary-container: "#99BEA0"
    tertiary: "#FFB2B7"
    on-tertiary: "#601120"
    tertiary-container: "#AD4C57"
    on-tertiary-container: "#FFE8E8"
    error: "#FFB4AB"
    on-error: "#690005"
    error-container: "#93000A"
    on-error-container: "#FFDAD6"
    background: "#0F1510"
    on-background: "#DFE4DC"
    surface: "#0F1510"
    surface-dim: "#0F1510"
    surface-bright: "#353B35"
    surface-container-lowest: "#0A0F0B"
    surface-container-low: "#181D18"
    surface-container: "#1C211C"
    surface-container-high: "#262B26"
    surface-container-highest: "#313631"
    on-surface: "#DFE4DC"
    surface-variant: "#3F4940"
    on-surface-variant: "#BECABD"
    outline: "#889489"
    outline-variant: "#3F4940"
    inverse-surface: "#DFE4DC"
    inverse-on-surface: "#2C322D"
    inverse-primary: "#006D3B"
    shadow: "#000000"
    scrim: "#000000"
```

## Typography

La tipografía combina **Alata** para titulares de paneles y nombres destacados con **Instrument Sans** para mensajes, listas de chats y controles de interfaz, logrando una estética limpia y contemporánea equivalente al sistema de Apple en web. **Red Hat Mono** se reserva para marcas de tiempo técnicas o códigos de verificación.

```yaml
typography:
  display-lg:
    fontFamily: "Alata"
    fontSize: 36px
    fontWeight: 400
    lineHeight: 42px
    letterSpacing: -0.5px
  display-lg-mobile:
    fontFamily: "Alata"
    fontSize: 28px
    fontWeight: 400
    lineHeight: 34px
    letterSpacing: -0.25px
  headline-lg:
    fontFamily: "Alata"
    fontSize: 22px
    fontWeight: 400
    lineHeight: 28px
    letterSpacing: -0.2px
  headline-md:
    fontFamily: "Instrument Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.15px
  title-lg:
    fontFamily: "Instrument Sans"
    fontSize: 16px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  title-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  body-lg:
    fontFamily: "Instrument Sans"
    fontSize: 15px
    fontWeight: 400
    lineHeight: 22px
    letterSpacing: 0px
  body-md:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 400
    lineHeight: 16px
    letterSpacing: 0.1px
  label-lg:
    fontFamily: "Instrument Sans"
    fontSize: 14px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  label-md:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0.1px
  label-sm:
    fontFamily: "Instrument Sans"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 14px
    letterSpacing: 0.2px
  mono-sm:
    fontFamily: "Red Hat Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

La aplicación de escritorio utiliza una arquitectura de **paneles flotantes de vidrio** dentro de una ventana macOS con margen perimetral sobre el escritorio, siguiendo una escala base de `4px` y `8px`:

- **Rail lateral izquierdo (72px):** Navegación principal compacta (Chats, Llamadas, Estados, Multimedia, Ajustes) en una cápsula vertical translúcida.
- **Columna de conversaciones (340px):** Barra de búsqueda tipo píldora, filtros horizontales (`Todos`, `No leídos`, `Favoritos`, `Grupos`) y lista de chats con avatares, vista previa y badges de mensajes sin leer.
- **Lienzo principal de conversación (flexible):** Cabecera flotante translúcida con datos del contacto y acciones de llamada/videollamada/búsqueda, área central de mensajes con burbujas de cristal y cuadrícula multimedia, y barra inferior flotante tipo cápsula para redactar mensajes, adjuntar fotos o grabar notas de voz.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 12px
  gutter-lg: 16px
  gutter-xl: 24px
  section: 32px
  page-margin: 20px
```

## Elevation & Depth

La jerarquía visual se construye mediante **capas de cristal líquido (Liquid Glass)** en lugar de bordes opacos o sombras duras:

- **Ventana principal:** Vidrio esmerilado base (`backdrop-blur-2xl`) con opacidad del 65–75% y un borde especular sutil (`border-glass-specular/60`) que simula el bisel de cristal.
- **Controles flotantes (cabecera del chat, barra de redacción, rail lateral):** Mayor densidad óptica (`bg-light-surface-container-lowest/85` + `backdrop-blur-xl`), sombra ambiental difusa y reflejo superior sutil para despegarse del flujo de mensajes que pasa por debajo.
- **Burbujas de mensaje:** Las entrantes usan cristal blanco translúcido con sombra mínima; las salientes usan un tinte verde esmeralda translúcido o contenedor primario con texto de alto contraste.

## Shapes

Geometría orgánica y fluida característica de Apple: esquinas ampliamente redondeadas en contenedores principales y cápsulas completas (`9999px`) en botones de acción, filtros y barras de entrada. Al anidar elementos redondeados dentro de contenedores con padding, el radio interior se reduce proporcionalmente.

```yaml
rounded:
  sm: 8px
  DEFAULT: 12px
  md: 16px
  lg: 20px
  xl: 24px
  2xl: 28px
  full: 9999px
```

## Motion & Micro-interaction

Las transiciones imitan la fluidez física del cristal y los gestos de macOS: respuesta inmediata al pasar el cursor (`120ms`) y desaceleración orgánica al abrir paneles, previsualizaciones multimedia o menús contextuales. Se respetan las preferencias de `prefers-reduced-motion` y solo se animan `transform`, `opacity` y color.

```yaml
motion:
  state-change:
    duration: 120ms
    delay: 0ms
    timingFunction: ease-out
  surface-enter:
    duration: 240ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
  surface-exit:
    duration: 160ms
    delay: 0ms
    timingFunction: cubic-bezier(0.3, 0, 1, 1)
```

## Voice & Content Strategy

- **Tono:** Cercano, natural y claro en español neutro, sin tecnicismos innecesarios.
- **Capitalización:** Oración estándar (*sentence case*) en botones, pestañas y etiquetas (`Escribe un mensaje...`, `Buscar o empezar un chat`, `Fotos y videos`).
- **Tiempos y cifras:** Formato de hora consistente (`14:32`, `Ayer`, `12:05`) con `tabular-nums` en todas las marcas de tiempo y contadores de mensajes no leídos.
- **Contenido realista:** Nombres, conversaciones personales y archivos multimedia auténticos (fotos de viajes, notas de voz, reacciones con emoji) sin textos de relleno.

## Components

Component implementations live as individual HTML sticker sheet files in
`components/`. Each file contains the canonical, styled HTML components with
`<!-- COMPONENT: name -->` comment markers. Read each file before use.

- **Avatar** → `@components/avatar.html` — `avatar-image`, `avatar-editable`
- **Badge** → `@components/badge.html` — `badge-numeric`, `badge-dot`
- **Button** → `@components/button.html` — `button-primary`, `button-icon`, `button-with-icon`
- **Chip** → `@components/chip.html` — `chip-action`, `chip-input`, `chip-with-icon`
- **Searchbar** → `@components/searchbar.html` — `searchbar-standard`, `searchbar-with-suggestions`
