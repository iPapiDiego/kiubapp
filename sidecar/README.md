# Sidecar WhatsApp

El protocolo NDJSON v1 expone `chats_list` y `chat_avatar`, además de los eventos `chat_upsert`, `chat_remove`, `presence` y `sync_progress`. La lista admite filtros, búsqueda por nombre sin distinguir mayúsculas ni acentos y paginación por cursor. Las vistas previas contienen hasta 120 caracteres o una etiqueta para archivos multimedia.

La base privada `chats.db` contiene únicamente los resúmenes y el último mensaje de cada chat. Los avatares se almacenan en `avatars/` como PNG de hasta 128 píxeles y caducan a las 24 horas. Cerrar sesión elimina estos datos; ambos almacenes están separados de la base de sesión.

La sincronización utiliza HistorySync, mensajes, recibos y eventos de app state. Whatsmeow proporciona fijados, archivados y silenciados, y expone la lista de favoritos mediante el evento genérico `AppState` y `FavoritesAction`. La disponibilidad de presencia depende de las suscripciones y de la privacidad configurada en WhatsApp. La sincronización y la resolución de nombres están sujetas a los datos que WhatsApp entrega al dispositivo vinculado.

Verificación sin red: `go vet ./...` y `go test -race ./...`. Desde la raíz del repositorio: `scripts/build-sidecar.sh`.

Los identificadores LID se conservan como claves estables y se aceptan en avatares y eventos: el almacén de whatsmeow resuelve LID a número cuando existe la correspondencia. Si no existe, se muestra «Contacto sin nombre» hasta disponer de un nombre o número; los grupos sin nombre muestran «Grupo sin nombre». Los números se formatean con `libphonenumber` (dependencia `nyaruka/phonenumbers`), cuyos metadatos permiten aplicar formatos internacionales sin suponer un país.

La presencia conserva por chat los últimos valores de conexión y escritura, y la escritura caduca tras diez segundos sin renovación. Los cursores tienen un límite de 2048 bytes en ambos extremos del protocolo.

F3 agrega historial en `chats.db` (hasta 2000 mensajes por chat), paginación inversa, envío de texto con ID de cliente, respuestas, reacciones, recibos y avisos de escritura. El multimedia se presenta como metadatos, sin descargar los archivos. Los eventos de contenido y reacciones se suprimen mientras la app está bloqueada. Los identificadores LID se fusionan en su PN al conocerse la correspondencia local; la fusión de chats y mensajes se confirma en una única transacción.
