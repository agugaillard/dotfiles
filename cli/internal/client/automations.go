package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
)

var (
	ValidAutomationKinds  = []string{"prompt", "command", "http"}
	ValidSchedulePresets  = []string{"daily", "weekdays", "weekly", "monthly", "custom"}
	ValidScheduleWeekdays = []string{"mon", "tue", "wed", "thu", "fri", "sat", "sun"}
)

// AutomationSchedule matches the schedule object on /api/automations.
type AutomationSchedule struct {
	Preset     string `json:"preset"`
	Time       string `json:"time"`
	Weekday    string `json:"weekday"`
	DayOfMonth int    `json:"dayOfMonth"`
	Cron       string `json:"cron"`
}

// Automation matches entries returned by /api/automations.
type Automation struct {
	ID          int                `json:"id"`
	Name        string             `json:"name"`
	Description string             `json:"description"`
	Kind        string             `json:"kind"`
	Target      string             `json:"target"`
	Schedule    AutomationSchedule `json:"schedule"`
	Enabled     bool               `json:"enabled"`
	LastRunAt   *string            `json:"lastRunAt"`
	LastStatus  *string            `json:"lastStatus"`
	RunCount    int                `json:"runCount"`
	CreatedAt   string             `json:"createdAt"`
	UpdatedAt   string             `json:"updatedAt"`
}

// AutomationRun matches entries returned by /api/automations/:id/runs.
type AutomationRun struct {
	ID           int             `json:"id"`
	AutomationID int             `json:"automationId"`
	Trigger      string          `json:"trigger"`
	Status       string          `json:"status"`
	Output       string          `json:"output"`
	Error        *string         `json:"error"`
	Metadata     json.RawMessage `json:"metadata"`
	StartedAt    string          `json:"startedAt"`
	FinishedAt   *string         `json:"finishedAt"`
	DurationMs   *int            `json:"durationMs"`
}

// AutomationRunResponse matches POST /api/automations/:id/run.
type AutomationRunResponse struct {
	Automation Automation    `json:"automation"`
	Run        AutomationRun `json:"run"`
}

// CronGenerateResponse matches POST /api/automations/cron.
type CronGenerateResponse struct {
	Cron        string `json:"cron"`
	Explanation string `json:"explanation"`
}

// AutomationCreateInput is the payload for POST /api/automations.
type AutomationCreateInput struct {
	Name        string             `json:"name"`
	Description string             `json:"description,omitempty"`
	Kind        string             `json:"kind"`
	Target      string             `json:"target"`
	Schedule    AutomationSchedule `json:"schedule"`
	Enabled     *bool              `json:"enabled,omitempty"`
}

// AutomationUpdateInput is the payload for PATCH /api/automations/:id.
type AutomationUpdateInput struct {
	Name        *string             `json:"name,omitempty"`
	Description *string             `json:"description,omitempty"`
	Kind        *string             `json:"kind,omitempty"`
	Target      *string             `json:"target,omitempty"`
	Schedule    *AutomationSchedule `json:"schedule,omitempty"`
	Enabled     *bool               `json:"enabled,omitempty"`
}

// ValidateAutomationKind validates and normalizes an automation kind.
func ValidateAutomationKind(raw string) (string, error) {
	k := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidAutomationKinds {
		if k == valid {
			return k, nil
		}
	}
	return "", fmt.Errorf("invalid automation kind %q (valid: %s)", raw, strings.Join(ValidAutomationKinds, ", "))
}

// ValidateSchedulePreset validates and normalizes a schedule preset.
func ValidateSchedulePreset(raw string) (string, error) {
	p := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidSchedulePresets {
		if p == valid {
			return p, nil
		}
	}
	return "", fmt.Errorf("invalid schedule preset %q (valid: %s)", raw, strings.Join(ValidSchedulePresets, ", "))
}

