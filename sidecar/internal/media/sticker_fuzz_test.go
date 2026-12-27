package media

import (
	"errors"
	"testing"
)

func FuzzInspectSticker(f *testing.F) {
	f.Add([]byte{})
	f.Add([]byte("RIFF\x04\x00\x00\x00WEBP"))
	f.Add(syntheticWebP(512, 512, 2000, false))
	f.Add(syntheticWebP(256, 512, 900<<10, true))
	f.Fuzz(func(t *testing.T, data []byte) {
		info, err := InspectSticker(data)
		if err != nil {
			if !errors.Is(err, ErrUnsupportedFormat) && !errors.Is(err, ErrTooLarge) {
				t.Fatalf("error inesperado: %v", err)
			}
			return
		}
		if info.Width < 1 || info.Width > MaxStickerSide || info.Height < 1 || info.Height > MaxStickerSide {
			t.Fatalf("medidas fuera de rango: %+v", info)
		}
		limit := MaxStickerBytes
		if info.Animated {
			limit = MaxAnimatedStickerBytes
		}
		if len(data) > limit {
			t.Fatalf("aceptó %d bytes con límite %d", len(data), limit)
		}
	})
}
