package cmd

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"testing"

	"xj/cli/internal/client"
)

func newStatefulSettingsServer(t *testing.T) *httptest.Server {
	t.Helper()

	var mu sync.Mutex
	appSettings := client.AppSettings{
		TerminalEnabled: "auto",
		TasksEnabled:    true,
		AwsRegion:       "us-east-1",
		OpencodePort:    49374,
	}
	nextAccID := 1
	accounts := []client.IntegrationAccount{}
	nextSQLID := 1
	sqlConns := []client.DbConnection{}
	nextRedisID := 1
	redisConns := []client.RedisConnection{}

	return httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()

		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings":
			_ = json.NewEncoder(w).Encode(client.StorageInfo{
				DatabasePath:     "/data/xj.sqlite",
				Connections:      len(sqlConns),
				RedisConnections: len(redisConns),
				Services:         3,
				HttpEnvironments: 2,
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/app/status":
			_ = json.NewEncoder(w).Encode(map[string]any{
				"refresh": r.URL.Query().Get("refresh") == "1",
				"github":  []any{},
			})

		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/app":
			_ = json.NewEncoder(w).Encode(appSettings)

		case r.Method == http.MethodPatch && r.URL.Path == "/api/settings/app":
			var patch client.AppSettingsPatch
			_ = json.NewDecoder(r.Body).Decode(&patch)
			if patch.TerminalEnabled != nil {
				appSettings.TerminalEnabled = *patch.TerminalEnabled
			}
			if patch.TasksEnabled != nil {
				appSettings.TasksEnabled = *patch.TasksEnabled
			}
			if patch.AwsRegion != nil {
				appSettings.AwsRegion = *patch.AwsRegion
			}
			if patch.OpencodePort != nil {
				appSettings.OpencodePort = *patch.OpencodePort
			}
			if patch.OpencodeModel != nil {
				appSettings.OpencodeModel = *patch.OpencodeModel
			}
			if patch.OpencodeHomePrompt != nil {
				appSettings.OpencodeHomePrompt = *patch.OpencodeHomePrompt
			}
			if patch.OrcaShowToolCalls != nil {
				appSettings.OrcaShowToolCalls = *patch.OrcaShowToolCalls
			}
			if patch.OrcaRecentChatsLimit != nil {
				appSettings.OrcaRecentChatsLimit = *patch.OrcaRecentChatsLimit
			}
			if patch.SidebarHiddenItems != nil {
				appSettings.SidebarHiddenItems = *patch.SidebarHiddenItems
			}
			_ = json.NewEncoder(w).Encode(appSettings)

		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/accounts":
			kind := r.URL.Query().Get("kind")
			out := make([]client.IntegrationAccount, 0)
			for _, a := range accounts {
				if kind == "" || a.Kind == kind {
					out = append(out, a)
				}
			}
			_ = json.NewEncoder(w).Encode(out)

		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/accounts":
			var in client.IntegrationAccountInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			acc := client.IntegrationAccount{ID: nextAccID, Kind: in.Kind, Name: in.Name, Config: in.Config}
			nextAccID++
			accounts = append(accounts, acc)
			_ = json.NewEncoder(w).Encode(acc)

		case strings.HasPrefix(r.URL.Path, "/api/settings/accounts/"):
			id, _ := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/api/settings/accounts/"))
			idx := -1
			for i := range accounts {
				if accounts[i].ID == id {
					idx = i
					break
				}
			}
			if idx == -1 {
				w.WriteHeader(http.StatusNotFound)
				_ = json.NewEncoder(w).Encode(map[string]string{"error": "Integration account does not exist."})
				return
			}
			switch r.Method {
			case http.MethodGet:
				_ = json.NewEncoder(w).Encode(accounts[idx])
			case http.MethodPatch:
				var in client.IntegrationAccountInput
				_ = json.NewDecoder(r.Body).Decode(&in)
				if in.Name != "" {
					accounts[idx].Name = in.Name
				}
				if in.Config != nil {
					accounts[idx].Config = in.Config
				}
				_ = json.NewEncoder(w).Encode(accounts[idx])
			case http.MethodDelete:
				accounts = append(accounts[:idx], accounts[idx+1:]...)
				_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			}

		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/connections":
			_ = json.NewEncoder(w).Encode(sqlConns)

		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/connections":
			var in client.DbConnectionInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			host, db, user, fp := in.Host, in.Database, in.Username, in.FilePath
			port := in.Port
			if port == 0 && in.Driver == "postgres" {
				port = 5432
			}
			conn := client.DbConnection{
				ID: nextSQLID, Name: in.Name, Driver: in.Driver,
				Host: &host, Port: &port, Database: &db, Username: &user,
				SSL: in.SSL, FilePath: &fp, HasPassword: in.Password != "",
			}
			nextSQLID++
			sqlConns = append(sqlConns, conn)
			_ = json.NewEncoder(w).Encode(conn)

		case strings.HasPrefix(r.URL.Path, "/api/settings/connections/"):
			id, _ := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/api/settings/connections/"))
			idx := -1
			for i := range sqlConns {
				if sqlConns[i].ID == id {
					idx = i
					break
				}
			}
			if idx == -1 {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			switch r.Method {
			case http.MethodPatch:
				var in client.DbConnectionInput
				_ = json.NewDecoder(r.Body).Decode(&in)
				if in.Name == "" || in.Driver == "" {
					w.WriteHeader(http.StatusBadRequest)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "Connection name and driver required."})
					return
				}
				host, db := in.Host, in.Database
				port := in.Port
				sqlConns[idx].Name = in.Name
				sqlConns[idx].Driver = in.Driver
				sqlConns[idx].Host = &host
				sqlConns[idx].Port = &port
				sqlConns[idx].Database = &db
				sqlConns[idx].SSL = in.SSL
				if in.Password != "" {
					sqlConns[idx].HasPassword = true
				}
				_ = json.NewEncoder(w).Encode(sqlConns[idx])
			case http.MethodDelete:
				sqlConns = append(sqlConns[:idx], sqlConns[idx+1:]...)
				_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			}

		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/redis":
			_ = json.NewEncoder(w).Encode(redisConns)

		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/redis":
			var in client.RedisConnectionInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			user := in.Username
			conn := client.RedisConnection{
				ID: nextRedisID, Name: in.Name, Host: in.Host, Port: in.Port, DB: in.DB,
				Username: &user, TLS: in.TLS, ReadOnly: in.ReadOnly, HasPassword: in.Password != "",
			}
			nextRedisID++
			redisConns = append(redisConns, conn)
			_ = json.NewEncoder(w).Encode(conn)

		case strings.HasPrefix(r.URL.Path, "/api/settings/redis/"):
			id, _ := strconv.Atoi(strings.TrimPrefix(r.URL.Path, "/api/settings/redis/"))
			idx := -1
			for i := range redisConns {
				if redisConns[i].ID == id {
					idx = i
					break
				}
			}
			if idx == -1 {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			switch r.Method {
			case http.MethodPatch:
				var in client.RedisConnectionInput
				_ = json.NewDecoder(r.Body).Decode(&in)
				if in.Name == "" || in.Host == "" {
					w.WriteHeader(http.StatusBadRequest)
					_ = json.NewEncoder(w).Encode(map[string]string{"error": "Name and host required."})
					return
				}
				redisConns[idx].Name = in.Name
				redisConns[idx].Host = in.Host
				redisConns[idx].Port = in.Port
				redisConns[idx].DB = in.DB
				redisConns[idx].TLS = in.TLS
				redisConns[idx].ReadOnly = in.ReadOnly
				_ = json.NewEncoder(w).Encode(redisConns[idx])
			case http.MethodDelete:
				redisConns = append(redisConns[:idx], redisConns[idx+1:]...)
				_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
			}

		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
}

func TestSettingsCLILifecycle(t *testing.T) {
	srv := newStatefulSettingsServer(t)
	defer srv.Close()

	dir := t.TempDir()
	cfgPath := filepath.Join(dir, "config.json")

	code, _, errOut := runCLI("--config", cfgPath, "config", "set", "url", srv.URL)
	if code != 0 || errOut != "" {
		t.Fatalf("config set url failed: %d %q", code, errOut)
	}

	// 1. settings info & status
	code, out, errOut := runCLI("--config", cfgPath, "--json", "settings", "info")
	if code != 0 || errOut != "" || !strings.Contains(out, "/data/xj.sqlite") {
		t.Fatalf("settings info failed: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI("--config", cfgPath, "settings", "status", "--refresh")
	if code != 0 || errOut != "" || !strings.Contains(out, `"refresh": true`) {
		t.Fatalf("settings status failed: %d %q %q", code, out, errOut)
	}

	// 2. settings app update (including prompt file + booleans) and get
	promptFile := filepath.Join(dir, "home.prompt")
	if err := os.WriteFile(promptFile, []byte("Focus on urgent blockers."), 0o600); err != nil {
		t.Fatalf("write prompt: %v", err)
	}
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"settings", "app", "update",
		"--aws-region", "sa-east-1",
		"--tasks-enabled=false",
		"--opencode-port", "40100",
		"--opencode-model", "anthropic/claude-sonnet",
		"--home-prompt-file", promptFile,
		"--orca-show-tool-calls=true",
		"--orca-recent-chats-limit", "7",
		"--sidebar-hidden-items", "kubernetes,redis",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("settings app update failed: %d %q %q", code, out, errOut)
	}
	var updatedApp client.AppSettings
	if err := json.Unmarshal([]byte(out), &updatedApp); err != nil {
		t.Fatalf("parse app settings: %v", err)
	}
	if updatedApp.AwsRegion != "sa-east-1" || updatedApp.TasksEnabled || updatedApp.OpencodePort != 40100 || updatedApp.OpencodeHomePrompt != "Focus on urgent blockers." || !updatedApp.OrcaShowToolCalls || updatedApp.OrcaRecentChatsLimit != 7 || updatedApp.SidebarHiddenItems != "kubernetes,redis" {
		t.Fatalf("unexpected app settings: %+v", updatedApp)
	}

	// 3. settings accounts: create github, update repos (preserving token!), list, delete
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"settings", "accounts", "create", "Work GitHub",
		"--kind", "github",
		"--token", "ghp_secret",
		"--repo", "org/api",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("accounts create failed: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"settings", "accounts", "update", "Work GitHub",
		"--repo", "org/api,org/web",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("accounts update failed: %d %q %q", code, out, errOut)
	}
	var acc client.IntegrationAccount
	if err := json.Unmarshal([]byte(out), &acc); err != nil {
		t.Fatalf("parse updated account: %v", err)
	}
	if acc.Config["token"] != "ghp_secret" {
		t.Fatalf("expected token to be preserved on partial account update, got %+v", acc.Config)
	}
	code, _, errOut = runCLI("--config", cfgPath, "--json", "settings", "accounts", "delete", "Work GitHub")
	if code != 0 || errOut != "" {
		t.Fatalf("accounts delete failed: %d %q", code, errOut)
	}

	// 4. settings sql: create, partial update (only --port and --ssl), get, delete
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"settings", "sql", "create", "prod-db",
		"--driver", "postgres",
		"--host", "db.local",
		"--database", "payments",
		"--username", "reader",
		"--password", "secret",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("sql create failed: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"settings", "sql", "update", "prod-db",
		"--port", "5433",
		"--ssl=true",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("sql update failed: %d %q %q", code, out, errOut)
	}
	var sqlConn client.DbConnection
	if err := json.Unmarshal([]byte(out), &sqlConn); err != nil {
		t.Fatalf("parse sql conn: %v", err)
	}
	if sqlConn.Port == nil || *sqlConn.Port != 5433 || !sqlConn.SSL || !sqlConn.HasPassword {
		t.Fatalf("unexpected updated sql conn: %+v", sqlConn)
	}
	code, _, errOut = runCLI("--config", cfgPath, "--json", "settings", "sql", "delete", "prod-db")
	if code != 0 || errOut != "" {
		t.Fatalf("sql delete failed: %d %q", code, errOut)
	}

	// 5. settings redis: create, partial update (only --db and --read-only), delete
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"settings", "redis", "create", "sessions",
		"--host", "127.0.0.1",
		"--port", "6379",
		"--password", "rpass",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("redis create failed: %d %q %q", code, out, errOut)
	}
	code, out, errOut = runCLI(
		"--config", cfgPath, "--json",
		"settings", "redis", "update", "sessions",
		"--db", "2",
		"--read-only=true",
	)
	if code != 0 || errOut != "" {
		t.Fatalf("redis update failed: %d %q %q", code, out, errOut)
	}
	var redisConn client.RedisConnection
	if err := json.Unmarshal([]byte(out), &redisConn); err != nil {
		t.Fatalf("parse redis conn: %v", err)
	}
	if redisConn.DB != 2 || !redisConn.ReadOnly || !redisConn.HasPassword {
		t.Fatalf("unexpected updated redis conn: %+v", redisConn)
	}
	code, _, errOut = runCLI("--config", cfgPath, "--json", "settings", "redis", "delete", "sessions")
	if code != 0 || errOut != "" {
		t.Fatalf("redis delete failed: %d %q", code, errOut)
	}
}
