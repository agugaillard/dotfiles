package cmd

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strconv"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/config"
	"xj/cli/internal/output"
)

func newProfilesCmd(app *App) *cobra.Command {
	profilesCmd := &cobra.Command{
		Use:     "profiles",
		Aliases: []string{"profile"},
		Short:   "Manage xj dashboard profiles",
		Long:    "List, create, update, delete, switch, export, and import xj dashboard profiles.",
	}

	profilesCmd.AddCommand(
		newProfilesListCmd(app),
		newProfilesCreateCmd(app),
		newProfilesUpdateCmd(app),
		newProfilesDeleteCmd(app),
		newProfilesUseCmd(app),
		newProfilesExportCmd(app),
		newProfilesImportCmd(app),
	)

	return profilesCmd
}

func newProfilesListCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "list",
		Aliases: []string{"ls"},
		Short:   "List dashboard profiles",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			profiles, err := c.ListProfiles(cmd.Context())
			if err != nil {
				return err
			}

			activeID := matchActiveProfileID(profiles, cfg.Profile)
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"activeProfileId": activeID,
					"profiles":        profiles,
				})
			}

			w := cmd.OutOrStdout()
			if len(profiles) == 0 {
				fmt.Fprintln(w, "No profiles found.")
				return nil
			}
			for _, p := range profiles {
				marker := " "
				if p.ID == activeID {
					marker = "*"
				}
				colorStr := "-"
				if p.Color != nil && *p.Color != "" {
					colorStr = *p.Color
				}
				kindStr := "personal"
				if p.IsWork {
					kindStr = "work"
				}
				fmt.Fprintf(w, "%s %-4d %-24s %-10s %s\n", marker, p.ID, p.Name, kindStr, colorStr)
			}
			return nil
		},
	}
}

func newProfilesCreateCmd(app *App) *cobra.Command {
	var color string
	var work bool
	var use bool

	cmd := &cobra.Command{
		Use:   "create <name>",
		Short: "Create a new dashboard profile",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			created, err := c.CreateProfile(cmd.Context(), args[0], color, work)
			if err != nil {
				return err
			}

			if use {
				if err := persistActiveProfile(app.configPath, created.Name); err != nil {
					return fmt.Errorf("profile %q (id=%d) was created, but updating local config failed: %w", created.Name, created.ID, err)
				}
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"profile": created,
					"active":  use,
				})
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Created profile %q (id=%d", created.Name, created.ID)
			if created.IsWork {
				fmt.Fprint(w, ", work")
			}
			if created.Color != nil && *created.Color != "" {
				fmt.Fprintf(w, ", color=%s", *created.Color)
			}
			fmt.Fprintln(w, ")")
			if use {
				fmt.Fprintf(w, "Set active profile to %q\n", created.Name)
			}
			return nil
		},
	}

	cmd.Flags().StringVar(&color, "color", "", "Optional profile color (#rrggbb or 'mono')")
	cmd.Flags().BoolVar(&work, "work", false, "Mark profile as a work profile")
	cmd.Flags().BoolVar(&use, "use", false, "Set the newly created profile as the active CLI profile")
	return cmd
}

func newProfilesUpdateCmd(app *App) *cobra.Command {
	var name string
	var color string
	var clearColor bool
	var work bool
	var personal bool

	cmd := &cobra.Command{
		Use:   "update <id-or-name>",
		Short: "Update a dashboard profile's name, color, or work/personal type",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			flags := cmd.Flags()
			nameChanged := flags.Changed("name")
			colorChanged := flags.Changed("color")
			if work && personal {
				return errors.New("cannot combine --work and --personal")
			}
			if !nameChanged && !colorChanged && !clearColor && !work && !personal {
				return errors.New("specify at least one of --name, --color, --clear-color, --work, or --personal")
			}
			if colorChanged && clearColor {
				return errors.New("cannot combine --color and --clear-color")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, _, err := c.ResolveProfile(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			var input client.ProfileUpdateInput
			if nameChanged {
				input.Name = &name
			}
			if clearColor {
				empty := ""
				input.Color = &empty
			} else if colorChanged {
				input.Color = &color
			}
			if work {
				v := true
				input.IsWork = &v
			} else if personal {
				v := false
				input.IsWork = &v
			}

			updated, err := c.UpdateProfile(cmd.Context(), target.ID, input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"profile": updated,
				})
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Updated profile %q (id=%d", updated.Name, updated.ID)
			if updated.IsWork {
				fmt.Fprint(w, ", work")
			}
			if updated.Color != nil && *updated.Color != "" {
				fmt.Fprintf(w, ", color=%s", *updated.Color)
			}
			fmt.Fprintln(w, ")")
			return nil
		},
	}

	cmd.Flags().StringVar(&name, "name", "", "New profile name")
	cmd.Flags().StringVar(&color, "color", "", "New profile color (#rrggbb or 'mono')")
	cmd.Flags().BoolVar(&clearColor, "clear-color", false, "Clear the profile color")
	cmd.Flags().BoolVar(&work, "work", false, "Mark profile as a work profile")
	cmd.Flags().BoolVar(&personal, "personal", false, "Mark profile as a personal profile")
	return cmd
}

func newProfilesDeleteCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "delete <id-or-name>",
		Aliases: []string{"rm"},
		Short:   "Delete a dashboard profile",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, _, err := c.ResolveProfile(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if err := c.DeleteProfile(cmd.Context(), target.ID); err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"deleted": target,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Deleted profile %q (id=%d)\n", target.Name, target.ID)
			return nil
		},
	}
}

func newProfilesUseCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "use <id-or-name>",
		Short: "Switch the active profile in local CLI config",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, _, err := c.ResolveProfile(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			if err := persistActiveProfile(app.configPath, target.Name); err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"profile": target,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Active profile set to %q (id=%d)\n", target.Name, target.ID)
			return nil
		},
	}
}

func newProfilesExportCmd(app *App) *cobra.Command {
	var filePath string

	cmd := &cobra.Command{
		Use:   "export <id-or-name>",
		Short: "Export a dashboard profile as JSON",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, _, err := c.ResolveProfile(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			raw, err := c.ExportProfile(cmd.Context(), target.ID)
			if err != nil {
				return err
			}

			var pretty bytes.Buffer
			if err := json.Indent(&pretty, raw, "", "  "); err != nil {
				return fmt.Errorf("format profile export: %w", err)
			}
			pretty.WriteByte('\n')

			if filePath != "" {
				if err := os.MkdirAll(filepath.Dir(filePath), 0o700); err != nil {
					return fmt.Errorf("create export directory: %w", err)
				}
				if err := os.WriteFile(filePath, pretty.Bytes(), 0o600); err != nil {
					return fmt.Errorf("write export file %s: %w", filePath, err)
				}
				if cfg.Output == "json" {
					return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
						"ok":      true,
						"profile": target,
						"file":    filePath,
					})
				}
				fmt.Fprintf(cmd.OutOrStdout(), "Exported profile %q (id=%d) to %s\n", target.Name, target.ID, filePath)
				return nil
			}

			_, err = cmd.OutOrStdout().Write(pretty.Bytes())
			return err
		},
	}

	cmd.Flags().StringVarP(&filePath, "file", "f", "", "Write exported profile JSON to a file (0600)")
	return cmd
}

func newProfilesImportCmd(app *App) *cobra.Command {
	var use bool

	cmd := &cobra.Command{
		Use:   "import <file>",
		Short: "Import a dashboard profile from a JSON file (or '-' for stdin)",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}

			var data []byte
			if args[0] == "-" {
				data, err = io.ReadAll(cmd.InOrStdin())
			} else {
				data, err = os.ReadFile(args[0])
			}
			if err != nil {
				return fmt.Errorf("read profile import: %w", err)
			}

			c := app.newClient(cfg)
			imported, err := c.ImportProfile(cmd.Context(), json.RawMessage(data))
			if err != nil {
				return err
			}

			if use {
				if err := persistActiveProfile(app.configPath, imported.Name); err != nil {
					return fmt.Errorf("profile %q (id=%d) was imported, but updating local config failed: %w", imported.Name, imported.ID, err)
				}
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"profile": imported,
					"active":  use,
				})
			}

			fmt.Fprintf(cmd.OutOrStdout(), "Imported profile %q (id=%d)\n", imported.Name, imported.ID)
			if use {
				fmt.Fprintf(cmd.OutOrStdout(), "Set active profile to %q\n", imported.Name)
			}
			return nil
		},
	}

	cmd.Flags().BoolVar(&use, "use", false, "Set the imported profile as the active CLI profile")
	return cmd
}

func persistActiveProfile(flagPath, profileName string) error {
	path, err := config.ResolvePath(flagPath)
	if err != nil {
		return err
	}
	fc, _, err := config.LoadFile(path)
	if err != nil {
		return err
	}
	if err := config.SetKey(&fc, "profile", profileName); err != nil {
		return err
	}
	return config.SaveFile(path, fc)
}

func matchActiveProfileID(profiles []client.Profile, configured string) int {
	trimmed := strings.TrimSpace(configured)
	if trimmed == "" {
		for _, p := range profiles {
			if p.ID == 1 {
				return p.ID
			}
		}
		if len(profiles) > 0 {
			return profiles[0].ID
		}
		return 0
	}
	if id, err := strconv.Atoi(trimmed); err == nil {
		for _, p := range profiles {
			if p.ID == id {
				return p.ID
			}
		}
	}
	for _, p := range profiles {
		if strings.EqualFold(p.Name, trimmed) {
			return p.ID
		}
	}
	return 0
}
