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

func newStatefulTaskServer(t *testing.T) *httptest.Server {
	t.Helper()

	var mu sync.Mutex
	nextTaskID := 1
	services := []client.ServiceSummary{
		{ID: 1, Name: "checkout-api", Environment: "prod"},
		{ID: 2, Name: "billing-worker", Environment: "prod"},
	}
	tasks := []client.Task{}

	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/services":
			_ = json.NewEncoder(w).Encode(services)

		case r.Method == http.MethodGet && r.URL.Path == "/api/tasks":
			_ = json.NewEncoder(w).Encode(tasks)

		case r.Method == http.MethodPost && r.URL.Path == "/api/tasks":
			var in client.TaskCreateInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			if in.ServiceID == nil {
				w.WriteHeader(http.StatusBadRequest)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Asocia un service a la tarea."})
				return
			}
			dashboards := in.Dashboards
			if len(dashboards) == 0 {
				dashboards = []client.TaskDashboard{
					{ID: "dashboard-1", Name: "Dashboard", Blocks: []client.TaskBlock{}},
				}
			}
			for i := range dashboards {
				if dashboards[i].Blocks == nil {
					dashboards[i].Blocks = []client.TaskBlock{}
				}
			}
			jira := in.JiraTickets
			if jira == nil {
				jira = []string{}
			}
			prs := in.PRs
			if prs == nil {
				prs = []string{}
			}
			task := client.Task{
				ID:          nextTaskID,
				Title:       in.Title,
				Description: in.Description,
				ServiceID:   in.ServiceID,
				Dashboards:  dashboards,
				JiraTickets: jira,
				PRs:         prs,
			}
			nextTaskID++
			tasks = append(tasks, task)
			_ = json.NewEncoder(w).Encode(task)

		case strings.HasPrefix(r.URL.Path, "/api/tasks/"):
			rest := strings.TrimPrefix(r.URL.Path, "/api/tasks/")
			parts := strings.Split(rest, "/")
			id, _ := strconv.Atoi(parts[0])
			idx := -1
			for i := range tasks {
				if tasks[i].ID == id {
					idx = i
					break
				}
			}
			if idx == -1 {
				w.WriteHeader(http.StatusNotFound)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Task does not exist."})
				return
			}

			if len(parts) == 4 && parts[1] == "blocks" && parts[3] == "run" && r.Method == http.MethodPost {
				blockID := parts[2]
				for _, d := range tasks[idx].Dashboards {
					for _, b := range d.Blocks {
						if b.ID == blockID {
							_ = json.NewEncoder(w).Encode(map[string]any{
								"kind":   b.Kind,
								"ok":     true,
								"stdout": "ran " + b.ID,
							})
							return
						}
					}
				}
				w.WriteHeader(http.StatusNotFound)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Task block does not exist."})
				return
			}

			switch r.Method {
			case http.MethodPatch:
				var patch client.TaskUpdateInput
				_ = json.NewDecoder(r.Body).Decode(&patch)
				if patch.Title != nil {
					tasks[idx].Title = *patch.Title
				}
				if patch.Description != nil {
					tasks[idx].Description = *patch.Description
				}
				if patch.ServiceID != nil {
					tasks[idx].ServiceID = patch.ServiceID
				}
				if patch.Dashboards != nil {
					tasks[idx].Dashboards = patch.Dashboards
				}
				if patch.JiraTickets != nil {
					tasks[idx].JiraTickets = *patch.JiraTickets
				}
				if patch.PRs != nil {
					tasks[idx].PRs = *patch.PRs
				}
				_ = json.NewEncoder(w).Encode(tasks[idx])

			case http.MethodDelete:
				tasks = append(tasks[:idx], tasks[idx+1:]...)
				_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			}

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func TestTasksDashboardsAndCardsLifecycle(t *testing.T) {
	srv := newStatefulTaskServer(t)
	defer srv.Close()

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.json")

	code, _, errOut := runCLI("--config", cfgPath, "config", "set", "url", srv.URL)
	if code != 0 || errOut != "" {
		t.Fatalf("config set url failed: %d %q", code, errOut)
	}

	// 1. Create task resolving service by name + initial dashboards + jira + pr
	code, out, errOut := runCLI(
		"--config", cfgPath, "--json",
		"tasks", "create", "Investigate Checkout v2",
		"--service", "checkout-api",
		"--description", "Check timeouts",
		"--jira", "PAY-100",
		"--pr", "https://github.com/org/repo/pull/42",
		"--dashboard", "Overview",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("tasks create failed: code=%d stdout=%q stderr=%q", code, out, errOut)
	}
	var created client.Task
	if err := json.Unmarshal([]byte(out), &created); err != nil {
		t.Fatalf("parse created task: %v\n%s", err, out)
	}
	if created.ID != 1 || created.ServiceID == nil || *created.ServiceID != 1 || len(created.Dashboards) != 1 || created.Dashboards[0].Name != "Overview" {
		t.Fatalf("unexpected created task: %+v", created)
	}

	// 2. Update task metadata & Jira/PR lists
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"tasks", "update", "1",
		"--title", "Investigate Checkout v2 latency",
		"--add-jira", "PAY-101",
		"--remove-jira", "PAY-100",
		"--add-pr", "https://github.com/org/repo/pull/43",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("tasks update failed: %d %q", code, errOut)
	}
	var updated client.Task
	if err := json.Unmarshal([]byte(out), &updated); err != nil {
		t.Fatalf("parse updated task: %v", err)
	}
	if updated.Title != "Investigate Checkout v2 latency" || len(updated.JiraTickets) != 1 || updated.JiraTickets[0] != "PAY-101" || len(updated.PRs) != 2 {
		t.Fatalf("unexpected updated task: %+v", updated)
	}

	// 3. Add a second dashboard, rename it, then verify cannot delete if only 1 left later
	code, out, errOut = runCLI("--config", cfgPath, "--json", "tasks", "dashboard", "add", "1", "Metrics")
	if code != 0 || errOut != "" {
		t.Fatalf("dashboard add failed: %d %q", code, errOut)
	}
	var dashAddResp struct {
		Dashboard client.TaskDashboard `json:"dashboard"`
	}
	if err := json.Unmarshal([]byte(out), &dashAddResp); err != nil {
		t.Fatalf("parse dashboard add: %v", err)
	}
	if dashAddResp.Dashboard.ID != "dashboard-2" || dashAddResp.Dashboard.Name != "Metrics" {
		t.Fatalf("unexpected dashboard add: %+v", dashAddResp.Dashboard)
	}

	code, out, errOut = runCLI("--config", cfgPath, "--json", "tasks", "dashboard", "update", "1", "Metrics", "--name", "Deep Dive")
	if code != 0 || errOut != "" {
		t.Fatalf("dashboard update failed: %d %q", code, errOut)
	}

	// 4. Add SQL card with layout flags to dashboard-1
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"tasks", "card", "add", "1",
		"--dashboard", "Overview",
		"--kind", "sql",
		"--title", "Recent errors",
		"--query", "SELECT * FROM errors LIMIT 10",
		"--connection-id", "3",
		"--col", "1", "--row", "1", "--width", "6", "--rows-span", "5",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("card add sql failed: %d %q %q", code, out, errOut)
	}
	var cardResp struct {
		Card client.TaskBlock `json:"card"`
	}
	if err := json.Unmarshal([]byte(out), &cardResp); err != nil {
		t.Fatalf("parse card add: %v", err)
	}
	if cardResp.Card.ID != "block-1" || cardResp.Card.Kind != "sql" || cardResp.Card.ConnectionID == nil || *cardResp.Card.ConnectionID != 3 || *cardResp.Card.Width != 6 {
		t.Fatalf("unexpected sql card: %+v", cardResp.Card)
	}

	// 5. Add Markdown card using --content-file and AWS card using --columns/--rows
	mdPath := filepath.Join(dir, "notes.md")
	if err := os.WriteFile(mdPath, []byte("# Findings\n- Latency spiked"), 0o600); err != nil {
		t.Fatalf("write md: %v", err)
	}
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"tasks", "card", "add", "1",
		"--id", "notes-card",
		"--kind", "markdown",
		"--title", "Findings",
		"--content-file", mdPath,
	)
	if code != 0 || errOut != "" {
		t.Fatalf("card add md failed: %d %q", code, errOut)
	}

	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"tasks", "card", "add", "1",
		"--kind", "aws",
		"--title", "Instances",
		"--columns", "Name,State",
		"--rows", `[["api-1","running"]]`,
	)
	if code != 0 || errOut != "" {
		t.Fatalf("card add aws failed: %d %q", code, errOut)
	}

	// 6. Update SQL card: clear connection-id, change title, and move to Deep Dive dashboard
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"tasks", "card", "update", "1", "block-1",
		"--title", "Local config query",
		"--clear-connection-id",
		"--width", "12",
		"--move-to", "Deep Dive",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("card update failed: %d %q %q", code, out, errOut)
	}
	var moveResp struct {
		DashboardID string           `json:"dashboardId"`
		Card        client.TaskBlock `json:"card"`
	}
	if err := json.Unmarshal([]byte(out), &moveResp); err != nil {
		t.Fatalf("parse card update: %v", err)
	}
	if moveResp.DashboardID != "dashboard-2" || moveResp.Card.ConnectionID != nil || *moveResp.Card.Width != 12 {
		t.Fatalf("unexpected moved card: %+v", moveResp)
	}

	// 7. Run card
	code, out, errOut = runCLI("--config", cfgPath, "tasks", "card", "run", "1", "block-1")
	if code != 0 || errOut != "" || !strings.Contains(out, "ran block-1") {
		t.Fatalf("card run failed: code=%d stdout=%q stderr=%q", code, out, errOut)
	}

	// 8. Delete card, delete second dashboard, verify deleting last dashboard fails
	code, _, errOut = runCLI("--config", cfgPath, "--json", "tasks", "card", "delete", "1", "notes-card")
	if code != 0 || errOut != "" {
		t.Fatalf("card delete failed: %d %q", code, errOut)
	}
	code, _, errOut = runCLI("--config", cfgPath, "--json", "tasks", "dashboard", "delete", "1", "Deep Dive")
	if code != 0 || errOut != "" {
		t.Fatalf("dashboard delete failed: %d %q", code, errOut)
	}
	code, _, errOut = runCLI("--config", cfgPath, "--json", "tasks", "dashboard", "delete", "1", "Overview")
	if code == 0 || !strings.Contains(errOut, "last remaining dashboard") {
		t.Fatalf("expected error deleting last dashboard, got code=%d stderr=%q", code, errOut)
	}

	// 9. Create a full task with dashboards and cards from a single JSON file
	taskFile := filepath.Join(dir, "task.json")
	taskJSON := `{
		"title": "From JSON",
		"serviceId": 2,
		"dashboards": [
			{
				"id": "main",
				"name": "Main",
				"blocks": [
					{"id": "http-1", "kind": "http", "title": "Health", "method": "GET", "url": "https://httpbin.org/get"}
				]
			}
		]
	}`
	if err := os.WriteFile(taskFile, []byte(taskJSON), 0o600); err != nil {
		t.Fatalf("write task json: %v", err)
	}
	code, out, errOut = runCLI("--config", cfgPath, "--json", "tasks", "create", "--file", taskFile)
	if code != 0 || errOut != "" {
		t.Fatalf("tasks create --file failed: %d %q %q", code, out, errOut)
	}

	// Filter tasks list by service
	code, out, errOut = runCLI("--config", cfgPath, "--json", "tasks", "list", "--service", "billing-worker")
	if code != 0 || errOut != "" {
		t.Fatalf("tasks list --service failed: %d %q", code, errOut)
	}
	var filtered []client.Task
	if err := json.Unmarshal([]byte(out), &filtered); err != nil || len(filtered) != 1 || filtered[0].Title != "From JSON" {
		t.Fatalf("unexpected filtered list: %q (%v)", out, err)
	}

	// Delete task
	code, _, errOut = runCLI("--config", cfgPath, "--json", "tasks", "delete", "2")
	if code != 0 || errOut != "" {
		t.Fatalf("tasks delete failed: %d %q", code, errOut)
	}
}
