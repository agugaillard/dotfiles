package client

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestHealthAndProfiles(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/health":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":            true,
				"name":          "xj",
				"uptimeSeconds": 42,
				"node":          "v25.0.0",
			})
		case "/api/settings/profiles":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"id": 1, "name": "Invenco", "color": "#b7d8f0"},
				{"id": 2, "name": "Personal", "color": nil},
			})
		case "/api/settings/app":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"receivedProfile": r.Header.Get(ProfileHeader),
			})
		default:
			w.WriteHeader(http.StatusNotFound)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "Not found"})
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "personal", 5*time.Second)

	h, err := c.Health(context.Background())
	if err != nil {
		t.Fatalf("Health() error = %v", err)
	}
	if !h.OK || h.Name != "xj" || h.UptimeSeconds != 42 {
		t.Errorf("unexpected health: %+v", h)
	}

	p, list, err := c.ResolveProfile(context.Background(), "personal")
	if err != nil {
		t.Fatalf("ResolveProfile(name) error = %v", err)
	}
	if p.ID != 2 || p.Name != "Personal" || len(list) != 2 {
		t.Errorf("unexpected resolved profile: %+v (len=%d)", p, len(list))
	}

	// DoJSON should resolve profile name to ID "2" and attach X-XJ-Profile header.
	var appResp struct {
		ReceivedProfile string `json:"receivedProfile"`
	}
	if err := c.DoJSON(context.Background(), http.MethodGet, "/api/settings/app", nil, &appResp); err != nil {
		t.Fatalf("DoJSON() error = %v", err)
	}
	if appResp.ReceivedProfile != "2" {
		t.Errorf("received header %q, want \"2\"", appResp.ReceivedProfile)
	}

	// Non-2xx returns structured APIError.
	err = c.DoJSON(context.Background(), http.MethodGet, "/api/does-not-exist", nil, nil)
	var apiErr *APIError
	if !errors.As(err, &apiErr) {
		t.Fatalf("expected APIError, got %T (%v)", err, err)
	}
	if apiErr.StatusCode != http.StatusNotFound || apiErr.Message != "Not found" {
		t.Errorf("unexpected APIError: %+v", apiErr)
	}
}

func TestResolveProfileNotFound(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewEncoder(w).Encode([]map[string]any{
			{"id": 1, "name": "Invenco", "color": nil},
		})
	}))
	defer srv.Close()

	c := New(srv.URL, "", 5*time.Second)
	if _, _, err := c.ResolveProfile(context.Background(), "staging"); err == nil {
		t.Fatal("expected error for unknown profile name")
	}
	if _, _, err := c.ResolveProfile(context.Background(), "99"); err == nil {
		t.Fatal("expected error for unknown profile id")
	}
}

func TestProfileCRUDAndTransfer(t *testing.T) {
	var createdName string
	var updatedColor *string
	deleted := false

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/profiles":
			var body struct {
				Name string `json:"name"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			createdName = body.Name
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": 3, "name": body.Name, "color": nil,
			})
		case r.Method == http.MethodPut && r.URL.Path == "/api/settings/profiles/3":
			var body struct {
				Name  *string `json:"name"`
				Color *string `json:"color"`
			}
			_ = json.NewDecoder(r.Body).Decode(&body)
			name := createdName
			if body.Name != nil {
				name = *body.Name
			}
			if body.Color != nil {
				if *body.Color == "" {
					updatedColor = nil
				} else {
					v := *body.Color
					updatedColor = &v
				}
			}
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": 3, "name": name, "color": updatedColor,
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/profiles/3/export":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"version": 1,
				"profile": map[string]any{"name": createdName, "color": updatedColor},
				"tables":  map[string]any{},
			})
		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/profiles/import":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"id": 4, "name": "Staging (imported)", "color": "#aabbcc",
			})
		case r.Method == http.MethodDelete && r.URL.Path == "/api/settings/profiles/3":
			deleted = true
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "", 5*time.Second)
	ctx := context.Background()

	// Invalid color rejected before hitting server.
	if _, err := c.CreateProfile(ctx, "Staging", "not-hex"); err == nil {
		t.Fatal("expected error for invalid color")
	}

	p, err := c.CreateProfile(ctx, "Staging", "#AABBCC")
	if err != nil {
		t.Fatalf("CreateProfile() error = %v", err)
	}
	if p.ID != 3 || p.Name != "Staging" || p.Color == nil || *p.Color != "#aabbcc" {
		t.Fatalf("unexpected created profile: %+v", p)
	}

	newName := "Staging 2"
	emptyColor := ""
	p, err = c.UpdateProfile(ctx, 3, ProfileUpdateInput{Name: &newName, Color: &emptyColor})
	if err != nil {
		t.Fatalf("UpdateProfile() error = %v", err)
	}
	if p.Name != "Staging 2" || p.Color != nil {
		t.Fatalf("unexpected updated profile: %+v", p)
	}

	rawExport, err := c.ExportProfile(ctx, 3)
	if err != nil || !json.Valid(rawExport) {
		t.Fatalf("ExportProfile() error = %v, valid=%v", err, json.Valid(rawExport))
	}

	imported, err := c.ImportProfile(ctx, rawExport)
	if err != nil || imported.ID != 4 {
		t.Fatalf("ImportProfile() = (%+v, %v)", imported, err)
	}

	if err := c.DeleteProfile(ctx, 3); err != nil || !deleted {
		t.Fatalf("DeleteProfile() error = %v, deleted=%v", err, deleted)
	}
}
