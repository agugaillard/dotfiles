package cmd

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/output"
)

func newJiraCmd(app *App) *cobra.Command {
	var accountRef string

	jiraCmd := &cobra.Command{
		Use:   "jira",
		Short: "Inspect and update Jira issues, comments, and workflow transitions",
		Long:  "Check Jira connection status, list assigned/reported issues, inspect or update issue details, post comments, and transition issues through their workflow.",
	}

	jiraCmd.PersistentFlags().StringVar(&accountRef, "account", "", "Jira account ID or name (defaults to the profile's primary Jira account)")

	resolveAccount := func(ctx context.Context, c *client.Client) (*int, error) {
		trimmed := strings.TrimSpace(accountRef)
		if trimmed == "" {
			return nil, nil
		}
		if id, err := strconv.Atoi(trimmed); err == nil && isAllDigits(trimmed) {
			return &id, nil
		}
		acc, err := c.ResolveIntegrationAccount(ctx, trimmed, "jira")
		if err != nil {
			return nil, err
		}
		id := acc.ID
		return &id, nil
	}

	jiraCmd.AddCommand(
		newJiraStatusCmd(app, resolveAccount),
		newJiraOverviewCmd(app, resolveAccount),
		newJiraIssueCmd(app, resolveAccount),
		newJiraUpdateCmd(app, resolveAccount),
		newJiraCommentCmd(app, resolveAccount),
		newJiraTransitionsCmd(app, resolveAccount),
		newJiraMoveCmd(app, resolveAccount),
	)

	return jiraCmd
}

type jiraAccountResolver func(ctx context.Context, c *client.Client) (*int, error)

func newJiraStatusCmd(app *App, resolveAccount jiraAccountResolver) *cobra.Command {
	return &cobra.Command{
		Use:   "status",
		Short: "Show Jira connection status and configured account info",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			accID, err := resolveAccount(cmd.Context(), c)
			if err != nil {
				return err
			}
			st, err := c.GetJiraStatus(cmd.Context(), accID)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), st)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "configured: %t\n", st.Configured)
			fmt.Fprintf(w, "reachable:  %t\n", st.Reachable)
			fmt.Fprintf(w, "baseUrl:    %s\n", derefStrOrDash(st.BaseURL))
			fmt.Fprintf(w, "user:       %s\n", derefStrOrDash(st.Name))
			if st.Email != nil && *st.Email != "" {
				fmt.Fprintf(w, "email:      %s\n", *st.Email)
			}
			fmt.Fprintf(w, "auth:       %s\n", derefStrOrDash(st.Auth))
			if len(st.Projects) > 0 {
				fmt.Fprintf(w, "projects:   %s\n", strings.Join(st.Projects, ", "))
			}
			if st.Error != "" {
				fmt.Fprintf(w, "error:      %s\n", st.Error)
			}
			return nil
		},
	}
}

