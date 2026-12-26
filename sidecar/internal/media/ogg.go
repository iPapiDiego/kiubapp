package media

import (
	"bytes"
	"encoding/binary"
)

type oggInfo struct {
	codec       string
	preSkip     uint16
	sampleRate  uint32
	lastGranule uint64
	haveGranule bool
	ok          bool
}

// probeOgg valida páginas Ogg y reconoce OpusHead o el identificador Vorbis en
// la primera página; los tamaños se comprueban contra el búfer real y el bucle avanza.
func probeOgg(b []byte) oggInfo {
	var info oggInfo
	if len(b) < 4 || string(b[:4]) != "OggS" {
		return info
	}
	// Algunas pruebas y notas mínimas colocan la cabecera justo tras la cabecera fija.
	directOpus := len(b) >= 36 && string(b[28:36]) == "OpusHead"
	directVorbis := len(b) >= 35 && b[28] == 1 && string(b[29:35]) == "vorbis"
	off, pages := 0, 0
	for off+27 <= len(b) && pages < 200000 {
		if !bytes.Equal(b[off:off+4], []byte("OggS")) || b[off+4] != 0 {
			break
		}
		headerType := b[off+5]
		granule := binary.LittleEndian.Uint64(b[off+6:])
		segments := int(b[off+26])
		tableEnd := off + 27 + segments
		if tableEnd > len(b) {
			break
		}
		bodyLen := 0
		for _, lace := range b[off+27 : tableEnd] {
			bodyLen += int(lace)
		}
		bodyEnd := tableEnd + bodyLen
		if bodyEnd > len(b) {
			break
		}
		payload := b[tableEnd:bodyEnd]
		if pages == 0 {
			switch {
			case len(payload) >= 12 && bytes.HasPrefix(payload, []byte("OpusHead")):
				info.codec = "opus"
				info.preSkip = binary.LittleEndian.Uint16(payload[10:12])
			case len(payload) >= 7 && payload[0] == 1 && string(payload[1:7]) == "vorbis":
				info.codec = "vorbis"
				if len(payload) >= 16 {
					version := binary.LittleEndian.Uint32(payload[7:11])
					rate := binary.LittleEndian.Uint32(payload[12:16])
					if version == 0 && rate > 0 {
						info.sampleRate = rate
					}
				}
			}
		}
		if granule != ^uint64(0) && granule > 0 {
			info.lastGranule = granule
			info.haveGranule = true
		}
		off = bodyEnd
		pages++
		if headerType&4 != 0 {
			break
		}
	}
	if info.codec == "" {
		switch {
		case directOpus:
			info.codec = "opus"
			if len(b) >= 40 {
				info.preSkip = binary.LittleEndian.Uint16(b[38:40])
			}
		case directVorbis:
			info.codec = "vorbis"
			header := b[28:]
			if len(header) >= 16 {
				version := binary.LittleEndian.Uint32(header[7:11])
				rate := binary.LittleEndian.Uint32(header[12:16])
				if version == 0 && rate > 0 {
					info.sampleRate = rate
				}
			}
		}
	}
	info.ok = info.codec != ""
	return info
}
