package client

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"
)

const ProfileHeader = "X-XJ-Profile"

// HealthResponse matches GET /api/health.
type HealthResponse struct {
	OK            bool   `json:"ok"`
	Name          string `json:"name"`
	UptimeSeconds int    `json:"uptimeSeconds"`
	Node          string `json:"node"`
}

// Profile matches entries returned by GET /api/settings/profiles.
type Profile struct {
	ID     int     `json:"id"`
	Name   string  `json:"name"`
	Color  *string `json:"color"`
	IsWork bool    `json:"isWork"`
}

// ProfileUpdateInput specifies fields to update on a profile.
// Nil fields are omitted and kept unchanged on the server.
type ProfileUpdateInput struct {
	Name   *string `json:"name,omitempty"`
	Color  *string `json:"color,omitempty"`
	IsWork *bool   `json:"isWork,omitempty"`
}

// ValidateProfileColor validates an optional #rrggbb color value or "mono".
// An empty string is valid and represents clearing the color.
func ValidateProfileColor(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", nil
	}
	lower := strings.ToLower(trimmed)
	if lower == "mono" {
		return "mono", nil
	}
	if len(trimmed) != 7 || trimmed[0] != '#' {
		return "", fmt.Errorf("profile color must be a #rrggbb value or 'mono' (got %q)", raw)
	}
	for _, r := range trimmed[1:] {
		isDigit := r >= '0' && r <= '9'
		isLower := r >= 'a' && r <= 'f'
		isUpper := r >= 'A' && r <= 'F'
		if !isDigit && !isLower && !isUpper {
			return "", fmt.Errorf("profile color must be a #rrggbb value or 'mono' (got %q)", raw)
		}
	}
	return lower, nil
}

// APIError represents an HTTP error response from the xj backend.
type APIError struct {
	StatusCode int
	Message    string
	Method     string
	Path       string
}

func (e *APIError) Error() string {
	if e.Message != "" {
		return fmt.Sprintf("%s %s failed (%d): %s", e.Method, e.Path, e.StatusCode, e.Message)
	}
	return fmt.Sprintf("%s %s failed (%d)", e.Method, e.Path, e.StatusCode)
}

// Client is an HTTP client for the xj dashboard API.
type Client struct {
	baseURL    string
	profile    string
	httpClient *http.Client

	mu                sync.Mutex
	resolvedProfileID string
	profileResolved   bool
}

// New creates an xj API client targeting baseURL with an optional profile (ID or name).
func New(baseURL, profile string, timeout time.Duration) *Client {
	if timeout <= 0 {
		timeout = 30 * time.Second
	}
	return &Client{
		baseURL: strings.TrimRight(baseURL, "/"),
		profile: strings.TrimSpace(profile),
		httpClient: &http.Client{
			Timeout: timeout,
		},
	}
}

// BaseURL returns the normalized base URL configured on the client.
func (c *Client) BaseURL() string {
	return c.baseURL
}

// Health queries GET /api/health to verify the backend is reachable.
func (c *Client) Health(ctx context.Context) (HealthResponse, error) {
	var resp HealthResponse
	if err := c.doJSON(ctx, http.MethodGet, "/api/health", nil, &resp, false); err != nil {
		return HealthResponse{}, err
	}
	return resp, nil
}

// ListProfiles queries GET /api/settings/profiles.
func (c *Client) ListProfiles(ctx context.Context) ([]Profile, error) {
	var profiles []Profile
	if err := c.doJSON(ctx, http.MethodGet, "/api/settings/profiles", nil, &profiles, false); err != nil {
		return nil, err
	}
	return profiles, nil
}

// CreateProfile creates a new dashboard profile via POST /api/settings/profiles.
// If color is non-empty, it is validated upfront and applied via PUT /api/settings/profiles/:id.
func (c *Client) CreateProfile(ctx context.Context, name, color string, isWork ...bool) (Profile, error) {
	trimmedName := strings.TrimSpace(name)
	if trimmedName == "" {
		return Profile{}, errors.New("profile name is required")
	}
	normalizedColor, err := ValidateProfileColor(color)
	if err != nil {
		return Profile{}, err
	}

	var created Profile
	req := map[string]any{"name": trimmedName}
	if len(isWork) > 0 && isWork[0] {
		req["isWork"] = true
	}
	if err := c.doJSON(ctx, http.MethodPost, "/api/settings/profiles", req, &created, false); err != nil {
		return Profile{}, err
	}

	if normalizedColor != "" {
		updated, err := c.UpdateProfile(ctx, created.ID, ProfileUpdateInput{Color: &normalizedColor})
		if err != nil {
			return created, fmt.Errorf("profile %q (id=%d) was created, but setting color failed: %w", created.Name, created.ID, err)
		}
		return updated, nil
	}
	return created, nil
}

// UpdateProfile updates a dashboard profile's name and/or color via PUT /api/settings/profiles/:id.
func (c *Client) UpdateProfile(ctx context.Context, id int, input ProfileUpdateInput) (Profile, error) {
	if id < 1 {
		return Profile{}, errors.New("invalid profile id")
	}
	if input.Color != nil {
		normalized, err := ValidateProfileColor(*input.Color)
		if err != nil {
			return Profile{}, err
		}
		input.Color = &normalized
	}
	if input.Name != nil {
		trimmed := strings.TrimSpace(*input.Name)
		if trimmed == "" {
			return Profile{}, errors.New("profile name cannot be empty")
		}
		input.Name = &trimmed
	}

	var updated Profile
	path := fmt.Sprintf("/api/settings/profiles/%d", id)
	if err := c.doJSON(ctx, http.MethodPut, path, input, &updated, false); err != nil {
		return Profile{}, err
	}
	return updated, nil
}

