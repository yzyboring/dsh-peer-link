# AGENTS.md

本文件是 `dsh-peer-link` 项目的项目级协作规范。修改插件行为、配置、测试或发布流程前，先阅读本文件与相关源码。

## 项目定位

- 项目：**DSH Peer Link**（npm 包名 `dsh-peer-link`），面向 DeepSeek Harness（DSH）的 Host-only 插件。
- 目标：让两台 DSH 通过共享令牌双向通信；局域网可直连；两端都在内网时经可自行部署的公网中继（`relay/server.py`）连接，也保留一端公网可达、另一端用 `pollIntervalMs` 拉取待投递队列的模式。
- 兼容基线：当前按运行中的 DSH `0.3.0-rc.2` 验证，`package.json` 的 `engines.dsh` 为 `^0.3.0-rc.2`。
- 运行要求：Node.js 22+；**零第三方运行依赖**，没有构建步骤。
- 当前用户明确要求的默认形态：bundle 不写死 `name`，省略时由 `normalizeConfig` 生成稳定的随机默认名（如 `dsh-1a2b3c4d`），且允许主页修改；bundle 默认开启 `enabled: true` 总开关、`0.0.0.0:43871` 监听、局域网发现常驻（仅当 enabled 且监听可用于发现时），但不预置 `peers` 或 `remotePassword`。总开关 **所有连接** 控制全部连接：关闭后不监听、不轮询、不做局域网发现、不同步中继，`peer_send` 也被拒绝；配置保留。
- 旧版本固定 `name: dsh-node` 的配置视为旧默认名：`index.js` 在加载后自动改为 `defaultNodeName()` 并热重载；其他显式名称不得自动替换。主界面不再提供“随机生成”按钮。
- 主界面采用用户指定的手机 Wi-Fi 设置风格，顶部顺序固定为 **名称 → 所有连接总开关 → 已保存 → 其他**：一张顶部卡依次放名称输入、带 Wi-Fi 图标的总开关（不附状态说明文字）、已保存/未保存状态；标题旁有 `?` 帮助按钮，点开才显示连接说明。其下 **我的保存** 只显示已配对且可用（`online`，或 `pull_only`、探测中的 `not_probed`）的 DSH；有可用 DSH 的中继才在这里出现，组内只列可用 DSH 子项（层级线/缩进、在线状态、取消配对），组行须带“通过中继”标签和地址；直连可用对端也在此。已配对但离线的 DSH 不列行，仅在底部显示离线数量提示。**可用 DSH** 是单独一块：列附近未配对 LAN 候选（局域网标记+连接按钮）和当前没有可用 DSH 的中继（“中继”标签）；标题旁放扫描状态与重新扫描按钮。已配对可用与可用未配对两类必须保持两块独立区域，不得合并。中继行不直接放编辑/删除；编辑/删除/添加中继放在其下默认折叠的 **中继设置** details；**高级设置** 折叠保留。主界面不要堆说明文字，长说明只放 README 或高级设置；旧名称“我的网络/中继管理”不得重新引入。

## 常用命令

```powershell
npm run check   # node --check 校验全部运行时模块
npm test        # 配置、收件箱、传输、队列、TLS、工具、设置页、局域网发现、公网中继测试
```

修改后必须运行 `npm run check` 与 `npm test`，两者均通过才能交付。

## 目录与职责

| 路径 | 职责 |
|---|---|
| `index.js` | Cordis 插件入口：注入 `tools`、`sessionController`，挂载监听/轮询与三个工具。 |
| `client.js` | DSH 设置页浏览器半边：节点/对端表单、模板、状态、保存与检测操作。 |
| `lib/ui-api.js` | 设置页 owner-only API：状态读取、配置校验/保存、准备收件箱、公网中继连接。 |
| `lib/lan-discovery.js` | 局域网 UDP 发现与配对：随 `enabled` 总开关启停的发现端口、显式确认、令牌交换、自动添加对端。 |
| `lib/relay.js` | 公网中继客户端：注册/目录同步、按对端令牌合并与 relay 配置校验辅助。 |
| `relay/server.py`、`relay/README.md` | 可自行部署的零依赖公网中继及部署文档。 |
| `lib/config.js` | 配置默认值、严格校验、Standard Schema 适配、收件箱标题规则。 |
| `lib/transport.js` | 认证 HTTP(S) 服务端与客户端：路由、Bearer 认证、限额、限流、去重、拉取与 ack。 |
| `lib/peer-link.js` | 业务运行时：发送、收件箱投递、入站去重、待投递 outbox、轮询生命周期、状态统计。 |
| `lib/inbox.js` | 基于 `ctx.sessionController` 的收件箱会话发现/创建/恢复与唤醒。 |
| `lib/tools.js` | `peer_status`、`peer_inbox`、`peer_send` 的 DSH 工具定义与 output schema。 |
| `lib/protocol.js` | 协议常量、消息构造、来源标注、大小与 ID 校验辅助。 |
| `lib/security.js` | Bearer 解析、token 摘要与常量时间比较。 |
| `locale/*.json`、`icon.svg` | 插件管理器展示资源。 |
| `test/` | Node 内置测试运行器的回归测试与 TLS 测试证书。 |
| `cordis.patch.yml` | bundle 默认挂载行；默认监听 `0.0.0.0:43871`、`enabled: true`、无对端。 |

