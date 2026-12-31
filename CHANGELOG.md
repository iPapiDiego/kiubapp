# Cambios

## 2.0.1 — 2026-12-31

### Corregido

- **Lo leído en otro dispositivo:** lo que lees en el teléfono u otro equipo baja el número aquí al momento, también con las confirmaciones de lectura activadas, en grupos y estados, y aunque el aviso llegue antes que el mensaje.
- **Respuestas desde otro equipo:** si respondiste desde otro equipo, lo anterior cuenta como leído; los contadores viejos así se corrigen una sola vez al abrir.
- **Número general:** cuenta chats sin leer, no mensajes; cada chat sigue contando sus mensajes.
- **Marcar como no leído:** ya no se borra solo al unir dos identificadores del mismo contacto.
- **Menús en Linux:** usan el color, el borde y el resaltado del tema, sin el aro verde al usar el ratón. Claro y Oscuro siguen opacos.

### Antes de actualizar

- Los chats leídos en el teléfono **antes** de esta versión pueden conservar su número hasta que los abras una vez; WhatsApp no reenvía ese aviso.
- La base de chats solo gana tablas nuevas. Volver a la 2.0.0 no se ha probado.

### Probado

- Pruebas automáticas; la lectura en vivo desde el teléfono, comprobada en un Mac con una cuenta real; los menús, vistos en un CachyOS con KDE y Wayland. Sin comprobar: que las lecturas hechas con la app cerrada lleguen al volver a abrirla.

## 2.0.0 — 2026-12-30

### Novedades

- **Copia automática de los chats:** antes de abrir la base, la app guarda y comprueba una copia cifrada de `chats.db` en `wa/copia` (nunca copia `session.db`). Si la copia falla o no cabe, los chats siguen guardados en este equipo y puedes reintentar o elegir **Abrir sin copia**; en ese caso no se hace la copia de esta actualización.
- **Restaurar copia:** en **Ajustes > Almacenamiento**, o desde el aviso si la base parece dañada, puedes recuperar la última copia válida de la cuenta actual. Restaurar cambia el historial actual por el de la copia (el anterior se aparta en `antes-de-restaurar-*`), así que pueden perderse los mensajes recibidos después de la copia y volver chats vaciados o mensajes borrados.
- **Informe de fallos:** en **Ajustes > Acerca de > Crear informe de fallos** ves el texto completo antes de guardarlo o copiarlo. Incluye la versión, el sistema, el tema, el estado del almacén y de la conexión y los últimos 50 fallos agrupados por código (veces y primera y última hora). Si una orden fue rechazada se muestra su nombre de una lista cerrada, sin argumentos ni identificadores. Nunca nombres, números, mensajes ni rutas; se genera en tu equipo, no usa la red y no se envía solo.
- **Nuevo chat:** «Nuevo chat» en Chats abre una lista con tus contactos guardados y tú. Al escribir un nombre o número filtra sin conexión; con un número o un enlace `wa.me` o `api.whatsapp.com`, pulsa **Buscar** o Intro para comprobarlo. Las comprobaciones se limitan a 10 por minuto y se recuerdan 10 minutos en memoria sin guardar los fallos. Si ya existe conversación se abre la existente. No hay búsqueda por nombre de usuario porque la librería de WhatsApp no la ofrece.
- **Mensajes de bots y empresas:** los botones, listas, plantillas, mensajes interactivos, productos y pedidos se ven como texto, igual que las respuestas y opciones elegidas; no son pulsables. Lo que no se reconoce muestra «Ábrelo en tu teléfono para verlo». Los mensajes antiguos no se recuperan porque no se guardó su contenido original.
- **Menús y diálogos:** siguen el tema, la transparencia y el acento de **Apariencia**. En macOS, los menús se ven como una burbuja de mensaje recibida, también sobre fotos: mientras están abiertos no se pinta lo que queda debajo. Diálogos, avisos y el resto de temas mantienen la superficie del tema, con texto, iconos y **Eliminar** en rojo legibles sobre fondos claros y oscuros; en Linux el fondo es opaco y sin desenfoque.
- **Controles de Ajustes y tarjeta de enlace:** los desplegables, horas, botones y casillas de Ajustes comparten tamaño, superficie y foco del tema. La tarjeta de enlace usa el color del tema y la burbuja se ajusta a su ancho sin huecos.
- **Visor de fotos:** la foto se amplía dentro de un recuadro fijo con una transición de 200 ms que se puede interrumpir; se ve sin fondo y pulsar la zona vacía cierra solo a tamaño normal.
- **Listas de Chats, Archivados y Canales:** conservan su posición al ocultarse y nunca pintan una ventana vacía. Chats y Archivados recuerdan su último chat o contacto y lo reabren al volver, salvo que la app se bloquee o que el chat se archive o se borre. Entrar en Canales o Comunidades no borra la selección de Chats.
- **Pantalla del icono:** en **Ajustes > Apariencia > Nombre e icono**, **Elegir imagen** guarda una imagen propia como opción «Tu imagen»; queda guardada aunque elijas otro icono, y **Restaurar** vuelve al nombre y al icono originales.
- **Tarjeta del enlace al enviar rápido:** si envías un texto con un enlace mientras su vista previa aún se está preparando, el mensaje espera como máximo 2 segundos para incluir la tarjeta; si no llega a tiempo, sale como texto normal sin perderse ni duplicarse.

