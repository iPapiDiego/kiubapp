package media

import (
	"bytes"
	"errors"
	"golang.org/x/sys/unix"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

var blocked = map[string]bool{".app": true, ".command": true, ".sh": true, ".exe": true, ".js": true, ".html": true, ".htm": true, ".bat": true, ".cmd": true, ".com": true, ".dmg": true, ".pkg": true, ".desktop": true, ".jar": true, ".ps1": true}
var docs = map[string]bool{".pdf": true, ".txt": true, ".csv": true, ".doc": true, ".docx": true, ".xls": true, ".xlsx": true, ".ppt": true, ".pptx": true, ".rtf": true, ".odt": true, ".ods": true, ".odp": true}

// ReadUpload rechaza enlaces, ejecutables y archivos fuera de los límites por tipo.
func ReadUpload(path, kind string) ([]byte, string, error) {
	if !filepath.IsAbs(path) || filepath.Clean(path) != path {
		return nil, "", errors.New("invalid path")
	}
	ext := strings.ToLower(filepath.Ext(path))
	if blocked[ext] {
		return nil, "", errors.New("blocked type")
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
	limit := MaxItemBytes
	if kind == "image" || kind == "video" {
		limit = 64 << 20
	}
	if info.Size() < 1 || info.Size() > limit {
		return nil, "", errors.New("invalid size")
	}
	b, err := io.ReadAll(io.LimitReader(f, limit+1))
	if err != nil || int64(len(b)) > limit {
		return nil, "", errors.New("invalid size")
	}
	if blockedContent(b) {
		return nil, "", errors.New("blocked type")
	}
	mime := http.DetectContentType(b)
	if kind == "audio" && len(b) >= 4 && string(b[:4]) == "OggS" {
		mime = "audio/ogg"
	}
	if kind == "document" {
		if !docs[ext] || strings.Contains(mime, "html") || strings.Contains(mime, "executable") {
			return nil, "", errors.New("blocked type")
		}
	} else if !strings.HasPrefix(mime, kind+"/") {
		return nil, "", errors.New("invalid type")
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
	head := strings.ToLower(string(b[:min(len(b), 512)]))
	return strings.Contains(head, "<html") || strings.Contains(head, "<!doctype html") || strings.Contains(head, "<script")
}
