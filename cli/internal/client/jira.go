package client

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// JiraStatus matches GET /api/jira/status.
type JiraStatus struct {
	Configured bool     `json:"configured"`
	Reachable  bool     `json:"reachable"`
	Name       *string  `json:"name"`
	Email      *string  `json:"email"`
	AccountID  *string  `json:"accountId"`
	BaseURL    *string  `json:"baseUrl"`
	Auth       *string  `json:"auth"`
	Projects   []string `json:"projects"`
	Error      string   `json:"error,omitempty"`
}

// JiraPullRequest matches pull request links attached to a Jira issue.
type JiraPullRequest struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	URL    string `json:"url"`
	Status string `json:"status"`
	Repo   string `json:"repo,omitempty"`
	Number int    `json:"number,omitempty"`
}

// JiraIssue matches issue summaries in GET /api/jira/overview.
type JiraIssue struct {
	Key            string            `json:"key"`
	Summary        string            `json:"summary"`
	Status         string            `json:"status"`
	StatusCategory string            `json:"statusCategory"`
	Priority       string            `json:"priority"`
	Type           string            `json:"type"`
	Project        string            `json:"project"`
	Assignee       string            `json:"assignee"`
	Reporter       string            `json:"reporter"`
	Updated        string            `json:"updated"`
	Created        string            `json:"created"`
	Due            *string           `json:"due"`
	URL            string            `json:"url"`
	PullRequests   []JiraPullRequest `json:"pullRequests,omitempty"`
}

// JiraOverview matches GET /api/jira/overview.
type JiraOverview struct {
	Assigned []JiraIssue `json:"assigned"`
	Reported []JiraIssue `json:"reported"`
	Errors   struct {
		Assigned string `json:"assigned,omitempty"`
		Reported string `json:"reported,omitempty"`
	} `json:"errors"`
}

// JiraTransitionField matches a required or optional field on a Jira transition.
type JiraTransitionField struct {
	ID            string `json:"id"`
	Name          string `json:"name"`
	Required      bool   `json:"required"`
	Type          string `json:"type"`
	AllowedValues []struct {
		ID   string `json:"id"`
		Name string `json:"name"`
	} `json:"allowedValues,omitempty"`
}

// JiraTransition matches an entry in GET /api/jira/issues/:key/transitions.
type JiraTransition struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	To   struct {
		Name     string `json:"name"`
		Category string `json:"category"`
	} `json:"to"`
	Fields []JiraTransitionField `json:"fields"`
}

// JiraTransitions matches GET /api/jira/issues/:key/transitions.
type JiraTransitions struct {
	Key         string           `json:"key"`
	Transitions []JiraTransition `json:"transitions"`
}

// JiraTransitionResult matches POST /api/jira/issues/:key/transitions.
type JiraTransitionResult struct {
	OK         bool           `json:"ok"`
	Key        string         `json:"key"`
	Transition JiraTransition `json:"transition"`
}

// JiraComment matches Jira issue comments.
type JiraComment struct {
	ID      string `json:"id"`
	Author  string `json:"author"`
	Body    string `json:"body"`
	Created string `json:"created"`
	Updated string `json:"updated"`
}

// JiraSprintOption matches sprint options on JiraIssueDetail.
type JiraSprintOption struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	State *string `json:"state"`
}

// JiraUserOption matches assignee options on JiraIssueDetail.
type JiraUserOption struct {
	ID    string  `json:"id"`
	Name  string  `json:"name"`
	Email *string `json:"email"`
}

// JiraIssueDetail matches GET /api/jira/issues/:key and PATCH /api/jira/issues/:key.
type JiraIssueDetail struct {
	JiraIssue
	Description   string             `json:"description"`
	Estimate      any                `json:"estimate"`
	EstimateKind  *string            `json:"estimateKind"`
	EstimateField *string            `json:"estimateField"`
	Sprint        *JiraSprintOption  `json:"sprint"`
	SprintField   *string            `json:"sprintField"`
	AssigneeID    *string            `json:"assigneeId"`
	AssigneeField string             `json:"assigneeField"`
	Comments      []JiraComment      `json:"comments"`
	Sprints       []JiraSprintOption `json:"sprints"`
	Assignees     []JiraUserOption   `json:"assignees"`
	Editable      struct {
		Estimate bool `json:"estimate"`
		Sprint   bool `json:"sprint"`
		Assignee bool `json:"assignee"`
	} `json:"editable"`
}

func jiraQuery(accountID *int, extra url.Values) string {
	q := url.Values{}
	for k, vals := range extra {
		for _, v := range vals {
			q.Add(k, v)
		}
	}
	if accountID != nil && *accountID > 0 {
		q.Set("account", strconv.Itoa(*accountID))
	}
	encoded := q.Encode()
	if encoded == "" {
		return ""
	}
	return "?" + encoded
}

