<p align="center"><img src="docs/logo.svg" alt="" width="72" height="72"></p>

<h1 align="center">Omni Publish</h1>

<p align="center"><strong>Turn Markdown and MDX into reviewable blog and social drafts, from Claude Code or Codex.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@tahmidbintaslimrafi/omni-publish-mcp"><img alt="npm version" src="https://img.shields.io/npm/v/%40tahmidbintaslimrafi%2Fomni-publish-mcp"></a>
  <a href="https://github.com/tahmidbintaslim/omni-publish-mcp/actions/workflows/checks.yml"><img alt="Checks" src="https://github.com/tahmidbintaslim/omni-publish-mcp/actions/workflows/checks.yml/badge.svg?branch=main"></a>
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue"></a>
  <img alt="Node 22.13 or newer" src="https://img.shields.io/badge/node-%E2%89%A522.13-brightgreen">
  <img alt="macOS for provider drafts" src="https://img.shields.io/badge/provider%20drafts-macOS%2013%2B-lightgrey">
</p>

<p align="center">
  <a href="https://omni.tahmid.space">Live demo</a> ·
  <a href="#try-it-without-credentials">Quickstart</a> ·
  <a href="#install-the-plugins">Plugins</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="SECURITY.md">Security</a> ·
  <a href="https://tahmid.space">More by Tahmid Rafi</a>
</p>

<p align="center"><img src="docs/hero.png" alt="The omni.tahmid.space demo: an MDX article on the left, its Hashnode draft preview on the right" width="860"></p>

Write in MDX. Turn a Callout into readable Markdown, keep a code example intact, and update the same draft after a typo fix. Omni Publish runs on your machine as a **stdio MCP server**. The **Claude Code plugin** connects it to **three agent skills**. The Codex plugin uses the same server and skills.

**Draft-only plugin · macOS Keychain · MIT · developer preview**

The plugin leaves live publishing out of its tool list. Offline export needs no account. Remote drafts send content to the provider you enable. Read the [security model](SECURITY.md) before connecting an account.

## Why

- Moving an article from MDX into each blog editor by hand breaks callouts, code blocks and links.
- Omni Publish converts it once and updates the same draft when you fix a typo, instead of making a new one.
- It is for developers who write in Markdown or MDX and use Claude Code or Codex.

## Features

- **Draft-only plugin**: the plugin's tool list has no live publish tool.
- **DEV and Hashnode drafts**: create, then update the same draft on later runs.
- **Buffer social drafts**: saved unscheduled, for you to review.
- **Offline exports**: ready-to-paste files for DEV, Hashnode, Medium and Substack, no account needed.
- **Takes the articles you already have**: no required settings, common MDX and HTML are converted, and every problem is listed with its line number.
- **macOS Keychain**: API keys stay in Keychain and never reach the MCP server.
- **Three agent skills**: cross-post, repurpose-social, seo-canonical-audit.

## How it works

![What runs where: the MCP client, server, helpers and Keychain stay on your Mac; only drafts you enable go to DEV, Hashnode or Buffer](docs/architecture.svg)

Editable source: [docs/architecture.excalidraw](docs/architecture.excalidraw) (open it at excalidraw.com).

## Install from npm

Use Node.js 22.13+ and a dedicated directory for articles. The default command starts the draft-only stdio server. For an offline first run, set both variables in your MCP client.

```json
{
  "mcpServers": {
    "omni-publish": {
      "command": "npx",
      "args": ["-y", "@tahmidbintaslimrafi/omni-publish-mcp@0.1.1", "serve-drafts"],
      "env": {
        "OMNI_CONTENT_ROOT": "/absolute/path/to/posts",
        "OMNI_EXPORT_SITE": "https://example.org/blog/"
      }
    }
  }
}
```

Replace the path and site. Remove `OMNI_EXPORT_SITE` to enable the draft tools after configuration. For provider setup on macOS 13+, use `npm install -g @tahmidbintaslimrafi/omni-publish-mcp@0.1.1` and substitute `omni-publish-mcp` for `node dist/cli.js` below. The plugin and three skills are included in the package folder.

