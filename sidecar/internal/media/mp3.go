package media

// Tablas MPEG Audio (kbps) indexadas por bitrate_index - 1.
var mp3Bitrate1L1 = [14]int{32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448}
var mp3Bitrate1L2 = [14]int{32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384}
var mp3Bitrate1L3 = [14]int{32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320}
var mp3Bitrate2L1 = [14]int{32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256}
var mp3Bitrate2L23 = [14]int{8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160}

var mp3SampleRates = map[int][3]int{
	3: {44100, 48000, 32000}, // MPEG1
	2: {22050, 24000, 16000}, // MPEG2
	0: {11025, 12000, 8000},  // MPEG2.5
}

type mp3Frame struct {
	version         int
	layer           int
	sampleRate      int
	samplesPerFrame int
	frameLen        int
}

func parseMP3Header(b []byte) (mp3Frame, bool) {
	var frame mp3Frame
	if len(b) < 4 || b[0] != 0xFF || b[1]&0xE0 != 0xE0 {
		return frame, false
	}
	version := int(b[1]>>3) & 3
	layerBits := int(b[1]>>1) & 3
	bitrateIdx := int(b[2]>>4) & 15
	rateIdx := int(b[2]>>2) & 3
	padding := int(b[2]>>1) & 1
	if version == 1 || layerBits == 0 || bitrateIdx == 0 || bitrateIdx == 15 || rateIdx == 3 {
		return frame, false
	}
	rates, okRates := mp3SampleRates[version]
	if !okRates {
		return frame, false
	}
	layer := 4 - layerBits // 1, 2 o 3
	var bitrate int
	switch {
	case version == 3 && layer == 1:
		bitrate = mp3Bitrate1L1[bitrateIdx-1]
	case version == 3 && layer == 2:
		bitrate = mp3Bitrate1L2[bitrateIdx-1]
	case version == 3:
		bitrate = mp3Bitrate1L3[bitrateIdx-1]
	case layer == 1:
		bitrate = mp3Bitrate2L1[bitrateIdx-1]
	default:
		bitrate = mp3Bitrate2L23[bitrateIdx-1]
	}
	sampleRate := rates[rateIdx]
	var frameLen, samples int
	switch layer {
	case 1:
		frameLen = (12*bitrate*1000/sampleRate + padding) * 4
		samples = 384
	case 2:
		frameLen = 144*bitrate*1000/sampleRate + padding
		samples = 1152
	default:
		if version == 3 {
			frameLen = 144*bitrate*1000/sampleRate + padding
			samples = 1152
		} else {
			frameLen = 72*bitrate*1000/sampleRate + padding
			samples = 576
		}
	}
	if frameLen < 4 || frameLen > 16384 {
		return frame, false
	}
	return mp3Frame{version: version, layer: layer, sampleRate: sampleRate, samplesPerFrame: samples, frameLen: frameLen}, true
}

// mp3Start salta una etiqueta ID3v2 inicial; -1 si es inválida o incompleta.
func mp3Start(b []byte) int {
	if len(b) < 10 || string(b[:3]) != "ID3" {
		return 0
	}
	if b[3] == 0xFF || b[4] == 0xFF || b[3] > 4 {
		return -1
	}
	for _, v := range b[6:10] {
		if v&0x80 != 0 {
			return -1
		}
	}
	size := int(b[6])<<21 | int(b[7])<<14 | int(b[8])<<7 | int(b[9])
	off := 10 + size
	if b[5]&0x10 != 0 {
		off += 10
	}
	if off < 0 || off >= len(b) {
		return -1
	}
	return off
}

// scanMP3 cuenta tramas consecutivas válidas hasta la primera cabecera inválida.
func scanMP3(b []byte) (frames int, samples uint64, sampleRate int, ok bool) {
	off := mp3Start(b)
	if off < 0 || off >= len(b) {
		return 0, 0, 0, false
	}
	var first mp3Frame
	for off+4 <= len(b) {
		if frames > 0 && len(b)-off == 128 && string(b[off:off+3]) == "TAG" {
			break
		}
		frame, valid := parseMP3Header(b[off:])
		if !valid {
			break
		}
		if frames == 0 {
			first = frame
		} else if frame.version != first.version || frame.layer != first.layer || frame.sampleRate != first.sampleRate {
			break
		}
		off += frame.frameLen
		frames++
		samples += uint64(frame.samplesPerFrame)
	}
	return frames, samples, first.sampleRate, frames > 0 && first.sampleRate > 0
}
