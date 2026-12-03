package cmd

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/config"
	"xj/cli/internal/output"
)

func newConfigCmd(app *App) *cobra.Command {
	cfgCmd := &cobra.Command{
		Use:   "config",
		Short: "Configure the xj webapp connection and CLI defaults",
		Long:  "Manage the local xj CLI configuration (webapp URL, default profile, timeout, and output format) and verify connectivity.",
	}

	cfgCmd.AddCommand(
		newConfigInitCmd(app),
		newConfigShowCmd(app),
		newConfigGetCmd(app),
		newConfigSetCmd(app),
		newConfigUnsetCmd(app),
		newConfigResetCmd(app),
		newConfigPathCmd(app),
		newConfigCheckCmd(app),
	)

	return cfgCmd
}

type checkResult struct {
	OK       bool                  `json:"ok"`
	URL      string                `json:"url"`
	Health   client.HealthResponse `json:"health"`
	Profile  *client.Profile       `json:"profile,omitempty"`
	Profiles []client.Profile      `json:"profiles"`
}

func runConnectionCheck(ctx context.Context, c *client.Client, configuredProfile string) (checkResult, error) {
	health, err := c.Health(ctx)
	if err != nil {
		return checkResult{}, fmt.Errorf("cannot reach xj webapp at %s: %w", c.BaseURL(), err)
	}
	if !health.OK {
		return checkResult{}, fmt.Errorf("xj webapp at %s reported unhealthy status", c.BaseURL())
	}

	profile, profiles, err := c.ResolveProfile(ctx, configuredProfile)
	if err != nil {
		return checkResult{}, err
	}

	return checkResult{
		OK:       true,
		URL:      c.BaseURL(),
		Health:   health,
		Profile:  profile,
		Profiles: profiles,
	}, nil
}

func newConfigInitCmd(app *App) *cobra.Command {
	var defaultOutput string
	var noCheck bool

	cmd := &cobra.Command{
		Use:   "init",
		Short: "Initialize or update the xj CLI configuration",
		Long:  "Create or update the local configuration file for connecting to the xj webapp. Verifies connectivity and profile unless --no-check is passed.",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			path, err := config.ResolvePath(app.configPath)
			if err != nil {
				return err
			}
			fc, _, err := config.LoadFile(path)
			if err != nil {
				return err
			}
			effective, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}

			// Start from existing file config, applying explicit flags or ensuring URL is populated.
			flags := cmd.Flags()
			if flags.Changed("url") {
				if err := config.SetKey(&fc, "url", app.urlFlag); err != nil {
					return err
				}
			} else if fc.URL == "" {
				if err := config.SetKey(&fc, "url", effective.URL); err != nil {
					return err
				}
			}

			if flags.Changed("profile") {
				if err := config.SetKey(&fc, "profile", app.profile); err != nil {
					return err
				}
			}
			if flags.Changed("timeout") {
				if err := config.SetKey(&fc, "timeout", app.timeout); err != nil {
					return err
				}
			}
			if flags.Changed("default-output") {
				if err := config.SetKey(&fc, "output", defaultOutput); err != nil {
					return err
				}
			}

			timeout := effective.Timeout
			if fc.Timeout != "" {
				if parsed, err := config.ParseTimeout(fc.Timeout); err == nil {
					timeout = parsed
				}
			}

			var check *checkResult
			if !noCheck {
				c := client.New(fc.URL, fc.Profile, timeout)
				res, err := runConnectionCheck(cmd.Context(), c, fc.Profile)
				if err != nil {
					return fmt.Errorf("%w (use --no-check to save without verifying)", err)
				}
				check = &res
			}

			if err := config.SaveFile(path, fc); err != nil {
				return err
			}

			outFmt := effective.Output
			if outFmt == "json" {
				payload := map[string]any{
					"ok":      true,
					"path":    path,
					"config":  fc,
					"checked": !noCheck,
				}
				if check != nil {
					payload["check"] = check
				}
				return output.WriteJSON(cmd.OutOrStdout(), payload)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Saved configuration to %s\n", path)
			fmt.Fprintf(w, "  url:     %s\n", fc.URL)
			if fc.Profile != "" {
				fmt.Fprintf(w, "  profile: %s\n", fc.Profile)
			}
			if fc.Timeout != "" {
				fmt.Fprintf(w, "  timeout: %s\n", fc.Timeout)
			}
			if fc.Output != "" {
				fmt.Fprintf(w, "  output:  %s\n", fc.Output)
			}
			if check != nil && check.Profile != nil {
				fmt.Fprintf(w, "Verified connection to %s (profile: %s #%d, node: %s)\n",
					check.URL, check.Profile.Name, check.Profile.ID, check.Health.Node)
			}
			return nil
		},
	}

	cmd.Flags().StringVar(&defaultOutput, "default-output", "", "Persist default output format (text or json)")
	cmd.Flags().BoolVar(&noCheck, "no-check", false, "Save configuration without checking webapp connectivity")
	return cmd
}

func newConfigShowCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "show",
		Short: "Show effective configuration and value sources",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), cfg)
			}

			w := cmd.OutOrStdout()
			status := "not created"
			if cfg.FileExists {
				status = "present"
			}
			profileVal := cfg.Profile
			if profileVal == "" {
				profileVal = "(server default)"
			}
			fmt.Fprintf(w, "Config file: %s (%s)\n", cfg.Path, status)
			fmt.Fprintf(w, "  url:     %-30s [%s]\n", cfg.URL, cfg.Sources["url"])
			fmt.Fprintf(w, "  profile: %-30s [%s]\n", profileVal, cfg.Sources["profile"])
			fmt.Fprintf(w, "  timeout: %-30s [%s]\n", cfg.TimeoutStr, cfg.Sources["timeout"])
			fmt.Fprintf(w, "  output:  %-30s [%s]\n", cfg.Output, cfg.Sources["output"])
			return nil
		},
	}
}

func newConfigGetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:       "get <key>",
		Short:     "Get the effective value of a configuration key",
		Long:      "Print the effective value for one of: " + strings.Join(config.ValidKeys, ", ") + ".",
		Args:      cobra.ExactArgs(1),
		ValidArgs: config.ValidKeys,
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			key := strings.ToLower(strings.TrimSpace(args[0]))
			val, src, err := config.GetKey(cfg, key)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"key":    key,
					"value":  val,
					"source": src,
				})
			}
			fmt.Fprintln(cmd.OutOrStdout(), val)
			return nil
		},
	}
}

func newConfigSetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:       "set <key> <value>",
		Short:     "Set a configuration value in the config file",
		Long:      "Validate and persist a configuration key (" + strings.Join(config.ValidKeys, ", ") + ") to the local config file.",
		Args:      cobra.ExactArgs(2),
		ValidArgs: config.ValidKeys,
		RunE: func(cmd *cobra.Command, args []string) error {
			path, err := config.ResolvePath(app.configPath)
			if err != nil {
				return err
			}
			fc, _, err := config.LoadFile(path)
			if err != nil {
				return err
			}

			key := strings.ToLower(strings.TrimSpace(args[0]))
			if err := config.SetKey(&fc, key, args[1]); err != nil {
				return err
			}
			if err := config.SaveFile(path, fc); err != nil {
				return err
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			savedVal := fileConfigValue(fc, key)
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":    true,
					"path":  path,
					"key":   key,
					"value": savedVal,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Set %s = %s\n", key, savedVal)
			return nil
		},
	}
}

func newConfigUnsetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:       "unset <key>",
		Short:     "Remove a key from the config file",
		Args:      cobra.ExactArgs(1),
		ValidArgs: config.ValidKeys,
		RunE: func(cmd *cobra.Command, args []string) error {
			path, err := config.ResolvePath(app.configPath)
			if err != nil {
				return err
			}
			fc, exists, err := config.LoadFile(path)
			if err != nil {
				return err
			}

			key := strings.ToLower(strings.TrimSpace(args[0]))
			if err := config.UnsetKey(&fc, key); err != nil {
				return err
			}
			if exists {
				if err := config.SaveFile(path, fc); err != nil {
					return err
				}
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":   true,
					"path": path,
					"key":  key,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Unset %s\n", key)
			return nil
		},
	}
}

func newConfigResetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "reset",
		Short: "Delete the local config file and revert to defaults",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			path, err := config.ResolvePath(app.configPath)
			if err != nil {
				return err
			}
			// Determine output format before removing the file so --json / file output is honored.
			outFmt := config.DefaultOutput
			if cfg, loadErr := app.loadConfig(cmd); loadErr == nil {
				outFmt = cfg.Output
			} else if app.jsonFlag {
				outFmt = "json"
			}

			removed, err := config.RemoveFile(path)
			if err != nil {
				return err
			}
			if outFmt == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"path":    path,
					"removed": removed,
				})
			}
			if removed {
				fmt.Fprintf(cmd.OutOrStdout(), "Removed %s\n", path)
			} else {
				fmt.Fprintf(cmd.OutOrStdout(), "Config file does not exist (%s)\n", path)
			}
			return nil
		},
	}
}

func newConfigPathCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "path",
		Short: "Print the resolved config file path",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			path, err := config.ResolvePath(app.configPath)
			if err != nil {
				return err
			}
			outFmt := config.DefaultOutput
			if cfg, loadErr := app.loadConfig(cmd); loadErr == nil {
				outFmt = cfg.Output
			} else if app.jsonFlag {
				outFmt = "json"
			}

			if outFmt == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]string{
					"path": path,
				})
			}
			fmt.Fprintln(cmd.OutOrStdout(), path)
			return nil
		},
	}
}

func newConfigCheckCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "check",
		Short: "Verify connectivity to the configured xj webapp and profile",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if cfg.URL == "" {
				return errors.New("webapp url is not configured")
			}

			res, err := runConnectionCheck(cmd.Context(), app.newClient(cfg), cfg.Profile)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), res)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "OK %s (%s, node %s, uptime %ds)\n",
				res.URL, res.Health.Name, res.Health.Node, res.Health.UptimeSeconds)
			if res.Profile != nil {
				fmt.Fprintf(w, "Active profile: %s (id=%d)\n", res.Profile.Name, res.Profile.ID)
			}
			if len(res.Profiles) > 0 {
				names := make([]string, 0, len(res.Profiles))
				for _, p := range res.Profiles {
					names = append(names, fmt.Sprintf("%d:%s", p.ID, p.Name))
				}
				fmt.Fprintf(w, "Available profiles: %s\n", strings.Join(names, ", "))
			}
			return nil
		},
	}
}

func fileConfigValue(fc config.FileConfig, key string) string {
	switch key {
	case "url":
		return fc.URL
	case "profile":
		return fc.Profile
	case "timeout":
		return fc.Timeout
	case "output":
		return fc.Output
	default:
		return ""
	}
}
