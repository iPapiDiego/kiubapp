package sync

import (
	"encoding/json"
	"sort"
	"strings"

	"whatsapp-app/sidecar/internal/store"
)

const (
	businessFieldRunes  = 1000
	businessOptionRunes = 200
	businessMaxOptions  = 20
	businessMaxCards    = 8
	businessMaxSections = 8
	businessMaxRows     = 20
	businessMaxLines    = 40
	businessMaxText     = 4000
	businessParamsBytes = 8192
)

// textWriter arma texto legible de mensajes de empresa con topes de tamaño y cantidad.
type textWriter struct {
	lines   []string
	options int
}

func newTextWriter() *textWriter { return &textWriter{} }

func (w *textWriter) add(value string) {
	if w == nil || len(w.lines) >= businessMaxLines {
		return
	}
	value = strings.TrimSpace(store.ClipRunes(value, businessFieldRunes))
	if value != "" {
		w.lines = append(w.lines, value)
	}
}

func (w *textWriter) option(value string) {
	if w == nil || w.options >= businessMaxOptions || len(w.lines) >= businessMaxLines {
		return
	}
	value = strings.TrimSpace(store.ClipRunes(value, businessOptionRunes))
	if value == "" {
		return
	}
	w.lines = append(w.lines, "• "+value)
	w.options++
}

func (w *textWriter) text(fallback string) string {
	if w == nil || len(w.lines) == 0 {
		return fallback
	}
	return strings.TrimSpace(store.ClipRunes(strings.Join(w.lines, "\n"), businessMaxText))
}

func nativeFlowText(name, paramsJSON string) string {
	if text := firstJSONDisplayText(paramsJSON); text != "" {
		return text
	}
	switch strings.ToLower(strings.TrimSpace(name)) {
	case "cta_url", "cta_link", "url", "open_link":
		return "Enlace"
	case "cta_call", "call_permission_request", "call":
		return "Llamar"
	case "copy_code":
		return "Copiar código"
	default:
		return ""
	}
}

// firstJSONDisplayText saca solo textos visibles de un JSON de botón; nunca
// devuelve claves internas ni el JSON en bruto.
func firstJSONDisplayText(paramsJSON string) string {
	if paramsJSON == "" || len(paramsJSON) > businessParamsBytes {
		return ""
	}
	var value any
	if json.Unmarshal([]byte(paramsJSON), &value) != nil {
		return ""
	}
	var found []string
	collectJSONText(value, 0, &found)
	if len(found) == 0 {
		return ""
	}
	return strings.Join(found, " · ")
}

func collectJSONText(value any, depth int, out *[]string) {
	if depth > 4 || len(*out) >= 4 {
		return
	}
	switch item := value.(type) {
	case map[string]any:
		for _, key := range []string{"display_text", "displayText", "button_text"} {
			if text, ok := item[key].(string); ok && strings.TrimSpace(text) != "" {
				text = strings.TrimSpace(text)
				duplicate := false
				for _, seen := range *out {
					if seen == text {
						duplicate = true
						break
					}
				}
				if !duplicate {
					*out = append(*out, text)
				}
			}
		}
		keys := make([]string, 0, len(item))
		for key := range item {
			keys = append(keys, key)
		}
		sort.Strings(keys)
		for _, key := range keys {
			collectJSONText(item[key], depth+1, out)
			if len(*out) >= 4 {
				return
			}
		}
	case []any:
		for _, child := range item {
			collectJSONText(child, depth+1, out)
			if len(*out) >= 4 {
				return
			}
		}
	}
}