// ValidateScheduleWeekday validates and normalizes a weekday string.
func ValidateScheduleWeekday(raw string) (string, error) {
	w := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidScheduleWeekdays {
		if w == valid {
			return w, nil
		}
	}
	return "", fmt.Errorf("invalid weekday %q (valid: %s)", raw, strings.Join(ValidScheduleWeekdays, ", "))
}

// ValidateScheduleTime validates HH:MM 24-hour time.
func ValidateScheduleTime(raw string) (string, error) {
	t := strings.TrimSpace(raw)
	if len(t) != 5 || t[2] != ':' {
		return "", fmt.Errorf("invalid time %q (expected HH:MM, e.g. 09:00)", raw)
	}
	hour, errH := strconv.Atoi(t[:2])
	min, errM := strconv.Atoi(t[3:])
	if errH != nil || errM != nil || hour < 0 || hour > 23 || min < 0 || min > 59 {
		return "", fmt.Errorf("invalid time %q (expected HH:MM, 00:00-23:59)", raw)
	}
	return t, nil
}

// ListAutomations queries GET /api/automations.
func (c *Client) ListAutomations(ctx context.Context) ([]Automation, error) {
	var list []Automation
	if err := c.DoJSON(ctx, http.MethodGet, "/api/automations", nil, &list); err != nil {
		return nil, err
	}
	return list, nil
}

// ResolveAutomation resolves an automation by numeric ID or case-insensitive name.
func (c *Client) ResolveAutomation(ctx context.Context, raw string) (*Automation, error) {
	target := strings.TrimSpace(raw)
	if target == "" {
		return nil, errors.New("automation id or name is required")
	}
	list, err := c.ListAutomations(ctx)
	if err != nil {
		return nil, err
	}
	if id, err := strconv.Atoi(target); err == nil && isDigits(target) {
		for i := range list {
			if list[i].ID == id {
				return &list[i], nil
			}
		}
		return nil, fmt.Errorf("automation id %d not found", id)
	}

	var matches []Automation
	for _, a := range list {
		if strings.EqualFold(a.Name, target) {
			matches = append(matches, a)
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
		return nil, fmt.Errorf("multiple automations match %q (ids: %s); specify the numeric ID", target, strings.Join(ids, ", "))
	}
	return nil, fmt.Errorf("automation %q not found", target)
}

// CreateAutomation creates an automation via POST /api/automations.
func (c *Client) CreateAutomation(ctx context.Context, input AutomationCreateInput) (Automation, error) {
	if strings.TrimSpace(input.Name) == "" {
		return Automation{}, errors.New("automation name is required")
	}
	k, err := ValidateAutomationKind(input.Kind)
	if err != nil {
		return Automation{}, err
	}
	input.Kind = k
	if strings.TrimSpace(input.Target) == "" {
		return Automation{}, errors.New("automation target is required")
	}
	if err := validateSchedule(&input.Schedule); err != nil {
		return Automation{}, err
	}
	var created Automation
	if err := c.DoJSON(ctx, http.MethodPost, "/api/automations", input, &created); err != nil {
		return Automation{}, err
	}
	return created, nil
}

// UpdateAutomation patches /api/automations/:id.
func (c *Client) UpdateAutomation(ctx context.Context, id int, input AutomationUpdateInput) (Automation, error) {
	if id < 1 {
		return Automation{}, errors.New("invalid automation id")
	}
	if input.Kind != nil {
		k, err := ValidateAutomationKind(*input.Kind)
		if err != nil {
			return Automation{}, err
		}
		input.Kind = &k
	}
	if input.Schedule != nil {
		if err := validateSchedule(input.Schedule); err != nil {
			return Automation{}, err
		}
	}
	var updated Automation
	path := fmt.Sprintf("/api/automations/%d", id)
	if err := c.DoJSON(ctx, http.MethodPatch, path, input, &updated); err != nil {
		return Automation{}, err
	}
	return updated, nil
}

// DeleteAutomation deletes /api/automations/:id.
func (c *Client) DeleteAutomation(ctx context.Context, id int) error {
	if id < 1 {
		return errors.New("invalid automation id")
	}
	path := fmt.Sprintf("/api/automations/%d", id)
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}

// ListAutomationRuns queries GET /api/automations/:id/runs.
func (c *Client) ListAutomationRuns(ctx context.Context, id int) ([]AutomationRun, error) {
	if id < 1 {
		return nil, errors.New("invalid automation id")
	}
	var runs []AutomationRun
	path := fmt.Sprintf("/api/automations/%d/runs", id)
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &runs); err != nil {
		return nil, err
	}
	return runs, nil
}

