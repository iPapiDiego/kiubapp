package media

import "encoding/binary"

type wavInfo struct {
	byteRate  uint64
	dataBytes uint64
}

// probeWav recorre los chunks RIFF/WAVE con límites sobre el búfer real.
func probeWav(b []byte) (wavInfo, bool) {
	var info wavInfo
	if len(b) < 12 || string(b[:4]) != "RIFF" || string(b[8:12]) != "WAVE" {
		return info, false
	}
	haveFmt, haveData := false, false
	off, chunks := 12, 0
	for off+8 <= len(b) && chunks < 4096 {
		chunks++
		id := string(b[off : off+4])
		size := uint64(binary.LittleEndian.Uint32(b[off+4:]))
		payload := off + 8
		remaining := uint64(len(b) - payload)
		if id == "data" {
			actual := size
			if actual > remaining {
				actual = remaining
			}
			info.dataBytes = actual
			haveData = true
			if size > remaining {
				break
			}
		} else if size > remaining {
			return wavInfo{}, false
		}
		if id == "fmt " {
			if size < 16 {
				return wavInfo{}, false
			}
			chunk := b[payload : payload+int(size)]
			channels := binary.LittleEndian.Uint16(chunk[2:4])
			sampleRate := binary.LittleEndian.Uint32(chunk[4:8])
			byteRate := binary.LittleEndian.Uint32(chunk[8:12])
			blockAlign := binary.LittleEndian.Uint16(chunk[12:14])
			bits := binary.LittleEndian.Uint16(chunk[14:16])
			if channels == 0 || sampleRate == 0 || byteRate == 0 || blockAlign == 0 || bits == 0 {
				return wavInfo{}, false
			}
			info.byteRate = uint64(byteRate)
			haveFmt = true
		}
		next := payload + int(size)
		if size&1 == 1 && next < len(b) {
			next++
		}
		if next <= off {
			return wavInfo{}, false
		}
		off = next
	}
	if !haveFmt || !haveData {
		return wavInfo{}, false
	}
	return info, true
}
