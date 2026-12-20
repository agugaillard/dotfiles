package cmd

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/output"
)

func newSettingsCmd(app *App) *cobra.Command {
	settingsCmd := &cobra.Command{
		Use:     "settings",
		Aliases: []string{"setting"},
		Short:   "Manage xj webapp settings, accounts, and connections",
		Long:    "Inspect and update webapp settings, integration accounts (GitHub, Jira, Kubernetes), SQL connections, Redis connections, storage info, and integration status.",
	}

	settingsCmd.AddCommand(
		newSettingsInfoCmd(app),
		newSettingsStatusCmd(app),
		newSettingsAppCmd(app),
		newSettingsAccountsCmd(app),
		newSettingsSQLCmd(app),
		newSettingsRedisCmd(app),
	)

	return settingsCmd
}

func newSettingsInfoCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "info",
		Short: "Show webapp storage path and saved resource counts",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			info, err := app.newClient(cfg).GetStorageInfo(cmd.Context())
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), info)
			}
			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Database:          %s\n", info.DatabasePath)
			fmt.Fprintf(w, "SQL connections:   %d\n", info.Connections)
			fmt.Fprintf(w, "Redis connections: %d\n", info.RedisConnections)
			fmt.Fprintf(w, "Services:          %d\n", info.Services)
			fmt.Fprintf(w, "HTTP environments: %d\n", info.HttpEnvironments)
			return nil
		},
	}
}

func newSettingsStatusCmd(app *App) *cobra.Command {
	var refresh bool

	cmd := &cobra.Command{
		Use:   "status",
		Short: "Show consolidated integration status (GitHub, Jira, Kubernetes, AWS, SAML)",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			raw, err := app.newClient(cfg).GetAppStatus(cmd.Context(), refresh)
			if err != nil {
				return err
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

	cmd.Flags().BoolVar(&refresh, "refresh", false, "Bypass backend cache and refresh status")
	return cmd
}

func newSettingsAppCmd(app *App) *cobra.Command {
	appCmd := &cobra.Command{
		Use:   "app",
		Short: "Get or update application settings (/api/settings/app)",
	}

	appCmd.AddCommand(
		newSettingsAppGetCmd(app),
		newSettingsAppUpdateCmd(app),
	)
	return appCmd
}

func newSettingsAppGetCmd(app *App) *cobra.Command {
	var showPrompts bool

	cmd := &cobra.Command{
		Use:     "get",
		Aliases: []string{"show"},
		Short:   "Show current application settings for the active profile",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			s, err := app.newClient(cfg).GetAppSettings(cmd.Context())
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), s)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "terminalEnabled:    %s\n", s.TerminalEnabled)
			fmt.Fprintf(w, "tasksEnabled:       %t\n", s.TasksEnabled)
			fmt.Fprintf(w, "tableEnabled:       %t\n", s.TableEnabled)
			fmt.Fprintf(w, "awsRegion:          %s\n", s.AwsRegion)
			fmt.Fprintf(w, "awsProfileFilters:  %s\n", emptyDash(s.AwsProfileFilters))
			fmt.Fprintf(w, "k8sConfigPath:      %s\n", emptyDash(s.K8sConfigPath))
			fmt.Fprintf(w, "k8sContext:         %s\n", emptyDash(s.K8sContext))
			fmt.Fprintf(w, "opencodePort:       %d\n", s.OpencodePort)
			fmt.Fprintf(w, "opencodeModel:      %s\n", emptyDash(s.OpencodeModel))
			fmt.Fprintf(w, "orcaProjectFilters:    %s\n", emptyDash(s.OrcaProjectFilters))
			fmt.Fprintf(w, "orcaShowToolCalls:     %t\n", s.OrcaShowToolCalls)
			fmt.Fprintf(w, "orcaRecentChatsLimit:  %d\n", s.OrcaRecentChatsLimit)
			fmt.Fprintf(w, "sidebarHiddenItems:   %s\n", emptyDash(s.SidebarHiddenItems))
			if showPrompts {
				fmt.Fprintf(w, "\n--- opencodeBasicPrompt ---\n%s\n", s.OpencodeBasicPrompt)
				fmt.Fprintf(w, "\n--- opencodeGuidePrompt ---\n%s\n", s.OpencodeGuidePrompt)
				fmt.Fprintf(w, "\n--- opencodeAiPrompt ---\n%s\n", s.OpencodeAiPrompt)
				fmt.Fprintf(w, "\n--- opencodeHomePrompt ---\n%s\n", s.OpencodeHomePrompt)
			}
			return nil
		},
	}

	cmd.Flags().BoolVar(&showPrompts, "prompts", false, "Also print full OpenCode prompt templates in text output")
	return cmd
}

