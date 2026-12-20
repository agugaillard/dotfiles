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

var (
	ValidIntegrationKinds = []string{"github", "jira", "k8s"}
	ValidDbDrivers        = []string{"postgres", "mysql", "sqlite"}
	ValidTerminalModes    = []string{"auto", "true", "false"}
)

// StorageInfo matches GET /api/settings.
type StorageInfo struct {
	DatabasePath     string `json:"databasePath"`
	Connections      int    `json:"connections"`
	RedisConnections int    `json:"redisConnections"`
	Services         int    `json:"services"`
	HttpEnvironments int    `json:"httpEnvironments"`
}

// AppSettings matches GET /api/settings/app.
type AppSettings struct {
	TerminalEnabled      string `json:"terminalEnabled"`
	TasksEnabled         bool   `json:"tasksEnabled"`
	TableEnabled         bool   `json:"tableEnabled"`
	AwsRegion            string `json:"awsRegion"`
	AwsProfileFilters    string `json:"awsProfileFilters"`
	K8sConfigPath        string `json:"k8sConfigPath"`
	K8sContext           string `json:"k8sContext"`
	OpencodePort         int    `json:"opencodePort"`
	OpencodeModel        string `json:"opencodeModel"`
	OpencodeGuidePrompt  string `json:"opencodeGuidePrompt"`
	OpencodeAiPrompt     string `json:"opencodeAiPrompt"`
	OpencodeBasicPrompt  string `json:"opencodeBasicPrompt"`
	OpencodeHomePrompt   string `json:"opencodeHomePrompt"`
	OrcaProjectFilters   string `json:"orcaProjectFilters"`
	OrcaShowToolCalls    bool   `json:"orcaShowToolCalls"`
	OrcaRecentChatsLimit int    `json:"orcaRecentChatsLimit"`
	SidebarHiddenItems   string `json:"sidebarHiddenItems"`
}

// AppSettingsPatch is the payload for PATCH /api/settings/app.
type AppSettingsPatch struct {
	TerminalEnabled      *string `json:"terminalEnabled,omitempty"`
	TasksEnabled         *bool   `json:"tasksEnabled,omitempty"`
	TableEnabled         *bool   `json:"tableEnabled,omitempty"`
	AwsRegion            *string `json:"awsRegion,omitempty"`
	AwsProfileFilters    *string `json:"awsProfileFilters,omitempty"`
	K8sConfigPath        *string `json:"k8sConfigPath,omitempty"`
	K8sContext           *string `json:"k8sContext,omitempty"`
	OpencodePort         *int    `json:"opencodePort,omitempty"`
	OpencodeModel        *string `json:"opencodeModel,omitempty"`
	OpencodeGuidePrompt  *string `json:"opencodeGuidePrompt,omitempty"`
	OpencodeAiPrompt     *string `json:"opencodeAiPrompt,omitempty"`
	OpencodeBasicPrompt  *string `json:"opencodeBasicPrompt,omitempty"`
	OpencodeHomePrompt   *string `json:"opencodeHomePrompt,omitempty"`
	OrcaProjectFilters   *string `json:"orcaProjectFilters,omitempty"`
	OrcaShowToolCalls    *bool   `json:"orcaShowToolCalls,omitempty"`
	OrcaRecentChatsLimit *int    `json:"orcaRecentChatsLimit,omitempty"`
	SidebarHiddenItems   *string `json:"sidebarHiddenItems,omitempty"`
}

// IntegrationAccount matches entries returned by /api/settings/accounts.
type IntegrationAccount struct {
	ID        int            `json:"id"`
	Kind      string         `json:"kind"`
	Name      string         `json:"name"`
	Config    map[string]any `json:"config"`
	CreatedAt string         `json:"createdAt"`
	UpdatedAt string         `json:"updatedAt"`
}

// IntegrationAccountInput is the payload for creating/updating integration accounts.
type IntegrationAccountInput struct {
	Kind   string         `json:"kind,omitempty"`
	Name   string         `json:"name,omitempty"`
	Config map[string]any `json:"config,omitempty"`
}

