package client

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestNotificationsClient(t *testing.T) {
	var created Notification
	var readVal bool
	readAllCalled := false
	dismissed := false
	resetCalled := false

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/notifications":
			var in NotificationCreateInput
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
				w.WriteHeader(http.StatusBadRequest)
				return
			}
			src := LocalizedText{}
			if in.Source != nil {
				src = *in.Source
			}
			body := LocalizedText{}
			if in.Body != nil {
				body = *in.Body
			}
			created = Notification{
				ID:        "42",
				Scope:     in.Scope,
				Source:    src,
				Tone:      in.Tone,
				Icon:      in.Icon,
				Title:     in.Title,
				Body:      body,
				Href:      in.Href,
				CreatedAt: "2026-12-07T17:40:00.000Z",
				Read:      in.Read,
			}
			_ = json.NewEncoder(w).Encode(created)
		case r.Method == http.MethodGet && r.URL.Path == "/api/notifications":
			_ = json.NewEncoder(w).Encode([]Notification{created})
		case r.Method == http.MethodPatch && r.URL.Path == "/api/notifications/42":
			var body struct {
				Read bool `json:"read"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			readVal = body.Read
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		case r.Method == http.MethodPost && r.URL.Path == "/api/notifications/read-all":
			readAllCalled = true
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		case r.Method == http.MethodDelete && r.URL.Path == "/api/notifications/42":
			dismissed = true
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		case r.Method == http.MethodPost && r.URL.Path == "/api/notifications/reset":
			resetCalled = true
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "", 5*time.Second)
	ctx := context.Background()

	// Validation checks before network calls
	if _, err := c.CreateNotification(ctx, NotificationCreateInput{}); err == nil {
		t.Fatal("expected error for missing title")
	}
	if _, err := c.CreateNotification(ctx, NotificationCreateInput{
		Title: LocalizedText{EN: "Test", ES: "Test"},
		Tone:  "purple",
	}); err == nil {
		t.Fatal("expected error for invalid tone")
	}
	if _, err := c.CreateNotification(ctx, NotificationCreateInput{
		Title: LocalizedText{EN: "Test", ES: "Test"},
		Href:  "https://example.com",
	}); err == nil {
		t.Fatal("expected error for non-internal href")
	}

	got, err := c.CreateNotification(ctx, NotificationCreateInput{
		Scope:  "global",
		Tone:   "ok",
		Icon:   "check",
		Title:  LocalizedText{EN: "Deploy complete", ES: "Deploy completado"},
		Body:   &LocalizedText{EN: "v2.1 live", ES: "v2.1 en producción"},
		Source: &LocalizedText{EN: "Agent", ES: "Agente"},
		Href:   "/tasks",
	})
	if err != nil || got.ID != "42" || got.Scope != "global" {
		t.Fatalf("CreateNotification() = (%+v, %v)", got, err)
	}

	list, err := c.ListNotifications(ctx)
	if err != nil || len(list) != 1 || list[0].ID != "42" {
		t.Fatalf("ListNotifications() = (%+v, %v)", list, err)
	}

	if err := c.SetNotificationRead(ctx, "42", true); err != nil || !readVal {
		t.Fatalf("SetNotificationRead() error = %v, readVal=%v", err, readVal)
	}
	if err := c.MarkAllNotificationsRead(ctx); err != nil || !readAllCalled {
		t.Fatalf("MarkAllNotificationsRead() error = %v", err)
	}
	if err := c.DismissNotification(ctx, "42"); err != nil || !dismissed {
		t.Fatalf("DismissNotification() error = %v", err)
	}
	if err := c.ResetNotifications(ctx); err != nil || !resetCalled {
		t.Fatalf("ResetNotifications() error = %v", err)
	}
}

func TestLocalizedTextUnmarshal(t *testing.T) {
	var plain LocalizedText
	if err := json.Unmarshal([]byte(`"Build passed"`), &plain); err != nil {
		t.Fatalf("unmarshal string: %v", err)
	}
	if plain.EN != "Build passed" || plain.ES != "Build passed" {
		t.Fatalf("unexpected plain localized text: %+v", plain)
	}

	var partial LocalizedText
	if err := json.Unmarshal([]byte(`{"es":"Hola"}`), &partial); err != nil {
		t.Fatalf("unmarshal partial: %v", err)
	}
	if partial.EN != "Hola" || partial.ES != "Hola" {
		t.Fatalf("unexpected partial localized text: %+v", partial)
	}
}
