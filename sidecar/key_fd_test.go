package main

// Pruebas del binario real: la clave llega por --key-fd. Todo ocurre en carpetas
// temporales, con claves y datos sintéticos.

import (
	"bufio"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"whatsapp-app/sidecar/internal/securedb"
)

const procMarker = "MARCA-SINTETICA-proceso-77ab"

var (
	buildOnce sync.Once
	buildDir  string
	buildPath string
	buildErr  error
)

func TestMain(m *testing.M) {
	code := m.Run()
	if buildDir != "" {
		_ = os.RemoveAll(buildDir)
	}
	os.Exit(code)
}

func sidecarBinary(t *testing.T) string {
	t.Helper()
	buildOnce.Do(func() {
		if buildDir, buildErr = os.MkdirTemp("", "sidecar-bin-"); buildErr != nil {
			return
		}
		buildPath = filepath.Join(buildDir, "wa-sidecar")
		ctx, cancel := context.WithTimeout(context.Background(), 55*time.Second)
		defer cancel()
		if out, err := exec.CommandContext(ctx, "go", "build", "-o", buildPath, ".").CombinedOutput(); err != nil {
			buildErr = fmt.Errorf("go build: %v\n%s", err, out)
		}
	})
	if buildErr != nil {
		t.Fatal(buildErr)
	}
	return buildPath
}

func procKey() securedb.Key {
	return securedb.Key(sha256.Sum256([]byte("clave sintética de proceso")))
}

// secretForms son las escrituras en que podría filtrarse la clave o sus derivadas.
func secretForms() [][]byte {
	master := procKey()
	var out [][]byte
	for _, k := range []securedb.Key{master, master.Derive("session.db"), master.Derive("chats.db"), master.Derive("attachments")} {
		raw := k[:]
		out = append(out, bytes.Clone(raw),
			[]byte(hex.EncodeToString(raw)), []byte(strings.ToUpper(hex.EncodeToString(raw))),
			[]byte(base64.RawStdEncoding.EncodeToString(raw)), []byte(base64.RawURLEncoding.EncodeToString(raw)),
			[]byte(strings.Trim(fmt.Sprint([]byte(raw)), "[]")),
			[]byte(fmt.Sprintf("%d,%d,%d,%d,%d,%d", raw[0], raw[1], raw[2], raw[3], raw[4], raw[5])))
	}
	return out
}

func assertNoSecret(t *testing.T, where string, data []byte) {
	t.Helper()
	for i, secret := range secretForms() {
		if bytes.Contains(data, secret) {
			t.Errorf("%s contiene la clave (forma %d)", where, i)
		}
	}
}

type procResult struct {
	code           int
	stdout, stderr []byte
	elapsed        time.Duration
}

type proc struct {
	cmd    *exec.Cmd
	stdin  io.WriteCloser
	lines  chan []byte
	stdout bytes.Buffer
	stderr bytes.Buffer
	start  time.Time
	cancel context.CancelFunc
}

type dirs struct{ root, data, cache string }

func newDirs(t *testing.T) dirs {
	root := t.TempDir()
	return dirs{root, filepath.Join(root, "data"), filepath.Join(root, "cache")}
}

// startSidecar lanza el binario; keyPipe, si no es nil, queda como descriptor 3.
func startSidecar(t *testing.T, d dirs, keyPipe *os.File, extra ...string) *proc {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 25*time.Second)
	args := append([]string{"--data-dir", d.data, "--cache-dir", d.cache}, extra...)
	p := &proc{cmd: exec.CommandContext(ctx, sidecarBinary(t), args...), lines: make(chan []byte, 256), cancel: cancel}
	home := t.TempDir()
	p.cmd.Env = []string{"HOME=" + home, "TMPDIR=" + home, "WA_SIDECAR_LOG=debug"}
	p.cmd.Dir = home
	if keyPipe != nil {
		p.cmd.ExtraFiles = []*os.File{keyPipe}
	}
	p.cmd.Stderr = &p.stderr
	var err error
	if p.stdin, err = p.cmd.StdinPipe(); err != nil {
		t.Fatal(err)
	}
	out, err := p.cmd.StdoutPipe()
	if err != nil {
		t.Fatal(err)
	}
	p.start = time.Now()
	if err = p.cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(cancel)
	go func() {
		defer close(p.lines)
		scanner := bufio.NewScanner(out)
		scanner.Buffer(make([]byte, 64*1024), 4<<20)
		for scanner.Scan() {
			p.lines <- bytes.Clone(scanner.Bytes())
		}
	}()
	return p
}

// finish cierra stdin, recoge la salida y espera el final del proceso.
func (p *proc) finish(t *testing.T, closeStdin bool) procResult {
	t.Helper()
	if closeStdin {
		_ = p.stdin.Close()
	}
	for line := range p.lines {
		p.stdout.Write(line)
		p.stdout.WriteByte('\n')
	}
	err := p.cmd.Wait()
	result := procResult{stdout: p.stdout.Bytes(), stderr: p.stderr.Bytes(), elapsed: time.Since(p.start)}
	var exit *exec.ExitError
	if errors.As(err, &exit) {
		result.code = exit.ExitCode()
	} else if err != nil {
		t.Fatal(err)
	}
	assertNoSecret(t, "stdout", result.stdout)
	assertNoSecret(t, "stderr", result.stderr)
	return result
}

