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

func newSettingsAccountsCmd(app *App) *cobra.Command {
	accCmd := &cobra.Command{
		Use:     "accounts",
		Aliases: []string{"account"},
		Short:   "Manage integration accounts (github, jira, k8s)",
		Long:    "List, inspect, create, update, and delete GitHub, Jira, and Kubernetes kubeconfig accounts.",
	}

	accCmd.AddCommand(
		newSettingsAccountsListCmd(app),
		newSettingsAccountsGetCmd(app),
		newSettingsAccountsCreateCmd(app),
		newSettingsAccountsUpdateCmd(app),
		newSettingsAccountsDeleteCmd(app),
	)

	return accCmd
}

func newSettingsAccountsListCmd(app *App) *cobra.Command {
	var kind string

	cmd := &cobra.Command{
		Use:     "list",
		Aliases: []string{"ls"},
		Short:   "List integration accounts",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			accounts, err := app.newClient(cfg).ListIntegrationAccounts(cmd.Context(), kind)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), accounts)
			}

			w := cmd.OutOrStdout()
			if len(accounts) == 0 {
				fmt.Fprintln(w, "No integration accounts configured.")
				return nil
			}
			for _, a := range accounts {
				fmt.Fprintf(w, "#%-4d [%-6s] %-24s %s\n", a.ID, a.Kind, a.Name, summarizeAccountConfig(a))
			}
			return nil
		},
	}

	cmd.Flags().StringVar(&kind, "kind", "", "Filter by account kind: github, jira, or k8s")
	return cmd
}

func newSettingsAccountsGetCmd(app *App) *cobra.Command {
	var kind string

	cmd := &cobra.Command{
		Use:     "get <id-or-name>",
		Aliases: []string{"show"},
		Short:   "Show details of an integration account",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			acc, err := app.newClient(cfg).ResolveIntegrationAccount(cmd.Context(), args[0], kind)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), acc)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Account #%d [%s]: %s\n", acc.ID, acc.Kind, acc.Name)
			fmt.Fprintf(w, "  summary: %s\n", summarizeAccountConfig(*acc))
			return nil
		},
	}

	cmd.Flags().StringVar(&kind, "kind", "", "Optional account kind to disambiguate by name (github, jira, k8s)")
	return cmd
}

type accountConfigFlags struct {
	token          string
	repos          []string
	baseURL        string
	apiToken       string
	email          string
	apiVersion     string
	authMode       string
	projects       []string
	configPath     string
	context        string
	refreshMode    string
	refreshCommand string
	configJSON     string
	filePath       string
}

func registerAccountConfigFlags(cmd *cobra.Command, f *accountConfigFlags) {
	cmd.Flags().StringVar(&f.token, "token", "", "GitHub personal access token (kind=github)")
	cmd.Flags().StringArrayVar(&f.repos, "repo", nil, "GitHub repository owner/name (repeatable or comma-separated)")
	cmd.Flags().StringVar(&f.baseURL, "base-url", "", "Jira base URL (kind=jira)")
	cmd.Flags().StringVar(&f.apiToken, "api-token", "", "Jira API token (kind=jira)")
	cmd.Flags().StringVar(&f.email, "email", "", "Jira account email for Basic auth (kind=jira)")
	cmd.Flags().StringVar(&f.apiVersion, "api-version", "", "Jira API version: 2 or 3 (kind=jira)")
	cmd.Flags().StringVar(&f.authMode, "auth-mode", "", "Jira auth mode: basic or bearer (kind=jira)")
	cmd.Flags().StringArrayVar(&f.projects, "project", nil, "Jira project key filter (repeatable or comma-separated)")
	cmd.Flags().StringVar(&f.configPath, "config-path", "", "Kubeconfig file path (kind=k8s)")
	cmd.Flags().StringVar(&f.context, "context", "", "Default Kubernetes context (kind=k8s)")
	cmd.Flags().StringVar(&f.refreshMode, "refresh-mode", "", "Kubeconfig refresh mode: aws-eks, custom, or none (kind=k8s)")
	cmd.Flags().StringVar(&f.refreshCommand, "refresh-command", "", "Custom kubeconfig refresh command (kind=k8s)")
	cmd.Flags().StringVar(&f.configJSON, "config-json", "", "Raw JSON object for account config (merged before flags)")
	cmd.Flags().StringVarP(&f.filePath, "file", "f", "", "JSON file with full account payload (or '-' for stdin)")
}