// DbConnection matches entries returned by /api/settings/connections.
type DbConnection struct {
	ID          int     `json:"id"`
	Name        string  `json:"name"`
	Driver      string  `json:"driver"`
	Host        *string `json:"host"`
	Port        *int    `json:"port"`
	Database    *string `json:"database"`
	Username    *string `json:"username"`
	SSL         bool    `json:"ssl"`
	FilePath    *string `json:"filePath"`
	HasPassword bool    `json:"hasPassword"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
}

// DbConnectionInput is the payload for POST/PATCH /api/settings/connections.
type DbConnectionInput struct {
	Name     string `json:"name"`
	Driver   string `json:"driver"`
	Host     string `json:"host,omitempty"`
	Port     int    `json:"port,omitempty"`
	Database string `json:"database,omitempty"`
	Username string `json:"username,omitempty"`
	Password string `json:"password,omitempty"`
	SSL      bool   `json:"ssl"`
	FilePath string `json:"filePath,omitempty"`
}

// RedisConnection matches entries returned by /api/settings/redis.
type RedisConnection struct {
	ID          int     `json:"id"`
	Name        string  `json:"name"`
	Host        string  `json:"host"`
	Port        int     `json:"port"`
	DB          int     `json:"db"`
	Username    *string `json:"username"`
	TLS         bool    `json:"tls"`
	ReadOnly    bool    `json:"readOnly"`
	HasPassword bool    `json:"hasPassword"`
	CreatedAt   string  `json:"createdAt"`
	UpdatedAt   string  `json:"updatedAt"`
}

// RedisConnectionInput is the payload for POST/PATCH /api/settings/redis.
type RedisConnectionInput struct {
	Name     string `json:"name"`
	Host     string `json:"host"`
	Port     int    `json:"port,omitempty"`
	DB       int    `json:"db"`
	Username string `json:"username,omitempty"`
	Password string `json:"password,omitempty"`
	TLS      bool   `json:"tls"`
	ReadOnly bool   `json:"readOnly"`
}

// ValidateIntegrationKind validates and normalizes an account kind.
func ValidateIntegrationKind(raw string) (string, error) {
	k := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidIntegrationKinds {
		if k == valid {
			return k, nil
		}
	}
	return "", fmt.Errorf("invalid account kind %q (valid: %s)", raw, strings.Join(ValidIntegrationKinds, ", "))
}

// ValidateDbDriver validates and normalizes a SQL connection driver.
func ValidateDbDriver(raw string) (string, error) {
	d := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidDbDrivers {
		if d == valid {
			return d, nil
		}
	}
	return "", fmt.Errorf("invalid driver %q (valid: %s)", raw, strings.Join(ValidDbDrivers, ", "))
}

// ValidateTerminalMode validates terminalEnabled ("auto", "true", or "false").
func ValidateTerminalMode(raw string) (string, error) {
	m := strings.ToLower(strings.TrimSpace(raw))
	for _, valid := range ValidTerminalModes {
		if m == valid {
			return m, nil
		}
	}
	return "", fmt.Errorf("invalid terminal mode %q (valid: %s)", raw, strings.Join(ValidTerminalModes, ", "))
}

// GetStorageInfo queries GET /api/settings.
func (c *Client) GetStorageInfo(ctx context.Context) (StorageInfo, error) {
	var info StorageInfo
	if err := c.DoJSON(ctx, http.MethodGet, "/api/settings", nil, &info); err != nil {
		return StorageInfo{}, err
	}
	return info, nil
}

// GetAppStatus queries GET /api/app/status (optionally forcing cache refresh).
func (c *Client) GetAppStatus(ctx context.Context, refresh bool) (json.RawMessage, error) {
	path := "/api/app/status"
	if refresh {
		path += "?refresh=1"
	}
	var raw json.RawMessage
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &raw); err != nil {
		return nil, err
	}
	return raw, nil
}

// GetAppSettings queries GET /api/settings/app.
func (c *Client) GetAppSettings(ctx context.Context) (AppSettings, error) {
	var settings AppSettings
	if err := c.DoJSON(ctx, http.MethodGet, "/api/settings/app", nil, &settings); err != nil {
		return AppSettings{}, err
	}
	return settings, nil
}

// UpdateAppSettings patches /api/settings/app.
func (c *Client) UpdateAppSettings(ctx context.Context, patch AppSettingsPatch) (AppSettings, error) {
	if patch.TerminalEnabled != nil {
		m, err := ValidateTerminalMode(*patch.TerminalEnabled)
		if err != nil {
			return AppSettings{}, err
		}
		patch.TerminalEnabled = &m
	}
	if patch.OpencodePort != nil && (*patch.OpencodePort < 1 || *patch.OpencodePort > 65535) {
		return AppSettings{}, errors.New("opencode port must be between 1 and 65535")
	}
	if patch.OrcaRecentChatsLimit != nil && (*patch.OrcaRecentChatsLimit < 1 || *patch.OrcaRecentChatsLimit > 100) {
		return AppSettings{}, errors.New("recent chats limit must be between 1 and 100")
	}
	var updated AppSettings
	if err := c.DoJSON(ctx, http.MethodPatch, "/api/settings/app", patch, &updated); err != nil {
		return AppSettings{}, err
	}
	return updated, nil
}

// ListIntegrationAccounts queries GET /api/settings/accounts[?kind=...].
func (c *Client) ListIntegrationAccounts(ctx context.Context, kind string) ([]IntegrationAccount, error) {
	path := "/api/settings/accounts"
	if strings.TrimSpace(kind) != "" {
		k, err := ValidateIntegrationKind(kind)
		if err != nil {
			return nil, err
		}
		path += "?kind=" + url.QueryEscape(k)
	}
	var accounts []IntegrationAccount
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &accounts); err != nil {
		return nil, err
	}
	return accounts, nil
}

// GetIntegrationAccount queries GET /api/settings/accounts/:id.
func (c *Client) GetIntegrationAccount(ctx context.Context, id int) (IntegrationAccount, error) {
	if id < 1 {
		return IntegrationAccount{}, errors.New("invalid account id")
	}
	var account IntegrationAccount
	path := fmt.Sprintf("/api/settings/accounts/%d", id)
	if err := c.DoJSON(ctx, http.MethodGet, path, nil, &account); err != nil {
		return IntegrationAccount{}, err
	}
	return account, nil
}

// ResolveIntegrationAccount resolves an account by numeric ID or case-insensitive name.
func (c *Client) ResolveIntegrationAccount(ctx context.Context, raw, kind string) (*IntegrationAccount, error) {
	target := strings.TrimSpace(raw)
	if target == "" {
		return nil, errors.New("account id or name is required")
	}
	if id, err := strconv.Atoi(target); err == nil && isDigits(target) {
		acc, err := c.GetIntegrationAccount(ctx, id)
		if err != nil {
			return nil, err
		}
		if kind != "" {
			k, err := ValidateIntegrationKind(kind)
			if err != nil {
				return nil, err
			}
			if acc.Kind != k {
				return nil, fmt.Errorf("account id %d is %s, not %s", id, acc.Kind, k)
			}
		}
		return &acc, nil
	}

	accounts, err := c.ListIntegrationAccounts(ctx, kind)
	if err != nil {
		return nil, err
	}
	var matches []IntegrationAccount
	for _, a := range accounts {
		if strings.EqualFold(a.Name, target) {
			matches = append(matches, a)
		}
	}
	if len(matches) == 1 {
		return &matches[0], nil
	}
	if len(matches) > 1 {
		parts := make([]string, 0, len(matches))
		for _, m := range matches {
			parts = append(parts, fmt.Sprintf("%d:%s/%s", m.ID, m.Kind, m.Name))
		}
		return nil, fmt.Errorf("multiple accounts match %q (%s); specify --kind or numeric ID", target, strings.Join(parts, ", "))
	}
	return nil, fmt.Errorf("account %q not found", target)
}

// CreateIntegrationAccount creates an account via POST /api/settings/accounts.
func (c *Client) CreateIntegrationAccount(ctx context.Context, input IntegrationAccountInput) (IntegrationAccount, error) {
	k, err := ValidateIntegrationKind(input.Kind)
	if err != nil {
		return IntegrationAccount{}, err
	}
	input.Kind = k
	if strings.TrimSpace(input.Name) == "" {
		return IntegrationAccount{}, errors.New("account name is required")
	}
	var created IntegrationAccount
	if err := c.DoJSON(ctx, http.MethodPost, "/api/settings/accounts", input, &created); err != nil {
		return IntegrationAccount{}, err
	}
	return created, nil
}

// UpdateIntegrationAccount patches /api/settings/accounts/:id.
func (c *Client) UpdateIntegrationAccount(ctx context.Context, id int, input IntegrationAccountInput) (IntegrationAccount, error) {
	if id < 1 {
		return IntegrationAccount{}, errors.New("invalid account id")
	}
	var updated IntegrationAccount
	path := fmt.Sprintf("/api/settings/accounts/%d", id)
	if err := c.DoJSON(ctx, http.MethodPatch, path, input, &updated); err != nil {
		return IntegrationAccount{}, err
	}
	return updated, nil
}

// DeleteIntegrationAccount deletes /api/settings/accounts/:id.
func (c *Client) DeleteIntegrationAccount(ctx context.Context, id int) error {
	if id < 1 {
		return errors.New("invalid account id")
	}
	path := fmt.Sprintf("/api/settings/accounts/%d", id)
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}

// ListConnections queries GET /api/settings/connections.
func (c *Client) ListConnections(ctx context.Context) ([]DbConnection, error) {
	var conns []DbConnection
	if err := c.DoJSON(ctx, http.MethodGet, "/api/settings/connections", nil, &conns); err != nil {
		return nil, err
	}
	return conns, nil
}

// ResolveConnection resolves a SQL connection by numeric ID or case-insensitive name.
func (c *Client) ResolveConnection(ctx context.Context, raw string) (*DbConnection, error) {
	target := strings.TrimSpace(raw)
	if target == "" {
		return nil, errors.New("connection id or name is required")
	}
	conns, err := c.ListConnections(ctx)
	if err != nil {
		return nil, err
	}
	if id, err := strconv.Atoi(target); err == nil && isDigits(target) {
		for i := range conns {
			if conns[i].ID == id {
				return &conns[i], nil
			}
		}
		return nil, fmt.Errorf("SQL connection id %d not found", id)
	}
	for i := range conns {
		if strings.EqualFold(conns[i].Name, target) {
			return &conns[i], nil
		}
	}
	return nil, fmt.Errorf("SQL connection %q not found", target)
}

// CreateConnection creates a SQL connection via POST /api/settings/connections.
func (c *Client) CreateConnection(ctx context.Context, input DbConnectionInput) (DbConnection, error) {
	d, err := ValidateDbDriver(input.Driver)
	if err != nil {
		return DbConnection{}, err
	}
	input.Driver = d
	if strings.TrimSpace(input.Name) == "" {
		return DbConnection{}, errors.New("connection name is required")
	}
	var created DbConnection
	if err := c.DoJSON(ctx, http.MethodPost, "/api/settings/connections", input, &created); err != nil {
		return DbConnection{}, err
	}
	return created, nil
}

// UpdateConnection patches /api/settings/connections/:id.
func (c *Client) UpdateConnection(ctx context.Context, id int, input DbConnectionInput) (DbConnection, error) {
	if id < 1 {
		return DbConnection{}, errors.New("invalid connection id")
	}
	d, err := ValidateDbDriver(input.Driver)
	if err != nil {
		return DbConnection{}, err
	}
	input.Driver = d
	var updated DbConnection
	path := fmt.Sprintf("/api/settings/connections/%d", id)
	if err := c.DoJSON(ctx, http.MethodPatch, path, input, &updated); err != nil {
		return DbConnection{}, err
	}
	return updated, nil
}

// DeleteConnection deletes /api/settings/connections/:id.
func (c *Client) DeleteConnection(ctx context.Context, id int) error {
	if id < 1 {
		return errors.New("invalid connection id")
	}
	path := fmt.Sprintf("/api/settings/connections/%d", id)
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}

// ListRedisConnections queries GET /api/settings/redis.
func (c *Client) ListRedisConnections(ctx context.Context) ([]RedisConnection, error) {
	var conns []RedisConnection
	if err := c.DoJSON(ctx, http.MethodGet, "/api/settings/redis", nil, &conns); err != nil {
		return nil, err
	}
	return conns, nil
}

// ResolveRedisConnection resolves a Redis connection by numeric ID or case-insensitive name.
func (c *Client) ResolveRedisConnection(ctx context.Context, raw string) (*RedisConnection, error) {
	target := strings.TrimSpace(raw)
	if target == "" {
		return nil, errors.New("redis connection id or name is required")
	}
	conns, err := c.ListRedisConnections(ctx)
	if err != nil {
		return nil, err
	}
	if id, err := strconv.Atoi(target); err == nil && isDigits(target) {
		for i := range conns {
			if conns[i].ID == id {
				return &conns[i], nil
			}
		}
		return nil, fmt.Errorf("Redis connection id %d not found", id)
	}
	for i := range conns {
		if strings.EqualFold(conns[i].Name, target) {
			return &conns[i], nil
		}
	}
	return nil, fmt.Errorf("Redis connection %q not found", target)
}

// CreateRedisConnection creates a Redis connection via POST /api/settings/redis.
func (c *Client) CreateRedisConnection(ctx context.Context, input RedisConnectionInput) (RedisConnection, error) {
	if strings.TrimSpace(input.Name) == "" {
		return RedisConnection{}, errors.New("connection name is required")
	}
	if strings.TrimSpace(input.Host) == "" {
		return RedisConnection{}, errors.New("host is required")
	}
	var created RedisConnection
	if err := c.DoJSON(ctx, http.MethodPost, "/api/settings/redis", input, &created); err != nil {
		return RedisConnection{}, err
	}
	return created, nil
}

// UpdateRedisConnection patches /api/settings/redis/:id.
func (c *Client) UpdateRedisConnection(ctx context.Context, id int, input RedisConnectionInput) (RedisConnection, error) {
	if id < 1 {
		return RedisConnection{}, errors.New("invalid redis connection id")
	}
	var updated RedisConnection
	path := fmt.Sprintf("/api/settings/redis/%d", id)
	if err := c.DoJSON(ctx, http.MethodPatch, path, input, &updated); err != nil {
		return RedisConnection{}, err
	}
	return updated, nil
}

// DeleteRedisConnection deletes /api/settings/redis/:id.
func (c *Client) DeleteRedisConnection(ctx context.Context, id int) error {
	if id < 1 {
		return errors.New("invalid redis connection id")
	}
	path := fmt.Sprintf("/api/settings/redis/%d", id)
	return c.DoJSON(ctx, http.MethodDelete, path, nil, nil)
}
