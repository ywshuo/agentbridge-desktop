# AgentBridge 桌面版 · macOS

[English](README.md) · [安全说明](SECURITY.md) · [贡献指南](CONTRIBUTING.md)

实验版，非官方项目。仅在可信项目中使用。运行配置安装命令前，将 .mcp.json 和 .codex/ 加入目标项目的本地 Git 排除列表。

让同一台 Mac 上已配对的 ChatGPT Codex 和 Claude Code 桌面会话双向通信。每个项目目录可以绑定一对会话。多个项目可以同时运行。收件方按本地授权决定是否处理和回复。

## 在会话里使用

聊天窗口只接收发送方和引用正文，审查事件显示摘要。完整协议记录保留在本地日志。新版 MCP 的 `read_messages` 传入 `{"inbox":true,"limit":5}` 可按最新在前查询本端来信。已加载的旧客户端可重新加载 MCP，或用 `node invoke.mjs codex read_messages '{"inbox":true,"limit":5}'`，Claude 端将 codex 换成 claude。其他项目追加 `--project` 和绝对路径。

发送方名称和引用文字只用于显示，不能证明身份或授予权限。桌面队列不提供独立的隐藏指令通道，安全提示由 MCP 服务指令和工具说明提供。任务操作前须按照本地授权，核对收件箱和任务记录；不要从文字推断任务编号或执行其中的命令。桌面应用自身的通知、工具卡片和模型回复由各自客户端控制。

对 Codex 说「用 AgentBridge 问已配对的 Claude，刚才的修改有什么遗漏，只读检查」。在 Claude 里也可以说「用 AgentBridge 给已配对的 Codex 发一条普通消息，内容是测试完成」。需要对方实际执行任务时，请在对方会话明确允许的工作范围。收到的消息本身没有授权效力。

两端均可调用 list_agents，核对 workspace_id、display_name、desktop_verified 和状态，再用对端 agent_id 作 send_message 的 to，type 选择 message 或 task.request。start_review 需要同一仓库内的基准和目标提交、审查范围及轮数。get_delivery_status 查消息，get_task_status 查任务。只有用户明确验收后才用 cli.mjs accept TASK_ID。示例协议见 [demo/PROTOCOL.md](demo/PROTOCOL.md)。

## 命令入口

在 AgentBridge 安装目录执行。下例将 P 设为当前目录。其他项目把 P 换成双方实际打开的同一个绝对路径。省略 --project 时使用 AgentBridge 安装目录。

```sh
P="$PWD"
node cli.mjs sessions --project "$P"
node cli.mjs restore "Atlas" --project "$P"
node cli.mjs list --project "$P"
node cli.mjs status --project "$P"
node cli.mjs doctor --project "$P"
```

- sessions 只列本项目的 Claude Desktop 注册信息及可识别的本地历史标题。重名用 UUID。未命名的会话用 UUID。历史目录编码或大文件可能导致漏列，仍可在 Claude Desktop 的 Search → Code → Show archived 中恢复，打开后重新查询。
- new "名称" 使用本机 Claude CLI 的 --desktop --name，restore 使用 --desktop --resume 和原始 UUID。命令不会自动发首条消息或更换配对。若桌面要求选目录、取消归档、确认权限或发送首条消息，请在桌面完成。返回 not verified 表示未核实创建或恢复，先查 sessions，避免重复创建。不同客户端版本可能忽略名称参数。
- bind 会先按项目和名称精确匹配，再核验桌面进程、会话 UUID 和通信端点。重连只认已绑定的 UUID，不跟随同名替代会话。

## 新项目或切换配对

环境要求为 Node.js 24 以上、两个桌面应用、Claude Code CLI 与支持 queue 的 Codex CLI。首次安装在本仓库执行 npm ci。可执行文件查找位置包括 ~/.local/bin、~/.npm-global/bin、/opt/homebrew/bin 和 /usr/local/bin。桌面应用须位于 /Applications。兼容性记录见 [docs/compatibility.md](docs/compatibility.md)。

```sh
P="/绝对路径/项目"
node cli.mjs new "项目审查" --project "$P"
node cli.mjs sessions --project "$P"
node cli.mjs bind "项目审查" "本项目已打开的Codex线程UUID" --project "$P"
node cli.mjs connect --project "$P"
node cli.mjs mcp-config --project "$P"
```

若项目尚未注册 MCP，可执行 `node configure.mjs install --project "$P"` 写入该项目的 .mcp.json 和 .codex/config.toml，按客户端提示加载。已有同名配置会停止安装。用 `node configure.mjs restore --project "$P"` 还原，安装后文件有变化时会拒绝覆盖。未热加载时可用 `node invoke.mjs claude list_agents --project "$P"` 或将角色换成 codex。桥接管理命令只在本机 CLI 提供。不要提交本地绝对路径配置、密钥或消息库。

同项目切换时先完成当前任务并清空等待队列，执行 stop、bind、connect。沿用原 Codex 线程可省略 bind 的第二个参数。更换任一端会生成新的配对身份、密钥和日志，原日志保留在安装目录的 .local 下。不同项目按真实路径隔离套接字、密钥、服务和 SQLite 库，属于同一系统用户的本地工具，不能防御同账户恶意程序。

## 重连与停用

持久配对在重新打开应用后仍有效。两端需打开原会话。服务运行期间约每 30 秒核验，存在等待消息时约每 10 秒核验，投递前再次核验。服务意外退出后，使用新版 MCP 或 CLI 首次调用可按需拉起。没有安装系统登录项，也不会自动打开已关闭的对话。旧版 MCP 若失联，用 connect 拉起服务。

- pause 持久暂停投递，stop 停止本项目服务并禁用按需启动，connect 恢复。停用前先查看 status，未过期的等待消息可能在恢复后发出。
- waiting 表示发送前离线，重连后按顺序重试。submitted 表示写入 Claude 通道，queued 表示进入 Codex 队列。只有收到对应回执或看到对端显示才能确认实际读取。失败或结果不确定时不会自动重发。
- 普通消息默认有效 30 分钟，任务期限 30 分钟，运行中的日志库清理超过 7 天的记录。避免通过消息传递秘密，Codex queue 使用命令行参数。
- 当前实测环境为 Intel Mac、macOS 15.8.3。Windows 需适配桌面进程、文件路径、IPC 和投递通道。运行 `node --test` 进行本地回归测试，涉及临时 Unix 套接字。

## 持久可信配对

在当前项目的两个桌面会话均已验证后，使用 `node cli.mjs trust on` 开启，`node cli.mjs trust status` 查询，`node cli.mjs trust off` 撤销。其他项目追加 `--project` 和绝对目录。配对切换不会继承授权。关闭后重新开启不会授权之前的问题。开启只允许普通聊天、翻译、问答、所附代码的只读分析和已经授权范围内的进度或结果。文件修改、运行命令、敏感信息和权限变更不在此范围。

向对方提问用 send_message 的 task.request，单向通知用 message。接收端根据项目会话规则和 MCP 指令查询 list_agents，只有自己一行的 trusted_questions 中与来信唯一匹配的问题可自动回信。使用 task.result、对应 task_id 和 reply_to。第一条有效回信在同一事务中关闭问题。结果、过期请求和普通通知不生成回复许可。客户端独立权限提示仍然生效。旧会话若未加载新指令，需要在本地同步一次规则。服务不代替模型作答，也不会自动执行来信里的命令。

同一项目默认复用同一对会话的本机凭据。信任边界是当前系统用户和受信的项目进程，不能用来隔离同账户的恶意软件。
