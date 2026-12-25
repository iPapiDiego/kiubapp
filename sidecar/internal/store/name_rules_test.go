package store

import "testing"

func TestPublicNameNeedsLetterDigitOrEmoji(t *testing.T) {
	for _, bad := range []string{"", ".", "~", "-", "...", " ¿? ", "°", "©"} {
		if got := PublicName(bad); got != "" {
			t.Errorf("PublicName(%q) = %q", bad, got)
		}
	}
	for _, good := range []string{"Ana", "7", "李", "محمد", "Ω", "🌸", "❤️", "✨", "🇵🇪", "‼️", "1️⃣", "~ Ana"} {
		if got := PublicName(good); got != good {
			t.Errorf("PublicName(%q) = %q", good, got)
		}
	}
}