### Corregido

- **Menús oscuros o grises:** en macOS los menús se ven exactamente como una burbuja recibida, también sobre fotos: en vez de oscurecerse, el contenido de debajo deja de pintarse mientras están abiertos. La opción resaltada sigue el tema y el acento.
- **Clic derecho en la nada:** el menú del mensaje solo se abre sobre la burbuja, sus medios o sus reacciones; en el hueco vacío no aparece nada y, si había un menú abierto, se cierra.
- **Espera al almacén listo:** la pantalla de vinculación y la carga de chats esperan a que el almacén cifrado esté listo antes de consultar el puente; mientras falta el llavero no se repite la consulta del estado una y otra vez.

### Antes de actualizar

- La 2.0.0 guarda sola una copia cifrada de tus chats (`wa/copia/chats.db`, nunca `session.db`) antes de abrir la base. Si la copia falla o no cabe, puedes reintentar o abrir sin copia.
- La base de chats no cambia de formato en esta versión, así que volver a la 1.8.0 no debería impedir abrir tus chats; no se ha probado esa vuelta. La 1.8.0 no conoce la copia nueva y la deja como está.

### Probado

- Pruebas automáticas; usada en un Mac con una cuenta real. Sin probar en un escritorio Linux real. «Restaurar copia» sin probar con datos reales. Firma ad hoc: macOS puede volver a pedir la contraseña del llavero.

## 1.8.0 — 2026-12-29

### Novedades

- **No leídos:** leer o responder en otro dispositivo actualiza el contador, también si se lee solo una parte; un mensaje que llega tarde cuenta una vez.
- **Ediciones y borrados:** las ediciones y borrados que llegan antes que el mensaje se aplican al llegar; las ediciones con cifrado nuevo corrigen el original en vez de salir como mensaje no compatible; los mensajes editados del historial se ven editados.
- **«Esperando el mensaje»:** cuando un mensaje aún no se puede descifrar se muestra «Esperando el mensaje»; se sustituye al llegar el real y no envía «leído» antes.
- **Vaciar un chat:** vaciar un chat en el móvil lo vacía aquí y conserva los destacados.
- **Avisos de grupo:** los avisos de grupo aparecen dentro del chat.
- **Menús:** al mover el foco por una opción el menú ya no tiembla ni se desplaza el texto; los iconos se renuevan con un mismo tamaño, rejilla y color (neutro, acento al enfocar y rojo en Eliminar).
- **Reenviar:** el diálogo enseña fotos y vista previa de los mensajes, busca con icono, muestra fichas de los destinos elegidos y pide confirmación con la misma vista previa y los destinatarios con su foto.
- **Documentos:** insignia por tipo (PDF, Word, Excel, PowerPoint, texto, comprimido u otro), nombre en dos líneas, vista previa de la primera página en Mac y **Abrir** para PDF, texto y documentos de Word, Excel y PowerPoint sin macros; los formatos con macros o antiguos solo se guardan.
- **Enlaces:** los enlaces con páginas grandes como los de YouTube ya muestran tarjeta, y el título y la descripción se leen mejor; la tarjeta y la burbuja se ajustan a su ancho sin huecos.

### Antes de actualizar

- La base de chats añade tablas; volver después a la 1.6.1 podría mostrar de nuevo mensajes de chats vaciados. Se recomienda hacer una copia antes.

### Probado

- Pruebas automáticas y demo; sin probar todavía con una cuenta real, ni una revisión visual de las filas nuevas, ni en un escritorio Linux real.

## 1.6.1 — 2026-12-27

### Corregido

- La app se congelaba al ver la información de un chat con fotos o vídeos.
- Con dos chats abiertos, la información aplastaba la conversación.
- Con dos chats abiertos ya no hay borde verde ni etiqueta «Activo»; el chat activo se marca en la lista.
- «Abrir al lado» seguía apareciendo en chats ya abiertos.
- Al volver a un chat podía verse un instante un mensaje antes de su edición.
- La ficha de una persona tiene su botón de cerrar, y la información abierta sobre un chat ya no deja ver el texto de detrás.

### Más rápido

- La lista de chats aparece antes: la primera página se pinta en cuanto llega y el resto se completa debajo sin mover lo que ya se ve.
- La galería y los destacados cargan antes.
- La información de chats y personas muestra primero lo guardado y se actualiza después.
- Las comunidades se ven también sin conexión.
- Las fotos de perfil muestran antes la que ya estaba guardada y se actualizan detrás.

### Antes de actualizar desde la 1.3.0

