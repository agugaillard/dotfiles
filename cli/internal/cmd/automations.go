package cmd

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/output"
)

func newAutomationsCmd(app *App) *cobra.Command {
	autoCmd := &cobra.Command{
		Use:     "automations",
		Aliases: []string{"automation", "auto"},
		Short:   "Manage scheduled automations, runs, cron generation, and run metadata",
		Long:    "List, create, update, enable/disable, run, inspect history, generate cron expressions, and manage JSON metadata for automation runs.",
	}

	autoCmd.AddCommand(
		newAutomationsListCmd(app),
		newAutomationsGetCmd(app),
		newAutomationsCreateCmd(app),
		newAutomationsUpdateCmd(app),
		newAutomationsToggleCmd(app, true),
		newAutomationsToggleCmd(app, false),
		newAutomationsDeleteCmd(app),
		newAutomationsRunCmd(app),
		newAutomationsRunsCmd(app),
		newAutomationsCronCmd(app),
		newAutomationsMetadataCmd(app),
	)

	return autoCmd
}

func newAutomationsListCmd(app *App) *cobra.Command {
	var kindFilter string
	var enabledOnly bool
	var disabledOnly bool

	cmd := &cobra.Command{
		Use:     "list",
		Aliases: []string{"ls"},
		Short:   "List automations",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			if enabledOnly && disabledOnly {
				return errors.New("cannot combine --enabled and --disabled")
			}
			var normKind string
			if strings.TrimSpace(kindFilter) != "" {
				k, err := client.ValidateAutomationKind(kindFilter)
				if err != nil {
					return err
				}
				normKind = k
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			items, err := app.newClient(cfg).ListAutomations(cmd.Context())
			if err != nil {
				return err
			}

			filtered := make([]client.Automation, 0, len(items))
			for _, a := range items {
				if normKind != "" && a.Kind != normKind {
					continue
				}
				if enabledOnly && !a.Enabled {
					continue
				}
				if disabledOnly && a.Enabled {
					continue
				}
				filtered = append(filtered, a)
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), filtered)
			}

			w := cmd.OutOrStdout()
			if len(filtered) == 0 {
				fmt.Fprintln(w, "No automations found.")
				return nil
			}
			for _, a := range filtered {
				state := "on "
				if !a.Enabled {
					state = "off"
				}
				last := "-"
				if a.LastStatus != nil && *a.LastStatus != "" {
					last = *a.LastStatus
				}
				fmt.Fprintf(w, "#%-4d [%s] [%-7s] %-26s %-18s runs=%d last=%s\n",
					a.ID, state, a.Kind, a.Name, formatScheduleSummary(a.Schedule), a.RunCount, last)
			}
			return nil
		},
	}

	cmd.Flags().StringVar(&kindFilter, "kind", "", "Filter by kind: prompt, command, or http")
	cmd.Flags().BoolVar(&enabledOnly, "enabled", false, "Only show enabled automations")
	cmd.Flags().BoolVar(&disabledOnly, "disabled", false, "Only show disabled automations")
	return cmd
}

func newAutomationsGetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "get <id-or-name>",
		Aliases: []string{"show"},
		Short:   "Show full details of an automation",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			a, err := app.newClient(cfg).ResolveAutomation(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), a)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Automation #%d: %s\n", a.ID, a.Name)
			if a.Description != "" {
				fmt.Fprintf(w, "  description: %s\n", a.Description)
			}
			fmt.Fprintf(w, "  kind:        %s\n", a.Kind)
			fmt.Fprintf(w, "  enabled:     %t\n", a.Enabled)
			fmt.Fprintf(w, "  schedule:    %s\n", formatScheduleSummary(a.Schedule))
			fmt.Fprintf(w, "  runs:        %d (last=%s)\n", a.RunCount, derefStrOrDash(a.LastStatus))
			fmt.Fprintf(w, "  target:      %s\n", a.Target)
			return nil
		},
	}
}

type automationFlags struct {
	name         string
	description  string
	kind         string
	target       string
	targetFile   string
	preset       string
	time         string
	weekday      string
	day          int
	cron         string
	enabled      bool
	disabled     bool
	metadata     string
	metadataFile string
	filePath     string
}

