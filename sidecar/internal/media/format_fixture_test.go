package media

import "encoding/binary"

// syntheticBox arma una caja ISO BMFF con longitud de 32 bits.
func syntheticBox(typ string, payload []byte) []byte {
	out := make([]byte, 8, 8+len(payload))
	binary.BigEndian.PutUint32(out, uint32(8+len(payload)))
	copy(out[4:], typ)
	return append(out, payload...)
}

// syntheticFtyp arma una caja ftyp con marca principal y una compatible opcional.
func syntheticFtyp(major string, compatible ...string) []byte {
	payload := make([]byte, 0, 8+4*len(compatible))
	payload = append(payload, major...)
	payload = append(payload, 0, 0, 0, 0)
	for _, brand := range compatible {
		payload = append(payload, brand...)
	}
	return syntheticBox("ftyp", payload)
}

func syntheticMvhd(timescale, duration uint32) []byte {
	payload := make([]byte, 20)
	binary.BigEndian.PutUint32(payload[12:], timescale)
	binary.BigEndian.PutUint32(payload[16:], duration)
	return syntheticBox("mvhd", payload)
}

func syntheticHdlr(handler string) []byte {
	payload := make([]byte, 24)
	copy(payload[8:], handler)
	return syntheticBox("hdlr", payload)
}

func syntheticMdhd(timescale, duration uint32) []byte {
	payload := make([]byte, 20)
	binary.BigEndian.PutUint32(payload[12:], timescale)
	binary.BigEndian.PutUint32(payload[16:], duration)
	return syntheticBox("mdhd", payload)
}

func syntheticTrak(handler string, timescale, duration uint32) []byte {
	mdia := append(syntheticHdlr(handler), syntheticMdhd(timescale, duration)...)
	return syntheticBox("trak", syntheticBox("mdia", mdia))
}

// syntheticMp4 arma un contenedor con ftyp, moov (mvhd + pistas) y un mdat mínimo.
func syntheticMp4(major string, timescale, duration uint32, handlers ...string) []byte {
	moovPayload := syntheticMvhd(timescale, duration)
	for _, handler := range handlers {
		moovPayload = append(moovPayload, syntheticTrak(handler, timescale, duration)...)
	}
	out := syntheticFtyp(major)
	out = append(out, syntheticBox("moov", moovPayload)...)
	out = append(out, syntheticBox("mdat", []byte("datos sinteticos"))...)
	return out
}

// syntheticMp3Frame arma una trama MPEG1 Layer III de 128 kbps a 44,1 kHz.
func syntheticMp3Frame() []byte {
	const frameLen = 417
	frame := make([]byte, frameLen)
	frame[0], frame[1], frame[2], frame[3] = 0xFF, 0xFB, 0x90, 0x00
	return frame
}

func syntheticMp3(frames int) []byte {
	out := make([]byte, 0, frames*417)
	for range frames {
		out = append(out, syntheticMp3Frame()...)
	}
	return out
}

// syntheticWav arma un WAV PCM mono de 8 kHz y 8 bits con la duración pedida.
func syntheticWav(seconds int) []byte {
	dataLen := 8000 * seconds
	data := make([]byte, dataLen)
	fmtPayload := make([]byte, 16)
	binary.LittleEndian.PutUint16(fmtPayload[0:], 1)
	binary.LittleEndian.PutUint16(fmtPayload[2:], 1)
	binary.LittleEndian.PutUint32(fmtPayload[4:], 8000)
	binary.LittleEndian.PutUint32(fmtPayload[8:], 8000)
	binary.LittleEndian.PutUint16(fmtPayload[12:], 1)
	binary.LittleEndian.PutUint16(fmtPayload[14:], 8)
	body := []byte("WAVE")
	body = append(body, syntheticChunk("fmt ", fmtPayload)...)
	body = append(body, syntheticChunk("data", data)...)
	out := make([]byte, 8, 8+len(body))
	copy(out, "RIFF")
	binary.LittleEndian.PutUint32(out[4:], uint32(len(body)))
	return append(out, body...)
}

func syntheticChunk(id string, payload []byte) []byte {
	out := make([]byte, 8, 8+len(payload))
	copy(out, id)
	binary.LittleEndian.PutUint32(out[4:], uint32(len(payload)))
	return append(out, payload...)
}

func syntheticOpusHead() []byte {
	head := make([]byte, 19)
	copy(head, "OpusHead")
	head[8] = 1
	head[9] = 1
	binary.LittleEndian.PutUint16(head[10:], 312)
	binary.LittleEndian.PutUint32(head[12:], 48000)
	return head
}

// syntheticOggPage arma una página Ogg con un solo segmento.
func syntheticOggPage(granule uint64, seq uint32, flags byte, payload []byte) []byte {
	out := make([]byte, 27, 28+len(payload))
	copy(out, "OggS")
	out[5] = flags
	binary.LittleEndian.PutUint64(out[6:], granule)
	binary.LittleEndian.PutUint32(out[18:], seq)
	out[26] = 1
	out = append(out, byte(len(payload)))
	return append(out, payload...)
}

// syntheticOggOpus arma un Ogg/Opus de la duración pedida con pre-skip de 312 muestras.
func syntheticOggOpus(seconds int) []byte {
	first := syntheticOggPage(0, 0, 2, syntheticOpusHead())
	granule := uint64(312 + 48000*seconds)
	last := syntheticOggPage(granule, 1, 4, []byte("opus"))
	return append(first, last...)
}

// syntheticOggSyncOnly arma el Ogg mínimo que ya usaban las pruebas de voz.
func syntheticOggSyncOnly() []byte {
	buf := make([]byte, 64)
	copy(buf, "OggS")
	copy(buf[28:], "OpusHead")
	return buf
}
