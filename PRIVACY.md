# Omni Publish privacy

Omni Publish runs locally. The project has no hosted application backend, analytics or telemetry. The plugin launcher downloads its pinned npm package and dependencies through npm. The host assistant may process prompts, article content and tool results under its own policies.

Exports, settings and draft journals stay in the local user account. The user controls their retention. The macOS helpers store provider credentials in Keychain. Never include credentials in content or chat.

When you enable a destination and request a draft, the provider receives the draft and associated metadata. Connection checks send authenticated requests. Drafts can be visible to collaborators. Removing the plugin leaves remote drafts and local state intact.

To disconnect, revoke provider keys and remove the corresponding Omni Publish entries in Keychain Access. Back up the journal before deleting local project data under ~/.omni-publish. Manage remote drafts at each provider. See [Security](SECURITY.md) for the trust model and reporting instructions.
