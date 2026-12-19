# Compatibility and troubleshooting

The initial live tests used Intel macOS 15, Node 26, the ChatGPT desktop app with its bundled Codex runtime, and Claude Desktop in local Code mode. Windows, Linux, Apple Silicon desktop sessions and cloud workspaces have not been validated end to end.

| Component | What the adapter expects |
| --- | --- |
| Codex | ChatGPT.app in /Applications, a loaded thread with a writer lock and matching project metadata, and a CLI that supports queue |
| Claude | Claude.app in /Applications, local session metadata, a matching desktop process chain and a private v1 Unix socket |
| CLI discovery | ~/.local/bin, ~/.npm-global/bin, /opt/homebrew/bin or /usr/local/bin |
| Git | Full commit IDs in the selected project, with the base an ancestor of the target |

**No sessions listed.** Check the physical project directory and open the session in the desktop app. Historical discovery samples title and directory records at the head and tail of local transcripts. Long or renamed paths can prevent discovery.

**New or restored session not verified.** Desktop versions may require selecting a directory, unarchiving or naming the session. Check the session list before trying again. A launch request alone does not establish a pairing.

**Messages waiting.** Check both original sessions and run the status command. The service checks approximately every ten seconds while waiting and every thirty seconds otherwise. A new app build can change its runtime path. Report a redacted layout and keep endpoint validation enabled.

**Tests fail on socket creation.** Run on a Mac with access to a temporary Unix socket directory. Tests do not need an actual desktop conversation.
