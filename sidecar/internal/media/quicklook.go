package media

// QuickLookSpace separa la clave de la miniatura de QuickLook (macOS) de la del
// archivo original del mensaje. Comparte wa-media: cuenta en el límite y se
// borra al vaciar la caché, cerrar sesión, eliminar el mensaje o vaciar el chat.
const QuickLookSpace = "quicklook\x00"
