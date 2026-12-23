# Política de seguridad

## Cómo avisar de un fallo

El repositorio es **privado**. Si tienes acceso, abre un *issue* en
[el repositorio de GitHub](https://github.com/iPapiDiego/whatsapp-app/issues/new)
con el título `[seguridad] …`. Solo lo ven las personas con acceso al repositorio.

- Cuenta qué versión y sistema usas, los pasos para repetirlo y qué podría pasar.
- **No** pegues mensajes, números de teléfono, códigos QR, tokens, claves ni tus
  archivos `session.db` o `chats.db`. Usa datos inventados.
- Si el repositorio pasa a ser público, no abras un *issue*: antes habrá que
  activar el aviso privado de GitHub (*Security → Report a vulnerability*).

Es un proyecto personal: no hay plazo de respuesta garantizado ni recompensas.

## Versiones con soporte

| Versión | ¿Recibe arreglos? |
| :--- | :--- |
| 1.0.x (la última publicada) | Sí |
| Anteriores (0.x) | No |

## Qué entra en el alcance

- La app de escritorio (`src/`, `src-tauri/`) y el sidecar (`sidecar/`).
- El actualizador, los scripts de instalación y los flujos de publicación.
- Bloqueo por PIN, llavero, permisos de archivos, CSP y borrado de datos.

## Qué queda fuera

- Fallos de WhatsApp, de sus servidores o de su protocolo.
- Fallos de dependencias sin efecto en esta app (avisa al proyecto de origen).
- Ataques que ya requieren controlar tu cuenta del sistema o tu equipo.

## Límites ya conocidos

- `session.db` y `chats.db` **no están cifradas**. El PIN bloquea la interfaz, no cifra el disco.
- Los instaladores de macOS no están notarizados; sin certificado propio se firman *ad hoc*.
- Es un cliente **no oficial**: usarlo puede tener riesgo para la cuenta.

Detalle técnico: [`docs/SECURITY_AND_CACHE.md`](./docs/SECURITY_AND_CACHE.md).