- La 1.6.0 cifra tus chats en su primer arranque y hace una copia de comprobación; puede tardar unos minutos y, al terminar, la 1.3.0 ya no puede abrir esos chats. En Linux hace falta `gnome-keyring` o KWallet. El detalle está en la entrada de la 1.6.0.

### Probado

- En macOS la app ya se usa con una cuenta real de WhatsApp, donde aparecieron estos fallos corregidos. Sigue sin probarse en un escritorio Linux.

## 1.6.0 — 2026-12-27

Esta versión salta de la 1.3.0 a la 1.6.0: reúne los cambios preparados para las tres versiones.

### Antes de actualizar

- **Los chats se cifran una sola vez:** la primera vez que abras la 1.6.0, la app muestra «Protegiendo tus chats…» y cifra las bases de datos con una clave nueva que guarda en el llavero del sistema. Puede tardar unos minutos; no cierres la app mientras termina.
- **La 1.3.0 ya no podrá abrirlos:** en cuanto termina la migración, los chats quedan cifrados y la 1.3.0 no puede leerlos. Antes de actualizar conviene copiar la carpeta de datos con la app cerrada (en macOS, `~/Library/Application Support/com.whatsapp-app.desktop`; en Linux, `~/.local/share/com.whatsapp-app.desktop`).
- **Linux necesita llavero:** para abrir los chats hace falta `gnome-keyring` o KWallet (Secret Service). Sin llavero, la app no abre los chats y ofrece **Reintentar**. El `.deb` y el `.rpm` recomiendan uno; en Arch y con el AppImage se instala a mano.
- **Probado en macOS:** la 1.6.0 ya se usa con una cuenta real de WhatsApp en macOS, donde aparecieron los fallos que corrige la 1.6.1. Sigue sin probarse en un escritorio Linux real. El cifrado y su migración se han probado con bases sintéticas y un llavero simulado; faltan un apagón y un disco lleno reales.

### Tus chats van cifrados

- La sesión de WhatsApp, los chats y su historial (mensajes, borradores y sus menciones, frases rápidas, votos de encuesta y biblioteca de stickers) y las copias de los adjuntos que no se pudieron enviar se guardan **cifrados** en disco. La clave vive en el llavero del sistema (Llavero de macOS; `gnome-keyring` o KWallet en Linux), nunca en un archivo de texto.
- La primera vez que arranca la 1.6.0 sobre datos de la 1.3.0, la app copia, comprueba y sustituye cada base; si se corta a mitad, se recupera al volver a abrir. Si no cabe la copia, no toca nada y avisa.
- Las copias en claro de adjuntos fallidos de la 1.3.0 se cifran solas en segundo plano; una copia alterada se rechaza sin borrarla.
- Si falta la clave o falla el llavero, la app no borra nada y ofrece **Reintentar**; cuando la clave ya no se puede recuperar ofrece **Vincular de nuevo**, que aparta los chats a una carpeta privada sin borrarlos y empieza de cero.
- Siguen sin cifrar la caché multimedia, las vistas previas pendientes de enviar, los avatares y las copias temporales privadas de foto de estado o de importar stickers. El cifrado protege si alguien copia la carpeta o el disco, pero no si ya controla tu cuenta del equipo con el llavero abierto; tampoco detecta si alguien manipula los archivos a propósito.
- Sin un certificado propio, macOS puede volver a pedir permiso del llavero en cada versión.

### Uso diario

- **Deshacer envío (textos):** al enviar un texto aparece «Enviando en N s» con Deshacer; nada llega a WhatsApp hasta que pasa el plazo. Se ajusta en **Ajustes > Chats** (5 s por defecto, 10, 20 o apagado) y también vale Cmd/Ctrl+Z con el cuadro vacío. Devuelve texto, menciones, cita y vista previa; si ya había texto nuevo, se conserva. Solo se puede deshacer el último texto de cada chat: otro envío, archivo o nota lo libera. Si la app se bloquea sola o se cierra antes del plazo, no se envía y queda como borrador (sin cita ni vista previa); «Bloquear ahora» lo envía antes de bloquear. Al cerrar sesión o cambiar de cuenta se descarta. Adjuntos y notas de voz no se deshacen.
- **Paleta de comandos (Cmd/Ctrl+K):** va a un chat, sección, ajuste o acción sin esperar a la red y sin distinguir tildes ni mayúsculas; se maneja con flechas, Inicio/Fin, Intro y Esc y deja el foco donde estaba y el borrador intacto. Sus acciones no envían mensajes ni borran nada.
- **Modo presentación (Cmd/Ctrl+Shift+P):** tapa nombres, números, mensajes, fotos, citas, vistas previas y estados con franjas suaves; los avisos del sistema salen sin nombre, texto ni foto. Se enciende en **Ajustes > Privacidad** y se recuerda al reiniciar, aplicándose antes del primer pintado. No es una medida de seguridad: los datos siguen guardados y se ven al apagarlo.
- **Exportar a PDF:** con mensajes seleccionados (Cmd/Ctrl+Shift+S), «Exportar a PDF» abre el diálogo de impresión del sistema para guardarlo donde elijas (hasta 100 mensajes). Incluye autor, hora, texto con formato, cita, reacciones y fotos ya descargadas; no descarga nada, no marca como leído ni avisa. Excluye «ver una vez» y no funciona bloqueada o con el modo presentación.
- **Frases rápidas:** en **Ajustes > Chats** se crean, editan, ordenan y borran frases con atajo (`/precio`). Al escribir `/` al inicio o tras un espacio, Intro o Tab inserta el texto sin enviarlo; sustituye `{nombre}`, `{fecha}` y `{hora}` y se guarda cifrada en `chats.db`.
- **Dos chats lado a lado:** «Abrir al lado» en el menú del chat, Cmd/Ctrl+clic en la lista o Cmd/Ctrl+Intro en la paleta abre un segundo chat a la derecha, con su propio cuadro, borrador, adjuntos, búsqueda y desplazamiento. El divisor se arrastra o se mueve con el teclado; si la ventana es estrecha, queda solo el panel activo.

