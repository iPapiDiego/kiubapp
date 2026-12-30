package backup

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"os"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"whatsapp-app/sidecar/internal/store"
)

// ensureSourceEpoch crea la época en la base de origen si falta (D8).
func ensureSourceEpoch(ctx context.Context, db *sql.DB) (string, error) {
	var tables int
	if err := db.QueryRowContext(ctx, "SELECT count(*) FROM sqlite_master WHERE type='table' AND name='app_metadata'").Scan(&tables); err != nil {
		return "", safeErr("no se pudo leer la cuenta")
	}
	var epoch string
	if tables > 0 {
		err := db.QueryRowContext(ctx, "SELECT value FROM app_metadata WHERE key='account_epoch'").Scan(&epoch)
		if err == nil {
			epoch = strings.TrimSpace(epoch)
			if epoch == "" {
				return "", safeErr("no se pudo leer la cuenta")
			}
			return epoch, nil
		}
		if !errors.Is(err, sql.ErrNoRows) {
			return "", safeErr("no se pudo leer la cuenta")
		}
	}
	candidate, err := uuid.NewRandom()
	if err != nil {
		return "", safeErr("no se pudo preparar la cuenta")
	}
	if _, err := db.ExecContext(ctx, store.AppMetadataDDL); err != nil {
		return "", safeErr("no se pudo preparar la cuenta")
	}
	if _, err := db.ExecContext(ctx, `INSERT OR IGNORE INTO app_metadata(key,value) VALUES('account_epoch',?)`, candidate.String()); err != nil {
		return "", safeErr("no se pudo preparar la cuenta")
	}
	if err := db.QueryRowContext(ctx, "SELECT value FROM app_metadata WHERE key='account_epoch'").Scan(&epoch); err != nil {
		return "", safeErr("no se pudo preparar la cuenta")
	}
	return strings.TrimSpace(epoch), nil
}

func skipSelected(dir string) (bool, error) {
	info, exists, err := lstatCopyFile(dir, skipName)
	if err != nil || !exists {
		return false, err
	}
	return info.Size() == 0, nil
}

func finishSkip(dir string) error {
	if dir == "" {
		return nil
	}
	exists, err := copyDirExists(dir)
	if err != nil || !exists {
		return err
	}
	skip, err := skipSelected(dir)
	if err != nil || !skip {
		return err
	}
	if err := writeGeneration(dir); err != nil {
		return err
	}
	if err := removeIfExists(skipPath(dir)); err != nil {
		return err
	}
	return syncDir(copyDir(dir))
}

func writeGeneration(dir string) error {
	data := []byte(strconv.Itoa(Generation))
	info, exists, err := lstatRegular(generationPath(dir))
	if err != nil {
		return err
	}
	if exists {
		raw, rerr := os.ReadFile(generationPath(dir))
		if rerr != nil {
			return safeErr("no se pudo leer la generación")
		}
		if info.Size() <= 32 && strings.TrimSpace(string(raw)) == string(data) {
			return nil
		}
	}
	if err := safeReplaceFile(generationPath(dir), data); err != nil {
		return safeErr("no se pudo guardar la generación")
	}
	return nil
}

func writeGenerationBestEffort(dir string) {
	if err := writeGeneration(dir); err != nil {
		warnTechnical("no se pudo guardar la generación")
	}
}

func readCopyInfo(dir string) (*Info, error) {
	copyInfo, exists, err := lstatCopyFile(dir, copyFileName)
	if err != nil || !exists || copyInfo.Size() == 0 {
		return nil, err
	}
	_, exists, err = lstatCopyFile(dir, infoName)
	if err != nil || !exists {
		return nil, err
	}
	raw, err := os.ReadFile(infoPath(dir))
	if err != nil || len(raw) > 4096 {
		return nil, err
	}
	var info Info
	if err := json.Unmarshal(raw, &info); err != nil {
		return nil, nil
	}
	if info.CreatedAt <= 0 || info.Generation <= 0 || info.Bytes <= 0 || info.Bytes != copyInfo.Size() {
		return nil, nil
	}
	return &info, nil
}

func validCopyProtected(dir string) bool {
	info, err := readCopyInfo(dir)
	if err != nil || info == nil || info.Generation != Generation || info.Account == "" {
		return false
	}
	account, err := readAccount(dir)
	if err != nil || account == "" || account != info.Account {
		return false
	}
	return true
}
