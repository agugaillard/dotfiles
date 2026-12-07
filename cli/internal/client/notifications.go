package client

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

// ValidNotificationScopes lists the scopes accepted by /api/notifications.
var ValidNotificationScopes = []string{"profile", "global"}

// ValidNotificationTones lists the tones accepted by /api/notifications.
var ValidNotificationTones = []string{"info", "ok", "warn", "danger"}

// LocalizedText holds English and Spanish text for a notification field.
// It unmarshals from either a plain JSON string or an {"en","es"} object.
type LocalizedText struct {
	EN string `json:"en"`
	ES string `json:"es"`
}

func (l *LocalizedText) UnmarshalJSON(data []byte) error {
	var plain string
	if err := json.Unmarshal(data, &plain); err == nil {
		trimmed := strings.TrimSpace(plain)
		l.EN = trimmed
		l.ES = trimmed
		return nil
	}
	var obj struct {
		EN string `json:"en"`
		ES string `json:"es"`
	}
	if err := json.Unmarshal(data, &obj); err != nil {
		return err
	}
	l.EN = strings.TrimSpace(obj.EN)
	l.ES = strings.TrimSpace(obj.ES)
	if l.EN == "" && l.ES != "" {
		l.EN = l.ES
	}
	if l.ES == "" && l.EN != "" {
		l.ES = l.EN
	}
	return nil
}

// IsEmpty returns true when both EN and ES strings are blank.
func (l LocalizedText) IsEmpty() bool {
	return strings.TrimSpace(l.EN) == "" && strings.TrimSpace(l.ES) == ""
}

// Notification matches entries returned by /api/notifications.
type Notification struct {
	ID        string        `json:"id"`
	Scope     string        `json:"scope"`
	Source    LocalizedText `json:"source"`
	Tone      string        `json:"tone"`
	Icon      string        `json:"icon"`
	Title     LocalizedText `json:"title"`
	Body      LocalizedText `json:"body"`
	Href      string        `json:"href"`
	CreatedAt string        `json:"createdAt"`
	Read      bool          `json:"read"`
}

// NotificationCreateInput is the payload for POST /api/notifications.
type NotificationCreateInput struct {
	Scope  string         `json:"scope,omitempty"`
	Source *LocalizedText `json:"source,omitempty"`
	Tone   string         `json:"tone,omitempty"`
	Icon   string         `json:"icon,omitempty"`
	Title  LocalizedText  `json:"title"`
	Body   *LocalizedText `json:"body,omitempty"`
	Href   string         `json:"href,omitempty"`
	Read   bool           `json:"read,omitempty"`
}

// ValidateNotificationScope validates and normalizes a notification scope.
func ValidateNotificationScope(raw string) (string, error) {
	s := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidNotificationScopes {
		if s == valid {
			return s, nil
		}
	}
	return "", fmt.Errorf("invalid notification scope %q (valid: %s)", raw, strings.Join(ValidNotificationScopes, ", "))
}

// ValidateNotificationTone validates and normalizes a notification tone.
func ValidateNotificationTone(raw string) (string, error) {
	t := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidNotificationTones {
		if t == valid {
			return t, nil
		}
	}
	return "", fmt.Errorf("invalid notification tone %q (valid: %s)", raw, strings.Join(ValidNotificationTones, ", "))
}

// ListNotifications queries GET /api/notifications.
func (c *Client) ListNotifications(ctx context.Context) ([]Notification, error) {
	var items []Notification
	if err := c.DoJSON(ctx, http.MethodGet, "/api/notifications", nil, &items); err != nil {
		return nil, err
	}
	return items, nil
}

// CreateNotification creates a notification via POST /api/notifications.
func (c *Client) CreateNotification(ctx context.Context, input NotificationCreateInput) (Notification, error) {
	if input.Title.IsEmpty() {
		return Notification{}, errors.New("notification title is required")
	}
	if input.Scope != "" {
		s, err := ValidateNotificationScope(input.Scope)
		if err != nil {
			return Notification{}, err
		}
		input.Scope = s
	}
	if input.Tone != "" {
		t, err := ValidateNotificationTone(input.Tone)
		if err != nil {
			return Notification{}, err
		}
		input.Tone = t
	}
	if input.Href != "" && !strings.HasPrefix(input.Href, "/") {
		return Notification{}, errors.New("notification href must start with \"/\"")
	}

	var created Notification
	if err := c.DoJSON(ctx, http.MethodPost, "/api/notifications", input, &created); err != nil {
		return Notification{}, err
	}
	return created, nil
}

// SetNotificationRead marks a notification as read or unread via PATCH /api/notifications/:id.
func (c *Client) SetNotificationRead(ctx context.Context, id string, read bool) error {
	trimmed := strings.TrimSpace(id)
	if trimmed == "" {
		return errors.New("notification id is required")
	}
	path := fmt.Sprintf("/api/notifications/%s", url.PathEscape(trimmed))
	return c.DoJSON(ctx, http.MethodPatch, path, map[string]bool{"read": read}, nil)
}

// MarkAllNotificationsRead marks all visible notifications as read via POST /api/notifications/read-all.
func (c *Client) MarkAllNotificationsRead(ctx context.Context) error {
	return c.DoJSON(ctx, http.MethodPost, "/api/notifications/read-all", nil, nil)
}

// DismissNotification dismisses a notification via DELETE /api/notifications/:id.
func (c *Client) DismissNotification(ctx context.Context, id string) error {
	trimmed := strings.TrimSpace(id)
	if trimmed == "" {
		return errors.New("notification id is required")
	}
	path := fmt.Sprintf("/api/notifications/%s", url.PathEscape(trimmed))
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}

// ResetNotifications resets notification read/dismiss state via POST /api/notifications/reset.
func (c *Client) ResetNotifications(ctx context.Context) error {
	return c.DoJSON(ctx, http.MethodPost, "/api/notifications/reset", nil, nil)
}
