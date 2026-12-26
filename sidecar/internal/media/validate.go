package media

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"strings"

	"golang.org/x/sys/unix"
)

// Errores estables de validación de adjuntos; main.go los traduce a códigos del protocolo.
var (
	ErrUnsupportedFormat = errors.New("unsupported format")
	ErrTooLarge          = errors.New("file too large")
)

var blocked = map[string]bool{".app": true, ".command": true, ".sh": true, ".exe": true, ".js": true, ".html": true, ".htm": true, ".bat": true, ".cmd": true, ".com": true, ".dmg": true, ".pkg": true, ".desktop": true, ".jar": true, ".ps1": true}

// Listas de extensiones admitidas por tipo; deben coincidir con wa_attachment.rs.
var imageExts = map[string]bool{"jpg": true, "jpeg": true, "png": true, "webp": true}
var videoExts = map[string]bool{"mp4": true, "mov": true}
var audioExts = map[string]bool{"ogg": true, "opus": true, "mp3": true, "wav": true, "m4a": true}
var docs = map[string]bool{
	"pdf": true, "txt": true, "csv": true, "doc": true, "docx": true, "xls": true,
	"xlsx": true, "ppt": true, "pptx": true, "rtf": true, "odt": true, "ods": true,
	"odp": true, "zip": true, "md": true, "json": true,
}

func allowedExtension(kind, ext string) bool {
	switch kind {
	case "image":
		return imageExts[ext]
	case "video":
		return videoExts[ext]
	case "audio":
		return audioExts[ext]
	case "document":
		return docs[ext]
	}
	return false
}

func uploadLimit(kind string) int64 {
	if kind == "image" || kind == "video" {
		return 64 << 20
	}
	return MaxItemBytes
}

// ReadUpload rechaza enlaces, ejecutables y archivos fuera de los límites por tipo.
func ReadUpload(path, kind string) ([]byte, string, error) {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return nil, "", errors.New("invalid path")
	}
	ext := strings.TrimPrefix(strings.ToLower(filepath.Ext(path)), ".")
	if blocked["."+ext] || !allowedExtension(kind, ext) {
		return nil, "", ErrUnsupportedFormat
	}
	fd, err := unix.Open(path, unix.O_RDONLY|unix.O_NOFOLLOW|unix.O_CLOEXEC, 0)
	if err != nil {
		return nil, "", errors.New("file unavailable")
	}
	f := os.NewFile(uintptr(fd), "upload")
	defer f.Close()
	info, err := f.Stat()
	if err != nil || !info.Mode().IsRegular() {
		return nil, "", errors.New("invalid file")
	}
	limit := uploadLimit(kind)
	if info.Size() < 1 {
		return nil, "", ErrUnsupportedFormat
	}
	if info.Size() > limit {
		return nil, "", ErrTooLarge
	}
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil {
		return nil, "", errors.New("file unavailable")
	}
	if int64(len(b)) > limit {
		return nil, "", ErrTooLarge
	}
	if blockedContent(b) {
		return nil, "", ErrUnsupportedFormat
	}
	mime, err := detectContent(kind, ext, b)
	if err != nil {
		return nil, "", err
	}
	return b, mime, nil
}

func blockedContent(b []byte) bool {
	if bytes.HasPrefix(b, []byte("MZ")) || bytes.HasPrefix(b, []byte("\x7fELF")) || bytes.HasPrefix(b, []byte("#!")) {
		return true
	}
	if len(b) >= 4 {
		switch string(b[:4]) {
		case "\xfe\xed\xfa\xce", "\xfe\xed\xfa\xcf", "\xcf\xfa\xed\xfe", "\xca\xfe\xba\xbe":
			return true
		}
	}
	head := strings.ToLower(string(b[:min(len(b), 4096)]))
	return hasShebang(head) || isHtmlDocument(head)
}
