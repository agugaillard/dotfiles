package cmd

import (
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/output"
)

func newSettingsSQLCmd(app *App) *cobra.Command {
	sqlCmd := &cobra.Command{
		Use:     "sql",
		Aliases: []string{"connections", "connection", "db"},
		Short:   "Manage SQL database connections (/api/settings/connections)",
		Long:    "List, inspect, create, update, and delete PostgreSQL, MySQL, and SQLite connections.",
	}

	sqlCmd.AddCommand(
		newSettingsSQLListCmd(app),
		newSettingsSQLGetCmd(app),
		newSettingsSQLCreateCmd(app),
		newSettingsSQLUpdateCmd(app),
		newSettingsSQLDeleteCmd(app),
	)
	return sqlCmd
}

func newSettingsSQLListCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "list",
		Aliases: []string{"ls"},
		Short:   "List configured SQL connections",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			conns, err := app.newClient(cfg).ListConnections(cmd.Context())
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), conns)
			}

			w := cmd.OutOrStdout()
			if len(conns) == 0 {
				fmt.Fprintln(w, "No SQL connections configured.")
				return nil
			}
			for _, conn := range conns {
				fmt.Fprintf(w, "#%-4d [%-8s] %-22s %s\n", conn.ID, conn.Driver, conn.Name, summarizeSQLConnection(conn))
			}
			return nil
		},
	}
}

func newSettingsSQLGetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "get <id-or-name>",
		Aliases: []string{"show"},
		Short:   "Show details of a SQL connection",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			conn, err := app.newClient(cfg).ResolveConnection(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), conn)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "SQL Connection #%d [%s]: %s\n", conn.ID, conn.Driver, conn.Name)
			fmt.Fprintf(w, "  target:      %s\n", summarizeSQLConnection(*conn))
			if conn.Username != nil && *conn.Username != "" {
				fmt.Fprintf(w, "  username:    %s\n", *conn.Username)
			}
			fmt.Fprintf(w, "  ssl:         %t\n", conn.SSL)
			fmt.Fprintf(w, "  hasPassword: %t\n", conn.HasPassword)
			return nil
		},
	}
}

type sqlConnFlags struct {
	name     string
	driver   string
	host     string
	port     int
	database string
	username string
	password string
	ssl      bool
	filePath string
	jsonFile string
}

func registerSQLConnFlags(cmd *cobra.Command, f *sqlConnFlags) {
	cmd.Flags().StringVar(&f.name, "name", "", "Connection name")
	cmd.Flags().StringVar(&f.driver, "driver", "", "Driver: postgres, mysql, or sqlite")
	cmd.Flags().StringVar(&f.host, "host", "", "Database host (postgres/mysql)")
	cmd.Flags().IntVar(&f.port, "port", 0, "Database port (defaults: 5432 postgres, 3306 mysql)")
	cmd.Flags().StringVar(&f.database, "database", "", "Database name (postgres/mysql)")
	cmd.Flags().StringVar(&f.username, "username", "", "Database username")
	cmd.Flags().StringVar(&f.password, "password", "", "Database password")
	cmd.Flags().BoolVar(&f.ssl, "ssl", false, "Enable SSL")
	cmd.Flags().StringVar(&f.filePath, "sqlite-path", "", "SQLite database file path (driver=sqlite)")
	cmd.Flags().StringVarP(&f.jsonFile, "file", "f", "", "JSON file with connection definition (or '-' for stdin)")
}

