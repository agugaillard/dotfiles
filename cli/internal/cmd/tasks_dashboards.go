package cmd

import (
	"errors"
	"fmt"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/output"
)

func newTaskDashboardCmd(app *App) *cobra.Command {
	dashCmd := &cobra.Command{
		Use:     "dashboard",
		Aliases: []string{"dashboards", "dash"},
		Short:   "Manage dashboards inside a task",
		Long:    "List, add, rename, and delete dashboards inside a task.",
	}

	dashCmd.AddCommand(
		newTaskDashboardListCmd(app),
		newTaskDashboardAddCmd(app),
		newTaskDashboardUpdateCmd(app),
		newTaskDashboardDeleteCmd(app),
	)

	return dashCmd
}

func newTaskDashboardListCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "list <task>",
		Aliases: []string{"ls"},
		Short:   "List dashboards in a task",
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
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"taskId":     task.ID,
					"taskTitle":  task.Title,
					"dashboards": task.Dashboards,
				})
			}

			w := cmd.OutOrStdout()
			for _, d := range task.Dashboards {
				fmt.Fprintf(w, "%-18s %-28s cards=%d\n", d.ID, d.Name, len(d.Blocks))
			}
			return nil
		},
	}
}

func newTaskDashboardAddCmd(app *App) *cobra.Command {
	var customID string

	cmd := &cobra.Command{
		Use:     "add <task> <name>",
		Aliases: []string{"create"},
		Short:   "Add a new dashboard to a task",
		Args:    cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			name := strings.TrimSpace(args[1])
			if name == "" {
				return errors.New("dashboard name is required")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			task, err := c.ResolveTask(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			dashID := strings.TrimSpace(customID)
			if dashID == "" {
				dashID = nextDashboardID(task.Dashboards)
			} else if dashboardIDExists(task.Dashboards, dashID) {
				return fmt.Errorf("dashboard id %q already exists in task #%d", dashID, task.ID)
			}

			newDash := client.TaskDashboard{
				ID:     dashID,
				Name:   name,
				Blocks: []client.TaskBlock{},
			}
			dashboards := append(append([]client.TaskDashboard{}, task.Dashboards...), newDash)

			updated, err := c.UpdateTask(cmd.Context(), task.ID, client.TaskUpdateInput{
				Dashboards: dashboards,
			})
			if err != nil {
				return err
			}

			created := findDashboardByID(updated.Dashboards, dashID)
			if created == nil {
				created = &newDash
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":        true,
					"taskId":    updated.ID,
					"dashboard": created,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Added dashboard %q (%s) to task #%d\n", created.Name, created.ID, updated.ID)
			return nil
		},
	}

	cmd.Flags().StringVar(&customID, "id", "", "Optional custom dashboard ID (auto-generated if omitted)")
	return cmd
}

func newTaskDashboardUpdateCmd(app *App) *cobra.Command {
	var name string

	cmd := &cobra.Command{
		Use:     "update <task> <dashboard-id-or-name>",
		Aliases: []string{"rename"},
		Short:   "Rename a dashboard in a task",
		Args:    cobra.ExactArgs(2),
		RunE: func(cmd *cobra.Command, args []string) error {
			trimmedName := strings.TrimSpace(name)
			if trimmedName == "" {
				return errors.New("--name is required")
			}

			cfg, err := app.loadConfig(cmd)
			if err != nil {
				return err
			}
			c := app.newClient(cfg)
			task, err := c.ResolveTask(cmd.Context(), args[0])
			if err != nil {
				return err
			}

			idx, err := resolveDashboardIndex(task.Dashboards, args[1])
			if err != nil {
				return err
			}

			dashboards := append([]client.TaskDashboard{}, task.Dashboards...)
			dashboards[idx].Name = trimmedName
			targetID := dashboards[idx].ID

			updated, err := c.UpdateTask(cmd.Context(), task.ID, client.TaskUpdateInput{
				Dashboards: dashboards,
			})
			if err != nil {
				return err
			}

			result := findDashboardByID(updated.Dashboards, targetID)
			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":        true,
					"taskId":    updated.ID,
					"dashboard": result,
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Updated dashboard %q (%s) in task #%d\n", trimmedName, targetID, updated.ID)
			return nil
		},
	}

	cmd.Flags().StringVar(&name, "name", "", "New dashboard name")
	return cmd
}

func newTaskDashboardDeleteCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:     "delete <task> <dashboard-id-or-name>",
		Aliases: []string{"rm"},
		Short:   "Delete a dashboard (and its cards) from a task",
		Args:    cobra.ExactArgs(2),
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

			idx, err := resolveDashboardIndex(task.Dashboards, args[1])
			if err != nil {
				return err
			}
			if len(task.Dashboards) <= 1 {
				return errors.New("cannot delete the last remaining dashboard of a task")
			}

			removed := task.Dashboards[idx]
			dashboards := make([]client.TaskDashboard, 0, len(task.Dashboards)-1)
			dashboards = append(dashboards, task.Dashboards[:idx]...)
			dashboards = append(dashboards, task.Dashboards[idx+1:]...)

			updated, err := c.UpdateTask(cmd.Context(), task.ID, client.TaskUpdateInput{
				Dashboards: dashboards,
			})
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":      true,
					"taskId":  updated.ID,
					"deleted": map[string]any{"id": removed.ID, "name": removed.Name},
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Deleted dashboard %q (%s) from task #%d\n", removed.Name, removed.ID, updated.ID)
			return nil
		},
	}
}

func resolveDashboardIndex(dashboards []client.TaskDashboard, ref string) (int, error) {
	if len(dashboards) == 0 {
		return -1, errors.New("task has no dashboards")
	}
	target := strings.TrimSpace(ref)
	if target == "" {
		return 0, nil
	}

	for i, d := range dashboards {
		if d.ID == target {
			return i, nil
		}
	}

	var matches []int
	for i, d := range dashboards {
		if strings.EqualFold(d.Name, target) {
			matches = append(matches, i)
		}
	}
	if len(matches) == 1 {
		return matches[0], nil
	}
	if len(matches) > 1 {
		return -1, fmt.Errorf("multiple dashboards match %q; specify the dashboard ID instead (%s)", target, formatDashboards(dashboards))
	}
	return -1, fmt.Errorf("dashboard %q not found (available: %s)", target, formatDashboards(dashboards))
}

func nextDashboardID(dashboards []client.TaskDashboard) string {
	for i := 1; ; i++ {
		candidate := fmt.Sprintf("dashboard-%d", i)
		if !dashboardIDExists(dashboards, candidate) {
			return candidate
		}
	}
}

func dashboardIDExists(dashboards []client.TaskDashboard, id string) bool {
	for _, d := range dashboards {
		if d.ID == id {
			return true
		}
	}
	return false
}

func findDashboardByID(dashboards []client.TaskDashboard, id string) *client.TaskDashboard {
	for i := range dashboards {
		if dashboards[i].ID == id {
			return &dashboards[i]
		}
	}
	return nil
}

func formatDashboards(dashboards []client.TaskDashboard) string {
	parts := make([]string, 0, len(dashboards))
	for _, d := range dashboards {
		parts = append(parts, fmt.Sprintf("%s:%s", d.ID, d.Name))
	}
	return strings.Join(parts, ", ")
}
