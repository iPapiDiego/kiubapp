package media

import (
	"bytes"
	"encoding/base64"
	"image"
	"image/color"
	_ "image/gif"
	"image/jpeg"
)

const (
	// MaxLinkPixels limita la memoria de decodificación de las vistas de enlaces.
	MaxLinkPixels = 24_000_000
	// MaxLinkJPEGBytes deja el data URL por debajo de 64 KiB tras base64.
	MaxLinkJPEGBytes = 48_000
)

// LinkJPEG recodifica una imagen como miniatura JPEG, sin ampliar originales pequeños.
func LinkJPEG(data []byte) ([]byte, int, int) {
	if len(data) == 0 || len(data) > 5<<20 {
		return nil, 0, 0
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || int64(cfg.Width)*int64(cfg.Height) > MaxLinkPixels {
		return nil, 0, 0
	}
	src, _, err := image.Decode(bytes.NewReader(data))
	if err != nil {
		return nil, 0, 0
	}
	width, height := cfg.Width, cfg.Height
	if width > 480 || height > 480 {
		if width > height {
			height = height * 480 / width
			width = 480
		} else {
			width = width * 480 / height
			height = 480
		}
	}
	if width < 1 {
		width = 1
	}
	if height < 1 {
		height = 1
	}
	for {
		scaled := areaAverage(src, width, height)
		for _, quality := range []int{85, 75, 65, 55, 45, 35, 25, 15} {
			var out bytes.Buffer
			if jpeg.Encode(&out, scaled, &jpeg.Options{Quality: quality}) == nil && out.Len() <= MaxLinkJPEGBytes {
				return out.Bytes(), cfg.Width, cfg.Height
			}
		}
		if width == 1 && height == 1 {
			return nil, 0, 0
		}
		width = max(1, width*3/4)
		height = max(1, height*3/4)
	}
}

// areaAverage calcula la contribución de cada píxel, incluida la fracción en los bordes.
func areaAverage(src image.Image, width, height int) *image.RGBA {
	bounds := src.Bounds()
	sw, sh := bounds.Dx(), bounds.Dy()
	dst := image.NewRGBA(image.Rect(0, 0, width, height))
	for y := 0; y < height; y++ {
		y0, y1 := y*sh, (y+1)*sh
		for x := 0; x < width; x++ {
			x0, x1 := x*sw, (x+1)*sw
			var r, g, b, a, total uint64
			for sy := y0 / height; sy < (y1+height-1)/height; sy++ {
				wy := min(y1, (sy+1)*height) - max(y0, sy*height)
				for sx := x0 / width; sx < (x1+width-1)/width; sx++ {
					wx := min(x1, (sx+1)*width) - max(x0, sx*width)
					weight := uint64(wx * wy)
					cr, cg, cb, ca := src.At(bounds.Min.X+sx, bounds.Min.Y+sy).RGBA()
					r += uint64(cr) * weight
					g += uint64(cg) * weight
					b += uint64(cb) * weight
					a += uint64(ca) * weight
					total += weight
				}
			}
			dst.SetRGBA(x, y, color.RGBA{R: uint8((r / total) >> 8), G: uint8((g / total) >> 8), B: uint8((b / total) >> 8), A: uint8((a / total) >> 8)})
		}
	}
	return dst
}

// LinkThumbnail valida y recodifica datos recibidos de terceros antes de exponerlos.
func LinkThumbnail(data []byte) *string {
	if len(data) == 0 || len(data) > 4<<20 {
		return nil
	}
	cfg, _, err := image.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width < 1 || cfg.Height < 1 || cfg.Width > 4096 || cfg.Height > 4096 {
		return nil
	}
	jpeg, _, _ := LinkJPEG(data)
	if len(jpeg) == 0 {
		return nil
	}
	result := "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(jpeg)
	return &result
}