func newSettingsSQLCreateCmd(app *App) *cobra.Command {
	var f sqlConnFlags

	cmd := &cobra.Command{
		Use:     "create [name]",
		Aliases: []string{"add"},
		Short:   "Create a SQL connection",
		Args:    cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			var input client.DbConnectionInput
			if f.jsonFile != "" {
				data, err := readInputFile(cmd, f.jsonFile)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &input); err != nil {
					return fmt.Errorf("parse SQL connection JSON: %w", err)
				}
			}

			flags := cmd.Flags()
			if len(args) == 1 && strings.TrimSpace(args[0]) != "" {
				input.Name = args[0]
			}
			if flags.Changed("name") {
				input.Name = f.name
			}
			if flags.Changed("driver") {
				input.Driver = f.driver
			}
			if flags.Changed("host") {
				input.Host = f.host
			}
			if flags.Changed("port") {
				input.Port = f.port
			}
			if flags.Changed("database") {
				input.Database = f.database
			}
			if flags.Changed("username") {
				input.Username = f.username
			}
			if flags.Changed("password") {
				input.Password = f.password
			}
			if flags.Changed("ssl") {
				input.SSL = f.ssl
			}
			if flags.Changed("sqlite-path") {
				input.FilePath = f.filePath
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			created, err := app.newClient(cfg).CreateConnection(cmd.Context(), input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), created)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Created SQL connection #%d [%s]: %s\n", created.ID, created.Driver, created.Name)
			return nil
		},
	}

	registerSQLConnFlags(cmd, &f)
	return cmd
}

func newSettingsSQLUpdateCmd(app *App) *cobra.Command {
	var f sqlConnFlags

	cmd := &cobra.Command{
		Use:   "update <id-or-name>",
		Short: "Update a SQL connection (preserves unchanged fields and existing password)",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			existing, err := c.ResolveConnection(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			input := client.DbConnectionInput{
				Name:     existing.Name,
				Driver:   existing.Driver,
				Host:     derefStr(existing.Host),
				Port:     derefInt(existing.Port),
				Database: derefStr(existing.Database),
				Username: derefStr(existing.Username),
				SSL:      existing.SSL,
				FilePath: derefStr(existing.FilePath),
			}

			flags := cmd.Flags()
			changed := false
			if f.jsonFile != "" {
				data, err := readInputFile(cmd, f.jsonFile)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &input); err != nil {
					return fmt.Errorf("parse SQL connection JSON: %w", err)
				}
				changed = true
			}
			if flags.Changed("name") {
				input.Name = f.name
				changed = true
			}
			if flags.Changed("driver") {
				input.Driver = f.driver
				changed = true
			}
			if flags.Changed("host") {
				input.Host = f.host
				changed = true
			}
			if flags.Changed("port") {
				input.Port = f.port
				changed = true
			}
			if flags.Changed("database") {
				input.Database = f.database
				changed = true
			}
			if flags.Changed("username") {
				input.Username = f.username
				changed = true
			}
			if flags.Changed("password") {
				input.Password = f.password
				changed = true
			}
			if flags.Changed("ssl") {
				input.SSL = f.ssl
				changed = true
			}
			if flags.Changed("sqlite-path") {
				input.FilePath = f.filePath
				changed = true
			}

			if !changed {
				return errors.New("specify at least one field to update (e.g. --host, --port, --database, --ssl, --file)")
			}

			updated, err := c.UpdateConnection(cmd.Context(), existing.ID, input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), updated)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Updated SQL connection #%d [%s]: %s\n", updated.ID, updated.Driver, updated.Name)
			return nil
		},
	}

	registerSQLConnFlags(cmd, &f)
	return cmd
}

func newSettingsSQLDeleteCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "delete <id-or-name>",
		Aliases: []string{"rm"},
		Short:   "Delete a SQL connection",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveConnection(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if err := c.DeleteConnection(cmd.Context(), target.ID); err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"deleted": map[string]any{"id": target.ID, "name": target.Name, "driver": target.Driver},
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Deleted SQL connection #%d: %s\n", target.ID, target.Name)
			return nil
		},
	}
}

// ------------------------------------------------------------------ Redis

