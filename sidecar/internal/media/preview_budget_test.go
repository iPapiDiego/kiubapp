package media

import (
	"image/color"
	"testing"
)

func TestSixteenBitImagesGetHalfThePixelBudget(t *testing.T) {
	for _, model := range []color.Model{color.RGBA64Model, color.NRGBA64Model, color.Gray16Model} {
		if pixelBudget(model) != previewMaxPix/2 {
			t.Fatal("16-bit images need a smaller budget")
		}
	}
	if pixelBudget(color.YCbCrModel) != previewMaxPix {
		t.Fatal("photos keep the full budget")
	}
}