// keyPipe escribe data y, si closeWrite, cierra para dar fin de datos.
func keyPipe(t *testing.T, data []byte, closeWrite bool) *os.File {
	t.Helper()
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = r.Close(); _ = w.Close() })
	if _, err = w.Write(data); err != nil {
		t.Fatal(err)
	}
	if closeWrite {
		if err = w.Close(); err != nil {
			t.Fatal(err)
		}
	}
	return r
}

func filesUnder(t *testing.T, root string) map[string][]byte {
	t.Helper()
	out := map[string][]byte{}
	err := filepath.WalkDir(root, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := os.ReadFile(p)
		out[strings.TrimPrefix(p, root)] = b
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func assertNoFiles(t *testing.T, d dirs) {
	t.Helper()
	for name := range filesUnder(t, d.root) {
		t.Errorf("sin clave válida se creó %s", name)
	}
}

type storageEvent struct{ Phase, Code string }

// storageEvents valida que el evento solo lleve phase y code.
func storageEvents(t *testing.T, stdout []byte) []storageEvent {
	t.Helper()
	var out []storageEvent
	for line := range bytes.Lines(stdout) {
		var message struct {
			Event string         `json:"event"`
			Data  map[string]any `json:"data"`
		}
		if json.Unmarshal(line, &message) != nil || message.Event != "storage_state" {
			continue
		}
		for field := range message.Data {
			if field != "phase" && field != "code" {
				t.Errorf("storage_state lleva el campo %q", field)
			}
		}
		phase, _ := message.Data["phase"].(string)
		code, _ := message.Data["code"].(string)
		out = append(out, storageEvent{phase, code})
	}
	return out
}

func TestSidecarWithoutKeyFdCreatesNothing(t *testing.T) {
	d := newDirs(t)
	p := startSidecar(t, d, nil)
	result := p.finish(t, true)
	if result.code != 1 {
		t.Errorf("código de salida = %d, se esperaba 1", result.code)
	}
	assertNoFiles(t, d)
}

func TestSidecarRejectsInvalidKeysWithoutCreatingFiles(t *testing.T) {
	key := procKey()
	for name, data := range map[string][]byte{
		"vacia": {},
		"corta": key[:31],
		"larga": append(bytes.Clone(key[:]), 1),
		"ceros": make([]byte, 32),
	} {
		t.Run(name, func(t *testing.T) {
			d := newDirs(t)
			result := startSidecar(t, d, keyPipe(t, data, true), "--key-fd", "3").finish(t, true)
			if result.code != 1 {
				t.Errorf("código de salida = %d, se esperaba 1", result.code)
			}
			if events := storageEvents(t, result.stdout); !slices.Equal(events, []storageEvent{{"error", "key"}}) {
				t.Errorf("eventos = %+v, se esperaba error/key", events)
			}
			assertNoFiles(t, d)
		})
	}
}

func TestSidecarGivesUpWhenTheKeyDoesNotArriveInTime(t *testing.T) {
	key := procKey()
	for name, data := range map[string][]byte{"nada": {}, "a medias": key[:16], "sin fin de datos": key[:]} {
		t.Run(name, func(t *testing.T) {
			t.Parallel()
			d := newDirs(t)
			p := startSidecar(t, d, keyPipe(t, data, false), "--key-fd", "3")
			// stdin sigue abierto: el final lo debe marcar el plazo de la clave.
			result := p.finish(t, false)
			if result.code != 1 {
				t.Errorf("código de salida = %d, se esperaba 1", result.code)
			}
			if result.elapsed < 8*time.Second || result.elapsed > 18*time.Second {
				t.Errorf("tardó %s; el plazo es de 10 s", result.elapsed)
			}
			assertNoFiles(t, d)
		})
	}
}

// runWithKey arranca con la clave dada, pide status y cierra.
func runWithKey(t *testing.T, d dirs, key securedb.Key) procResult {
	t.Helper()
	p := startSidecar(t, d, keyPipe(t, key[:], true), "--key-fd", "3")
	_, _ = io.WriteString(p.stdin, `{"v":1,"id":"estado","cmd":"status","args":{}}`+"\n")
	timeout := time.After(20 * time.Second)
	for answered := false; !answered; {
		select {
		case line, open := <-p.lines:
			if !open {
				return p.finish(t, true)
			}
			p.stdout.Write(line)
			p.stdout.WriteByte('\n')
			var reply struct {
				ID string `json:"id"`
				OK bool   `json:"ok"`
			}
			answered = json.Unmarshal(line, &reply) == nil && reply.ID == "estado" && reply.OK
		case <-timeout:
			t.Fatal("status no respondió")
		}
	}
	// Con las bases abiertas tampoco puede haber texto en claro ni la clave.
	assertDiskClean(t, d)
	_, _ = io.WriteString(p.stdin, `{"v":1,"id":"fin","cmd":"shutdown","args":{}}`+"\n")
	return p.finish(t, true)
}

func assertDiskClean(t *testing.T, d dirs) {
	t.Helper()
	for name, data := range filesUnder(t, d.root) {
		assertNoSecret(t, name, data)
		assertNoSecret(t, "nombre de archivo", []byte(name))
		if strings.Contains(name, ".plain") || strings.Contains(name, ".encrypting") {
			t.Errorf("queda el resto %s", name)
		}
		for _, needle := range []string{procMarker, "SQLite format 3", "CREATE TABLE", "whatsmeow_"} {
			if bytes.Contains(data, []byte(needle)) {
				t.Errorf("%s contiene %q en claro", name, needle)
			}
		}
	}
}