func newJiraOverviewCmd(app *App, resolveAccount jiraAccountResolver) *cobra.Command {
	var includeClosed bool
	var assignedOnly bool
	var reportedOnly bool
	var projectFilter string
	var search string

	cmd := &cobra.Command{
		Use:     "overview",
		Aliases: []string{"list", "ls"},
		Short:   "List assigned and reported Jira issues",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			if assignedOnly && reportedOnly {
				return errors.New("cannot combine --assigned and --reported")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			accID, err := resolveAccount(cmd.Context(), c)
			if err != nil {
				return err
			}
			ov, err := c.GetJiraOverview(cmd.Context(), accID, includeClosed)
			if err != nil {
				return err
			}

			ov.Assigned = filterJiraIssues(ov.Assigned, projectFilter, search)
			ov.Reported = filterJiraIssues(ov.Reported, projectFilter, search)
			if assignedOnly {
				ov.Reported = []client.JiraIssue{}
			} else if reportedOnly {
				ov.Assigned = []client.JiraIssue{}
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), ov)
			}

			w := cmd.OutOrStdout()
			if !reportedOnly {
				fmt.Fprintf(w, "Assigned (%d):\n", len(ov.Assigned))
				printJiraIssueList(w, ov.Assigned)
				if ov.Errors.Assigned != "" {
					fmt.Fprintf(w, "  error: %s\n", ov.Errors.Assigned)
				}
			}
			if !assignedOnly {
				if !reportedOnly {
					fmt.Fprintln(w)
				}
				fmt.Fprintf(w, "Reported (%d):\n", len(ov.Reported))
				printJiraIssueList(w, ov.Reported)
				if ov.Errors.Reported != "" {
					fmt.Fprintf(w, "  error: %s\n", ov.Errors.Reported)
				}
			}
			return nil
		},
	}

	cmd.Flags().BoolVar(&includeClosed, "include-closed", false, "Include Done/closed issues")
	cmd.Flags().BoolVar(&assignedOnly, "assigned", false, "Only show issues assigned to you")
	cmd.Flags().BoolVar(&reportedOnly, "reported", false, "Only show issues reported by you")
	cmd.Flags().StringVar(&projectFilter, "project", "", "Filter by Jira project key")
	cmd.Flags().StringVar(&search, "search", "", "Filter by key, summary, or status substring")
	return cmd
}

func newJiraIssueCmd(app *App, resolveAccount jiraAccountResolver) *cobra.Command {
	var showComments bool

	cmd := &cobra.Command{
		Use:     "issue <key>",
		Aliases: []string{"get", "show"},
		Short:   "Show full details of a Jira issue",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			accID, err := resolveAccount(cmd.Context(), c)
			if err != nil {
				return err
			}
			detail, err := c.GetJiraIssue(cmd.Context(), args[0], accID)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), detail)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "%s: %s\n", detail.Key, detail.Summary)
			fmt.Fprintf(w, "  status:   %s (%s)\n", detail.Status, detail.StatusCategory)
			fmt.Fprintf(w, "  type:     %s | priority: %s | project: %s\n", detail.Type, detail.Priority, detail.Project)
			fmt.Fprintf(w, "  assignee: %s | reporter: %s\n", emptyDash(detail.Assignee), emptyDash(detail.Reporter))
			if detail.Sprint != nil {
				fmt.Fprintf(w, "  sprint:   %s (id=%s)\n", detail.Sprint.Name, detail.Sprint.ID)
			}
			if detail.Estimate != nil && fmt.Sprint(detail.Estimate) != "" {
				fmt.Fprintf(w, "  estimate: %v\n", detail.Estimate)
			}
			if detail.URL != "" {
				fmt.Fprintf(w, "  url:      %s\n", detail.URL)
			}
			if len(detail.PullRequests) > 0 {
				fmt.Fprintf(w, "  prs:      %d\n", len(detail.PullRequests))
				for _, pr := range detail.PullRequests {
					fmt.Fprintf(w, "    - [%s] %s (%s)\n", pr.Status, pr.Name, pr.URL)
				}
			}
			if strings.TrimSpace(detail.Description) != "" {
				fmt.Fprintf(w, "\n%s\n", detail.Description)
			}
			if showComments && len(detail.Comments) > 0 {
				fmt.Fprintf(w, "\nComments (%d):\n", len(detail.Comments))
				for _, cm := range detail.Comments {
					fmt.Fprintf(w, "  - %s (%s):\n    %s\n", cm.Author, cm.Created, strings.ReplaceAll(cm.Body, "\n", "\n    "))
				}
			}
			return nil
		},
	}

	cmd.Flags().BoolVar(&showComments, "comments", false, "Include comments in text output (always included in --json)")
	return cmd
}

