package cmd

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"

	"xj/cli/internal/client"
)

func newStatefulJiraServer(t *testing.T) *httptest.Server {
	t.Helper()

	var mu sync.Mutex
	var lastAccount string
	var lastPatch map[string]any
	var lastTransition map[string]any

	email := "alice@acme.com"
	activeState := "active"
	detail := client.JiraIssueDetail{
		JiraIssue: client.JiraIssue{
			Key:            "PAY-101",
			Summary:        "Fix retry policy",
			Status:         "In Progress",
			StatusCategory: "indeterminate",
			Priority:       "High",
			Type:           "Bug",
			Project:        "PAY",
			Assignee:       "Alice",
			Reporter:       "Bob",
			URL:            "https://acme.atlassian.net/browse/PAY-101",
		},
		Description: "Initial description",
		Comments:    []client.JiraComment{},
		Sprints: []client.JiraSprintOption{
			{ID: "42", Name: "Sprint 42", State: &activeState},
		},
		Assignees: []client.JiraUserOption{
			{ID: "acc-alice", Name: "Alice Smith", Email: &email},
		},
	}

	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		lastAccount = r.URL.Query().Get("account")

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/accounts":
			_ = json.NewEncoder(w).Encode([]client.IntegrationAccount{
				{ID: 9, Kind: "jira", Name: "Work Jira", Config: map[string]any{"baseUrl": "https://acme.atlassian.net"}},
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/jira/status":
			base := "https://acme.atlassian.net"
			name := "Alice Smith"
			auth := "basic"
			_ = json.NewEncoder(w).Encode(client.JiraStatus{
				Configured: true,
				Reachable:  true,
				Name:       &name,
				Email:      &email,
				BaseURL:    &base,
				Auth:       &auth,
				Projects:   []string{"PAY"},
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/jira/overview":
			assigned := []client.JiraIssue{
				detail.JiraIssue,
				{Key: "OPS-5", Summary: "Rotate cert", Status: "To Do", Priority: "Medium", Project: "OPS"},
			}
			if r.URL.Query().Get("includeClosed") == "1" {
				assigned = append(assigned, client.JiraIssue{Key: "PAY-99", Summary: "Closed task", Status: "Done", Priority: "Low", Project: "PAY"})
			}
			_ = json.NewEncoder(w).Encode(client.JiraOverview{
				Assigned: assigned,
				Reported: []client.JiraIssue{
					{Key: "PAY-200", Summary: "Reported bug", Status: "Open", Priority: "Low", Project: "PAY"},
				},
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/jira/issues/PAY-101":
			_ = json.NewEncoder(w).Encode(detail)

		case r.Method == http.MethodPatch && r.URL.Path == "/api/jira/issues/PAY-101":
			lastPatch = map[string]any{}
			_ = json.NewDecoder(r.Body).Decode(&lastPatch)
			if v, ok := lastPatch["description"].(string); ok {
				detail.Description = v
			}
			if v, ok := lastPatch["estimate"]; ok {
				detail.Estimate = v
			}
			if v, ok := lastPatch["sprintId"]; ok && v == "42" {
				sp := detail.Sprints[0]
				detail.Sprint = &sp
			}
			if v, ok := lastPatch["assigneeId"]; ok {
				if v == nil {
					detail.Assignee = ""
					detail.AssigneeID = nil
				} else if s, ok := v.(string); ok {
					detail.AssigneeID = &s
					if s == "acc-alice" {
						detail.Assignee = "Alice Smith"
					}
				}
			}
			_ = json.NewEncoder(w).Encode(detail)

		case r.Method == http.MethodPost && r.URL.Path == "/api/jira/issues/PAY-101/comments":
			var body struct {
				Body string `json:"body"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			c := client.JiraComment{ID: "900", Author: "Alice Smith", Body: body.Body, Created: "2026-12-15T17:00:00Z"}
			detail.Comments = append(detail.Comments, c)
			_ = json.NewEncoder(w).Encode(c)

		case r.Method == http.MethodGet && r.URL.Path == "/api/jira/issues/PAY-101/transitions":
			tr := client.JiraTransition{ID: "31", Name: "Ready for QA"}
			tr.To.Name = "QA"
			tr.To.Category = "indeterminate"
			_ = json.NewEncoder(w).Encode(client.JiraTransitions{
				Key:         "PAY-101",
				Transitions: []client.JiraTransition{tr},
			})

		case r.Method == http.MethodPost && r.URL.Path == "/api/jira/issues/PAY-101/transitions":
			lastTransition = map[string]any{}
			_ = json.NewDecoder(r.Body).Decode(&lastTransition)
			tr := client.JiraTransition{ID: "31", Name: "Ready for QA"}
			tr.To.Name = "QA"
			detail.Status = "QA"
			_ = json.NewEncoder(w).Encode(client.JiraTransitionResult{
				OK:         true,
				Key:        "PAY-101",
				Transition: tr,
			})

		default:
			w.WriteHeader(http.StatusNotFound)
		}
		_ = lastAccount
		_ = lastTransition
	}))
}

func TestJiraCLILifecycle(t *testing.T) {
	srv := newStatefulJiraServer(t)
	defer srv.Close()

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.json")

	code, _, errOut := runCLI("--config", cfgPath, "config", "set", "url", srv.URL)
	if code != 0 || errOut != "" {
		t.Fatalf("config set url failed: %d %q", code, errOut)
	}

	// 1. status resolving --account by name
	code, out, errOut := runCLI("--config", cfgPath, "--json", "jira", "status", "--account", "Work Jira")
	if code != 0 || errOut != "" {
		t.Fatalf("jira status failed: %d %q %q", code, out, errOut)
	}
	var st client.JiraStatus
	if err := json.Unmarshal([]byte(out), &st); err != nil || !st.Reachable {
		t.Fatalf("unexpected status: %q (%v)", out, err)
	}

	// 2. overview filtered by --assigned, --project, --include-closed
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"jira", "overview", "--assigned", "--project", "PAY", "--include-closed",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("jira overview failed: %d %q %q", code, out, errOut)
	}
	var ov client.JiraOverview
	if err := json.Unmarshal([]byte(out), &ov); err != nil || len(ov.Assigned) != 2 || len(ov.Reported) != 0 {
		t.Fatalf("unexpected filtered overview: %+v (%v)", ov, err)
	}

	// 3. update resolving assignee by email + sprint by name + estimate + description-file
	descFile := filepath.Join(dir, "desc.md")
	if err := os.WriteFile(descFile, []byte("## Updated\nDetails"), 0o600); err != nil {
		t.Fatalf("write desc: %v", err)
	}
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"jira", "update", "pay-101",
		"--assignee", "alice@acme.com",
		"--sprint", "Sprint 42",
		"--estimate", "5",
		"--description-file", descFile,
	)
	if code != 0 || errOut != "" {
		t.Fatalf("jira update failed: %d %q %q", code, out, errOut)
	}
	var updated client.JiraIssueDetail
	if err := json.Unmarshal([]byte(out), &updated); err != nil {
		t.Fatalf("parse updated issue: %v", err)
	}
	if updated.AssigneeID == nil || *updated.AssigneeID != "acc-alice" || updated.Sprint == nil || updated.Sprint.ID != "42" || updated.Description != "## Updated\nDetails" {
		t.Fatalf("unexpected updated issue: %+v", updated)
	}

	// 4. add comment
	code, out, errOut = runCLI("--config", cfgPath, "--json", "jira", "comment", "PAY-101", "Verified locally")
	if code != 0 || errOut != "" || !strings.Contains(out, "Verified locally") {
		t.Fatalf("jira comment failed: %d %q %q", code, out, errOut)
	}

	// 5. list transitions & move by target status name ("QA") with --fields
	code, out, errOut = runCLI("--config", cfgPath, "--json", "jira", "transitions", "PAY-101")
	if code != 0 || errOut != "" || !strings.Contains(out, `"id": "31"`) {
		t.Fatalf("jira transitions failed: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"jira", "move", "PAY-101", "QA",
		"--fields", `{"resolution":{"name":"Done"}}`,
	)
	if code != 0 || errOut != "" {
		t.Fatalf("jira move failed: %d %q %q", code, out, errOut)
	}
	var moveResp client.JiraTransitionResult
	if err := json.Unmarshal([]byte(out), &moveResp); err != nil || !moveResp.OK || moveResp.Transition.ID != "31" {
		t.Fatalf("unexpected move response: %q (%v)", out, err)
	}

	// 6. get issue detail
	code, out, errOut = runCLI("--config", cfgPath, "jira", "issue", "PAY-101", "--comments")
	if code != 0 || errOut != "" || !strings.Contains(out, "Verified locally") || !strings.Contains(out, "QA") {
		t.Fatalf("jira issue failed: %d %q %q", code, out, errOut)
	}
}
