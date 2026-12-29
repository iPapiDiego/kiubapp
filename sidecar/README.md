# Sidecar WhatsApp

El protocolo NDJSON v1 expone `chats_list` y `chat_avatar`, además de los eventos `chat_upsert`, `chat_remove`, `presence`, `sync_progress` y `chat_pinned`. La lista admite filtros, búsqueda por nombre sin distinguir mayúsculas ni acentos y paginación por cursor. Los canales y difusiones sin mensajes guardados no salen de la lista normal; al buscar por nombre se devuelven sin `contact_only`, y los grupos siguen saliendo aunque no tengan mensajes. Las vistas previas contienen hasta 120 caracteres o una etiqueta para archivos multimedia. `chat.last` incluye opcionalmente `kind` (mismo valor que `message.kind`), `duration_s` (audio, voz o vídeo) y `sender_name` (solo grupos y mensajes de otros, nombre resuelto corto); las filas antiguas sin esos campos se completan desde el mensaje guardado al abrir el almacén o al leer el chat, sin ralentizar `chats_list`.

`messages_list` incluye `pinned: {id, preview} | null` en la página más reciente. `PinInChatMessage` (`PIN_FOR_ALL`/`UNPIN_FOR_ALL`, con caducidad `messageAddOnDurationInSecs` si viene) fija o quita el mensaje en vivo y en historial solo si existe en el almacén y no está borrado; en directo acepta a cualquiera de los dos participantes y en grupo acepta lo que entregue WhatsApp. Borrar el mensaje quita el fijado y los avisos de fijado no cuentan como último mensaje ni como no leídos. El evento `chat_pinned {chat_jid, pinned}` se emite solo cuando cambia el fijado y se suprime con la app bloqueada. La base `chats.db` avanza con migraciones versionadas por `PRAGMA user_version` (v5 crea `pinned_messages`); los fijados se trasladan al fusionar LID→PN y se borran al cerrar sesión.

La base privada `chats.db` contiene resúmenes e historial de mensajes (sin tope por chat). Los avatares se almacenan en `avatars/` como PNG de hasta 128 píxeles y caducan a las 24 horas. Cerrar sesión elimina estos datos; ambos almacenes están separados de la base de sesión.

La sincronización utiliza HistorySync, mensajes, recibos y eventos de app state. Whatsmeow proporciona fijados, archivados y silenciados, y expone la lista de favoritos mediante el evento genérico `AppState` y `FavoritesAction`. La disponibilidad de presencia depende de las suscripciones y de la privacidad configurada en WhatsApp. La sincronización y la resolución de nombres están sujetas a los datos que WhatsApp entrega al dispositivo vinculado.

Verificación sin red: `go vet ./...` y `go test -race ./...`. Desde la raíz del repositorio: `scripts/build-sidecar.sh`.

Los identificadores LID se aceptan en avatares y eventos; el almacén de whatsmeow los resuelve a número cuando existe la correspondencia. Si no existe, se muestra «Contacto sin nombre» hasta disponer de un nombre o número; los grupos sin nombre muestran «Grupo sin nombre», los canales «Canal sin nombre», las listas de difusión «Difusión sin nombre» y `status@broadcast` nunca se guarda como chat. Los canales usan el nombre real de whatsmeow (evento `NewsletterJoin` o `GetSubscribedNewsletters` una sola vez en segundo plano) y se clasifican como `channel`, no como contactos directos. Al abrir o consultar, las vistas previas antiguas «Mensaje» se recalculan desde el mensaje guardado (o «Mensaje no compatible» si el tipo no se reconoce). Las ediciones solo se aplican si las envía el autor original (incluidos alias LID/número y mensajes propios de otro dispositivo); los borrados de terceros en grupos requieren comprobar que quien los envía es administrador. Los números se formatean con `libphonenumber` (dependencia `nyaruka/phonenumbers`), cuyos metadatos permiten aplicar formatos internacionales sin suponer un país. El protocolo acepta `@newsletter` y `@broadcast` (usuario numérico) solo en órdenes de lectura; las órdenes de envío mantienen contacto, LID y grupo.

La presencia conserva por chat los últimos valores de conexión y escritura, y la escritura caduca tras diez segundos sin renovación. Los grupos solo emiten escritura (nunca estado en línea), y canales y difusiones no emiten presencia. Los cursores tienen un límite de 2048 bytes en ambos extremos del protocolo.

