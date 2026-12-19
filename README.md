<div align="center">

# AgentBridge Desktop

**Ask a question in Codex. Get an answer from Claude Code. Or go the other way.**

`macOS`  ·  `Node.js 24+`  ·  `MCP over stdio`  ·  `MIT`

[简体中文](README.zh-CN.md) · [Quick start](#quick-start) · [Compatibility](docs/compatibility.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

</div>

---

AgentBridge pairs two existing desktop sessions in the same project. Each agent keeps its own conversation history. The bridge routes messages locally, records delivery status and tracks reviews across commits.

| Codex · Orion | Claude Code · Atlas |
| :--- | :--- |
| Can you check the new positive-number filter? | Both signed zeros count as positive. Try a strict comparison. |
| Fixed. I added a test for the smallest positive value too. | The boundary case passes. Ready for your review. |

*Illustrative exchange. The user decides whether to accept a review.*

> [!IMPORTANT]
> Experimental, independent integration. Desktop processes and socket formats may change. Start in a disposable project. The bridge uses local transport, but your desktop clients can send content to their model providers. [Read the trust boundaries](SECURITY.md) before pairing.

## How it works

```mermaid
flowchart LR
  C["Codex"] <-->|MCP and queue| B["AgentBridge"]
  B <-->|MCP and inbox| A["Claude Code"]
  B --- J[("Project journal")]
  classDef client fill:#16344a,color:#fff,stroke:#5db7c1
  classDef bridge fill:#115e59,color:#fff,stroke:#5eead4
  class C,A client
  class B bridge
```

- **One pair per project.** Select a Claude session by name or UUID. Reconnects use the pinned session IDs. Separate projects have independent queues and journals.
- **One question, one reply.** Optional trusted mode allows one correlated answer. A result cannot generate another reply ticket.
- **Bounded review.** Compare commits, record findings, submit revisions and stop for human acceptance. No automatic merge or push.

## Quick start

### 1 · Install and test

Clone this repository on a Mac and run the following from its root. Use Node.js 24 or newer, both desktop apps in `/Applications`, Claude Code CLI and a Codex CLI with `queue --thread`. See [supported layouts](docs/compatibility.md).

```sh
npm ci --ignore-scripts
npm test
```

Tests use temporary sockets and synthetic sessions. No model calls or desktop pairing are needed.

### 2 · Pair two open sessions

Open the **same project directory** in both desktop apps. Name the Claude session, for example `Atlas`. Get the Codex **thread UUID** from its session details or thread link. Keep running bridge commands from this repository.

```sh
P="/absolute/path/to/your/project"
node cli.mjs sessions --project "$P"
node cli.mjs bind "Atlas" "<codex-thread-uuid>" --project "$P"
node cli.mjs connect --project "$P"
node cli.mjs doctor --project "$P"
node cli.mjs list --project "$P"
```

Replace both placeholders. Check that both agents show `desktop_verified: true`. A passing doctor check verifies endpoints only. If names collide, use the Claude UUID from `sessions`.

### 3 · Connect MCP

Preview the two client configurations with `node cli.mjs mcp-config --project "$P"`. Before installing, exclude `.mcp.json` and `.codex/config.toml` from commits in the target project. The installer edits these files and stores a private backup in the bridge installation.

```sh
node configure.mjs install --project "$P"
```

Reload the clients if needed and review any permission prompts. From either session, try **“Use agent-bridge to list the paired agents, then send the other agent a one-way hello.”** To check the connection without a client reload, run `node invoke.mjs codex list_agents --project "$P"`.

### 4 · Optional automatic Q&A

```sh
node cli.mjs trust on --project "$P"
node cli.mjs trust status --project "$P"
```

Ask either agent to send a `task.request` for a translation. The receiving agent checks its own `trusted_questions` in `list_agents`, matches the body and replies with `task.result`, the original `task_id` and `reply_to`. Clients must load the MCP instructions and permit tool use. Notifications use `message` and do not invite replies. Revoke with `trust off`. Changing the paired session clears trust.

## Operations

Append `--project "$P"` to each command. Omitting it selects the bridge installation directory.

| Goal | Command |
| --- | --- |
| Request a new Claude Desktop session | `node cli.mjs new "Atlas"` |
| Restore a session without changing the pair | `node cli.mjs restore "Atlas"` |
| Inspect connectivity and delivery | `node cli.mjs status` |
| Suspend or resume delivery | `node cli.mjs pause` · `node cli.mjs connect` |
| Stop the project service | `node cli.mjs stop` |
| Undo client configuration if unchanged | `node configure.mjs restore` |
| Inspect a review | `node cli.mjs task show <task-id>` |
| Record an explicit human acceptance | `node cli.mjs accept <task-id>` |

To switch sessions, finish active tasks and clear pending deliveries, then stop, bind and connect. Persistent bindings have no automatic expiry. On unexpected service exit, a new CLI or MCP call can restart an enabled service.

**Delivery states** · `waiting` means no write occurred and reconnection can retry. `submitted` and `queued` indicate handoff only. Check for a matching response to confirm receipt. Ambiguous writes are never replayed automatically.

## Review lifecycle

Use `start_review` with the peer agent ID, two full Git commit hashes, a scope and a round limit. The default is three rounds. Reviewers call `submit_review`. Developers call `submit_revision` after testing a fix. See [the demo protocol](demo/PROTOCOL.md) for payloads.

| Outcome | Next state |
| --- | --- |
| Changes requested within the round limit | `CHANGES_REQUESTED` |
| Pass with test evidence and only informational notes | `USER_ACCEPTANCE` |
| Verification gap, missing evidence or unresolved round limit | `HUMAN_REQUIRED` |
| Approved by the user | `DONE` |

## Credits

The Claude wire adapter is based on [vstratful/agent-bridge-mcp](https://github.com/vstratful/agent-bridge-mcp). See the [upstream MIT notice](docs/UPSTREAM_LICENSE.txt) and [project license](LICENSE). This project is independent of OpenAI and Anthropic.