func registerAutomationFlags(cmd *cobra.Command, f *automationFlags) {
	cmd.Flags().StringVar(&f.name, "name", "", "Automation name")
	cmd.Flags().StringVar(&f.description, "description", "", "Automation description")
	cmd.Flags().StringVar(&f.kind, "kind", "", "Action kind: prompt, command, or http")
	cmd.Flags().StringVar(&f.target, "target", "", "Prompt text, shell command, or HTTP GET URL")
	cmd.Flags().StringVar(&f.targetFile, "target-file", "", "Read target from file (or '-' for stdin)")
	cmd.Flags().StringVar(&f.preset, "preset", "", "Schedule preset: daily, weekdays, weekly, monthly, or custom")
	cmd.Flags().StringVar(&f.time, "time", "", "Schedule time in HH:MM (24h, e.g. 09:00)")
	cmd.Flags().StringVar(&f.weekday, "weekday", "", "Weekday for weekly preset: mon, tue, wed, thu, fri, sat, sun")
	cmd.Flags().IntVar(&f.day, "day", 0, "Day of month (1-31) for monthly preset")
	cmd.Flags().StringVar(&f.cron, "cron", "", "5-field cron expression (implies --preset custom if --preset omitted)")
	cmd.Flags().BoolVar(&f.enabled, "enabled", false, "Enable the automation")
	cmd.Flags().BoolVar(&f.disabled, "disabled", false, "Disable the automation")
	cmd.Flags().StringVarP(&f.filePath, "file", "f", "", "JSON file with automation payload (or '-' for stdin)")
}

func registerRunMetadataFlags(cmd *cobra.Command, f *automationFlags) {
	cmd.Flags().StringVar(&f.metadata, "metadata", "", "JSON metadata payload for this run (e.g. '{\"cursor\":10}')")
	cmd.Flags().StringVar(&f.metadataFile, "metadata-file", "", "Read JSON metadata from file for this run (or '-' for stdin)")
}

func validateMutualExclusions(cmd *cobra.Command, f *automationFlags) error {
	flags := cmd.Flags()
	if flags.Changed("target") && flags.Changed("target-file") {
		return errors.New("cannot combine --target and --target-file")
	}
	if flags.Changed("metadata") && flags.Changed("metadata-file") {
		return errors.New("cannot combine --metadata and --metadata-file")
	}
	if f.enabled && f.disabled {
		return errors.New("cannot combine --enabled and --disabled")
	}
	return nil
}

func readMetadataFlags(cmd *cobra.Command, f *automationFlags) (json.RawMessage, bool, error) {
	flags := cmd.Flags()
	var raw []byte
	if flags.Changed("metadata") {
		raw = []byte(strings.TrimSpace(f.metadata))
	} else if flags.Changed("metadata-file") {
		data, err := readInputFile(cmd, f.metadataFile)
		if err != nil {
			return nil, false, err
		}
		raw = bytes.TrimSpace(data)
	} else {
		return nil, false, nil
	}

	if len(raw) == 0 {
		return json.RawMessage(`{}`), true, nil
	}
	if !json.Valid(raw) {
		return nil, false, errors.New("metadata must be valid JSON")
	}
	return json.RawMessage(raw), true, nil
}

func newAutomationsCreateCmd(app *App) *cobra.Command {
	var f automationFlags

	cmd := &cobra.Command{
		Use:     "create [name]",
		Aliases: []string{"add"},
		Short:   "Create a new scheduled automation",
		Args:    cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := validateMutualExclusions(cmd, &f); err != nil {
				return err
			}

			input := client.AutomationCreateInput{
				Schedule: client.AutomationSchedule{
					Preset:     "daily",
					Time:       "09:00",
					Weekday:    "mon",
					DayOfMonth: 1,
				},
			}

			flags := cmd.Flags()
			if flags.Changed("file") {
				data, err := readInputFile(cmd, f.filePath)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &input); err != nil {
					return fmt.Errorf("parse automation JSON: %w", err)
				}
			}

			if len(args) == 1 && strings.TrimSpace(args[0]) != "" {
				input.Name = args[0]
			}
			if flags.Changed("name") {
				input.Name = f.name
			}
			if flags.Changed("description") {
				input.Description = f.description
			}
			if flags.Changed("kind") {
				input.Kind = f.kind
			}
			if flags.Changed("target") {
				input.Target = f.target
			} else if flags.Changed("target-file") {
				data, err := readInputFile(cmd, f.targetFile)
				if err != nil {
					return err
				}
				input.Target = string(data)
			}

			if flags.Changed("cron") {
				input.Schedule.Cron = strings.TrimSpace(f.cron)
				if !flags.Changed("preset") {
					input.Schedule.Preset = "custom"
				}
			}
			if flags.Changed("preset") {
				input.Schedule.Preset = f.preset
			}
			if flags.Changed("time") {
				input.Schedule.Time = f.time
			}
			if flags.Changed("weekday") {
				input.Schedule.Weekday = f.weekday
			}
			if flags.Changed("day") {
				input.Schedule.DayOfMonth = f.day
			}

			if f.disabled {
				v := false
				input.Enabled = &v
			} else if f.enabled {
				v := true
				input.Enabled = &v
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			created, err := app.newClient(cfg).CreateAutomation(cmd.Context(), input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), created)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Created automation #%d [%s]: %s (%s)\n",
				created.ID, created.Kind, created.Name, formatScheduleSummary(created.Schedule))
			return nil
		},
	}

	registerAutomationFlags(cmd, &f)
	return cmd
}

