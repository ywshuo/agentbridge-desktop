# Contributing

Start with a small reproducible case. For desktop compatibility reports include the OS, app and CLI versions, expected result and observed delivery state. Replace paths, account names, project names and session IDs with fictional examples.

1. Install Node 24+ on macOS and run `npm ci --ignore-scripts`.
2. Add a focused test under `tests/`. Use temporary directories and synthetic IDs. Never send messages to a real user during a test.
3. Run `npm test` and `git diff --check`. The formatting preferences are in `.prettierrc.json`.
4. Explain the change, its effect on existing pairings and any manual checks in the pull request.

The MCP entry point is `mcp.mjs`. The daemon owns the journal. Routing lives in `src/router.mjs`, review transitions in `src/review.mjs`, and desktop verification and delivery in `src/native.mjs` and `src/peer.mjs`.

Keep endpoint checks, user approval boundaries and protection against duplicate delivery intact. See [Security](SECURITY.md) for private reports.
