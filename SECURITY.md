# Trust boundaries

Use this experimental bridge only with projects, local processes and agents you trust. A paired message is data. It does not authorize a command, a file change, access to secrets, a permission change or a new recipient.

- Local role keys, pairing metadata, backups and SQLite journals are under the installation's `.local/`. Client configuration can include absolute paths and unrelated settings. Keep these files out of version control, logs and bug reports.
- The bridge checks project identity, desktop processes and socket ownership. Processes running as the same OS user can access local files or imitate roles. Project separation does not protect against a malicious same-account process.
- Messages are delivered through desktop clients. Text can appear in process arguments, transcripts and provider requests. Never send credentials, customer data or private keys. Journal cleanup runs after seven days in active databases. Old pair databases, configuration backups and desktop transcripts may remain.
- Trusted replies start disabled. They are limited to ordinary questions, translation, supplied code analysis and authorized status reports. The router enforces reply correlation and task state. Agents and clients enforce the scope of the answer. Keep tool approval controls enabled.
- To disable replies, run `node cli.mjs trust off --project "$P"` while connected, then stop the service. Review any unexpired queued messages before reconnecting.

## Reporting concerns

Use GitHub's private vulnerability reporting feature if available. Otherwise open a minimal issue requesting a private channel. Do not post exploit details, raw logs, real conversation IDs or configuration files publicly.
