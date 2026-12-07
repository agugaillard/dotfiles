package cmd

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"xj/cli/internal/client"
)

func newStatefulProfileServer(t *testing.T) *httptest.Server {
	t.Helper()

	var mu sync.Mutex
	nextID := 2
	defaultColor := "#b7d8f0"
	profiles := []client.Profile{
		{ID: 1, Name: "Invenco", Color: &defaultColor},
	}

	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/profiles":
			_ = json.NewEncoder(w).Encode(profiles)

		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/profiles":
			var body struct {
				Name   string `json:"name"`
				IsWork bool   `json:"isWork"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			for _, p := range profiles {
				if p.Name == body.Name {
					w.WriteHeader(http.StatusConflict)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "A profile with that name already exists."})
					return
				}
			}
			p := client.Profile{ID: nextID, Name: body.Name, IsWork: body.IsWork}
			nextID++
			profiles = append(profiles, p)
			_ = json.NewEncoder(w).Encode(p)

		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/profiles/import":
			var body struct {
				Version int `json:"version"`
				Profile struct {
					Name  string  `json:"name"`
					Color *string `json:"color"`
				} `json:"profile"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			p := client.Profile{ID: nextID, Name: body.Profile.Name + " (imported)", Color: body.Profile.Color}
			nextID++
			profiles = append(profiles, p)
			_ = json.NewEncoder(w).Encode(p)

		case strings.HasPrefix(r.URL.Path, "/api/settings/profiles/"):
			rest := strings.TrimPrefix(r.URL.Path, "/api/settings/profiles/")
			if strings.HasSuffix(rest, "/export") && r.Method == http.MethodGet {
				idStr := strings.TrimSuffix(rest, "/export")
				id, _ := strconv.Atoi(idStr)
				for _, p := range profiles {
					if p.ID == id {
						_ = json.NewEncoder(w).Encode(map[string]any{
							"version": 1,
							"profile": map[string]any{"name": p.Name, "color": p.Color},
							"tables":  map[string]any{},
						})
						return
					}
				}
				w.WriteHeader(http.StatusNotFound)
				return
			}

			id, _ := strconv.Atoi(rest)
			idx := -1
			for i, p := range profiles {
				if p.ID == id {
					idx = i
					break
				}
			}
			if idx == -1 {
				w.WriteHeader(http.StatusNotFound)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Settings profile not found."})
				return
			}

			switch r.Method {
			case http.MethodPut:
				var body struct {
					Name   *string `json:"name"`
					Color  *string `json:"color"`
					IsWork *bool   `json:"isWork"`
				}
				_ = json.NewDecoder(r.Body).Decode(&body)
				if body.Name != nil {
					profiles[idx].Name = *body.Name
				}
				if body.Color != nil {
					if *body.Color == "" {
						profiles[idx].Color = nil
					} else {
						c := *body.Color
						profiles[idx].Color = &c
					}
				}
				if body.IsWork != nil {
					profiles[idx].IsWork = *body.IsWork
				}
				_ = json.NewEncoder(w).Encode(profiles[idx])

			case http.MethodDelete:
				if id == 1 {
					w.WriteHeader(http.StatusBadRequest)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "The main profile cannot be deleted."})
					return
				}
				profiles = append(profiles[:idx], profiles[idx+1:]...)
				_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			}

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func TestProfilesCLILifecycle(t *testing.T) {
	srv := newStatefulProfileServer(t)
	defer srv.Close()

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.json")

	// Save server URL offline
	code, _, errOut := runCLI("--config", cfgPath, "config", "set", "url", srv.URL)
	if code != 0 || errOut != "" {
		t.Fatalf("config set url failed: %d %q", code, errOut)
	}

	// Create profile with color, --work, and --use
	code, out, errOut := runCLI("--config", cfgPath, "--json", "profiles", "create", "Staging", "--color", "mono", "--work", "--use")
	if code != 0 || errOut != "" {
		t.Fatalf("profiles create failed: code=%d stdout=%q stderr=%q", code, out, errOut)
	}
	var createResp struct {
		OK      bool           `json:"ok"`
		Active  bool           `json:"active"`
		Profile client.Profile `json:"profile"`
	}
	if err := json.Unmarshal([]byte(out), &createResp); err != nil {
		t.Fatalf("parse create json: %v\n%s", err, out)
	}
	if !createResp.OK || !createResp.Active || createResp.Profile.ID != 2 || createResp.Profile.Name != "Staging" || !createResp.Profile.IsWork || createResp.Profile.Color == nil || *createResp.Profile.Color != "mono" {
		t.Fatalf("unexpected create response: %+v", createResp)
	}

	// Verify local config was updated to Staging
	code, out, _ = runCLI("--config", cfgPath, "config", "get", "profile")
	if code != 0 || strings.TrimSpace(out) != "Staging" {
		t.Fatalf("expected active profile Staging, got (%d, %q)", code, out)
	}

	// List profiles
	code, out, errOut = runCLI("--config", cfgPath, "--json", "profiles", "list")
	if code != 0 || errOut != "" {
		t.Fatalf("profiles list failed: %d %q", code, errOut)
	}
	var listResp struct {
		ActiveProfileID int              `json:"activeProfileId"`
		Profiles        []client.Profile `json:"profiles"`
	}
	if err := json.Unmarshal([]byte(out), &listResp); err != nil {
		t.Fatalf("parse list json: %v", err)
	}
	if listResp.ActiveProfileID != 2 || len(listResp.Profiles) != 2 {
		t.Fatalf("unexpected list response: %+v", listResp)
	}

	// Update profile (rename + clear color + switch to personal)
	code, out, errOut = runCLI("--config", cfgPath, "--json", "profiles", "update", "Staging", "--name", "QA", "--clear-color", "--personal")
	if code != 0 || errOut != "" {
		t.Fatalf("profiles update failed: %d %q", code, errOut)
	}
	var updateResp struct {
		Profile client.Profile `json:"profile"`
	}
	if err := json.Unmarshal([]byte(out), &updateResp); err != nil {
		t.Fatalf("parse update json: %v", err)
	}
	if updateResp.Profile.Name != "QA" || updateResp.Profile.Color != nil || updateResp.Profile.IsWork {
		t.Fatalf("unexpected update response: %+v", updateResp)
	}

	// Export to file and import back
	exportFile := filepath.Join(dir, "qa-export.json")
	code, _, errOut = runCLI("--config", cfgPath, "--json", "profiles", "export", "QA", "--file", exportFile)
	if code != 0 || errOut != "" {
		t.Fatalf("profiles export failed: %d %q", code, errOut)
	}
	code, out, errOut = runCLI("--config", cfgPath, "--json", "profiles", "import", exportFile)
	if code != 0 || errOut != "" {
		t.Fatalf("profiles import failed: %d %q", code, errOut)
	}
	var importResp struct {
		Profile client.Profile `json:"profile"`
	}
	if err := json.Unmarshal([]byte(out), &importResp); err != nil || importResp.Profile.ID != 3 {
		t.Fatalf("unexpected import response: %q (%v)", out, err)
	}

	// Switch active profile back to Invenco
	code, _, errOut = runCLI("--config", cfgPath, "profiles", "use", "1")
	if code != 0 || errOut != "" {
		t.Fatalf("profiles use failed: %d %q", code, errOut)
	}
	code, out, _ = runCLI("--config", cfgPath, "config", "get", "profile")
	if code != 0 || strings.TrimSpace(out) != "Invenco" {
		t.Fatalf("expected active profile Invenco, got (%d, %q)", code, out)
	}

	// Delete QA profile
	code, _, errOut = runCLI("--config", cfgPath, "--json", "profiles", "delete", "QA")
	if code != 0 || errOut != "" {
		t.Fatalf("profiles delete failed: %d %q", code, errOut)
	}

	// Deleting main profile must fail cleanly
	code, _, errOut = runCLI("--config", cfgPath, "--json", "profiles", "delete", "Invenco")
	if code == 0 || !strings.Contains(errOut, "cannot be deleted") {
		t.Fatalf("expected error deleting main profile, got code=%d stderr=%q", code, errOut)
	}
}
