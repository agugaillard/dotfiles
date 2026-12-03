package cmd

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strings"

	"github.com/spf13/cobra"

	"xj/cli/internal/client"
	"xj/cli/internal/output"
)

func newTaskCardCmd(app *App) *cobra.Command {
	cardCmd := &cobra.Command{
		Use:     "card",
		Aliases: []string{"cards", "block", "blocks"},
		Short:   "Manage cards (blocks) inside task dashboards",
		Long:    "List, inspect, add, update, move, delete, and run cards inside a task's dashboards.",
	}

	cardCmd.AddCommand(
		newTaskCardListCmd(app),
		newTaskCardGetCmd(app),
		newTaskCardAddCmd(app),
		newTaskCardUpdateCmd(app),
		newTaskCardDeleteCmd(app),
		newTaskCardRunCmd(app),
	)

	return cardCmd
}

type cardWithLocation struct {
	DashboardID   string           `json:"dashboardId"`
	DashboardName string           `json:"dashboardName"`
	Card          client.TaskBlock `json:"card"`
}

func newTaskCardListCmd(app *App) *cobra.Command {
	var dashboardRef string

	cmd := &cobra.Command{
		Use:     "list <task>",
		Aliases: []string{"ls"},
		Short:   "List cards in a task (optionally filtered to one dashboard)",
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

			dashboards := task.Dashboards
			if strings.TrimSpace(dashboardRef) != "" {
				idx, err := resolveDashboardIndex(task.Dashboards, dashboardRef)
				if err != nil {
					return err
				}
				dashboards = []client.TaskDashboard{task.Dashboards[idx]}
			}

			items := make([]cardWithLocation, 0)
			for _, d := range dashboards {
				for _, b := range d.Blocks {
					items = append(items, cardWithLocation{
						DashboardID:   d.ID,
						DashboardName: d.Name,
						Card:          b,
					})
				}
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"taskId": task.ID,
					"cards":  items,
				})
			}

			w := cmd.OutOrStdout()
			if len(items) == 0 {
				fmt.Fprintln(w, "No cards found.")
				return nil
			}
			for _, item := range items {
				fmt.Fprintf(w, "%-16s %-14s [%-8s] %s\n",
					item.Card.ID, item.DashboardID, item.Card.Kind, item.Card.Title)
			}
			return nil
		},
	}

	cmd.Flags().StringVar(&dashboardRef, "dashboard", "", "Filter cards by dashboard ID or name")
	return cmd
}

func newTaskCardGetCmd(app *App) *cobra.Command {
	var dashboardRef string

	cmd := &cobra.Command{
		Use:     "get <task> <card-id>",
		Aliases: []string{"show"},
		Short:   "Show details of a card in a task",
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

			dIdx, bIdx, err := findTaskCard(task.Dashboards, dashboardRef, args[1])
			if err != nil {
				return err
			}
			dash := task.Dashboards[dIdx]
			card := dash.Blocks[bIdx]

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"taskId":        task.ID,
					"dashboardId":   dash.ID,
					"dashboardName": dash.Name,
					"card":          card,
				})
			}

			w := cmd.OutOrStdout()
			fmt.Fprintf(w, "Card %s [%s]: %s\n", card.ID, card.Kind, card.Title)
			fmt.Fprintf(w, "  dashboard: %s (%s)\n", dash.Name, dash.ID)
			if card.Col != nil || card.Row != nil || card.Width != nil || card.RowsSpan != nil {
				fmt.Fprintf(w, "  layout:    col=%s row=%s width=%s rowsSpan=%s\n",
					optIntStr(card.Col), optIntStr(card.Row), optIntStr(card.Width), optIntStr(card.RowsSpan))
			}
			if card.Query != "" {
				fmt.Fprintf(w, "  query:     %s\n", card.Query)
			}
			if card.ConnectionID != nil {
				fmt.Fprintf(w, "  connId:    %d\n", *card.ConnectionID)
			}
			if card.Method != "" || card.URL != "" {
				fmt.Fprintf(w, "  http:      %s %s\n", card.Method, card.URL)
			}
			if card.Content != "" {
				fmt.Fprintf(w, "  content:\n%s\n", card.Content)
			}
			return nil
		},
	}

	cmd.Flags().StringVar(&dashboardRef, "dashboard", "", "Optional dashboard ID or name")
	return cmd
}

