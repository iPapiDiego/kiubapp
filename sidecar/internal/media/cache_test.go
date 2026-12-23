package media

import (
	"bytes"
	"io"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestLRUAndPrivacy(t *testing.T) {
	c, err := Open(t.TempDir())
	if err != nil {
		t.Fatal(err)
	}
	c.limit = 10
	one, _, err := c.Put("c", "1", "image/png", bytes.NewReader([]byte("12345")))
	if err != nil {
		t.Fatal(err)
	}
	time.Sleep(time.Millisecond * 2)
	two, _, err := c.Put("c", "2", "image/png", bytes.NewReader([]byte("12345")))
	if err != nil {
		t.Fatal(err)
	}
	if _, ok := c.Get("c", "1", "image/png"); !ok {
		t.Fatal("cache miss")
	}
	time.Sleep(time.Millisecond * 2)
	_, _, err = c.Put("c", "3", "image/png", bytes.NewReader([]byte("12345")))
	if err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(one); err != nil {
		t.Fatal("recent removed")
	}
	if _, err = os.Stat(two); !os.IsNotExist(err) {
		t.Fatal("least recent retained")
	}
	info, err := os.Stat(one)
	if err != nil || info.Mode().Perm() != 0600 {
		t.Fatal("file permissions")
	}
	if err = c.Clear(); err != nil {
		t.Fatal(err)
	}
	if _, err = os.Stat(one); !os.IsNotExist(err) {
		t.Fatal("clear failed")
	}
}
func TestUploadValidation(t *testing.T) {
	d := t.TempDir()
	file := filepath.Join(d, "image.png")
	if err := os.WriteFile(file, []byte("<html>bad"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, _, err := ReadUpload(file, "image"); err == nil {
		t.Fatal("accepted mismatched type")
	}
	link := filepath.Join(d, "linked.pdf")
	if err := os.Symlink(file, link); err != nil {
		t.Fatal(err)
	}
	if _, _, err := ReadUpload(link, "document"); err == nil {
		t.Fatal("accepted symlink")
	}
	bad := filepath.Join(d, "file.sh")
	if err := os.WriteFile(bad, []byte("#!/bin/sh"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, _, err := ReadUpload(bad, "document"); err == nil {
		t.Fatal("accepted executable")
	}
	if _, _, err := ReadUpload(filepath.Join(d, "..", "bad"), "document"); err == nil {
		t.Fatal("accepted traversal")
	}
}
func TestSizeLimit(t *testing.T) {
	d := t.TempDir()
	p := filepath.Join(d, "big.jpg")
	f, err := os.Create(p)
	if err != nil {
		t.Fatal(err)
	}
	if err = f.Truncate(64*1024*1024 + 1); err != nil {
		t.Fatal(err)
	}
	f.Close()
	if _, _, err = ReadUpload(p, "image"); err == nil {
		t.Fatal("accepted oversize")
	}
}

func TestLimitedDownloadAndSymlinkRoot(t *testing.T) {
	root := t.TempDir()
	c, err := Open(root)
	if err != nil {
		t.Fatal(err)
	}
	c.limit = 16
	_, _, err = c.Download("c", "id", "image/png", 0, func(f *LimitedFile) error {
		_, err := io.Copy(f, struct{ io.Reader }{bytes.NewReader(make([]byte, 17))})
		return err
	}, nil)
	if err == nil {
		t.Fatal("download exceeded bound")
	}
	outside := t.TempDir()
	link := filepath.Join(root, "link")
	if err = os.Symlink(outside, link); err != nil {
		t.Fatal(err)
	}
	if _, err = Open(link); err == nil {
		t.Fatal("symlink root accepted")
	}
}

func TestRejectDisguisedExecutable(t *testing.T) {
	p := filepath.Join(t.TempDir(), "report.pdf")
	if err := os.WriteFile(p, append([]byte("MZ"), make([]byte, 128)...), 0600); err != nil {
		t.Fatal(err)
	}
	if _, _, err := ReadUpload(p, "document"); err == nil {
		t.Fatal("accepted disguised executable")
	}
}

func TestRemovesInterruptedFilesOnOpen(t *testing.T) {
	d := t.TempDir()
	p := filepath.Join(d, ".incoming-abandoned")
	if err := os.WriteFile(p, []byte("x"), 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := Open(d); err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(p); !os.IsNotExist(err) {
		t.Fatal("unfinished file remains")
	}
}
