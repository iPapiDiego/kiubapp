package backup

// SetProbe instala el punto de inyección de fallos; nil lo quita.
func SetProbe(f func(op, path string) error) { probe = f }