type cardFlagSet struct {
	id                string
	kind              string
	title             string
	language          string
	query             string
	content           string
	contentFile       string
	method            string
	url               string
	requestBody       string
	requestBodyFile   string
	status            string
	columns           string
	rows              string
	connectionID      int
	clearConnectionID bool
	width             int
	height            int
	col               int
	row               int
	rowsSpan          int
	filePath          string
}

func registerCardFlags(cmd *cobra.Command, f *cardFlagSet, allowID, allowClearConn bool) {
	if allowID {
		cmd.Flags().StringVar(&f.id, "id", "", "Optional custom card ID (auto-generated if omitted)")
	}
	cmd.Flags().StringVar(&f.kind, "kind", "", "Card kind: sql, aws, http, snippet, or markdown")
	cmd.Flags().StringVar(&f.title, "title", "", "Card title")
	cmd.Flags().StringVar(&f.language, "language", "", "Snippet language label (e.g. bash, json)")
	cmd.Flags().StringVar(&f.query, "query", "", "SQL query text (for sql cards)")
	cmd.Flags().IntVar(&f.connectionID, "connection-id", 0, "SQL connection ID (omit for local config SQLite)")
	if allowClearConn {
		cmd.Flags().BoolVar(&f.clearConnectionID, "clear-connection-id", false, "Clear connectionId (use local config SQLite)")
	}
	cmd.Flags().StringVar(&f.content, "content", "", "Card content (Markdown text, shell snippet, or response body)")
	cmd.Flags().StringVar(&f.contentFile, "content-file", "", "Read card content from a file (or '-' for stdin)")
	cmd.Flags().StringVar(&f.method, "method", "", "HTTP method (for http cards, e.g. GET, POST)")
	cmd.Flags().StringVar(&f.url, "url", "", "HTTP URL (for http cards)")
	cmd.Flags().StringVar(&f.requestBody, "request-body", "", "HTTP request body (for http cards)")
	cmd.Flags().StringVar(&f.requestBodyFile, "request-body-file", "", "Read HTTP request body from a file (or '-' for stdin)")
	cmd.Flags().StringVar(&f.status, "status", "", "HTTP status label")
	cmd.Flags().StringVar(&f.columns, "columns", "", "Table columns as JSON array or comma-separated list")
	cmd.Flags().StringVar(&f.rows, "rows", "", "Table rows as JSON 2D array")
	cmd.Flags().IntVar(&f.col, "col", 0, "Grid column (1-12)")
	cmd.Flags().IntVar(&f.row, "row", 0, "Grid row (>=1)")
	cmd.Flags().IntVar(&f.width, "width", 0, "Grid column span (1-12)")
	cmd.Flags().IntVar(&f.rowsSpan, "rows-span", 0, "Grid row span (1-40)")
	cmd.Flags().IntVar(&f.height, "height", 0, "Legacy height in px (120-1200)")
	cmd.Flags().StringVarP(&f.filePath, "file", "f", "", "JSON file with card definition (or '-' for stdin)")
}

