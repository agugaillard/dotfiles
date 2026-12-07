package cmd

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"xj/cli/internal/client"
)

func newStatefulNotificationServer(t *testing.T) *httptest.Server {
	t.Helper()

	var mu sync.Mutex
	nextID := 1
	items := []client.Notification{}

	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/notifications":
			_ = json.NewEncoder(w).Encode(items)

		case r.Method == http.MethodPost && r.URL.Path == "/api/notifications":
			var in client.NotificationCreateInput
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			src := client.LocalizedText{}
			if in.Source != nil {
				src = *in.Source
			}
			body := client.LocalizedText{}
			if in.Body != nil {
				body = *in.Body
			}
			item := client.Notification{
				ID:        strconv.Itoa(nextID),
				Scope:     in.Scope,
				Source:    src,
				Tone:      in.Tone,
				Icon:      in.Icon,
				Title:     in.Title,
				Body:      body,
				Href:      in.Href,
				CreatedAt: "2026-12-07T17:45:00.000Z",
				Read:      in.Read,
			}
			nextID++
			items = append([]client.Notification{item}, items...)
			_ = json.NewEncoder(w).Encode(item)

		case r.Method == http.MethodPost && r.URL.Path == "/api/notifications/read-all":
			for i := range items {
				items[i].Read = true
			}
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})

		case r.Method == http.MethodPost && r.URL.Path == "/api/notifications/reset":
			for i := range items {
				items[i].Read = false
			}
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})

		case strings.HasPrefix(r.URL.Path, "/api/notifications/"):
			id := strings.TrimPrefix(r.URL.Path, "/api/notifications/")
			idx := -1
			for i := range items {
				if items[i].ID == id {
					idx = i
					break
				}
			}
			if idx == -1 {
				w.WriteHeader(http.StatusNotFound)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Notification not found."})
				return
			}
			switch r.Method {
			case http.MethodPatch:
				var body struct {
					Read bool `json:"read"`
				}
				_ = json.NewDecoder(r.Body).Decode(&body)
				items[idx].Read = body.Read
				_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			case http.MethodDelete:
				items = append(items[:idx], items[idx+1:]...)
				_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			}

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func TestNotificationsCLILifecycle(t *testing.T) {
	srv := newStatefulNotificationServer(t)
	defer srv.Close()

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.json")

	code, _, errOut := runCLI("--config", cfgPath, "config", "set", "url", srv.URL)
	if code != 0 || errOut != "" {
		t.Fatalf("config set url failed: %d %q", code, errOut)
	}

	// 1. Add notification with simple flags
	code, out, errOut := runCLI(
		"--config", cfgPath, "--json",
		"notifications", "add", "Deploy finished",
		"--body", "payments-api v1.4 is live",
		"--tone", "ok",
		"--scope", "global",
		"--icon", "check",
		"--href", "/services",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("notifications add failed: code=%d stdout=%q stderr=%q", code, out, errOut)
	}
	var created client.Notification
	if err := json.Unmarshal([]byte(out), &created); err != nil {
		t.Fatalf("parse created notification: %v\n%s", err, out)
	}
	if created.ID != "1" || created.Tone != "ok" || created.Scope != "global" || created.Source.EN != "Agent" || created.Source.ES != "Agente" || created.Href != "/services" {
		t.Fatalf("unexpected created notification: %+v", created)
	}

	// 2. Add bilingual notification via JSON file
	payloadPath := filepath.Join(dir, "notif.json")
	payloadJSON := `{
		"title": {"en": "PR ready", "es": "PR listo"},
		"body": {"en": "All checks green", "es": "Todos los checks en verde"},
		"source": "GitHub",
		"tone": "info",
		"icon": "git",
		"href": "/github"
	}`
	if err := os.WriteFile(payloadPath, []byte(payloadJSON), 0o600); err != nil {
		t.Fatalf("write notif json: %v", err)
	}
	code, out, errOut = runCLI("--config", cfgPath, "--json", "notifications", "add", "--file", payloadPath)
	if code != 0 || errOut != "" {
		t.Fatalf("notifications add --file failed: %d %q %q", code, out, errOut)
	}

	// 3. Mark #1 as read, then list --unread should only return #2
	code, _, errOut = runCLI("--config", cfgPath, "--json", "notifications", "read", "1")
	if code != 0 || errOut != "" {
		t.Fatalf("notifications read failed: %d %q", code, errOut)
	}
	code, out, errOut = runCLI("--config", cfgPath, "--json", "notifications", "list", "--unread")
	if code != 0 || errOut != "" {
		t.Fatalf("notifications list --unread failed: %d %q", code, errOut)
	}
	var unread []client.Notification
	if err := json.Unmarshal([]byte(out), &unread); err != nil || len(unread) != 1 || unread[0].ID != "2" {
		t.Fatalf("unexpected unread list: %q (%v)", out, err)
	}

	// 4. Mark all read, then unread #2, then dismiss #2, then reset
	code, _, errOut = runCLI("--config", cfgPath, "--json", "notifications", "read-all")
	if code != 0 || errOut != "" {
		t.Fatalf("read-all failed: %d %q", code, errOut)
	}
	code, _, errOut = runCLI("--config", cfgPath, "--json", "notifications", "unread", "2")
	if code != 0 || errOut != "" {
		t.Fatalf("unread failed: %d %q", code, errOut)
	}
	code, _, errOut = runCLI("--config", cfgPath, "--json", "notifications", "dismiss", "2")
	if code != 0 || errOut != "" {
		t.Fatalf("dismiss failed: %d %q", code, errOut)
	}
	code, _, errOut = runCLI("--config", cfgPath, "--json", "notifications", "reset")
	if code != 0 || errOut != "" {
		t.Fatalf("reset failed: %d %q", code, errOut)
	}
}