## 代码约定

- 与用户沟通使用中文；变量、函数、工具名、路由、配置字段与代码注释使用英文（清晰优先，注释可用中文）。
- 使用 ESM、2 空格缩进、无分号；保持现有风格，不引入格式化工具或额外依赖。
- 修改代码前先阅读相关文件，理解完整上下文；不确定的 DSH API 先查当前安装版本的源码/文档，必要时用 `cordis_inspect`。
- 不添加不必要的第三方依赖；确需新增时先征得用户同意。
- 异常不要静默吞掉；面向用户/模型的错误要包含可行动的说明；保留稳定错误 code（如 `peer_timeout`、`inbox_unavailable`）。
- 设置页通过 `settings.section` / `settings.section.icon` slot 与 `ctx.locale` 字典展示；可见文案需保持中英同步。配置必须经 `configEditor.edit` 校验并写入，不要在 UI 中直接改 profile 文件。
- 设置页接口只注册在 `ctx.connection.fetch` 的 owner-only 精确路由上，不新增匿名配置/令牌路由。
- 总开关 `enabled`（默认 true）管理所有连接：`false` 时 `PeerLink.start` 不启动监听/轮询，`index.js` 不启动 LAN 发现与中继同步，`PeerLink.send` 抛 `connections_disabled`，`peer_status` 返回 `connections_enabled: false` 且不探测对端。旧字段 `lanEnabled` 作为兼容别名在 `normalizeConfig` 中迁移（与 `enabled` 同时设置时必须一致），不再是独立的局域网开关。
- 局域网发现随 `enabled: true` 且可用监听时常驻 UDP `43872`；总开关关闭必须停止发现与配对。发现/待确认快照不得包含令牌；收到配对请求必须由接收方显式确认后才可写入对端配置。
- 公网多中继：顶层 `relays` 数组（最多 16 项，每项 `{ url, secret, clientId, blocked? }`，URL 唯一）是规范配置；可同时启用多个中继，每项是独立组（同 URL + 同密码的 DSH 才能互相发现；当前不支持同一中继多组）。旧 `relayUrl`/`relaySecret`/`relayClientId`/`relayBlocked` 在 `normalizeConfig` 中迁移为一个 `relays` 项，保存时写回 `relays`。插件每 5 秒并发调用 `/relay/register` 同步全部中继并分别合并目录，某个中继失败时保留它已有对端；`pollIntervalMs` 至少 1000。`peers[].url` 是中继 URL，已配对节点按该 URL 区分所属中继。中继用独立签名密钥签发按对端定向 HMAC 令牌；`/relay/register` 密码常量时间比较、按 IP 限流，消息 1 小时、在线记录 10 分钟过期，队列每接收端上限 500。
- 中继设置：设置页的折叠 **中继设置** 区域支持添加、编辑、删除；编辑可改地址和密码并重新注册（`relayConnect` 的 `previousUrl`），重新连接清空该中继的 `blocked`；删除中继同时删除它的所有对端。取消配对只把对端名加入该中继自己的 `blocked`（最多 64，目录同步跳过），不影响其他中继；局域网对端只删除本地 peer。
- 旧版 `remotePassword` / `/remote-pair` 兼容代码保留，但主界面不再展示；不得把中继密码或令牌写入日志。中继管理员可读取消息内容（非端到端加密），需在文档中说明。
- 禁止破坏性 Git 命令（如 `git reset`、`git checkout --`）。
- 未获得用户明确要求时不要 `git commit` / `git push`；本次公开发布任务属于用户明确授权范围。

