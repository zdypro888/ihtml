# 在 Go 宿主中使用 Codex

`codex.Engine` 实现 `agent.Engine`。它按需连接运行进程的系统账号已登录的官方 Codex App Server，通过 Unix 域套接字交换 JSON-RPC。账号和额度跟随部署环境。不要向不受信任的用户开放这条连接，也不要把可执行路径、账号选择或工具权限交给模型配置。

```go
engine := codex.Engine{Timeout: 2 * time.Minute}
result, err := engine.RunTurn(ctx, &agent.TurnRequest{
    System: "Use the host's current tools and report verified results.",
    UserText: question,
    History: history,
    Tools: authorized,
})
```

部署时使用支持隔离线程的官方 CLI。可用 `Engine.Binary` 指定管理员管理的绝对路径。`Engine.Check(ctx)` 只核对 ChatGPT 登录和线程隔离，不提交推理。服务不读取令牌，登录由官方客户端维护。没有登录、登录类型为 API Key 或隔离未生效时，调用返回错误。宿主不应自动切换计费渠道。

每轮创建独立临时线程，禁用工作环境，要求只读沙箱、关闭网络、无提权审批及 `isolatedDynamicTools`。先核对服务端实际返回的策略，再发送消息和附件。宿主提供的指令及工具定义也不应包含账号信息或私有数据。该协议仍可能随 CLI 更新。

- `RunTurn` 在同一轮中连续调用已授权的 Go Handler。宿主仍须验证参数、权限、幂等和实际操作结果。写入前需确认时，只提供准备草稿的工具。
- `RunWithTools` 将调用交给宿主调度器。返回非空 final 会中断当前轮并保留宿主的确认边界。`Next` 收到第一项工具提案即返回，供已有的审批流程接管。
- 每次调用显式提供允许使用的历史。支持文本和图片附件。需要结构化输出时可设置 `OutputSchema`，宿主收到结果后仍须校验。
- 取消上下文会中断本轮。不要重试整轮来恢复已经执行过的操作。模型额度、可用性和可读用量以实际账号为准。

常规离线检查运行 `go test -race ./agent/codex`。指定 `IHTML_CODEX_OFFLINE_CLI` 为 CLI 绝对路径可在无登录的临时目录额外核对官方协议。真实联调需单独授权，设置 `IHTML_CODEX_LIVE=1` 后会消耗当前账号的订阅额度。