func applyCardFlags(cmd *cobra.Command, f *cardFlagSet, card *client.TaskBlock) (bool, error) {
	flags := cmd.Flags()
	changed := false

	if flags.Changed("content") && flags.Changed("content-file") {
		return false, errors.New("cannot combine --content and --content-file")
	}
	if flags.Changed("request-body") && flags.Changed("request-body-file") {
		return false, errors.New("cannot combine --request-body and --request-body-file")
	}
	if flags.Changed("connection-id") && f.clearConnectionID {
		return false, errors.New("cannot combine --connection-id and --clear-connection-id")
	}

	if flags.Changed("file") {
		data, err := readInputFile(cmd, f.filePath)
		if err != nil {
			return false, err
		}
		if err := json.Unmarshal(data, card); err != nil {
			return false, fmt.Errorf("parse card JSON: %w", err)
		}
		changed = true
	}

	if flags.Changed("kind") {
		k, err := client.ValidateTaskBlockKind(f.kind)
		if err != nil {
			return false, err
		}
		card.Kind = k
		changed = true
	}
	if flags.Changed("title") {
		card.Title = f.title
		changed = true
	}
	if flags.Changed("language") {
		card.Language = f.language
		changed = true
	}
	if flags.Changed("query") {
		card.Query = f.query
		changed = true
	}
	if f.clearConnectionID {
		card.ConnectionID = nil
		changed = true
	} else if flags.Changed("connection-id") {
		if f.connectionID < 1 {
			return false, errors.New("--connection-id must be >= 1")
		}
		v := f.connectionID
		card.ConnectionID = &v
		changed = true
	}
	if flags.Changed("content") {
		card.Content = f.content
		changed = true
	}
	if flags.Changed("content-file") {
		data, err := readInputFile(cmd, f.contentFile)
		if err != nil {
			return false, err
		}
		card.Content = string(data)
		changed = true
	}
	if flags.Changed("method") {
		card.Method = strings.ToUpper(strings.TrimSpace(f.method))
		changed = true
	}
	if flags.Changed("url") {
		card.URL = strings.TrimSpace(f.url)
		changed = true
	}
	if flags.Changed("request-body") {
		card.RequestBody = f.requestBody
		changed = true
	}
	if flags.Changed("request-body-file") {
		data, err := readInputFile(cmd, f.requestBodyFile)
		if err != nil {
			return false, err
		}
		card.RequestBody = string(data)
		changed = true
	}
	if flags.Changed("status") {
		card.Status = f.status
		changed = true
	}
	if flags.Changed("columns") {
		cols, err := parseColumnsFlag(f.columns)
		if err != nil {
			return false, err
		}
		card.Columns = cols
		changed = true
	}
	if flags.Changed("rows") {
		rows, err := parseRowsFlag(f.rows)
		if err != nil {
			return false, err
		}
		card.Rows = rows
		changed = true
	}
	if flags.Changed("col") {
		if f.col < 1 || f.col > 12 {
			return false, errors.New("--col must be between 1 and 12")
		}
		v := f.col
		card.Col = &v
		changed = true
	}
	if flags.Changed("row") {
		if f.row < 1 || f.row > 10000 {
			return false, errors.New("--row must be between 1 and 10000")
		}
		v := f.row
		card.Row = &v
		changed = true
	}
	if flags.Changed("width") {
		if f.width < 1 || f.width > 12 {
			return false, errors.New("--width must be between 1 and 12")
		}
		v := f.width
		card.Width = &v
		changed = true
	}
	if flags.Changed("rows-span") {
		if f.rowsSpan < 1 || f.rowsSpan > 40 {
			return false, errors.New("--rows-span must be between 1 and 40")
		}
		v := f.rowsSpan
		card.RowsSpan = &v
		changed = true
	}
	if flags.Changed("height") {
		if f.height < 120 || f.height > 1200 {
			return false, errors.New("--height must be between 120 and 1200")
		}
		v := f.height
		card.Height = &v
		changed = true
	}

	return changed, nil
}

func newTaskCardAddCmd(app *App) *cobra.Command {
	var dashboardRef string
	var f cardFlagSet

	cmd := &cobra.Command{
		Use:     "add <task>",
		Aliases: []string{"create"},
		Short:   "Add a card (block) to a task dashboard",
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

			dashIdx, err := resolveDashboardIndex(task.Dashboards, dashboardRef)
			if err != nil {
				return err
			}

			var card client.TaskBlock
			if _, err := applyCardFlags(cmd, &f, &card); err != nil {
				return err
			}

			if strings.TrimSpace(card.Kind) == "" {
				return errors.New("--kind is required (sql, aws, http, snippet, or markdown)")
			}
			kind, err := client.ValidateTaskBlockKind(card.Kind)
			if err != nil {
				return err
			}
			card.Kind = kind

			if cmd.Flags().Changed("id") {
				card.ID = strings.TrimSpace(f.id)
			}
			if strings.TrimSpace(card.ID) == "" {
				card.ID = nextCardID(task.Dashboards)
			} else if cardIDExists(task.Dashboards, card.ID) {
				return fmt.Errorf("card id %q already exists in task #%d", card.ID, task.ID)
			}

			dashboards := cloneDashboards(task.Dashboards)
			dashboards[dashIdx].Blocks = append(dashboards[dashIdx].Blocks, card)
			targetDashID := dashboards[dashIdx].ID
			targetCardID := card.ID

			updated, err := c.UpdateTask(cmd.Context(), task.ID, client.TaskUpdateInput{
				Dashboards: dashboards,
			})
			if err != nil {
				return err
			}

			savedDashIdx, savedBlockIdx, findErr := findTaskCard(updated.Dashboards, targetDashID, targetCardID)
			savedCard := card
			savedDashName := dashboards[dashIdx].Name
			if findErr == nil {
				savedCard = updated.Dashboards[savedDashIdx].Blocks[savedBlockIdx]
				savedDashName = updated.Dashboards[savedDashIdx].Name
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":            true,
					"taskId":        updated.ID,
					"dashboardId":   targetDashID,
					"dashboardName": savedDashName,
					"card":          savedCard,
				})
			}

			fmt.Fprintf(cmd.OutOrStdout(), "Added %s card %q (%s) to dashboard %q in task #%d\n",
				savedCard.Kind, savedCard.Title, savedCard.ID, savedDashName, updated.ID)
			return nil
		},
	}

	cmd.Flags().StringVar(&dashboardRef, "dashboard", "", "Target dashboard ID or name (defaults to first dashboard)")
	registerCardFlags(cmd, &f, true, false)
	return cmd
}

