package media

import (
	"encoding/binary"
	"strings"
)

const (
	mp4MaxBoxes  = 4096
	mp4MaxTracks = 64
)

type mp4Probe struct {
	hasAudio       bool
	hasVideo       bool
	quickTime      bool
	timescale      uint64
	duration       uint64
	audioTimescale uint64
	audioDuration  uint64
}

// readBox lee una caja ISO BMFF dentro de [off, limit) sin confiar en tamaños externos.
func readBox(data []byte, off, limit int) (typ string, payload, end int, ok bool) {
	if off < 0 || limit > len(data) || off+8 > limit {
		return "", 0, 0, false
	}
	size32 := binary.BigEndian.Uint32(data[off:])
	size := uint64(size32)
	header := 8
	switch size32 {
	case 0:
		size = uint64(limit - off)
	case 1:
		if off+16 > limit {
			return "", 0, 0, false
		}
		size = binary.BigEndian.Uint64(data[off+8:])
		header = 16
		if size < 16 {
			return "", 0, 0, false
		}
	default:
		if size32 < 8 {
			return "", 0, 0, false
		}
	}
	if size < uint64(header) || size > uint64(limit-off) {
		return "", 0, 0, false
	}
	end = off + int(size)
	if end <= off {
		return "", 0, 0, false
	}
	return string(data[off+4 : off+8]), off + header, end, true
}

func mp4BrandKnown(brand string) bool {
	switch brand {
	case "M4A ", "M4B ", "isom", "iso2", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "dash", "MSNV":
		return true
	}
	return len(brand) == 4 && strings.HasPrefix(brand, "3gp")
}

// probeMP4 valida ftyp y moov recorriendo solo las cajas necesarias, con topes y límites.
func probeMP4(data []byte) (mp4Probe, bool) {
	var probe mp4Probe
	if len(data) < 16 {
		return probe, false
	}
	typ, payload, end, ok := readBox(data, 0, len(data))
	if !ok || typ != "ftyp" || end-payload < 8 {
		return probe, false
	}
	major := string(data[payload : payload+4])
	if major == "qt  " {
		probe.quickTime = true
	} else if !mp4BrandKnown(major) {
		known := false
		for i := payload + 8; i+4 <= end; i += 4 {
			if mp4BrandKnown(string(data[i : i+4])) {
				known = true
				break
			}
		}
		if !known {
			return mp4Probe{}, false
		}
	}
	off, boxes := 0, 0
	for off < len(data) && boxes < mp4MaxBoxes {
		typ, payload, end, ok := readBox(data, off, len(data))
		if !ok {
			return mp4Probe{}, false
		}
		boxes++
		if typ == "moov" {
			if !parseMoov(data, payload, end, &probe) || (!probe.hasAudio && !probe.hasVideo) {
				return mp4Probe{}, false
			}
			// ftyp y moov ya son válidos: cualquier sobrante posterior se ignora.
			return probe, true
		}
		off = end
	}
	return mp4Probe{}, false
}

func parseMoov(data []byte, start, end int, probe *mp4Probe) bool {
	off, boxes, tracks := start, 0, 0
	for off < end && boxes < mp4MaxBoxes {
		typ, payload, next, ok := readBox(data, off, end)
		if !ok {
			return false
		}
		boxes++
		switch typ {
		case "mvhd":
			ts, dur, valid := fullBoxTiming(data[payload:next])
			if !valid {
				return false
			}
			if probe.timescale == 0 {
				probe.timescale, probe.duration = ts, dur
			}
		case "trak":
			tracks++
			if tracks > mp4MaxTracks || !parseTrak(data, payload, next, probe) {
				return false
			}
		}
		off = next
	}
	return off == end
}

func parseTrak(data []byte, start, end int, probe *mp4Probe) bool {
	off, boxes := start, 0
	for off < end && boxes < mp4MaxBoxes {
		typ, payload, next, ok := readBox(data, off, end)
		if !ok {
			return false
		}
		boxes++
		if typ == "mdia" {
			handler, ts, dur, ok := parseMdia(data, payload, next)
			if !ok {
				return false
			}
			switch handler {
			case "soun":
				probe.hasAudio = true
				if probe.audioTimescale == 0 {
					probe.audioTimescale, probe.audioDuration = ts, dur
				}
			case "vide":
				probe.hasVideo = true
			}
		}
		off = next
	}
	return off == end
}

func parseMdia(data []byte, start, end int) (handler string, timescale, duration uint64, ok bool) {
	off, boxes := start, 0
	for off < end && boxes < mp4MaxBoxes {
		typ, payload, next, valid := readBox(data, off, end)
		if !valid {
			return "", 0, 0, false
		}
		boxes++
		switch typ {
		case "hdlr":
			if next-payload < 12 {
				return "", 0, 0, false
			}
			handler = string(data[payload+8 : payload+12])
		case "mdhd":
			ts, dur, valid := fullBoxTiming(data[payload:next])
			if !valid {
				return "", 0, 0, false
			}
			timescale, duration = ts, dur
		}
		off = next
	}
	return handler, timescale, duration, off == end
}

// fullBoxTiming extrae timescale y duration de mvhd o mdhd (versiones 0 y 1).
func fullBoxTiming(payload []byte) (timescale, duration uint64, ok bool) {
	if len(payload) < 4 {
		return 0, 0, false
	}
	switch payload[0] {
	case 0:
		if len(payload) < 20 {
			return 0, 0, false
		}
		dur := uint64(binary.BigEndian.Uint32(payload[16:]))
		if dur == 0xFFFFFFFF {
			dur = 0
		}
		return uint64(binary.BigEndian.Uint32(payload[12:])), dur, true
	case 1:
		if len(payload) < 32 {
			return 0, 0, false
		}
		dur := binary.BigEndian.Uint64(payload[24:])
		if dur == ^uint64(0) {
			dur = 0
		}
		return uint64(binary.BigEndian.Uint32(payload[20:])), dur, true
	}
	return 0, 0, false
}

func (p mp4Probe) seconds() (uint32, bool) {
	ts, dur := p.timescale, p.duration
	if ts == 0 || dur == 0 {
		ts, dur = p.audioTimescale, p.audioDuration
	}
	if ts == 0 || dur == 0 || dur > 1<<62 {
		return 0, false
	}
	secs := (dur + ts/2) / ts
	if secs == 0 || secs > 0xFFFFFFFF {
		return 0, false
	}
	return uint32(secs), true
}
