package media

import (
	"bytes"
	"errors"
	"image"
	"image/color"
	"image/jpeg"
	"image/png"
	"io"
	"os"
	"runtime/debug"
	"sync"
)

const (
	// PreviewSide es el lado mayor habitual de la vista previa de burbujas y galería.
	PreviewSide = 800
	// previewMinShort evita que una panorámica se vea borrosa al recortarse.
	previewMinShort = 400
	previewMaxLong  = 2400
	previewMaxPix   = 40_000_000
	// previewSpace separa las claves de vista previa de las de los originales:
	// va delante del chat, que no puede contenerlo, así ningún identificador de
	// mensaje enviado por un tercero puede ocupar la copia de otro.
	previewSpace = "preview\x00"
)

// previewGate deja una sola decodificación a la vez para acotar la memoria.
var previewGate sync.Mutex

// Preview devuelve una copia reducida de la foto, generada una sola vez dentro
// de la caché (0600 y bajo su límite). false indica que debe usarse el original:
// ya es pequeña, no es JPEG/PNG opaco, está dañada o mide demasiado.
func (c *Cache) Preview(chat, id, source string) (string, bool) {
	// Lo ya generado y lo que no necesita copia no esperan a otra decodificación.
	if path, ok := c.Get(previewSpace+chat, id, "image/jpeg"); ok {
		return path, true
	}
	if !previewCandidate(source) {
		return "", false
	}
	previewGate.Lock()
	defer previewGate.Unlock()
	if path, ok := c.Get(previewSpace+chat, id, "image/jpeg"); ok {
		return path, true
	}
	generation := c.currentGeneration()
	data, err := readBounded(source)
	if err != nil {
		return "", false
	}
	defer debug.FreeOSMemory()
	out, err := scalePreview(data)
	if err != nil {
		return "", false
	}
	path, _, err := c.Put(previewSpace+chat, id, "image/jpeg", bytes.NewReader(out))
	if err != nil {
		return "", false
	}
	// Si se vació la caché entretanto, la copia no debe sobrevivir.
	return path, c.keepIfGeneration(generation, path)
}

func (c *Cache) currentGeneration() uint64 {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.generation
}

func (c *Cache) keepIfGeneration(generation uint64, path string) bool {
	c.mu.Lock()
	defer c.mu.Unlock()
	if generation == c.generation {
		return true
	}
	if e := c.entries[path]; e != nil {
		_ = c.dropEntryLocked(e, true)
	}
	return false
}

func readBounded(path string) ([]byte, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, MaxItemBytes+1))
	if err == nil && int64(len(data)) > MaxItemBytes {
		err = errors.New("media too large")
	}
	return data, err
}

// previewSize calcula el tamaño reducido; false si no merece la pena reducir.
func previewSize(w, h int) (int, int, bool) {
	long, short := max(w, h), min(w, h)
	scale := float64(PreviewSide) / float64(long)
	if float64(short)*scale < previewMinShort {
		scale = min(float64(previewMinShort)/float64(short), float64(previewMaxLong)/float64(long))
	}
	if scale >= 1 {
		return w, h, false
	}
	return max(1, int(float64(w)*scale+0.5)), max(1, int(float64(h)*scale+0.5)), true
}

// pixelBudget reduce a la mitad el tope de los PNG de 16 bits, que ocupan el doble al decodificar.
func pixelBudget(model color.Model) int {
	if model == color.RGBA64Model || model == color.NRGBA64Model || model == color.Gray16Model {
		return previewMaxPix / 2
	}
	return previewMaxPix
}

// previewConfig lee solo la cabecera; false si no se debe o no hace falta reducir.
func previewConfig(r io.Reader) (format string, w, h int, ok bool) {
	cfg, format, err := image.DecodeConfig(r)
	if err != nil || (format != "jpeg" && format != "png") || cfg.Width < 1 || cfg.Height < 1 ||
		cfg.Width > 20000 || cfg.Height > 20000 || cfg.Width*cfg.Height > pixelBudget(cfg.ColorModel) {
		return "", 0, 0, false
	}
	w, h, ok = previewSize(cfg.Width, cfg.Height)
	return format, w, h, ok
}

func previewCandidate(source string) bool {
	f, err := os.Open(source)
	if err != nil {
		return false
	}
	defer f.Close()
	_, _, _, ok := previewConfig(f)
	return ok
}

// scalePreview comprueba las dimensiones antes de decodificar.
func scalePreview(data []byte) ([]byte, error) {
	errSkip := errors.New("preview not needed")
	format, w, h, ok := previewConfig(bytes.NewReader(data))
	if !ok {
		return nil, errSkip
	}
	var err error
	var src image.Image
	if format == "png" {
		src, err = png.Decode(bytes.NewReader(data))
		if opaque, ok := src.(interface{ Opaque() bool }); err == nil && (!ok || !opaque.Opaque()) {
			return nil, errSkip
		}
	} else {
		src, err = jpeg.Decode(bytes.NewReader(data))
	}
	if err != nil {
		return nil, err
	}
	// JPEG no conserva EXIF al recodificar: se aplica la orientación a los píxeles.
	dst := orient(shrink(src, w, h), exifOrientation(data))
	var b bytes.Buffer
	if err := jpeg.Encode(&b, dst, &jpeg.Options{Quality: 82}); err != nil {
		return nil, err
	}
	return withICC(b.Bytes(), data), nil
}

// shrink promedia los píxeles de origen que caen en cada píxel de destino.
func shrink(src image.Image, w, h int) *image.RGBA {
	bounds := src.Bounds()
	sw, sh := bounds.Dx(), bounds.Dy()
	sum := make([]uint32, w*h*4)
	columns := make([]int, sw)
	for x := range columns {
		columns[x] = x * w / sw
	}
	ycc, fast := src.(*image.YCbCr)
	for y := 0; y < sh; y++ {
		row := y * h / sh * w * 4
		for x := 0; x < sw; x++ {
			var r, g, b uint8
			if fast {
				yi := ycc.YOffset(bounds.Min.X+x, bounds.Min.Y+y)
				ci := ycc.COffset(bounds.Min.X+x, bounds.Min.Y+y)
				r, g, b = color.YCbCrToRGB(ycc.Y[yi], ycc.Cb[ci], ycc.Cr[ci])
			} else {
				r32, g32, b32, _ := src.At(bounds.Min.X+x, bounds.Min.Y+y).RGBA()
				r, g, b = uint8(r32>>8), uint8(g32>>8), uint8(b32>>8)
			}
			i := row + columns[x]*4
			sum[i] += uint32(r)
			sum[i+1] += uint32(g)
			sum[i+2] += uint32(b)
			sum[i+3]++
		}
	}
	dst := image.NewRGBA(image.Rect(0, 0, w, h))
	for i := 0; i < len(sum); i += 4 {
		n := max(sum[i+3], 1)
		dst.Pix[i], dst.Pix[i+1], dst.Pix[i+2], dst.Pix[i+3] = uint8(sum[i]/n), uint8(sum[i+1]/n), uint8(sum[i+2]/n), 255
	}
	return dst
}
