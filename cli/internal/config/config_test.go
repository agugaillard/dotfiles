package config

import (
	"os"
	"path/filepath"
	"runtime"
	"testing"
	"time"
)

func TestResolvePrecedence(t *testing.T) {
	fc := FileConfig{
		URL:     "http://127.0.0.1:4001/",
		Profile: "Invenco",
		Timeout: "15s",
		Output:  "json",
	}

	env := map[string]string{
		EnvURL:     "http://localhost:5001/",
		EnvTimeout: "45s",
	}
	lookupEnv := func(k string) (string, bool) {
		v, ok := env[k]
		return v, ok
	}

	flagProfile := "2"
	flagOutput := "text"
	res, err := Resolve("/tmp/xj/config.json", true, fc, lookupEnv, Overrides{
		Profile: &flagProfile,
		Output:  &flagOutput,
	})
	if err != nil {
		t.Fatalf("Resolve() error = %v", err)
	}

	if res.URL != "http://localhost:5001" || res.Sources["url"] != SourceEnv {
		t.Errorf("URL = %q (%s), want http://localhost:5001 (env)", res.URL, res.Sources["url"])
	}
	if res.Profile != "2" || res.Sources["profile"] != SourceFlag {
		t.Errorf("Profile = %q (%s), want 2 (flag)", res.Profile, res.Sources["profile"])
	}
	if res.Timeout != 45*time.Second || res.Sources["timeout"] != SourceEnv {
		t.Errorf("Timeout = %v (%s), want 45s (env)", res.Timeout, res.Sources["timeout"])
	}
	if res.Output != "text" || res.Sources["output"] != SourceFlag {
		t.Errorf("Output = %q (%s), want text (flag)", res.Output, res.Sources["output"])
	}
}

func TestResolveDefaults(t *testing.T) {
	noEnv := func(string) (string, bool) { return "", false }
	res, err := Resolve("/tmp/missing.json", false, FileConfig{}, noEnv, Overrides{})
	if err != nil {
		t.Fatalf("Resolve() error = %v", err)
	}
	if res.URL != DefaultURL || res.Sources["url"] != SourceDefault {
		t.Errorf("URL = %q (%s), want %q (default)", res.URL, res.Sources["url"], DefaultURL)
	}
	if res.Profile != "" || res.Sources["profile"] != SourceDefault {
		t.Errorf("Profile = %q (%s), want empty (default)", res.Profile, res.Sources["profile"])
	}
	if res.Timeout != DefaultTimeout || res.Sources["timeout"] != SourceDefault {
		t.Errorf("Timeout = %v (%s), want %v (default)", res.Timeout, res.Sources["timeout"], DefaultTimeout)
	}
	if res.Output != DefaultOutput || res.Sources["output"] != SourceDefault {
		t.Errorf("Output = %q (%s), want %q (default)", res.Output, res.Sources["output"], DefaultOutput)
	}
}

func TestSaveLoadRemoveFile(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "nested", "config.json")

	fc, exists, err := LoadFile(path)
	if err != nil {
		t.Fatalf("LoadFile(missing) error = %v", err)
	}
	if exists {
		t.Fatalf("expected exists=false for missing file")
	}

	want := FileConfig{
		URL:     "http://127.0.0.1:3001",
		Profile: "Invenco",
		Timeout: "20s",
		Output:  "json",
	}
	if err := SaveFile(path, want); err != nil {
		t.Fatalf("SaveFile() error = %v", err)
	}

	if runtime.GOOS != "windows" {
		info, err := os.Stat(path)
		if err != nil {
			t.Fatalf("Stat() error = %v", err)
		}
		if perm := info.Mode().Perm(); perm != 0o600 {
			t.Errorf("file permissions = %o, want 600", perm)
		}
	}

	fc, exists, err = LoadFile(path)
	if err != nil {
		t.Fatalf("LoadFile() error = %v", err)
	}
	if !exists {
		t.Fatalf("expected exists=true")
	}
	if fc != want {
		t.Errorf("loaded = %+v, want %+v", fc, want)
	}

	removed, err := RemoveFile(path)
	if err != nil || !removed {
		t.Fatalf("RemoveFile() = (%v, %v), want (true, nil)", removed, err)
	}
	removed, err = RemoveFile(path)
	if err != nil || removed {
		t.Fatalf("second RemoveFile() = (%v, %v), want (false, nil)", removed, err)
	}
}

func TestValidation(t *testing.T) {
	if _, err := NormalizeURL("ftp://example.com"); err == nil {
		t.Error("expected error for ftp scheme")
	}
	if _, err := NormalizeURL("http://"); err == nil {
		t.Error("expected error for missing host")
	}
	if u, err := NormalizeURL("http://127.0.0.1:3001///"); err != nil || u != "http://127.0.0.1:3001" {
		t.Errorf("NormalizeURL() = (%q, %v), want http://127.0.0.1:3001", u, err)
	}

	if _, err := ParseTimeout("0s"); err == nil {
		t.Error("expected error for 0s timeout")
	}
	if _, err := ParseTimeout("-5s"); err == nil {
		t.Error("expected error for negative timeout")
	}
	if _, err := ValidateOutput("yaml"); err == nil {
		t.Error("expected error for invalid output format")
	}
	if err := SetKey(&FileConfig{}, "unknown", "x"); err == nil {
		t.Error("expected error for unknown key")
	}
}

func TestResolvePathPrecedence(t *testing.T) {
	t.Setenv(EnvConfig, "/env/xj.json")
	t.Setenv("XDG_CONFIG_HOME", "/xdg")

	if p, err := ResolvePath("/flag/xj.json"); err != nil || p != "/flag/xj.json" {
		t.Errorf("flag precedence = (%q, %v)", p, err)
	}
	if p, err := ResolvePath(""); err != nil || p != "/env/xj.json" {
		t.Errorf("env precedence = (%q, %v)", p, err)
	}

	t.Setenv(EnvConfig, "")
	wantXDG := filepath.Join("/xdg", "xj", "config.json")
	if p, err := ResolvePath(""); err != nil || p != wantXDG {
		t.Errorf("xdg precedence = (%q, %v), want %q", p, err, wantXDG)
	}
}
