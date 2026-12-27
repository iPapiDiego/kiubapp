package media

import (
	"bytes"
	"image"
	"image/draw"
	"image/jpeg"
	"image/png"
)

const (
	statusMaxSide   = 1600
	statusInputSide = 8192
	statusMaxPixels = 40_000_000
	statusMaxInput  = 64 << 20
)

// PrepareStatusPhoto convierte una foto JPEG o PNG en un JPEG limpio para
// estado: comprueba dimensiones antes de decodificar, aplica la orientación,
// la reduce a 1600 px como máximo, pone fondo blanco y recorta a JPEG sin
// metadatos (salvo el perfil de color).
func PrepareStatusPhoto(data []byte) ([]byte, error) {
	if len(data) == 0 || len(data) > statusMaxInput {
		if len(data) > statusMaxInput {
			return nil, ErrTooLarge
		}
		return nil, ErrUnsupportedFormat
	}
	cfg, format, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || (format != "jpeg" && format != "png") {
		return nil, ErrUnsupportedFormat
	}
	if cfg.Width < 1 || cfg.Height < 1 {
		return nil, ErrUnsupportedFormat
	}
	if cfg.Width > statusInputSide || cfg.Height > statusInputSide || int64(cfg.Width)*int64(cfg.Height) > statusMaxPixels {
		return nil, ErrTooLarge
	}
	var src image.Image
	if format == "png" {
		src, err = png.Decode(bytes.NewReader(data))
	} else {
		src, err = jpeg.Decode(bytes.NewReader(data))
	}
	if err != nil || src == nil {
		return nil, ErrUnsupportedFormat
	}
	bounds := src.Bounds()
	sw, sh := bounds.Dx(), bounds.Dy()
	if sw < 1 || sh < 1 {
		return nil, ErrUnsupportedFormat
	}
	flat := image.NewRGBA(image.Rect(0, 0, sw, sh))
	draw.Draw(flat, flat.Bounds(), image.White, image.Point{}, draw.Src)
	draw.Draw(flat, flat.Bounds(), src, bounds.Min, draw.Over)
	target := flat
	if max(sw, sh) > statusMaxSide {
		scale := float64(statusMaxSide) / float64(max(sw, sh))
		nw := max(1, int(float64(sw)*scale+0.5))
		nh := max(1, int(float64(sh)*scale+0.5))
		target = shrink(flat, nw, nh)
	}
	orientation := 1
	if format == "jpeg" {
		orientation = exifOrientation(data)
	}
	oriented := orient(target, orientation)
	var out bytes.Buffer
	if err = jpeg.Encode(&out, oriented, &jpeg.Options{Quality: 85}); err != nil {
		return nil, err
	}
	return withICC(out.Bytes(), data), nil
}