func newJiraUpdateCmd(app *App, resolveAccount jiraAccountResolver) *cobra.Command {
	var assignee string
	var unassign bool
	var sprint string
	var clearSprint bool
	var estimate string
	var clearEstimate bool
	var description string
	var descriptionFile string
	var filePath string

	cmd := &cobra.Command{
		Use:   "update <key>",
		Short: "Update a Jira issue's assignee, sprint, estimate, or description",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			flags := cmd.Flags()
			if flags.Changed("assignee") && unassign {
				return errors.New("cannot combine --assignee and --unassign")
			}
			if flags.Changed("sprint") && clearSprint {
				return errors.New("cannot combine --sprint and --clear-sprint")
			}
			if flags.Changed("estimate") && clearEstimate {
				return errors.New("cannot combine --estimate and --clear-estimate")
			}
			if flags.Changed("description") && flags.Changed("description-file") {
				return errors.New("cannot combine --description and --description-file")
			}

			patch := map[string]any{}
			if flags.Changed("file") {
				data, err := readInputFile(cmd, filePath)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &patch); err != nil {
					return fmt.Errorf("parse issue patch JSON: %w", err)
				}
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			accID, err := resolveAccount(cmd.Context(), c)
			if err != nil {
				return err
			}

			// Fetch issue detail once if we need to resolve assignee/sprint names to IDs.
			var detailCache *client.JiraIssueDetail
			getDetail := func() (*client.JiraIssueDetail, error) {
				if detailCache != nil {
					return detailCache, nil
				}
				d, err := c.GetJiraIssue(cmd.Context(), args[0], accID)
				if err != nil {
					return nil, err
				}
				detailCache = &d
				return detailCache, nil
			}

			if unassign {
				patch["assigneeId"] = nil
			} else if flags.Changed("assignee") {
				target := strings.TrimSpace(assignee)
				resolved := target
				if target != "" {
					if d, err := getDetail(); err == nil {
						for _, u := range d.Assignees {
							if u.ID == target || strings.EqualFold(u.Name, target) || (u.Email != nil && strings.EqualFold(*u.Email, target)) {
								resolved = u.ID
								break
							}
						}
					}
				}
				patch["assigneeId"] = resolved
			}

			if clearSprint {
				patch["sprintId"] = nil
			} else if flags.Changed("sprint") {
				target := strings.TrimSpace(sprint)
				if target == "" {
					patch["sprintId"] = nil
				} else if isAllDigits(target) {
					patch["sprintId"] = target
				} else {
					d, err := getDetail()
					if err != nil {
						return err
					}
					matchedID := ""
					for _, sp := range d.Sprints {
						if strings.EqualFold(sp.Name, target) {
							matchedID = sp.ID
							break
						}
					}
					if matchedID == "" {
						return fmt.Errorf("sprint %q not found (available: %s)", target, formatJiraSprints(d.Sprints))
					}
					patch["sprintId"] = matchedID
				}
			}

			if clearEstimate {
				patch["estimate"] = nil
			} else if flags.Changed("estimate") {
				trimmed := strings.TrimSpace(estimate)
				if trimmed == "" {
					patch["estimate"] = nil
				} else if num, err := strconv.ParseFloat(trimmed, 64); err == nil {
					patch["estimate"] = num
				} else {
					patch["estimate"] = trimmed
				}
			}

			if flags.Changed("description") {
				patch["description"] = description
			} else if flags.Changed("description-file") {
				data, err := readInputFile(cmd, descriptionFile)
				if err != nil {
					return err
				}
				patch["description"] = string(data)
			}

			if len(patch) == 0 {
				return errors.New("specify at least one field to update (e.g. --assignee, --sprint, --estimate, --description, --file)")
			}

			updated, err := c.UpdateJiraIssue(cmd.Context(), args[0], patch, accID)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), updated)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Updated %s: %s (status=%s, assignee=%s)\n",
				updated.Key, updated.Summary, updated.Status, emptyDash(updated.Assignee))
			return nil
		},
	}

	cmd.Flags().StringVar(&assignee, "assignee", "", "Assignee ID, display name, or email")
	cmd.Flags().BoolVar(&unassign, "unassign", false, "Remove the current assignee")
	cmd.Flags().StringVar(&sprint, "sprint", "", "Sprint ID or name")
	cmd.Flags().BoolVar(&clearSprint, "clear-sprint", false, "Clear the sprint field")
	cmd.Flags().StringVar(&estimate, "estimate", "", "Story points (number) or time tracking estimate (e.g. 2h)")
	cmd.Flags().BoolVar(&clearEstimate, "clear-estimate", false, "Clear the estimate field")
	cmd.Flags().StringVar(&description, "description", "", "New issue description (Markdown)")
	cmd.Flags().StringVar(&descriptionFile, "description-file", "", "Read Markdown description from file (or '-' for stdin)")
	cmd.Flags().StringVarP(&filePath, "file", "f", "", "JSON patch file (or '-' for stdin)")
	return cmd
}