F3 agrega historial en `chats.db` (sin tope por chat), paginación inversa, envío de texto con ID de cliente, respuestas, reacciones, recibos y avisos de escritura. El multimedia se describe con metadatos sin descargar automáticamente los archivos. Los eventos de contenido y reacciones se suprimen mientras la app está bloqueada. Los identificadores LID se fusionan en su PN al conocerse la correspondencia local; la fusión de chats y mensajes se confirma en una única transacción.

`classifyMessage` clasifica una sola vez los mensajes entrantes para vista previa, guardado e historial: descarta mensajes de control sin contenido (claves de grupo, contexto, pines, votos, álbum, etc.), desempaqueta envoltorios FutureProof y reconoce invitaciones, ubicaciones en vivo, videomensajes, botones, listas, plantillas, productos, pedidos, contactos, encuestas y eventos.

F4 conserva los descriptores privados necesarios para la descarga de los nuevos mensajes y los de HistorySync recibidos desde la actualización; mensajes antiguos anteriores a F4 pueden no tener descriptor hasta recibirlos de nuevo. Los archivos descifrados van a `app_cache_dir/wa-media`, con permisos privados y límite LRU de 10 GiB; se borran al limpiar caché o cerrar sesión. Las miniaturas son JPEG de hasta 64 KiB, y las estrellas se sincronizan con `BuildStar` de whatsmeow.

