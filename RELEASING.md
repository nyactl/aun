# Releasing

## Semver guidelines

| Bump                         | When                                                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **Major** `v1.0.0`, `v2.0.0` | Breaking changes: renamed or removed commands, flags or configuration keys, changed key bindings, a changed Neovim plugin interface |
| **Minor** `v0.x.0`           | New features, modules, renderers, commands or configuration keys, fully backward-compatible                                         |
| **Patch** `v0.x.y`           | Bug fixes, performance improvements, dependency and renderer updates, documentation                                                 |

While the version is `v0.x`, configuration keys and key bindings may still change in a minor release; such changes are named in the release notes.

## Pre-release checklist

- [ ] `make check` passes
- [ ] GoReleaser dry run succeeds: `goreleaser release --snapshot --clean --skip=publish`
- [ ] README reflects new commands, keys and configuration keys
- [ ] Version bump follows the guidelines above

## Stable release

```sh
git tag v0.x.0
git push origin v0.x.0
```

GitHub Actions takes it from there:

1. Go and frontend tests run; the release is blocked if they fail
2. GoReleaser builds `aun` and `aun-light`, `.deb`, `.rpm` and tarballs
3. The GitHub Release is published with all artifacts
4. The Homebrew formula in `nyactl/homebrew-tap` is updated
5. `CHANGELOG.md` is committed back to `main`

After the release workflow completes, replace GoReleaser's generated changelog with prose release notes covering only user-facing changes, with usage examples:

```sh
gh release edit vX.Y.Z --notes "..."
```

## Verifying release signatures

Every release is signed with [cosign](https://github.com/sigstore/cosign) using keyless signing via [Sigstore](https://sigstore.dev). The signature is tied to the GitHub Actions workflow identity for the exact tag.

Each release publishes `checksums.txt` (SHA256 hashes of all artifacts) and `checksums.txt.sigstore.json` (the cosign bundle).

```sh
VERSION=v0.1.0

curl -LO https://github.com/nyactl/aun/releases/download/${VERSION}/checksums.txt
curl -LO https://github.com/nyactl/aun/releases/download/${VERSION}/checksums.txt.sigstore.json

cosign verify-blob \
  --bundle checksums.txt.sigstore.json \
  --certificate-identity "https://github.com/nyactl/aun/.github/workflows/release.yml@refs/tags/${VERSION}" \
  --certificate-oidc-issuer "https://token.actions.githubusercontent.com" \
  checksums.txt

curl -LO https://github.com/nyactl/aun/releases/download/${VERSION}/aun_${VERSION#v}_darwin_arm64.tar.gz
sha256sum --check --ignore-missing checksums.txt
```

## Pre-release

```sh
git tag v0.2.0-rc.1
git push origin v0.2.0-rc.1
```

GoReleaser marks it as a pre-release; the Homebrew tap is not updated and `CHANGELOG.md` leaves it out. Promote with the stable tag once validated.
