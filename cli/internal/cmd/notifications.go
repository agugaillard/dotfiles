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

func newNotificationsCmd(app *App) *cobra.Command {
	notifCmd := &cobra.Command{
		Use:     "notifications",
		Aliases: []string{"notification", "notif"},
		Short:   "Manage and send xj dashboard notifications",
		Long:    "List, add, mark read/unread, dismiss, and reset notifications in the xj webapp inbox.",
	}

	notifCmd.AddCommand(
		newNotificationsListCmd(app),
		newNotificationsAddCmd(app),
		newNotificationsReadCmd(app),
		newNotificationsUnreadCmd(app),
		newNotificationsReadAllCmd(app),
		newNotificationsDismissCmd(app),
		newNotificationsResetCmd(app),
	)

	return notifCmd
}

func newNotificationsListCmd(app *App) *cobra.Command {
	var unreadOnly bool
	var scopeFilter string
	var toneFilter string

	cmd := &cobra.Command{
		Use:     "list",
		Aliases: []string{"ls"},
		Short:   "List notifications",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			var normScope, normTone string
			if strings.TrimSpace(scopeFilter) != "" {
				s, err := client.ValidateNotificationScope(scopeFilter)
				if err != nil {
					return err
				}
				normScope = s
			}
			if strings.TrimSpace(toneFilter) != "" {
				t, err := client.ValidateNotificationTone(toneFilter)
				if err != nil {
					return err
				}
				normTone = t
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			items, err := app.newClient(cfg).ListNotifications(cmd.Context())
			if err != nil {
				return err
			}

			filtered := make([]client.Notification, 0, len(items))
			for _, item := range items {
				if unreadOnly && item.Read {
					continue
				}
				if normScope != "" && item.Scope != normScope {
					continue
				}
				if normTone != "" && item.Tone != normTone {
					continue
				}
				filtered = append(filtered, item)
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), filtered)
			}

			w := cmd.OutOrStdout()
			if len(filtered) == 0 {
				fmt.Fprintln(w, "No notifications found.")
				return nil
			}
			for _, item := range filtered {
				marker := "*"
				if item.Read {
					marker = " "
				}
				title := item.Title.EN
				if title == "" {
					title = item.Title.ES
				}
				src := item.Source.EN
				if src == "" {
					src = item.Source.ES
				}
				if src == "" {
					src = "-"
				}
				fmt.Fprintf(w, "%s #%-4s [%-6s %-7s] %-12s %s\n",
					marker, item.ID, item.Tone, item.Scope, src, title)
			}
			return nil
		},
	}

	cmd.Flags().BoolVar(&unreadOnly, "unread", false, "Only show unread notifications")
	cmd.Flags().StringVar(&scopeFilter, "scope", "", "Filter by scope (profile or global)")
	cmd.Flags().StringVar(&toneFilter, "tone", "", "Filter by tone (info, ok, warn, danger)")
	return cmd
}

