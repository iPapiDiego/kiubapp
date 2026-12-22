package waclient

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"errors"
	"image"
	_ "image/jpeg"
	"image/png"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
)

const maxAvatarBytes = 4 << 20

// whatsappAvatarHost solo permite descargar fotos desde servidores de WhatsApp.
func whatsappAvatarHost(host string) bool {
	host = strings.ToLower(strings.TrimSuffix(host, "."))
	return host == "whatsapp.net" || strings.HasSuffix(host, ".whatsapp.net") ||
		host == "whatsapp.com" || strings.HasSuffix(host, ".whatsapp.com")
}

func validAvatarURL(raw string) (*url.URL, bool) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Scheme != "https" || parsed.User != nil {
		return nil, false
	}
	if !whatsappAvatarHost(parsed.Hostname()) {
		return nil, false
	}
	return parsed, true
}

func readAvatarBody(body io.Reader) ([]byte, error) {
	data, err := io.ReadAll(io.LimitReader(body, maxAvatarBytes+1))
	if err != nil {
		return nil, err
	}
	if len(data) > maxAvatarBytes {
		return nil, errors.New("avatar too large")
	}
	return data, nil
}

var avatarHTTPClient = &http.Client{
	Transport: http.DefaultTransport,
	CheckRedirect: func(req *http.Request, via []*http.Request) error {
		if len(via) >= 4 {
			return errors.New("too many redirects")
		}
		if _, ok := validAvatarURL(req.URL.String()); !ok {
			return errors.New("redirect outside whatsapp")
		}
		return nil
	},
}

func downloadAvatarImage(ctx context.Context, rawURL string) ([]byte, error) {
	if _, ok := validAvatarURL(rawURL); !ok {
		return nil, errors.New("invalid avatar url")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, rawURL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := avatarHTTPClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("avatar unavailable")
	}
	if resp.ContentLength > maxAvatarBytes {
		return nil, errors.New("avatar too large")
	}
	return readAvatarBody(resp.Body)
}

const (
	thumbAvatarSide = 128
	// fullAvatarSide mantiene la foto grande, ya en base64, bajo el límite de línea de 1 MiB.
	fullAvatarSide = 480
)

func encodeAvatarPNG(data []byte) ([]byte, error) {
	return encodeAvatarPNGSide(data, thumbAvatarSide)
}

func encodeAvatarPNGSide(data []byte, side int) ([]byte, error) {
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 {
		return nil, errors.New("invalid avatar")
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, err
	}
	w, h := cfg.Width, cfg.Height
	if w > side || h > side {
		if w > h {
			h = h * side / w
			w = side
		} else {
			w = w * side / h
			h = side
		}
		if w < 1 {
			w = 1
		}
		if h < 1 {
			h = 1
		}
	}
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	for y := 0; y < h; y++ {
		for x := 0; x < w; x++ {
			dst.Set(x, y, src.At(src.Bounds().Min.X+x*cfg.Width/w, src.Bounds().Min.Y+y*cfg.Height/h))
		}
	}
	var out bytes.Buffer
	if err = png.Encode(&out, dst); err != nil {
		return nil, err
	}
	return out.Bytes(), nil
}

func newsletterPictureURL(meta *types.NewsletterMetadata) string {
	if meta == nil {
		return ""
	}
	if meta.ThreadMeta.Picture != nil && meta.ThreadMeta.Picture.URL != "" {
		return meta.ThreadMeta.Picture.URL
	}
	return meta.ThreadMeta.Preview.URL
}

// Avatar devuelve una miniatura privada y reutiliza la caché durante 24 horas.
func (c *Client) Avatar(raw string) (*string, error) {
	parent, finish, ok := c.startOperation()
	if !ok {
		return nil, errors.New("operation unavailable")
	}
	defer finish()
	ctx, cancel := context.WithTimeout(parent, 10*time.Second)
	defer cancel()
	return c.picture(ctx, raw, true)
}

// avatarFull devuelve la foto grande, o nil si no existe o no llega a tiempo.
func (c *Client) avatarFull(parent context.Context, raw string) *string {
	ctx, cancel := context.WithTimeout(parent, infoTimeout)
	defer cancel()
	png, err := c.picture(ctx, raw, false)
	if err != nil {
		return nil
	}
	return png
}

// picture descarga y guarda en la caché privada la miniatura o la foto grande.
func (c *Client) picture(ctx context.Context, raw string, preview bool) (*string, error) {
	sum := sha256.Sum256([]byte(raw))
	dir := filepath.Join(c.dataDir, "avatars")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	if err := os.Chmod(dir, 0700); err != nil {
		return nil, err
	}
	name, side := hex.EncodeToString(sum[:])+".png", thumbAvatarSide
	if !preview {
		name, side = hex.EncodeToString(sum[:])+"-full.png", fullAvatarSide
	}
	path := filepath.Join(dir, name)
	if info, err := os.Stat(path); err == nil && time.Since(info.ModTime()) < 24*time.Hour && info.Size() < 2<<20 {
		if b, err := os.ReadFile(path); err == nil {
			s := "data:image/png;base64," + base64.StdEncoding.EncodeToString(b)
			return &s, nil
		}
	}
	conn, ok := c.client.(*whatsmeowConnection)
	if !ok {
		return nil, nil
	}
	jid, err := types.ParseJID(raw)
	if err != nil {
		return nil, err
	}
	var pictureURL string
	if jid.Server == types.NewsletterServer {
		meta, metaErr := conn.client.GetNewsletterInfo(ctx, jid)
		if metaErr != nil {
			return nil, metaErr
		}
		if meta == nil {
			return nil, nil
		}
		pictureURL = newsletterPictureURL(meta)
	} else {
		info, infoErr := conn.client.GetProfilePictureInfo(ctx, jid, &whatsmeow.GetProfilePictureParams{Preview: preview})
		if infoErr != nil {
			return nil, infoErr
		}
		if info != nil {
			pictureURL = info.URL
		}
	}
	if pictureURL == "" {
		return nil, nil
	}
	body, err := downloadAvatarImage(ctx, pictureURL)
	if err != nil {
		return nil, err
	}
	out, err := encodeAvatarPNGSide(body, side)
	if err != nil {
		return nil, err
	}
	if err = os.WriteFile(path, out, 0600); err != nil {
		return nil, err
	}
	if err = os.Chmod(path, 0600); err != nil {
		return nil, err
	}
	s := "data:image/png;base64," + base64.StdEncoding.EncodeToString(out)
	return &s, nil
}
