package client

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestSettingsClient(t *testing.T) {
	appSettings := AppSettings{
		TerminalEnabled: "auto",
		TasksEnabled:    true,
		AwsRegion:       "us-east-1",
		OpencodePort:    49374,
	}
	var savedAcc IntegrationAccount
	var savedSQL DbConnection
	var savedRedis RedisConnection

	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings":
			_ = json.NewEncoder(w).Encode(StorageInfo{
				DatabasePath:     "/data/xj.sqlite",
				Connections:      1,
				RedisConnections: 1,
				Services:         2,
				HttpEnvironments: 1,
			})
		case r.Method == http.MethodGet && r.URL.Path == "/api/app/status":
			_ = json.NewEncoder(w).Encode(map[string]any{"refreshed": r.URL.Query().Get("refresh") == "1"})
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/app":
			_ = json.NewEncoder(w).Encode(appSettings)
		case r.Method == http.MethodPatch && r.URL.Path == "/api/settings/app":
			var patch AppSettingsPatch
			_ = json.NewDecoder(r.Body).Decode(&patch)
			if patch.AwsRegion != nil {
				appSettings.AwsRegion = *patch.AwsRegion
			}
			if patch.TasksEnabled != nil {
				appSettings.TasksEnabled = *patch.TasksEnabled
			}
			if patch.OrcaRecentChatsLimit != nil {
				appSettings.OrcaRecentChatsLimit = *patch.OrcaRecentChatsLimit
			}
			if patch.SidebarHiddenItems != nil {
				appSettings.SidebarHiddenItems = *patch.SidebarHiddenItems
			}
			_ = json.NewEncoder(w).Encode(appSettings)
		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/accounts":
			var in IntegrationAccountInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			savedAcc = IntegrationAccount{ID: 1, Kind: in.Kind, Name: in.Name, Config: in.Config}
			_ = json.NewEncoder(w).Encode(savedAcc)
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/accounts":
			_ = json.NewEncoder(w).Encode([]IntegrationAccount{savedAcc})
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/accounts/1":
			_ = json.NewEncoder(w).Encode(savedAcc)
		case r.Method == http.MethodPatch && r.URL.Path == "/api/settings/accounts/1":
			var in IntegrationAccountInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			if in.Name != "" {
				savedAcc.Name = in.Name
			}
			if in.Config != nil {
				savedAcc.Config = in.Config
			}
			_ = json.NewEncoder(w).Encode(savedAcc)
		case r.Method == http.MethodDelete && r.URL.Path == "/api/settings/accounts/1":
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/connections":
			var in DbConnectionInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			host, db := in.Host, in.Database
			port := in.Port
			savedSQL = DbConnection{ID: 2, Name: in.Name, Driver: in.Driver, Host: &host, Port: &port, Database: &db, SSL: in.SSL, HasPassword: in.Password != ""}
			_ = json.NewEncoder(w).Encode(savedSQL)
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/connections":
			_ = json.NewEncoder(w).Encode([]DbConnection{savedSQL})
		case r.Method == http.MethodPatch && r.URL.Path == "/api/settings/connections/2":
			var in DbConnectionInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			port := in.Port
			savedSQL.Port = &port
			_ = json.NewEncoder(w).Encode(savedSQL)
		case r.Method == http.MethodDelete && r.URL.Path == "/api/settings/connections/2":
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		case r.Method == http.MethodPost && r.URL.Path == "/api/settings/redis":
			var in RedisConnectionInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			savedRedis = RedisConnection{ID: 3, Name: in.Name, Host: in.Host, Port: in.Port, DB: in.DB, TLS: in.TLS, ReadOnly: in.ReadOnly}
			_ = json.NewEncoder(w).Encode(savedRedis)
		case r.Method == http.MethodGet && r.URL.Path == "/api/settings/redis":
			_ = json.NewEncoder(w).Encode([]RedisConnection{savedRedis})
		case r.Method == http.MethodPatch && r.URL.Path == "/api/settings/redis/3":
			var in RedisConnectionInput
			_ = json.NewDecoder(r.Body).Decode(&in)
			savedRedis.DB = in.DB
			_ = json.NewEncoder(w).Encode(savedRedis)
		case r.Method == http.MethodDelete && r.URL.Path == "/api/settings/redis/3":
			_ = json.NewEncoder(w).Encode(map[string]bool{"ok": true})
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer srv.Close()

	c := New(srv.URL, "", 5*time.Second)
	ctx := context.Background()

	info, err := c.GetStorageInfo(ctx)
	if err != nil || info.DatabasePath != "/data/xj.sqlite" {
		t.Fatalf("GetStorageInfo() = (%+v, %v)", info, err)
	}

	statusRaw, err := c.GetAppStatus(ctx, true)
	if err != nil || !json.Valid(statusRaw) {
		t.Fatalf("GetAppStatus() = (%s, %v)", string(statusRaw), err)
	}

	region := "eu-west-1"
	tasksOff := false
	recentChats := 6
	hiddenSidebar := "kubernetes,redis"
	updatedApp, err := c.UpdateAppSettings(ctx, AppSettingsPatch{AwsRegion: &region, TasksEnabled: &tasksOff, OrcaRecentChatsLimit: &recentChats, SidebarHiddenItems: &hiddenSidebar})
	if err != nil || updatedApp.AwsRegion != "eu-west-1" || updatedApp.TasksEnabled || updatedApp.OrcaRecentChatsLimit != 6 || updatedApp.SidebarHiddenItems != "kubernetes,redis" {
		t.Fatalf("UpdateAppSettings() = (%+v, %v)", updatedApp, err)
	}

	acc, err := c.CreateIntegrationAccount(ctx, IntegrationAccountInput{
		Kind:   "github",
		Name:   "Work GH",
		Config: map[string]any{"token": "ghp_123", "repos": []string{"org/api"}},
	})
	if err != nil || acc.ID != 1 {
		t.Fatalf("CreateIntegrationAccount() = (%+v, %v)", acc, err)
	}
	if resolved, err := c.ResolveIntegrationAccount(ctx, "work gh", "github"); err != nil || resolved.ID != 1 {
		t.Fatalf("ResolveIntegrationAccount() = (%+v, %v)", resolved, err)
	}
	if err := c.DeleteIntegrationAccount(ctx, 1); err != nil {
		t.Fatalf("DeleteIntegrationAccount() error = %v", err)
	}

	sqlConn, err := c.CreateConnection(ctx, DbConnectionInput{
		Name: "prod-pg", Driver: "postgres", Host: "db.internal", Port: 5432, Database: "app",
	})
	if err != nil || sqlConn.ID != 2 {
		t.Fatalf("CreateConnection() = (%+v, %v)", sqlConn, err)
	}
	if resolved, err := c.ResolveConnection(ctx, "PROD-PG"); err != nil || resolved.ID != 2 {
		t.Fatalf("ResolveConnection() = (%+v, %v)", resolved, err)
	}
	if err := c.DeleteConnection(ctx, 2); err != nil {
		t.Fatalf("DeleteConnection() error = %v", err)
	}

	redisConn, err := c.CreateRedisConnection(ctx, RedisConnectionInput{
		Name: "cache", Host: "127.0.0.1", Port: 6379, DB: 0, ReadOnly: true,
	})
	if err != nil || redisConn.ID != 3 {
		t.Fatalf("CreateRedisConnection() = (%+v, %v)", redisConn, err)
	}
	if resolved, err := c.ResolveRedisConnection(ctx, "cache"); err != nil || resolved.ID != 3 {
		t.Fatalf("ResolveRedisConnection() = (%+v, %v)", resolved, err)
	}
	if err := c.DeleteRedisConnection(ctx, 3); err != nil {
		t.Fatalf("DeleteRedisConnection() error = %v", err)
	}
}
