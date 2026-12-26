package media

import "testing"

func TestAudioDurationByFormat(t *testing.T) {
	cases := []struct {
		name string
		mime string
		data []byte
		want uint32
	}{
		{"wav 2s", "audio/wav", syntheticWav(2), 2},
		{"ogg opus 3s", "audio/ogg; codecs=opus", syntheticOggOpus(3), 3},
		{"m4a 4s", "audio/mp4", syntheticMp4("M4A ", 44100, 44100*4, "soun"), 4},
		{"mp3 3s", "audio/mpeg", syntheticMp3(115), 3},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			seconds, ok := AudioDuration(tc.data, tc.mime)
			if !ok || seconds != tc.want {
				t.Fatalf("AudioDuration = %d, %v; want %d", seconds, ok, tc.want)
			}
		})
	}
}

func TestAudioDurationUnknownWhenNotMeasurable(t *testing.T) {
	cases := []struct {
		name string
		mime string
		data []byte
	}{
		{"texto", "audio/mpeg", []byte("esto no es audio")},
		{"ogg sin paginas", "audio/ogg; codecs=opus", syntheticOggSyncOnly()},
		{"wav sin datos", "audio/wav", syntheticWav(0)},
		{"mp3 muy corto", "audio/mpeg", syntheticMp3(2)},
		{"mime ajeno", "application/pdf", syntheticWav(2)},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if seconds, ok := AudioDuration(tc.data, tc.mime); ok || seconds != 0 {
				t.Fatalf("AudioDuration = %d, %v; want unknown", seconds, ok)
			}
		})
	}
}
