package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strconv"
	"strings"
)

// ValidTaskBlockKinds lists the card kinds accepted by the xj server.
var ValidTaskBlockKinds = []string{"sql", "aws", "http", "snippet", "markdown"}

// ServiceSummary holds the minimal fields needed to resolve a service by ID or name.
type ServiceSummary struct {
	ID          int    `json:"id"`
	Name        string `json:"name"`
	Environment string `json:"environment,omitempty"`
}

// TaskBlock represents a single card inside a task dashboard.
type TaskBlock struct {
	ID           string     `json:"id,omitempty"`
	Kind         string     `json:"kind"`
	Title        string     `json:"title,omitempty"`
	Language     string     `json:"language,omitempty"`
	Query        string     `json:"query,omitempty"`
	Content      string     `json:"content,omitempty"`
	Method       string     `json:"method,omitempty"`
	URL          string     `json:"url,omitempty"`
	Status       string     `json:"status,omitempty"`
	Columns      []string   `json:"columns,omitempty"`
	Rows         [][]string `json:"rows,omitempty"`
	Width        *int       `json:"width,omitempty"`
	Height       *int       `json:"height,omitempty"`
	Col          *int       `json:"col,omitempty"`
	Row          *int       `json:"row,omitempty"`
	RowsSpan     *int       `json:"rowsSpan,omitempty"`
	ConnectionID *int       `json:"connectionId,omitempty"`
	RequestBody  string     `json:"requestBody,omitempty"`
}

// TaskDashboard represents a named dashboard tab inside a task.
type TaskDashboard struct {
	ID     string      `json:"id,omitempty"`
	Name   string      `json:"name"`
	Blocks []TaskBlock `json:"blocks"`
}

// Task matches the JSON shape returned by /api/tasks.
type Task struct {
	ID          int             `json:"id"`
	Title       string          `json:"title"`
	Description string          `json:"description"`
	ServiceID   *int            `json:"serviceId"`
	Dashboards  []TaskDashboard `json:"dashboards"`
	JiraTickets []string        `json:"jiraTickets"`
	PRs         []string        `json:"prs"`
	CreatedAt   string          `json:"createdAt"`
	UpdatedAt   string          `json:"updatedAt"`
}

// TaskCreateInput is the payload for POST /api/tasks.
type TaskCreateInput struct {
	Title       string          `json:"title"`
	Description string          `json:"description,omitempty"`
	ServiceID   *int            `json:"serviceId,omitempty"`
	Dashboards  []TaskDashboard `json:"dashboards,omitempty"`
	Blocks      []TaskBlock     `json:"blocks,omitempty"`
	JiraTickets []string        `json:"jiraTickets,omitempty"`
	PRs         []string        `json:"prs,omitempty"`
}

// TaskUpdateInput is the payload for PATCH /api/tasks/:id.
// Nil fields are omitted so existing values remain unchanged.
type TaskUpdateInput struct {
	Title       *string         `json:"title,omitempty"`
	Description *string         `json:"description,omitempty"`
	ServiceID   *int            `json:"serviceId,omitempty"`
	Dashboards  []TaskDashboard `json:"dashboards,omitempty"`
	Blocks      []TaskBlock     `json:"blocks,omitempty"`
	JiraTickets *[]string       `json:"jiraTickets,omitempty"`
	PRs         *[]string       `json:"prs,omitempty"`
}

// ValidateTaskBlockKind validates and normalizes a card kind.
func ValidateTaskBlockKind(raw string) (string, error) {
	k := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidTaskBlockKinds {
		if k == valid {
			return k, nil
		}
	}
	return "", fmt.Errorf("invalid card kind %q (valid: %s)", raw, strings.Join(ValidTaskBlockKinds, ", "))
}

// ListServices queries GET /api/services.
func (c *Client) ListServices(ctx context.Context) ([]ServiceSummary, error) {
	var services []ServiceSummary
	if err := c.DoJSON(ctx, http.MethodGet, "/api/services", nil, &services); err != nil {
		return nil, err
	}
	return services, nil
}

