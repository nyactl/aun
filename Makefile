PROFILE ?= full
BINARY ?= bin/lantern
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo development)

.PHONY: install frontend build build-light format format-check lint typecheck test test-go test-frontend test-end-to-end check clean

install:
	npm ci

frontend:
	LANTERN_PROFILE=$(PROFILE) npm run build --workspace frontend
	touch internal/web/dist/.gitkeep

build: frontend
	go build -ldflags "-X github.com/nyactl/lantern/internal/cli.Version=$(VERSION)" -o $(BINARY) ./cmd/lantern

build-light:
	$(MAKE) build PROFILE=light BINARY=bin/lantern-light

format:
	gofmt -w cmd internal
	npx prettier --write .

format-check:
	@test -z "$$(gofmt -l cmd internal)" || (echo "gofmt needed:"; gofmt -l cmd internal; exit 1)
	npx prettier --check .

lint:
	go vet ./...
	go tool staticcheck ./...
	npx eslint .

typecheck:
	npm run typecheck --workspaces

test-go:
	go test ./...

test-frontend:
	npm run test --workspace frontend

test-end-to-end:
	npm run test --workspace e2e

test: test-go test-frontend

check: format-check typecheck build lint test test-end-to-end

clean:
	rm -rf bin internal/web/dist/assets internal/web/dist/*.html