func newTaskCardUpdateCmd(app *App) *cobra.Command {
	var dashboardRef string
	var moveTo string
	var f cardFlagSet

	cmd := &cobra.Command{
		Use:   "update <task> <card-id>",
		Short: "Update a card's fields, layout, or move it to another dashboard",
		Args:  cobra.ExactArgs(2),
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

			dIdx, bIdx, err := findTaskCard(task.Dashboards, dashboardRef, args[1])
			if err != nil {
				return err
			}

			dashboards := cloneDashboards(task.Dashboards)
			card := dashboards[dIdx].Blocks[bIdx]
			originalID := card.ID

			changed, err := applyCardFlags(cmd, &f, &card)
			if err != nil {
				return err
			}
			// Preserve the card's ID unless explicitly changed via JSON file (and reject collisions).
			if card.ID == "" {
				card.ID = originalID
			}
			if card.ID != originalID && cardIDExists(dashboards, card.ID) {
				return fmt.Errorf("card id %q already exists in task #%d", card.ID, task.ID)
			}
			if kind, err := client.ValidateTaskBlockKind(card.Kind); err != nil {
				return err
			} else {
				card.Kind = kind
			}

			destIdx := dIdx
			moved := false
			if cmd.Flags().Changed("move-to") {
				idx, err := resolveDashboardIndex(dashboards, moveTo)
				if err != nil {
					return err
				}
				destIdx = idx
				moved = destIdx != dIdx
				changed = true
			}

			if !changed {
				return errors.New("specify at least one field to update (e.g. --title, --query, --content, --width, --move-to, --file)")
			}

			if moved {
				srcBlocks := dashboards[dIdx].Blocks
				dashboards[dIdx].Blocks = append(srcBlocks[:bIdx], srcBlocks[bIdx+1:]...)
				dashboards[destIdx].Blocks = append(dashboards[destIdx].Blocks, card)
			} else {
				dashboards[dIdx].Blocks[bIdx] = card
			}

			targetDashID := dashboards[destIdx].ID
			targetCardID := card.ID

			updated, err := c.UpdateTask(cmd.Context(), task.ID, client.TaskUpdateInput{
				Dashboards: dashboards,
			})
			if err != nil {
				return err
			}

			savedDashIdx, savedBlockIdx, findErr := findTaskCard(updated.Dashboards, targetDashID, targetCardID)
			savedCard := card
			savedDashName := dashboards[destIdx].Name
			if findErr == nil {
				savedCard = updated.Dashboards[savedDashIdx].Blocks[savedBlockIdx]
				savedDashName = updated.Dashboards[savedDashIdx].Name
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":            true,
					"taskId":        updated.ID,
					"dashboardId":   targetDashID,
					"dashboardName": savedDashName,
					"card":          savedCard,
				})
			}

			fmt.Fprintf(cmd.OutOrStdout(), "Updated card %q (%s) in dashboard %q of task #%d\n",
				savedCard.Title, savedCard.ID, savedDashName, updated.ID)
			return nil
		},
	}

	cmd.Flags().StringVar(&dashboardRef, "dashboard", "", "Optional dashboard ID or name containing the card")
	cmd.Flags().StringVar(&moveTo, "move-to", "", "Move the card to another dashboard (ID or name)")
	registerCardFlags(cmd, &f, false, true)
	return cmd
}

