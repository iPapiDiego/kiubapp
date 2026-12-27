package waclient

// G1: un corte mientras hay un -journal de una base cifrada no puede dejar la app
// sin abrir. Un proceso hijo se ejecuta sobre una VFS que lo mata en el punto de
// corte número n (antes de cada escritura o truncado de una base con diario, y
// antes de borrar el diario) y el padre vuelve a arrancar sobre lo que quedó.

import (
	"context"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/ncruces/go-sqlite3/util/vfsutil"
	"github.com/ncruces/go-sqlite3/vfs"
	"github.com/ncruces/go-sqlite3/vfs/adiantum"
	"whatsapp-app/sidecar/internal/securedb"
	"whatsapp-app/sidecar/internal/store"
)

const (
	cutScenario = "KIUB_CORTE_ESCENARIO"
	cutDir      = "KIUB_CORTE_DIR"
	cutPoint    = "KIUB_CORTE_N"
	cutExit     = 77
)

// cutter cuenta los puntos de corte; armed=false mientras se prepara el escenario.
type cutter struct {
	armed bool
	seen  int
	limit int
}

func (c *cutter) point() {
	if !c.armed {
		return
	}
	if c.seen == c.limit {
		os.Exit(cutExit)
	}
	c.seen++
}

type cutVFS struct {
	vfs.VFS
	c *cutter
}

func (v cutVFS) OpenFilename(name *vfs.Filename, flags vfs.OpenFlag) (vfs.File, vfs.OpenFlag, error) {
	file, out, err := vfsutil.WrapOpenFilename(v.VFS, name, flags)
	if err == nil && name != nil && flags&vfs.OPEN_MAIN_DB != 0 {
		return &cutFile{File: file, path: name.String(), c: v.c}, out, nil
	}
	return file, out, err
}

func (v cutVFS) Delete(name string, syncDir bool) error {
	if strings.HasSuffix(name, "-journal") {
		v.c.point()
	}
	return v.VFS.Delete(name, syncDir)
}

type cutFile struct {
	vfs.File
	path string
	c    *cutter
}

func (f *cutFile) hot() bool {
	info, err := os.Stat(f.path + "-journal")
	return err == nil && info.Size() > 0
}

func (f *cutFile) WriteAt(p []byte, off int64) (int, error) {
	if f.hot() {
		f.c.point()
	}
	return f.File.WriteAt(p, off)
}

func (f *cutFile) Truncate(size int64) error {
	if f.hot() {
		f.c.point()
	}
	return f.File.Truncate(size)
}

func (f *cutFile) SharedMemory() vfs.SharedMemory { return vfsutil.WrapSharedMemory(f.File) }

// TestHotJournalCutChild solo actúa dentro del proceso hijo.
func TestHotJournalCutChild(t *testing.T) {
	scenario, dir := os.Getenv(cutScenario), os.Getenv(cutDir)
	if scenario == "" {
		t.Skip("solo para el proceso hijo")
	}
	limit, err := strconv.Atoi(os.Getenv(cutPoint))
	if err != nil {
		t.Fatal(err)
	}
	c := &cutter{limit: limit}
	vfs.Register("kiubapp-adiantum", adiantum.Wrap(cutVFS{vfs.Find("kiubapp-private"), c}, nil))
	c.armed = scenario != "logout"
	client := openEncryptedClient(t, dir)
	if scenario == "logout" {
		client.client = &fakeConnection{hasSession: true, logoutFn: func(context.Context) error { return nil }}
		c.armed = true
		if err := client.logout(time.Second); err != nil {
			t.Fatal(err)
		}
	}
	c.armed = false
	client.Close()
}

func copyDir(t *testing.T, from, to string) {
	t.Helper()
	err := filepath.WalkDir(from, func(p string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(from, p)
		if err != nil {
			return err
		}
		if d.IsDir() {
			return os.MkdirAll(filepath.Join(to, rel), 0o700)
		}
		in, err := os.Open(p)
		if err != nil {
			return err
		}
		defer in.Close()
		out, err := os.OpenFile(filepath.Join(to, rel), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0o600)
		if err != nil {
			return err
		}
		_, err = io.Copy(out, in)
		return errors.Join(err, out.Close())
	})
	if err != nil {
		t.Fatal(err)
	}
}

// hotBases devuelve las bases activas, no vacías, con un diario pendiente.
func hotBases(dir string) []string {
	var out []string
	for _, name := range []string{"session.db", "chats.db"} {
		base, e1 := os.Stat(filepath.Join(dir, name))
		journal, e2 := os.Stat(filepath.Join(dir, name+"-journal"))
		if e1 == nil && e2 == nil && base.Size() > 0 && journal.Size() > 0 {
			out = append(out, name)
		}
	}
	return out
}

func wrongMaster() securedb.Key {
	k := masterKey()
	k[0] ^= 0xff
	return k
}

