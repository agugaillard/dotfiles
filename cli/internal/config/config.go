package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	DefaultURL     = "http://127.0.0.1:3001"
	DefaultProfile = ""
	DefaultTimeout = 30 * time.Second
	DefaultOutput  = "text"

	EnvConfig  = "XJ_CONFIG"
	EnvURL     = "XJ_URL"
	EnvProfile = "XJ_PROFILE"
	EnvTimeout = "XJ_TIMEOUT"
	EnvOutput  = "XJ_OUTPUT"
)

type Source string

const (
	SourceDefault Source = "default"
	SourceFile    Source = "file"
	SourceEnv     Source = "env"
	SourceFlag    Source = "flag"
)

var ValidKeys = []string{"url", "profile", "timeout", "output"}

// FileConfig represents the persisted JSON configuration on disk.
type FileConfig struct {
	URL     string `json:"url,omitempty"`
	Profile string `json:"profile,omitempty"`
	Timeout string `json:"timeout,omitempty"`
	Output  string `json:"output,omitempty"`
}

// Overrides represents optional per-invocation overrides supplied via CLI flags.
type Overrides struct {
	URL     *string
	Profile *string
	Timeout *string
	Output  *string
}

// Resolved holds the effective configuration after merging flags, env vars, file, and defaults.
type Resolved struct {
	Path       string            `json:"path"`
	FileExists bool              `json:"fileExists"`
	URL        string            `json:"url"`
	Profile    string            `json:"profile"`
	Timeout    time.Duration     `json:"-"`
	TimeoutStr string            `json:"timeout"`
	Output     string            `json:"output"`
	Sources    map[string]Source `json:"sources"`
}

// ResolvePath determines the config file path using precedence:
// explicit flag > XJ_CONFIG > $XDG_CONFIG_HOME/xj/config.json > ~/.config/xj/config.json.
func ResolvePath(flagPath string) (string, error) {
	if p := strings.TrimSpace(flagPath); p != "" {
		return p, nil
	}
	if p := strings.TrimSpace(os.Getenv(EnvConfig)); p != "" {
		return p, nil
	}
	if xdg := strings.TrimSpace(os.Getenv("XDG_CONFIG_HOME")); xdg != "" {
		return filepath.Join(xdg, "xj", "config.json"), nil
	}
	home, err := os.UserHomeDir()
	if err != nil {
		return "", fmt.Errorf("resolve home directory: %w", err)
	}
	return filepath.Join(home, ".config", "xj", "config.json"), nil
}

// LoadFile reads a config file from disk. A missing file returns an empty FileConfig and exists=false.
func LoadFile(path string) (FileConfig, bool, error) {
	data, err := os.ReadFile(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return FileConfig{}, false, nil
		}
		return FileConfig{}, false, fmt.Errorf("read config %s: %w", path, err)
	}
	var fc FileConfig
	if len(strings.TrimSpace(string(data))) == 0 {
		return fc, true, nil
	}
	if err := json.Unmarshal(data, &fc); err != nil {
		return FileConfig{}, true, fmt.Errorf("parse config %s: %w", path, err)
	}
	return fc, true, nil
}

// SaveFile atomically writes FileConfig to disk with 0600 permissions.
func SaveFile(path string, fc FileConfig) error {
	dir := filepath.Dir(path)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("create config directory %s: %w", dir, err)
	}

	data, err := json.MarshalIndent(fc, "", "  ")
	if err != nil {
		return fmt.Errorf("encode config: %w", err)
	}
	data = append(data, '\n')

	tmp, err := os.CreateTemp(dir, ".config-*.tmp")
	if err != nil {
		return fmt.Errorf("create temp config file: %w", err)
	}
	tmpPath := tmp.Name()
	cleanup := func() { _ = os.Remove(tmpPath) }

	if err := tmp.Chmod(0o600); err != nil {
		_ = tmp.Close()
		cleanup()
		return fmt.Errorf("set config permissions: %w", err)
	}
	if _, err := tmp.Write(data); err != nil {
		_ = tmp.Close()
		cleanup()
		return fmt.Errorf("write config: %w", err)
	}
	if err := tmp.Close(); err != nil {
		cleanup()
		return fmt.Errorf("close temp config file: %w", err)
	}
	if err := os.Rename(tmpPath, path); err != nil {
		cleanup()
		return fmt.Errorf("save config %s: %w", path, err)
	}
	return nil
}