func applyAccountConfigFlags(cmd *cobra.Command, f *accountConfigFlags, cfgMap map[string]any) (bool, error) {
	flags := cmd.Flags()
	changed := false

	if flags.Changed("config-json") {
		var parsed map[string]any
		if err := json.Unmarshal([]byte(f.configJSON), &parsed); err != nil {
			return false, fmt.Errorf("parse --config-json: %w", err)
		}
		for k, v := range parsed {
			cfgMap[k] = v
		}
		changed = true
	}

	if flags.Changed("token") {
		cfgMap["token"] = f.token
		changed = true
	}
	if flags.Changed("repo") {
		cfgMap["repos"] = splitAndTrimList(f.repos)
		changed = true
	}
	if flags.Changed("base-url") {
		cfgMap["baseUrl"] = f.baseURL
		changed = true
	}
	if flags.Changed("api-token") {
		cfgMap["apiToken"] = f.apiToken
		changed = true
	}
	if flags.Changed("email") {
		cfgMap["email"] = f.email
		changed = true
	}
	if flags.Changed("api-version") {
		cfgMap["apiVersion"] = f.apiVersion
		changed = true
	}
	if flags.Changed("auth-mode") {
		cfgMap["authMode"] = f.authMode
		changed = true
	}
	if flags.Changed("project") {
		cfgMap["projects"] = splitAndTrimList(f.projects)
		changed = true
	}
	if flags.Changed("config-path") {
		cfgMap["configPath"] = f.configPath
		changed = true
	}
	if flags.Changed("context") {
		cfgMap["context"] = f.context
		changed = true
	}
	if flags.Changed("refresh-mode") {
		cfgMap["refreshMode"] = f.refreshMode
		changed = true
	}
	if flags.Changed("refresh-command") {
		cfgMap["refreshCommand"] = f.refreshCommand
		changed = true
	}

	return changed, nil
}

func newSettingsAccountsCreateCmd(app *App) *cobra.Command {
	var kind string
	var nameFlag string
	var f accountConfigFlags

	cmd := &cobra.Command{
		Use:     "create [name]",
		Aliases: []string{"add"},
		Short:   "Create an integration account (github, jira, or k8s)",
		Args:    cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			var input client.IntegrationAccountInput
			if f.filePath != "" {
				data, err := readInputFile(cmd, f.filePath)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &input); err != nil {
					return fmt.Errorf("parse account JSON: %w", err)
				}
			}
			if input.Config == nil {
				input.Config = map[string]any{}
			}

			flags := cmd.Flags()
			if len(args) == 1 && strings.TrimSpace(args[0]) != "" {
				input.Name = args[0]
			}
			if flags.Changed("name") {
				input.Name = nameFlag
			}
			if flags.Changed("kind") {
				input.Kind = kind
			}
			if _, err := applyAccountConfigFlags(cmd, &f, input.Config); err != nil {
				return err
			}

			if strings.TrimSpace(input.Kind) == "" {
				return errors.New("--kind is required (github, jira, or k8s)")
			}
			if strings.TrimSpace(input.Name) == "" {
				return errors.New("account name is required (pass as argument, --name, or in --file)")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			created, err := app.newClient(cfg).CreateIntegrationAccount(cmd.Context(), input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), created)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Created %s account #%d: %s\n", created.Kind, created.ID, created.Name)
			return nil
		},
	}

	cmd.Flags().StringVar(&kind, "kind", "", "Account kind: github, jira, or k8s")
	cmd.Flags().StringVar(&nameFlag, "name", "", "Account name (alternative to positional argument)")
	registerAccountConfigFlags(cmd, &f)
	return cmd
}

