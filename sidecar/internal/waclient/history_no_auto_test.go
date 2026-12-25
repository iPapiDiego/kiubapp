package waclient

import (
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"slices"
	"strings"
	"testing"
)

// La app no pide historial al teléfono por su cuenta: a él solo se llega desde una
// orden del usuario. startRecovery no admite una conexión falsa, así que se
// comprueba quién llama a quién en el código del paquete.
func TestHistoryIsOnlyRequestedByTheUser(t *testing.T) {
	files, err := os.ReadDir(".")
	if err != nil {
		t.Fatal(err)
	}
	callers := map[string][]string{}
	for _, file := range files {
		if !strings.HasSuffix(file.Name(), ".go") || strings.HasSuffix(file.Name(), "_test.go") {
			continue
		}
		parsed, err := parser.ParseFile(token.NewFileSet(), file.Name(), nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range parsed.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok {
				continue
			}
			ast.Inspect(fn, func(n ast.Node) bool {
				if call, ok := n.(*ast.CallExpr); ok {
					switch f := call.Fun.(type) {
					case *ast.SelectorExpr:
						callers[f.Sel.Name] = append(callers[f.Sel.Name], fn.Name.Name)
					case *ast.Ident:
						callers[f.Name] = append(callers[f.Name], fn.Name.Name)
					}
				}
				return true
			})
		}
	}
	for callee, want := range map[string][]string{
		"sendPeerMessage":         {"messagesOlder"},
		"BuildHistorySyncRequest": {"buildOlderRequest"},
		"buildOlderRequest":       {"messagesOlder"},
		"messagesOlder":           {"conversation"},
	} {
		if got := callers[callee]; !slices.Equal(got, want) {
			t.Errorf("%s se llama desde %v, se esperaba %v", callee, got, want)
		}
	}
}
