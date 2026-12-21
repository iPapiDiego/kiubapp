# Sidecar WhatsApp

El protocolo NDJSON v1 expone `chats_list` y `chat_avatar`, además de los eventos `chat_upsert`, `chat_remove`, `presence` y `sync_progress`. La lista admite filtros, búsqueda por nombre sin distinguir mayúsculas ni acentos y paginación por cursor. Las vistas previas contienen hasta 120 caracteres o una etiqueta para archivos multimedia.

La base privada `chats.db` contiene resúmenes y hasta 2000 mensajes por chat. Los avatares se almacenan en `avatars/` como PNG de hasta 128 píxeles y caducan a las 24 horas. Cerrar sesión elimina estos datos; ambos almacenes están separados de la base de sesión.

La sincronización utiliza HistorySync, mensajes, recibos y eventos de app state. Whatsmeow proporciona fijados, archivados y silenciados, y expone la lista de favoritos mediante el evento genérico `AppState` y `FavoritesAction`. La disponibilidad de presencia depende de las suscripciones y de la privacidad configurada en WhatsApp. La sincronización y la resolución de nombres están sujetas a los datos que WhatsApp entrega al dispositivo vinculado.

Verificación sin red: `go vet ./...` y `go test -race ./...`. Desde la raíz del repositorio: `scripts/build-sidecar.sh`.

Los identificadores LID se aceptan en avatares y eventos; el almacén de whatsmeow los resuelve a número cuando existe la correspondencia. Si no existe, se muestra «Contacto sin nombre» hasta disponer de un nombre o número; los grupos sin nombre muestran «Grupo sin nombre». Los números se formatean con `libphonenumber` (dependencia `nyaruka/phonenumbers`), cuyos metadatos permiten aplicar formatos internacionales sin suponer un país.

La presencia conserva por chat los últimos valores de conexión y escritura, y la escritura caduca tras diez segundos sin renovación. Los cursores tienen un límite de 2048 bytes en ambos extremos del protocolo.

F3 agrega historial en `chats.db` (hasta 2000 mensajes por chat), paginación inversa, envío de texto con ID de cliente, respuestas, reacciones, recibos y avisos de escritura. El multimedia se describe con metadatos sin descargar automáticamente los archivos. Los eventos de contenido y reacciones se suprimen mientras la app está bloqueada. Los identificadores LID se fusionan en su PN al conocerse la correspondencia local; la fusión de chats y mensajes se confirma en una única transacción.

F4 conserva los descriptores privados necesarios para la descarga de los nuevos mensajes y los de HistorySync recibidos desde la actualización; mensajes antiguos anteriores a F4 pueden no tener descriptor hasta recibirlos de nuevo. Los archivos descifrados van a `app_cache_dir/wa-media`, con permisos privados y límite LRU de 500 MiB; se borran al limpiar caché o cerrar sesión. Las miniaturas son JPEG de hasta 64 KiB, y las estrellas se sincronizan con `BuildStar` de whatsmeow.

En macOS 15.4 o posterior, WKWebView admite OGG/Opus según [WebKit](https://webkit.org/blog/16574/); macOS 15.0–15.3 no tiene esa garantía. WebKitGTK utiliza [GStreamer](https://docs.webkit.org/Ports/WebKitGTK%20and%20WPE%20WebKit/Multimedia.html) y requiere sus complementos de demultiplexación Ogg y decodificación Opus. Si faltan, la alternativa mínima sin ffmpeg es instalar esos complementos en Linux; en macOS anterior a 15.4 se necesita un decodificador Opus y un demultiplexor Ogg que entreguen PCM/WAV o actualizar el sistema.

F5 usa `GetUserInfo`, `SetStatusMessage`, app state para el nombre, `GetContactQRLink`, `StatusBroadcast`, `GetJoinedGroups` y `GetSubGroups`. La app registra estados recibidos en una ventana de 24 horas y elimina los caducados al recibir o consultar estados; las llamadas se alimentan de `CallLogAction` y eventos de llamada. El historial disponible depende de los datos que WhatsApp entregue al dispositivo vinculado. Whatsmeow no expone una API pública para cambiar la foto de perfil ni para iniciar llamadas completas: el cambio de foto devuelve `unsupported` y las llamadas salientes se abren en WhatsApp oficial tras confirmación. Se pueden rechazar ofertas entrantes mediante `RejectCall`.
