package media

import (
	"math"
	"strings"
)

// AudioDuration devuelve la duración en segundos del audio ya validado; ok=false
// si el formato no permite calcularla o el archivo es demasiado corto.
func AudioDuration(data []byte, mime string) (uint32, bool) {
	base := strings.ToLower(strings.TrimSpace(strings.SplitN(mime, ";", 2)[0]))
	switch base {
	case "audio/wav", "audio/x-wav", "audio/wave":
		info, ok := probeWav(data)
		if !ok || info.byteRate == 0 || info.dataBytes == 0 {
			return 0, false
		}
		return seconds((info.dataBytes + info.byteRate/2) / info.byteRate)
	case "audio/ogg", "application/ogg":
		info := probeOgg(data)
		if !info.ok || !info.haveGranule {
			return 0, false
		}
		switch info.codec {
		case "opus":
			if info.lastGranule <= uint64(info.preSkip) {
				return 0, false
			}
			samples := info.lastGranule - uint64(info.preSkip)
			return seconds((samples + 24000) / 48000)
		case "vorbis":
			if info.sampleRate == 0 {
				return 0, false
			}
			rate := uint64(info.sampleRate)
			return seconds((info.lastGranule + rate/2) / rate)
		}
		return 0, false
	case "audio/mp4":
		probe, ok := probeMP4(data)
		if !ok || !probe.hasAudio {
			return 0, false
		}
		return probe.seconds()
	case "audio/mpeg":
		frames, samples, sampleRate, ok := scanMP3(data)
		if !ok || frames == 0 || sampleRate == 0 {
			return 0, false
		}
		return seconds((samples + uint64(sampleRate)/2) / uint64(sampleRate))
	}
	return 0, false
}

func seconds(value uint64) (uint32, bool) {
	if value == 0 || value > math.MaxUint32 {
		return 0, false
	}
	return uint32(value), true
}