## Try it without credentials

With Git, Node.js 22.13 or newer and npm, run

```sh
git clone https://github.com/tahmidbintaslim/omni-publish-mcp.git
cd omni-publish-mcp
npm ci --ignore-scripts
npm run demo
```

The demo starts a real MCP client and server with only local export enabled. It uses a temporary copy of [retries.mdx](examples/retries.mdx), edits the copy, retries, then removes its files. Once dependencies are installed, it runs offline.

```text
MCP connected · export_drafts only
created    hashnode/article.md  medium/article.html  substack/article.html
updated    hashnode/article.md  medium/article.html  substack/article.html
unchanged  hashnode/article.md  medium/article.html  substack/article.html
```

To keep the files, run `node dist/cli.js export examples/retries.mdx --site https://example.org/blog/` after the demo.

## Choose a destination

| Destination | What the connector does |
| --- | --- |
| Buffer | Saves short text drafts to enabled X, Bluesky and LinkedIn profiles. Edits reuse the same Buffer ID. No scheduling, queue management or sending tools. |
| DEV | Exports a paste-ready draft on any computer. On macOS it can also create and edit drafts in your account. The standalone full server also supports locally confirmed publication. |
| Hashnode | Exports Markdown for free. Optional GraphQL draft sync requires Pro. |
| Medium and Substack | Writes Markdown and sanitized HTML for manual editor handoff. |

## Install the plugins

Both plugins require Node.js 22.13+ and npm on your PATH. The first launch uses npx to fetch the pinned server with dependency installation scripts disabled. Set `OMNI_CONTENT_ROOT` and, for local-only exports, `OMNI_EXPORT_SITE` in the host environment before launch. A configured content root is required for remote tools.

In Claude Code run

```text
/plugin install omni-publish --marketplace tahmidbintaslim/omni-publish-mcp
```

For Codex run

```sh
codex plugin marketplace add tahmidbintaslim/omni-publish-mcp
codex plugin add omni-publish@omni-publish-tools
```

Restart the client. These commands install directly from the project's GitHub marketplace. See [Privacy](PRIVACY.md) for data handling.

The plugin runs the CLI in `serve-drafts` mode. Its tool list excludes `publish_and_syndicate`. Set the content root consistently for setup and client launches. Without it, the server uses its working directory. Configure the chosen integration below before using the remote tools.

- `/omni-publish:cross-post` prepares a local export or an explicitly requested blog draft.
- `/omni-publish:repurpose-social` drafts social copy and can save selected text variants in Buffer.
- `/omni-publish:seo-canonical-audit` reviews links and metadata using the client's available read tools.

## Buffer drafts