func newNotificationsAddCmd(app *App) *cobra.Command {
	var title string
	var titleEN string
	var titleES string
	var body string
	var bodyEN string
	var bodyES string
	var source string
	var sourceEN string
	var sourceES string
	var tone string
	var scope string
	var icon string
	var href string
	var read bool
	var filePath string

	cmd := &cobra.Command{
		Use:     "add [title]",
		Aliases: []string{"create"},
		Short:   "Add a new notification to the webapp inbox",
		Args:    cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}

			var input client.NotificationCreateInput
			if filePath != "" {
				data, err := readInputFile(cmd, filePath)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &input); err != nil {
					return fmt.Errorf("parse notification JSON: %w", err)
				}
			}

			flags := cmd.Flags()

			// Title: positional arg, --title, and/or --title-en / --title-es
			if len(args) == 1 && strings.TrimSpace(args[0]) != "" {
				v := strings.TrimSpace(args[0])
				input.Title = client.LocalizedText{EN: v, ES: v}
			}
			if flags.Changed("title") {
				v := strings.TrimSpace(title)
				input.Title = client.LocalizedText{EN: v, ES: v}
			}
			if flags.Changed("title-en") {
				input.Title.EN = strings.TrimSpace(titleEN)
			}
			if flags.Changed("title-es") {
				input.Title.ES = strings.TrimSpace(titleES)
			}
			fillLocalizedFallback(&input.Title)
			if input.Title.IsEmpty() {
				return errors.New("notification title is required (pass as argument, --title, --title-en/--title-es, or in --file)")
			}

			// Body
			if flags.Changed("body") || flags.Changed("body-en") || flags.Changed("body-es") {
				if input.Body == nil {
					input.Body = &client.LocalizedText{}
				}
				if flags.Changed("body") {
					v := strings.TrimSpace(body)
					input.Body.EN = v
					input.Body.ES = v
				}
				if flags.Changed("body-en") {
					input.Body.EN = strings.TrimSpace(bodyEN)
				}
				if flags.Changed("body-es") {
					input.Body.ES = strings.TrimSpace(bodyES)
				}
				fillLocalizedFallback(input.Body)
			}

			// Source (defaults to Agent / Agente when omitted from both flags and file)
			if flags.Changed("source") || flags.Changed("source-en") || flags.Changed("source-es") {
				if input.Source == nil {
					input.Source = &client.LocalizedText{}
				}
				if flags.Changed("source") {
					v := strings.TrimSpace(source)
					input.Source.EN = v
					input.Source.ES = v
				}
				if flags.Changed("source-en") {
					input.Source.EN = strings.TrimSpace(sourceEN)
				}
				if flags.Changed("source-es") {
					input.Source.ES = strings.TrimSpace(sourceES)
				}
				fillLocalizedFallback(input.Source)
			} else if input.Source == nil {
				input.Source = &client.LocalizedText{EN: "Agent", ES: "Agente"}
			}

			if flags.Changed("tone") {
				input.Tone = tone
			} else if input.Tone == "" {
				input.Tone = "info"
			}

			if flags.Changed("scope") {
				input.Scope = scope
			} else if input.Scope == "" {
				input.Scope = "profile"
			}

			if flags.Changed("icon") {
				input.Icon = strings.TrimSpace(icon)
			} else if input.Icon == "" {
				input.Icon = "bell"
			}

			if flags.Changed("href") {
				input.Href = strings.TrimSpace(href)
			} else if input.Href == "" {
				input.Href = "/"
			}

			if flags.Changed("read") {
				input.Read = read
			}

			created, err := app.newClient(cfg).CreateNotification(cmd.Context(), input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), created)
			}

			displayTitle := created.Title.EN
			if displayTitle == "" {
				displayTitle = created.Title.ES
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Created notification #%s [%s/%s]: %s\n",
				created.ID, created.Tone, created.Scope, displayTitle)
			return nil
		},
	}

	cmd.Flags().StringVar(&title, "title", "", "Notification title (sets both EN and ES)")
	cmd.Flags().StringVar(&titleEN, "title-en", "", "Notification title in English")
	cmd.Flags().StringVar(&titleES, "title-es", "", "Notification title in Spanish")
	cmd.Flags().StringVar(&body, "body", "", "Notification body/message (sets both EN and ES)")
	cmd.Flags().StringVar(&bodyEN, "body-en", "", "Notification body in English")
	cmd.Flags().StringVar(&bodyES, "body-es", "", "Notification body in Spanish")
	cmd.Flags().StringVar(&source, "source", "", "Notification source label (default: Agent/Agente)")
	cmd.Flags().StringVar(&sourceEN, "source-en", "", "Notification source label in English")
	cmd.Flags().StringVar(&sourceES, "source-es", "", "Notification source label in Spanish")
	cmd.Flags().StringVar(&tone, "tone", "info", "Tone: info, ok, warn, or danger")
	cmd.Flags().StringVar(&scope, "scope", "profile", "Visibility scope: profile or global")
	cmd.Flags().StringVar(&icon, "icon", "bell", "Icon name (e.g. bell, git, jira, kubernetes, aws, docker, catalog, check, orca)")
	cmd.Flags().StringVar(&href, "href", "/", "Internal app route opened on click (e.g. /tasks, /github)")
	cmd.Flags().BoolVar(&read, "read", false, "Create the notification already marked as read")
	cmd.Flags().StringVarP(&filePath, "file", "f", "", "JSON file with notification payload (or '-' for stdin)")
	return cmd
}

func newNotificationsReadCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "read <id>",
		Short: "Mark a notification as read",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if err := app.newClient(cfg).SetNotificationRead(cmd.Context(), args[0], true); err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":   true,
					"id":   args[0],
					"read": true,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Marked notification #%s as read\n", args[0])
			return nil
		},
	}
}

func newNotificationsUnreadCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "unread <id>",
		Short: "Mark a notification as unread",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if err := app.newClient(cfg).SetNotificationRead(cmd.Context(), args[0], false); err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":   true,
					"id":   args[0],
					"read": false,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Marked notification #%s as unread\n", args[0])
			return nil
		},
	}
}

func newNotificationsReadAllCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "read-all",
		Short: "Mark all notifications as read",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if err := app.newClient(cfg).MarkAllNotificationsRead(cmd.Context()); err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{"ok": true})
			}
			fmt.Fprintln(cmd.OutOrStdout(), "Marked all notifications as read")
			return nil
		},
	}
}

func newNotificationsDismissCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "dismiss <id>",
		Aliases: []string{"delete", "rm"},
		Short:   "Dismiss a notification",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if err := app.newClient(cfg).DismissNotification(cmd.Context(), args[0]); err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":        true,
					"dismissed": args[0],
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Dismissed notification #%s\n", args[0])
			return nil
		},
	}
}

func newNotificationsResetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "reset",
		Short: "Reset notification read/dismiss state for the active profile",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			if err := app.newClient(cfg).ResetNotifications(cmd.Context()); err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{"ok": true})
			}
			fmt.Fprintln(cmd.OutOrStdout(), "Reset notifications")
			return nil
		},
	}
}

func fillLocalizedFallback(t *client.LocalizedText) {
	if t == nil {
		return
	}
	if t.EN == "" && t.ES != "" {
		t.EN = t.ES
	}
	if t.ES == "" && t.EN != "" {
		t.ES = t.EN
	}
}