### Mensajes nuevos

- **Stickers:** pestaña junto al emoji con recientes y guardados; un clic envía. «Añadir sticker» acepta `.webp` de hasta 512 px y 1 MB (500 KB si es fijo); la biblioteca se guarda cifrada en `chats.db`.
- **Encuestas y votos:** pregunta y de 2 a 12 opciones distintas, con una o varias respuestas; se vota, cambia o quita el voto en encuestas propias y recibidas y se ven los resultados que conoce el equipo. Las recibidas antes de la 1.6.0 se ven como «Encuesta».
- **Ubicación:** coordenadas o enlace de Google Maps, Apple Maps u OpenStreetMap (también `geo:`), con nombre opcional; se interpreta en el equipo, sin internet, mapa ni conexión. Los enlaces cortos no se resuelven. La burbuja abre el mapa en el navegador.
- **Contactos:** de 1 a 10 personas con buscador, que dice qué número se comparte; se envían como tarjeta (vCard) y desde una recibida se puede copiar el número o abrir el chat.
- **Estados con foto:** en **Estados > Mi estado**, «Estado con foto» publica una foto JPEG o PNG con texto opcional (hasta 700 caracteres), pide confirmación con quién la verá, quita metadatos (GPS, cámara) y reduce a 1600 px. Se puede eliminar.

### Visor, enlaces y estados

- **Zoom en el visor de fotos:** botones, `+`/`-`, doble clic, rueda con Cmd/Ctrl o pellizco hasta 5 veces; sigue al puntero y se puede arrastrar la foto ampliada sin cerrar el visor. Al cambiar de foto o cerrar vuelve a 1x; Esc cierra, los vídeos no cambian y se respeta «reducir movimiento».
- **Vista previa de enlaces:** al escribir un `http`/`https` aparece una tarjeta con imagen, título, descripción y dominio, que se puede quitar con la × para ese borrador; viaja con el mensaje también en citas y menciones y, si falla, el texto se envía igual. Interruptor en **Ajustes > Privacidad** (encendido por defecto); apagado o con la app bloqueada no se consulta nada. Solo comprueba IP públicas, puertos 80/443, sin cookies ni referer, máximo 3 redirecciones y 5 s; miniatura solo con JPEG, PNG o GIF.
- **Estados desde el chat:** anillo de color en la foto de la lista y de la cabecera si hay estado nuevo, gris si ya se vio; la foto abre el estado y el resto de la fila el chat, también con el menú o el teclado. Al terminar, cerrar o pulsar Esc se vuelve al mismo chat con borrador y posición intactos; solo se marca visto lo mostrado.

### Dependencias

- El sidecar cambia `modernc.org/sqlite` por `ncruces/go-sqlite3` 0.39 con Adiantum (sin CGO). En Rust se declaran `ring` (ya estaba por rustls), `base64`, `zeroize` y `libc`. whatsmeow se actualiza a la revisión `64f7de68a738`.

### Sin probar todavía

- La versión 1.6.0 ya se usa con una cuenta real de WhatsApp en macOS; los fallos encontrados se corrigen en la 1.6.1. Sigue sin probarse en un escritorio Linux real. El cifrado, la migración desde la 1.3.0 y la conversión de adjuntos fallidos se han probado con bases y archivos sintéticos, un llavero simulado y un sidecar de prueba; faltan un apagón, un disco lleno y un llavero real en Linux.
- Lo visual (zoom, vistas previas de enlaces, estados desde el chat, paleta, modo presentación, dos chats, stickers, encuestas, ubicación, contactos y estados con foto) se ha probado con pruebas automáticas, el modo demo y recorridos sin ventana; faltan la revisión en pantalla y algunas pruebas en la app abierta. El diálogo de impresión de PDF no se ha probado en Mac ni en Linux.
- Enviar stickers, encuestas, ubicaciones, contactos y estados con foto, confirmar los votos del historial con WhatsApp y usar deshacer envío en la app abierta queda pendiente; la cola, el bloqueo y la salida se prueban con un escritor y un supervisor simulados. Las notas de voz fallidas no se conservan, y las encuestas, ubicaciones y contactos recibidos antes de la 1.6.0 no tienen datos.

