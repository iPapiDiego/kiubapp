package sync

import (
	"net"
	"net/url"
	"strings"
	"unicode"

	"go.mau.fi/whatsmeow/proto/waE2E"
	"golang.org/x/net/idna"
	"google.golang.org/protobuf/proto"
	"whatsapp-app/sidecar/internal/media"
	"whatsapp-app/sidecar/internal/store"
)

// linkPreview lee la tarjeta que trae un mensaje. El contenido es de un tercero:
// sin título o sin una URL http(s) escrita en el propio texto no hay tarjeta.
func linkPreview(x *waE2E.ExtendedTextMessage) *store.LinkPreview {
	title := store.CleanLinkText(x.GetTitle(), store.MaxLinkTitleRunes)
	matched := x.GetMatchedText()
	if title == "" || !containsLink(x.GetText(), matched) {
		return nil
	}
	target, domain, ok := safeLink(matched)
	if !ok {
		return nil
	}
	width, height := x.GetThumbnailWidth(), x.GetThumbnailHeight()
	thumb := x.GetJPEGThumbnail()
	hasThumb := media.Thumbnail(thumb) != nil
	realWidth, realHeight := media.ImageDimensions(thumb)
	if !hasThumb || width == 0 || height == 0 || uint64(width)*uint64(height) > media.MaxLinkPixels || realWidth < 160 || realHeight == 0 {
		width, height = 0, 0
	} else {
		declared, actual := uint64(width)*uint64(realHeight), uint64(realWidth)*uint64(height)
		var diff uint64
		if declared > actual {
			diff = declared - actual
		} else {
			diff = actual - declared
		}
		if diff*10 >= actual {
			width, height = 0, 0
		}
	}
	return &store.LinkPreview{
		Width: int(width), Height: int(height),
		URL: target, Domain: domain, Title: title,
		Description: store.CleanLinkText(x.GetDescription(), store.MaxLinkDescriptionRunes),
		HasThumb:    hasThumb,
	}
}

// containsLink exige que la URL esté entera en el texto, no como trozo de otra.
func containsLink(text, link string) bool {
	if link == "" || len(link) > store.MaxLinkURLBytes {
		return false
	}
	tokens := strings.FieldsFunc(text, func(r rune) bool {
		return unicode.IsSpace(r) || strings.ContainsRune("<>\"'`", r)
	})
	for _, token := range tokens {
		token = strings.TrimLeft(token, "([*_~")
		if token == link || strings.TrimRight(token, ".,;:!?)]*_~") == link {
			return true
		}
	}
	return false
}

// safeLink devuelve la URL que se abrirá y su dominio: solo http(s), sin usuario
// ni contraseña y con el host en punycode.
func safeLink(raw string) (string, string, bool) {
	if strings.ContainsFunc(raw, func(r rune) bool { return r == '\\' || unicode.IsSpace(r) || unicode.IsControl(r) }) {
		return "", "", false
	}
	if head, _, _ := strings.Cut(raw, "/"); !strings.Contains(head, ":") {
		raw = "https://" + raw
	}
	u, err := url.Parse(raw)
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Opaque != "" {
		return "", "", false
	}
	host, ok := asciiHost(u.Hostname())
	if !ok {
		return "", "", false
	}
	port := u.Port()
	u.User, u.Host = nil, host
	if port != "" {
		u.Host += ":" + port
	}
	out := u.String()
	return out, host, len(out) <= store.MaxLinkURLBytes
}

func asciiHost(host string) (string, bool) {
	if ip := net.ParseIP(host); ip != nil {
		if ip.To4() == nil {
			return "[" + ip.String() + "]", true
		}
		return ip.String(), true
	}
	ascii, err := idna.Lookup.ToASCII(host)
	ascii = strings.ToLower(ascii)
	if err != nil || !strings.Contains(ascii, ".") {
		return "", false
	}
	// Un navegador leería un final numérico como dirección IP, no como dominio.
	labels := strings.Split(strings.TrimSuffix(ascii, "."), ".")
	last := labels[len(labels)-1]
	if last == "" || strings.HasPrefix(last, "0x") || strings.Trim(last, "0123456789") == "" {
		return "", false
	}
	return ascii, true
}

// linkThumbSource guarda solo la miniatura: ni claves ni el texto del mensaje.
func linkThumbSource(core *waE2E.Message) *waE2E.Message {
	return &waE2E.Message{ExtendedTextMessage: &waE2E.ExtendedTextMessage{JPEGThumbnail: core.GetExtendedTextMessage().GetJPEGThumbnail()}}
}

func linkThumbBytes(core *waE2E.Message) []byte {
	b, _ := proto.Marshal(linkThumbSource(core))
	return b
}

// syncLinkThumb guarda la miniatura de la tarjeta, o la borra si ya no la hay.
func (e *Engine) syncLinkThumb(m store.Message, had bool, core *waE2E.Message) bool {
	switch {
	case m.Media != nil:
		return true
	case hasLinkThumb(m):
		return e.Store.SaveMedia(m.ChatJID, m.ID, linkThumbSource(core)) == nil
	case had:
		return e.Store.DeleteMedia(m.ChatJID, m.ID) == nil
	}
	return true
}

func hasLinkThumb(m store.Message) bool { return m.Link != nil && m.Link.HasThumb }
