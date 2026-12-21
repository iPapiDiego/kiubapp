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
	"os"
	"path/filepath"
	"time"

	"go.mau.fi/whatsmeow"
	"go.mau.fi/whatsmeow/types"
)

// Avatar devuelve una miniatura privada y reutiliza la caché durante 24 horas.
func (c *Client) Avatar(raw string) (*string, error) {
	parent, finish, ok := c.startOperation()
	if !ok {
		return nil, errors.New("operation unavailable")
	}
	defer finish()
	sum := sha256.Sum256([]byte(raw))
	dir := filepath.Join(c.dataDir, "avatars")
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	if err := os.Chmod(dir, 0700); err != nil {
		return nil, err
	}
	path := filepath.Join(dir, hex.EncodeToString(sum[:])+".png")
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
	ctx, cancel := context.WithTimeout(parent, 10*time.Second)
	defer cancel()
	info, err := conn.client.GetProfilePictureInfo(ctx, jid, &whatsmeow.GetProfilePictureParams{Preview: true})
	if err != nil {
		return nil, err
	}
	if info == nil || info.URL == "" {
		return nil, nil
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, info.URL, nil)
	if err != nil {
		return nil, err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, errors.New("avatar unavailable")
	}
	b, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		return nil, err
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(b))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 {
		return nil, errors.New("invalid avatar")
	}
	src, _, err := image.Decode(bytes.NewReader(b))
	if err != nil {
		return nil, err
	}
	w, h := cfg.Width, cfg.Height
	if w > 128 || h > 128 {
		if w > h {
			h = h * 128 / w
			w = 128
		} else {
			w = w * 128 / h
			h = 128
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
	if err = os.WriteFile(path, out.Bytes(), 0600); err != nil {
		return nil, err
	}
	if err = os.Chmod(path, 0600); err != nil {
		return nil, err
	}
	s := "data:image/png;base64," + base64.StdEncoding.EncodeToString(out.Bytes())
	return &s, nil
}