// RunAutomation triggers a manual run via POST /api/automations/:id/run.
func (c *Client) RunAutomation(ctx context.Context, id int, metadata json.RawMessage) (AutomationRunResponse, error) {
	if id < 1 {
		return AutomationRunResponse{}, errors.New("invalid automation id")
	}
	if len(metadata) > 0 && !json.Valid(metadata) {
		return AutomationRunResponse{}, errors.New("run metadata must be valid JSON")
	}
	var resp AutomationRunResponse
	path := fmt.Sprintf("/api/automations/%d/run", id)
	var body any
	if len(metadata) > 0 {
		body = map[string]json.RawMessage{"metadata": metadata}
	}
	if err := c.DoJSON(ctx, http.MethodPost, path, body, &resp); err != nil {
		return AutomationRunResponse{}, err
	}
	return resp, nil
}

// UpdateAutomationRunMetadata patches a run's JSON metadata via PATCH /api/automations/:id/runs/:runId.
func (c *Client) UpdateAutomationRunMetadata(ctx context.Context, automationID, runID int, metadata json.RawMessage) (AutomationRun, error) {
	if automationID < 1 {
		return AutomationRun{}, errors.New("invalid automation id")
	}
	if runID < 1 {
		return AutomationRun{}, errors.New("invalid run id")
	}
	if len(metadata) == 0 {
		metadata = json.RawMessage(`{}`)
	}
	if !json.Valid(metadata) {
		return AutomationRun{}, errors.New("run metadata must be valid JSON")
	}
	var updated AutomationRun
	path := fmt.Sprintf("/api/automations/%d/runs/%d", automationID, runID)
	body := map[string]json.RawMessage{"metadata": metadata}
	if err := c.DoJSON(ctx, http.MethodPatch, path, body, &updated); err != nil {
		return AutomationRun{}, err
	}
	return updated, nil
}

// GenerateCron converts a natural-language schedule into a 5-field cron via POST /api/automations/cron.
func (c *Client) GenerateCron(ctx context.Context, prompt string) (CronGenerateResponse, error) {
	trimmed := strings.TrimSpace(prompt)
	if trimmed == "" {
		return CronGenerateResponse{}, errors.New("schedule description is required")
	}
	var resp CronGenerateResponse
	if err := c.DoJSON(ctx, http.MethodPost, "/api/automations/cron", map[string]string{"prompt": trimmed}, &resp); err != nil {
		return CronGenerateResponse{}, err
	}
	return resp, nil
}

func validateSchedule(s *AutomationSchedule) error {
	p, err := ValidateSchedulePreset(s.Preset)
	if err != nil {
		return err
	}
	s.Preset = p
	if s.Time == "" {
		s.Time = "09:00"
	}
	t, err := ValidateScheduleTime(s.Time)
	if err != nil {
		return err
	}
	s.Time = t
	if s.Weekday == "" {
		s.Weekday = "mon"
	}
	w, err := ValidateScheduleWeekday(s.Weekday)
	if err != nil {
		return err
	}
	s.Weekday = w
	if s.DayOfMonth == 0 {
		s.DayOfMonth = 1
	}
	if s.DayOfMonth < 1 || s.DayOfMonth > 31 {
		return fmt.Errorf("dayOfMonth must be between 1 and 31 (got %d)", s.DayOfMonth)
	}
	if s.Preset == "custom" && strings.TrimSpace(s.Cron) == "" {
		return errors.New("cron expression is required when preset is custom")
	}
	return nil
}
