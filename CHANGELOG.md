# Cambios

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
