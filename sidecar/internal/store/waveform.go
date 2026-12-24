package store

import (
	"google.golang.org/protobuf/proto"

	"go.mau.fi/whatsmeow/proto/waE2E"
)

const (
	waveformMaxValues = 64
	waveformMaxLevel  = 100
)

// NormalizeWaveform valida la forma de onda que trae WhatsApp: como mucho 64
// valores entre 0 y 100. Una más larga o completamente plana se descarta y la
// interfaz la calcula al reproducir.
func NormalizeWaveform(raw []byte) []int {
	if len(raw) == 0 || len(raw) > waveformMaxValues {
		return nil
	}
	out, loud := make([]int, len(raw)), false
	for i, v := range raw {
		out[i] = min(int(v), waveformMaxLevel)
		loud = loud || v > 0
	}
	if !loud {
		return nil
	}
	return out
}

// fillWaveforms recupera al leer la onda de los audios guardados sin ella, desde
// su descriptor privado. No reescribe la base; un descriptor roto se ignora.
func (s *Store) fillWaveforms(messages []Message) {
	for i := range messages {
		m := &messages[i]
		if m.Media == nil || len(m.Media.Waveform) > 0 || m.Kind != "audio" && m.Kind != "voice" {
			continue
		}
		var b []byte
		if s.readDB.QueryRow(`SELECT descriptor FROM media_sources WHERE chat_jid=? AND id=?`, m.ChatJID, m.ID).Scan(&b) != nil {
			continue
		}
		source := &waE2E.Message{}
		if proto.Unmarshal(b, source) == nil {
			m.Media.Waveform = NormalizeWaveform(source.GetAudioMessage().GetWaveform())
		}
	}
}
