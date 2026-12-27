package media

import "encoding/binary"

const (
	// MaxStickerSide es el lado máximo de un sticker propio o recibido.
	MaxStickerSide = 512
	// MaxStickerBytes es el tamaño máximo de un sticker fijo (500 KiB).
	MaxStickerBytes = 500 << 10
	// MaxAnimatedStickerBytes es el tamaño máximo de un sticker animado (1 MiB).
	MaxAnimatedStickerBytes = 1 << 20
)

// StickerInfo describe el formato de un sticker WebP ya validado.
type StickerInfo struct {
	Width    uint32
	Height   uint32
	Animated bool
}

func vp8Dimensions(chunk []byte) (uint32, uint32, bool) {
	if len(chunk) < 10 || chunk[0]&1 != 0 || chunk[3] != 0x9d || chunk[4] != 0x01 || chunk[5] != 0x2a {
		return 0, 0, false
	}
	w := uint32(binary.LittleEndian.Uint16(chunk[6:8])) & 0x3fff
	h := uint32(binary.LittleEndian.Uint16(chunk[8:10])) & 0x3fff
	return w, h, w > 0 && h > 0
}

func vp8lDimensions(chunk []byte) (uint32, uint32, bool) {
	if len(chunk) < 5 || chunk[0] != 0x2f {
		return 0, 0, false
	}
	bits := binary.LittleEndian.Uint32(chunk[1:5])
	w := (bits & 0x3fff) + 1
	h := ((bits >> 14) & 0x3fff) + 1
	return w, h, w > 0 && h > 0
}

// CleanSticker quita los bloques EXIF y XMP de un WebP, recalcula el tamaño
// RIFF y limpia sus marcas en VP8X, sin tocar la imagen ni el resto de bloques.
func CleanSticker(data []byte) ([]byte, error) {
	if len(data) < 20 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
		return nil, ErrUnsupportedFormat
	}
	riffSize := int64(binary.LittleEndian.Uint32(data[4:8]))
	if riffSize < 4 || riffSize+8 != int64(len(data)) {
		return nil, ErrUnsupportedFormat
	}
	end := int(riffSize + 8)
	out := make([]byte, 12, len(data))
	copy(out[:12], data[:12])
	pos := 12
	for pos < end {
		if end-pos < 8 {
			return nil, ErrUnsupportedFormat
		}
		id := string(data[pos : pos+4])
		size := int64(binary.LittleEndian.Uint32(data[pos+4 : pos+8]))
		payloadStart := pos + 8
		if size < 0 || size > int64(end-payloadStart) {
			return nil, ErrUnsupportedFormat
		}
		payloadEnd := payloadStart + int(size)
		pos = payloadEnd
		if size%2 == 1 {
			if pos >= end {
				return nil, ErrUnsupportedFormat
			}
			pos++
		}
		if id == "EXIF" || id == "XMP " {
			continue
		}
		chunk := append([]byte(nil), data[payloadStart-8:pos]...)
		if id == "VP8X" {
			if int(size) < 10 {
				return nil, ErrUnsupportedFormat
			}
			chunk[8] &^= 0x04 | 0x08
		}
		out = append(out, chunk...)
	}
	if pos != end {
		return nil, ErrUnsupportedFormat
	}
	binary.LittleEndian.PutUint32(out[4:8], uint32(len(out)-8))
	return out, nil
}

// InspectSticker valida el contenedor RIFF/WebP sin decodificar la imagen:
// mira tamaños coherentes, medidas 1..512 y el límite según sea fijo o animado.
func InspectSticker(data []byte) (StickerInfo, error) {
	var info StickerInfo
	if len(data) < 20 || string(data[:4]) != "RIFF" || string(data[8:12]) != "WEBP" {
		return info, ErrUnsupportedFormat
	}
	riffSize := int64(binary.LittleEndian.Uint32(data[4:8]))
	if riffSize < 4 || riffSize+8 != int64(len(data)) {
		return info, ErrUnsupportedFormat
	}
	end := int(riffSize + 8)
	pos := 12
	var width, height uint32
	hasCanvas, hasImage, animated := false, false, false
	for pos < end {
		if end-pos < 8 {
			return StickerInfo{}, ErrUnsupportedFormat
		}
		id := string(data[pos : pos+4])
		size := int64(binary.LittleEndian.Uint32(data[pos+4 : pos+8]))
		pos += 8
		if size < 0 || size > int64(end-pos) {
			return StickerInfo{}, ErrUnsupportedFormat
		}
		chunk := data[pos : pos+int(size)]
		pos += int(size)
		if size%2 == 1 {
			if pos >= end {
				return StickerInfo{}, ErrUnsupportedFormat
			}
			pos++
		}
		switch id {
		case "VP8X":
			if len(chunk) < 10 || hasCanvas {
				return StickerInfo{}, ErrUnsupportedFormat
			}
			width = 1 + (uint32(chunk[4]) | uint32(chunk[5])<<8 | uint32(chunk[6])<<16)
			height = 1 + (uint32(chunk[7]) | uint32(chunk[8])<<8 | uint32(chunk[9])<<16)
			hasCanvas = true
			if chunk[0]&0x02 != 0 {
				animated = true
			}
		case "VP8 ":
			hasImage = true
			if !hasCanvas {
				w, h, ok := vp8Dimensions(chunk)
				if !ok {
					return StickerInfo{}, ErrUnsupportedFormat
				}
				width, height, hasCanvas = w, h, true
			}
		case "VP8L":
			hasImage = true
			if !hasCanvas {
				w, h, ok := vp8lDimensions(chunk)
				if !ok {
					return StickerInfo{}, ErrUnsupportedFormat
				}
				width, height, hasCanvas = w, h, true
			}
		case "ANIM":
			animated = true
		case "ANMF":
			hasImage = true
		}
	}
	if pos != end || !hasCanvas || !hasImage {
		return StickerInfo{}, ErrUnsupportedFormat
	}
	if width < 1 || height < 1 || width > MaxStickerSide || height > MaxStickerSide {
		return StickerInfo{}, ErrUnsupportedFormat
	}
	limit := int64(MaxStickerBytes)
	if animated {
		limit = MaxAnimatedStickerBytes
	}
	if int64(len(data)) > limit {
		return StickerInfo{}, ErrTooLarge
	}
	info.Width, info.Height, info.Animated = width, height, animated
	return info, nil
}
