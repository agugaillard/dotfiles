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

func newStatefulAutomationServer(t *testing.T) *httptest.Server {
	t.Helper()

	var mu sync.Mutex
	nextID := 1
	nextRunID := 1
	items := []client.Automation{}
	runsByAuto := map[int][]client.AutomationRun{}

	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/automations":
			_ = json.NewEncoder(w).Encode(items)

		case r.Method == http.MethodPost && r.URL.Path == "/api/automations/cron":
			_ = json.NewEncoder(w).Encode(client.CronGenerateResponse{
				Cron:        "*/15 * * * *",
				Explanation: "Every 15 minutes",
			})

		case r.Method == http.MethodPost && r.URL.Path == "/api/automations":
			var in client.AutomationCreateInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			enabled := true
			if in.Enabled != nil {
				enabled = *in.Enabled
			}
			a := client.Automation{
				ID:          nextID,
				Name:        in.Name,
				Description: in.Description,
				Kind:        in.Kind,
				Target:      in.Target,
				Schedule:    in.Schedule,
				Enabled:     enabled,
			}
			nextID++
			items = append(items, a)
			_ = json.NewEncoder(w).Encode(a)

		case strings.HasPrefix(r.URL.Path, "/api/automations/"):
			rest := strings.TrimPrefix(r.URL.Path, "/api/automations/")
			parts := strings.Split(rest, "/")
			id, _ := strconv.Atoi(parts[0])
			idx := -1
			for i := range items {
				if items[i].ID == id {
					idx = i
					break
				}
			}
			if idx == -1 {
				w.WriteHeader(http.StatusNotFound)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Automation does not exist."})
				return
			}

			if len(parts) == 2 && parts[1] == "runs" && r.Method == http.MethodGet {
				runs := runsByAuto[id]
				if runs == nil {
					runs = []client.AutomationRun{}
				}
				_ = json.NewEncoder(w).Encode(runs)
				return
			}

			if len(parts) == 2 && parts[1] == "run" && r.Method == http.MethodPost {
				var in struct {
					Metadata json.RawMessage `json:"metadata"`
				}
				_ = json.NewDecoder(r.Body).Decode(&in)
				if len(in.Metadata) == 0 {
					in.Metadata = json.RawMessage(`{}`)
				}
				ok := "ok"
				dur := 45
				run := client.AutomationRun{
					ID:           nextRunID,
					AutomationID: id,
					Trigger:      "manual",
					Status:       "ok",
					Output:       "executed " + items[idx].Name,
					Metadata:     in.Metadata,
					StartedAt:    "2026-12-15T16:50:00.000Z",
					DurationMs:   &dur,
				}
				nextRunID++
				items[idx].RunCount++
				items[idx].LastStatus = &ok
				runsByAuto[id] = append([]client.AutomationRun{run}, runsByAuto[id]...)
				_ = json.NewEncoder(w).Encode(client.AutomationRunResponse{
					Automation: items[idx],
					Run:        run,
				})
				return
			}

			if len(parts) == 3 && parts[1] == "runs" && r.Method == http.MethodPatch {
				runID, _ := strconv.Atoi(parts[2])
				var in struct {
					Metadata json.RawMessage `json:"metadata"`
				}
				_ = json.NewDecoder(r.Body).Decode(&in)
				runs := runsByAuto[id]
				for i := range runs {
					if runs[i].ID == runID {
						runs[i].Metadata = in.Metadata
						runsByAuto[id] = runs
						_ = json.NewEncoder(w).Encode(runs[i])
						return
					}
				}
				w.WriteHeader(http.StatusNotFound)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Automation run does not exist."})
				return
			}

			switch r.Method {
			case http.MethodPatch:
				var patch client.AutomationUpdateInput
				_ = json.NewDecoder(r.Body).Decode(&patch)
				if patch.Name != nil {
					items[idx].Name = *patch.Name
				}
				if patch.Description != nil {
					items[idx].Description = *patch.Description
				}
				if patch.Kind != nil {
					items[idx].Kind = *patch.Kind
				}
				if patch.Target != nil {
					items[idx].Target = *patch.Target
				}
				if patch.Schedule != nil {
					items[idx].Schedule = *patch.Schedule
				}
				if patch.Enabled != nil {
					items[idx].Enabled = *patch.Enabled
				}
				_ = json.NewEncoder(w).Encode(items[idx])

			case http.MethodDelete:
				items = append(items[:idx], items[idx+1:]...)
				delete(runsByAuto, id)
				_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			}

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func TestAutomationsCLILifecycle(t *testing.T) {
	srv := newStatefulAutomationServer(t)
	defer srv.Close()

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.json")

	code, _, errOut := runCLI("--config", cfgPath, "config", "set", "url", srv.URL)
	if code != 0 || errOut != "" {
		t.Fatalf("config set url failed: %d %q", code, errOut)
	}

	// 1. Create automation with --target-file and --cron (auto custom preset)
	promptFile := filepath.Join(dir, "prompt.txt")
	if err := os.WriteFile(promptFile, []byte("Check failing builds"), 0o600); err != nil {
		t.Fatalf("write prompt: %v", err)
	}
	code, out, errOut := runCLI(
		"--config", cfgPath, "--json",
		"automations", "create", "CI Watch",
		"--kind", "prompt",
		"--target-file", promptFile,
		"--cron", "*/15 * * * *",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("automations create failed: %d %q %q", code, out, errOut)
	}
	var created client.Automation
	if err := json.Unmarshal([]byte(out), &created); err != nil {
		t.Fatalf("parse created automation: %v", err)
	}
	if created.ID != 1 || created.Schedule.Preset != "custom" || created.Schedule.Cron != "*/15 * * * *" || !created.Enabled {
		t.Fatalf("unexpected created automation: %+v", created)
	}

	// 2. Update schedule partially (--preset weekly --weekday fri --time 18:00)
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"automations", "update", "CI Watch",
		"--preset", "weekly",
		"--weekday", "fri",
		"--time", "18:00",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("automations update failed: %d %q %q", code, out, errOut)
	}
	var updated client.Automation
	if err := json.Unmarshal([]byte(out), &updated); err != nil {
		t.Fatalf("parse updated automation: %v", err)
	}
	if updated.Schedule.Preset != "weekly" || updated.Schedule.Weekday != "fri" || updated.Schedule.Time != "18:00" {
		t.Fatalf("unexpected updated schedule: %+v", updated.Schedule)
	}

	// 3. Disable and filter list
	code, _, errOut = runCLI("--config", cfgPath, "--json", "automations", "disable", "CI Watch")
	if code != 0 || errOut != "" {
		t.Fatalf("disable failed: %d %q", code, errOut)
	}
	code, out, errOut = runCLI("--config", cfgPath, "--json", "automations", "list", "--disabled", "--kind", "prompt")
	if code != 0 || errOut != "" {
		t.Fatalf("list --disabled failed: %d %q", code, errOut)
	}
	var filtered []client.Automation
	if err := json.Unmarshal([]byte(out), &filtered); err != nil || len(filtered) != 1 {
		t.Fatalf("expected 1 disabled prompt automation, got %q (%v)", out, err)
	}

	// 4. Enable again
	code, _, errOut = runCLI("--config", cfgPath, "--json", "automations", "enable", "1")
	if code != 0 || errOut != "" {
		t.Fatalf("enable failed: %d %q", code, errOut)
	}

	// 5. Run once with metadata, then merge & get run metadata
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"automations", "run", "1", "--metadata", `{"lastChecked":100}`,
	)
	if code != 0 || errOut != "" || !strings.Contains(out, "executed CI Watch") {
		t.Fatalf("run failed: %d %q %q", code, out, errOut)
	}
	var runResp client.AutomationRunResponse
	if err := json.Unmarshal([]byte(out), &runResp); err != nil {
		t.Fatalf("unexpected run response: %q (%v)", out, err)
	}
	var runMeta map[string]any
	if err := json.Unmarshal(runResp.Run.Metadata, &runMeta); err != nil || runMeta["lastChecked"] != float64(100) {
		t.Fatalf("unexpected run response metadata: %q (%v)", runResp.Run.Metadata, err)
	}
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"automations", "metadata", "set", "1", `{"cursor":"abc"}`, "--merge",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("metadata set --merge failed: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI("--config", cfgPath, "automations", "metadata", "get", "1")
	if code != 0 || errOut != "" {
		t.Fatalf("metadata get failed: %d %q %q", code, out, errOut)
	}
	var meta map[string]any
	if err := json.Unmarshal([]byte(out), &meta); err != nil || meta["lastChecked"] != float64(100) || meta["cursor"] != "abc" {
		t.Fatalf("unexpected merged metadata: %q (%v)", out, err)
	}

	// 6. Run again without metadata and check runs --limit 1
	code, _, _ = runCLI("--config", cfgPath, "--json", "automations", "run", "1")
	if code != 0 {
		t.Fatalf("second run failed")
	}
	code, out, errOut = runCLI("--config", cfgPath, "--json", "automations", "runs", "1", "--limit", "1")
	if code != 0 || errOut != "" {
		t.Fatalf("runs failed: %d %q", code, errOut)
	}
	var runs []client.AutomationRun
	if err := json.Unmarshal([]byte(out), &runs); err != nil || len(runs) != 1 || runs[0].ID != 2 || string(runs[0].Metadata) != `{}` {
		t.Fatalf("unexpected runs output: %q (%v)", out, err)
	}
	code, out, errOut = runCLI("--config", cfgPath, "automations", "metadata", "get", "1", "--run", "1")
	if code != 0 || errOut != "" {
		t.Fatalf("metadata get by run failed: %d %q %q", code, out, errOut)
	}
	meta = nil
	if err := json.Unmarshal([]byte(out), &meta); err != nil || meta["cursor"] != "abc" {
		t.Fatalf("unexpected run 1 metadata: %q (%v)", out, err)
	}

	// 7. Cron generator
	code, out, errOut = runCLI("--config", cfgPath, "--json", "automations", "cron", "every 15 minutes")
	if code != 0 || errOut != "" || !strings.Contains(out, "*/15 * * * *") {
		t.Fatalf("cron failed: %d %q %q", code, out, errOut)
	}

	// 8. Delete
	code, _, errOut = runCLI("--config", cfgPath, "--json", "automations", "delete", "1")
	if code != 0 || errOut != "" {
		t.Fatalf("delete failed: %d %q", code, errOut)
	}
}
