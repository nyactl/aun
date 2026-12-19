# Security

## Supported versions

Only the latest release gets security fixes.

## Reporting a vulnerability

Please don't open a public issue. Report it privately through [GitHub's security advisories](https://github.com/nyactl/aun/security/advisories/new) and include the version, the steps to reproduce and what an attacker gains.

aun is maintained in spare time; you'll get an answer within two weeks. A confirmed vulnerability is fixed in a patch release and published as an advisory, with credit to you unless you prefer otherwise.

## Scope

aun is a local tool: it listens on `127.0.0.1`, and every run has its own random token. Of most interest are ways for a web page, a Markdown file or a diagram to read or write files, reach the server without the token, or run scripts in the editor's page. How aun protects against this is described in the README under [Security](README.md#security).