En macOS 15.4 o posterior, WKWebView admite OGG/Opus según [WebKit](https://webkit.org/blog/16574/); macOS 15.0–15.3 no tiene esa garantía. WebKitGTK utiliza [GStreamer](https://docs.webkit.org/Ports/WebKitGTK%20and%20WPE%20WebKit/Multimedia.html) y requiere sus complementos de demultiplexación Ogg y decodificación Opus. Si faltan, la alternativa mínima sin ffmpeg es instalar esos complementos en Linux; en macOS anterior a 15.4 se necesita un decodificador Opus y un demultiplexor Ogg que entreguen PCM/WAV o actualizar el sistema.

F5 usa `GetUserInfo`, `SetStatusMessage`, app state para el nombre, `GetContactQRLink`, `StatusBroadcast`, `GetJoinedGroups` y `GetSubGroups`. La app registra estados recibidos en una ventana de 24 horas y elimina los caducados al recibir o consultar estados; las llamadas se alimentan de `CallLogAction` y eventos de llamada. El historial disponible depende de los datos que WhatsApp entregue al dispositivo vinculado. Whatsmeow no expone una API pública para cambiar la foto de perfil ni para iniciar llamadas completas: el cambio de foto devuelve `unsupported` y las llamadas salientes se abren en WhatsApp oficial tras confirmación. Se pueden rechazar ofertas entrantes mediante `RejectCall`. Los mensajes de texto pueden traer `link` (vista previa incluida en el propio mensaje). `calls_chat {jid}` lista las llamadas de un chat; los eventos `call_incoming`, `call_ended` y `call_log` avisan de la oferta, su final y los cambios del registro.

La conexión revisa contactos, ajustes locales de app state y grupos unidos para recuperar nombres y entradas; esto no demuestra que exista historial completo. `wa_status.history` informa `missing` si no se recibió historia inicial, `partial` si solo hay una parte y `complete` solo tras una sincronización `FULL` finalizada y guardada correctamente. En `missing` o `partial` puede ser necesario volver a vincular el dispositivo para recibir la sincronización inicial completa. Al reconectar se solicitan hasta diez páginas bajo demanda de 50 mensajes anteriores a anclas ya guardadas: WhatsApp no permite esta vía cuando no existe un mensaje ancla y no garantiza recuperar todos los chats ni su historial.

Las lecturas de estado, chats y mensajes usan los datos locales antes de conectar. `chats.db` usa WAL y conexiones de lectura separadas; la resolución de LID sucede en segundo plano y los alias fusionados persisten para consultas sin red. Los auxiliares WAL se eliminan al cerrar sesión. Para medir con datos sintéticos: `WA_SYNTH_BENCH=1 go test ./internal/store -run TestSyntheticHistoryLatency -count=1 -v`.

Las ediciones cifradas se descifran con el cliente activo de whatsmeow. Si una
edición o un borrado llega antes del original, se guarda en la base cifrada y
se aplica al recibirlo tras validar al autor o al administrador del grupo. Los
pendientes caducan a los 30 días y se limitan a 1.000. Al vaciar un chat se
conservan los destacados, se borran los medios afectados y se impide recuperar
mensajes anteriores desde el historial. Los mensajes editados del historial
conservan su identificador y los descriptores necesarios para descargar medios.

## Lectura, no leídos y descartes

La marca de lectura vive en `chats.db` (tablas `read_cursors` y `read_cursor_ids`,
creadas de forma aditiva): guarda el segundo leído y, en la frontera de ese
segundo, el conjunto de identificadores del recibo (o el segundo completo cuando
se marcó todo el chat). Solo avanza: un recibo de identificadores antiguos no la
mueve y nunca sube el contador. Un entrante del mismo segundo que no está en el
recibo sigue contando aunque se guarde después, sin importar el orden de las
letras de su id. El contador se recalcula sobre los mensajes guardados que
cuentan (definición única en `store.CountsUnread`/`unreadPredicate`), se limita a
la baja y se conserva al fusionar LID→PN (gana el segundo mayor y se unen los
identificadores de la frontera), al reiniciar y al vaciar. Un mensaje propio en
vivo avanza la marca; «marcar como no leído» deja 1 manual que vuelve a 0 al
abrir el chat (`mark_read`), con `MarkChatAsRead` con `read = true` o con un
recibo `read-self` del último mensaje, aunque la marca ya estuviera en él.
«Eliminar para mí» descuenta del contador un entrante no leído que desaparece.
Las esperas vistas al abrir el chat no se envían como recibo: se anotan en la tabla aditiva `pending_receipts(chat_jid, id)` y el contador baja a 0. Cuando llega el mensaje real con esa id, cuenta 1 aunque la marca de lectura ya haya pasado su hora y sigue apuntado; `unreadBatches` manda primero los ids apuntados que ya no son `waiting` y solo los borra cuando el recibo se envió bien (respeta `read_receipts`). Un `read-self` con ese id o un `MarkChatAsRead` leído que cubra su hora lo quitan sin contar; se limpia al vaciar, eliminar chat o mensaje, quitar la espera y cerrar sesión, y pasa de LID a número al fusionar.

## Avisos de grupo y mensajes en espera

`MessageKind` añade `waiting` y `system`. `waiting` sustituye a un mensaje que
no se pudo descifrar: no guarda texto ni pie, cuenta como entrante no leído, se
publica con `live: false` y no avisa; el mensaje real con la misma id lo
reemplaza y avisa una vez. Si lo que llega no es contenido, la espera se retira
y se descuenta; tampoco reaparece tras «eliminar para mí» ni tras los reintentos
de whatsmeow. `system` guarda los cambios de grupo (`GroupInfo` y `JoinedGroup`)
como filas `sys-…` con texto en español, sin contar, avisar, cambiar la vista
previa ni crear un chat que no existiera (un cambio de nombre solo actualiza un
grupo ya guardado). La entrada «te añadió» usa la hora actual (`Engine.Now`) y
su id estable incluye `ParticipantVersionID`/`CreateKey` sin la hora, de modo que
repetir el evento no duplica y volver a añadirte más tarde crea otra fila. Los
nombres de persona usan el nombre, si no el número formateado de `FallbackName`
(con LID resuelto a número) y solo «Una persona» si no hay nada. Los avisos con
intervención propia se escriben en segunda persona («Cambiaste…», «Añadiste a
Ana», «Ana te añadió», «Saliste del grupo», «Ya no eres administrador»), nunca
con «Tú cambió» ni «a Tú»; «ver una vez» propio desde otro dispositivo pone el
chat a cero como cualquier mensaje propio, y una espera propia no toca el
contador al crearse. Ambos tipos quedan fuera de búsqueda, galería y destacados,
no se pueden reenviar, citar, reaccionar, editar, fijar, destacar ni borrar para
todos (la espera sí se puede borrar para mí).

El vaciado usa como marca `ClearChatAction.MessageRange.LastMessageTimestamp`
cuando viene en segundos (unix, como lo codifica whatsmeow), es mayor que 0 y no
posterior a la hora del evento; si no, la hora del evento. El evento `chat_cleared`
lleva la misma marca guardada. Los pendientes se limitan además a 200 por chat y
autor (los alias LID y número cuentan como uno; se expulsa lo más antiguo de ese
autor) sobre el tope global de 1.000. Las consultas de administrador de grupo se
comparten en una sola petición en vuelo por grupo y quien espera aguarda dentro
del plazo de 5 s; un error, vencimiento o invalidación no concede permiso. Al
cerrar la app se cancelan las verificaciones pendientes antes de esperar a las
operaciones y antes de cerrar la base.