// DeleteProfile deletes a dashboard profile via DELETE /api/settings/profiles/:id.
func (c *Client) DeleteProfile(ctx context.Context, id int) error {
	if id < 1 {
		return errors.New("invalid profile id")
	}
	path := fmt.Sprintf("/api/settings/profiles/%d", id)
	return c.doJSON(ctx, http.MethodDelete, path, nil, nil, false)
}

// ExportProfile returns the raw JSON export payload from GET /api/settings/profiles/:id/export.
func (c *Client) ExportProfile(ctx context.Context, id int) (json.RawMessage, error) {
	if id < 1 {
		return nil, errors.New("invalid profile id")
	}
	var payload json.RawMessage
	path := fmt.Sprintf("/api/settings/profiles/%d/export", id)
	if err := c.doJSON(ctx, http.MethodGet, path, nil, &payload, false); err != nil {
		return nil, err
	}
	return payload, nil
}

// ImportProfile imports a profile export JSON via POST /api/settings/profiles/import.
func (c *Client) ImportProfile(ctx context.Context, payload json.RawMessage) (Profile, error) {
	if !json.Valid(payload) {
		return Profile{}, errors.New("invalid profile import JSON")
	}
	var created Profile
	if err := c.doJSON(ctx, http.MethodPost, "/api/settings/profiles/import", payload, &created, false); err != nil {
		return Profile{}, err
	}
	return created, nil
}

// ResolveProfile matches raw (an empty string, numeric ID, or case-insensitive profile name)
// against the profiles returned by the server.
func (c *Client) ResolveProfile(ctx context.Context, raw string) (*Profile, []Profile, error) {
	profiles, err := c.ListProfiles(ctx)
	if err != nil {
		return nil, nil, err
	}
	if len(profiles) == 0 {
		return nil, profiles, errors.New("server returned no profiles")
	}

	target := strings.TrimSpace(raw)
	if target == "" {
		for i := range profiles {
			if profiles[i].ID == 1 {
				return &profiles[i], profiles, nil
			}
		}
		return &profiles[0], profiles, nil
	}

	if id, err := strconv.Atoi(target); err == nil && isDigits(target) {
		for i := range profiles {
			if profiles[i].ID == id {
				return &profiles[i], profiles, nil
			}
		}
		return nil, profiles, fmt.Errorf("profile id %d not found (available: %s)", id, formatProfiles(profiles))
	}

	for i := range profiles {
		if strings.EqualFold(profiles[i].Name, target) {
			return &profiles[i], profiles, nil
		}
	}
	return nil, profiles, fmt.Errorf("profile %q not found (available: %s)", target, formatProfiles(profiles))
}

// DoJSON sends a profile-scoped JSON request to the xj API.
func (c *Client) DoJSON(ctx context.Context, method, path string, reqBody, respBody any) error {
	return c.doJSON(ctx, method, path, reqBody, respBody, true)
}

func (c *Client) doJSON(ctx context.Context, method, path string, reqBody, respBody any, withProfile bool) error {
	var bodyReader io.Reader
	if reqBody != nil {
		data, err := json.Marshal(reqBody)
		if err != nil {
			return fmt.Errorf("encode request body: %w", err)
		}
		bodyReader = bytes.NewReader(data)
	}

	endpoint := c.baseURL + path
	req, err := http.NewRequestWithContext(ctx, method, endpoint, bodyReader)
	if err != nil {
		return fmt.Errorf("build request %s %s: %w", method, path, err)
	}
	req.Header.Set("Accept", "application/json")
	if reqBody != nil {
		req.Header.Set("Content-Type", "application/json")
	}

	if withProfile {
		profileID, err := c.resolveProfileHeader(ctx)
		if err != nil {
			return err
		}
		if profileID != "" {
			req.Header.Set(ProfileHeader, profileID)
		}
	}

	resp, err := c.httpClient.Do(req)
	if err != nil {
		return fmt.Errorf("request %s %s: %w", method, endpoint, err)
	}
	defer resp.Body.Close()

	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return fmt.Errorf("read response %s %s: %w", method, path, err)
	}

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		msg := extractErrorMessage(body)
		return &APIError{
			StatusCode: resp.StatusCode,
			Message:    msg,
			Method:     method,
			Path:       path,
		}
	}

	if respBody == nil || len(bytes.TrimSpace(body)) == 0 {
		return nil
	}
	if err := json.Unmarshal(body, respBody); err != nil {
		return fmt.Errorf("decode response %s %s: %w", method, path, err)
	}
	return nil
}

func (c *Client) resolveProfileHeader(ctx context.Context) (string, error) {
	if c.profile == "" {
		return "", nil
	}
	if isDigits(c.profile) {
		return c.profile, nil
	}

	c.mu.Lock()
	if c.profileResolved {
		id := c.resolvedProfileID
		c.mu.Unlock()
		return id, nil
	}
	c.mu.Unlock()

	profile, _, err := c.ResolveProfile(ctx, c.profile)
	if err != nil {
		return "", err
	}
	id := strconv.Itoa(profile.ID)

	c.mu.Lock()
	c.resolvedProfileID = id
	c.profileResolved = true
	c.mu.Unlock()
	return id, nil
}

func extractErrorMessage(body []byte) string {
	var payload struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal(body, &payload); err == nil && strings.TrimSpace(payload.Error) != "" {
		return strings.TrimSpace(payload.Error)
	}
	return strings.TrimSpace(string(body))
}

func isDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}

func formatProfiles(profiles []Profile) string {
	parts := make([]string, 0, len(profiles))
	for _, p := range profiles {
		parts = append(parts, fmt.Sprintf("%d:%s", p.ID, p.Name))
	}
	return strings.Join(parts, ", ")
}