func newTaskCardDeleteCmd(app *App) *cobra.Command {
	var dashboardRef string

	cmd := &cobra.Command{
		Use:     "delete <task> <card-id>",
		Aliases: []string{"rm"},
		Short:   "Delete a card from a task dashboard",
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

			dIdx, bIdx, err := findTaskCard(task.Dashboards, dashboardRef, args[1])
			if err != nil {
				return err
			}

			dashboards := cloneDashboards(task.Dashboards)
			removedDash := dashboards[dIdx]
			removedCard := removedDash.Blocks[bIdx]
			dashboards[dIdx].Blocks = append(dashboards[dIdx].Blocks[:bIdx], dashboards[dIdx].Blocks[bIdx+1:]...)

			updated, err := c.UpdateTask(cmd.Context(), task.ID, client.TaskUpdateInput{
				Dashboards: dashboards,
			})
			if err != nil {
				return err
			}

			if cfg.Output == "json" {
				return output.WriteJSON(cmd.OutOrStdout(), map[string]any{
					"ok":          true,
					"taskId":      updated.ID,
					"dashboardId": removedDash.ID,
					"deleted":     map[string]any{"id": removedCard.ID, "title": removedCard.Title, "kind": removedCard.Kind},
				})
			}
			fmt.Fprintf(cmd.OutOrStdout(), "Deleted card %q (%s) from task #%d\n", removedCard.Title, removedCard.ID, updated.ID)
			return nil
		},
	}

	cmd.Flags().StringVar(&dashboardRef, "dashboard", "", "Optional dashboard ID or name containing the card")
	return cmd
}

func newTaskCardRunCmd(app *App) *cobra.Command {
	return &cobra.Command{
		Use:   "run <task> <card-id>",
		Short: "Execute an executable card (sql, http, or snippet)",
		Args:  cobra.ExactArgs(2),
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

			raw, err := c.RunTaskBlock(cmd.Context(), task.ID, args[1])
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
}

func findTaskCard(dashboards []client.TaskDashboard, dashboardRef, cardID string) (int, int, error) {
	targetID := strings.TrimSpace(cardID)
	if targetID == "" {
		return -1, -1, errors.New("card id is required")
	}

	if strings.TrimSpace(dashboardRef) != "" {
		dIdx, err := resolveDashboardIndex(dashboards, dashboardRef)
		if err != nil {
			return -1, -1, err
		}
		for bIdx, b := range dashboards[dIdx].Blocks {
			if b.ID == targetID {
				return dIdx, bIdx, nil
			}
		}
		return -1, -1, fmt.Errorf("card %q not found in dashboard %q", targetID, dashboards[dIdx].Name)
	}

	type hit struct {
		dIdx int
		bIdx int
	}
	var hits []hit
	for dIdx, d := range dashboards {
		for bIdx, b := range d.Blocks {
			if b.ID == targetID {
				hits = append(hits, hit{dIdx: dIdx, bIdx: bIdx})
			}
		}
	}
	if len(hits) == 1 {
		return hits[0].dIdx, hits[0].bIdx, nil
	}
	if len(hits) > 1 {
		return -1, -1, fmt.Errorf("card %q appears in multiple dashboards; specify --dashboard", targetID)
	}
	return -1, -1, fmt.Errorf("card %q not found", targetID)
}

func nextCardID(dashboards []client.TaskDashboard) string {
	for i := 1; ; i++ {
		candidate := fmt.Sprintf("block-%d", i)
		if !cardIDExists(dashboards, candidate) {
			return candidate
		}
	}
}

func cardIDExists(dashboards []client.TaskDashboard, id string) bool {
	for _, d := range dashboards {
		for _, b := range d.Blocks {
			if b.ID == id {
				return true
			}
		}
	}
	return false
}

func cloneDashboards(in []client.TaskDashboard) []client.TaskDashboard {
	out := make([]client.TaskDashboard, len(in))
	for i, d := range in {
		blocks := make([]client.TaskBlock, len(d.Blocks))
		copy(blocks, d.Blocks)
		out[i] = client.TaskDashboard{
			ID:     d.ID,
			Name:   d.Name,
			Blocks: blocks,
		}
	}
	return out
}

func parseColumnsFlag(raw string) ([]string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return []string{}, nil
	}
	if strings.HasPrefix(trimmed, "[") {
		var cols []string
		if err := json.Unmarshal([]byte(trimmed), &cols); err != nil {
			return nil, fmt.Errorf("parse --columns JSON: %w", err)
		}
		return cols, nil
	}
	return splitAndTrimList([]string{trimmed}), nil
}

func parseRowsFlag(raw string) ([][]string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return [][]string{}, nil
	}
	var rawRows [][]any
	if err := json.Unmarshal([]byte(trimmed), &rawRows); err != nil {
		return nil, fmt.Errorf("parse --rows JSON 2D array: %w", err)
	}
	rows := make([][]string, len(rawRows))
	for i, r := range rawRows {
		row := make([]string, len(r))
		for j, cell := range r {
			if cell == nil {
				row[j] = ""
			} else {
				row[j] = fmt.Sprint(cell)
			}
		}
		rows[i] = row
	}
	return rows, nil
}

func optIntStr(p *int) string {
	if p == nil {
		return "-"
	}
	return fmt.Sprintf("%d", *p)
}
