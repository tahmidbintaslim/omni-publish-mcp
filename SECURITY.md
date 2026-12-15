# Security model

Omni Publish trusts the local OS account, installed binaries, dependencies and MCP client. Restrict shell and filesystem access for agents. A process running with your privileges can modify software or invoke local helpers. Keychain is credential storage, not a sandbox. The software has not undergone an independent security audit.

## Where data goes

- Offline export parses Markdown and MDX without evaluating it. Keep inputs and local state private. Never put secrets inside articles or social copy. Content seen by a cloud assistant is subject to that assistant's data policies.
- Buffer uses a separate non-synchronizing macOS Keychain entry under `space.tahmid.omni-publish.buffer`. Only the native helper reads the key and sends it to https://api.buffer.com. No arbitrary GraphQL, URLs or auth headers are accepted as MCP arguments. Redirects are blocked. The personal API key itself can have broader permissions than this integration.
- DEV and Hashnode use separate Keychain entries and a short-lived local worker. The worker receives the credential via a private pipe and talks to the fixed provider origin. Never invoke a credential read operation in an interactive terminal.
- The npm package bundles universal macOS helpers. You can also compile them locally from the Swift source. Rebuilding may prompt Keychain for access again. Inspect the requesting binary before granting access.
- Under `~/.omni-publish/`, each content root has its own settings and journal. Article snapshots and export bundles are plaintext. Buffer state contains IDs and content digests. Do not commit, sync or share these files. Keep the journal across moves to avoid new remote drafts.

## Write boundaries

The bundled plugin has no live publishing tool. Buffer drafts can be saved without an additional confirmation after you enable a channel. Grant tool access only to a trusted client. Anyone able to call the enabled draft tools can transmit draft content to that workspace. Shared workspace members and external automations are outside these controls. Before editing, the helper checks the remote status, channel, text and due time. Concurrent changes between the final check and the provider write remain possible.

The standalone full server exposes a separate DEV publication path. It requires a matching preview, explicit native confirmation and device-owner authentication. A preview hash alone cannot authorize publication. Export-only mode disables remote tools.

## Recovery and reporting

If the response to a Buffer create is lost, do not retry with a new source ID or remove the database. Inspect Buffer drafts and preserve the project state. Ambiguous creates require manual reconciliation. An interrupted edit is reconciled only when the intended content is confirmed. If credentials may have been exposed, revoke them at the provider, remove the local Keychain entry and generate a replacement.

For a security issue, contact the maintainer privately via the repository's private vulnerability reporting channel if available. Do not paste tokens, account IDs, private content or full logs into a public issue.
