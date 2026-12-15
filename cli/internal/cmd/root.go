package cmd

import (
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/config"
	"xj/cli/internal/output"
)

var (
	Version = "0.1.0"
	Commit  = "dev"
)

// App holds shared CLI flag values and helpers across commands.
type App struct {
	configPath string
	urlFlag    string
	profile    string
	timeout    string
	outputFmt  string
	jsonFlag   bool
}

// NewRootCmd builds the root `xj` cobra command tree.
func NewRootCmd() (*cobra.Command, *App) {
	app := &App{}

	rootCmd := &cobra.Command{
		Use:           "xj-cli",
		Short:         "CLI for agents and humans to interact with the xj webapp",
		Long:          "xj-cli is a command-line interface for configuring and interacting with the xj dashboard webapp.",
		SilenceErrors: true,
		SilenceUsage:  true,
	}

	pf := rootCmd.PersistentFlags()
	pf.StringVar(&app.configPath, "config", "", "Path to config file (overrides XJ_CONFIG)")
	pf.StringVar(&app.urlFlag, "url", "", "Webapp base URL (overrides XJ_URL)")
	pf.StringVar(&app.profile, "profile", "", "Dashboard profile ID or name (overrides XJ_PROFILE)")
	pf.StringVar(&app.timeout, "timeout", "", "HTTP request timeout, e.g. 30s (overrides XJ_TIMEOUT)")
	pf.StringVarP(&app.outputFmt, "output", "o", "", "Output format: text or json (overrides XJ_OUTPUT)")
	pf.BoolVar(&app.jsonFlag, "json", false, "Output as JSON (shorthand for --output json)")

	rootCmd.AddCommand(newConfigCmd(app))
	rootCmd.AddCommand(newProfilesCmd(app))
	rootCmd.AddCommand(newSettingsCmd(app))
	rootCmd.AddCommand(newTasksCmd(app))
	rootCmd.AddCommand(newAutomationsCmd(app))
	rootCmd.AddCommand(newNotificationsCmd(app))
	rootCmd.AddCommand(newJiraCmd(app))
	rootCmd.AddCommand(newVersionCmd(app))

	return rootCmd, app
}

// Execute runs the CLI using os.Args and writes errors to stderr in the active output format.
func Execute() int {
	return ExecuteArgs(os.Args[1:], os.Stdout, os.Stderr)
}

// ExecuteArgs runs the CLI with explicit args and output streams (used by main and tests).
func ExecuteArgs(args []string, stdout, stderr io.Writer) int {
	rootCmd, app := NewRootCmd()
	rootCmd.SetArgs(args)
	rootCmd.SetOut(stdout)
	rootCmd.SetErr(stderr)

	executedCmd, err := rootCmd.ExecuteC()
	if err != nil {
		format := app.bestEffortOutputFormat(executedCmd, args)
		output.WriteError(stderr, format, err)
		return 1
	}
	return 0
}

func (a *App) loadConfig(cmd *cobra.Command) (config.Resolved, error) {
	overrides, err := a.overrides(cmd)
	if err != nil {
		return config.Resolved{}, err
	}
	return config.Load(a.configPath, overrides)
}

func (a *App) overrides(cmd *cobra.Command) (config.Overrides, error) {
	var ov config.Overrides
	if cmd == nil {
		return ov, nil
	}
	flags := cmd.Flags()

	if flags.Changed("url") {
		v := a.urlFlag
		ov.URL = &v
	}
	if flags.Changed("profile") {
		v := a.profile
		ov.Profile = &v
	}
	if flags.Changed("timeout") {
		v := a.timeout
		ov.Timeout = &v
	}

	outputChanged := flags.Changed("output")
	jsonChanged := flags.Changed("json")
	if jsonChanged && a.jsonFlag {
		if outputChanged && !strings.EqualFold(strings.TrimSpace(a.outputFmt), "json") {
			return config.Overrides{}, errors.New("cannot combine --json with --output " + a.outputFmt)
		}
		v := "json"
		ov.Output = &v
	} else if outputChanged {
		v := a.outputFmt
		ov.Output = &v
	}

	return ov, nil
}

func (a *App) bestEffortOutputFormat(cmd *cobra.Command, args []string) string {
	if a.jsonFlag {
		return "json"
	}
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--json" || arg == "--output=json" || arg == "-o=json" {
			return "json"
		}
		if (arg == "--output" || arg == "-o") && i+1 < len(args) && strings.EqualFold(args[i+1], "json") {
			return "json"
		}
	}
	if cfg, err := a.loadConfig(cmd); err == nil {
		return cfg.Output
	}
	if strings.EqualFold(strings.TrimSpace(os.Getenv(config.EnvOutput)), "json") {
		return "json"
	}
	return config.DefaultOutput
}

func (a *App) newClient(cfg config.Resolved) *client.Client {
	return client.New(cfg.URL, cfg.Profile, cfg.Timeout)
}

func newVersionCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "version",
		Short: "Print CLI version information",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]string{
					"version": Version,
					"commit":  Commit,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "xj-cli %s (%s)\n", Version, Commit)
			return nil
		},
	}
}
