# Contributing

Thanks for your interest in aun. Bug reports, ideas and pull requests are welcome. aun is a side project maintained in spare time, so answers may take a while.

## Before you start

- For a question, use [Discussions](https://github.com/nyactl/aun/discussions).
- For a bug, open an issue with the smallest Markdown that shows it.
- For a larger change or a new feature, open an issue first so we can agree on the approach before you put time into it. Small fixes can go straight to a pull request.

## Development

You need Go (version in `go.mod`), Node.js (version in `.nvmrc`), Chrome and Neovim.

```sh
make install  # npm dependencies
make build    # bin/aun, with the frontend embedded
make check    # everything CI runs: formatting, types, lint, unit and end-to-end tests of both builds
```

Read [docs/architecture.md](docs/architecture.md) first, and the [decisions](docs/decisions/) behind it. The main rules:

- The Markdown source is the document. Text that wasn't edited is written back byte for byte.
- A feature is a module in `frontend/src/modules` with a `manifest.ts` and an `index.ts`, and is listed in the build profiles in `frontend/src/profiles`. The light build must keep working without it.
- The initial page has a size budget, checked by every build ([frontend/performance-budget.json](frontend/performance-budget.json)). Load heavy code lazily.

## Pull requests

- One topic per pull request, with tests: Go tests next to the code, unit tests in `frontend`, end-to-end tests in `e2e/tests` for behaviour in the browser or with Neovim.
- `make check` passes.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, ...): the changelog is generated from them.
- Update the README or docs when the change is visible to users.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By taking part you agree to it.
