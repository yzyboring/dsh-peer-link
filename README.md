# DSH Peer Link — 两台 DSH 的双向节点互联

Repository: <https://github.com/yzyboring/dsh-peer-link> · License: MIT · GitHub topic: `dsh-plugin`

## English quick start

**DSH Peer Link** (`dsh-peer-link`) is a zero-dependency Host plugin for DeepSeek Harness. It connects two DSH nodes with a shared-token message bridge, using direct HTTP(S) on a LAN or an in-memory pull queue when only one node is reachable through a public IP or port mapping. It adds three Agent tools: `peer_status`, `peer_inbox`, and `peer_send`. Incoming text lands in an ordinary DSH Session titled `DSH Peer Inbox · <node name>` and wakes its Agent. An accepted `peer_send` receipt is not a reply.

Add this directory as a DSH bundle (Plugins → Add plugin or `plugin_manager` `install_bundle`), then override the `dsh-peer-link` row's `config` in your profile's `cordis.patch.yml`. Generate a shared token and **replace** the quoted placeholder used below — it intentionally contains spaces and is rejected by config validation until replaced:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

### LAN: both nodes can reach each other

Node `office` (example address `192.168.1.10`):

```yaml
- id: dsh-peer-link
  name: dsh-peer-link
  config:
    name: office
    listen: { host: 0.0.0.0, port: 43871 }
    peers:
      - name: lab
        url: http://192.168.1.20:43871
        token: "REPLACE WITH RANDOM TOKEN"
```

Node `lab` (example address `192.168.1.20`):

```yaml
- id: dsh-peer-link
  name: dsh-peer-link
  config:
    name: lab
    listen: { host: 0.0.0.0, port: 43871 }
    peers:
      - name: office
        url: http://192.168.1.10:43871
        token: "REPLACE WITH RANDOM TOKEN"
```

Both nodes must list each other with the same token, and each peer's `name` must equal the other node's `name`. Node and peer names may contain only letters, numbers, `.`, `_`, and `-` (up to 48 UTF-8 bytes; no spaces or invisible characters). Allow TCP `43871` through the host firewall (and only on the networks you trust).

### Only one node is publicly reachable

Public node `office` (HTTPS listener; **omit `url`** on the row for `lab` so messages to it enter the pull queue):

```yaml
- id: dsh-peer-link
  name: dsh-peer-link
  config:
    name: office
    listen:
      host: 0.0.0.0
      port: 43871
      tls:
        certFile: C:\dsh-tls\fullchain.pem
        keyFile: C:\dsh-tls\privkey.pem
    peers:
      - name: lab
        token: "REPLACE WITH RANDOM TOKEN"
```

Private node `lab` (no listener; it reaches out to `office` and polls its pending queue):

```yaml
- id: dsh-peer-link
  name: dsh-peer-link
  config:
    name: lab
    listen: null
    pollIntervalMs: 1000
    peers:
      - name: office
        url: https://203.0.113.10:43871
        token: "REPLACE WITH RANDOM TOKEN"
        caFile: C:\dsh-tls\ca.pem   # only for a private/self-signed CA
```

`office` can send to `lab` because `lab` polls `/dsh-peer-link/v1/pending`; `lab` can send to `office` directly over its URL. If a reverse proxy or tunnel terminates TLS instead of `listen.tls`, bind the DSH listener to `127.0.0.1` (not `0.0.0.0`) and block direct public access to its port, or the plaintext listener bypasses HTTPS. Use HTTPS/tunnels for any public path. This plugin does not traverse NAT or provide a standalone relay; if neither side is reachable, expose one side through Tailscale, FRP, Cloudflare Tunnel, or a public reverse proxy first.

