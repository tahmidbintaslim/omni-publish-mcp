# Contributing to Omni Publish

Use Node.js 22.13+ and a clean checkout. Run `npm ci --ignore-scripts`, `npm test` and `npm run demo`. The demo works without provider credentials. On macOS, run `npm run check:package` with Command Line Tools installed. The optional `npm run test:native` requires an interactive desktop.

## Changing an adapter

- Keep credentials out of tool schemas, logs, fixtures, screenshots and journals. Use synthetic accounts and mocked responses in tests.
- Test draft creation, same-ID updates, unchanged retries, ambiguous timeouts and edits made outside Omni Publish. Assert that the provider sees draft-only requests.
- Document which content leaves the machine and how users can revoke access. See [SECURITY.md](SECURITY.md).
- Keep real provider checks out of CI. The scripts ending in `-draft-check.mjs` write to accounts and require explicit authorization.

In a pull request, describe the user-visible change, tests run and any new permissions. Include a minimal synthetic Markdown example for parser changes. Report security issues privately.
