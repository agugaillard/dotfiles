package client

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestAutomationsClient(t *testing.T) {
	var saved Automation
	var savedRun AutomationRun

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/automations":
			var in AutomationCreateInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			enabled := true
			if in.Enabled != nil {
				enabled = *in.Enabled
			}
			saved = Automation{
				ID:          5,
				Name:        in.Name,
				Description: in.Description,
				Kind:        in.Kind,
				Target:      in.Target,
				Schedule:    in.Schedule,
				Enabled:     enabled,
			}
			_ = json.NewEncoder(w).Encode(saved)
		case r.Method == http.MethodGet && r.URL.Path == "/api/automations":
			_ = json.NewEncoder(w).Encode([]Automation{saved})
		case r.Method == http.MethodPatch && r.URL.Path == "/api/automations/5":
			var patch AutomationUpdateInput
			_ = json.NewDecoder(r.Body).Decode(&patch)
			if patch.Enabled != nil {
				saved.Enabled = *patch.Enabled
			}
			_ = json.NewEncoder(w).Encode(saved)
		case r.Method == http.MethodPost && r.URL.Path == "/api/automations/5/run":
			var in struct {
				Metadata json.RawMessage `json:"metadata"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			if len(in.Metadata) == 0 {
				in.Metadata = json.RawMessage(`{}`)
			}
			okStatus := "ok"
			dur := 120
			saved.RunCount++
			saved.LastStatus = &okStatus
			savedRun = AutomationRun{
				ID:           11,
				AutomationID: 5,
				Trigger:      "manual",
				Status:       "ok",
				Output:       "all green",
				Metadata:     in.Metadata,
				DurationMs:   &dur,
			}
			_ = json.NewEncoder(w).Encode(AutomationRunResponse{
				Automation: saved,
				Run:        savedRun,
			})
		case r.Method == http.MethodPatch && r.URL.Path == "/api/automations/5/runs/11":
			var in struct {
				Metadata json.RawMessage `json:"metadata"`
			}
			_ = json.NewDecoder(r.Body).Decode(&in)
			savedRun.Metadata = in.Metadata
			_ = json.NewEncoder(w).Encode(savedRun)
		case r.Method == http.MethodGet && r.URL.Path == "/api/automations/5/runs":
			runs := []AutomationRun{}
			if savedRun.ID != 0 {
				runs = append(runs, savedRun)
			}
			_ = json.NewEncoder(w).Encode(runs)
		case r.Method == http.MethodPost && r.URL.Path == "/api/automations/cron":
			_ = json.NewEncoder(w).Encode(CronGenerateResponse{
				Cron:        "0 9 * * 1-5",
				Explanation: "Every weekday at 09:00",
			})
		case r.Method == http.MethodDelete && r.URL.Path == "/api/automations/5":
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "", 5*time.Second)
	ctx := context.Background()

	// Validation
	if _, err := c.CreateAutomation(ctx, AutomationCreateInput{
		Name: "bad", Kind: "command", Target: "echo hi",
		Schedule: AutomationSchedule{Preset: "custom", Time: "09:00"},
	}); err == nil {
		t.Fatal("expected error when custom preset has empty cron")
	}

	created, err := c.CreateAutomation(ctx, AutomationCreateInput{
		Name:     "Health ping",
		Kind:     "http",
		Target:   "https://httpbin.org/get",
		Schedule: AutomationSchedule{Preset: "weekdays", Time: "09:30"},
	})
	if err != nil || created.ID != 5 {
		t.Fatalf("CreateAutomation() = (%+v, %v)", created, err)
	}

	found, err := c.ResolveAutomation(ctx, "health ping")
	if err != nil || found.ID != 5 {
		t.Fatalf("ResolveAutomation() = (%+v, %v)", found, err)
	}

	disabled := false
	updated, err := c.UpdateAutomation(ctx, 5, AutomationUpdateInput{
		Enabled: &disabled,
	})
	if err != nil || updated.Enabled {
		t.Fatalf("UpdateAutomation() = (%+v, %v)", updated, err)
	}

	if _, err := c.RunAutomation(ctx, 5, json.RawMessage(`{bad`)); err == nil {
		t.Fatal("expected error for invalid run metadata")
	}
	runResp, err := c.RunAutomation(ctx, 5, json.RawMessage(`{"tickets":["PROJ-1"]}`))
	if err != nil || runResp.Run.Status != "ok" || runResp.Run.Output != "all green" {
		t.Fatalf("RunAutomation() = (%+v, %v)", runResp, err)
	}
	if string(runResp.Run.Metadata) != `{"tickets":["PROJ-1"]}` {
		t.Fatalf("unexpected run metadata: %s", runResp.Run.Metadata)
	}

	patchedRun, err := c.UpdateAutomationRunMetadata(ctx, 5, 11, json.RawMessage(`{"tickets":["PROJ-2"],"reviewed":true}`))
	if err != nil || string(patchedRun.Metadata) != `{"tickets":["PROJ-2"],"reviewed":true}` {
		t.Fatalf("UpdateAutomationRunMetadata() = (%+v, %v)", patchedRun, err)
	}
	if _, err := c.UpdateAutomationRunMetadata(ctx, 5, 11, json.RawMessage(`{bad`)); err == nil {
		t.Fatal("expected error for invalid run metadata patch")
	}

	runs, err := c.ListAutomationRuns(ctx, 5)
	if err != nil || len(runs) != 1 || string(runs[0].Metadata) != `{"tickets":["PROJ-2"],"reviewed":true}` {
		t.Fatalf("ListAutomationRuns() = (%+v, %v)", runs, err)
	}

	cronResp, err := c.GenerateCron(ctx, "weekdays at 9am")
	if err != nil || cronResp.Cron != "0 9 * * 1-5" {
		t.Fatalf("GenerateCron() = (%+v, %v)", cronResp, err)
	}

	if err := c.DeleteAutomation(ctx, 5); err != nil {
		t.Fatalf("DeleteAutomation() error = %v", err)
	}
}
