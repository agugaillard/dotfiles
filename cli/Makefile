BINARY := bin/xj-cli
COMMIT := $(shell git rev-parse --short HEAD 2>/dev/null || echo dev)
LDFLAGS := -X xj/cli/internal/cmd.Commit=$(COMMIT)
SKILL_SRC := $(CURDIR)/skills/xj-cli
SKILL_DIRS := $(HOME)/.agents/skills $(HOME)/.claude/skills $(HOME)/.codex/skills $(HOME)/.gemini/config/skills $(HOME)/.config/opencode/skills

.PHONY: build test install install-skill clean

build:
	@mkdir -p bin
	go build -ldflags "$(LDFLAGS)" -o $(BINARY) ./cmd/xj-cli

test:
	go test -v ./...

install:
	go install -ldflags "$(LDFLAGS)" ./cmd/xj-cli

install-skill:
	@for dir in $(SKILL_DIRS); do \
		if [ -d "$$dir" ]; then \
			ln -sfn "$(SKILL_SRC)" "$$dir/xj-cli"; \
			echo "Linked $$dir/xj-cli -> $(SKILL_SRC)"; \
		fi; \
	done

clean:
	rm -rf bin