## 安全与数据约束

- token 是敏感凭据：不要打印、提交到仓库或写入日志；示例使用故意无效的占位符 `"REPLACE WITH RANDOM TOKEN"`（含空格，配置校验会拒绝）。
- 公网访问必须使用 HTTPS（`listen.tls`）或可信隧道/反向代理；反代终止 TLS 时，DSH 监听必须绑定 `127.0.0.1`，并关闭公网明文端口。
- 公网中继必须通过 HTTPS 提供服务；中继密码和签名密钥只存服务器受保护文件，不得提交到仓库。公网中继不是端到端加密，消息在中继内存中可读，需向用户明示。
- 入站消息会写入收件箱会话并唤醒 Agent，消耗模型 token，且可使用该会话默认权限/工具；仅应与可信节点配对，并防范自动回复循环。
- 保持消息大小、请求体、限流、去重缓存、outbox 容量与 pending/accepted 分页边界；修改这些限制必须同时更新 README 与测试。
- 名称只能包含字母、数字、组合标记与 `.`、`_`、`-`，最多 48 个字符且不超过 48 UTF-8 字节；这是为了适配 DSH 默认 80 字节会话标题限制与标题规范化。
- `.tmp-live/`、`*.log`、测试 token、临时部署密钥不得提交到 Git。
- 真实验证 DSH profile 后，必须恢复 profile 配置（按当前要求保留默认监听、局域网发现和已部署的公网中继连接，不保留测试用对端/端口覆盖）、终止模拟对端并清理临时文件；如产生测试收件箱会话，需在交付中说明。

## 测试与验收

- 传输、认证、队列、去重、配置、收件箱、工具 schema 的改动必须补对应回归测试；不要只依赖手工验证。
- 重要覆盖点：LAN 双节点直连、单向可达时 NAT 侧轮询公网侧（含多页 pending 与 ack 清理）、HTTPS + `caFile`、永久拒绝消息的 rejected ack、请求幂等键 `message_id`、超时/取消信号、配置占位符拒绝。
- 插件安装后需验证真实工具：`peer_status`、`peer_inbox`、`peer_send`；如修改了收件箱投递路径，需验证真实 DSH 会话能收到带 `agent-message`/`relay` 来源标记的消息并唤醒 Agent。
- 修改设置页后，需在真实 DSH 界面验证页面加载、表单保存、错误提示、状态刷新与重新加载，并恢复 profile 配置（不保留测试对端）和终止模拟对端。
- 修改局域网发现后，需同时验证 UDP 扫描发现、发起配对、对方确认、自动添加对端，以及拒绝/无监听错误；测试结束恢复默认配置（不保留模拟对端）并终止模拟进程。
- 无图形界面截图条件时，要明确报告插件管理器页面的渲染展示未验证，不能仅凭安装成功声称视觉验证通过。

## Git、发布与社区

- 主分支使用 `main`；仓库：<https://github.com/yzyboring/dsh-peer-link>，公开仓库，MIT 许可证。
- 发布前检查 `package.json` 的 `version`、`description`、`repository`、`homepage`、`bugs`、`keywords`、`engines.dsh`、`files`、`license`，以及 README、locale 与 LICENSE 是否一致。
- README 使用中英双版本：`README.md` 是默认中文版，`README.en.md` 是完整英文镜像；两份顶部互相链接，修改任一份时同步更新另一份。
- GitHub topic：至少包含 `dsh-plugin`；可加 `dsh`、`deepseek-harness`、`peer-to-peer` 便于社区发现。
- 社区收录：`awesome-dsh-plugin` 的收录 PR（需遵循上游贡献规则）；DSH Plugin Hub 等聚合器按 `dsh-plugin` topic 自动发现。
- 发布前需要两端同步升级插件；修改拉取 ack 协议或工具 schema 时须在 README 说明兼容性/迁移注意事项。
- 不得把部署私钥、GitHub token 或账号凭据提交或贴入仓库。

## 禁止事项

- 不绕过 DSH 的审批/权限与访问控制，不把远程消息当成本机用户授权。
- 不暴露 DSH Web 管理端口、任意文件访问或通用代理能力；只暴露固定的 peer-link 路由。
- 不静默修改用户 profile 配置或提交用户未确认的账号/仓库操作。
- 不向外部社区提交虚假版本号、测试凭据或无法安装的索引条目。
