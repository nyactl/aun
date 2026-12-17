PROFILE ?= full
BINARY ?= bin/aun
GO_PACKAGES = ./cmd/... ./internal/...
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo development)

.PHONY: install frontend build build-light format format-check lint typecheck test test-go test-frontend test-end-to-end check clean

install:
	npm ci

# The light profile is built into a directory of its own and embedded by the
# "light" build tag, so both profiles can be built side by side.
ifeq ($(PROFILE),light)
DISTRIBUTION = internal/web/dist-light
TAGS = light
else
DISTRIBUTION = internal/web/dist
TAGS =
endif

frontend:
	AUN_PROFILE=$(PROFILE) npm run build --workspace frontend
	touch $(DISTRIBUTION)/.gitkeep
	node scripts/check-budget.mjs $(PROFILE)

build: frontend
	go build -tags "$(TAGS)" -ldflags "-X github.com/nyactl/aun/internal/cli.Version=$(VERSION)" -o $(BINARY) ./cmd/aun

build-light:
	$(MAKE) build PROFILE=light BINARY=bin/aun-light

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

check: format-check typecheck build-light build lint test test-end-to-end

clean:
	rm -rf bin dist internal/web/dist/assets internal/web/dist/*.html internal/web/dist-light/assets internal/web/dist-light/*.html
