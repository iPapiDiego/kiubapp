<div align="center">

<img src="docs/capturas/icono.png" alt="Icono de la app" width="112" height="112">

# KiubApp

*Cliente de escritorio no oficial para WhatsApp*

**Tus chats en una app ligera y bonita para Mac y Linux, con los datos en tu equipo.**

<img src="docs/capturas/insignia-version.svg" alt="Versión 2.0.1"> <img src="docs/capturas/insignia-macos.svg" alt="macOS Apple Silicon"> <img src="docs/capturas/insignia-linux.svg" alt="Linux x86_64">

[Funciones](#funciones) · [Seguridad](#seguridad-y-privacidad) · [Instalar](#instalar) · [Preguntas](#preguntas-frecuentes) · [Desarrollo](#desarrollo)

<img src="docs/capturas/chats.png" alt="Ventana principal en tema oscuro: lista de chats a la izquierda y una conversación con fotos y una nota de voz a la derecha" width="100%">

</div>

> [!WARNING]
> **Este es un cliente personal y NO oficial.** No tiene ninguna relación con WhatsApp ni con Meta; sus nombres y marcas
> son de sus dueños. Usa una librería no oficial ([whatsmeow](https://github.com/tulir/whatsmeow)): puede dejar de
> funcionar en cualquier momento y **usarlo puede tener riesgo para tu cuenta**, incluida su suspensión.


## Nombre e icono a tu gusto

En **Ajustes > Apariencia > Nombre e icono** puedes poner otro nombre (hasta 30 caracteres), elegir uno de los seis iconos incluidos (K-globo, el predeterminado; ¿Quiubo?, Cruce, Voz, Apertura y Q de Quiubo) o un PNG tuyo (16–1024 px, menos de 1 MB) y volver a lo original con **Restaurar**. Cambia el título, los menús, la bandeja, los avisos genéricos y, en macOS, el icono del Dock mientras la app está abierta.

- **macOS:** la app no se modifica ni se vuelve a firmar. Cerrada, en Finder, en la etiqueta del Dock y en el icono de los avisos se ven el nombre y el icono originales.
- **Linux:** se crea una entrada en el menú de aplicaciones de tu usuario, que **Restaurar** borra.

## Filosofía

- **Ligero.** No carga la página web de WhatsApp: tiene un motor propio en Go y una interfaz local en Rust, Astro y Svelte.
- **Privado.** Tus chats se guardan en tu equipo. El proyecto no tiene servidores propios y en su código no hay telemetría ni analítica. La app se conecta a WhatsApp, a GitHub para buscar actualizaciones y, si la vista previa de enlaces está activada, a la página del primer enlace http/https que escribas para obtener su título e imagen.
- **Nativo.** Avisos, llavero, bandeja, micrófono y atajos del sistema.
- **Bonito y a tu gusto.** Siete temas, color de acento, tono del cristal, tamaño del texto y animaciones que respetan «reducir movimiento».
- **Honesto.** Lo que no hace o no se ha probado está [escrito aquí](#lo-que-no-hace-y-lo-que-no-se-ha-probado).

## Novedades de la 2.0.1

- **No leídos como en el celular:** lo que lees en el teléfono u otro equipo baja el número aquí al momento, también en grupos y estados; si respondiste desde otro equipo, lo anterior cuenta como leído. El número general cuenta chats sin leer, y «Marcar como no leído» ya no se borra solo.
- **Menús en Linux:** usan el color, el borde y el resaltado del tema, sin el aro verde al usar el ratón (Claro y Oscuro siguen opacos).
- **Antes de actualizar:** los chats leídos en el teléfono antes de esta versión pueden conservar su número hasta que los abras una vez.
- **Probado:** pruebas automáticas; lectura en vivo desde el teléfono en un Mac con una cuenta real y menús en un CachyOS con KDE y Wayland. Sin comprobar: que las lecturas hechas con la app cerrada lleguen al volver a abrirla.

## Novedades de la 2.0.0

- **Copia automática y restaurar copia:** la app guarda y comprueba una copia cifrada de tus chats antes de abrir la base (nunca de la sesión). En **Ajustes > Almacenamiento**, o desde un aviso de base dañada, puedes restaurar la última copia válida de la cuenta actual; restaurar cambia el historial actual por el de la copia y puede perder lo recibido después. Si la copia falla o no cabe, puedes reintentar o elegir **Abrir sin copia**.
- **Informe de fallos:** en **Ajustes > Acerca de > Crear informe de fallos** ves el texto completo antes de guardarlo o copiarlo. Incluye versión, sistema, tema, estado del almacén y de la conexión y los últimos fallos agrupados por código, sin nombres, números, mensajes ni rutas. Se genera en tu equipo, no usa la red y no se envía solo.
- **Nuevo chat:** «Nuevo chat» en Chats abre tus contactos guardados y tú; al escribir un nombre o número filtra sin conexión. Con un número o un enlace `wa.me` o `api.whatsapp.com`, pulsa **Buscar** o Intro para comprobarlo: hasta 10 comprobaciones por minuto, con una caché en memoria de 10 minutos que no guarda los fallos. Si ya existe conversación se abre la existente; no se busca por nombre de usuario porque la librería de WhatsApp no lo ofrece.
- **Mensajes de bots y empresas:** los botones, listas, plantillas, mensajes interactivos, productos y pedidos se ven como texto, igual que las respuestas y opciones elegidas; no son pulsables. Lo que no se reconoce muestra «Ábrelo en tu teléfono para verlo»; los mensajes antiguos no se recuperan porque no se guardó su contenido original.
- **Menús y diálogos:** siguen el tema, la transparencia y el acento de **Apariencia**. En macOS los menús se ven como una burbuja de mensaje recibida, también sobre fotos: mientras están abiertos no se pinta lo que queda debajo. Diálogos, avisos y el resto de temas mantienen la superficie del tema, con texto, iconos y **Eliminar** en rojo legibles sobre fondos claros y oscuros; en la 2.0.0, en Linux el fondo es opaco y sin desenfoque (cambia en la 2.0.1; ver el [`CHANGELOG.md`](./CHANGELOG.md)).
- **Ajustes, enlaces, visor de fotos y listas:** los controles de Ajustes comparten tamaño, superficie y foco del tema; la tarjeta de enlace usa su color y la burbuja se ajusta sin huecos. El visor amplía la foto dentro de un recuadro fijo con una transición de 200 ms que se puede interrumpir, sin fondo, y pulsar la zona vacía cierra solo a tamaño normal. Chats y Archivados recuerdan su último chat o contacto y conservan su posición al volver; Canales y Comunidades no borran la selección de Chats.
- **Icono propio y enlaces al enviar rápido:** **Elegir imagen** guarda tu imagen como opción «Tu imagen», que se conserva al probar otro icono, y **Restaurar** vuelve al nombre y al icono originales. Si envías un texto con un enlace mientras se prepara su vista previa, el mensaje espera como máximo 2 segundos para incluir la tarjeta; si no llega a tiempo, sale como texto normal sin perderse ni duplicarse.
- **Clic derecho y espera del almacén:** el menú del mensaje solo se abre sobre la burbuja, sus medios o sus reacciones; en el hueco vacío no aparece nada. La vinculación y la carga de chats esperan a que el almacén cifrado esté listo antes de consultar el puente.
- **Antes de actualizar:** la 2.0.0 guarda sola una copia cifrada de tus chats (`wa/copia/chats.db`, nunca `session.db`). La base no cambia de formato, así que volver a la 1.8.0 no debería impedir abrir tus chats; no se ha probado esa vuelta.
- **Probado:** pruebas automáticas; usada en un Mac con una cuenta real. Sin probar en un escritorio Linux real. «Restaurar copia» sin probar con datos reales. Firma ad hoc: macOS puede volver a pedir la contraseña del llavero.

El detalle, incluido lo que aún no se ha probado, está en [`CHANGELOG.md`](./CHANGELOG.md).

## Funciones

- **Chats, grupos, canales, comunidades y estados**, cada cosa en su sección. Los canales son de solo lectura. Las listas de Chats, Archivados y Canales conservan su posición al ocultarse y nunca pintan una ventana vacía.
- **Conversación completa:** texto, fotos, vídeos, documentos, notas de voz, stickers, encuestas, ubicaciones y contactos; citas, reacciones, mensajes fijados y destacados, búsqueda en el historial y reintento de envíos fallidos.
- **Nuevo chat:** el botón de nuevo chat de Chats abre una lista con tus contactos guardados y tú; al escribir un nombre o número filtra sin conexión. Con un número o un enlace `wa.me` o `api.whatsapp.com`, pulsa **Buscar** (o Intro) para prepararlo y comprobarlo: hasta 10 comprobaciones por minuto, con una caché en memoria de 10 minutos que no guarda los fallos. Si ya tienes conversación con esa persona se abre la existente; no se busca por nombre de usuario porque la librería de WhatsApp no lo ofrece.
- **Mensajes de bots y empresas:** los botones, listas, plantillas, mensajes interactivos, productos y pedidos se ven como texto, igual que las respuestas y opciones elegidas; no son pulsables. Lo que no se reconoce muestra «Ábrelo en tu teléfono para verlo»; los mensajes antiguos no se recuperan porque no se guardó su contenido original.
- **Dos chats lado a lado:** abre un segundo chat con «Abrir al lado» en el menú del chat (no aparece si ese chat ya está abierto), con Cmd/Ctrl+clic en la lista o con Cmd/Ctrl+Intro sobre un chat en la paleta (Cmd/Ctrl+K); sobre un chat ya abierto solo lo enfoca. Se escribe en los dos y cada panel tiene «Cerrar panel»: al cerrar el izquierdo, el derecho pasa a la izquierda.

  Si la ventana es estrecha, se ve solo el chat activo y el otro sigue abierto. En un panel estrecho, las llamadas de voz y vídeo están en el botón «Más» de la cabecera. Solo hay una grabación de voz y una bandeja de adjuntos a la vez.
- **Zoom en el visor de fotos:** abre una foto y acércala o aléjala con los botones, `+`/`-`, doble clic, rueda con Cmd/Ctrl o pellizco, hasta 5 veces; el zoom sigue al puntero y puedes arrastrar la foto ampliada sin cerrar el visor. El escenario es fijo (la foto se amplía dentro), la transición de 200 ms se puede interrumpir y la foto flota sin placa; pulsar la zona vacía cierra solo a 1x. Al cambiar de foto o cerrar vuelve a 1x; Esc cierra, los vídeos no cambian y se respeta «reducir movimiento».
- **Vista previa de enlaces:** al escribir un enlace `http`/`https` aparece una tarjeta con imagen, título, descripción y dominio, que puedes quitar con la × para ese borrador. Al enviar viaja con el mensaje (también con citas y menciones); si falla, el texto se envía igual y sin esperar. Solo hay miniatura con JPEG, PNG o GIF (WebP y AVIF, sin imagen). Se enciende o apaga en **Ajustes > Privacidad**; apagada o con la app bloqueada no se consulta nada.
- **Estados desde el chat:** la foto de la lista y la cabecera llevan un anillo de color si hay estado nuevo, gris si ya se vio y ninguno si no hay. Toca la foto para abrir el estado o el resto de la fila para el chat; también vale el menú («Ver estado») o el teclado. Al terminar, cerrar o pulsar Esc vuelves al mismo chat con borrador y posición intactos; solo se marca visto lo mostrado.
- **Acciones de mensaje:** reenvía a hasta 5 chats, como mucho 30 envíos por vez, con pausa entre ellos y opción de cancelar (lo «Reenviado muchas veces», a uno cada vez), selecciona varios (⌘⇧S / Ctrl+Mayús+S), edita durante 15 minutos, elimina para ti (solo en este equipo) o para todos, fija, mira la información de entrega y lectura, copia imágenes, comparte archivos (Mac) y responde en privado desde un grupo.
- **Personas y grupos:** pulsa la foto, el nombre, una mención o una cita para ver la ficha; la info del grupo muestra descripción, creador, miembros con buscador, permisos, comunidad, fotos, documentos, enlaces y el mensaje fijado.
- **Menciones en grupos:** escribe `@` al inicio o tras un espacio y elige a quién mencionar con flechas, Enter, Tab, Esc o ratón; la lista se filtra por nombre o número sin distinguir tildes y se coloca encima de avisos, citas y adjuntos, recolocándose si aparecen o desaparecen. No ofrece a la propia persona, no repite el número cuando el nombre ya es ese número y los nombres largos se ven en dos líneas con el nombre completo al pasar el ratón y para lectores de pantalla. El mensaje llega con la mención real (teléfono o LID) y, si borras o cambias su texto, deja de contar. También funciona en el pie de fotos, vídeos y documentos (no en audios). No hay lista en chats directos ni canales.
- **Adjuntos con vista previa:** arrastra o usa «+», hasta 20 archivos; nada se envía hasta que lo confirmas. Audios `.ogg`/`.opus`, `.mp3`, `.wav` y `.m4a`; fotos, vídeos y documentos (`.pdf`, `.txt`, `.csv`, `.md`, `.json`, `.zip` y formatos de oficina). El contenido real decide: scripts, ejecutables y archivos disfrazados se rechazan; los documentos de texto pueden contener etiquetas HTML o `<script>` como texto, y solo se rechazan si son HTML de verdad o empiezan por `#!`. Si algo no vale, dice si es formato no admitido, demasiado grande (64 MB en fotos y vídeos; 100 MB en audios y documentos) o sin conexión, y cuántos archivos no se añadieron. Los audios propios muestran su duración cuando se puede calcular.
- **Pegar imágenes:** copia una o varias imágenes (PNG, JPEG o WebP; en Mac también TIFF, que se convierte a PNG) y pulsa Cmd+V o Ctrl+V en el chat; también vale copiarlas desde Finder o el gestor de archivos. Se añaden a la bandeja con vista previa, hasta 20, y nada se envía hasta pulsar Enviar. Si copias solo texto normal, se pega el texto. Límite de 64 MB por imagen (el PNG resultante de un TIFF de Mac también debe caber en 64 MB); no se puede pegar al editar, grabando voz, en canales o con la bandeja llena. Si el portapapeles tarda más de 5 s en Linux, avisa con el error de pegado.
- **Adjuntos fallidos:** si un adjunto (foto, vídeo, audio, documento o imagen pegada) no se puede enviar, se guarda una copia privada **cifrada** en los datos de la app, con la clave derivada de la del llavero. Al volver a abrir la app o el chat aparece otra vez con Reintentar y Descartar; nunca se reenvía solo. Límites: hasta 50 archivos y 1 GB por cuenta, dejando 1 GB libre en el disco. Se borra al enviarse, descartarse o cerrar sesión; al cambiar de cuenta deja de mostrarse y se limpia al abrir chats. **Borrar caché** no lo elimina. Las copias en claro que dejara una versión anterior se cifran solas al arrancar. Las vistas previas pendientes y la caché multimedia todavía no se cifran. Las notas de voz no se conservan.
- **Borradores:** los textos sin enviar se conservan por chat al cerrar la app, también sus menciones. Se guardan en `chats.db`, cifrada junto con los chats; **Borrar caché** no los elimina. Al bloquear se ocultan hasta desbloquear; al cerrar sesión se borran de este equipo. Si el cierre de sesión no se confirma, se conservan y puedes reintentarlo.
- **Copia de seguridad de los chats:** antes de abrir la base, la app guarda y comprueba una copia cifrada de `chats.db` en `wa/copia` (nunca copia `session.db`). En **Ajustes > Almacenamiento**, o desde el aviso si la base parece dañada, puedes **Restaurar copia** si es válida y de la cuenta actual: cambia el historial por el de la copia (el anterior se aparta en `antes-de-restaurar-*`) y pueden perderse los mensajes recibidos después de la copia o volver chats vaciados o mensajes borrados. Si la copia falla o no cabe, los chats siguen guardados y puedes reintentar o elegir **Abrir sin copia**.
- **Frases rápidas:** en **Ajustes > Chats** crea, edita y borra frases con atajo (`/precio`) y texto multilínea. Escribe `/` al inicio o tras un espacio: Enter o Tab lo inserta sin enviarlo; admite `{nombre}`, `{fecha}` y `{hora}` y conserva resto, menciones y borrador (Cmd/Ctrl+Z lo deshace). Hasta 200 frases de 4.000 caracteres; atajos únicos de 1–32 letras, números, guion o guion bajo. Guardadas cifradas en `chats.db`, se borran al cerrar sesión o borrar datos y no se leen bloqueadas.
- **Deshacer envío:** al enviar texto sale «Enviando en N s» con Deshacer; nada sale hasta el plazo (**Ajustes > Chats**, 5 s por defecto o apagado). Deshacer o Cmd/Ctrl+Z (cuadro vacío) devuelve texto, menciones, cita y vista previa. Solo el último texto por chat: otro envío, archivo o voz lo libera. Si la app se bloquea sola o se cierra antes del plazo, no se envía y queda como borrador, sin cita ni vista previa; al cerrar sesión o cambiar de cuenta se descarta. Adjuntos y notas de voz no se deshacen.
- **Paleta de comandos (Cmd/Ctrl+K):** púlsala para ir a un chat, sección, ajuste o acción. Con el cuadro vacío muestra chats recientes; al escribir busca archivados, canales, comunidades y contactos sin tildes ni mayúsculas, sin esperar red. Se maneja con flechas, Inicio/Fin, Intro y Esc; al cerrar, el foco vuelve donde estabas y el borrador no cambia. No se abre bloqueada, en la pantalla de almacenamiento ni sobre un diálogo o menú. Sus acciones no envían mensajes ni borran nada.
- **Modo presentación:** actívalo con Cmd/Ctrl+Shift+P, en **Ajustes > Privacidad** o en la paleta. Arriba aparece una franja de 32 px con «Apagar» que empuja el contenido; nombres, números, mensajes y fotos quedan tapados con franjas suaves que dejan intuir su longitud, pero no se pueden leer. Lo que escribes en el cuadro se sigue viendo, y copiar o usar el lector de pantalla funciona igual.

  Los avisos del sistema salen sin nombre, texto ni foto; al encenderlo se retiran y borran sus fotos (en Linux, el historial del escritorio queda fuera). No es una medida de seguridad: los datos quedan guardados y se ven al apagarlo.
- **Exportar a PDF:** selecciona mensajes con Cmd/Ctrl+Shift+S y pulsa «Exportar a PDF» (hasta 100). El diálogo del sistema permite guardarlo como PDF donde elijas; incluye chat, fecha, autor, hora, texto, cita, reacciones, enlaces y fotos ya descargadas (lo no descargado sale como línea). No descarga, marca leído ni avisa, excluye «ver una vez» y no funciona bloqueada o con presentación. La app no guarda copias y borra lo preparado; el PDF queda donde lo guardes.
- **Menús y diálogos:** siguen el tema, la transparencia y el acento de **Apariencia**. En macOS y en Linux de escritorio los menús se ven con la misma superficie que los mensajes recibidos, también sobre fotos; mientras están abiertos no se pinta lo que queda debajo y la opción resaltada sigue el tema y el acento. Diálogos, avisos y el resto de temas mantienen la superficie del tema, con texto, iconos y **Eliminar** en rojo legibles sobre fondos claros y oscuros; en Linux los diálogos y los menús sin ese recorte siguen opacos y sin desenfoque.
- **Ajustes y tarjeta de enlace:** los desplegables, horas, botones y casillas de Ajustes comparten tamaño y superficie del tema. La tarjeta de enlace usa el color del tema y la burbuja se ajusta a su ancho sin huecos.
- **Informe de fallos:** en **Ajustes > Acerca de > Crear informe de fallos** se abre un diálogo con el texto completo antes de guardarlo o copiarlo. Incluye versión, sistema y arquitectura, tema, escritorio, estado del almacén y de la conexión por código y los últimos 50 fallos en memoria agrupados por código (veces y primer y último fallo): nunca nombres, números, jid, mensajes, rutas ni usuario. Si una orden del puente fue rechazada se muestra su nombre de una lista cerrada, sin argumentos ni identificadores. Se genera solo en este equipo, no usa la red ni se envía solo; **Guardar** abre el diálogo nativo del sistema y escribe exactamente el texto enseñado (con un identificador opaco que caduca al cerrar el diálogo o bloquear la app) en un archivo `0600`, y **Copiar** lo pone en el portapapeles. Solo funciona con la app desbloqueada y desde la ventana principal.
- **Stickers:** el botón de stickers junto al emoji abre **Recientes** y **Guardados**; un clic envía. «Añadir sticker» acepta `.webp` de hasta 512 px y 1 MB (500 KB si es fijo) y no convierte fotos JPEG o PNG. Los recibidos se guardan o quitan de guardados; la biblioteca vive cifrada en `chats.db`, muestra hasta 100 guardados y 40 recientes, y los recientes no guardados se van borrando. Solo se aceptan `.webp` propios o stickers recibidos.
- **Encuestas y votos:** en el menú «+», **Encuesta** crea una pregunta con de 2 a 12 opciones distintas (hasta 100 letras) y una o varias respuestas. En encuestas propias y recibidas puedes votar, cambiar o quitar el voto desde la burbuja y ver los resultados que conoce este equipo; pueden faltar votos anteriores a vincular el equipo. Las recibidas antes de la 1.6.0 se ven como «Encuesta»; un voto que no se pueda descifrar se ignora.
- **Ubicación:** en el menú «+», **Ubicación** acepta coordenadas o un enlace de Google Maps, Apple Maps u OpenStreetMap (también `geo:`), con nombre opcional. Se interpreta en tu equipo, sin internet, mapa ni conexión; los enlaces cortos no se resuelven y lo explica. La burbuja muestra nombre, coordenadas y «Abrir en mapas» (abre el navegador); no hay ubicación en tiempo real ni se acepta cualquier URL. Las recibidas antes de la 1.6.0 se ven como «Ubicación».
- **Contactos:** en el menú «+», **Contacto** abre un buscador para elegir de 1 a 10 personas y te dice qué número se compartirá; se envían como tarjeta. En una tarjeta recibida puedes copiar el número o abrir el chat si esa persona está en WhatsApp. Los contactos recibidos antes de la 1.6.0 se ven como «Contacto».
- **Estados con foto:** en **Estados > Mi estado**, «Estado con foto» deja elegir una foto JPEG o PNG, añadir texto opcional (hasta 700 caracteres) y ver la vista previa. Antes de publicar pide confirmación y dice quién lo verá según tu privacidad de estados; si no puede saberlo, no publica. Sale sin metadatos (GPS, cámara), con orientación correcta y reducida a 1600 px como máximo. Se ve en «Mi estado» y puedes eliminarla; solo admite JPEG o PNG.
- **Menú con clic derecho** (o Shift+F10): marcar, fijar, silenciar, archivar, ver información y, si la persona tiene estado, ver su estado.
- **Galería y destacados**, y un panel de información de cada chat.
- **En línea, escribiendo y última vez**, solo cuando WhatsApp lo informa.
- **Notas de voz:** grábalas con pausa y cancelación, hasta 15 minutos. Al escucharlas, las barras muestran su volumen real: pulsa o arrastra para ir a un punto, se recuerda la velocidad y sigue sola la siguiente de la misma persona.
- **Avisos por tipo** con sonido propio, del sistema o un archivo tuyo; tono de llamada, sonido por chat, «No molestar», y responder o marcar como leído desde el aviso (en Linux, si el escritorio lo admite).
- **Bloqueo por PIN** y control del espacio que ocupa.
- **Ahorro en segundo plano:** a los 3 minutos sin verse, para relojes y descargas de fotos y recorta cachés; los mensajes y avisos siguen llegando. No esperes que baje la memoria.

<table>
<tr>
<td width="50%" valign="top"><a href="docs/capturas/grupo.png"><img src="docs/capturas/grupo.png" alt="Conversación de grupo con el nombre y la foto de cada autor" width="100%"></a><br><sub>Grupos con autores</sub></td>
<td width="50%" valign="top"><a href="docs/capturas/info-grupo.png"><img src="docs/capturas/info-grupo.png" alt="Información de un grupo con descripción, miembros y permisos" width="100%"></a><br><sub>Información del grupo</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/capturas/notas-voz.png"><img src="docs/capturas/notas-voz.png" alt="Conversación con notas de voz y sus barras de volumen" width="100%"></a><br><sub>Notas de voz</sub></td>
<td width="50%" valign="top"><a href="docs/capturas/notificaciones.png"><img src="docs/capturas/notificaciones.png" alt="Ajustes de notificaciones con tipos de aviso, sonidos y No molestar" width="100%"></a><br><sub>Avisos y sonidos</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/capturas/cristal-puro.png"><img src="docs/capturas/cristal-puro.png" alt="Conversación con el tema Cristal puro, con superficies grises y acento verde" width="100%"></a><br><sub>Tema Cristal puro</sub></td>
<td width="50%" valign="top"><a href="docs/capturas/claro.png"><img src="docs/capturas/claro.png" alt="Conversación con el tema claro" width="100%"></a><br><sub>Tema Claro</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/capturas/oled.png"><img src="docs/capturas/oled.png" alt="Conversación con el tema OLED de fondo negro" width="100%"></a><br><sub>Tema OLED (negro puro)</sub></td>
<td width="50%" valign="top"><a href="docs/capturas/acento.png"><img src="docs/capturas/acento.png" alt="Ajustes de apariencia con los colores de acento, el estilo de ventana y el tamaño del texto" width="100%"></a><br><sub>Color de acento y apariencia</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/capturas/visor.png"><img src="docs/capturas/visor.png" alt="Visor de una foto abierta sobre la conversación" width="100%"></a><br><sub>Visor de fotos</sub></td>
<td width="50%" valign="top"><a href="docs/capturas/galeria.png"><img src="docs/capturas/galeria.png" alt="Galería multimedia en cuadrícula con filtros por tipo" width="100%"></a><br><sub>Galería</sub></td>
</tr>
<tr>
<td width="50%" valign="top"><a href="docs/capturas/menu.png"><img src="docs/capturas/menu.png" alt="Menú contextual de un chat con las opciones ver estado, abrir, abrir al lado, marcar como leído, fijar, silenciar, archivar y ver información" width="100%"></a><br><sub>Menú con clic derecho</sub></td>
<td width="50%" valign="top"><a href="docs/capturas/pin.png"><img src="docs/capturas/pin.png" alt="Pantalla de bloqueo que pide el PIN con un teclado numérico" width="100%"></a><br><sub>Bloqueo por PIN</sub></td>
</tr>
</table>

> [!NOTE]
> Las capturas se hicieron en un navegador con **datos de ejemplo inventados**, no con una cuenta real; la pantalla de PIN se
> mostró a mano para la foto. Por eso no se ven el cristal ni la transparencia nativos de macOS, que solo aparecen en la app.

## Seguridad y privacidad

| Tema | Qué hace |
| :--- | :--- |
| **PIN** | Opcional. Se guarda como hash Argon2id en el llavero; tras cinco fallos hay que esperar. También bloquea al suspender el equipo o al bloquear la pantalla (en Linux, mediante `logind` y el salvapantallas del escritorio; aún sin probar). |
| **Llavero** | El PIN, la clave que cifra tus chats y el permiso de GitHub van al llavero del sistema (macOS Keychain o Linux Secret Service), nunca en texto plano. La vinculación y la carga de chats esperan a que el almacén esté listo; mientras falta el llavero no se consulta el puente en bucle. |
| **Permisos de archivos** | Carpetas `0700` y archivos de datos `0600`, también sus auxiliares. La interfaz tiene permisos Tauri mínimos. |
| **CSP** | No se cargan scripts ni imágenes remotas. Los enlaces se abren en tu navegador. |
| **Vista previa de enlaces** | Se puede apagar en **Ajustes > Privacidad**. Tu equipo visita la página para mostrar la vista previa y ese sitio puede ver tu dirección IP; con el ajuste apagado o la app bloqueada no se consulta nada. |
| **Nuevo chat** | Solo lee tus contactos locales; comprobar un número o un enlace `wa.me`/`api.whatsapp.com` ocurre cuando lo pides, como máximo 10 veces por minuto, con una caché en memoria de 10 minutos que no guarda los fallos. No busca por nombre de usuario ni guarda las búsquedas. |
| **Visto** | Puedes apagar las confirmaciones de lectura: el visto se sincroniza solo con tus dispositivos. |
| **Cerrar sesión** | Borra sesión, chats, avatares, borradores, adjuntos fallidos, caché, las copias de seguridad de los chats (`wa/copia`), las restauraciones apartadas (`antes-de-restaurar-*`), sus temporales y las carpetas apartadas con **Vincular de nuevo**, sobrescribiendo lo borrado. Una desvinculación remota conserva las copias y los apartados de restauración. |
| **Actualizador** | Solo HTTPS a GitHub y solo versiones con firma válida. En Mac y AppImage descarga sola la versión nueva (se puede apagar); en `.deb`, `.rpm` y Arch instala al pulsar **Actualizar**, con la contraseña que pide el sistema (la app no la ve). Nunca reinicia por su cuenta. |
| **Sin relación oficial** | Proyecto no oficial: no tiene relación con WhatsApp ni con Meta. |
| **Avisos y registros** | Por defecto el aviso no muestra nombre ni texto. No se registran mensajes, números, QR ni tokens. El informe de fallos de **Ajustes > Acerca de** solo usa códigos, listas cerradas (incluido el nombre de la orden rechazada, sin argumentos ni identificadores) y datos técnicos agrupados, se enseña antes de guardar, no usa la red y el archivo elegido con el diálogo nativo queda con permisos `0600`. |

**Tus chats van cifrados**

- **Qué se cifra:** la sesión de WhatsApp (incluida la correspondencia número–LID que usa whatsmeow), los chats y su historial (incluidos los borradores, sus menciones, las frases rápidas, la biblioteca de stickers y los votos de encuesta), las copias de los adjuntos que no se pudieron enviar y la copia de seguridad de los chats (`wa/copia/chats.db`, cifrada con la misma clave derivada de `chats.db`). Los archivos quedan ilegibles sin la clave.
- **Qué no se cifra:** la caché de fotos, vídeos y otros archivos ya descargados, las vistas previas pendientes de enviar, los avatares, las copias temporales privadas de foto de estado o de importar un sticker y los metadatos de la copia (`copia/info.json`, peticiones, `cuenta-actual` y `data-generation`, que no contienen chats).
- **Dónde está la clave:** en el llavero del sistema (Llavero de macOS; `gnome-keyring` o KWallet en Linux), nunca en un archivo de texto. En Linux hace falta uno de esos dos servicios: sin él, la app no abre tus chats y muestra un aviso con **Reintentar**.
- **Al actualizar desde la 1.3.0:** la primera vez la app muestra «Protegiendo tus chats…» mientras hace una copia cifrada y la comprueba. Es una sola vez y puede tardar unos minutos; no cierres la app mientras termina. Cuando acaba, la 1.3.0 ya no puede abrir esos chats: no vuelvas a una versión anterior esperando leerlos.
- **Si falla el llavero o se pierde la clave:** la app no borra nada y ofrece **Reintentar** y, cuando la clave no se puede recuperar, **Vincular de nuevo**. **Vincular de nuevo** aparta los chats a una carpeta privada sin borrarlos y empieza de cero; los chats apartados no se podrán leer salvo que se recupere la clave, y tendrás que escanear el QR otra vez. Cerrar sesión y borrar datos elimina también esa carpeta.
- **Límite:** esto protege los archivos si alguien copia la carpeta o el disco, pero no si ya controla tu cuenta del equipo con el llavero abierto y la app en marcha. El cifrado da confidencialidad, pero no detecta si alguien manipula los archivos a propósito.

**Límites que conviene saber**

| Límite | Qué significa |
| :--- | :--- |
| **Caché, vistas previas y avatares** | La caché de fotos, vídeos y documentos (`wa-media`), las vistas previas pendientes de enviar (`wa-media/staged`) y los avatares (`avatars/`) siguen sin cifrar. La sesión, los chats, los borradores, las frases rápidas y las copias de adjuntos fallidos sí se cifran con la clave del llavero. El PIN bloquea la interfaz, no cifra el disco. |
| **Llavero y clave** | Quien controle tu cuenta del equipo con el llavero abierto puede abrir la app y leer los chats. Si se pierde la clave, los chats cifrados ya no se pueden leer y hay que vincular de nuevo. Adiantum da confidencialidad, pero no detecta si alguien manipula los archivos. |
| **Firma ad hoc en Mac** | Sin certificado propio y sin notarizar: macOS la bloquea la primera vez. |
| **No oficial** | Riesgo para la cuenta, y WhatsApp puede romper la compatibilidad. |
| **Copias anteriores** | El borrado no alcanza copias de seguridad ni instantáneas del sistema. |
| **Modo presentación** | Tapa lo que se ve en la pantalla, no lo guardado: los datos siguen en el equipo y se ven al apagarlo. Las franjas de los textos dejan intuir su longitud aproximada. No cambia lo que copias ni el lector de pantalla, y el texto del cuadro de mensaje se sigue leyendo. |
| **Exportar a PDF** | El PDF se crea con el diálogo de impresión del sistema y queda donde lo guardes, fuera del control de la app. |
| **Stickers y estados con foto** | La biblioteca de stickers se guarda cifrada en `chats.db`, pero los archivos ya descargados que se ven en los chats pasan por la caché sin cifrar. Las copias de importar un sticker y la foto de estado pendiente son temporales privadas sin cifrar que se borran solas al terminar, cancelar, bloquear, cerrar sesión, salir o arrancar. |

Cómo avisar de un fallo: [`SECURITY.md`](./SECURITY.md). Detalle técnico: [`docs/SECURITY_AND_CACHE.md`](./docs/SECURITY_AND_CACHE.md).

## Rendimiento

Cifras de un **banco de pruebas** en un Mac con Apple Silicon, no de una cuenta real: una mini app WKWebView con la compilación
de producción, comunicación simulada, 1.600 chats y 40 fotos inventadas de 12 MP. Memoria de los procesos de la vista web, la GPU y el principal.

| Situación | Pico | 30 s después |
| :--- | ---: | ---: |
| En reposo | 150 MB | 140 MB |
| Recorrer la lista de chats | 443 MB | 155 MB |
| Recorrer un chat con fotos | 419 MB | 222 MB |
| Abrir el visor 10 veces | 587 MB | 309 MB |

- Procesador en reposo: entre 0,1 % y 0,3 %.
- Recorriendo fotos, ningún cuadro tardó más de 33 ms (el peor, 21 ms).
- Con 100.000 mensajes en SQLite: primera página en 0,14 ms; buscar dentro de ese chat, 182 ms.

No se ha medido en Linux, y estas cifras no son comparables con las de la app instalada con tu cuenta.

## Instalar

### Mac

Necesitas un Mac con **Apple Silicon** (M1 o posterior) y **macOS 13** o posterior. No hay versión para Intel.

> [!WARNING]
> Quien ya tenía la app (1.0.1 o anterior) y actualiza desde ella conserva su archivo `WhatsApp.app` y el nombre «WhatsApp», que puede cambiar en **Ajustes > Apariencia**. Una instalación nueva es `KiubApp.app` y convive con la app oficial.
> Crea una carpeta **Apps** en tu carpeta de inicio (en el Finder, **Ir > Inicio**) y arrástrala ahí.

1. Descarga `KiubApp_2.0.1_aarch64.dmg` desde la [página de la última versión](https://github.com/iPapiDiego/kiubapp/releases/latest), ábrelo y arrastra **KiubApp** a **Aplicaciones**.
2. La primera vez macOS la bloqueará. Ve a **Ajustes del Sistema > Privacidad y seguridad** y pulsa **Abrir igualmente**.
3. Vincula tu cuenta con el QR o con tu número de teléfono.

Sin un certificado propio («WhatsApp Dev»), la firma es ad hoc: macOS puede volver a pedir la contraseña del llavero y permiso del micrófono en cada versión.

### Linux

> [!IMPORTANT]
> **Linux usa solo Wayland.** La app necesita una sesión Wayland real: comprueba que exista el socket de `WAYLAND_DISPLAY` (ruta absoluta o dentro de `XDG_RUNTIME_DIR`; si falta, prueba `wayland-0`) o que esté `WAYLAND_SOCKET`; no basta `XDG_SESSION_TYPE=wayland`. En X11 o XWayland muestra un aviso claro y se cierra sin abrir ventana. El AppImage también arranca en Wayland sin variables tuyas.
>
> En un escritorio Linux real solo se han visto los menús y el uso básico, en KDE Plasma (CachyOS, NVIDIA); el resto de pruebas de Linux se hacen en contenedores.

Solo x86_64. Descarga con el navegador desde la [página de la última versión](https://github.com/iPapiDiego/kiubapp/releases/latest). Si la página da **error 404**, el repositorio no es público: inicia sesión en GitHub con una cuenta que tenga acceso.

#### Qué descargar según tu distribución

| Tu distribución | Archivo | Cómo se instala (desde la carpeta de descargas) | Prueba automática |
| :--- | :--- | :--- | :--- |
| Ubuntu 22.04 o posterior, Debian 12 o posterior | `.deb` | `sudo apt install ./KiubApp_*_amd64.deb` | Ubuntu 22.04 y 24.04, Debian 12 y 13 |
| Linux Mint 21+, Pop!_OS 22.04+, elementary OS 7+, Zorin OS 17+ | `.deb` | La misma línea | No: se apoya en la de Ubuntu |
| Fedora | `.rpm` | `sudo dnf install ./KiubApp-*.x86_64.rpm` | Última versión de Fedora |
| RHEL, AlmaLinux y Rocky 10 | `.rpm` | La misma línea; puede pedir repositorios extra (EPEL) | **No probado**; las versiones 9 y anteriores no sirven |
| openSUSE Tumbleweed | `.rpm` | `sudo zypper install --allow-unsigned-rpm ./KiubApp-*.x86_64.rpm` | Sí |
| openSUSE Leap | `.rpm` | La misma línea | **No probado** |
| Arch Linux | `.pkg.tar.zst` | `sudo pacman -U ./kiubapp-*.pkg.tar.zst` (si ya tenías el paquete antiguo, responde «s» a quitarlo) | Sí |
| Manjaro, EndeavourOS | `.pkg.tar.zst` | La misma línea | No: se apoya en la de Arch |
| Cualquier otra con glibc 2.35 o posterior | `.AppImage` | Ver abajo | Ubuntu 22.04 |

> Archivos de la 2.0.1: `KiubApp_2.0.1_amd64.deb`, `KiubApp-2.0.1-1.x86_64.rpm`, `kiubapp-2.0.1-1-x86_64.pkg.tar.zst` y `KiubApp_2.0.1_amd64.AppImage`. En los paquetes, la columna «Prueba automática» indica dónde el workflow instala, revisa bibliotecas y archivos de menú, prueba el ayudante de actualización con el gestor real, abre 20 segundos sin vincular cuenta en weston sin pantalla (Wayland) y desinstala, dentro de un contenedor; el AppImage se prueba aparte en Ubuntu 22.04. El workflow la repite en cada versión antes de crear el borrador. Un contenedor no es un equipo real, y Linux Mint, Pop!_OS, Zorin OS, Manjaro y EndeavourOS no se probaron por separado.

Los paquetes no llevan firma de la distribución (el `.rpm` no está firmado como paquete; comprueba la descarga con `SHA256SUMS`). El actualizador comprueba además la firma del manifiesto y del paquete antes de instalarlo. En Fedora y openSUSE, para ver vídeos hace falta el complemento libav de GStreamer (`gstreamer1-plugin-libav` o `gstreamer-plugins-libav`), que se instala como recomendado. En Arch, actualiza antes el sistema (`sudo pacman -Syu`).

**AppImage:** descárgalo, dale permiso de ejecución (clic derecho > **Propiedades** > permitir ejecutar como programa) y ábrelo con doble clic. Para verlo en el menú de aplicaciones con su icono, descarga también `kiubapp.sh` y ejecuta `bash kiubapp.sh install ./KiubApp_*_amd64.AppImage`. Puede hacer falta FUSE 2 (`libfuse2` o `fuse2`). `kiubapp.sh` acepta igual el `.deb`, el `.rpm` y el paquete de Arch.

No hay versión para Linux ARM (Raspberry Pi incluida), ni Flatpak, Snap o paquete de NixOS.

**Después de instalar:** busca **KiubApp** en el menú de aplicaciones (con el AppImage sin integrar, ábrelo con doble clic) y vincula tu cuenta con el QR. En el teléfono: **WhatsApp > Dispositivos vinculados > Vincular dispositivo**.

En Linux los botones de la ventana van integrados en la esquina de la app, sin barra aparte, si hay aceleración por GPU; en **Ajustes > Apariencia** puedes cambiar a la del sistema. La ventana transparente viene encendida y se puede apagar en ese mismo sitio.

**Si la ventana sale en blanco o solo se pinta a trozos:** sal de la app y ábrela con «Abrir en modo seguro» (clic derecho en su icono del menú) o con `whatsapp-app --modo-seguro`. Para averiguar qué combinación va bien en tu equipo, ejecuta `kiubapp-diagnostico` en una terminal y copia el resumen. Si algo va a tirones, **Ajustes > Acerca de > Prueba de rendimiento** mide con datos inventados y deja el resultado listo para copiar.

**Fluidez alta (experimental, apagada):** con NVIDIA en Wayland la app se desplaza a 60 Hz. En **Ajustes > Apariencia** se puede encender para ir hasta 120 Hz; gasta más GPU y se aplica al reiniciar.

**Aspecto según el escritorio.** En un equipo Linux real solo se han visto los menús y el uso básico en KDE Plasma (CachyOS, NVIDIA), así que los efectos de esta tabla están pendientes de revisión. La columna «Probado» dice lo que se ha comprobado aparte.

| Escritorio | Transparencia | Desenfoque detrás | Probado |
|---|---|---|---|
| KDE Plasma (Wayland) | Sí | Sí, lo pide la app a KWin | Solo menús y uso básico (CachyOS, NVIDIA) |
| Hyprland, SwayFX | Sí | Solo si tu escritorio desenfoca; activa **Mi escritorio ya desenfoca el fondo** | No |
| GNOME, Cinnamon, Xfce, MATE, LXQt, Sway, COSMIC, niri, i3 | Sí, si hay compositor | Solo si el compositor lo anuncia (`ext-background-effect-v1`) | No |
| Sin compositor o sin aceleración por GPU | No, fondo sólido | No | No |

En los escritorios en mosaico y sin bandeja, cerrar la ventana no sale de la app: ábrela otra vez para verla, o sal desde **Ajustes > Apariencia**. Para reglas de ventana, la clase esperada es `whatsapp-app` (sin comprobar; en Hyprland míralo con `hyprctl clients`).

<details>
<summary><b>Si algo falla en Linux</b></summary>

- **Ventana en blanco o negra** (común con NVIDIA): sal del todo de la app (**Salir** en la bandeja) y ábrela desde un terminal así:

  ```bash
  WEBKIT_DISABLE_DMABUF_RENDERER=1 whatsapp-app
  # Con el AppImage, desde su carpeta:
  WEBKIT_DISABLE_DMABUF_RENDERER=1 ./KiubApp_*_amd64.AppImage
  # AppImage integrado con kiubapp.sh:
  WEBKIT_DISABLE_DMABUF_RENDERER=1 ~/.local/bin/whatsapp-app.AppImage
  ```

- **No se instala:** ejecuta `uname -m`; debe decir `x86_64`.
- **El AppImage no abre:** instala FUSE 2: `libfuse2` (Debian y Ubuntu), `libfuse2t64` (Ubuntu 24.04), `fuse2` (Arch) o `fuse-libs` (Fedora).
- **Ver los errores:** abre `whatsapp-app` (o el AppImage) desde un terminal. Antes de compartir lo que salga, tapa los datos personales.

</details>

- **Llavero:** para abrir los chats y usar PIN hace falta `gnome-keyring` o KWallet con Secret Service (el `.deb` y el `.rpm` recomiendan uno; en Arch y con el AppImage instálalo tú). Sin llavero la app no abre los chats ni desbloquea el PIN: muestra un aviso con **Reintentar** hasta que el llavero responda.
- **Bandeja:** en GNOME hace falta la extensión AppIndicator para ver el icono; sin ella, abre KiubApp desde el menú de aplicaciones para recuperar la ventana.
- **Avanzado:** con [GitHub CLI](https://cli.github.com/) y sesión iniciada, `bash kiubapp.sh install` (sin archivo) descarga la última versión y comprueba su SHA-256.

## Actualizar

- **Instalación `.deb`, `.rpm` o de Arch:** en **Ajustes > Acerca de > Actualizaciones**, pulsa **Buscar actualizaciones** y luego **Actualizar**. Escribe la contraseña del sistema cuando la pida y, al terminar, pulsa **Reiniciar para actualizar**. Si algo falla, sigues en tu versión y **Descargar la nueva versión** abre GitHub como respaldo.
- **AppImage:** se actualiza desde la propia app con **Descargar e instalar**. A mano: descarga el nuevo y sustituye el anterior (o `bash kiubapp.sh update ./archivo.AppImage`).

<details>
<summary><b>Actualizar desde la propia app (macOS, AppImage y paquetes de Linux)</b></summary>

> En macOS y AppImage funciona desde la **1.0.1**, que se instala a mano (la 1.0.0 no lleva la clave de firma); las versiones siguientes ya llegan desde la app. En `.deb`, `.rpm` y Arch el botón **Actualizar** llega con la **1.3.0**, que se instala a mano: desde ella se actualizan las versiones siguientes con el botón.

La actualización integrada funciona en macOS (`.app`), en Linux con el AppImage y, desde la 1.3.0, en `.deb`, `.rpm` y Arch con el botón **Actualizar**: descarga el paquete firmado de tu distribución, pide la contraseña del sistema y lo instala con `apt`, `dnf`/`zypper` o `pacman`. La **Actualización automática** de fondo sigue solo en Mac y AppImage; en los paquetes el botón es manual. En modo de desarrollo se puede buscar, pero no instalar.

**Con el repositorio público no hace falta ningún permiso:** pulsa **Buscar actualizaciones** y ya está. Los pasos 1 y 2 solo son necesarios si el repositorio es privado; en ese caso la búsqueda ofrece **Configurar permiso**.

1. En GitHub crea un **permiso de GitHub** de solo lectura: **Settings > Developer settings > Personal access tokens > Fine-grained tokens > Generate new token**. Elige como propietario `iPapiDiego`, acceso **Only select repositories > `iPapiDiego/kiubapp`** y permiso **Contents: Read-only** (el permiso de metadatos se añade solo). Cópialo.
2. En la app abre **Ajustes > Acerca de > Actualizaciones > Permiso de GitHub**, pega el permiso y pulsa **Guardar**. La app lo comprueba contra GitHub y lo guarda en el llavero del sistema; el botón **Quitar** lo borra. La interfaz solo sabe si hay permiso o no, nunca lo muestra de vuelta.
3. Pulsa **Buscar actualizaciones**. Si hay una versión más nueva y firmada, aparece **Descargar e instalar** en Mac y AppImage, o **Actualizar** en `.deb`, `.rpm` y Arch; en los paquetes, escribe la contraseña del sistema cuando la pida y, al terminar, pulsa **Reiniciar para actualizar**. La app espera a que terminen los envíos pendientes, cierra el motor ordenadamente sin cerrar sesión y se reinicia.
4. Con **Buscar al iniciar** (activado) la app mira si hay versión nueva al abrirse, una vez al día mientras siga abierta y, si ya toca, cuando el equipo despierta o la desbloqueas. Si no hay Internet lo reintenta a la hora, hasta tres veces; después, al día siguiente.
5. Con **Actualizar automáticamente** (activado; solo Mac y AppImage) la descarga y la instala sola, por detrás. No reinicia ni te interrumpe: aparece «Actualización lista» y entra cuando pulses **Reiniciar para actualizar** o cuando cierres y vuelvas a abrir la app. Si lo apagas, solo avisa. Necesita **Buscar al iniciar**. En los paquetes `.deb`, `.rpm` y Arch este interruptor no aparece.

Si el permiso guardado caduca y el repositorio es público, la app sigue sin él, lo avisa y no lo borra. GitHub limita las consultas sin permiso (60 por hora y dirección IP): si se agotan, la app lo dice y lo reintenta más tarde.

No empieza con la app bloqueada ni mientras suena una llamada, grabas o envías algo. En Mac y AppImage tampoco instala sola si la carpeta de la app no permite escribir (pediría la contraseña de administrador) o falta espacio: lo dice y deja el botón **Descargar e instalar**. En `.deb`, `.rpm` y Arch no hay instalación automática de fondo: se instala al pulsar **Actualizar** y la contraseña la pide el sistema por polkit; la app no la ve. Si falla (sin conexión, firma, permiso cancelado, dependencias o gestor ocupado), sigues en tu versión y **Descargar la nueva versión** abre GitHub como respaldo.

La app solo acepta versiones firmadas con la clave pública configurada en `plugins.updater.pubkey` y solo descarga desde HTTPS de la API y los servidores de descargas de GitHub. La firma minisign la comprueba la app antes de instalar; después, ya con tu autorización de administrador, el ayudante comprueba que la copia coincide con la suma SHA-256 que le pasa la app, su nombre y su arquitectura.

</details>

## Desinstalar

- **Mac:** si quieres borrar también tus datos, usa antes **Cerrar sesión y borrar datos**; después arrastra la app a la Papelera.
- **Linux con `.deb`:** desinstala **KiubApp** desde el centro de software, o con `sudo apt remove kiub-app` (ese es el nombre del paquete).
- **Linux con `.rpm`:** `sudo dnf remove kiub-app` o `sudo zypper remove kiub-app`.
- **Arch:** `sudo pacman -R kiubapp`.
- **Linux con AppImage:** borra el archivo `.AppImage`; si lo integraste con el script, `bash kiubapp.sh uninstall`.

En Linux tus datos se conservan. Para borrarlos, usa antes en la app **Cerrar sesión y borrar datos**, o después de desinstalar borra estas carpetas (no se puede deshacer): `~/.local/share/com.whatsapp-app.desktop`, `~/.cache/com.whatsapp-app.desktop` y `~/.config/com.whatsapp-app.desktop`. Con el script: `bash kiubapp.sh uninstall --borrar-datos`.

El script comprueba las descargas con `SHA256SUMS` (con un archivo propio, solo si `SHA256SUMS` está en la misma carpeta), que detecta archivos dañados pero no es una firma.

## Atajos

En Mac usa <kbd>Cmd</kbd>; en Linux, <kbd>Ctrl</kbd>.

| Atajo | Qué hace |
| :--- | :--- |
| <kbd>Cmd/Ctrl</kbd> + <kbd>1</kbd> | Chats |
| <kbd>Cmd/Ctrl</kbd> + <kbd>2</kbd> | Llamadas |
| <kbd>Cmd/Ctrl</kbd> + <kbd>3</kbd> | Estados |
| <kbd>Cmd/Ctrl</kbd> + <kbd>4</kbd> | Galería |
| <kbd>Cmd/Ctrl</kbd> + <kbd>,</kbd> | Ajustes |
| <kbd>Cmd/Ctrl</kbd> + <kbd>K</kbd> | Paleta: ir a un chat, sección o acción |
| <kbd>Cmd/Ctrl</kbd> + clic | Abrir ese chat en el segundo panel (al lado) |
| <kbd>Cmd/Ctrl</kbd> + <kbd>Intro</kbd> | En la paleta, abrir el chat elegido al lado |
| <kbd>Cmd/Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>P</kbd> | Activar o apagar el modo presentación |
| <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> | En el visor de fotos: acercar, alejar y volver a 1x |
| <kbd>Shift</kbd> + <kbd>F10</kbd> | Menú del chat seleccionado |
| <kbd>Cmd/Ctrl</kbd> + <kbd>Shift</kbd> + <kbd>S</kbd> | Seleccionar varios mensajes |
| <kbd>Cmd/Ctrl</kbd> + <kbd>Z</kbd> | Con el cuadro vacío y sin editar, deshacer el último texto enviado (si «Deshacer envío» está encendido) |
| <kbd>Intro</kbd> | Enviar los adjuntos |
| <kbd>Esc</kbd> | Cerrar menús |

## Preguntas frecuentes

<details>
<summary><b>¿Puedo hacer llamadas?</b></summary>

No dentro de la app. Las salientes se abren en WhatsApp oficial (en Linux, WhatsApp Web) después de preguntarte. Las entrantes te avisan para que contestes en el teléfono o las rechaces, y quedan registradas en su chat.

</details>

<details>
<summary><b>Cerré la ventana y la app sigue abierta</b></summary>

Es así a propósito: la ventana se oculta y la sesión sigue en la bandeja. Para cerrarla del todo, elige **Salir** en la bandeja. En GNOME sin la extensión AppIndicator no verás el icono: vuelve a abrir la app desde el menú de aplicaciones.

</details>

<details>
<summary><b>Me faltan chats o mensajes antiguos</b></summary>

Al vincular un dispositivo nuevo, la app pide a WhatsApp el historial completo (hasta 3.650 días y 10 GB como petición; WhatsApp decide qué envía). Mientras llegan los bloques se muestra el avance («Trayendo tus chats anteriores…») y, si el teléfono deja de enviar, un aviso con **Seguir**.

Al abrir un chat y subir hasta el principio, la app pide al teléfono los 50 mensajes anteriores al más antiguo guardado. Si no hay mensaje guardado del que tirar (chat sin historial previo), indica que hay que volver a vincular para traer sus mensajes. Además, sin volver a vincular, la app recupera chats con historial de forma automática: empieza 60 segundos después de conectar, pide un chat cada 10 segundos, hace como máximo 40 peticiones por sesión vinculada y nunca se adelanta a una petición tuya.

Si faltan chats antiguos o quieres volver a traerlos, pulsa **Volver a vincular** en el aviso de historial. Hay que confirmarlo: se cierra la sesión en este equipo y se vuelve a pedir el QR. En el teléfono no se borra nada y los datos de este equipo no se eliminan al cerrar sesión salvo que elijas borrar los datos locales. El historial se guarda en tu equipo sin el antiguo recorte de 2.000 mensajes por chat; el límite de 10 GB de abajo es solo de la caché de archivos multimedia.

</details>

<details>
<summary><b>¿Cuánto espacio ocupa?</b></summary>

La caché guarda los archivos multimedia ya descargados (fotos, vídeos, audios, documentos y otros como stickers) para no volver a bajarlos. Vive en la carpeta de caché de la app, separada de los chats y la sesión.

- **Ajustes > Almacenamiento** muestra el uso total de la caché sobre su límite de **10 GB**, el desglose por tipo (fotos, vídeos, audios, documentos y otros) con una barra de colores, y aparte lo que ocupan los chats y la sesión. El desglose se lee también con colores distinguibles para daltonismo y contraste suficiente.
- La caché se gestiona como LRU: al superar los 10 GB se borra lo más antiguo. También intenta dejar libre al menos 1 GB en el disco y, si hay poco espacio, borra solo lo necesario; si aun así no cabe un archivo, lo rechaza sin dejar temporales. Cada archivo tiene un máximo de 100 MiB.
- **Borrar caché** (con confirmación) vacía la caché multimedia sin borrar los chats ni cerrar sesión. Las fotos se vuelven a descargar al abrirlas. Los borradores de texto viven en `chats.db`, no en la caché: no se borran con esta acción, sino al cerrar sesión.
- Los adjuntos pendientes y fallidos se guardan en los datos privados de la app, no en la caché: **Borrar caché** tampoco los elimina. Los fallidos tienen un máximo de **50 archivos y 1 GB por cuenta**, dejando 1 GB libre en el disco, y se borran al enviarse, descartarse o cerrar sesión. Las notas de voz no se conservan.
- Cerrar sesión y borrar datos elimina además la sesión, los chats, los borradores, los adjuntos fallidos, los avatares, la caché, las copias de seguridad de los chats (`wa/copia`), las restauraciones apartadas (`antes-de-restaurar-*`) y las carpetas apartadas con **Vincular de nuevo**. Funciona aunque no haya conexión: en ese caso la app te pide que quites también este dispositivo desde tu teléfono, en Dispositivos vinculados. Para volver a usarla hay que escanear el QR y sincronizar de nuevo.

</details>

<details>
<summary><b>¿Qué hace la app cuando no la estoy viendo?</b></summary>

Si lleva **3 minutos sin verse** (minimizada, cerrada a la bandeja, ⌘H, tapada del todo o detrás de un juego a pantalla completa) entra en ahorro: para los relojes, no descarga las fotos de la conversación, recorta las cachés de miniaturas y avatares y suelta los chats que no están abiertos. Los mensajes, avisos y contadores siguen igual. No hay nada que configurar. No es un ahorro de memoria apreciable: en el banco de pruebas pasó de 279 a 265 MB, dentro del margen de ruido.

</details>

<details>
<summary><b>¿Puedo cambiar mi foto de perfil o crear comunidades?</b></summary>

No. Las comunidades existentes solo se muestran.

</details>

## Lo que no hace y lo que no se ha probado

- **Cuenta real y Linux:** en macOS la app ya se usa con una cuenta real de WhatsApp, donde aparecieron los fallos corregidos en la 1.6.1; en Linux real solo se han visto los menús y el uso básico, en KDE Plasma (CachyOS, NVIDIA). Los cambios de la 2.0.0 se han probado con pruebas automáticas y demo. «Restaurar copia» sin probar con datos reales. Firma ad hoc: macOS puede volver a pedir la contraseña del llavero. Lo que sigue se ha probado sobre todo con datos simulados: reenviar, editar, eliminar, fijar, confirmaciones por persona, fichas, avisos y sonidos, adjuntos, audios y documentos nuevos (también textos que mencionan HTML), menciones (también en pies de foto, vídeo y documento), acciones de chat, historial completo, recuperación de fotos caducadas, comunidades y confirmaciones de lectura apagadas.
- **Linux:** las pruebas de Linux se hacen en contenedores. El código de Linux ya compila en GitHub; el ayudante se probó con `apt`, `dnf`, `zypper` y `pacman` reales en contenedores (Ubuntu 22.04 y 24.04, Debian 12 y 13, Fedora, openSUSE Tumbleweed y Arch), incluida una actualización real desde un paquete anterior de prueba, y la app abre en Wayland sin pantalla. Sigue sin probar el botón **Actualizar** completo (descarga y contraseña) en un equipo real.
- **Pegar imágenes:** las pruebas usan archivos y portapapeles simulados; no se ha usado el portapapeles real en la app abierta. En Linux ya compila en GitHub; sigue sin probarse pegar imágenes en un escritorio Linux real.
- **Adjuntos fallidos:** no se ha comprobado el reintento de adjuntos fallidos en la app abierta; las pruebas usan datos simulados y falta comprobar que WhatsApp no duplica el mensaje al reintentar con el mismo identificador. Las copias cifradas y su conversión desde la 1.3.0 se han probado con archivos y un sidecar simulados; las vistas previas pendientes y la caché multimedia siguen sin cifrar. Las notas de voz no se conservan.
- **Menciones:** la lista se comprobó en el navegador (modo demo), no en la app nativa ni en WebKitGTK.
- **Zoom, vistas previas de enlaces y estados desde el chat:** se han probado con pruebas automáticas y datos simulados; faltan la revisión visual en pantalla y comprobar estos flujos con una cuenta real de WhatsApp.
- **Nuevo chat:** no busca por nombre de usuario porque la librería de WhatsApp no lo ofrece; solo comprueba números y enlaces `wa.me` o `api.whatsapp.com` cuando se piden. Las comprobaciones usan clientes simulados, no una cuenta real.
- **Mensajes de bots y empresas:** los antiguos guardados sin el contenido original no se recuperan; muestran «Ábrelo en tu teléfono para verlo». Las respuestas y opciones se prueban con mensajes simulados.
- **Copia y restauración:** la copia automática y «Restaurar copia» se han probado con pruebas automáticas y bases simuladas; no se ha probado «Restaurar copia» con datos reales.
- **Dos chats lado a lado:** se ha probado con pruebas automáticas y datos simulados; faltan la revisión visual en pantalla y el arrastre real desde Finder o el escritorio Linux (escalas y dos pantallas), el micrófono real y el aviso de soltado rechazado en pantalla.
- **Deshacer envío, paleta, modo presentación, exportar a PDF, stickers, encuestas y votos, ubicación, contactos y estados con foto:** se han probado con pruebas automáticas y datos simulados; faltan la revisión visual en pantalla, el diálogo de impresión real en Mac y Linux y comprobar algunos envíos nuevos, los votos y la publicación de estados con foto con una cuenta real.
- **Borradores:** no se han usado en la app real; el bloqueo, la salida y la recuperación se prueban con un escritor y un supervisor simulados. Al bloquear o salir se pueden perder hasta los últimos 150 ms de escritura que aún no habían llegado a Rust.
- **Publicación y actualización reales:** no se ha probado de principio a fin una actualización desde la app.
- **Suspensión y bloqueo de pantalla reales:** el bloqueo automático se probó con pruebas automáticas.
- **Cifrado de las bases:** la migración y el cifrado de `session.db` y `chats.db` se han probado con bases sintéticas y un llavero simulado; el cifrado ya se usa en macOS con una cuenta real, pero faltan un apagón y un disco lleno reales y sigue sin probarse en un escritorio Linux. El historial puede llegar incompleto: lo decide WhatsApp.

Las novedades de cada versión están en [`CHANGELOG.md`](./CHANGELOG.md).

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
| `scripts/check-version.sh vX.Y.Z` | Verifica que las versiones (incluido `Cargo.lock`) coinciden con la etiqueta. |
| `scripts/build-macos.sh` | Genera y verifica el `.dmg` para Apple Silicon. |
| `scripts/build-sidecar.sh` | Genera `src-tauri/binaries/wa-sidecar-<triple>`. |

El workflow [`.github/workflows/ci.yml`](./.github/workflows/ci.yml) ejecuta en Ubuntu y macOS las pruebas (incluidas las del ayudante de actualización, `scripts/linux/test-update-helper*.sh`), tipos, build, Go, Rust y el empaquetado Linux sin firmar (`.deb` y AppImage como artefacto `linux-bundles`). El workflow [`.github/workflows/release.yml`](./.github/workflows/release.yml) solo se lanza a mano o al subir una etiqueta `v*`.

## Estructura

| Carpeta | Contenido |
| :--- | :--- |
| `src/` | Interfaz (Astro, Svelte, Tailwind, TypeScript) |
| `src-tauri/` | App de escritorio en Rust (Tauri v2) |
| `sidecar/` | Motor de WhatsApp en Go (whatsmeow y SQLite) |
| `tests/` | Pruebas con `bun test` |
| `scripts/` | Compilar, instalar y publicar |
| `docs/` | Documentación técnica y capturas |

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md): capas, contratos y publicación.
- [`docs/SECURITY_AND_CACHE.md`](./docs/SECURITY_AND_CACHE.md): seguridad, datos y caché.
- [`docs/THEMES.md`](./docs/THEMES.md): temas y cómo añadir uno.
- [`CLAUDE.md`](./CLAUDE.md) y [`AGENTS.md`](./AGENTS.md): reglas de desarrollo.

## Publicar una versión

<details>
<summary><b>Guía completa: certificado, claves, secretos y publicación</b></summary>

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

Se hace una sola vez y lo hace el dueño del repositorio en su Terminal, sin pegar la clave privada ni la contraseña en ningún chat. La clave privada firma los paquetes que descarga el actualizador; la pública va dentro de la app y sirve para comprobar la firma. Es distinta del certificado de macOS.

1. Genera el par de claves fuera del repositorio: `bunx tauri signer generate -w ~/.tauri/whatsapp-app.key`. Te pedirá una contraseña para la clave privada. Guarda una copia segura de la clave privada y de la contraseña; si se pierden, las versiones nuevas no podrán actualizar a las instaladas.
2. Copia **todo el contenido** del archivo público `~/.tauri/whatsapp-app.key.pub` dentro de `src-tauri/tauri.conf.json`, en `plugins.updater.pubkey` (una sola línea entre las comillas). El repositorio ya la trae puesta; si generas otra, las apps instaladas con la anterior no podrán actualizarse solas.
3. La clave privada nunca se sube al repositorio. El archivo `scripts/release/latest-json.ts` prepara `latest.json` con las URLs de la API de GitHub y los artefactos firmados; `release.yml` lo sube al borrador junto con `.app.tar.gz`, `.app.tar.gz.sig`, `.AppImage.sig`, los `.deb.sig`, `.rpm.sig` y `.pkg.tar.zst.sig` de los paquetes que pasaron sus pruebas. `latest.json` incluye los targets `darwin-aarch64`, `linux-x86_64` (AppImage) y `linux-x86_64-deb`, `linux-x86_64-rpm` y `linux-x86_64-pacman` para los paquetes de Linux.

### 3. Secretos en GitHub (solo por nombre)

En GitHub, **Settings > Secrets and variables > Actions > New repository secret**:

| Nombre | Obligatorio | Valor |
| :--- | :--- | :--- |
| `TAURI_SIGNING_PRIVATE_KEY` | Sí, para el actualizador | Contenido completo del archivo privado `~/.tauri/whatsapp-app.key`. |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | Sí, para el actualizador | Contraseña elegida al generar la clave. |
| `MACOS_CERTIFICATE_P12_BASE64` | No | Certificado «WhatsApp Dev» exportado como `.p12` y codificado en base64. Sin él, el `.dmg` se firma ad hoc. |
| `MACOS_CERTIFICATE_PASSWORD` | No | Contraseña del `.p12`. |

Desde la carpeta del proyecto, con [GitHub CLI](https://cli.github.com/), los dos secretos de firma también se pueden subir así (el segundo comando pide la contraseña sin mostrarla):

```bash
gh secret set TAURI_SIGNING_PRIVATE_KEY < ~/.tauri/whatsapp-app.key
gh secret set TAURI_SIGNING_PRIVATE_KEY_PASSWORD
```

Antes de compilar, el workflow firma un archivo pequeño y lo comprueba con la clave pública. Si falta un secreto, la contraseña es incorrecta o la clave no corresponde, se detiene con un mensaje y no publica nada. Para probar solo eso, lanza **Actions > Release > Run workflow** con **Probar solo la firma del actualizador**.

### 4. Permiso de GitHub en la app (solo con el repositorio privado)

Crea el token fine-grained como se explica en [Actualizar](#actualizar) (solo el repositorio `iPapiDiego/kiubapp`, permiso **Contents: Read-only**) y pégalo una sola vez en **Ajustes > Acerca de > Actualizaciones > Permiso de GitHub > Guardar**. No es un secreto del repositorio: vive en el llavero de cada equipo que vaya a buscar actualizaciones. El apartado solo aparece en versiones construidas con la clave pública: la primera de ellas se instala a mano.

### 5. Publicar la versión

1. Iguala la versión en `package.json`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock` y `src-tauri/tauri.conf.json`, y anota los cambios en [`CHANGELOG.md`](./CHANGELOG.md). Comprueba que coinciden con `scripts/check-version.sh vX.Y.Z` (la etiqueta debe ser `vX.Y.Z`).
2. Sube una etiqueta `vX.Y.Z` o lanza **Actions > Release > Run workflow** a mano. El workflow `release.yml` construye macOS (`.dmg` y `.app.tar.gz` con su `.sig`) y Linux (`.deb`, `.rpm`, paquete de Arch y AppImage con su `.AppImage.sig`), prueba el arranque y el ayudante de actualización con el gestor real en contenedores limpios (si fallan el `.rpm` o el de Arch, la versión sale sin ese formato y con un aviso), firma los paquetes de Linux que pasaron sus pruebas y crea un **borrador** con los instaladores, `kiubapp.sh`, `SHA256SUMS` y `latest.json`. La casilla **Probar solo Linux** construye y prueba sin macOS ni borrador, para gastar menos minutos.
3. Revisa el borrador y **publícalo** a mano. La app solo ve versiones publicadas: los borradores no aparecen como última versión.

</details>

## Licencia

Este programa es **software libre con licencia GPL versión 3** (GPL-3.0-only), © 2026 Diego AP: puedes usarlo, estudiarlo, modificarlo y compartirlo. Si entregas a otra persona una copia, modificada o no, tiene que ser con esta misma licencia y dándole acceso al código fuente. Se entrega **sin ninguna garantía**. El texto completo está en [`LICENSE`](./LICENSE) y el titular en [`COPYRIGHT`](./COPYRIGHT).

- **Código fuente de cada versión:** está en su etiqueta `vX.Y.Z` del repositorio (por ejemplo, `v1.3.0`).
- **Componentes de terceros:** cada uno conserva su licencia; la lista revisada está en [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md). El motor de WhatsApp usa `libsignal` (GPL-3.0) y whatsmeow (MPL-2.0).
- **Proyecto no oficial:** no tiene relación con WhatsApp ni con Meta. «WhatsApp», su logotipo y «Meta» son marcas de sus dueños, y la licencia no da ningún derecho sobre ellas.

### Copia local de chats

KiubApp guarda una copia cifrada de `chats.db` en `wa/copia` (nunca copia `session.db`) antes de cambiar el formato de la base al actualizar. Si la copia falla o no cabe, los chats siguen guardados en este equipo y se puede reintentar o confirmar «Abrir sin copia»; en ese caso no habrá copia de esa actualización. En **Ajustes > Almacenamiento**, o desde el aviso si la base está dañada, se puede **Restaurar copia** si es válida y de la cuenta actual: sustituye el historial activo por el de la copia y aparta el anterior en `antes-de-restaurar-*`, pero pueden perderse los mensajes recibidos después de la copia y volver chats vaciados o mensajes borrados. Mientras exista `wa/copia/restaurando.json` no se abre ni se crea ninguna base. **Cerrar sesión y borrar datos locales** elimina las copias, las restauraciones apartadas, sus temporales y `cuenta-actual`; una desvinculación remota borra `cuenta-actual` y conserva las copias. «Vincular de nuevo» aparta también `copia`, `cuenta-actual`, `data-generation` y `antes-de-restaurar-*` en `sin-clave-*` sin borrarlos, y se eliminan con un cierre de sesión posterior.