## 1.3.0 — 2026-12-25

### Audios y archivos

- Puedes enviar audios `.m4a`, `.mp3`, `.wav` y `.ogg`/`.opus` como audio, y documentos `.zip`, `.md` y `.json` además de los formatos de oficina que ya había.
- La app mira el contenido real del archivo, no solo su nombre: se rechazan los disfrazados (HTML, scripts, ejecutables, texto o vídeo con nombre de audio) y los dañados.
- Los audios propios muestran su duración cuando se puede calcular (WAV, Ogg/Opus o Vorbis, M4A y MP3); si no, se envían igual sin ella.
- Los documentos de texto (`.txt`, `.csv`, `.md` y `.json`) pueden mencionar etiquetas HTML o `<script>` dentro; solo se rechazan si el archivo es HTML de verdad (empieza por una etiqueta HTML) o empieza por `#!`.
- Si algo no vale, la bandeja y la burbuja explican el motivo: formato no admitido, demasiado grande (64 MB en fotos y vídeos; 100 MB en audios y documentos) o sin conexión. Al elegir o soltar varios archivos, avisa cuántos no se añadieron y por qué.

### Pegar imágenes

- Copia una o varias imágenes (PNG, JPEG o WebP; en Mac también TIFF, que se convierte a PNG) y pulsa Cmd+V (Mac) o Ctrl+V (Linux) en el chat: se añaden a la bandeja con vista previa, hasta 20, y nada se envía hasta pulsar Enviar. También sirven imágenes copiadas desde Finder o el gestor de archivos.
- Si el portapapeles trae solo texto normal, se pega el texto. Si Rust no encuentra imagen pero sí texto, lo pega en el cuadro.
- Límite de 64 MB por imagen (el TIFF de Mac admite hasta 256 MB antes de convertirlo y el PNG resultante también queda en 64 MB), lado máximo 12.000 px y 50 MP. Si no vale, avisa con los mismos motivos de formato no admitido o demasiado grande.
- En Linux, pegar no bloquea la ventana: si el portapapeles tarda más de 5 s en responder, avisa con el error de pegado.
- No se puede pegar al editar, mientras grabas voz, en canales o difusión ni con la bandeja llena.

### Adjuntos fallidos

- Si un adjunto (foto, vídeo, audio, documento o imagen pegada) no se puede enviar, ya no se pierde al cerrar la app: vuelve a su chat con Reintentar y Descartar. Nunca se reenvía solo.
- Se guarda una copia sin cifrar en los datos privados de la app, igual que `chats.db`: hasta 50 archivos y 1 GB por cuenta, dejando 1 GB libre en el disco. Se borra al enviarse, descartarse o cerrar sesión; al cambiar de cuenta deja de mostrarse y se limpia al abrir chats. **Borrar caché** no la elimina.
- Las notas de voz no se conservan: si falla su envío y cierras la app, no se pueden reintentar.

### Menciones en grupos

- En los grupos, escribe `@` al inicio o después de un espacio y elige a quién mencionar: la lista se filtra por nombre o número sin distinguir tildes y se maneja con flechas, Enter, Tab, Esc o ratón. Respeta la composición de texto del sistema (IME).
- En el cuadro se ve `@Nombre`; al enviar, el mensaje llega con la mención real (`@usuario` y el identificador de la persona, sea teléfono o LID). Si borras o cambias el texto de una mención, deja de contar. Se conservan al responder y al reintentar un envío fallido; como máximo 50 por mensaje.
- La lista se coloca encima de los avisos, la cita y la bandeja de adjuntos del compositor, se recoloca si aparecen o desaparecen y reduce su altura si falta sitio. Ya no aparece la propia persona, no se repite el número cuando el nombre ya es ese número y los nombres largos se ven en dos líneas con el nombre completo al pasar el ratón y para lectores de pantalla.
- Las menciones funcionan también en el pie de fotos, vídeos y documentos (no en audios), y se conservan en los reintentos.

### Borradores

- Lo que escribes sin enviar se conserva por chat al cerrar y volver a abrir la app, también sus menciones.
- Se guarda en `chats.db`, sin cifrar, igual que los chats y los mensajes; no ocupa la caché multimedia y **Borrar caché** no lo elimina. Se conservan hasta 500 chats con borrador.
- Al bloquear se oculta de la vista hasta desbloquear; al cerrar sesión se borra de este equipo. Si el cierre de sesión no se confirma, los borradores se conservan y puedes reintentarlo.

### Actualizar Linux desde la app

