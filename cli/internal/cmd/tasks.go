package cmd

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/output"
)

func newTasksCmd(app *App) *cobra.Command {
	tasksCmd := &cobra.Command{
		Use:     "tasks",
		Aliases: []string{"task"},
		Short:   "Manage tasks, dashboards, and cards",
		Long:    "List, create, update, and delete tasks, as well as manage their dashboards and cards (blocks).",
	}

	tasksCmd.AddCommand(
		newTasksListCmd(app),
		newTasksGetCmd(app),
		newTasksCreateCmd(app),
		newTasksUpdateCmd(app),
		newTasksDeleteCmd(app),
		newTaskDashboardCmd(app),
		newTaskCardCmd(app),
	)

	return tasksCmd
}

func newTasksListCmd(app *App) *cobra.Command {
	var serviceRef string

	cmd := &cobra.Command{
		Use:     "list",
		Aliases: []string{"ls"},
		Short:   "List tasks",
		Args:    cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)

			var filterServiceID *int
			if strings.TrimSpace(serviceRef) != "" {
				svc, err := c.ResolveService(cmd.Context(), serviceRef)
				if err != nil {
					return err
				}
				filterServiceID = &svc.ID
			}

			tasks, err := c.ListTasks(cmd.Context())
			if err != nil {
				return err
			}

			if filterServiceID != nil {
				filtered := make([]client.Task, 0, len(tasks))
				for _, t := range tasks {
					if t.ServiceID != nil && *t.ServiceID == *filterServiceID {
						filtered = append(filtered, t)
					}
				}
				tasks = filtered
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), tasks)
			}

			w := cmd.OutOrStdout()
			if len(tasks) == 0 {
				fmt.Fprintln(w, "No tasks found.")
				return nil
			}
			for _, t := range tasks {
				svc := "-"
				if t.ServiceID != nil {
					svc = fmt.Sprintf("svc:%d", *t.ServiceID)
				}
				cardCount := countTaskCards(t)
				fmt.Fprintf(w, "#%-4d %-36s %-8s dashboards=%d cards=%d\n",
					t.ID, t.Title, svc, len(t.Dashboards), cardCount)
			}
			return nil
		},
	}

	cmd.Flags().StringVar(&serviceRef, "service", "", "Filter by service ID or name")
	return cmd
}

func newTasksGetCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "get <id-or-title>",
		Aliases: []string{"show"},
		Short:   "Show full details of a task, including its dashboards and cards",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			task, err := c.ResolveTask(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), task)
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Task #%d: %s\n", task.ID, task.Title)
			if task.Description != "" {
				fmt.Fprintf(w, "  description: %s\n", task.Description)
			}
			if task.ServiceID != nil {
				fmt.Fprintf(w, "  serviceId:   %d\n", *task.ServiceID)
			}
			if len(task.JiraTickets) > 0 {
				fmt.Fprintf(w, "  jira:        %s\n", strings.Join(task.JiraTickets, ", "))
			}
			if len(task.PRs) > 0 {
				fmt.Fprintf(w, "  prs:         %s\n", strings.Join(task.PRs, ", "))
			}
			fmt.Fprintf(w, "  dashboards:  %d\n", len(task.Dashboards))
			for _, d := range task.Dashboards {
				fmt.Fprintf(w, "    - %s (%s) [%d cards]\n", d.Name, d.ID, len(d.Blocks))
				for _, b := range d.Blocks {
					fmt.Fprintf(w, "        * [%s] %s (%s)\n", b.Kind, b.Title, b.ID)
				}
			}
			return nil
		},
	}
}