// RemoveFile deletes the config file if it exists. Returns true if a file was removed.
func RemoveFile(path string) (bool, error) {
	err := os.Remove(path)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return false, nil
		}
		return false, fmt.Errorf("remove config %s: %w", path, err)
	}
	return true, nil
}

// Load resolves the effective configuration from defaults, file, environment variables, and flags.
func Load(flagPath string, overrides Overrides) (Resolved, error) {
	path, err := ResolvePath(flagPath)
	if err != nil {
		return Resolved{}, err
	}
	fc, exists, err := LoadFile(path)
	if err != nil {
		return Resolved{}, err
	}
	return Resolve(path, exists, fc, os.LookupEnv, overrides)
}

// Resolve merges defaults, file config, environment variables, and flag overrides.
func Resolve(
	path string,
	exists bool,
	fc FileConfig,
	lookupEnv func(string) (string, bool),
	overrides Overrides,
) (Resolved, error) {
	res := Resolved{
		Path:       path,
		FileExists: exists,
		URL:        DefaultURL,
		Profile:    DefaultProfile,
		Timeout:    DefaultTimeout,
		TimeoutStr: DefaultTimeout.String(),
		Output:     DefaultOutput,
		Sources: map[string]Source{
			"url":     SourceDefault,
			"profile": SourceDefault,
			"timeout": SourceDefault,
			"output":  SourceDefault,
		},
	}

	// File layer
	if fc.URL != "" {
		u, err := NormalizeURL(fc.URL)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid url in config file: %w", err)
		}
		res.URL = u
		res.Sources["url"] = SourceFile
	}
	if fc.Profile != "" {
		p, err := ValidateProfile(fc.Profile)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid profile in config file: %w", err)
		}
		res.Profile = p
		res.Sources["profile"] = SourceFile
	}
	if fc.Timeout != "" {
		d, err := ParseTimeout(fc.Timeout)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid timeout in config file: %w", err)
		}
		res.Timeout = d
		res.TimeoutStr = d.String()
		res.Sources["timeout"] = SourceFile
	}
	if fc.Output != "" {
		o, err := ValidateOutput(fc.Output)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid output in config file: %w", err)
		}
		res.Output = o
		res.Sources["output"] = SourceFile
	}

	// Environment layer
	if v, ok := lookupEnv(EnvURL); ok && strings.TrimSpace(v) != "" {
		u, err := NormalizeURL(v)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid %s: %w", EnvURL, err)
		}
		res.URL = u
		res.Sources["url"] = SourceEnv
	}
	if v, ok := lookupEnv(EnvProfile); ok && strings.TrimSpace(v) != "" {
		p, err := ValidateProfile(v)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid %s: %w", EnvProfile, err)
		}
		res.Profile = p
		res.Sources["profile"] = SourceEnv
	}
	if v, ok := lookupEnv(EnvTimeout); ok && strings.TrimSpace(v) != "" {
		d, err := ParseTimeout(v)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid %s: %w", EnvTimeout, err)
		}
		res.Timeout = d
		res.TimeoutStr = d.String()
		res.Sources["timeout"] = SourceEnv
	}
	if v, ok := lookupEnv(EnvOutput); ok && strings.TrimSpace(v) != "" {
		o, err := ValidateOutput(v)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid %s: %w", EnvOutput, err)
		}
		res.Output = o
		res.Sources["output"] = SourceEnv
	}

	// Flag layer
	if overrides.URL != nil {
		u, err := NormalizeURL(*overrides.URL)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid --url: %w", err)
		}
		res.URL = u
		res.Sources["url"] = SourceFlag
	}
	if overrides.Profile != nil {
		p, err := ValidateProfile(*overrides.Profile)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid --profile: %w", err)
		}
		res.Profile = p
		res.Sources["profile"] = SourceFlag
	}
	if overrides.Timeout != nil {
		d, err := ParseTimeout(*overrides.Timeout)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid --timeout: %w", err)
		}
		res.Timeout = d
		res.TimeoutStr = d.String()
		res.Sources["timeout"] = SourceFlag
	}
	if overrides.Output != nil {
		o, err := ValidateOutput(*overrides.Output)
		if err != nil {
			return Resolved{}, fmt.Errorf("invalid --output: %w", err)
		}
		res.Output = o
		res.Sources["output"] = SourceFlag
	}

	return res, nil
}