- En `.deb`, `.rpm` y Arch, **Ajustes > Acerca de > Actualizaciones** ofrece **Actualizar**: descarga el paquete firmado de tu distribución, pide la contraseña del sistema cuando el gestor la necesita y lo instala con `apt`, `dnf`/`zypper` o `pacman`; después, **Reiniciar para actualizar**.
- La contraseña la pide el sistema (polkit); la app no la ve ni la guarda. Solo se instala un paquete firmado de KiubApp para tu arquitectura.
- Si algo falla (sin conexión, firma, permiso cancelado, dependencias o gestor ocupado), sigues en tu versión y **Descargar la nueva versión** abre GitHub como respaldo.
- **La 1.3.0 se instala a mano:** el botón **Actualizar** de los paquetes llega con esta versión, así que sirve a partir de la versión siguiente. La actualización automática de fondo sigue solo en Mac y AppImage.

### Linux solo Wayland

- Linux ya solo usa Wayland: se quitaron X11 y XWayland del desenfoque y de los gráficos.
- Si abres la app en una sesión X11 o sin Wayland, muestra un aviso claro y se cierra sin crear ventana. Se comprueba que la sesión Wayland sea real (que exista su socket), no basta una variable del entorno.
- El AppImage también arranca en Wayland sin variables tuyas: la app fija el backend de Wayland antes de crear la ventana.
- Las pruebas de arranque, de pintado y de rendimiento usan weston sin pantalla (Wayland) en lugar de Xvfb.

### Dependencias

- El motor de WhatsApp y las herramientas que preparan la interfaz se han actualizado a sus últimas versiones; sin dependencias nuevas.

### Sin probar todavía

- Enviar audios y documentos nuevos (también textos que mencionan HTML) y menciones (también en pies de foto, vídeo y documento) con una cuenta real de WhatsApp: se probaron con datos simulados.
- Pegar imágenes en la app real: no se ha usado el portapapeles real ni el pegado en la app abierta; las pruebas usan archivos y portapapeles simulados. En Linux ya compila en GitHub; sigue sin probarse pegar imágenes en un escritorio Linux real.
- Recuperar adjuntos fallidos tras cerrar y reabrir la app: no se ha probado en la app real ni con una cuenta real; las pruebas usan datos simulados y falta comprobar que WhatsApp no duplica el mensaje al reintentar con el mismo identificador.
- La lista de menciones en la app nativa: se comprobó en el navegador (modo demo), no en la app Tauri ni en WebKitGTK.
- Borradores en la app real: no se han usado en la app abierta; el bloqueo, la salida, el cierre de sesión y la recuperación se prueban con un escritor y un supervisor simulados. Al bloquear o salir se pueden perder hasta los últimos 150 ms de escritura que aún no habían llegado a Rust.
- El botón **Actualizar** completo en un equipo real (descarga y contraseña): el ayudante se probó con `apt`, `dnf`, `zypper` y `pacman` reales en contenedores (Ubuntu 22.04 y 24.04, Debian 12 y 13, Fedora, openSUSE Tumbleweed y Arch), incluida una actualización real desde un paquete anterior de prueba, pero falta probar el botón de principio a fin (incluido el diálogo de contraseña de polkit) en un equipo real.
- El código de Linux ya compila en GitHub, y la apertura de la app en Wayland sin pantalla y las pruebas de humo, pintado y rendimiento en weston pasaron en contenedores; sigue sin probarse pegar imágenes en un escritorio Linux real.

## 1.2.0 — 2026-12-25

### Mensajes y archivos

- Los mensajes de ver una sola vez dejan un aviso para abrirlos en el teléfono: WhatsApp no envía su contenido a los dispositivos vinculados.
- Los stickers con audio tienen un botón de sonido; solo suenan al pulsarlo.
- Los documentos muestran bien su icono, se abren también si son `.md`, `.csv` o `.json` y se guardan con su nombre original.

### Chats y nombres

- Al abrir un chat, el cursor va directo al cuadro de texto, salvo que estés buscando, grabando o con una ventana abierta.
- Los nombres siguen este orden: tu agenda, el nombre público, el nombre de empresa verificado y el número. Un signo suelto ya no cuenta como nombre.

### Carga del historial

- El porcentaje sigue solo la carga completa y ya no se queda en 99 % por las cargas parciales.
- La app ya no pide mensajes antiguos al teléfono por su cuenta; llegan al subir en el chat o con «Buscar más».

## 1.1.0 — 2026-12-23

Incluye lo que iba a salir como 1.0.2, que no se publica.

### Nombre e icono

- La app se llama **KiubApp**, cliente de escritorio no oficial para WhatsApp. No tiene relación con WhatsApp ni con Meta.
- Icono nuevo (K-globo) y otros cinco para elegir: ¿Quiubo?, Cruce, Voz, Apertura y Q de Quiubo.
- En **Ajustes > Apariencia** puedes cambiar el nombre, elegir icono o una imagen tuya y volver a lo original.
- Si vienes de la 1.0.1 o anterior, conservas el nombre «WhatsApp» hasta que lo cambies. Tu sesión, chats y PIN siguen donde estaban.

### Notas de voz

- Las barras muestran el volumen real. Puedes pulsar o arrastrar en ellas, o usar las flechas, para ir a un punto.
- La pausa conserva la posición, se recuerda la velocidad y sigue sola la siguiente nota seguida de la misma persona.
- El audio no se pierde al desplazarte por el chat; se para al cambiar de chat, grabar, recibir una llamada o bloquear.