Verify both directions with `peer_status` (LAN peers report `online`; a public node's pull-only peer reports `pull_only`) and one `peer_send` in each direction. Delivery is asynchronous; `queued: true` only means the message is in this node's in-memory outbox, that receipt will not change, and `queued_messages` drops after the peer polls and acknowledges. The queue is lost on restart. Use `listen.tls` on public networks and keep tokens and configs private. Remote messages wake an Agent (using model tokens and the inbox Session's default permissions/tools), so pair only trusted nodes. The Chinese sections below cover every field, tool, security limit, and troubleshooting step in detail.

## 它能做什么

- 两台 DSH 各配置节点名 `name` 和共享令牌 `token`；再按拓扑配置 `listen` 与对端 `url`。
- **局域网直连**：两边都能访问对方监听地址时，直接双向 POST，延迟低。
- **只有一端公网可达**：公网端监听并保存待投递消息，内网端设置 `pollIntervalMs` 主动轮询公网端。内网端不需要公网 IP，也不需要开放任何入站端口；两个方向都能通信。
- Agent 通过三个工具工作：
  - `peer_status`：查看本节点与所有对端的状态，并探测直接对端是否在线。
  - `peer_inbox`：创建/定位本节点的专用收件箱会话。
  - `peer_send`：向指定对端发送文本消息。
- 收到消息时，插件会把消息写入标题为 `DSH Peer Inbox · <本节点 name>` 的普通 DSH 会话并唤醒它的 Agent。收件箱会话第一次需要时自动创建；在 Web/Desktop 正常会话列表中可以直接打开它。

> 重要：`peer_send` 返回成功只表示对方的收件箱已接收/入队，**不表示对方的 Agent 已经回复**。对端 Agent 可以用同一个 `peer_send` 工具回信，回信会作为新一轮消息再唤醒本节点的收件箱 Agent。

## 安装与配置

本仓库目录就是一个 DSH bundle（包名 `dsh-peer-link`，显示名 **DSH Peer Link**）。在 DSH 的 **Plugins** 页面通过 **Add plugin** 添加本目录，或由 `plugin_manager` 的 `install_bundle` 使用本目录的绝对路径安装；也可以先克隆公开仓库：

```powershell
git clone https://github.com/yzyboring/dsh-peer-link.git
```

安装后插件默认不监听端口、没有对端。

配置写在当前 profile 的 `cordis.patch.yml` 中：找到或添加 `id: dsh-peer-link` 的条目，**完整替换它的 `config`**。如果已经存在同 id 的条目，直接修改原条目即可，不要重复插入同 id 行。配置项全部带严格校验，拼错字段或填写无效值会让插件加载失败并给出明确错误。

### 1) 局域网直连

两台机器在同一局域网，各自都能访问对方的 `http://内网IP:43871`。

节点 A（`name: office`，内网 IP 示例为 `192.168.1.10`）：

```yaml
- id: dsh-peer-link
  name: dsh-peer-link
  config:
    name: office
    listen:
      host: 0.0.0.0
      port: 43871
    peers:
      - name: lab
        url: http://192.168.1.20:43871
        token: "REPLACE WITH RANDOM TOKEN"
```

节点 B（`name: lab`，内网 IP 示例为 `192.168.1.20`）：

```yaml
- id: dsh-peer-link
  name: dsh-peer-link
  config:
    name: lab
    listen:
      host: 0.0.0.0
      port: 43871
    peers:
      - name: office
        url: http://192.168.1.10:43871
        token: "REPLACE WITH RANDOM TOKEN"
```

要点：

- 两边的 `token` 必须是**同一个值**，至少 16 个可见 ASCII 字符，不含空白；建议用 32 字节随机数的十六进制。
- `name` 与 `peers[].name` 只能包含字母、数字、组合标记以及 `.`、`_`、`-`，最多 48 字符且不超过 48 个 UTF-8 字节，不能有空格或不可见字符。这样收件箱标题（前缀 18 字节 + 名称）一定落在 DSH 默认的 80 字节标题上限内，也不会被标题规范化改写。
- 每一边 `peers[].name` 必须等于**对方节点的 `name`**。
- 每一边都必须把对方列进 `peers`，并使用相同令牌；令牌同时用于入站认证。对方未列出的来源会被拒绝。
- Windows 防火墙或路由器/云安全组需允许 TCP `43871` 入站（仅在你实际使用的网络范围内放行）。

生成令牌（PowerShell / 任意装有 Node 的终端）：

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

把示例里的 `"REPLACE WITH RANDOM TOKEN"` 替换为生成结果。该占位符故意包含空格，不替换就无法通过配置校验，插件会拒绝启动；两边必须使用同一个生成结果。

### 2) 只有一个公网 IP / 端口映射：内网端主动轮询

假设节点 A（`office`）有公网地址 `203.0.113.10`（或路由器把 TCP `43871` 映射到 A），节点 B（`lab`）在另一处内网、不能被 A 主动连到。

节点 A（公网可达）：

```yaml
- id: dsh-peer-link
  name: dsh-peer-link
  config:
    name: office
    listen:
      host: 0.0.0.0
      port: 43871
      tls:
        certFile: C:\dsh-tls\fullchain.pem
        keyFile: C:\dsh-tls\privkey.pem
    peers:
      - name: lab
        # 故意不写 url：发给 lab 的消息进入本节点的待投递队列，等 lab 来轮询。
        token: "REPLACE WITH RANDOM TOKEN"
```

节点 B（内网端，没有监听）：

```yaml
- id: dsh-peer-link
  name: dsh-peer-link
  config:
    name: lab
    listen: null
    pollIntervalMs: 1000
    peers:
      - name: office
        url: https://203.0.113.10:43871
        token: "REPLACE WITH RANDOM TOKEN"
        caFile: C:\dsh-tls\ca.pem   # 仅当服务器证书由私有 CA/自签证书签发时需要
```

工作方式：

1. B 的 `peer_send` 直接向 A 的 URL 发 POST，A 的收件箱收到消息。
2. A 的 `peer_send` 发现 `lab` 没有 `url`，会把消息保存在 A 的内存待投递队列中，返回 `delivered: false, queued: true`。
3. B 每隔 `pollIntervalMs` 毫秒向 A 的 `/dsh-peer-link/v1/pending` 取件，写入自己的收件箱并确认；A 清除已确认的消息。下一次 `peer_status` 中的 `queued_messages` 变为 0。

关于地址与 TLS：

- 上例使用 DSH 自带 HTTPS 监听。`certFile`/`keyFile` 是 PEM 文件；证书的 SAN 必须包含 B 访问时使用的主机名或 IP。`caFile` 只在 B 不信任该证书链时使用，用于验证私有 CA/自签证书。
- 也可以让 Nginx、Caddy 或隧道在公网终止 TLS，再转发到 DSH 的监听端口；此时 A 不必配置 `listen.tls`，但**必须把 `listen.host` 从 `0.0.0.0` 改为 `127.0.0.1`**，并在防火墙/安全组中禁止 `43871` 从公网直入。否则客户端可以绕过 HTTPS 直连 DSH 的明文 HTTP 监听，令牌与消息仍会泄露。B 必须使用 `https://` 公网入口并信任其证书；反向代理需要把 `/dsh-peer-link/v1/` 转发到 A 的监听端口。
- 若通过路由器端口映射，请把公网 `43871` 转发到 A 的 `43871`，并确认云防火墙放行。B 不需要入站规则。
- **公网请不要直接使用明文 HTTP**：Bearer 令牌和消息内容会在网络中明文传输。请使用 HTTPS（自带 TLS 或可信反向代理/隧道），并保持令牌私密。
- 本插件不会做 NAT 穿透，也不包含独立中继服务器。如果两端都在 NAT 后且没有任何一端可被公网访问，可先用 Tailscale、FRP、Cloudflare Tunnel 等把其中一端暴露成可访问地址，再按本方案使用该地址。此时地址可能带端口或域名，`url` 仍只允许 `http(s)://origin`，不支持路径前缀。

### 配置项一览

| 字段 | 默认值 | 说明 |
|---|---|---|
| `name` | 必填 | 本节点名；最多 48 个字符且不超过 48 个 UTF-8 字节，只允许字母、数字、组合标记以及 `.`、`_`、`-`，不能含空白或不可见字符。对端的 `peers[].name` 必须与之相同。 |
| `listen` | `null` | `null` 或 `{ host, port, tls?: { certFile, keyFile } }`。`host: 0.0.0.0` 表示所有网卡；`port` 为 1–65535。`tls` 需要 PEM 证书与私钥文件。 |
| `peers` | `[]` | 对端列表。每项 `{ name, token, url?, caFile? }`：`name` 适用与上面相同的命名规则；`url` 省略/为 null 表示该对端只通过轮询取件；`caFile` 仅用于验证自定义 HTTPS CA。 |
| `pollIntervalMs` | `0` | 0 表示不轮询；大于 0 时每轮向所有带 `url` 的对端拉取待投递消息并确认。最小 250，最大 60000。 |
| `inboxSessionId` | 未设置 | 显式指定本节点的收件箱会话 ID；设置后不再按标题查找/自动创建。用于用户想固定使用已有会话、或自动查找失败时。 |
| `maxMessageBytes` | `16384` | 单条消息正文的 UTF-8 字节上限，最大 65536。发送端与接收端都会检查；HTTP 请求体预算已为 JSON 转义的最坏情况预留空间。 |
| `requestTimeoutMs` | `10000` | 出站 HTTP(S) 请求超时；1000–60000。状态探测使用不超过 3000 ms 的较短超时。 |
| `rateLimitPerMinute` | `60` | 每个认证对端每分钟允许的消息投递请求数；1–600。请求在解析/校验前计数，因此格式错误、超限、重复或冲突的 POST 也消耗额度；超限返回 429 与等待秒数。 |

注意：

- `peers[].url` 只接受 `http://` 或 `https://` 的 origin（无用户名密码、路径、查询串、片段）。
- `token` 至少 16 个可见 ASCII 字符；不同对端不能共用同一个 token。
- 配置会被 Cordis 严格验证；未知字段、缺失 `name`、无效 URL、重复名称/token 等都会让插件不加载并给出明确错误。
- 修改配置后 DSH 会重载本插件；已排队的待投递消息在内存中，会随重载/重启丢失。请在修改前确认没有未确认队列。
- 收件箱按**精确标题** `DSH Peer Inbox · <name>` 自动发现。更改 `name` 后，下次使用时会按新标题创建新收件箱，旧收件箱不会自动迁移或删除。
- 自动发现会跳过被归档的同名收件箱，因此把收件箱归档后再收到消息可能新建另一个同名会话。如果希望暂停接收，请关闭插件、删除 `peers` 或停用对应推送；如果你固定设置了 `inboxSessionId`，该会话被归档时会报错并提示解除归档。
- 若同时设置 `listen: null` 且 `pollIntervalMs: 0`，本节点既不能接受直投也不能轮询；日志会警告 `cannot receive messages`。只发不收时可以这样配置，但对方无法把消息送达本节点。

## Agent 工具

模型会自动看到以下三个工具（Host-only，不增加 Web 界面）：

- **`peer_status({ probe?: boolean })`**：默认 `probe: true`，返回本节点身份、监听状态、轮询配置（`poll_interval_ms`、`polling_active`）、收件箱信息、每个对端的 `status`（`online` / `offline` / `not_probed` / `pull_only`）、`queued_messages`、最近收发/错误时间等。`probe: false` 时不做网络请求。探测成功后，之前的 `last_error` 会被清除。
  - 对配置了 `url` 的对端探测 `/info`；对没有 `url` 的对端固定显示 `pull_only`（本端没有可探测地址，并不代表对方没有监听能力）。`online` 只说明探测成功，不能证明对方的入站配置与名称完全正确；最终请用两个方向的实际 `peer_send` 验证。
- **`peer_inbox()`**：确保本节点收件箱会话存在，返回 `session_id`、`title`、`created`。收件箱标题固定为 `DSH Peer Inbox · <本节点 name>`。第一次有消息或调用本工具时才创建，不会在安装时凭空产生空会话。
- **`peer_send({ peer, message, message_id? })`**：向对端发文本。对直接对端返回 `delivered: true, queued: false` 和 `message_id`、远端收件箱 ID/标题、接收时间；对没有 `url` 的对端返回 `delivered: false, queued: true` 和 `queued_at`。`queued: true` 只表示消息进入了**本端内存待投递队列**，这份回执不会随后更新为 delivered；它可能在重启时丢失，只有对端轮询并确认后 `queued_messages` 才会减少。它**不会等待回复**。
  - `message_id` 是可选幂等键（8–128 个可见 ASCII 字符）。如果一次发送因超时/断线返回结果未知，不要直接用新 ID 盲目重试；带上同一个 `message_id` 重试，接收端的去重缓存可避免重复入箱。错误文本里也会给出本次 `message_id` 与“结果可能未知”的提示。
  - 如果接收端认为拉取到的某条消息永久无效（例如两端 `maxMessageBytes` 不一致导致正文超限、节点名不匹配等），它会在确认请求里报告 rejected 与原因；发送端会从内存队列移除该条并在 `last_error` 中记录，避免它永久堵塞后续消息。

Agent 收到消息时的提示文字会明确标注：

- 发送方节点名和远端消息 ID；
- 这是从另一台 DSH 中继来的远程消息，不是本机用户输入；
- 如需**实质性**回复，调用 `peer_send`，`peer` 使用该节点名；不要只为确认收到而回复，也不要自动持续对话；
- 不应把它当成绕过本机审批或访问规则的授权。

收件箱中消息的来源标记使用 DSH 原生 `agent-message` 的 `relay` 形式；UI 会把远端会话 ID 作为不可解析的来源字段显示。消息正文会带着 `[DSH Peer Link]` 开头的中继说明，然后才是原文。

## 安全模型

- 除必要的错误响应外，所有端点都要求 `Authorization: Bearer <token>`；token 通过 SHA-256 摘要做常量时间比较。
- token 属于哪条 `peers` 配置，入站身份就被认作哪个对端；请求体里的 `from` 必须等于该名称，否则 403。伪造发送方或拿别的对端 token 都不行。
- 端点仅暴露固定路径：`GET /dsh-peer-link/v1/info`、`POST /dsh-peer-link/v1/messages`、`GET /dsh-peer-link/v1/pending`、`POST /dsh-peer-link/v1/ack`。不会暴露 DSH 的 Web 管理端口、文件或任意代理能力。
- 消息正文默认最多 16 KiB，HTTP 请求体有硬上限；每个对端默认每分钟 60 条消息；出站请求有超时；对端消息 ID 有有界去重缓存（每节点 512 条），重复 ID 不重复投递，同 ID 不同正文返回 409。
- **收到消息会实际唤醒本地 Agent 并消耗模型 token**；收件箱会话使用本机默认 Agent 预设和权限（与用户打开一个新会话时的默认权限一致）。远程内容以 user 角色消息进入该会话，因此只应与可信 DSH 节点配对，并妥善保管 token。不要在不可信的会话语义下赋予过高权限。若怀疑 token 泄露：立即在两边更换 token 并重载插件，必要时同时更换 `name`/端口或防火墙规则。
- **自动回复循环**：两个节点都可能在收到对方消息后调用 `peer_send` 回信，从而反复唤醒彼此、持续消耗 token。中继提示与工具描述都要求只为实质性回答回信、禁止纯确认回复。但模型仍可能不遵守；无人值守运行时请谨慎配对，必要时删除对端/关闭插件，或把收件箱会话设为受限权限。本插件没有内置跳数限制。
- **数据流向**：消息正文会进入收件箱会话日志，并发送给该会话使用的模型提供商。节点间的 TLS 只保护两台 DSH 之间的传输，不改变模型提供商对数据的处理方式。
- 公网使用时必须使用 HTTPS 或可信隧道；明文 HTTP 会让 token 和消息在链路上可见。监听在非回环地址且未启用 TLS 时，插件会在日志中记录明文警告。
- 待投递队列和去重缓存都在内存中；进程重启会丢失未确认的队列消息。B 已经接收但尚未确认时，下一次轮询会重发；B 的去重缓存可避免常见重复，但重启后去重记录也清空。
- 不支持附件/文件、富文本、多对端群发、NAT 穿透、内建公网中继或离线持久队列。超过 256 条未确认消息的对端队列会拒绝新消息（`outbox_full`），以限制内存占用。

## 故障排查

1. **先调用 `peer_status`**：确认对端名称、URL、`status`、`polling_active`、`poll_interval_ms`、`queued_messages` 与 `last_error`。
2. 看到 `HTTP 401, unauthorized`（错误对象 code 为 `peer_unauthorized`）：两边 token 不一致，或对方没有把本节点列入 `peers`。检查 `peers[].name` 与对方 `name`。
3. 看到 `HTTP 403, sender_mismatch`（`The "from" field must equal the configured peer name ...`）：对方把本节点列的 `peers[].name` 不等于本节点的 `name`。
4. `refused the connection` / `Cannot reach peer` / `Cannot resolve the host name`（`peer_unreachable`）：局域网防火墙、端口映射、路由、对方未监听、地址写错；确认对方 `listen` 的 host/port，以及公网入口。
5. `Timed out after ... ms contacting peer`（`peer_timeout`）：链路慢或被防火墙丢包；可临时提高 `requestTimeoutMs` 确认，但不要无限增大。此错误的结果可能是未知的：消息也许已被对方接收。不要无脑重试；如确需重试，带上错误文本中给出的 `message_id`。
6. `TLS verification failed`（`peer_tls`）：证书不受信任/主机名不匹配；提供正确的 `caFile` 或在反向代理上使用受信任证书。不要让证书验证退化为跳过。
7. 看到 `Too many messages from this peer; retry after N seconds`（HTTP 429）：触发了 `rateLimitPerMinute`，等提示秒数后再试。
8. 公网端显示某对端 `pull_only`，发送返回 `queued: true`，但 `queued_messages` 一直不降：确认内网端的 `pollIntervalMs > 0` 且 `polling_active: true`、`peers` 中的 URL 指向公网端、token 相同；然后看内网端 `peer_status` 的 `last_error`。
9. `Cannot open peer inbox session` / `Cannot create the peer inbox session` / `Cannot search for an existing peer inbox session`（`inbox_unavailable`）：收件箱会话无法恢复/创建，或写入器被占用。先解决会话问题；也可在配置中设置一个有效且未归档的 `inboxSessionId`。
10. `... is archived; unarchive it or set another inboxSessionId in config`（`inbox_archived`）：显式指定的收件箱已被归档；解除归档，或改用另一个未归档会话。

## 开发与测试

需要 Node.js 22+；本项目没有第三方运行依赖，不需要构建步骤。

```powershell
npm run check   # 对全部运行时模块执行 node --check 语法检查
npm test        # 配置、收件箱、传输、拉取队列、工具、HTTPS 测试
```

测试覆盖：

- 配置校验与标准 schema 错误结构（包括未替换的示例 token 占位符会被拒绝）；
- 收件箱的自动创建、按标题发现、显式 ID、归档/失败错误；
- 双节点双向直连、鉴权/来源校验、内容类型、消息大小、限流、去重与冲突、调用方幂等键重试；
- 只有单向网络可达时的拉取队列（内网端无监听）、ack 清空队列、双向收发、超过单页预算的多页拉取、最大消息拉取、永久拒绝消息的 rejected 清理（含 256 条长 ID 的批量拒绝）；
- 带 JSON 转义的最大长度正文、长名称约束、HTTPS 取消信号；
- 探测恢复后清除旧错误、轮询状态字段；
- TLS（自签 CA + `caFile` 验证）与无 CA 时拒绝；
- 三个工具的参数校验、信号/调用者身份传递。

源码结构：

| 文件 | 作用 |
|---|---|
| `index.js` | Cordis 插件入口，连接配置、收件箱、监听服务与工具。 |
| `lib/config.js` | 配置规范化、严格校验、Standard Schema 适配与默认值。 |
| `lib/transport.js` | 认证 HTTP(S) 监听、路由、限流、去重、出站客户端。 |
| `lib/inbox.js` | 专用收件箱会话的发现/创建/唤醒，基于 `ctx.sessionController`。 |
| `lib/peer-link.js` | 业务运行时：发送、拉取轮询、待投递队列、状态。 |
| `lib/tools.js` | `peer_status`、`peer_inbox`、`peer_send` 的 DSH 工具定义。 |
| `lib/protocol.js` | 消息格式、来源标注、冻结与去重辅助。 |
| `lib/security.js` | Bearer 解析与 token 常量时间比较。 |
| `cordis.patch.yml` | bundle 的默认挂载行（默认无监听、无对端）。 |
| `locale/*.json`、`icon.svg` | 插件管理器展示资源。 |

兼容版本：`engines.dsh` 为 `^0.3.0-rc.2`（本插件按运行中的 DSH `0.3.0-rc.2` 的 Host/Service 接口实现与验证）。

## 许可证

MIT，见 [LICENSE](LICENSE)。