func newSettingsRedisCmd(app *App) *cobra.Command {
	redisCmd := &cobra.Command{
		Use:   "redis",
		Short: "Manage Redis connections (/api/settings/redis)",
		Long:  "List, inspect, create, update, and delete saved Redis connections.",
	}

	redisCmd.AddCommand(
		newSettingsRedisListCmd(app),
		newSettingsRedisGetCmd(app),
		newSettingsRedisCreateCmd(app),
		newSettingsRedisUpdateCmd(app),
		newSettingsRedisDeleteCmd(app),
	)
	return redisCmd
}

func newSettingsRedisListCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "list",
		Aliases: []string{"ls"},
		Short:   "List configured Redis connections",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			conns, err := app.newClient(cfg).ListRedisConnections(cmd.Context())
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), conns)
			}

			w := cmd.OutOrStdout()
			if len(conns) == 0 {
				fmt.Fprintln(w, "No Redis connections configured.")
				return nil
			}
			for _, conn := range conns {
				var flags []string
				if conn.TLS {
					flags = append(flags, "tls")
				}
				if conn.ReadOnly {
					flags = append(flags, "ro")
				}
				suffix := ""
				if len(flags) > 0 {
					suffix = " [" + strings.Join(flags, ",") + "]"
				}
				fmt.Fprintf(w, "#%-4d %-22s %s:%d/db%d%s\n", conn.ID, conn.Name, conn.Host, conn.Port, conn.DB, suffix)
			}
			return nil
		},
	}
}

func newSettingsRedisGetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "get <id-or-name>",
		Aliases: []string{"show"},
		Short:   "Show details of a Redis connection",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			conn, err := app.newClient(cfg).ResolveRedisConnection(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), conn)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Redis Connection #%d: %s\n", conn.ID, conn.Name)
			fmt.Fprintf(w, "  address:     %s:%d/db%d\n", conn.Host, conn.Port, conn.DB)
			if conn.Username != nil && *conn.Username != "" {
				fmt.Fprintf(w, "  username:    %s\n", *conn.Username)
			}
			fmt.Fprintf(w, "  tls:         %t\n", conn.TLS)
			fmt.Fprintf(w, "  readOnly:    %t\n", conn.ReadOnly)
			fmt.Fprintf(w, "  hasPassword: %t\n", conn.HasPassword)
			return nil
		},
	}
}

type redisConnFlags struct {
	name     string
	host     string
	port     int
	db       int
	username string
	password string
	tls      bool
	readOnly bool
	jsonFile string
}

func registerRedisConnFlags(cmd *cobra.Command, f *redisConnFlags) {
	cmd.Flags().StringVar(&f.name, "name", "", "Connection name")
	cmd.Flags().StringVar(&f.host, "host", "", "Redis host")
	cmd.Flags().IntVar(&f.port, "port", 6379, "Redis port")
	cmd.Flags().IntVar(&f.db, "db", 0, "Redis database index (0-128)")
	cmd.Flags().StringVar(&f.username, "username", "", "Redis ACL username")
	cmd.Flags().StringVar(&f.password, "password", "", "Redis password")
	cmd.Flags().BoolVar(&f.tls, "tls", false, "Enable TLS")
	cmd.Flags().BoolVar(&f.readOnly, "read-only", false, "Enable read-only lock")
	cmd.Flags().StringVarP(&f.jsonFile, "file", "f", "", "JSON file with Redis connection definition (or '-' for stdin)")
}

