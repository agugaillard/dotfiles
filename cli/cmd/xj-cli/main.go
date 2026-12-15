package main

import (
	"os"

	"xj/cli/internal/cmd"
)

func main() {
	os.Exit(cmd.Execute())
}
