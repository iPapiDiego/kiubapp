package main

import (
	"flag"
	"fmt"
	"os"
	"strings"

	"whatsapp-app/sidecar/internal/protocol"
	"whatsapp-app/sidecar/internal/waclient"
)

func main() {
	dir := flag.String("data-dir", "", "private session directory")
	flag.Parse()
	w := protocol.NewWriter(os.Stdout)
	client, err := waclient.Open(*dir, func(event string, data any) { _ = w.Event(event, data) })
	if err != nil {
		logTechnical("error", "Could not initialize session store")
		os.Exit(1)
	}
	defer client.Close()
	client.Start()
	err = protocol.ReadLines(os.Stdin, func(line []byte) bool {
		command, problem := protocol.Parse(line)
		if problem != nil {
			_ = w.Failure(command.ID, problem)
			return true
		}
		empty := map[string]any{}
		switch command.Cmd {
		case "status":
			_ = w.Success(command.ID, map[string]any{"state": client.State()})
		case "pair_qr", "pair_phone":
			if client.Pair(command.Phone) != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "pair_unavailable", Message: "Pairing unavailable"})
			} else {
				_ = w.Success(command.ID, empty)
			}
		case "logout":
			if client.Logout() != nil {
				_ = w.Failure(command.ID, &protocol.Error{Code: "logout_failed", Message: "Logout failed"})
			} else {
				_ = w.Success(command.ID, empty)
			}
		case "shutdown":
			_ = w.Success(command.ID, empty)
			return false
		}
		return true
	})
	if err != nil {
		_ = w.Failure("", &protocol.Error{Code: "line_too_large", Message: "Command exceeds size limit"})
	}
}
func logTechnical(level, message string) {
	levels := map[string]int{"debug": 0, "info": 1, "warn": 2, "error": 3, "off": 4}
	configured, ok := levels[strings.ToLower(os.Getenv("WA_SIDECAR_LOG"))]
	if !ok {
		configured = 2
	}
	if levels[level] >= configured {
		_, _ = fmt.Fprintln(os.Stderr, level+": "+message)
	}
}
