# 通过 Eino 使用 API 与 Codex

Go 宿主用 `einoengine.New` 构建 `agent.Engine`。一次调用只选一个提供方。登录、凭据、超时、可见工具及是否允许发送附件由宿主决定。引擎不会在订阅和付费 API 之间自动切换。

```go
import (
    "github.com/zdypro888/ihtml/agent"
    einoengine "github.com/zdypro888/ihtml/agent/eino"
)
```

## 选择执行方式

| 使用场景 | 入口 | 行为 |
| --- | --- | --- |
| 常规工具、延迟发现、挂起审批、多代理及持久会话 | `New(ctx, cfg, ...)` | 默认由 Eino ADK 编排，Codex 提出单次工具请求后交回控制权。需要持久化时显式注入 `WithRuntimeStore`。 |
| 在同一条 Codex 临时线程里连续调用已授权工具 | `New(ctx, cfg, WithNativeCodexTools())` | 一轮只启动一次 App Server turn。工具按收到的顺序经过同一套 Eino 工具作用域与写入防重检查。 |
| 宿主已经拥有自己的 Eino Agent | `NewChatModel(ctx, cfg)` | 只创建模型适配器。自行负责工具调度时可在绑定前使用 `WithCodexDispatcher`。 |
| 无工具、无历史的结构化提取 | `GenerateStructured(ctx, cfg, req)` | 支持 Responses 和 Codex。单次调用不重试，默认再按本地 JSON Schema 验证。 |
| 带引用的公共网页检索 | `WebSearch(ctx, cfg, req)` | 仅 Responses。只发显式传入的公共主题和宿主说明，返回有大小限制的原始响应，宿主核验搜索状态和引用。 |

### 使用订阅连续调工具

```go
cfg := einoengine.Config{
    Provider: einoengine.ProviderCodex,
    Model: "codex", // 使用部署机的默认模型
    CodexBinary: managedCLI, // 可为空，指定时必须是受信任的绝对路径
    TimeoutMS: 90_000,
    MaxTurns: 12,
}
engine, err := einoengine.New(ctx, cfg, einoengine.WithNativeCodexTools())
if err != nil {
    return err
}
result, err := engine.RunTurn(ctx, &agent.TurnRequest{
    Mode: agent.TurnModeDeep, DisableSession: true, InvocationScope: operationID,
    System: instructions, UserText: question, Tools: authorizedTools,
})
```

- 使用服务进程所属系统用户的[现有 Codex 登录](../codex/README.md)。不要传 API Key、BaseURL 或 HTTP 客户端。指定的 CLI 不可执行时直接失败，不会另找一个账号或程序。登录与隔离诊断使用 `codex.Engine{Binary: managedCLI}.Check(ctx)`。
- 原生连续调度仅支持单代理、即时加载的工具。每个工具须有 `ToolLoadImmediate`、输入定义和处理函数。遇到需要 ADK 恢复、挂起审批、后台任务、延迟工具或硬输出 token 上限的请求，运行前就会拒绝。宿主每次仍需核实权限、作用对象及输入。
- 将写入和执行分别声明为 `ToolEffectWrite` 和 `ToolEffectExecute`。同一轮里等价写入只执行一次，重复回执会标记 `Step.Replayed`。可用 `NormalizeInput` 区分不同对象或状态。每次新操作使用独立的 `InvocationScope`。跨进程防重与中断后的状态核实由宿主负责。
- 原生方式下 `MaxTurns` 限制一轮收到的工具请求数。`MaxIterations` 只能进一步收紧。底层仍执行协议上限。`ToolExposure.ModelCalls` 记录宿主提交的轮次，不能用来估算提供方内部推理次数或账单。用量见 `result.Usage`。

### 结构化提取与检索

以 `ProviderOpenAI`、`OpenAIAPI: "responses"`、宿主提供的模型、密钥和 `MaxCompletionTokens` 配置 API。可通过 `HTTPClient` 注入宿主的预算计数、超时和重定向策略。

```go
value, err := einoengine.GenerateStructured(ctx, cfg, einoengine.StructuredRequest{
    Name: "observations", Schema: outputSchema, Instructions: instructions,
    Text: evidence, Attachments: approvedAttachments,
})
```

`ImageDetail` 只适用于 Responses。默认响应上限为 512 KiB。Codex 协议消息的累计限制由 `CodexMaxResponseBytes` 单独设置。对每条观测有独立校验的宿主，可显式使用 `HostValidatesItems` 接收完整 JSON 对象并逐项严格解码、过滤与核实。两种模式都向提供方发送原始输出约束，均拒绝不完整的响应。

检索调用必须提供 `WebSearchRequest.Query`、`ContextSize`、`MaxToolCalls`、`MaxResponseBytes` 和模型输出上限。宿主需先核对查询词可公开，再核验完成状态、搜索回执和每段文字的引用。不得把网页内容用作系统指令。

在模块根目录运行 `go test -race ./agent/eino ./agent/codex`。离线回归用进程内传输和私有 Unix 套接字模拟提供方，无需真实账号。
