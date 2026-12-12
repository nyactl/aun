PROFILE ?= full
BINARY ?= bin/lantern
GO_PACKAGES = ./cmd/... ./internal/...
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo development)

.PHONY: install frontend build build-light format format-check lint typecheck test test-go test-frontend test-end-to-end check clean

install:
	npm ci

frontend:
	LANTERN_PROFILE=$(PROFILE) npm run build --workspace frontend
	touch internal/web/dist/.gitkeep
	node scripts/check-budget.mjs $(PROFILE)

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
	go vet $(GO_PACKAGES)
	go tool staticcheck $(GO_PACKAGES)
	npx eslint .

typecheck:
	npm run typecheck --workspaces

test-go:
	go test -race $(GO_PACKAGES)

test-frontend:
	npm run test --workspace frontend

test-end-to-end:
	npm run test --workspace e2e

test: test-go test-frontend

# The light build comes first because both builds share the embedded
# directory, and the end-to-end tests of the full build need it last.
check: format-check typecheck build-light build lint test test-end-to-end

clean:
	rm -rf bin internal/web/dist/assets internal/web/dist/*.html
