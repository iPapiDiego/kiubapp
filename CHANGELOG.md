# Cambios

## Próxima versión

- Linux se instala como una app normal: se descarga el `.deb` o el AppImage con el navegador, sin GitHub CLI ni terminal.
- Instalación `.deb`: Ajustes > Acerca de muestra «Descargar la nueva versión», que abre la página de la versión en github.com.
- `whatsapp.sh` instala y actualiza desde un archivo ya descargado; `gh` queda como opción avanzada.
- El `.deb` y el AppImage incluyen la ficha AppStream y la categoría de mensajería.
- Paquetes nuevos: `.rpm` para Fedora y openSUSE, y `.pkg.tar.zst` para Arch, Manjaro y EndeavourOS. `whatsapp.sh` los instala y desinstala.
- Los paquetes del sistema muestran «Esta instalación no se actualiza sola» y el botón de descargar la nueva versión; un AppImage ajeno en el entorno ya no confunde esa detección.
- El `.deb` ya no repite dependencias.
- La publicación prueba el arranque de cada paquete en contenedores limpios antes de crear el borrador.
- Sin comprobar en un equipo Linux real.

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
