# BYO API key, multi-provider; no plugin-side proxy or hosted backend

The plugin supports Anthropic, OpenAI, Google, and any OpenAI-compatible endpoint (e.g. OpenRouter), selected per-vault in settings. Users supply their own API key; the plugin calls the provider directly from the desktop process. There is no hosted backend, no proxy, and no plugin-operated key.

Trade-offs:

- **Privacy:** note text goes provider → user's own account, not through a third-party (this plugin's author included). The README's privacy posture depends on this.
- **No lock-in:** any AI SDK-compatible provider works, so users can swap when pricing or model quality shifts.
- **No monetisation hook:** the plugin can't meter usage or charge subscriptions, by design.
- **Setup friction:** users must obtain and paste an API key before anything works. Accepted as the cost of the privacy / no-lock-in stance.

If a hosted backend is ever added (e.g. for shared / team features), this ADR will be superseded rather than amended — the BYO-key path should remain available.