// wrongKeyTouchesNothing: con otra clave no cambia ni un byte de base ni diario.
func wrongKeyTouchesNothing(dir string, hot []string) error {
	read := func() map[string]string {
		out := map[string]string{}
		for _, name := range hot {
			for _, suffix := range []string{"", "-journal"} {
				b, err := os.ReadFile(filepath.Join(dir, name+suffix))
				out[name+suffix] = fmt.Sprintf("%v:%x", err == nil, b)
			}
		}
		return out
	}
	before := read()
	client, err := OpenWithKey(dir, filepath.Join(dir, "media-cache"), wrongMaster(), nil)
	if err == nil {
		client.Close()
		return errors.New("abrió con una clave equivocada")
	}
	for name, content := range read() {
		if before[name] != content {
			return fmt.Errorf("la clave equivocada cambió %s", name)
		}
	}
	if !errors.Is(err, securedb.ErrKey) {
		return fmt.Errorf("con clave equivocada devolvió %v y no ErrKey", err)
	}
	return nil
}

// restart arranca con la clave buena y comprueba que las dos bases quedan sanas.
func restart(t *testing.T, dir string, keptData bool) error {
	client, err := OpenWithKey(dir, filepath.Join(dir, "media-cache"), masterKey(), func(string, any) {})
	if err != nil {
		return fmt.Errorf("no abre: %w", err)
	}
	defer client.Close()
	var check string
	if err := client.db.QueryRow("PRAGMA integrity_check").Scan(&check); err != nil || check != "ok" {
		return fmt.Errorf("session.db: %q %v", check, err)
	}
	if _, err := client.chats.List(store.Query{Filter: "all", Limit: 50}); err != nil {
		return fmt.Errorf("chats.db: %w", err)
	}
	if keptData {
		assertSessionKept(t, client)
		assertChatKept(t, client)
	}
	return nil
}

// needHot exige que el escenario tenga al menos un corte con diario en una base activa.
func cutEverywhere(t *testing.T, scenario, base string, keptData, needHot bool) {
	t.Helper()
	var failures []string
	hotCuts, cuts := 0, 0
	for n := 0; ; n++ {
		if n > 600 {
			t.Fatal("demasiados puntos de corte")
		}
		dir := t.TempDir()
		copyDir(t, base, dir)
		cmd := exec.Command(os.Args[0], "-test.run=^TestHotJournalCutChild$", "-test.timeout=30s")
		cmd.Env = append(os.Environ(), cutScenario+"="+scenario, cutDir+"="+dir, cutPoint+"="+strconv.Itoa(n))
		out, err := cmd.CombinedOutput()
		if err == nil {
			break
		}
		var exit *exec.ExitError
		if !errors.As(err, &exit) || exit.ExitCode() != cutExit {
			t.Fatalf("corte %d: el hijo falló sin llegar al corte: %v\n%s", n, err, out)
		}
		cuts++
		if hot := hotBases(dir); len(hot) > 0 {
			hotCuts++
			if err := wrongKeyTouchesNothing(dir, hot); err != nil {
				failures = append(failures, fmt.Sprintf("corte %d %v: %v", n, hot, err))
				continue
			}
		}
		if err := restart(t, dir, keptData); err != nil {
			failures = append(failures, fmt.Sprintf("corte %d %v: %v", n, hotBases(dir), err))
		}
	}
	t.Logf("%d puntos de corte, %d con diario pendiente", cuts, hotCuts)
	if needHot && hotCuts == 0 {
		t.Error("ningún corte dejó un diario pendiente: la prueba no prueba nada")
	}
	if len(failures) > 0 {
		shown := failures[:min(len(failures), 8)]
		t.Errorf("%d de %d cortes dejan la app mal:\n%s", len(failures), cuts, strings.Join(shown, "\n"))
	}
}

func TestHotJournalCutOnFirstStartOfNewInstall(t *testing.T) {
	cutEverywhere(t, "arranque", t.TempDir(), false, true)
}

func TestHotJournalCutOnFirstStartAfterUpdate(t *testing.T) {
	base := t.TempDir()
	legacySession(t, base)
	legacyHistory(t, base)
	// Hoy la migración solo tiene diario en la copia .encrypting: es una guarda.
	cutEverywhere(t, "arranque", base, true, false)
}

func TestHotJournalCutDuringLogout(t *testing.T) {
	base := t.TempDir()
	legacySession(t, base)
	legacyHistory(t, base)
	c := openEncryptedClient(t, base)
	for i := range 200 {
		jid := fmt.Sprintf("%d@s.whatsapp.net", 1000+i)
		if _, err := c.chats.Update(jid, func(chat *store.Chat) { chat.Name = strings.Repeat("n", 500) }); err != nil {
			t.Fatal(err)
		}
	}
	c.Close()
	cutEverywhere(t, "logout", base, false, true)
}