// NormalizeURL validates and normalizes the webapp base URL.
func NormalizeURL(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return "", errors.New("url cannot be empty")
	}
	u, err := url.Parse(trimmed)
	if err != nil {
		return "", fmt.Errorf("parse url: %w", err)
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return "", fmt.Errorf("url scheme must be http or https (got %q)", u.Scheme)
	}
	if u.Host == "" {
		return "", errors.New("url must include a host")
	}
	u.Path = strings.TrimRight(u.Path, "/")
	u.RawQuery = ""
	u.Fragment = ""
	return strings.TrimRight(u.String(), "/"), nil
}

// ValidateProfile validates a profile ID or name. Empty string is allowed (uses server default).
func ValidateProfile(raw string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if len(trimmed) > 120 {
		return "", errors.New("profile must be at most 120 characters")
	}
	for _, r := range trimmed {
		if r < 0x20 || r == 0x7f {
			return "", errors.New("profile cannot contain control characters")
		}
	}
	return trimmed, nil
}

// ParseTimeout parses and validates a positive Go duration string.
func ParseTimeout(raw string) (time.Duration, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return 0, errors.New("timeout cannot be empty")
	}
	d, err := time.ParseDuration(trimmed)
	if err != nil {
		return 0, fmt.Errorf("parse duration %q: %w", trimmed, err)
	}
	if d <= 0 {
		return 0, fmt.Errorf("timeout must be greater than 0 (got %s)", d)
	}
	return d, nil
}

// ValidateOutput validates the output format ("text" or "json").
func ValidateOutput(raw string) (string, error) {
	normalized := strings.ToLower(strings.TrimSpace(raw))
	switch normalized {
	case "text", "json":
		return normalized, nil
	default:
		return "", fmt.Errorf("output must be \"text\" or \"json\" (got %q)", raw)
	}
}

// SetKey validates and sets a single configuration key on FileConfig.
func SetKey(fc *FileConfig, key, value string) error {
	switch normalizeKey(key) {
	case "url":
		u, err := NormalizeURL(value)
		if err != nil {
			return err
		}
		fc.URL = u
	case "profile":
		p, err := ValidateProfile(value)
		if err != nil {
			return err
		}
		fc.Profile = p
	case "timeout":
		d, err := ParseTimeout(value)
		if err != nil {
			return err
		}
		fc.Timeout = d.String()
	case "output":
		o, err := ValidateOutput(value)
		if err != nil {
			return err
		}
		fc.Output = o
	default:
		return unknownKeyError(key)
	}
	return nil
}

// UnsetKey clears a single configuration key from FileConfig.
func UnsetKey(fc *FileConfig, key string) error {
	switch normalizeKey(key) {
	case "url":
		fc.URL = ""
	case "profile":
		fc.Profile = ""
	case "timeout":
		fc.Timeout = ""
	case "output":
		fc.Output = ""
	default:
		return unknownKeyError(key)
	}
	return nil
}

// GetKey returns the effective value and source for a configuration key.
func GetKey(r Resolved, key string) (string, Source, error) {
	k := normalizeKey(key)
	switch k {
	case "url":
		return r.URL, r.Sources["url"], nil
	case "profile":
		return r.Profile, r.Sources["profile"], nil
	case "timeout":
		return r.TimeoutStr, r.Sources["timeout"], nil
	case "output":
		return r.Output, r.Sources["output"], nil
	default:
		return "", "", unknownKeyError(key)
	}
}

func normalizeKey(key string) string {
	return strings.ToLower(strings.TrimSpace(key))
}

func unknownKeyError(key string) error {
	return fmt.Errorf("unknown config key %q (valid keys: %s)", key, strings.Join(ValidKeys, ", "))
}