func newSettingsAppUpdateCmd(app *App) *cobra.Command {
	var terminalEnabled string
	var tasksEnabled bool
	var tableEnabled bool
	var awsRegion string
	var awsProfileFilters string
	var k8sConfigPath string
	var k8sContext string
	var opencodePort int
	var opencodeModel string
	var guidePrompt string
	var guidePromptFile string
	var aiPrompt string
	var aiPromptFile string
	var basicPrompt string
	var basicPromptFile string
	var homePrompt string
	var homePromptFile string
	var orcaProjectFilters string
	var orcaShowToolCalls bool
	var orcaRecentChatsLimit int
	var sidebarHiddenItems string
	var filePath string

	cmd := &cobra.Command{
		Use:     "update",
		Aliases: []string{"set"},
		Short:   "Update application settings for the active profile",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			flags := cmd.Flags()
			if flags.Changed("guide-prompt") && flags.Changed("guide-prompt-file") {
				return errors.New("cannot combine --guide-prompt and --guide-prompt-file")
			}
			if flags.Changed("ai-prompt") && flags.Changed("ai-prompt-file") {
				return errors.New("cannot combine --ai-prompt and --ai-prompt-file")
			}
			if flags.Changed("basic-prompt") && flags.Changed("basic-prompt-file") {
				return errors.New("cannot combine --basic-prompt and --basic-prompt-file")
			}
			if flags.Changed("home-prompt") && flags.Changed("home-prompt-file") {
				return errors.New("cannot combine --home-prompt and --home-prompt-file")
			}

			var patch client.AppSettingsPatch
			changed := false

			if flags.Changed("file") {
				data, err := readInputFile(cmd, filePath)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &patch); err != nil {
					return fmt.Errorf("parse app settings JSON: %w", err)
				}
				changed = true
			}

			if flags.Changed("terminal-enabled") {
				v := terminalEnabled
				patch.TerminalEnabled = &v
				changed = true
			}
			if flags.Changed("tasks-enabled") {
				v := tasksEnabled
				patch.TasksEnabled = &v
				changed = true
			}
			if flags.Changed("table-enabled") {
				v := tableEnabled
				patch.TableEnabled = &v
				changed = true
			}
			if flags.Changed("aws-region") {
				v := awsRegion
				patch.AwsRegion = &v
				changed = true
			}
			if flags.Changed("aws-profile-filters") {
				v := awsProfileFilters
				patch.AwsProfileFilters = &v
				changed = true
			}
			if flags.Changed("k8s-config-path") {
				v := k8sConfigPath
				patch.K8sConfigPath = &v
				changed = true
			}
			if flags.Changed("k8s-context") {
				v := k8sContext
				patch.K8sContext = &v
				changed = true
			}
			if flags.Changed("opencode-port") {
				v := opencodePort
				patch.OpencodePort = &v
				changed = true
			}
			if flags.Changed("opencode-model") {
				v := opencodeModel
				patch.OpencodeModel = &v
				changed = true
			}
			if flags.Changed("guide-prompt") {
				v := guidePrompt
				patch.OpencodeGuidePrompt = &v
				changed = true
			} else if flags.Changed("guide-prompt-file") {
				data, err := readInputFile(cmd, guidePromptFile)
				if err != nil {
					return err
				}
				v := string(data)
				patch.OpencodeGuidePrompt = &v
				changed = true
			}
			if flags.Changed("ai-prompt") {
				v := aiPrompt
				patch.OpencodeAiPrompt = &v
				changed = true
			} else if flags.Changed("ai-prompt-file") {
				data, err := readInputFile(cmd, aiPromptFile)
				if err != nil {
					return err
				}
				v := string(data)
				patch.OpencodeAiPrompt = &v
				changed = true
			}
			if flags.Changed("basic-prompt") {
				v := basicPrompt
				patch.OpencodeBasicPrompt = &v
				changed = true
			} else if flags.Changed("basic-prompt-file") {
				data, err := readInputFile(cmd, basicPromptFile)
				if err != nil {
					return err
				}
				v := string(data)
				patch.OpencodeBasicPrompt = &v
				changed = true
			}
			if flags.Changed("home-prompt") {
				v := homePrompt
				patch.OpencodeHomePrompt = &v
				changed = true
			} else if flags.Changed("home-prompt-file") {
				data, err := readInputFile(cmd, homePromptFile)
				if err != nil {
					return err
				}
				v := string(data)
				patch.OpencodeHomePrompt = &v
				changed = true
			}
			if flags.Changed("orca-project-filters") {
				v := orcaProjectFilters
				patch.OrcaProjectFilters = &v
				changed = true
			}
			if flags.Changed("orca-show-tool-calls") {
				v := orcaShowToolCalls
				patch.OrcaShowToolCalls = &v
				changed = true
			}
			if flags.Changed("orca-recent-chats-limit") {
				v := orcaRecentChatsLimit
				patch.OrcaRecentChatsLimit = &v
				changed = true
			}
			if flags.Changed("sidebar-hidden-items") {
				v := sidebarHiddenItems
				patch.SidebarHiddenItems = &v
				changed = true
			}

			if !changed {
				return errors.New("specify at least one setting flag or --file to update")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			updated, err := app.newClient(cfg).UpdateAppSettings(cmd.Context(), patch)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), updated)
			}
			fmt.Fprintln(cmd.OutOrStdout(), "Updated application settings")
			return nil
		},
	}

	cmd.Flags().StringVar(&terminalEnabled, "terminal-enabled", "", "Terminal mode: auto, true, or false")
	cmd.Flags().BoolVar(&tasksEnabled, "tasks-enabled", true, "Enable or disable Tasks section (use --tasks-enabled=false to disable)")
	cmd.Flags().BoolVar(&tableEnabled, "table-enabled", true, "Enable or disable Table section (use --table-enabled=false to disable)")
	cmd.Flags().StringVar(&awsRegion, "aws-region", "", "Default AWS region (e.g. us-east-1)")
	cmd.Flags().StringVar(&awsProfileFilters, "aws-profile-filters", "", "AWS profile filter patterns (one per line, glob wildcards)")
	cmd.Flags().StringVar(&k8sConfigPath, "k8s-config-path", "", "Default Kubernetes kubeconfig path")
	cmd.Flags().StringVar(&k8sContext, "k8s-context", "", "Default Kubernetes context")
	cmd.Flags().IntVar(&opencodePort, "opencode-port", 0, "OpenCode server port (1-65535)")
	cmd.Flags().StringVar(&opencodeModel, "opencode-model", "", "OpenCode model in provider/model form (or empty to clear)")
	cmd.Flags().StringVar(&guidePrompt, "guide-prompt", "", "Guided PR review prompt")
	cmd.Flags().StringVar(&guidePromptFile, "guide-prompt-file", "", "Read Guided PR review prompt from file (or '-')")
	cmd.Flags().StringVar(&aiPrompt, "ai-prompt", "", "AI PR review prompt")
	cmd.Flags().StringVar(&aiPromptFile, "ai-prompt-file", "", "Read AI PR review prompt from file (or '-')")
	cmd.Flags().StringVar(&basicPrompt, "basic-prompt", "", "Basic PR review prompt")
	cmd.Flags().StringVar(&basicPromptFile, "basic-prompt-file", "", "Read Basic PR review prompt from file (or '-')")
	cmd.Flags().StringVar(&homePrompt, "home-prompt", "", "Home analysis prompt")
	cmd.Flags().StringVar(&homePromptFile, "home-prompt-file", "", "Read Home analysis prompt from file (or '-')")
	cmd.Flags().StringVar(&orcaProjectFilters, "orca-project-filters", "", "Orca host/project filters")
	cmd.Flags().BoolVar(&orcaShowToolCalls, "orca-show-tool-calls", false, "Show Orca tool calls in agent chat view")
	cmd.Flags().IntVar(&orcaRecentChatsLimit, "orca-recent-chats-limit", 10, "Number of recent chats shown in the Agents & Notifications panel (1-100)")
	cmd.Flags().StringVar(&sidebarHiddenItems, "sidebar-hidden-items", "", "Comma-separated main sidebar entry IDs to hide (e.g. kubernetes,redis)")
	cmd.Flags().StringVarP(&filePath, "file", "f", "", "JSON patch file for app settings (or '-' for stdin)")
	return cmd
}

func emptyDash(s string) string {
	if s == "" {
		return "-"
	}
	return s
}