func newJiraCommentCmd(app *App, resolveAccount jiraAccountResolver) *cobra.Command {
	var bodyFlag string
	var bodyFile string

	cmd := &cobra.Command{
		Use:   "comment <key> [body]",
		Short: "Add a comment to a Jira issue",
		Args:  cobra.RangeArgs(1, 2),
		RunE: func(cmd *cobra.Command, args []string) error {
			flags := cmd.Flags()
			if flags.Changed("body") && flags.Changed("body-file") {
				return errors.New("cannot combine --body and --body-file")
			}

			body := ""
			if len(args) == 2 {
				body = args[1]
			}
			if flags.Changed("body") {
				body = bodyFlag
			}
			if flags.Changed("body-file") {
				data, err := readInputFile(cmd, bodyFile)
				if err != nil {
					return err
				}
				body = string(data)
			}
			if strings.TrimSpace(body) == "" {
				return errors.New("comment body is required (pass as argument, --body, or --body-file)")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			accID, err := resolveAccount(cmd.Context(), c)
			if err != nil {
				return err
			}
			comment, err := c.AddJiraComment(cmd.Context(), args[0], body, accID)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), comment)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Added comment #%s to %s\n", comment.ID, strings.ToUpper(strings.TrimSpace(args[0])))
			return nil
		},
	}

	cmd.Flags().StringVar(&bodyFlag, "body", "", "Comment text (Markdown)")
	cmd.Flags().StringVar(&bodyFile, "body-file", "", "Read comment text from file (or '-' for stdin)")
	return cmd
}

func newJiraTransitionsCmd(app *App, resolveAccount jiraAccountResolver) *cobra.Command {
	return &cobra.Command{
		Use:   "transitions <key>",
		Short: "List available workflow transitions for a Jira issue",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			accID, err := resolveAccount(cmd.Context(), c)
			if err != nil {
				return err
			}
			res, err := c.GetJiraTransitions(cmd.Context(), args[0], accID)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), res)
			}

			w := cmd.OutOrStdout()
			if len(res.Transitions) == 0 {
				fmt.Fprintf(w, "No transitions available for %s.\n", res.Key)
				return nil
			}
			for _, tr := range res.Transitions {
				reqFields := make([]string, 0)
				for _, f := range tr.Fields {
					if f.Required {
						reqFields = append(reqFields, f.ID)
					}
				}
				extra := ""
				if len(reqFields) > 0 {
					extra = "  required=" + strings.Join(reqFields, ",")
				}
				fmt.Fprintf(w, "%-6s %-24s -> %s%s\n", tr.ID, tr.Name, tr.To.Name, extra)
			}
			return nil
		},
	}
}

