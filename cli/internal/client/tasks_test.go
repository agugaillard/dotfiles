package client

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestTasksAndServicesClient(t *testing.T) {
	serviceID := 7
	var saved Task

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/services":
			_ = json.NewEncoder(w).Encode([]ServiceSummary{
				{ID: 7, Name: "checkout-api", Environment: "prod"},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/tasks":
			var in TaskCreateInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			saved = Task{
				ID:          10,
				Title:       in.Title,
				Description: in.Description,
				ServiceID:   in.ServiceID,
				Dashboards:  in.Dashboards,
				JiraTickets: in.JiraTickets,
				PRs:         in.PRs,
			}
			_ = json.NewEncoder(w).Encode(saved)
		case r.Method == http.MethodGet && r.URL.Path == "/api/tasks":
			_ = json.NewEncoder(w).Encode([]Task{saved})
		case r.Method == http.MethodPatch && r.URL.Path == "/api/tasks/10":
			var patch TaskUpdateInput
			_ = json.NewDecoder(r.Body).Decode(&patch)
			if patch.Title != nil {
				saved.Title = *patch.Title
			}
			if patch.Dashboards != nil {
				saved.Dashboards = patch.Dashboards
			}
			_ = json.NewEncoder(w).Encode(saved)
		case r.Method == http.MethodPost && r.URL.Path == "/api/tasks/10/blocks/card-1/run":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"kind":   "snippet",
				"ok":     true,
				"code":   0,
				"stdout": "hello\n",
				"stderr": "",
			})
		case r.Method == http.MethodDelete && r.URL.Path == "/api/tasks/10":
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "", 5*time.Second)
	ctx := context.Background()

	svc, err := c.ResolveService(ctx, "CHECKOUT-API")
	if err != nil || svc.ID != 7 {
		t.Fatalf("ResolveService() = (%+v, %v)", svc, err)
	}

	created, err := c.CreateTask(ctx, TaskCreateInput{
		Title:       "Investigate latency",
		Description: "p99 spike",
		ServiceID:   &serviceID,
		Dashboards: []TaskDashboard{
			{
				ID:   "dashboard-1",
				Name: "Overview",
				Blocks: []TaskBlock{
					{ID: "card-1", Kind: "snippet", Title: "Check", Content: "echo hello"},
				},
			},
		},
		JiraTickets: []string{"PAY-101"},
	})
	if err != nil || created.ID != 10 {
		t.Fatalf("CreateTask() = (%+v, %v)", created, err)
	}

	found, err := c.ResolveTask(ctx, "investigate latency")
	if err != nil || found.ID != 10 {
		t.Fatalf("ResolveTask(title) = (%+v, %v)", found, err)
	}

	newTitle := "Investigate p99 latency"
	updated, err := c.UpdateTask(ctx, 10, TaskUpdateInput{Title: &newTitle})
	if err != nil || updated.Title != newTitle {
		t.Fatalf("UpdateTask() = (%+v, %v)", updated, err)
	}

	runOut, err := c.RunTaskBlock(ctx, 10, "card-1")
	if err != nil || !json.Valid(runOut) {
		t.Fatalf("RunTaskBlock() = (%s, %v)", string(runOut), err)
	}

	if err := c.DeleteTask(ctx, 10); err != nil {
		t.Fatalf("DeleteTask() error = %v", err)
	}
}
