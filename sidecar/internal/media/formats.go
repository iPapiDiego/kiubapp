package media

import (
	"bytes"
	"encoding/json"
)

// detectContent clasifica el archivo por su contenido real, nunca solo por la extensión.
func detectContent(kind, ext string, b []byte) (string, error) {
	switch kind {
	case "image":
		return detectImage(b)
	case "video":
		return detectVideo(b)
	case "audio":
		return detectAudio(b)
	case "document":
		return detectDocument(ext, b)
	}
	return "", ErrUnsupportedFormat
}

func detectImage(b []byte) (string, error) {
	switch {
	case bytes.HasPrefix(b, []byte{0xFF, 0xD8, 0xFF}):
		return "image/jpeg", nil
	case bytes.HasPrefix(b, []byte{0x89, 'P', 'N', 'G', 0x0D, 0x0A, 0x1A, 0x0A}):
		return "image/png", nil
	case len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WEBP":
		return "image/webp", nil
	}
	return "", ErrUnsupportedFormat
}

func detectVideo(b []byte) (string, error) {
	probe, ok := probeMP4(b)
	if !ok || !probe.hasVideo {
		return "", ErrUnsupportedFormat
	}
	if probe.quickTime {
		return "video/quicktime", nil
	}
	return "video/mp4", nil
}

func detectAudio(b []byte) (string, error) {
	if len(b) >= 4 && string(b[:4]) == "OggS" {
		switch probeOgg(b).codec {
		case "opus":
			return "audio/ogg; codecs=opus", nil
		case "vorbis":
			return "audio/ogg", nil
		}
		return "", ErrUnsupportedFormat
	}
	if len(b) >= 12 && string(b[:4]) == "RIFF" && string(b[8:12]) == "WAVE" {
		if _, ok := probeWav(b); ok {
			return "audio/wav", nil
		}
		return "", ErrUnsupportedFormat
	}
	if probe, ok := probeMP4(b); ok {
		if probe.hasAudio && !probe.hasVideo {
			return "audio/mp4", nil
		}
		return "", ErrUnsupportedFormat
	}
	if frames, _, _, ok := scanMP3(b); ok && frames >= 3 {
		return "audio/mpeg", nil
	}
	return "", ErrUnsupportedFormat
}

func detectDocument(ext string, b []byte) (string, error) {
	switch ext {
	case "pdf":
		if bytes.HasPrefix(b, []byte("%PDF-")) {
			return "application/pdf", nil
		}
		return "", ErrUnsupportedFormat
	case "zip":
		if isZip(b) {
			return "application/zip", nil
		}
		return "", ErrUnsupportedFormat
	case "md":
		if isText(b) {
			return "text/markdown", nil
		}
		return "", ErrUnsupportedFormat
	case "txt":
		if isText(b) {
			return "text/plain", nil
		}
		return "", ErrUnsupportedFormat
	case "csv":
		if isText(b) {
			return "text/csv", nil
		}
		return "", ErrUnsupportedFormat
	case "json":
		if decoded, ok := decodeText(b); ok && json.Valid(decoded) {
			return "application/json", nil
		}
		return "", ErrUnsupportedFormat
	case "rtf":
		if bytes.HasPrefix(bytes.TrimSpace(b), []byte("{\\rtf")) {
			return "text/rtf", nil
		}
		return "", ErrUnsupportedFormat
	case "docx", "xlsx", "pptx", "odt", "ods", "odp":
		if isZip(b) {
			return officeMIMEs[ext], nil
		}
		return "", ErrUnsupportedFormat
	case "doc", "xls", "ppt":
		if bytes.HasPrefix(b, []byte{0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1}) || bytes.HasPrefix(bytes.TrimSpace(b), []byte("{\\rtf")) {
			return officeMIMEs[ext], nil
		}
		return "", ErrUnsupportedFormat
	}
	return "", ErrUnsupportedFormat
}

// officeMIMEs son los tipos reales que se envían para documentos ofimáticos.
var officeMIMEs = map[string]string{
	"docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
	"xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
	"pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
	"odt":  "application/vnd.oasis.opendocument.text",
	"ods":  "application/vnd.oasis.opendocument.spreadsheet",
	"odp":  "application/vnd.oasis.opendocument.presentation",
	"doc":  "application/msword",
	"xls":  "application/vnd.ms-excel",
	"ppt":  "application/vnd.ms-powerpoint",
}

func isZip(b []byte) bool {
	if len(b) < 4 || b[0] != 'P' || b[1] != 'K' {
		return false
	}
	switch string(b[2:4]) {
	case "\x03\x04", "\x05\x06", "\x07\x08":
		return true
	}
	return false
}