1. Run `node dist/cli.js buffer-login`. Enter your [Buffer personal API key](https://publish.buffer.com/settings/api) only in the secure macOS field. The helper verifies the account and prints account, organization and channel IDs.
2. Run `node dist/cli.js buffer-enable ACCOUNT_ID ORGANIZATION_ID CHANNEL_ID` with those IDs. Append more channel IDs separated by spaces if needed. This binds the selected channels to this content root. The command refuses to overwrite an existing binding. Buffer works independently of blog setup.
3. Call `buffer_channels` to confirm the allowlist, then `buffer_save_draft` with a stable source ID, one enabled channel and text of up to 280 UTF-16 code units.

```json
{"source_id":"retrying-safely-summary","channel_id":"CHANNEL_ID","text":"A timeout can hide a successful save. Check the remote draft before you retry."}
```

A successful response reports the post ID, draft status and a null due time. Repeat with the same source ID and channel to update. Repeating identical text performs a read without another write. Keep the source ID distinct per variant. The connector refuses scheduled, sent, externally edited or disconnected targets. The [Buffer API](https://developers.buffer.com/examples/create-draft-post.html) requires a mode even for drafts. The helper fixes `saveToDraft: true` in both mutations and never supplies a due time. Only text is supported. A draft may be visible to other workspace members.

The optional `node scripts/buffer-draft-check.mjs bluesky` integration check **writes a real test draft** and updates it. Run it only on an authorized account with exactly one selected profile for that service. Use `twitter` or `linkedin` for other profiles. Use `--resume` to skip the first revision. The normal test suite uses fixtures.

## Free local draft exports

From a checkout with Node 22.13 or newer, run the following in the project folder.

```sh
npm ci --ignore-scripts
npm run build
node dist/cli.js export examples/retries.mdx --site https://example.org/blog/
```

No init, Keychain login, API token or paid plan is required. The sample uses a placeholder site. For your own article, set `OMNI_CONTENT_ROOT` to the absolute content directory, use a relative file path and supply your actual HTTPS site prefix. If the project already has a site configured you can omit `--site`. Select destinations with `--platforms devto` or `--platforms medium,substack`. The default selects all four. Add `--json` for machine-readable output; piped output is always JSON.

The CLI prints one private directory per destination under `~/.omni-publish/<project>/exports/`. Each contains the converted body in `article.md`, a sanitized `article.html` and a `metadata.json` with the title, tags, canonical URL and editor instructions. External images stay in the files. The local HTML preview blocks network resources, so check images and code formatting in the destination editor.

| Destination | Draft workflow |
| --- | --- |
| DEV | Paste the whole `article.md` into the basic Markdown editor at dev.to/new. The title, tags, original URL and `published: false` are already at the top. |
| Hashnode | Paste the Markdown body into a draft. Enter the title, tags and original URL separately. No GraphQL request is made. |
| Medium | Copy the rendered HTML body into a new story. Add the title and set the canonical link separately. [Medium has closed new API integrations](https://help.medium.com/hc/en-us/articles/213480228-API-Importing). |
| Substack | Copy the rendered HTML body into a new post. A source link is appended. It does not configure a canonical tag on Substack. Leave delivery controls untouched. [Substack's developer terms](https://substack.com/api-tos) describe public data access. |

To run MCP with only local export available, set `OMNI_EXPORT_SITE` to your HTTPS prefix in the server environment and start `node dist/cli.js serve`. This exposes only `export_drafts`. Without this variable, `export_drafts` uses the saved site or takes a `site` input from the client. Use this input for the example.

```json
{"file_path":"examples/retries.mdx","platforms":["devto","hashnode","medium","substack"]}
```

An export never calls a publishing API or obtains a publishable draft handle. The output stays in plaintext on your Mac. Keep the frontmatter ID stable and unique across articles. Without one, drafts follow the file path. Repeating an export reuses the same folder even after a slug change. Unchanged files are skipped. Edit your source and regenerate, or copy the bundle elsewhere before editing a generated file. On interruption, retry the same command. A local journal allows only known file versions during recovery and stops on unexpected changes.

### What gets converted

Only a title is required, from `title:` or a first `# heading`. The file name fills in a missing `id` and `slug`, tags become lowercase words and the first four are kept. A `canonical_url` on your own site is used as the original address.

| In the article | In the draft |
| --- | --- |
| Links to other articles, `/root` links | The full address on your site |
| `import`, `export`, comments | Removed |
| Components with text inside, such as `<Tabs>` | The text, without the component |
| `<Sandpack code="..." />` | A code block |
| `<br>`, `<img>`, and styling tags such as `<kbd>` | Markdown |
| `{expressions}`, components with no text, other HTML, images on your computer | Stops, and lists each one with its line number |

Each change that needs your eye comes back as a warning. Article code is never run and your source file is never edited.

## Trust boundary

Use a dedicated, trusted content directory. Anyone with tool access can prepare its nonhidden Markdown files. Enabling draft sync authorizes the client to send their converted bodies to your configured provider. Never put credentials in content. Treat drafts as data sent to a third party.

For DEV and Hashnode, the macOS login dialog saves a non-synchronizing generic password in Keychain. A short-lived worker receives it through a private pipe from the Swift executable and sends it only to the fixed provider origin, with redirects disabled. The MCP process never receives that pipe. Never paste a key into a prompt, a CLI argument or a config file. Raw API errors are discarded.

This boundary assumes a trusted OS user, installation and client launcher. The native executable has a credential read operation for the worker. Other processes running as your user with Keychain access could invoke it too. Restrict agent shell, filesystem and accessibility permissions. The macOS helpers are ad hoc signed and have no Apple Developer ID or notarization. Keychain may request access after rebuilding.

## Hashnode drafts

Use one destination per content root. DEV remains the default. Use a separate root for Hashnode so its journal and permissions remain isolated. Build the TypeScript and native helper using the commands below before setup.

```sh
export OMNI_CONTENT_ROOT="/absolute/path/to/hashnode-posts"
node dist/cli.js init --site https://example.org/blog/ --account YOUR_HASHNODE_USERNAME --hashnode-publication YOUR_PUBLICATION_ID --allow-drafts
node dist/cli.js login
```

Login verifies a personal access token against Hashnode and stores it under the separate Keychain service `space.tahmid.omni-publish.hashnode`. Use the same content root when launching MCP. Set both target_platforms and platforms to `["hashnode"]`. Run verify_connections to check publication draft access before syncing. Account authentication can succeed while the publication lacks [Hashnode Pro access](https://hashnode.com/changelog/2026-05-13-graphql-api-paid-access).

The adapter uses the [Hashnode GraphQL API](https://github.com/Hashnode/gql-skill) at https://gql-beta.hashnode.com/. It reads the current user's drafts and only sends createDraft and updateDraft mutations. Each input includes originalArticleURL, tag slugs and activateNewsletter set to false. Scheduled drafts and submissions under review are blocked. Hashnode preview and publication tools support cancellation rehearsal only. There is no public dispatch implementation for Hashnode.

From a source checkout, run `OMNI_TEST_CANCEL=1 node scripts/hashnode-draft-check.mjs USERNAME PUBLICATION_ID` for a real draft-only integration check. This needs an existing Keychain login and permission to create one unscheduled test draft on that publication. It uses a separate local test directory and checks the tag, canonical URL, same-ID edit, repeated sync, native cancellation, invalid handle and replay. It leaves the draft for inspection. Run `OMNI_TEST_CANCEL=1 npm test` to use simulated provider responses with the real macOS cancellation handler after building the helper.

## DEV setup

Use Node 22.13+ with node:sqlite and macOS Command Line Tools. From the package checkout run

```sh
npm ci --ignore-scripts
npm run build
npm run native
npm test
export OMNI_CONTENT_ROOT="/absolute/path/to/posts"
node dist/cli.js init --site https://example.org/blog/ --account YOUR_DEV_USERNAME --allow-drafts
node dist/cli.js login
```

Replace the path, site prefix and username. Omit `--allow-drafts` for offline preparation and optional connection checks. Login is unnecessary for preparation. Init refuses to replace existing state. To change draft consent, stop the server and edit only `allowDrafts` in the private config printed by init. Use Keychain Access to delete the entry under `space.tahmid.omni-publish.devto` and revoke the key at DEV if needed.

Configure your stdio client with absolute paths. Use the same content root as setup. When unset it defaults to the launch directory.

```json
{
  "mcpServers": {
    "omni-publish": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/omni-publish-mcp/dist/cli.js", "serve-drafts"],
      "env": {"OMNI_CONTENT_ROOT": "/absolute/path/to/posts"}
    }
  }
}
```

### A first article

Save as `retries.mdx` in the content directory. Keep the ID stable across renames and the slug unique. All four settings are optional.

```mdx
---
id: article-42
slug: retries
title: Retrying safely
tags: [typescript, webdev]
---

<Callout type="info">

A timeout can follow a successful write.

</Callout>

<Sandpack code="const attempts = 1" />
```

1. Call `validate_and_prepare` with `{"file_path":"retries.mdx","target_platforms":["devto"]}`. The canonical URL uses the site prefix plus slug. Inspect the local source. HTTPS links are not fetched. The parser checks local files and simple heading fragments, strips frontmatter, unwraps block Callouts and fences literal Sandpack code. See [What gets converted](#what-gets-converted). Maximum source size is 512,000 bytes.
2. Call `verify_connections` with `{}`. It checks identity, reporting unknown scopes or quota as null. It makes no test writes.
3. Call `create_drafts` with `{"snapshot_id":"<snapshot UUID>","platforms":["devto"]}`. This sends an unpublished draft to DEV. Repeat preparation and sync after an edit. Live edits stay local.

### Optional standalone publication

The plugin and the stdio example above stop at drafts. Only use the standalone `serve` command if you explicitly want the live DEV workflow.

1. Call `preview_payload` with `{"draft_ids":["<draft UUID>"]}`. The returned preview expires in five minutes.
2. Call `publish_and_syndicate` with `{"draft_ids":["<draft UUID>"],"preview_id":"<preview UUID>"}`. Review the exact request locally. Cancel is the default. Publishing or changing a live article requires explicit approval and macOS device-owner authentication. A cancelled review consumes the preview. Check the account, content and canonical URL before approving.

## Recovery and limits

Each real content root maps to a private directory in `~/.omni-publish/`. Its `.omni-publish.lock.json` contains plaintext article snapshots (latest 32 preparations plus tracked records), account IDs and write state. Keep the directory private and backed up. A SQLite transaction serializes writers. A durable journal entry precedes each request. Never delete the journal to retry a write.

After an uncertain response, prepare the same file and call create_drafts again. The engine checks the [authenticated DEV article list](https://developers.forem.com/api/v1). A matching lost create requires local approval to link. An ambiguous match, missing record, unexpected transformation or external edit stops automatic writes. Check DEV manually, preserve a backup and reconcile the journal before proceeding. No automated reset or merge is provided. The engine scans at most 100 pages and can hit account rate limits. There is a remaining race between the last remote check and PUT because the API does not provide a guaranteed transactional edit here.

## Verification

Run `npm run check:package` on macOS to build a temporary tarball, check its contents, install it with lifecycle scripts disabled and verify the seven draft-mode tools over stdio. This requires registry access. Both native helpers target macOS 13+ on Apple Silicon and Intel.


`npm test` builds TypeScript and uses temporary project directories, a simulated DEV API, approval doubles, independent workers and a real stdio MCP client. It never needs a real API key. `npm run native` separately compiles the macOS helper. For manual validation on a test account, verify identity, inspect an unpublished draft in DEV, cancel publication and verify that it remains private. Only approve a public test if intended.

### Native cancellation and DEV draft checks

On an interactive macOS desktop, run `npm run test:native` to build the helper and exercise its Cancel button with a local fixture. It does not use a credential. The helper reports the exact decision with a SHA-256 digest of the review bytes. A missing or malformed receipt blocks dispatch. The test mode shares the production button handlers and cannot approve. Its optional timer only activates Cancel in that mode.

For an existing Omni Publish integration draft, set `OMNI_TEST_CANCEL=1` and run `node scripts/dev-draft-check.mjs USERNAME --existing DRAFT_ID`. This requires the dedicated integration project and its original journal. The runner checks the owner, ID and fixture before updating the test draft to revision 3 with the testing tag. It refuses public writes and new drafts in this mode. Once the target revision and tag are present, the remote run is read-only. Omit the environment variable to click Cancel manually. The test checks explicit cancellation and preview replay. It does not exercise a successful public write.

DEV request tags are JSON arrays. The journal retains the original comma-separated representation. An interrupted write from a previous build may need manual reconciliation if its payload digest differs.

## Roadmap

Planned work and bugs live in [GitHub issues](https://github.com/tahmidbintaslim/omni-publish-mcp/issues). No dates are promised.

---

<sub>Built by <a href="https://tahmid.space">Tahmid Rafi</a>. Other projects: <a href="https://tapasui.tahmid.space">Tapas UI</a> · <a href="https://sorbetui.tahmid.space">Sorbet UI</a> · <a href="https://umlstudio.tahmid.space">UML Studio</a> · <a href="https://github.com/tahmidbintaslim">all repos</a></sub>
