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

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/automations":
			var in AutomationCreateInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			enabled := true
			if in.Enabled != nil {
				enabled = *in.Enabled
			}
			meta := in.Metadata
			if len(meta) == 0 {
				meta = json.RawMessage(`{}`)
			}
			saved = Automation{
				ID:          5,
				Name:        in.Name,
				Description: in.Description,
				Kind:        in.Kind,
				Target:      in.Target,
				Schedule:    in.Schedule,
				Enabled:     enabled,
				Metadata:    meta,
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
			if len(patch.Metadata) > 0 {
				saved.Metadata = patch.Metadata
			}
			_ = json.NewEncoder(w).Encode(saved)
		case r.Method == http.MethodPost && r.URL.Path == "/api/automations/5/run":
			okStatus := "ok"
			dur := 120
			saved.RunCount++
			saved.LastStatus = &okStatus
			_ = json.NewEncoder(w).Encode(AutomationRunResponse{
				Automation: saved,
				Run: AutomationRun{
					ID:           11,
					AutomationID: 5,
					Trigger:      "manual",
					Status:       "ok",
					Output:       "all green",
					DurationMs:   &dur,
				},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/automations/5/runs":
			_ = json.NewEncoder(w).Encode([]AutomationRun{
				{ID: 11, AutomationID: 5, Trigger: "manual", Status: "ok", Output: "all green"},
			})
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
		Metadata: json.RawMessage(`{"owner":"ops"}`),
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
		Enabled:  &disabled,
		Metadata: json.RawMessage(`{"owner":"ops","cursor":42}`),
	})
	if err != nil || updated.Enabled {
		t.Fatalf("UpdateAutomation() = (%+v, %v)", updated, err)
	}

	runResp, err := c.RunAutomation(ctx, 5)
	if err != nil || runResp.Run.Status != "ok" || runResp.Run.Output != "all green" {
		t.Fatalf("RunAutomation() = (%+v, %v)", runResp, err)
	}

	runs, err := c.ListAutomationRuns(ctx, 5)
	if err != nil || len(runs) != 1 {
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
