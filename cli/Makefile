BINARY := bin/xj
COMMIT := $(shell git rev-parse --short HEAD 2>/dev/null || echo dev)
LDFLAGS := -X xj/cli/internal/cmd.Commit=$(COMMIT)

.PHONY: build test install clean

build:
	@mkdir -p bin
	go build -ldflags "$(LDFLAGS)" -o $(BINARY) ./cmd/xj

test:
	go test -v ./...

install:
	go install -ldflags "$(LDFLAGS)" ./cmd/xj

clean:
	rm -rf bin