func newAutomationsUpdateCmd(app *App) *cobra.Command {
	var f automationFlags

	cmd := &cobra.Command{
		Use:   "update <id-or-name>",
		Short: "Update an automation's action, schedule, or status",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := validateMutualExclusions(cmd, &f); err != nil {
				return err
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			existing, err := c.ResolveAutomation(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			var patch client.AutomationUpdateInput
			changed := false
			flags := cmd.Flags()

			if flags.Changed("file") {
				data, err := readInputFile(cmd, f.filePath)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &patch); err != nil {
					return fmt.Errorf("parse automation patch JSON: %w", err)
				}
				changed = true
			}

			if flags.Changed("name") {
				v := f.name
				patch.Name = &v
				changed = true
			}
			if flags.Changed("description") {
				v := f.description
				patch.Description = &v
				changed = true
			}
			if flags.Changed("kind") {
				v := f.kind
				patch.Kind = &v
				changed = true
			}
			if flags.Changed("target") {
				v := f.target
				patch.Target = &v
				changed = true
			} else if flags.Changed("target-file") {
				data, err := readInputFile(cmd, f.targetFile)
				if err != nil {
					return err
				}
				v := string(data)
				patch.Target = &v
				changed = true
			}

			schedChanged := flags.Changed("preset") || flags.Changed("time") || flags.Changed("weekday") || flags.Changed("day") || flags.Changed("cron")
			if schedChanged {
				sched := existing.Schedule
				if patch.Schedule != nil {
					sched = *patch.Schedule
				}
				if flags.Changed("cron") {
					sched.Cron = strings.TrimSpace(f.cron)
					if !flags.Changed("preset") {
						sched.Preset = "custom"
					}
				}
				if flags.Changed("preset") {
					sched.Preset = f.preset
				}
				if flags.Changed("time") {
					sched.Time = f.time
				}
				if flags.Changed("weekday") {
					sched.Weekday = f.weekday
				}
				if flags.Changed("day") {
					sched.DayOfMonth = f.day
				}
				patch.Schedule = &sched
				changed = true
			}

			if f.enabled {
				v := true
				patch.Enabled = &v
				changed = true
			} else if f.disabled {
				v := false
				patch.Enabled = &v
				changed = true
			}

			if !changed {
				return errors.New("specify at least one field to update (e.g. --name, --target, --time, --cron, --file)")
			}

			updated, err := c.UpdateAutomation(cmd.Context(), existing.ID, patch)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), updated)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Updated automation #%d: %s (%s)\n",
				updated.ID, updated.Name, formatScheduleSummary(updated.Schedule))
			return nil
		},
	}

	registerAutomationFlags(cmd, &f)
	return cmd
}

func newAutomationsToggleCmd(app *App, enable bool) *cobra.Command {
	use := "enable <id-or-name>"
	short := "Enable an automation"
	verb := "Enabled"
	if !enable {
		use = "disable <id-or-name>"
		short = "Disable an automation"
		verb = "Disabled"
	}

	return &cobra.Command{
		Use:   use,
		Short: short,
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveAutomation(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			v := enable
			updated, err := c.UpdateAutomation(cmd.Context(), target.ID, client.AutomationUpdateInput{Enabled: &v})
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), updated)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "%s automation #%d: %s\n", verb, updated.ID, updated.Name)
			return nil
		},
	}
}

func newAutomationsDeleteCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "delete <id-or-name>",
		Aliases: []string{"rm"},
		Short:   "Delete an automation and its run history",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveAutomation(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if err := c.DeleteAutomation(cmd.Context(), target.ID); err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"deleted": map[string]any{"id": target.ID, "name": target.Name},
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Deleted automation #%d: %s\n", target.ID, target.Name)
			return nil
		},
	}
}

func newAutomationsRunCmd(app *App) *cobra.Command {
	var f automationFlags
	cmd := &cobra.Command{
		Use:   "run <id-or-name>",
		Short: "Trigger an immediate manual run of an automation",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := validateMutualExclusions(cmd, &f); err != nil {
				return err
			}
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveAutomation(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			meta, _, err := readMetadataFlags(cmd, &f)
			if err != nil {
				return err
			}
			resp, err := c.RunAutomation(cmd.Context(), target.ID, meta)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), resp)
			}

			w := cmd.OutOrStdout()
			dur := "-"
			if resp.Run.DurationMs != nil {
				dur = fmt.Sprintf("%dms", *resp.Run.DurationMs)
			}
			fmt.Fprintf(w, "Run #%d for %q: status=%s duration=%s\n",
				resp.Run.ID, resp.Automation.Name, resp.Run.Status, dur)
			if resp.Run.Error != nil && *resp.Run.Error != "" {
				fmt.Fprintf(w, "Error: %s\n", *resp.Run.Error)
			}
			if resp.Run.Output != "" {
				fmt.Fprintf(w, "\n%s\n", resp.Run.Output)
			}
			return nil
		},
	}
	registerRunMetadataFlags(cmd, &f)
	return cmd
}

func newAutomationsRunsCmd(app *App) *cobra.Command {
	var limit int

	cmd := &cobra.Command{
		Use:   "runs <id-or-name>",
		Short: "List recent execution runs for an automation",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveAutomation(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			runs, err := c.ListAutomationRuns(cmd.Context(), target.ID)
			if err != nil {
				return err
			}
			if limit > 0 && len(runs) > limit {
				runs = runs[:limit]
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), runs)
			}

			w := cmd.OutOrStdout()
			if len(runs) == 0 {
				fmt.Fprintln(w, "No runs recorded.")
				return nil
			}
			for _, r := range runs {
				dur := "-"
				if r.DurationMs != nil {
					dur = fmt.Sprintf("%dms", *r.DurationMs)
				}
				errPart := ""
				if r.Error != nil && *r.Error != "" {
					errPart = "  error=" + *r.Error
				}
				fmt.Fprintf(w, "#%-5d [%-7s] %-8s %-8s %s%s\n",
					r.ID, r.Status, r.Trigger, dur, r.StartedAt, errPart)
			}
			return nil
		},
	}

	cmd.Flags().IntVar(&limit, "limit", 0, "Maximum number of runs to return (server stores up to 30)")
	return cmd
}

func newAutomationsCronCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "cron <description>",
		Short: "Convert a natural-language schedule into a 5-field cron expression",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			resp, err := app.newClient(cfg).GenerateCron(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), resp)
			}
			fmt.Fprintln(cmd.OutOrStdout(), resp.Cron)
			if resp.Explanation != "" {
				fmt.Fprintln(cmd.OutOrStdout(), resp.Explanation)
			}
			return nil
		},
	}
}

func newAutomationsMetadataCmd(app *App) *cobra.Command {
	metaCmd := &cobra.Command{
		Use:     "metadata",
		Aliases: []string{"meta"},
		Short:   "Read or update JSON metadata on an automation run",
	}

	metaCmd.AddCommand(
		newAutomationsMetadataGetCmd(app),
		newAutomationsMetadataSetCmd(app),
	)
	return metaCmd
}

func resolveRunForMetadata(ctx context.Context, c *client.Client, automation *client.Automation, runID int) (client.AutomationRun, error) {
	runs, err := c.ListAutomationRuns(ctx, automation.ID)
	if err != nil {
		return client.AutomationRun{}, err
	}
	if runID > 0 {
		for _, run := range runs {
			if run.ID == runID {
				return run, nil
			}
		}
		return client.AutomationRun{}, fmt.Errorf("run %d not found for automation %q", runID, automation.Name)
	}
	if len(runs) == 0 {
		return client.AutomationRun{}, fmt.Errorf("automation %q has no runs yet", automation.Name)
	}
	return runs[0], nil
}