### Personas y grupos

- Pulsa la foto o el nombre de alguien (también en menciones, citas y la lista de miembros) para ver su ficha.
- La información del grupo muestra descripción, creador, miembros con buscador, permisos, comunidad, fotos, documentos, enlaces y el mensaje fijado.
- Las menciones se ven con nombre.

### Mensajes

- Reenvía a hasta 5 chats, como mucho 30 envíos por vez, con pausa entre ellos y opción de cancelar. Lo «Reenviado muchas veces» va a un chat cada vez.
- Selecciona varios mensajes (⌘⇧S o Ctrl+Mayús+S) para reenviar, destacar, copiar o eliminar.
- Edita tus mensajes hasta 15 minutos después de enviarlos; las menciones se conservan.
- Elimina para ti (solo en este equipo) o para todos; los ajenos, solo si eres administrador del grupo.
- Fija mensajes 24 horas o 7 días.
- Consulta cuándo se entregó, leyó o reprodujo un mensaje tuyo.
- Copia imágenes, comparte archivos (solo en Mac) y responde en privado desde un grupo.

### Avisos y sonidos

- Ajustes por tipo de aviso, cada uno con su sonido: propio, del sistema o un archivo tuyo.
- Tono de llamada, sonido por chat y «No molestar» (1 hora, 8 horas, hasta mañana o a diario).
- Responder y marcar como leído desde el aviso (en Linux, si el escritorio lo admite). Nada de esto aparece con la app bloqueada o con «Mostrar nombre y texto» apagado.
- Botón para enviar un aviso de prueba.
- Al bloquear, cerrar sesión o apagar «Mostrar nombre y texto» se retiran los avisos ya entregados (en Linux, hasta donde lo permita el escritorio). Si respondes desde un aviso con la app bloqueada, te pide desbloquear en vez de perder la respuesta sin avisar.

### Llamadas

- La app sigue sin contestar llamadas: avisa para que contestes en el teléfono.
- En Mac, «Abrir WhatsApp oficial» solo aparece si la app oficial está instalada.

### Actualizaciones

- Con el repositorio público, buscar, descargar e instalar funciona **sin permiso de GitHub**.
- Si el repositorio es privado (o todavía no hay versión), aparece «Configurar permiso», sin error en rojo.
- El permiso de GitHub es opcional. Si ha caducado y el repositorio es público, la app sigue sin él y lo avisa.
- Si GitHub limita las consultas, lo explica y reintenta más tarde.
- El repositorio pasa a llamarse `kiubapp`; quien tenga la 1.0.1 sigue recibiendo actualizaciones por redirección.

### Instalación y licencia

- En Linux los paquetes pasan a llamarse `kiub-app` (`.deb`, `.rpm`) y `kiubapp` (Arch) y reemplazan a los anteriores. El script es `kiubapp.sh`.
- El proyecto se publica con la licencia GPL-3.0 (GPL-3.0-only).
- Los instaladores llevan la licencia y los textos de licencia de los componentes de terceros.

### Sin probar todavía

- Volver a la 1.0.1 conserva los datos, pero al importar historial puede mostrar en la vista previa de la lista un mensaje que borraste «para mí» (el mensaje en sí no vuelve).
- Contra WhatsApp real: reenvíos, edición, borrados, fijado, confirmaciones por persona y datos de personas y grupos.
- Avisos y sonidos reales en la app instalada; «Compartir…» y «Copiar imagen».
- Audio real de las notas de voz en la app de escritorio.
- Linux en un equipo real: avisos, portapapeles, icono y menú personalizados, y el reemplazo de los paquetes antiguos.
- Cambio de nombre e icono con la app abierta (menús, bandeja y Dock).
- Actualizar desde la 1.0.1 contra GitHub, con el repositorio ya público y renombrado.

## 1.0.1 — 2026-12-23

### Llamadas

La app no contesta llamadas: avisa para que contestes en el teléfono.

- El aviso de llamada entrante se ve en cualquier sección y sobre Ajustes, con «Rechazar» y «Abrir WhatsApp oficial».
- También sale una notificación del sistema según tus ajustes de avisos. Los chats silenciados no suenan y con la app bloqueada no aparece el nombre. En Mac suena aunque tengas la app delante; en Linux, en ese caso, solo se ve.
- Si nadie contesta ni rechaza, queda un aviso de «Llamada perdida», sin sonido.
- Las llamadas aparecen dentro de su chat y en la lista de chats. Las antiguas no crean chats nuevos.
- Una llamada antigua que llega al reconectar ya no suena, y la contestada en otro dispositivo no queda como perdida.
- En Mac, «Abrir WhatsApp oficial» abre la app oficial y avisa si no está instalada.

### Enlaces

- Los enlaces que recibes muestran imagen, título, descripción y dominio cuando el mensaje ya los trae. La app no visita la página.

### Grupos