func normalizeJiraKey(raw string) (string, error) {
	key := strings.ToUpper(strings.TrimSpace(raw))
	if key == "" {
		return "", errors.New("Jira issue key is required (e.g. PROJ-123)")
	}
	return key, nil
}

// GetJiraStatus queries GET /api/jira/status.
func (c *Client) GetJiraStatus(ctx context.Context, accountID *int) (JiraStatus, error) {
	var status JiraStatus
	path := "/api/jira/status" + jiraQuery(accountID, nil)
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &status); err != nil {
		return JiraStatus{}, err
	}
	return status, nil
}

// GetJiraOverview queries GET /api/jira/overview.
func (c *Client) GetJiraOverview(ctx context.Context, accountID *int, includeClosed bool) (JiraOverview, error) {
	extra := url.Values{}
	if includeClosed {
		extra.Set("includeClosed", "1")
	}
	var overview JiraOverview
	path := "/api/jira/overview" + jiraQuery(accountID, extra)
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &overview); err != nil {
		return JiraOverview{}, err
	}
	return overview, nil
}

// GetJiraIssue queries GET /api/jira/issues/:key.
func (c *Client) GetJiraIssue(ctx context.Context, key string, accountID *int) (JiraIssueDetail, error) {
	k, err := normalizeJiraKey(key)
	if err != nil {
		return JiraIssueDetail{}, err
	}
	var detail JiraIssueDetail
	path := fmt.Sprintf("/api/jira/issues/%s%s", url.PathEscape(k), jiraQuery(accountID, nil))
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &detail); err != nil {
		return JiraIssueDetail{}, err
	}
	return detail, nil
}

// UpdateJiraIssue patches /api/jira/issues/:key with only the fields present in patch.
func (c *Client) UpdateJiraIssue(ctx context.Context, key string, patch map[string]any, accountID *int) (JiraIssueDetail, error) {
	k, err := normalizeJiraKey(key)
	if err != nil {
		return JiraIssueDetail{}, err
	}
	if len(patch) == 0 {
		return JiraIssueDetail{}, errors.New("at least one field is required to update a Jira issue")
	}
	var detail JiraIssueDetail
	path := fmt.Sprintf("/api/jira/issues/%s%s", url.PathEscape(k), jiraQuery(accountID, nil))
	if err := c.DoJSON(ctx, http.MethodPatch, path, patch, &detail); err != nil {
		return JiraIssueDetail{}, err
	}
	return detail, nil
}

// AddJiraComment posts a comment via POST /api/jira/issues/:key/comments.
func (c *Client) AddJiraComment(ctx context.Context, key, body string, accountID *int) (JiraComment, error) {
	k, err := normalizeJiraKey(key)
	if err != nil {
		return JiraComment{}, err
	}
	trimmed := strings.TrimSpace(body)
	if trimmed == "" {
		return JiraComment{}, errors.New("comment body cannot be empty")
	}
	var comment JiraComment
	path := fmt.Sprintf("/api/jira/issues/%s/comments%s", url.PathEscape(k), jiraQuery(accountID, nil))
	if err := c.DoJSON(ctx, http.MethodPost, path, map[string]string{"body": trimmed}, &comment); err != nil {
		return JiraComment{}, err
	}
	return comment, nil
}

// GetJiraTransitions queries GET /api/jira/issues/:key/transitions.
func (c *Client) GetJiraTransitions(ctx context.Context, key string, accountID *int) (JiraTransitions, error) {
	k, err := normalizeJiraKey(key)
	if err != nil {
		return JiraTransitions{}, err
	}
	var transitions JiraTransitions
	path := fmt.Sprintf("/api/jira/issues/%s/transitions%s", url.PathEscape(k), jiraQuery(accountID, nil))
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &transitions); err != nil {
		return JiraTransitions{}, err
	}
	return transitions, nil
}

// TransitionJiraIssue moves an issue via POST /api/jira/issues/:key/transitions.
func (c *Client) TransitionJiraIssue(ctx context.Context, key, transitionID string, fields map[string]any, accountID *int) (JiraTransitionResult, error) {
	k, err := normalizeJiraKey(key)
	if err != nil {
		return JiraTransitionResult{}, err
	}
	tid := strings.TrimSpace(transitionID)
	if tid == "" {
		return JiraTransitionResult{}, errors.New("transition id is required")
	}
	payload := map[string]any{"transitionId": tid}
	if len(fields) > 0 {
		payload["fields"] = fields
	}
	var result JiraTransitionResult
	path := fmt.Sprintf("/api/jira/issues/%s/transitions%s", url.PathEscape(k), jiraQuery(accountID, nil))
	if err := c.DoJSON(ctx, http.MethodPost, path, payload, &result); err != nil {
		return JiraTransitionResult{}, err
	}
	return result, nil
}