func newSettingsRedisCreateCmd(app *App) *cobra.Command {
	var f redisConnFlags

	cmd := &cobra.Command{
		Use:     "create [name]",
		Aliases: []string{"add"},
		Short:   "Create a Redis connection",
		Args:    cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			input := client.RedisConnectionInput{Port: 6379}
			if f.jsonFile != "" {
				data, err := readInputFile(cmd, f.jsonFile)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &input); err != nil {
					return fmt.Errorf("parse Redis connection JSON: %w", err)
				}
			}

			flags := cmd.Flags()
			if len(args) == 1 && strings.TrimSpace(args[0]) != "" {
				input.Name = args[0]
			}
			if flags.Changed("name") {
				input.Name = f.name
			}
			if flags.Changed("host") {
				input.Host = f.host
			}
			if flags.Changed("port") {
				input.Port = f.port
			}
			if flags.Changed("db") {
				input.DB = f.db
			}
			if flags.Changed("username") {
				input.Username = f.username
			}
			if flags.Changed("password") {
				input.Password = f.password
			}
			if flags.Changed("tls") {
				input.TLS = f.tls
			}
			if flags.Changed("read-only") {
				input.ReadOnly = f.readOnly
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			created, err := app.newClient(cfg).CreateRedisConnection(cmd.Context(), input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), created)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Created Redis connection #%d: %s (%s:%d/db%d)\n",
				created.ID, created.Name, created.Host, created.Port, created.DB)
			return nil
		},
	}

	registerRedisConnFlags(cmd, &f)
	return cmd
}

func newSettingsRedisUpdateCmd(app *App) *cobra.Command {
	var f redisConnFlags

	cmd := &cobra.Command{
		Use:   "update <id-or-name>",
		Short: "Update a Redis connection (preserves unchanged fields and existing password)",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			existing, err := c.ResolveRedisConnection(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			input := client.RedisConnectionInput{
				Name:     existing.Name,
				Host:     existing.Host,
				Port:     existing.Port,
				DB:       existing.DB,
				Username: derefStr(existing.Username),
				TLS:      existing.TLS,
				ReadOnly: existing.ReadOnly,
			}

			flags := cmd.Flags()
			changed := false
			if f.jsonFile != "" {
				data, err := readInputFile(cmd, f.jsonFile)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &input); err != nil {
					return fmt.Errorf("parse Redis connection JSON: %w", err)
				}
				changed = true
			}
			if flags.Changed("name") {
				input.Name = f.name
				changed = true
			}
			if flags.Changed("host") {
				input.Host = f.host
				changed = true
			}
			if flags.Changed("port") {
				input.Port = f.port
				changed = true
			}
			if flags.Changed("db") {
				input.DB = f.db
				changed = true
			}
			if flags.Changed("username") {
				input.Username = f.username
				changed = true
			}
			if flags.Changed("password") {
				input.Password = f.password
				changed = true
			}
			if flags.Changed("tls") {
				input.TLS = f.tls
				changed = true
			}
			if flags.Changed("read-only") {
				input.ReadOnly = f.readOnly
				changed = true
			}

			if !changed {
				return errors.New("specify at least one field to update (e.g. --host, --port, --db, --tls, --read-only, --file)")
			}

			updated, err := c.UpdateRedisConnection(cmd.Context(), existing.ID, input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), updated)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Updated Redis connection #%d: %s (%s:%d/db%d)\n",
				updated.ID, updated.Name, updated.Host, updated.Port, updated.DB)
			return nil
		},
	}

	registerRedisConnFlags(cmd, &f)
	return cmd
}

func newSettingsRedisDeleteCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "delete <id-or-name>",
		Aliases: []string{"rm"},
		Short:   "Delete a Redis connection",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveRedisConnection(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if err := c.DeleteRedisConnection(cmd.Context(), target.ID); err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"deleted": map[string]any{"id": target.ID, "name": target.Name},
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Deleted Redis connection #%d: %s\n", target.ID, target.Name)
			return nil
		},
	}
}

func summarizeSQLConnection(c client.DbConnection) string {
	if c.Driver == "sqlite" {
		if c.FilePath != nil && *c.FilePath != "" {
			return *c.FilePath
		}
		return "-"
	}
	host := derefStr(c.Host)
	if host == "" {
		host = "-"
	}
	db := derefStr(c.Database)
	if db == "" {
		db = "-"
	}
	if c.Port != nil {
		return fmt.Sprintf("%s:%d/%s", host, *c.Port, db)
	}
	return fmt.Sprintf("%s/%s", host, db)
}

func derefStr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}
