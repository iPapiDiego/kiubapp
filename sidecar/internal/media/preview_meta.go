package media

import (
	"bytes"
	"encoding/binary"
	"image"
)

// jpegSegments recorre los segmentos de cabecera de un JPEG, con límites estrictos.
func jpegSegments(data []byte, visit func(marker byte, segment []byte)) {
	if len(data) < 4 || data[0] != 0xff || data[1] != 0xd8 {
		return
	}
	for i := 2; i+4 <= len(data) && data[i] == 0xff && data[i+1] != 0xda; {
		n := int(binary.BigEndian.Uint16(data[i+2:]))
		if n < 2 || i+2+n > len(data) {
			return
		}
		visit(data[i+1], data[i:i+2+n])
		i += 2 + n
	}
}

// withICC copia el perfil de color del original para no alterar los colores.
// La copia siempre es RGB: un perfil CMYK o de grises los estropearía.
func withICC(out, original []byte) []byte {
	var profile []byte
	jpegSegments(original, func(marker byte, s []byte) {
		if marker == 0xe2 && bytes.HasPrefix(s[4:], []byte("ICC_PROFILE\x00")) && len(profile)+len(s) <= 1<<20 {
			profile = append(profile, s...)
		}
	})
	// El espacio de color está en el byte 16 del perfil, tras la cabecera APP2.
	if len(profile) < 38 || string(profile[34:38]) != "RGB " || len(out) < 2 {
		return out
	}
	return append(append(append([]byte{}, out[:2]...), profile...), out[2:]...)
}

// exifOrientation devuelve la etiqueta 0x0112 (1 a 8); 1 si falta o está dañada.
func exifOrientation(data []byte) int {
	result := 1
	jpegSegments(data, func(marker byte, s []byte) {
		if marker != 0xe1 || len(s) < 18 || !bytes.HasPrefix(s[4:], []byte("Exif\x00\x00")) {
			return
		}
		tiff := s[10:]
		var order binary.ByteOrder = binary.BigEndian
		if tiff[0] == 'I' {
			order = binary.LittleEndian
		}
		off := int64(order.Uint32(tiff[4:]))
		if off < 8 || off+2 > int64(len(tiff)) {
			return
		}
		count := int64(order.Uint16(tiff[off:]))
		for k := int64(0); k < count && off+14+k*12 <= int64(len(tiff)); k++ {
			entry := tiff[off+2+k*12:]
			if order.Uint16(entry) == 0x0112 {
				if v := int(order.Uint16(entry[8:])); v >= 1 && v <= 8 {
					result = v
				}
				return
			}
		}
	})
	return result
}

// orient gira o refleja la imagen según la orientación EXIF.
func orient(src *image.RGBA, orientation int) *image.RGBA {
	if orientation <= 1 {
		return src
	}
	w, h := src.Rect.Dx(), src.Rect.Dy()
	dw, dh := w, h
	if orientation >= 5 {
		dw, dh = h, w
	}
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	for y := 0; y < dh; y++ {
		for x := 0; x < dw; x++ {
			var sx, sy int
			switch orientation {
			case 2:
				sx, sy = w-1-x, y
			case 3:
				sx, sy = w-1-x, h-1-y
			case 4:
				sx, sy = x, h-1-y
			case 5:
				sx, sy = y, x
			case 6:
				sx, sy = y, h-1-x
			case 7:
				sx, sy = w-1-y, h-1-x
			default:
				sx, sy = w-1-y, x
			}
			dst.SetRGBA(x, y, src.RGBAAt(sx, sy))
		}
	}
	return dst
}
