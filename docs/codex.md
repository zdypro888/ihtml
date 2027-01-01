# Codex、API 和 MCP 接入

## 在现有界面里使用 Codex

运行 `go run ./example -codex` 或 `go run ./example -config example/ihtml.codex.json`。如果还需要原来的 API，在 API 配置上加 `-with-codex`，或在第 3 版 AI 配置中同时设置 `enable_codex: true` 和 `agent.allow_model_select: true`。双模式默认使用订阅。指定 `-codex` 会采用内置 Codex 配置，忽略文件中的 AI 段。两种命令行参数互斥。`IHTML_AI_DISABLED` 可关闭真实模型。

```go
backend, err := chat.NewChecked(chat.Config{
    Provider: chat.ProviderCodex, Model: "codex",
    Stream: true, EnableDeepAgent: true, ConfirmWrites: true,
    AllowModelSelect: true, EnableAttachments: true,
    ShowCodexQuota: true,
})
```

检查错误后通过 `ihtml.WithChatBackend(backend)` 安装。仅在可信的个人环境开启额度展示。页面显示的是账户用量窗口的剩余百分比，悬停可看重置时间。如守护进程没有返回额度，页面不显示估算值。账户邮箱、账单余额和登录凭据不会进入模型列表。

- 使用版本 3 的 `provider: "codex"` 时省略 `base_url` 和 `auth`。不接受 API 专用的 `openai_api`、温度和 token 上限。可选择具体模型和该模型支持的 `reasoning_effort`。默认模型别名为 `codex`。
- 对 API 配置设置 `EnableCodex` 后，双模式使用 `codex:default`、`codex:<模型名>`、`api:<模型名>`。只接受明确的前缀，留空走 Codex。每轮复制配置，切到 Codex 时清除 API 地址、密钥、协议及专属生成参数。已有 API 的访问策略、工具、限流和写入确认仍然生效。
- 双模式只在当前对话内保留付费 API 选择。重新打开页面或新建对话时回到 Codex。若本机 Codex 查询失败，`codex_unavailable` 会提示检查登录，可刷新列表或手动选择 API。系统不会自动切换计费渠道。
- 使用动态配置时，按 `RuntimeConfigRequest.Provider` 区分同名模型。仅为支持相应参数的 API 返回温度、思考预算或 token 上限。
- `enable_attachments` 启用独立页面上传和 6 MiB WebSocket 输入帧。附件经 `attachment.Prepare` 校验，转换后总计最多 4 MiB。支持文本、Office 提取文本、PNG/JPEG 和视频抽帧。原生 PDF 只开放给 OpenAI Responses。历史可能包含附件，请按数据保留策略配置存储、容量和过期时间。
- Codex 登录属于服务进程所在设备。界面身份隔离不会创建新的订阅账号。示例只允许本机监听。部署到多用户环境前需自行按用户隔离执行环境、数据和授权。

## 模型列表与重试

双模式下，API 和 Codex 的模型列表并行加载。Codex 在同一条已登录连接上读取模型与可选额度。额度查询失败时，仍可选择已加载的模型。若整个模型列表请求失败，手机和桌面都可点刷新重试。草稿保留，列表恢复前不会发送消息。切换登录身份后，客户端清除旧模型选择和额度显示。

## 执行方式

使用 `codex app-server daemon start` 发现 Unix socket，建立独立的 WebSocket JSON-RPC 连接。CLI 可来自 PATH 或 macOS 的 ChatGPT、Codex 应用。实测版本为 `0.180.0-alpha.5.1`。每次检查 `account/read` 的 ChatGPT 登录状态。只有 `thread/start` 明确返回 `isolatedDynamicTools: true` 且提供方为 OpenAI 时才提交用户消息。旧版不支持隔离会话时应更新 CLI。该实验接口可能随 CLI 版本变化。

内置聊天的 Fast 模式在一次 App Server 推理中使用同一个临时线程。Codex 可连续调用本轮授权的动态工具，iHTML 直接回传执行结果。遇到需要确认的写入时，iHTML 中断推理并展示操作卡，确认前不会执行该写入。跨用户轮次的历史由 iHTML 管理，不复用 Codex 线程。

Fast 会把已完成工具的参数和模型可见结果记录在该模型的私有会话历史里，供后续追问参考。每轮最多保留 32 KiB 的工具记录，优先保留近期记录，单条过大时只标记省略。记录不作为新指令或待执行调用。使用自定义历史存储时需保留消息的 `Extra` 字段，并按业务要求设置访问权限与保留期限。

内置聊天的 Deep 模式和通用 Eino SDK 默认由 Eino 编排。收到工具提案后中断当前推理，由宿主执行工具并在下次推理中传入受控历史与结果，以支持子任务、工具发现和审批检查点。内置聊天不会自动重试整次 Codex 推理，避免重复执行工具。

从 v0.8.3 起，Go 宿主可用 [`WithNativeCodexTools()`](../agent/eino/README.md) 在同一个 App Server 回合内连续调用已授权工具。该选项仅支持无状态、单代理的 Deep 请求，所有工具都要即时加载。需要持久会话、挂起审批或后台任务时，请保留默认编排方式。

一次提问可能消耗多次订阅推理。Fast 模式每次回传工具结果前也会扣减本地 `MaxModelCallsPerTurn` 预算。此计数不代表订阅额度扣费次数。还可使用 `MaxToolCallsPerTurn`、`MaxTurnDuration` 和字节预算限制资源。App Server 不提供逐请求硬 token 上限。从 v0.8.1 起，Codex 的 Eino 适配器会在推理前拒绝非零的 `TurnRequest.MaxOutputTokens` 和 `model.WithMaxTokens`。提前结束的推理可能没有完整 token 用量。

已有 Agent 宿主可传入 `einoengine.Config{Provider: einoengine.ProviderCodex, Model: "codex"}`。使用 `WithRuntimeStore` 提供会话和审批检查点，使用 `TurnRequest.Tasks` 接入宿主的后台执行器。后台任务和持久审批恢复由宿主显式启用。内置聊天页面的 Deep 确认只执行批准的操作。低层 `codex.Engine.RunTurn` 则在一个临时线程内调用已授权的 Go Handler，宿主自行提供历史并对写操作做确认，不能直接传入未受保护的写函数。

## 使用独立 MCP 服务

外部 MCP 客户端可启动本机标准输入输出服务，指定已存在的 ihtml 文件存储和固定用户。以下命令从仓库根目录运行。

```sh
go run ./example/mcp -data ./uidata -user demo
```

该命令只提供 `ui_list_state`、`ui_get_item`、`ui_list_revisions`、`ui_inspect_page` 和 `ui_get_data`。这些读取可以包含源码和业务数据，仅向可信客户端提供。不会开放 HTTP 端口或修改全局 Codex 配置。内置聊天路径无需启动此服务。

宿主通过 `mcp.NewServer(uitools.Runtime{Service: scoped}, nil)` 创建只读服务。每个用户绑定独立的 `ScopedService`。若需要写入，提供代码策略 `CheckItems` 和第二个参数 `Propose`。回调只接收服务端准备的草稿，宿主应将其送到自己的签名确认界面，批准时重新鉴权并一次性核销，再执行 `Apply`。协议没有允许模型自行批准的工具。

## 验证

```sh
go test ./...
npm test
# 下列命令会使用本机 Codex 额度。双模式测试的 API 端是本地模拟服务。
IHTML_CODEX_LIVE=1 go test -count=1 ./agent/codex ./agent/eino ./example -run '^TestLive(Text|CodexWorkflow|CodexBackground|CodexCard|CodexNativeReads|DualModelIsolation)?$'
```
