package main

import (
	"errors"
	"os"
	"time"
	"whatsapp-app/sidecar/internal/backup"
	"whatsapp-app/sidecar/internal/securedb"
)

var errKeyTimeout = errors.New("key pipe timed out")

func readKeyFD(fd int) (securedb.Key, error) {
	if fd < 3 {
		return securedb.Key{}, securedb.ErrKey
	}
	f := os.NewFile(uintptr(fd), "key-pipe")
	if f == nil {
		return securedb.Key{}, securedb.ErrKey
	}
	defer f.Close()
	type result struct {
		key *securedb.Key
		err error
	}
	done := make(chan result)
	timedOut := make(chan struct{})
	go func() {
		k, err := securedb.ReadKey(f)
		if err != nil {
			select {
			case done <- result{err: err}:
			case <-timedOut:
			}
			return
		}
		select {
		case done <- result{key: &k}:
		case <-timedOut:
			clear(k[:])
		}
	}()
	timer := time.NewTimer(10 * time.Second)
	defer timer.Stop()
	select {
	case r := <-done:
		if r.err != nil {
			if r.key != nil {
				clear(r.key[:])
			}
			return securedb.Key{}, r.err
		}
		if r.key == nil {
			return securedb.Key{}, securedb.ErrKey
		}
		key := *r.key
		clear(r.key[:])
		return key, nil
	case <-timer.C:
		close(timedOut)
		return securedb.Key{}, errKeyTimeout
	}
}

func storageErrorCode(err error) string {
	switch {
	case errors.Is(err, securedb.ErrKey):
		return "key"
	case errors.Is(err, securedb.ErrNoSpace):
		return "no_space"
	case errors.Is(err, securedb.ErrCorrupt):
		return "corrupt"
	case errors.Is(err, securedb.ErrConflict):
		return "conflict"
	case errors.Is(err, securedb.ErrBusy):
		return "busy"
	case errors.Is(err, backup.ErrBackup):
		return "backup_failed"
	default:
		return "other"
	}
}
