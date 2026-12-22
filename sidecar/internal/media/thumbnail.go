package media

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/jpeg"
	_ "image/png"
	"io"
)

// ImageDimensions devuelve ancho y alto válidos del encabezado de una imagen local.
func ImageDimensions(data []byte) (uint32, uint32) {
	if len(data) == 0 {
		return 0, 0
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 20000 || cfg.Height > 20000 {
		return 0, 0
	}
	return uint32(cfg.Width), uint32(cfg.Height)
}

// Thumbnail reduce una imagen local a JPEG sin exponer datos adicionales.
func Thumbnail(data []byte) *string {
	if len(data) == 0 || len(data) > 4<<20 {
		return nil
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 {
		return nil
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil
	}
	w, h := cfg.Width, cfg.Height
	if w > 256 || h > 256 {
		if w > h {
			h = h * 256 / w
			w = 256
		} else {
			w = w * 256 / h
			h = 256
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
	for _, q := range []int{75, 55, 35, 20} {
		var b bytes.Buffer
		if jpeg.Encode(&b, dst, &jpeg.Options{Quality: q}) == nil && base64.StdEncoding.EncodedLen(b.Len())+23 <= 65536 {
			s := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(b.Bytes())
			return &s
		}
	}
	return nil
}
func ReadThumb(r io.Reader) *string {
	b, err := io.ReadAll(io.LimitReader(r, 4<<20))
	if err != nil {
		return nil
	}
	return Thumbnail(b)
}
