package client

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestJiraClient(t *testing.T) {
	var lastAccount string
	var includeClosedQuery string
	var patchedBody map[string]any
	var transitionBody map[string]any

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		lastAccount = r.URL.Query().Get("account")
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/jira/status":
			base := "https://acme.atlassian.net"
			name := "Alice"
			_ = json.NewEncoder(w).Encode(JiraStatus{
				Configured: true,
				Reachable:  true,
				Name:       &name,
				BaseURL:    &base,
				Projects:   []string{"PAY"},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/jira/overview":
			includeClosedQuery = r.URL.Query().Get("includeClosed")
			_ = json.NewEncoder(w).Encode(JiraOverview{
				Assigned: []JiraIssue{{Key: "PAY-1", Summary: "Fix retry", Status: "In Progress", Project: "PAY"}},
				Reported: []JiraIssue{},
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/jira/issues/PAY-1":
			_ = json.NewEncoder(w).Encode(JiraIssueDetail{
				JiraIssue:   JiraIssue{Key: "PAY-1", Summary: "Fix retry", Status: "In Progress"},
				Description: "Details here",
			})
		case r.Method == http.MethodPatch && r.URL.Path == "/api/jira/issues/PAY-1":
			_ = json.NewDecoder(r.Body).Decode(&patchedBody)
			_ = json.NewEncoder(w).Encode(JiraIssueDetail{
				JiraIssue: JiraIssue{Key: "PAY-1", Summary: "Fix retry", Status: "In Progress"},
				Estimate:  5,
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/jira/issues/PAY-1/comments":
			var body struct {
				Body string `json:"body"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			_ = json.NewEncoder(w).Encode(JiraComment{ID: "c1", Author: "Alice", Body: body.Body})
		case r.Method == http.MethodGet && r.URL.Path == "/api/jira/issues/PAY-1/transitions":
			tr := JiraTransition{ID: "31", Name: "Start QA"}
			tr.To.Name = "QA"
			_ = json.NewEncoder(w).Encode(JiraTransitions{Key: "PAY-1", Transitions: []JiraTransition{tr}})
		case r.Method == http.MethodPost && r.URL.Path == "/api/jira/issues/PAY-1/transitions":
			_ = json.NewDecoder(r.Body).Decode(&transitionBody)
			tr := JiraTransition{ID: "31", Name: "Start QA"}
			tr.To.Name = "QA"
			_ = json.NewEncoder(w).Encode(JiraTransitionResult{OK: true, Key: "PAY-1", Transition: tr})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "", 5*time.Second)
	ctx := context.Background()
	accID := 4

	st, err := c.GetJiraStatus(ctx, &accID)
	if err != nil || !st.Reachable || lastAccount != "4" {
		t.Fatalf("GetJiraStatus() = (%+v, %v, account=%q)", st, err, lastAccount)
	}

	ov, err := c.GetJiraOverview(ctx, &accID, true)
	if err != nil || len(ov.Assigned) != 1 || includeClosedQuery != "1" {
		t.Fatalf("GetJiraOverview() = (%+v, %v, includeClosed=%q)", ov, err, includeClosedQuery)
	}

	detail, err := c.GetJiraIssue(ctx, "pay-1", &accID)
	if err != nil || detail.Key != "PAY-1" || detail.Description != "Details here" {
		t.Fatalf("GetJiraIssue() = (%+v, %v)", detail, err)
	}

	updated, err := c.UpdateJiraIssue(ctx, "PAY-1", map[string]any{"estimate": 5, "assigneeId": nil}, &accID)
	if err != nil || updated.Key != "PAY-1" {
		t.Fatalf("UpdateJiraIssue() = (%+v, %v)", updated, err)
	}
	if _, hasAssignee := patchedBody["assigneeId"]; !hasAssignee {
		t.Fatalf("expected explicit null assigneeId in patch, got %+v", patchedBody)
	}

	comment, err := c.AddJiraComment(ctx, "PAY-1", "Looks good", &accID)
	if err != nil || comment.ID != "c1" || comment.Body != "Looks good" {
		t.Fatalf("AddJiraComment() = (%+v, %v)", comment, err)
	}

	trs, err := c.GetJiraTransitions(ctx, "PAY-1", &accID)
	if err != nil || len(trs.Transitions) != 1 || trs.Transitions[0].ID != "31" {
		t.Fatalf("GetJiraTransitions() = (%+v, %v)", trs, err)
	}

	moved, err := c.TransitionJiraIssue(ctx, "PAY-1", "31", map[string]any{"resolution": map[string]string{"name": "Done"}}, &accID)
	if err != nil || !moved.OK || transitionBody["transitionId"] != "31" {
		t.Fatalf("TransitionJiraIssue() = (%+v, %v, body=%+v)", moved, err, transitionBody)
	}
}
