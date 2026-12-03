package output

import (
	"encoding/json"
	"fmt"
	"io"
)

// WriteJSON encodes v as pretty-printed JSON with a trailing newline.
func WriteJSON(w io.Writer, v any) error {
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(false)
	enc.SetIndent("", "  ")
	return enc.Encode(v)
}

// WriteError writes err to w as JSON when format is "json", or as plain text otherwise.
func WriteError(w io.Writer, format string, err error) {
	if err == nil {
		return
	}
	if format == "json" {
		_ = WriteJSON(w, map[string]string{"error": err.Error()})
		return
	}
	fmt.Fprintf(w, "Error: %s\n", err.Error())
}
