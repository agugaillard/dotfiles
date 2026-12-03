package cmd

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func newFakeXJServer(t *testing.T) *httptest.Server {
	t.Helper()
	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/health":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"ok":            true,
				"name":          "xj",
				"uptimeSeconds": 100,
				"node":          "v25.0.0",
			})
		case "/api/settings/profiles":
			_ = json.NewEncoder(w).Encode([]map[string]any{
				{"id": 1, "name": "Invenco", "color": "#b7d8f0"},
				{"id": 2, "name": "Work", "color": "#112233"},
			})
		default:
			w.WriteHeader(http.StatusNotFound)
			_ = json.NewEncoder(w).Encode(map[string]string{"error": "Not found"})
		}
	}))
}

func runCLI(args ...string) (int, string, string) {
	var stdout, stderr bytes.Buffer
	code := ExecuteArgs(args, &stdout, &stderr)
	return code, stdout.String(), stderr.String()
}

func TestConfigLifecycle(t *testing.T) {
	srv := newFakeXJServer(t)
	defer srv.Close()

	cfgPath := filepath.Join(t.TempDir(), "config.json")

	// 1. config path
	code, out, errOut := runCLI("--config", cfgPath, "config", "path")
	if code != 0 || strings.TrimSpace(out) != cfgPath || errOut != "" {
		t.Fatalf("config path = (%d, %q, %q)", code, out, errOut)
	}

	// 2. config init (verified against fake server) with --json
	code, out, errOut = runCLI(
		"--config", cfgPath,
		"config", "init",
		"--url", srv.URL,
		"--profile", "Work",
		"--timeout", "15s",
		"--default-output", "json",
		"--json",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("config init failed: code=%d stdout=%q stderr=%q", code, out, errOut)
	}
	var initResp struct {
		OK      bool `json:"ok"`
		Checked bool `json:"checked"`
		Check   struct {
			Profile struct {
				ID   int    `json:"id"`
				Name string `json:"name"`
			} `json:"profile"`
		} `json:"check"`
	}
	if err := json.Unmarshal([]byte(out), &initResp); err != nil {
		t.Fatalf("parse init json: %v\nraw: %s", err, out)
	}
	if !initResp.OK || !initResp.Checked || initResp.Check.Profile.ID != 2 {
		t.Fatalf("unexpected init response: %+v", initResp)
	}

	// 3. config show (inherits default output=json from file!)
	code, out, errOut = runCLI("--config", cfgPath, "config", "show")
	if code != 0 || errOut != "" {
		t.Fatalf("config show failed: code=%d stderr=%q", code, errOut)
	}
	var showResp struct {
		FileExists bool              `json:"fileExists"`
		URL        string            `json:"url"`
		Profile    string            `json:"profile"`
		Timeout    string            `json:"timeout"`
		Output     string            `json:"output"`
		Sources    map[string]string `json:"sources"`
	}
	if err := json.Unmarshal([]byte(out), &showResp); err != nil {
		t.Fatalf("parse show json: %v\nraw: %s", err, out)
	}
	if !showResp.FileExists || showResp.URL != srv.URL || showResp.Profile != "Work" || showResp.Timeout != "15s" || showResp.Output != "json" {
		t.Fatalf("unexpected show response: %+v", showResp)
	}
	if showResp.Sources["url"] != "file" || showResp.Sources["profile"] != "file" {
		t.Fatalf("unexpected sources: %+v", showResp.Sources)
	}

	// 4. config get with text override
	code, out, errOut = runCLI("--config", cfgPath, "-o", "text", "config", "get", "profile")
	if code != 0 || strings.TrimSpace(out) != "Work" || errOut != "" {
		t.Fatalf("config get = (%d, %q, %q)", code, out, errOut)
	}

	// 5. config set + check
	code, out, errOut = runCLI("--config", cfgPath, "config", "set", "profile", "1")
	if code != 0 || errOut != "" {
		t.Fatalf("config set failed: code=%d stderr=%q", code, errOut)
	}
	code, out, errOut = runCLI("--config", cfgPath, "config", "check")
	if code != 0 || errOut != "" {
		t.Fatalf("config check failed: code=%d stdout=%q stderr=%q", code, out, errOut)
	}
	var checkResp checkResult
	if err := json.Unmarshal([]byte(out), &checkResp); err != nil {
		t.Fatalf("parse check json: %v\nraw: %s", err, out)
	}
	if !checkResp.OK || checkResp.Profile == nil || checkResp.Profile.Name != "Invenco" {
		t.Fatalf("unexpected check response: %+v", checkResp)
	}

	// 6. config unset
	code, _, errOut = runCLI("--config", cfgPath, "config", "unset", "profile")
	if code != 0 || errOut != "" {
		t.Fatalf("config unset failed: code=%d stderr=%q", code, errOut)
	}
	code, out, _ = runCLI("--config", cfgPath, "-o", "text", "config", "get", "profile")
	if code != 0 || strings.TrimSpace(out) != "" {
		t.Fatalf("expected empty profile after unset, got (%d, %q)", code, out)
	}

	// 7. config reset
	code, out, errOut = runCLI("--config", cfgPath, "config", "reset")
	if code != 0 || errOut != "" {
		t.Fatalf("config reset failed: code=%d stderr=%q", code, errOut)
	}
	var resetResp struct {
		Removed bool `json:"removed"`
	}
	if err := json.Unmarshal([]byte(out), &resetResp); err != nil || !resetResp.Removed {
		t.Fatalf("unexpected reset output: %q (err=%v)", out, err)
	}
}

func TestConfigErrorsReturnJSONWhenRequested(t *testing.T) {
	cfgPath := filepath.Join(t.TempDir(), "config.json")
	code, _, errOut := runCLI("--config", cfgPath, "--json", "config", "set", "url", "not-a-url")
	if code == 0 {
		t.Fatal("expected non-zero exit code for invalid url")
	}
	var errPayload struct {
		Error string `json:"error"`
	}
	if err := json.Unmarshal([]byte(errOut), &errPayload); err != nil {
		t.Fatalf("expected JSON error on stderr, got: %q (%v)", errOut, err)
	}
	if errPayload.Error == "" {
		t.Fatalf("expected non-empty error message")
	}
}

func TestConfigInitFailsOnInvalidProfileWithoutSaving(t *testing.T) {
	srv := newFakeXJServer(t)
	defer srv.Close()

	cfgPath := filepath.Join(t.TempDir(), "config.json")
	code, _, _ := runCLI("--config", cfgPath, "config", "init", "--url", srv.URL, "--profile", "nonexistent")
	if code == 0 {
		t.Fatal("expected init to fail when profile does not exist")
	}

	// File should not have been created.
	code, out, _ := runCLI("--config", cfgPath, "--json", "config", "show")
	if code != 0 {
		t.Fatalf("config show failed: %d", code)
	}
	var showResp struct {
		FileExists bool `json:"fileExists"`
	}
	if err := json.Unmarshal([]byte(out), &showResp); err != nil {
		t.Fatalf("parse show: %v", err)
	}
	if showResp.FileExists {
		t.Fatal("expected config file not to be written when verification failed")
	}
}