func newAutomationsMetadataGetCmd(app *App) *cobra.Command {
	var runID int
	cmd := &cobra.Command{
		Use:     "get <id-or-name>",
		Aliases: []string{"show"},
		Short:   "Print the JSON metadata of a run (latest run by default)",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			a, err := c.ResolveAutomation(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			run, err := resolveRunForMetadata(cmd.Context(), c, a, runID)
			if err != nil {
				return err
			}
			raw := run.Metadata
			if len(raw) == 0 {
				raw = json.RawMessage(`{}`)
			}
			var pretty bytes.Buffer
			if err := json.Indent(&pretty, raw, "", "  "); err != nil {
				_, err = cmd.OutOrStdout().Write(raw)
				return err
			}
			pretty.WriteByte('\n')
			_, err = cmd.OutOrStdout().Write(pretty.Bytes())
			return err
		},
	}
	cmd.Flags().IntVar(&runID, "run", 0, "Run ID (defaults to the latest run)")
	return cmd
}

func newAutomationsMetadataSetCmd(app *App) *cobra.Command {
	var filePath string
	var merge bool
	var runID int

	cmd := &cobra.Command{
		Use:   "set <id-or-name> [json]",
		Short: "Replace or merge JSON metadata on an automation run",
		Args:  cobra.RangeArgs(1, 2),
		RunE: func(cmd *cobra.Command, args []string) error {
			if len(args) == 2 && filePath != "" {
				return errors.New("cannot combine positional JSON with --file")
			}

			var raw []byte
			if filePath != "" {
				data, err := readInputFile(cmd, filePath)
				if err != nil {
					return err
				}
				raw = bytes.TrimSpace(data)
			} else if len(args) == 2 {
				raw = []byte(strings.TrimSpace(args[1]))
			} else {
				return errors.New("provide a JSON string argument or --file <path|->")
			}

			if !json.Valid(raw) {
				return errors.New("metadata must be valid JSON")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveAutomation(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			run, err := resolveRunForMetadata(cmd.Context(), c, target, runID)
			if err != nil {
				return err
			}

			finalMeta := json.RawMessage(raw)
			if merge {
				var baseObj map[string]any
				if len(run.Metadata) > 0 {
					if err := json.Unmarshal(run.Metadata, &baseObj); err != nil {
						return errors.New("existing run metadata is not a JSON object; cannot use --merge")
					}
				}
				if baseObj == nil {
					baseObj = map[string]any{}
				}
				var patchObj map[string]any
				if err := json.Unmarshal(raw, &patchObj); err != nil {
					return errors.New("new metadata must be a JSON object when using --merge")
				}
				for k, v := range patchObj {
					baseObj[k] = v
				}
				encoded, err := json.Marshal(baseObj)
				if err != nil {
					return fmt.Errorf("encode merged metadata: %w", err)
				}
				finalMeta = json.RawMessage(encoded)
			}

			updated, err := c.UpdateAutomationRunMetadata(cmd.Context(), target.ID, run.ID, finalMeta)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":       true,
					"id":       updated.ID,
					"runId":    updated.ID,
					"metadata": updated.Metadata,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Updated metadata for run #%d of automation #%d: %s\n", updated.ID, target.ID, target.Name)
			return nil
		},
	}

	cmd.Flags().StringVarP(&filePath, "file", "f", "", "Read JSON metadata from file (or '-' for stdin)")
	cmd.Flags().BoolVar(&merge, "merge", false, "Shallow-merge top-level JSON object keys into existing metadata")
	cmd.Flags().IntVar(&runID, "run", 0, "Run ID (defaults to the latest run)")
	return cmd
}

func formatScheduleSummary(s client.AutomationSchedule) string {
	switch s.Preset {
	case "daily":
		return fmt.Sprintf("daily %s", s.Time)
	case "weekdays":
		return fmt.Sprintf("weekdays %s", s.Time)
	case "weekly":
		return fmt.Sprintf("weekly %s %s", s.Weekday, s.Time)
	case "monthly":
		return fmt.Sprintf("monthly day %d %s", s.DayOfMonth, s.Time)
	case "custom":
		return fmt.Sprintf("cron(%s)", s.Cron)
	default:
		return s.Preset
	}
}

func derefStrOrDash(p *string) string {
	if p == nil || *p == "" {
		return "-"
	}
	return *p
}