- Cada mensaje de otra persona muestra su nombre, con un color propio, y su foto. En varios seguidos de la misma persona, solo en el primero.
- Las fotos de personas distintas ya no se juntan en la misma cuadrícula.
- Los mensajes antiguos que se guardaron sin nombre muestran el del contacto si ya se conoce.
- «Escribiendo…» dice quién: «Ana está escribiendo…», «Ana y Luis están escribiendo…» o «3 personas están escribiendo…», en el chat y en la lista.

### Chat

- Al llegar un mensaje, «Escribiendo…» desaparece en el momento y la lista lo muestra enseguida (antes podía tardar unos segundos).
- La animación de un mensaje ya no se repite al volver al chat ni se corta, y al enviar con cita o foto el chat ya no da un segundo salto.

### Velocidad y ventana

- Galería, Destacados, Llamadas y Comunidades muestran al entrar lo último cargado y se actualizan por detrás. Al reconectar, Galería y Destacados ya no se quedan en «Cargando…».
- Ajustes > Almacenamiento enseña el último uso conocido mientras lo vuelve a medir.
- Al bloquear, Estados, Llamadas, Comunidades, Perfil y las fotos de avatar se sueltan de la memoria.
- En Mac, al cambiar de sección la ventana ya no se oscurece un instante en los temas de cristal.

### Actualizaciones

- La app se actualiza sola: descarga la versión nueva, comprueba su firma y la deja lista. Nunca reinicia por su cuenta. Se puede apagar en Ajustes > Acerca de con «Actualizar automáticamente».
- También busca una vez al día mientras sigue abierta y al volver de suspensión o desbloquear.
- La primera versión con esto se instala a mano; las siguientes ya llegan solas.
- «Buscar actualizaciones» ya no aparece apagado sin explicación. Si la versión no se puede actualizar sola, lo dice y ofrece «Ver versiones en GitHub».
- Si falta el permiso de GitHub, el botón dice «Configurar permiso» y te lleva a su campo.
- Mientras busca, descarga o instala, el botón dice lo que está haciendo.

### Linux

- Se instala como una app normal: se descarga el `.deb` o el AppImage con el navegador, sin terminal.
- Paquetes nuevos: `.rpm` para Fedora y openSUSE, y `.pkg.tar.zst` para Arch, Manjaro y EndeavourOS. `whatsapp.sh` los instala y desinstala.
- `whatsapp.sh` instala y actualiza desde un archivo ya descargado; GitHub CLI queda como opción avanzada.
- En los paquetes que no se actualizan solos, Ajustes > Acerca de lo avisa y ofrece «Descargar la nueva versión».
- El `.deb` y el AppImage incluyen la ficha para las tiendas de apps y ya no repiten dependencias.
- La publicación prueba el arranque de cada paquete en contenedores limpios antes de crear el borrador.

### Sin probar todavía

- Un equipo Linux real.
- La actualización automática de principio a fin.

## 1.0.0

Primera versión estable de este cliente de escritorio de WhatsApp.

**Solo para Mac con Apple Silicon (M1 o posterior, macOS 13 o posterior) y Linux de 64 bits (x86_64).** No hay instalador para Mac con Intel ni para Linux ARM.

### Qué puedes hacer

- Vincular tu cuenta con un código QR o con tu número de teléfono. Los chats se guardan en tu equipo.
- Usar chats, grupos, comunidades, canales y estados.
- Enviar fotos, vídeos y documentos con vista previa, y grabar notas de voz.
- Buscar mensajes, destacarlos, reaccionar y ver la galería.
- Ver si la otra persona está en línea, escribiendo o cuándo estuvo por última vez, cuando WhatsApp lo informa.
- Ver los mensajes nuevos al momento, en la lista y en el chat abierto.
- Jugar o trabajar con la app de fondo: a los 3 minutos sin verse descansa (suelta cachés y para relojes) y sigue recibiendo mensajes y avisos.
- Elegir tema, color de acento, tono del cristal, modo Acrílico (en Mac) y tamaño del texto.
- Apagar las confirmaciones de lectura.
- Bloquear la app con un PIN, recibir avisos del sistema y controlar el espacio que ocupa.
- Disfrutar de animaciones suaves, que se apagan con «reducir movimiento».
- Ver chats llenos de fotos sin que la app gaste tanta memoria: en la conversación y la galería se muestran copias pequeñas, y la foto completa al abrirla.

### Seguridad

- Con el PIN activado, en Mac la app se bloquea al suspender el equipo o bloquear la pantalla, y las ventanas emergentes ya no tapan el PIN.
- Al cerrar sesión, lo borrado se sobrescribe en el disco.
- Los mensajes con datos desmesurados ya no impiden abrir un chat.

### Ten en cuenta

- No es una app oficial de WhatsApp: usarla puede tener algún riesgo para tu cuenta.
- Las llamadas se abren en la app oficial de WhatsApp.
- En Mac, la primera vez hay que permitirla en Ajustes del Sistema > Privacidad y seguridad.
- Los mensajes guardados en tu equipo no están cifrados.
- Linux todavía no se ha probado en un equipo real.