func newSettingsAccountsUpdateCmd(app *App) *cobra.Command {
	var kind string
	var nameFlag string
	var f accountConfigFlags

	cmd := &cobra.Command{
		Use:   "update <id-or-name>",
		Short: "Update an integration account (merges changed config fields)",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			existing, err := c.ResolveIntegrationAccount(cmd.Context(), args[0], kind)
			if err != nil {
				return err
			}

			mergedConfig := make(map[string]any, len(existing.Config))
			for k, v := range existing.Config {
				mergedConfig[k] = v
			}

			input := client.IntegrationAccountInput{
				Name:   existing.Name,
				Config: mergedConfig,
			}
			changed := false

			if f.filePath != "" {
				data, err := readInputFile(cmd, f.filePath)
				if err != nil {
					return err
				}
				var filePatch client.IntegrationAccountInput
				if err := json.Unmarshal(data, &filePatch); err != nil {
					return fmt.Errorf("parse account JSON: %w", err)
				}
				if strings.TrimSpace(filePatch.Name) != "" {
					input.Name = filePatch.Name
				}
				for k, v := range filePatch.Config {
					mergedConfig[k] = v
				}
				changed = true
			}

			if cmd.Flags().Changed("name") {
				input.Name = nameFlag
				changed = true
			}
			cfgChanged, err := applyAccountConfigFlags(cmd, &f, mergedConfig)
			if err != nil {
				return err
			}
			if cfgChanged {
				changed = true
			}
			if !changed {
				return errors.New("specify at least one field to update (e.g. --name, --token, --repo, --context, --file)")
			}

			updated, err := c.UpdateIntegrationAccount(cmd.Context(), existing.ID, input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), updated)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Updated %s account #%d: %s\n", updated.Kind, updated.ID, updated.Name)
			return nil
		},
	}

	cmd.Flags().StringVar(&kind, "kind", "", "Optional account kind to disambiguate by name (github, jira, k8s)")
	cmd.Flags().StringVar(&nameFlag, "name", "", "New account name")
	registerAccountConfigFlags(cmd, &f)
	return cmd
}

func newSettingsAccountsDeleteCmd(app *App) *cobra.Command {
	var kind string

	cmd := &cobra.Command{
		Use:     "delete <id-or-name>",
		Aliases: []string{"rm"},
		Short:   "Delete an integration account",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveIntegrationAccount(cmd.Context(), args[0], kind)
			if err != nil {
				return err
			}
			if err := c.DeleteIntegrationAccount(cmd.Context(), target.ID); err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"deleted": map[string]any{"id": target.ID, "kind": target.Kind, "name": target.Name},
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Deleted %s account #%d: %s\n", target.Kind, target.ID, target.Name)
			return nil
		},
	}

	cmd.Flags().StringVar(&kind, "kind", "", "Optional account kind to disambiguate by name (github, jira, k8s)")
	return cmd
}

func summarizeAccountConfig(a client.IntegrationAccount) string {
	switch a.Kind {
	case "github":
		if repos, ok := a.Config["repos"].([]any); ok {
			return fmt.Sprintf("%d repo(s)", len(repos))
		}
		return "0 repo(s)"
	case "jira":
		if u, ok := a.Config["baseUrl"].(string); ok && u != "" {
			return u
		}
		return "-"
	case "k8s":
		var parts []string
		if p, ok := a.Config["configPath"].(string); ok && p != "" {
			parts = append(parts, p)
		}
		if ctx, ok := a.Config["context"].(string); ok && ctx != "" {
			parts = append(parts, ctx)
		}
		if len(parts) == 0 {
			return "~/.kube/config"
		}
		return strings.Join(parts, " · ")
	default:
		return "-"
	}
}