// ResolveService resolves a service reference by numeric ID or case-insensitive name.
func (c *Client) ResolveService(ctx context.Context, raw string) (*ServiceSummary, error) {
	target := strings.TrimSpace(raw)
	if target == "" {
		return nil, errors.New("service id or name is required")
	}
	services, err := c.ListServices(ctx)
	if err != nil {
		return nil, err
	}

	if id, err := strconv.Atoi(target); err == nil && isDigits(target) {
		for i := range services {
			if services[i].ID == id {
				return &services[i], nil
			}
		}
		return nil, fmt.Errorf("service id %d not found (available: %s)", id, formatServices(services))
	}

	var matches []ServiceSummary
	for _, s := range services {
		if strings.EqualFold(s.Name, target) {
			matches = append(matches, s)
		}
	}
	if len(matches) == 1 {
		return &matches[0], nil
	}
	if len(matches) > 1 {
		return nil, fmt.Errorf("multiple services match %q; specify the numeric service ID instead (%s)", target, formatServices(matches))
	}
	return nil, fmt.Errorf("service %q not found (available: %s)", target, formatServices(services))
}

// ListTasks queries GET /api/tasks.
func (c *Client) ListTasks(ctx context.Context) ([]Task, error) {
	var tasks []Task
	if err := c.DoJSON(ctx, http.MethodGet, "/api/tasks", nil, &tasks); err != nil {
		return nil, err
	}
	return tasks, nil
}

// ResolveTask resolves a task by numeric ID or case-insensitive title via GET /api/tasks.
func (c *Client) ResolveTask(ctx context.Context, raw string) (*Task, error) {
	target := strings.TrimSpace(raw)
	if target == "" {
		return nil, errors.New("task id or title is required")
	}
	tasks, err := c.ListTasks(ctx)
	if err != nil {
		return nil, err
	}

	if id, err := strconv.Atoi(target); err == nil && isDigits(target) {
		for i := range tasks {
			if tasks[i].ID == id {
				return &tasks[i], nil
			}
		}
		return nil, fmt.Errorf("task id %d not found", id)
	}

	var matches []Task
	for _, t := range tasks {
		if strings.EqualFold(t.Title, target) {
			matches = append(matches, t)
		}
	}
	if len(matches) == 1 {
		return &matches[0], nil
	}
	if len(matches) > 1 {
		ids := make([]string, 0, len(matches))
		for _, m := range matches {
			ids = append(ids, strconv.Itoa(m.ID))
		}
		return nil, fmt.Errorf("multiple tasks match %q (ids: %s); specify the numeric task ID", target, strings.Join(ids, ", "))
	}
	return nil, fmt.Errorf("task %q not found", target)
}

// CreateTask creates a new task via POST /api/tasks.
func (c *Client) CreateTask(ctx context.Context, input TaskCreateInput) (Task, error) {
	if strings.TrimSpace(input.Title) == "" {
		return Task{}, errors.New("task title is required")
	}
	var created Task
	if err := c.DoJSON(ctx, http.MethodPost, "/api/tasks", input, &created); err != nil {
		return Task{}, err
	}
	return created, nil
}

// UpdateTask updates a task via PATCH /api/tasks/:id.
func (c *Client) UpdateTask(ctx context.Context, id int, input TaskUpdateInput) (Task, error) {
	if id < 1 {
		return Task{}, errors.New("invalid task id")
	}
	var updated Task
	path := fmt.Sprintf("/api/tasks/%d", id)
	if err := c.DoJSON(ctx, http.MethodPatch, path, input, &updated); err != nil {
		return Task{}, err
	}
	return updated, nil
}

// DeleteTask deletes a task via DELETE /api/tasks/:id.
func (c *Client) DeleteTask(ctx context.Context, id int) error {
	if id < 1 {
		return errors.New("invalid task id")
	}
	path := fmt.Sprintf("/api/tasks/%d", id)
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}

// RunTaskBlock executes a sql, http, or snippet card via POST /api/tasks/:id/blocks/:blockId/run.
func (c *Client) RunTaskBlock(ctx context.Context, taskID int, blockID string) (json.RawMessage, error) {
	if taskID < 1 {
		return nil, errors.New("invalid task id")
	}
	if strings.TrimSpace(blockID) == "" {
		return nil, errors.New("card id is required")
	}
	var result json.RawMessage
	path := fmt.Sprintf("/api/tasks/%d/blocks/%s/run", taskID, url.PathEscape(blockID))
	if err := c.DoJSON(ctx, http.MethodPost, path, nil, &result); err != nil {
		return nil, err
	}
	return result, nil
}

func formatServices(services []ServiceSummary) string {
	if len(services) == 0 {
		return "none"
	}
	parts := make([]string, 0, len(services))
	for _, s := range services {
		parts = append(parts, fmt.Sprintf("%d:%s", s.ID, s.Name))
	}
	return strings.Join(parts, ", ")
}