func newJiraMoveCmd(app *App, resolveAccount jiraAccountResolver) *cobra.Command {
	var fieldsJSON string
	var fieldsFile string

	cmd := &cobra.Command{
		Use:     "move <key> <transition-id-or-name>",
		Aliases: []string{"transition"},
		Short:   "Move a Jira issue to another workflow status",
		Args:    cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			flags := cmd.Flags()
			if flags.Changed("fields") && flags.Changed("fields-file") {
				return errors.New("cannot combine --fields and --fields-file")
			}

			var fields map[string]any
			if flags.Changed("fields") {
				if err := json.Unmarshal([]byte(fieldsJSON), &fields); err != nil {
					return fmt.Errorf("parse --fields JSON: %w", err)
				}
			} else if flags.Changed("fields-file") {
				data, err := readInputFile(cmd, fieldsFile)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &fields); err != nil {
					return fmt.Errorf("parse --fields-file JSON: %w", err)
				}
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			accID, err := resolveAccount(cmd.Context(), c)
			if err != nil {
				return err
			}

			available, err := c.GetJiraTransitions(cmd.Context(), args[0], accID)
			if err != nil {
				return err
			}

			transitionID, err := resolveJiraTransitionID(available.Transitions, args[1])
			if err != nil {
				return err
			}

			res, err := c.TransitionJiraIssue(cmd.Context(), args[0], transitionID, fields, accID)
			if err != nil {
				return err
			}
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), res)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Moved %s -> %s (%s)\n", res.Key, res.Transition.To.Name, res.Transition.Name)
			return nil
		},
	}

	cmd.Flags().StringVar(&fieldsJSON, "fields", "", "Optional transition fields as JSON object (e.g. '{\"resolution\":{\"name\":\"Done\"}}')")
	cmd.Flags().StringVar(&fieldsFile, "fields-file", "", "Read transition fields JSON object from file (or '-' for stdin)")
	return cmd
}

func resolveJiraTransitionID(transitions []client.JiraTransition, ref string) (string, error) {
	target := strings.TrimSpace(ref)
	if target == "" {
		return "", errors.New("transition id or name is required")
	}
	for _, tr := range transitions {
		if tr.ID == target {
			return tr.ID, nil
		}
	}
	for _, tr := range transitions {
		if strings.EqualFold(tr.Name, target) {
			return tr.ID, nil
		}
	}
	for _, tr := range transitions {
		if strings.EqualFold(tr.To.Name, target) {
			return tr.ID, nil
		}
	}
	parts := make([]string, 0, len(transitions))
	for _, tr := range transitions {
		parts = append(parts, fmt.Sprintf("%s:%s->%s", tr.ID, tr.Name, tr.To.Name))
	}
	if len(parts) == 0 {
		return "", fmt.Errorf("no transitions available")
	}
	return "", fmt.Errorf("transition %q not found (available: %s)", target, strings.Join(parts, ", "))
}

func filterJiraIssues(issues []client.JiraIssue, project, search string) []client.JiraIssue {
	proj := strings.TrimSpace(project)
	q := strings.ToLower(strings.TrimSpace(search))
	if proj == "" && q == "" {
		return issues
	}
	out := make([]client.JiraIssue, 0, len(issues))
	for _, item := range issues {
		if proj != "" && !strings.EqualFold(item.Project, proj) {
			continue
		}
		if q != "" {
			haystack := strings.ToLower(item.Key + " " + item.Summary + " " + item.Status + " " + item.Assignee)
			if !strings.Contains(haystack, q) {
				continue
			}
		}
		out = append(out, item)
	}
	return out
}

func printJiraIssueList(w interface{ Write([]byte) (int, error) }, issues []client.JiraIssue) {
	if len(issues) == 0 {
		fmt.Fprintln(w, "  (none)")
		return
	}
	for _, item := range issues {
		fmt.Fprintf(w, "  %-12s [%-14s] %-10s %s\n", item.Key, item.Status, item.Priority, item.Summary)
	}
}

func formatJiraSprints(sprints []client.JiraSprintOption) string {
	if len(sprints) == 0 {
		return "none"
	}
	parts := make([]string, 0, len(sprints))
	for _, s := range sprints {
		parts = append(parts, fmt.Sprintf("%s:%s", s.ID, s.Name))
	}
	return strings.Join(parts, ", ")
}

func isAllDigits(s string) bool {
	if s == "" {
		return false
	}
	for _, r := range s {
		if r < '0' || r > '9' {
			return false
		}
	}
	return true
}
