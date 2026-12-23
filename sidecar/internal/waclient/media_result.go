package waclient

import "strings"

// mediaResult añade a las fotos la ruta de su vista previa reducida, si la hay.
func (c *Client) mediaResult(chat, id, mime, path string, size any) map[string]any {
	out := map[string]any{"path": path, "mime": mime, "size": size}
	if strings.HasPrefix(mime, "image/jpeg") || strings.HasPrefix(mime, "image/png") {
		if preview, ok := c.media.Preview(chat, id, path); ok {
			out["preview"] = preview
		}
	}
	return out
}