func newTasksCreateCmd(app *App) *cobra.Command {
	var titleFlag string
	var description string
	var serviceRef string
	var jiraTickets []string
	var prs []string
	var dashboards []string
	var filePath string

	cmd := &cobra.Command{
		Use:   "create [title]",
		Short: "Create a new task (optionally with dashboards and cards via flags or JSON file)",
		Args:  cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)

			var input client.TaskCreateInput
			if filePath != "" {
				data, err := readInputFile(cmd, filePath)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &input); err != nil {
					return fmt.Errorf("parse task JSON: %w", err)
				}
			}

			flags := cmd.Flags()
			if len(args) == 1 && strings.TrimSpace(args[0]) != "" {
				input.Title = args[0]
			}
			if flags.Changed("title") {
				input.Title = titleFlag
			}
			if strings.TrimSpace(input.Title) == "" {
				return errors.New("task title is required (pass as argument, --title, or in --file)")
			}

			if flags.Changed("description") {
				input.Description = description
			}
			if flags.Changed("service") {
				svc, err := c.ResolveService(cmd.Context(), serviceRef)
				if err != nil {
					return err
				}
				id := svc.ID
				input.ServiceID = &id
			}
			if input.ServiceID == nil {
				return errors.New("a service is required to create a task (pass --service <id-or-name> or serviceId in --file)")
			}

			if flags.Changed("jira") {
				input.JiraTickets = splitAndTrimList(jiraTickets)
			}
			if flags.Changed("pr") {
				input.PRs = splitAndTrimList(prs)
			}
			if flags.Changed("dashboard") {
				names := splitAndTrimList(dashboards)
				list := make([]client.TaskDashboard, 0, len(names))
				for i, name := range names {
					list = append(list, client.TaskDashboard{
						ID:     fmt.Sprintf("dashboard-%d", i+1),
						Name:   name,
						Blocks: []client.TaskBlock{},
					})
				}
				input.Dashboards = list
			}

			created, err := c.CreateTask(cmd.Context(), input)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), created)
			}

			fmt.Fprintf(cmd.OutOrStdout(), "Created task #%d: %s (serviceId=%d, dashboards=%d, cards=%d)\n",
				created.ID, created.Title, derefInt(created.ServiceID), len(created.Dashboards), countTaskCards(created))
			return nil
		},
	}

	cmd.Flags().StringVar(&titleFlag, "title", "", "Task title (alternative to positional argument)")
	cmd.Flags().StringVar(&description, "description", "", "Task description")
	cmd.Flags().StringVar(&serviceRef, "service", "", "Service ID or name to associate with the task")
	cmd.Flags().StringArrayVar(&jiraTickets, "jira", nil, "Jira ticket key (repeatable)")
	cmd.Flags().StringArrayVar(&prs, "pr", nil, "Pull request URL or reference (repeatable)")
	cmd.Flags().StringArrayVar(&dashboards, "dashboard", nil, "Initial dashboard name (repeatable)")
	cmd.Flags().StringVarP(&filePath, "file", "f", "", "JSON file with full task definition (or '-' for stdin)")
	return cmd
}

func newTasksUpdateCmd(app *App) *cobra.Command {
	var title string
	var description string
	var serviceRef string
	var jiraSet []string
	var jiraAdd []string
	var jiraRemove []string
	var prSet []string
	var prAdd []string
	var prRemove []string
	var filePath string

	cmd := &cobra.Command{
		Use:   "update <id-or-title>",
		Short: "Update a task's metadata, links, or full JSON payload",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			flags := cmd.Flags()
			if flags.Changed("jira") && (flags.Changed("add-jira") || flags.Changed("remove-jira")) {
				return errors.New("cannot combine --jira with --add-jira or --remove-jira")
			}
			if flags.Changed("pr") && (flags.Changed("add-pr") || flags.Changed("remove-pr")) {
				return errors.New("cannot combine --pr with --add-pr or --remove-pr")
			}

			anyFlag := flags.Changed("title") || flags.Changed("description") || flags.Changed("service") ||
				flags.Changed("jira") || flags.Changed("add-jira") || flags.Changed("remove-jira") ||
				flags.Changed("pr") || flags.Changed("add-pr") || flags.Changed("remove-pr") ||
				flags.Changed("file")
			if !anyFlag {
				return errors.New("specify at least one field to update (e.g. --title, --description, --service, --add-jira, --file)")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			current, err := c.ResolveTask(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			var patch client.TaskUpdateInput
			if filePath != "" {
				data, err := readInputFile(cmd, filePath)
				if err != nil {
					return err
				}
				if err := json.Unmarshal(data, &patch); err != nil {
					return fmt.Errorf("parse task patch JSON: %w", err)
				}
			}

			if flags.Changed("title") {
				patch.Title = &title
			}
			if flags.Changed("description") {
				patch.Description = &description
			}
			if flags.Changed("service") {
				svc, err := c.ResolveService(cmd.Context(), serviceRef)
				if err != nil {
					return err
				}
				id := svc.ID
				patch.ServiceID = &id
			}

			if flags.Changed("jira") {
				list := splitAndTrimList(jiraSet)
				patch.JiraTickets = &list
			} else if flags.Changed("add-jira") || flags.Changed("remove-jira") {
				updatedList := mergeStringList(current.JiraTickets, splitAndTrimList(jiraAdd), splitAndTrimList(jiraRemove), true)
				patch.JiraTickets = &updatedList
			}

			if flags.Changed("pr") {
				list := splitAndTrimList(prSet)
				patch.PRs = &list
			} else if flags.Changed("add-pr") || flags.Changed("remove-pr") {
				updatedList := mergeStringList(current.PRs, splitAndTrimList(prAdd), splitAndTrimList(prRemove), false)
				patch.PRs = &updatedList
			}

			updated, err := c.UpdateTask(cmd.Context(), current.ID, patch)
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), updated)
			}

			fmt.Fprintf(cmd.OutOrStdout(), "Updated task #%d: %s (dashboards=%d, cards=%d)\n",
				updated.ID, updated.Title, len(updated.Dashboards), countTaskCards(updated))
			return nil
		},
	}

	cmd.Flags().StringVar(&title, "title", "", "New task title")
	cmd.Flags().StringVar(&description, "description", "", "New task description")
	cmd.Flags().StringVar(&serviceRef, "service", "", "New service ID or name")
	cmd.Flags().StringArrayVar(&jiraSet, "jira", nil, "Replace Jira tickets list (repeatable)")
	cmd.Flags().StringArrayVar(&jiraAdd, "add-jira", nil, "Add Jira ticket key (repeatable)")
	cmd.Flags().StringArrayVar(&jiraRemove, "remove-jira", nil, "Remove Jira ticket key (repeatable)")
	cmd.Flags().StringArrayVar(&prSet, "pr", nil, "Replace PRs list (repeatable)")
	cmd.Flags().StringArrayVar(&prAdd, "add-pr", nil, "Add PR URL or reference (repeatable)")
	cmd.Flags().StringArrayVar(&prRemove, "remove-pr", nil, "Remove PR URL or reference (repeatable)")
	cmd.Flags().StringVarP(&filePath, "file", "f", "", "JSON patch file (or '-' for stdin)")
	return cmd
}

func newTasksDeleteCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "delete <id-or-title>",
		Aliases: []string{"rm"},
		Short:   "Delete a task",
		Args:    cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			target, err := c.ResolveTask(cmd.Context(), args[0])
			if err != nil {
				return err
			}
			if err := c.DeleteTask(cmd.Context(), target.ID); err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"deleted": map[string]any{"id": target.ID, "title": target.Title},
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Deleted task #%d: %s\n", target.ID, target.Title)
			return nil
		},
	}
}

func readInputFile(cmd *cobra.Command, path string) ([]byte, error) {
	if path == "-" {
		data, err := io.ReadAll(cmd.InOrStdin())
		if err != nil {
			return nil, fmt.Errorf("read stdin: %w", err)
		}
		return data, nil
	}
	data, err := os.ReadFile(path)
	if err != nil {
		return nil, fmt.Errorf("read file %s: %w", path, err)
	}
	return data, nil
}

func splitAndTrimList(items []string) []string {
	out := make([]string, 0, len(items))
	for _, item := range items {
		for _, part := range strings.Split(item, ",") {
			trimmed := strings.TrimSpace(part)
			if trimmed != "" {
				out = append(out, trimmed)
			}
		}
	}
	return out
}

func mergeStringList(current, add, remove []string, foldCase bool) []string {
	key := func(s string) string {
		if foldCase {
			return strings.ToUpper(strings.TrimSpace(s))
		}
		return strings.TrimSpace(s)
	}

	removeSet := make(map[string]struct{}, len(remove))
	for _, r := range remove {
		removeSet[key(r)] = struct{}{}
	}

	seen := make(map[string]struct{}, len(current)+len(add))
	out := make([]string, 0, len(current)+len(add))
	for _, item := range current {
		k := key(item)
		if _, drop := removeSet[k]; drop {
			continue
		}
		if _, dup := seen[k]; dup {
			continue
		}
		seen[k] = struct{}{}
		out = append(out, item)
	}
	for _, item := range add {
		k := key(item)
		if _, drop := removeSet[k]; drop {
			continue
		}
		if _, dup := seen[k]; dup {
			continue
		}
		seen[k] = struct{}{}
		out = append(out, item)
	}
	return out
}

func countTaskCards(t client.Task) int {
	total := 0
	for _, d := range t.Dashboards {
		total += len(d.Blocks)
	}
	return total
}

func derefInt(p *int) int {
	if p == nil {
		return 0
	}
	return *p
}
