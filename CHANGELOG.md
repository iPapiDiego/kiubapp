# Cambios

## 1.0.2 — 2026-12-23

### Actualizaciones

- Con el repositorio público, buscar, descargar e instalar funciona **sin permiso de GitHub**. La búsqueda diaria y la instalación automática tampoco lo piden.
- Si el repositorio es privado (o todavía no hay versión), aparece «Configurar permiso», sin error en rojo.
- El «Permiso de GitHub» es opcional y va plegado; solo se muestra si hace falta o si ya hay uno guardado.
- Si el permiso guardado ha caducado y el repositorio es público, la app sigue sin él, lo avisa y no lo borra.
- Si GitHub limita las consultas, se explica que no es un problema de permiso y se reintenta más tarde.

### Llamadas

- En Mac, «Abrir WhatsApp oficial» solo aparece si la app oficial está instalada.

### Licencia

- El proyecto pasa a publicarse con la licencia GPL-3.0 (GPL-3.0-only). Los paquetes la incluyen.

### Sin probar todavía

- Buscar y actualizar contra GitHub con el repositorio ya público.
- Los paquetes nuevos con la licencia dentro, y un equipo Linux real.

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
