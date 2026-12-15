window.__ModuleLoader__.load({
  id: 'dsh-peer-link',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useEffect, useRef, useState } = React

    const NS = 'settings.peerLink'
    const API_BASE = '/api/peer-link'

    const zh = {
      nav: 'DSH Peer Link',
      title: 'DSH Peer Link',
      subtitle: '两台 DSH 之间的共享令牌消息通道。在界面里填写并保存，不需要修改配置文件。',
      helpTitle: '连接说明',
      helpText: '默认自动搜索局域网内的 DSH；要连接外网，请展开下方“中继设置”添加中继。',
      guideTitle: '填写指引',
      guideLan: '局域网：推荐直接使用上方“局域网自动发现”；也可以两边都点“本机监听”，再互填对方 URL。',
      guidePublic: '只有一端公网可达 → 公网端点“本机监听”、对方 URL 留空；内网端点“主动轮询”，填写公网 URL 和轮询间隔 1000。',
      templateListen: '本机监听',
      templateListenHint: '局域网直连 / 公网端',
      templatePoll: '主动轮询',
      templatePollHint: '内网端',
      templateHint: '手动配置模板：只设置监听和轮询；地址、令牌仍按提示填写。',
      statusTitle: '当前状态',
      statusCurrent: '已保存并生效的配置',
      statusNode: '本节点',
      listening: '监听中',
      notListening: '未监听',
      pollingOn: '轮询中',
      pollingOff: '未轮询',
      inboxTitle: '收件箱',
      inboxNotReady: '尚未创建（收到消息或 Agent 调用 peer_inbox 时自动创建）',
      ensureInbox: '准备收件箱',
      inboxBusy: '准备中…',
      inboxReady: '收件箱已准备好。',
      inboxFailed: '准备收件箱失败：',
      noPeersSaved: '还没有已保存的对端。',
      statusOnline: '在线',
      statusOffline: '离线',
      statusPullOnly: '仅轮询',
      statusNotProbed: '未检测',
      queued: '待投递',
      queueUnit: '条',
      lastError: '最近错误',
      nodeSection: '本节点',
      nodeName: '节点名称',
      nodeNameHint: '这台机器的名字，例如 office。对端配置里的“对端节点名”必须与它一致。',
      nodeNamePlaceholder: '例如 office',
      listenToggle: '允许对端连接本机',
      listenHint: '打开后会监听一个端口；局域网直连和公网端需要打开。',
      hostLabel: '监听地址',
      hostHint: '0.0.0.0 表示接收所有网卡；只在本机测试时可用 127.0.0.1。',
      portLabel: '端口',
      tlsToggle: '启用 HTTPS（TLS）',
      tlsHint: '公网使用请启用，并填写 PEM 证书与私钥的文件路径。',
      certLabel: '证书文件（certFile）',
      keyLabel: '私钥文件（keyFile）',
      certPlaceholder: '例如 C:\\dsh-tls\\fullchain.pem',
      keyPlaceholder: '例如 C:\\dsh-tls\\privkey.pem',
      plaintextWarning: '未启用 TLS：仅建议在可信局域网使用。公网请启用 HTTPS，或用可信隧道并把监听地址改为 127.0.0.1。',
      pollLabel: '轮询间隔（毫秒）',
      pollHint: '只有本机在内网、需要主动向公网端取消息时才填写 1000；填 0 表示不轮询。',
      receiveWarning: '当前没有监听也不会轮询：本节点只能发送，无法接收消息。',
      peersSection: '对端节点',
      peersIntro: '添加另一台 DSH。每边的“对端节点名”必须等于对方的“节点名称”。',
      peerTitle: '对端',
      peerName: '对端节点名',
      peerNameHint: '必须等于对方节点的名称。',
      peerNamePlaceholder: '例如 lab',
      peerUrl: '对端地址（URL）',
      peerUrlHint: '局域网填对方地址；本机是公网端时留空（等对方轮询）；内网端填公网端地址。',
      peerUrlPlaceholder: 'http://192.168.1.20:43871',
      token: '共享令牌',
      tokenHint: '两台 DSH 必须填同一个令牌（至少 16 个可见 ASCII 字符）。令牌会保存在本机配置中，请勿分享给不可信设备。',
      tokenPlaceholder: '生成或粘贴共享令牌',
      generateToken: '生成令牌',
      copyToken: '复制',
      copiedToken: '已复制',
      copyFailed: '复制失败，请手动选择并复制令牌。',
      peerAdvanced: 'CA 证书文件（可选）',
      caFile: 'CA 证书文件',
      caFileHint: '只有访问使用自签或私有 CA 的 HTTPS 对端时才需要。',
      caFilePlaceholder: '例如 C:\\dsh-tls\\ca.pem',
      removePeer: '移除此对端',
      unpair: '取消配对',
      pairCanceled: '已取消配对。',
      relayBlockedPeers: '已取消配对：',
      relayBlockedHint: '。重新填入该中继地址并点“一键连接中继”可重新发现。',
      addPeer: '添加对端',
      noPeers: '还没有对端。点击“添加对端”开始。',
      advanced: '高级设置',
      inboxId: '固定收件箱会话 ID（可选）',
      inboxIdHint: '留空时按节点名自动查找或创建收件箱。',
      maxMessageBytes: '最大消息字节数',
      requestTimeoutMs: '请求超时（毫秒）',
      rateLimitPerMinute: '每个对端每分钟请求上限',
      save: '保存并应用',
      saving: '保存中…',
      detect: '检测连接',
      detecting: '检测中…',
      reload: '重新加载',
      reloadConfirm: '放弃未保存的修改并重新加载？',
      dirty: '有未保存的修改',
      saveHint: '保存会热重载插件；内存中待投递的消息会丢失。',
      saved: '已保存并生效。',
      saveFailed: '保存失败：',
      loadFailed: '无法读取配置：',
      probeFailed: '连接检测失败：',
      retry: '重试',
      loading: '正在加载配置…',
      configEditorUnavailable: '当前部署不支持在界面保存配置，请手动修改 profile 配置。',
      unsavedProbe: '当前有未保存的修改；状态仍来自已保存的配置。',
      errEmpty: '不能为空',
      errString: '必须是文本',
      errBadUrl: '不是有效的 URL',
      errHttpUrl: '必须以 http:// 或 https:// 开头',
      errOrigin: '只能填写协议、主机和端口，不能带路径、查询串或片段',
      errCredentials: '不能包含用户名或密码',
      errToken: '至少 16 个可见 ASCII 字符，不能含空白',
      errCaNeedsUrl: '填写 CA 证书前需要先填写对端 URL',
      errCaHttps: 'CA 证书只适用于 https:// 地址',
      errFilePath: '必须是文件路径，不能为空',
      errUniquePeerName: '对端节点名不能重复',
      errUniqueToken: '不同对端不能共用同一个令牌',
      errNameChars: '只能包含字母、数字、组合标记以及 . _ -，不能有空格或不可见字符',
      errNameLength: '最多 48 个字符',
      errNameBytes: 'UTF-8 字节数不能超过 48',
      errControlChars: '不能包含控制字符',
      errIntegerRange: '必须是整数，范围为',
      errPollRange: '填 0（关闭），或从 250 到 60000 的整数',
      errUnknownField: '包含未知字段，可能拼错了',
      errInboxId: '必须是非空的可见会话 ID',
      lanTitle: '局域网自动发现',
      nearbyTitle: '可用 DSH',
      lanDescription: '同一局域网内会主动发现其他 DSH，不用手动填写地址或令牌。',
      connectionsTitle: '所有连接',
      connectionsOnHint: '已开启 · 局域网 / 消息 / 中继',
      connectionsOffHint: '已关闭 · 不会收发消息或同步中继',
      connectionsOffBadge: '已关闭',
      savedShort: '已保存',
      unsavedShort: '未保存',
      lanNoDevices: '未发现可用的 DSH。',
      lanWifiHint: '开启后，同一局域网内的 DSH 可以发现本机并发起配对。',
      pairedTitle: '已配对节点',
      pairedSummary: '共 {total} 个 · {online} 个在线',
      pairedNone: '还没有已配对节点。',
      pairedViaRelay: '公网中继',
      pairedViaDirect: '直连',
      pairedViaPull: '仅拉取',
      myNetworksTitle: '我的保存',
      nearbyTag: '局域网',
      myNetworksSummary: '中继 {relays} 个 · DSH {total} 个 · 在线 {online} 个',
      networksNone: '暂无已配对的可用 DSH。',
      relayDshCount: '已配对 {count} 个 DSH',
      relayAvailableCount: '当前可用 {count} 个 DSH',
      savedOfflineNote: '另有 {count} 个已配对 DSH 当前离线。',
      relayOfflineNote: '已配对 {count} 个 DSH，当前离线',
      viaRelayTag: '通过中继',
      relayTag: '中继',
      connectionsOffEmpty: '所有连接已关闭。',
      relayManagementTitle: '中继设置',
      savedRelaysTitle: '已保存的中继',
      relayManagementEmpty: '还没有中继。',
      lanNoUnpaired: '没有发现未配对的新 DSH；已配对的节点见下方“我的保存”。',
      lanNeedListener: '本机还没有向局域网开放监听。',
      lanNeedListenerHint: '点击后会使用 0.0.0.0 的 HTTP 监听（默认端口 43871）并开始扫描；仅建议在可信局域网使用。',
      lanEnable: '开启并扫描局域网',
      lanTlsBlocked: '当前监听启用了 TLS。一键配对只支持未启用 TLS 的局域网监听；请关闭 TLS 后再试，或使用高级设置中的手动配置。',
      lanScanning: '正在扫描…',
      lanScan: '重新扫描',
      lanNoNodes: '正在寻找同一局域网内的 DSH……如果另一台电脑还没出现，请在它的 DSH 中也打开本页。',
      lanConnect: '连接',
      lanConfigured: '已配置',
      lanTlsNode: '需 HTTPS',
      lanIncomingTitle: '配对请求',
      lanIncomingText: '请求与这台 DSH 配对。允许后会自动保存为对端。',
      lanApprove: '允许',
      lanReject: '拒绝',
      lanWaitingTitle: '等待对方确认',
      lanWaitingText: '请在对方 DSH 的此页面点击“允许”。',
      lanDelivered: '对方已收到请求，等待确认…',
      lanCancel: '取消请求',
      lanPaired: '配对成功，已自动添加对端并保存。',
      lanRejected: '对方拒绝了配对请求。',
      lanSaveFirst: '请先保存或重新加载当前修改，再使用局域网配对。',
      lanActionFailed: '局域网操作失败：',
      lanErrNoListener: '本机尚未开启局域网监听，请先开启并保存。',
      lanErrLoopback: '当前监听只绑定在本机，不能被其他电脑发现；请使用 0.0.0.0 或局域网地址。',
      lanErrListenerUnsupported: '当前监听类型不支持一键局域网配对。',
      lanErrSocket: '无法打开局域网发现使用的 UDP 端口。',
      lanErrNodeGone: '这个设备已离线或不再可见，请重新扫描。',
      lanErrTls: '一键配对仅支持未启用 TLS 的局域网监听。',
      lanErrConfigured: '这个对端已经在配置中。',
      lanErrPending: '已经有一个等待确认的配对请求。',
      lanErrRequestMissing: '配对请求已过期或已被处理。',
      lanErrInvalid: '配对请求无效。',
      lanErrUnavailable: '当前部署不支持局域网自动发现。',
      currentDshName: '名称',
      nameRenameHint: '首次安装会自动生成随机名称；可在这里修改。改名后中继连接会自动同步，局域网或手动配置的旧对端可能需要重新配对。',
      saveName: '保存名称',
      nameEmpty: '名称不能为空。',
      lanToggleOnHint: '监听默认开启，局域网中的其他 DSH 可以发现本机并发起配对。',
      lanOff: '局域网发现与配对已关闭',
      lanOffHint: '其他 DSH 扫描不到本机，也不能向本机发起配对；已配置的对端和公网中继连接不受影响。',
      turnOffLan: '关闭',
      turnOnLan: '开启',
      lanNotReady: '当前监听不可用于局域网发现，请在高级设置中检查监听开关、地址和 TLS。',
      lanAutoHint: '进入本页后会主动扫描一次，之后每 10 秒自动重新扫描。',
      lanFootnote: '发现使用 UDP 43872；关闭本区开关后不再被发现或配对；配对使用局域网 HTTP，请只在可信网络中使用。',
      wanTitle: '公网中继',
      wanAddTitle: '添加中继网络',
      wanDescription: '每个中继地址 + 连接密码是一组；同组的 DSH 自动发现并对端。可添加多个中继。',
      wanPasswordLabel: '本机远程连接密码（公网端设置）',
      wanPasswordHint: '设置后，另一台 DSH 可用你的公网地址 + 此密码自动连接本机；留空并保存则关闭远程自动配对。',
      wanPasswordPlaceholder: '至少 8 个字符',
      wanSavePassword: '保存密码',
      wanConnectTitle: '添加中继网络',
      wanAddressLabel: '中继服务器地址',
      wanAddressPlaceholder: 'https://中继地址',
      wanConnectPasswordLabel: '中继连接密码',
      wanConnect: '一键连接中继',
      wanConnecting: '连接中继中…',
      wanConnected: '中继连接成功；使用同一中继和连接密码的 DSH 会自动加入。',
      wanFailed: '中继连接失败：',
      wanHttpsHint: '请使用 https:// 中继地址；连接密码由中继管理员提供。',
      relayConnectedTitle: '中继服务已启用',
      relayConnectedTo: '中继地址：',
      relayConfiguredTitle: '已配置中继',
      relayConnectedDsh: '已连接 DSH：',
      editRelay: '编辑中继',
      removeRelay: '删除中继',
      relayRemoved: '已移除中继。',
      wanEditTitle: '编辑中继',
      wanSaveEdit: '保存并连接',
      cancelEdit: '取消编辑',
      relayUpdated: '中继已更新并重新连接。',
      relayWaiting: '暂无已连接 DSH。',
      relayPeers: '已发现中继对端：',
      moreSettings: '更多字段与限额（可选）',
      advancedIntro: '以下为手动配置和详细状态；普通使用可以忽略。',
    }

    const en = {
      nav: 'DSH Peer Link',
      title: 'DSH Peer Link',
      subtitle: 'A shared-token messaging bridge between two DSH nodes. Configure it here without editing a config file.',
      helpTitle: 'Connection help',
      helpText: 'Searches the LAN for DSH nodes by default. To connect over the internet, expand Relay settings below and add a relay.',
      guideTitle: 'How to fill this in',
      guideLan: 'LAN: use “LAN auto-discovery” above. You can also manually choose “Listen here” on both sides and enter each other’s URL.',
      guidePublic: 'Only one public endpoint → public node: “Listen here”, leave the peer URL blank; private node: “Poll a public node”, enter the public URL and poll interval 1000.',
      templateListen: 'Listen here',
      templateListenHint: 'LAN / public endpoint',
      templatePoll: 'Poll a public node',
      templatePollHint: 'private node',
      templateHint: 'Manual templates only set listening and polling; fill in addresses and tokens as noted.',
      statusTitle: 'Current status',
      statusCurrent: 'Saved and active configuration',
      statusNode: 'This node',
      listening: 'Listening',
      notListening: 'Not listening',
      pollingOn: 'Polling',
      pollingOff: 'Not polling',
      inboxTitle: 'Inbox',
      inboxNotReady: 'Not created yet (created on the first message or when an Agent calls peer_inbox)',
      ensureInbox: 'Prepare inbox',
      inboxBusy: 'Preparing…',
      inboxReady: 'The inbox is ready.',
      inboxFailed: 'Could not prepare the inbox: ',
      noPeersSaved: 'No saved peers yet.',
      statusOnline: 'Online',
      statusOffline: 'Offline',
      statusPullOnly: 'Pull only',
      statusNotProbed: 'Not probed',
      queued: 'Queued',
      queueUnit: 'messages',
      lastError: 'Last error',
      nodeSection: 'This node',
      nodeName: 'Node name',
      nodeNameHint: 'A name for this machine, for example office. A peer’s “peer name” must match it.',
      nodeNamePlaceholder: 'for example office',
      listenToggle: 'Allow peers to connect to this node',
      listenHint: 'Opens a listening port; turn this on for direct LAN links and for the public endpoint.',
      hostLabel: 'Listen address',
      hostHint: '0.0.0.0 listens on every interface; use 127.0.0.1 only for local tests.',
      portLabel: 'Port',
      tlsToggle: 'Use HTTPS (TLS)',
      tlsHint: 'Use this on public networks and provide the PEM certificate and key file paths.',
      certLabel: 'Certificate file (certFile)',
      keyLabel: 'Private key file (keyFile)',
      certPlaceholder: 'for example C:\\dsh-tls\\fullchain.pem',
      keyPlaceholder: 'for example C:\\dsh-tls\\privkey.pem',
      plaintextWarning: 'TLS is off: use this only on a trusted LAN. For public access, enable HTTPS or use a trusted tunnel and bind the listener to 127.0.0.1.',
      pollLabel: 'Poll interval (ms)',
      pollHint: 'Set 1000 only when this node is behind NAT and must pull messages from a public endpoint; 0 disables polling.',
      receiveWarning: 'This node neither listens nor polls: it can send messages but cannot receive any.',
      peersSection: 'Peers',
      peersIntro: 'Add the other DSH node. Each side’s peer name must equal the other node’s name.',
      peerTitle: 'Peer',
      peerName: 'Peer node name',
      peerNameHint: 'Must equal the other node’s name.',
      peerNamePlaceholder: 'for example lab',
      peerUrl: 'Peer URL',
      peerUrlHint: 'LAN: use the other node’s address; public endpoint: leave blank so the peer polls; private node: enter the public URL.',
      peerUrlPlaceholder: 'http://192.168.1.20:43871',
      token: 'Shared token',
      tokenHint: 'Both DSH nodes must use the same token (at least 16 visible ASCII characters). It is stored in this node’s local config; do not share it with untrusted devices.',
      tokenPlaceholder: 'Generate or paste a shared token',
      generateToken: 'Generate token',
      copyToken: 'Copy',
      copiedToken: 'Copied',
      copyFailed: 'Copy failed; select and copy the token manually.',
      peerAdvanced: 'CA certificate file (optional)',
      caFile: 'CA certificate file',
      caFileHint: 'Needed only for an HTTPS peer with a self-signed certificate or a private CA.',
      caFilePlaceholder: 'for example C:\\dsh-tls\\ca.pem',
      removePeer: 'Remove peer',
      unpair: 'Unpair',
      pairCanceled: 'Unpaired.',
      relayBlockedPeers: 'Unpaired: ',
      relayBlockedHint: '. Enter this relay again and click “Connect to relay” to rediscover.',
      addPeer: 'Add peer',
      noPeers: 'No peers yet. Click “Add peer” to start.',
      advanced: 'Advanced settings',
      inboxId: 'Pinned inbox Session ID (optional)',
      inboxIdHint: 'When empty, the inbox is found or created from the node name.',
      maxMessageBytes: 'Maximum message bytes',
      requestTimeoutMs: 'Request timeout (ms)',
      rateLimitPerMinute: 'Requests per peer per minute',
      save: 'Save and apply',
      saving: 'Saving…',
      detect: 'Check connection',
      detecting: 'Checking…',
      reload: 'Reload',
      reloadConfirm: 'Discard unsaved changes and reload?',
      dirty: 'Unsaved changes',
      saveHint: 'Saving hot-reloads the plugin; messages waiting in memory are lost.',
      saved: 'Saved and applied.',
      saveFailed: 'Save failed: ',
      loadFailed: 'Could not read the configuration: ',
      probeFailed: 'Connection check failed: ',
      retry: 'Retry',
      loading: 'Loading configuration…',
      configEditorUnavailable: 'This deployment cannot save configuration from the UI; edit the profile config manually.',
      unsavedProbe: 'You have unsaved changes; the status shown still reflects the saved configuration.',
      errEmpty: 'must not be empty',
      errString: 'must be text',
      errBadUrl: 'is not a valid URL',
      errHttpUrl: 'must start with http:// or https://',
      errOrigin: 'must be an origin with a host and optional port, without a path, query, or fragment',
      errCredentials: 'must not include a username or password',
      errToken: 'must contain at least 16 visible ASCII characters, with no whitespace',
      errCaNeedsUrl: 'needs a peer URL before a CA file can be set',
      errCaHttps: 'a CA file is only valid for an https:// URL',
      errFilePath: 'must be a file path',
      errUniquePeerName: 'peer names must be unique',
      errUniqueToken: 'each peer needs a different token',
      errNameChars: 'may contain only letters, numbers, combining marks, and . _ -; no spaces or invisible characters',
      errNameLength: 'at most 48 characters',
      errNameBytes: 'at most 48 UTF-8 bytes',
      errControlChars: 'must not contain control characters',
      errIntegerRange: 'must be an integer, range',
      errPollRange: 'use 0 (disabled) or an integer from 250 to 60000',
      errUnknownField: 'has an unknown field; check for a typo',
      errInboxId: 'must be a non-empty visible Session ID',
      lanTitle: 'LAN auto-discovery',
      nearbyTitle: 'Available DSH',
      lanDescription: 'Other DSH nodes on the same LAN are discovered automatically; no addresses or tokens to type.',
      connectionsTitle: 'All connections',
      connectionsOnHint: 'On · LAN / messages / relays',
      connectionsOffHint: 'Off · no messages or relay sync',
      connectionsOffBadge: 'Off',
      savedShort: 'Saved',
      unsavedShort: 'Unsaved',
      lanNoDevices: 'No available DSH found.',
      lanWifiHint: 'When on, DSH nodes on the same LAN can discover this node and request pairing.',
      pairedTitle: 'Paired nodes',
      pairedSummary: '{total} paired · {online} online',
      pairedNone: 'No paired nodes yet.',
      pairedViaRelay: 'Public relay',
      pairedViaDirect: 'Direct',
      pairedViaPull: 'Pull only',
      myNetworksTitle: 'My saved',
      nearbyTag: 'LAN',
      myNetworksSummary: '{relays} relays · {total} DSH · {online} online',
      networksNone: 'No paired DSH available right now.',
      relayDshCount: '{count} paired DSH',
      relayAvailableCount: '{count} DSH available',
      savedOfflineNote: '{count} paired DSH currently offline.',
      relayOfflineNote: '{count} paired DSH offline',
      viaRelayTag: 'Via relay',
      relayTag: 'Relay',
      connectionsOffEmpty: 'All connections are off.',
      relayManagementTitle: 'Relay settings',
      savedRelaysTitle: 'Saved relays',
      relayManagementEmpty: 'No relays yet.',
      lanNoUnpaired: 'No new unpaired DSH nodes found; paired nodes are listed in “My saved” below.',
      lanNeedListener: 'This node is not listening on the LAN yet.',
      lanNeedListenerHint: 'This enables an HTTP listener on 0.0.0.0 (default port 43871) and starts scanning. Use it only on a trusted LAN.',
      lanEnable: 'Enable and scan LAN',
      lanTlsBlocked: 'The active listener uses TLS. One-click pairing supports HTTP LAN listeners only; turn TLS off to use it, or use the manual configuration in Advanced settings.',
      lanScanning: 'Scanning…',
      lanScan: 'Scan again',
      lanNoNodes: 'Looking for DSH nodes on this LAN… If the other computer has not appeared, open this page on it as well.',
      lanConnect: 'Connect',
      lanConfigured: 'Configured',
      lanTlsNode: 'HTTPS required',
      lanIncomingTitle: 'Pairing request',
      lanIncomingText: 'wants to pair with this DSH. Allowing adds it as a peer and saves the configuration.',
      lanApprove: 'Allow',
      lanReject: 'Reject',
      lanWaitingTitle: 'Waiting for approval',
      lanWaitingText: 'Ask the other DSH user to open this page and click “Allow”.',
      lanDelivered: 'Request delivered; waiting for approval…',
      lanCancel: 'Cancel request',
      lanPaired: 'Paired. The peer was added and saved automatically.',
      lanRejected: 'The other side rejected the pairing request.',
      lanSaveFirst: 'Save or reload your current edits before using LAN pairing.',
      lanActionFailed: 'LAN action failed: ',
      lanErrNoListener: 'This node has no LAN listener. Enable and save listening first.',
      lanErrLoopback: 'The listener is loopback-only; use 0.0.0.0 or a LAN address.',
      lanErrListenerUnsupported: 'This listener type does not support one-click LAN pairing.',
      lanErrSocket: 'Cannot open the LAN discovery UDP port.',
      lanErrNodeGone: 'That node is no longer visible; scan again.',
      lanErrTls: 'One-click pairing supports only HTTP LAN listeners.',
      lanErrConfigured: 'That peer is already configured.',
      lanErrPending: 'A pairing request is already pending.',
      lanErrRequestMissing: 'The pairing request has expired or was already handled.',
      lanErrInvalid: 'The pairing request was invalid.',
      lanErrUnavailable: 'LAN auto-discovery is not available in this deployment.',
      currentDshName: 'Name',
      nameRenameHint: 'A random name is generated on first install and can be edited here. Relay connections resync automatically after a rename; existing LAN or manual peers may need to pair again.',
      saveName: 'Save name',
      nameEmpty: 'A name is required.',
      lanToggleOnHint: 'Listening is on by default; other DSH nodes on this LAN can discover this node and request pairing.',
      lanOff: 'LAN discovery and pairing are off',
      lanOffHint: 'Other DSH nodes cannot discover this node or start pairing. Existing peers and public-relay connections are unaffected.',
      turnOffLan: 'Turn off',
      turnOnLan: 'Turn on',
      lanNotReady: 'The current listener cannot be used for LAN discovery. Check the listener switch, address, and TLS in Advanced settings.',
      lanAutoHint: 'Entering this page scans once, then rescans automatically every 10 seconds.',
      lanFootnote: 'Discovery uses UDP 43872; turning this section off hides this node and blocks pairing; LAN pairing uses HTTP, so use it only on trusted networks.',
      wanTitle: 'Public relay',
      wanAddTitle: 'Add relay network',
      wanDescription: 'Each relay address + password is one group; paired DSH nodes in a group discover each other. Add several relays if needed.',
      wanPasswordLabel: 'This node’s remote connection password (public node)',
      wanPasswordHint: 'When set, another DSH can connect here using your public address and this password. Clear it and save to disable remote auto-pairing.',
      wanPasswordPlaceholder: 'At least 8 characters',
      wanSavePassword: 'Save password',
      wanConnectTitle: 'Add relay network',
      wanAddressLabel: 'Relay server address',
      wanAddressPlaceholder: 'https://relay-address',
      wanConnectPasswordLabel: 'Relay connection password',
      wanConnect: 'Connect to relay',
      wanConnecting: 'Connecting to relay…',
      wanConnected: 'Relay connected. DSH nodes using the same relay and connection password will join automatically.',
      wanFailed: 'Relay connection failed: ',
      wanHttpsHint: 'Use an https:// relay address; the connection password is provided by the relay administrator.',
      relayConnectedTitle: 'Relay enabled',
      relayConnectedTo: 'Relay address: ',
      relayConfiguredTitle: 'Configured relays',
      relayConnectedDsh: 'Connected DSH: ',
      editRelay: 'Edit relay',
      removeRelay: 'Delete relay',
      relayRemoved: 'Relay removed.',
      wanEditTitle: 'Edit relay',
      wanSaveEdit: 'Save and connect',
      cancelEdit: 'Cancel edit',
      relayUpdated: 'Relay updated and reconnected.',
      relayWaiting: 'No DSH connected yet.',
      relayPeers: 'Discovered relay peers: ',
      moreSettings: 'More fields and limits (optional)',
      advancedIntro: 'Manual configuration and detailed status. You can ignore this for normal use.',
    }

    const STATUS_KEYS = {
      online: 'statusOnline',
      offline: 'statusOffline',
      pull_only: 'statusPullOnly',
      not_probed: 'statusNotProbed',
    }

    class UiRequestError extends Error {
      constructor(message, status, issues, code) {
        super(message)
        this.name = 'UiRequestError'
        this.status = status
        this.issues = issues
        this.code = code
      }
    }

    function messageOf(error) {
      return error instanceof Error ? error.message : String(error)
    }

    function fieldLabelForPath(path, t) {
      if (!Array.isArray(path) || path.length === 0) return ''
      if (path[0] === 'name' && path.length === 1) return t('nodeName')
      if (path[0] === 'listen') {
        if (path[1] === 'host') return t('hostLabel')
        if (path[1] === 'port') return t('portLabel')
        if (path[1] === 'tls') {
          if (path[2] === 'certFile') return t('certLabel')
          if (path[2] === 'keyFile') return t('keyLabel')
          return t('tlsToggle')
        }
        return t('nodeSection')
      }
      if (path[0] === 'peers' && typeof path[1] === 'number') {
        const peer = `${t('peerTitle')} ${path[1] + 1}`
        if (path[2] === 'name') return `${peer} · ${t('peerName')}`
        if (path[2] === 'url') return `${peer} · ${t('peerUrl')}`
        if (path[2] === 'token') return `${peer} · ${t('token')}`
        if (path[2] === 'caFile') return `${peer} · ${t('caFile')}`
        return peer
      }
      const labels = {
        pollIntervalMs: 'pollLabel',
        inboxSessionId: 'inboxId',
        maxMessageBytes: 'maxMessageBytes',
        requestTimeoutMs: 'requestTimeoutMs',
        rateLimitPerMinute: 'rateLimitPerMinute',
      }
      return labels[path[0]] === undefined ? '' : t(labels[path[0]])
    }

    function friendlyIssue(issue, t) {
      const raw = issue !== null && typeof issue === 'object' && typeof issue.message === 'string'
        ? issue.message
        : String(issue)
      const label = issue !== null && typeof issue === 'object'
        ? fieldLabelForPath(issue.path, t)
        : ''
      let text = raw
      const patterns = [
        ['must not be empty', 'errEmpty'],
        ['is not a valid URL', 'errBadUrl'],
        ['must use http:// or https://', 'errHttpUrl'],
        ['must be an origin', 'errOrigin'],
        ['must not include credentials', 'errCredentials'],
        ['peer token must be 16–512', 'errToken'],
        ['peer caFile requires a peer url', 'errCaNeedsUrl'],
        ['peer caFile is only meaningful with an https:// URL', 'errCaHttps'],
        ['must be a non-empty file path', 'errFilePath'],
        ['peer names must be unique', 'errUniquePeerName'],
        ['each peer must use a different token', 'errUniqueToken'],
        ['must be at most 48 characters', 'errNameLength'],
        ['must be at most 48 UTF-8 bytes', 'errNameBytes'],
        ['must not contain control characters', 'errControlChars'],
        ['may contain only letters', 'errNameChars'],
        ['must be a non-empty visible session ID', 'errInboxId'],
        ['has unknown field', 'errUnknownField'],
        ['must be a string', 'errString'],
        ['must be 0 (disabled) or from 250 to 60000', 'errPollRange'],
      ]
      for (const [needle, key] of patterns) {
        if (raw.includes(needle)) {
          text = t(key)
          break
        }
      }
      if (text === raw) {
        const range = raw.match(/must be an integer from (\d+) to (\d+)/)
        if (range !== null) text = `${t('errIntegerRange')} ${range[1]}–${range[2]}`
      }
      return label === '' ? text : `${label}：${text}`
    }

    function describeApiError(error, t) {
      if (error instanceof UiRequestError && Array.isArray(error.issues) && error.issues.length > 0) {
        return error.issues.map((issue) => friendlyIssue(issue, t)).join('；')
      }
      return messageOf(error)
    }

    const LAN_ERROR_KEYS = {
      lan_no_listener: 'lanErrNoListener',
      lan_loopback_only: 'lanErrLoopback',
      lan_listener_unsupported: 'lanErrListenerUnsupported',
      lan_socket_unavailable: 'lanErrSocket',
      lan_node_not_found: 'lanErrNodeGone',
      lan_tls_unsupported: 'lanErrTls',
      lan_already_configured: 'lanErrConfigured',
      lan_pending_exists: 'lanErrPending',
      lan_request_not_found: 'lanErrRequestMissing',
      lan_invalid_request: 'lanErrInvalid',
      lan_unavailable: 'lanErrUnavailable',
    }

    function describeLanError(error, t) {
      if (error instanceof UiRequestError && typeof error.code === 'string' && LAN_ERROR_KEYS[error.code] !== undefined) {
        return t(LAN_ERROR_KEYS[error.code])
      }
      return describeApiError(error, t)
    }

    function isLoopbackHost(host) {
      return host === 'localhost' || host === '::1' || host === '[::1]' || (typeof host === 'string' && host.startsWith('127.'))
    }

    function sleep(ms) {
      return new Promise((resolve) => setTimeout(resolve, ms))
    }

    async function apiRequest(path, init = {}) {
      let response
      try {
        response = await fetch(API_BASE + path, {
          credentials: 'same-origin',
          cache: 'no-store',
          ...init,
        })
      } catch (error) {
        throw new UiRequestError(messageOf(error), 0)
      }
      let payload
      try {
        payload = await response.json()
      } catch {
        throw new UiRequestError(`HTTP ${response.status}`, response.status)
      }
      if (!response.ok || payload === null || typeof payload !== 'object' || payload.ok !== true) {
        const detail = payload !== null && typeof payload === 'object' ? payload.error : undefined
        const message = detail !== null && typeof detail === 'object' && typeof detail.message === 'string'
          ? detail.message
          : `HTTP ${response.status}`
        throw new UiRequestError(
          message,
          response.status,
          detail !== null && typeof detail === 'object' ? detail.issues : undefined,
          detail !== null && typeof detail === 'object' ? detail.code : undefined,
        )
      }
      return payload
    }

    function randomToken() {
      const bytes = new Uint8Array(32)
      globalThis.crypto.getRandomValues(bytes)
      return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
    }

    function toDraft(config) {
      const listen = config.listen !== null && typeof config.listen === 'object' ? config.listen : undefined
      const tls = listen !== undefined && listen.tls !== null && typeof listen.tls === 'object' ? listen.tls : undefined
      return {
        name: typeof config.name === 'string' ? config.name : '',
        listenEnabled: listen !== undefined,
        listenHost: listen !== undefined && typeof listen.host === 'string' ? listen.host : '0.0.0.0',
        listenPort: listen !== undefined ? String(listen.port) : '43871',
        tlsEnabled: tls !== undefined,
        certFile: tls !== undefined && typeof tls.certFile === 'string' ? tls.certFile : '',
        keyFile: tls !== undefined && typeof tls.keyFile === 'string' ? tls.keyFile : '',
        pollIntervalMs: String(config.pollIntervalMs ?? 0),
        peers: Array.isArray(config.peers) ? config.peers.map((peer) => ({
          name: typeof peer.name === 'string' ? peer.name : '',
          url: typeof peer.url === 'string' ? peer.url : '',
          token: typeof peer.token === 'string' ? peer.token : '',
          caFile: typeof peer.caFile === 'string' ? peer.caFile : '',
        })) : [],
        inboxSessionId: typeof config.inboxSessionId === 'string' ? config.inboxSessionId : '',
        maxMessageBytes: String(config.maxMessageBytes ?? 16384),
        requestTimeoutMs: String(config.requestTimeoutMs ?? 10000),
        rateLimitPerMinute: String(config.rateLimitPerMinute ?? 60),
        enabled: config.enabled !== false,
        remotePassword: typeof config.remotePassword === 'string' ? config.remotePassword : '',
        relays: Array.isArray(config.relays) ? config.relays.map((relay) => ({
          url: typeof relay.url === 'string' ? relay.url : '',
          secret: typeof relay.secret === 'string' ? relay.secret : '',
          clientId: typeof relay.clientId === 'string' ? relay.clientId : '',
          blocked: Array.isArray(relay.blocked) ? relay.blocked.filter((name) => typeof name === 'string') : [],
        })) : [],
      }
    }

    function numeric(value, fallback) {
      const text = String(value ?? '').trim()
      if (text === '') return fallback
      const parsed = Number(text)
      return Number.isFinite(parsed) ? parsed : null
    }

    function toConfig(draft) {
      const listen = draft.listenEnabled ? {
        host: draft.listenHost.trim(),
        port: numeric(draft.listenPort, null),
        ...(draft.tlsEnabled ? { tls: { certFile: draft.certFile.trim(), keyFile: draft.keyFile.trim() } } : {}),
      } : null
      const peers = draft.peers.map((peer) => {
        const next = { name: peer.name.trim(), token: peer.token.trim() }
        const url = peer.url.trim()
        if (url !== '') next.url = url
        const caFile = peer.caFile.trim()
        if (caFile !== '') next.caFile = caFile
        return next
      })
      return {
        name: draft.name.trim(),
        listen,
        peers,
        pollIntervalMs: numeric(draft.pollIntervalMs, 0),
        ...(draft.inboxSessionId.trim() === '' ? {} : { inboxSessionId: draft.inboxSessionId.trim() }),
        maxMessageBytes: numeric(draft.maxMessageBytes, 16384),
        requestTimeoutMs: numeric(draft.requestTimeoutMs, 10000),
        rateLimitPerMinute: numeric(draft.rateLimitPerMinute, 60),
        enabled: draft.enabled !== false,
        ...(draft.remotePassword.trim() === '' ? {} : { remotePassword: draft.remotePassword.trim() }),
        ...(Array.isArray(draft.relays) && draft.relays.length > 0
          ? { relays: draft.relays.map((relay) => ({
              url: relay.url.trim(),
              secret: relay.secret.trim(),
              clientId: relay.clientId.trim(),
              ...(Array.isArray(relay.blocked) && relay.blocked.length > 0 ? { blocked: relay.blocked } : {}),
            })) }
          : {}),
      }
    }

    function stableStringify(value) {
      if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`
      if (value !== null && typeof value === 'object') {
        return `{${Object.keys(value).sort().filter((key) => value[key] !== undefined).map((key) => `${JSON.stringify(key)}:${stableStringify(value[key])}`).join(',')}}`
      }
      return JSON.stringify(value)
    }

    function canonicalConfig(config) {
      const copy = JSON.parse(JSON.stringify(config))
      if (Array.isArray(copy.peers)) {
        for (const peer of copy.peers) {
          if (typeof peer.url === 'string') {
            try {
              peer.url = new URL(peer.url).origin
            } catch {
              // Leave invalid input intact so the server can report it.
            }
          }
        }
      }
      return stableStringify(copy)
    }

    function sameConfig(left, right) {
      try {
        return canonicalConfig(left) === canonicalConfig(right)
      } catch {
        return false
      }
    }

    function activeTemplate(draft) {
      const poll = Number(draft.pollIntervalMs)
      if (draft.listenEnabled && poll === 0) return 'listen'
      if (!draft.listenEnabled && poll > 0) return 'poll'
      return null
    }

    function Field(props) {
      return h('div', { className: 'dshpl-field' },
        h('label', { className: 'dshpl-label', htmlFor: props.id }, props.label),
        props.children,
        props.hint !== undefined ? h('div', { className: 'dshpl-hint' }, props.hint) : null,
      )
    }

    function PeerLinkIcon({ size = 16 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
        h('circle', { cx: 6, cy: 12, r: 2.4 }),
        h('circle', { cx: 18, cy: 7, r: 2.4 }),
        h('circle', { cx: 18, cy: 17, r: 2.4 }),
        h('path', { d: 'M8.2 11.1 15.8 8M8.2 12.9l7.6 3.1' }),
      )
    }

    function WifiIcon({ size = 18 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      },
        h('path', { d: 'M12 20h.01' }),
        h('path', { d: 'M2 8.82a15 15 0 0 1 20 0' }),
        h('path', { d: 'M5 12.86a10 10 0 0 1 14 0' }),
        h('path', { d: 'M8.5 16.43a5 5 0 0 1 7 0' }),
      )
    }

    function CheckIcon({ size = 18 }) {
      return h('svg', {
        width: size, height: size, viewBox: '0 0 24 24', fill: 'none',
        stroke: 'currentColor', strokeWidth: 2.2, strokeLinecap: 'round', strokeLinejoin: 'round',
        'aria-hidden': true,
      }, h('path', { d: 'M20 6 9 17l-5-5' }))
    }

    function PeerLinkSettingsPage(props) {
      const t = props.t
      const [draft, setDraft] = useState(null)
      const [status, setStatus] = useState(null)
      const [capabilities, setCapabilities] = useState(null)
      const [loading, setLoading] = useState(true)
      const [loadError, setLoadError] = useState(null)
      const [probing, setProbing] = useState(false)
      const [probeError, setProbeError] = useState(null)
      const [saving, setSaving] = useState(false)
      const [inboxBusy, setInboxBusy] = useState(false)
      const [dirty, setDirty] = useState(false)
      const [notice, setNotice] = useState(null)
      const [helpOpen, setHelpOpen] = useState(false)
      const [copiedPeer, setCopiedPeer] = useState(null)
      const [lan, setLan] = useState(null)
      const [lanBusy, setLanBusy] = useState(null)
      const [lanError, setLanError] = useState(null)
      const [remoteAddress, setRemoteAddress] = useState('')
      const [remoteConnectPassword, setRemoteConnectPassword] = useState('')
      const [remoteBusy, setRemoteBusy] = useState(false)
      const [remoteError, setRemoteError] = useState(null)
      const [remoteSuccess, setRemoteSuccess] = useState(false)
      const [editingRelayUrl, setEditingRelayUrl] = useState(null)
      const [nameInput, setNameInput] = useState('')
      const lanOutgoingRef = useRef([])
      const dirtyRef = useRef(false)
      const statusRef = useRef(null)
      const probingRef = useRef(false)
      dirtyRef.current = dirty
      statusRef.current = status

      useEffect(() => {
        if (status !== null && typeof status.node === 'string') setNameInput(status.node)
      }, [status?.node])

      const savedListen = status?.listen
      const connectionsEnabled = draft === null || draft.enabled !== false
      const lanPolling = status !== null
        && connectionsEnabled
        && savedListen?.enabled === true
        && !isLoopbackHost(savedListen.host ?? '')
        && !String(savedListen.host ?? '').includes(':')
        && savedListen.tls !== true

      function applyState(next, resetDraft) {
        setStatus(next.status ?? null)
        setCapabilities(next.capabilities ?? null)
        if (resetDraft) {
          setDraft(toDraft(next.config))
          setDirty(false)
        }
      }

      async function runProbe() {
        if (probingRef.current) return
        probingRef.current = true
        setProbing(true)
        setProbeError(null)
        try {
          const next = await apiRequest('/state?probe=1')
          setStatus(next.status ?? null)
          setCapabilities(next.capabilities ?? null)
        } catch (error) {
          setProbeError(messageOf(error))
        } finally {
          probingRef.current = false
          setProbing(false)
        }
      }

      async function loadInitial() {
        setLoading(true)
        setLoadError(null)
        setProbeError(null)
        setNotice(null)
        try {
          const next = await apiRequest('/state')
          applyState(next, true)
          setLoading(false)
          if ((next.status?.peers ?? []).some((peer) => typeof peer.url === 'string')) void runProbe()
        } catch (error) {
          setLoading(false)
          setLoadError(messageOf(error))
        }
      }

      useEffect(() => {
        void loadInitial()
      }, [])

      const peerCount = status?.peers?.length ?? 0
      useEffect(() => {
        if (peerCount === 0) return undefined
        const timer = window.setInterval(() => {
          if (typeof document === 'undefined' || document.visibilityState !== 'hidden') void runProbe()
        }, 15_000)
        return () => { window.clearInterval(timer) }
      }, [peerCount])

      useEffect(() => {
        if (!lanPolling) {
          setLan(null)
          lanOutgoingRef.current = []
          return undefined
        }
        let stopped = false
        let inFlight = false
        async function tick() {
          if (inFlight) return
          inFlight = true
          try {
            const response = await apiRequest('/lan')
            if (stopped) return
            const next = response.lan
            const previousOutgoing = lanOutgoingRef.current
            const nextOutgoing = next?.outgoing ?? []
            lanOutgoingRef.current = nextOutgoing
            setLan(next)
            setLanError(null)
            if (Array.isArray(next?.peerNames) && !dirtyRef.current) {
              const currentNames = (statusRef.current?.peers ?? []).map((peer) => peer.name)
              if (next.peerNames.length !== currentNames.length
                || next.peerNames.some((name, index) => name !== currentNames[index])) {
                try {
                  const fresh = await readFreshState()
                  if (stopped) return
                  applyState(fresh, true)
                  if ((fresh.status?.peers ?? []).some((peer) => typeof peer.url === 'string')) void runProbe()
                } catch {
                  // Keep polling; the next tick retries after the reload settles.
                }
              }
            }
            if (previousOutgoing.length > 0 && nextOutgoing.length === 0 && !dirtyRef.current) {
              const names = new Set(previousOutgoing.map((item) => item.peerName))
              try {
                const fresh = await readFreshState()
                if (stopped) return
                const paired = (fresh.config?.peers ?? []).some((peer) => names.has(peer.name))
                if (paired) {
                  applyState(fresh, true)
                  setNotice({ kind: 'success', text: t('lanPaired') })
                  if ((fresh.status?.peers ?? []).some((peer) => typeof peer.url === 'string')) void runProbe()
                } else if (next?.lastOutcome?.kind === 'rejected') {
                  setNotice({ kind: 'error', text: t('lanRejected') })
                }
              } catch {
                // Another poll can reconcile after a plugin reload settles.
              }
            } else if (next?.lastOutcome?.kind === 'rejected' && previousOutgoing.length > 0) {
              setNotice({ kind: 'error', text: t('lanRejected') })
            }
          } catch {
            // The settings API is briefly unavailable while its plugin reloads.
          } finally {
            inFlight = false
          }
        }
        void tick()
        async function autoScan() {
          try {
            const response = await apiRequest('/lan', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ action: 'scan' }),
            })
            if (stopped) return
            if (response.lan !== undefined) setLan(response.lan)
          } catch {
            // The page's normal polling retries after a reload settles.
          }
        }
        void autoScan()
        const timer = window.setInterval(() => { void tick() }, 2000)
        const scanTimer = window.setInterval(() => { void autoScan() }, 10000)
        return () => {
          stopped = true
          window.clearInterval(timer)
          window.clearInterval(scanTimer)
        }
      }, [lanPolling])

      function markEdited() {
        setDirty(true)
        setNotice(null)
      }

      function setField(field, value) {
        setDraft((previous) => ({ ...previous, [field]: value }))
        markEdited()
      }

      function setPeerField(index, field, value) {
        setDraft((previous) => ({
          ...previous,
          peers: previous.peers.map((peer, peerIndex) => (peerIndex === index ? { ...peer, [field]: value } : peer)),
        }))
        markEdited()
      }

      function addPeer() {
        setDraft((previous) => ({
          ...previous,
          peers: [...previous.peers, { name: '', url: '', token: randomToken(), caFile: '' }],
        }))
        markEdited()
      }

      function removePeer(index) {
        setDraft((previous) => {
          const peer = previous.peers[index]
          const peerUrl = peer === undefined ? '' : (peer.url ?? '').trim()
          const peerName = peer === undefined ? '' : (peer.name ?? '').trim()
          const isRelayPeer = peerName !== ''
            && previous.relays.some((relay) => relay.url === peerUrl)
          return {
            ...previous,
            peers: previous.peers.filter((_, peerIndex) => peerIndex !== index),
            relays: isRelayPeer
              ? previous.relays.map((relay) => relay.url === peerUrl
                  ? { ...relay, blocked: [...new Set([...(relay.blocked ?? []), peerName])] }
                  : relay)
              : previous.relays,
          }
        })
        markEdited()
        setCopiedPeer(null)
      }

      function applyTemplate(template) {
        setDraft((previous) => ({
          ...previous,
          listenEnabled: template === 'listen',
          pollIntervalMs: template === 'listen'
            ? '0'
            : (Number(previous.pollIntervalMs) > 0 ? previous.pollIntervalMs : '1000'),
        }))
        markEdited()
      }

      function regenerateToken(index) {
        setPeerField(index, 'token', randomToken())
      }

      async function copyToken(index) {
        try {
          await navigator.clipboard.writeText(draft.peers[index].token)
          setCopiedPeer(index)
          window.setTimeout(() => {
            setCopiedPeer((current) => (current === index ? null : current))
          }, 1500)
        } catch {
          setNotice({ kind: 'error', text: t('copyFailed') })
        }
      }

      async function waitForSavedConfig(payload) {
        for (let attempt = 0; attempt < 12; attempt += 1) {
          await sleep(attempt === 0 ? 200 : 350)
          try {
            const next = await apiRequest('/state')
            if (sameConfig(next.config, payload)) return next
          } catch {
            // The old plugin reloads its API routes; retry until the new instance answers.
          }
        }
        return null
      }

      async function readFreshState() {
        for (let attempt = 0; attempt < 12; attempt += 1) {
          await sleep(attempt === 0 ? 200 : 350)
          try {
            return await apiRequest('/state')
          } catch {
            // The plugin may be between unload and its next activation.
          }
        }
        throw new UiRequestError('The settings API did not answer after saving.', 0)
      }

      async function save(event, candidateDraft = draft, successText = null) {
        if (event !== undefined) event.preventDefault()
        if (saving) return
        setNotice(null)
        setProbeError(null)
        let payload
        try {
          payload = toConfig(candidateDraft)
        } catch (error) {
          setNotice({ kind: 'error', text: t('saveFailed') + describeApiError(error, t) })
          return
        }
        setSaving(true)
        try {
          try {
            await apiRequest('/save', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ config: payload }),
            })
          } catch (error) {
            if (error instanceof UiRequestError && error.status > 0) throw error
            // The save may have succeeded just as the plugin restarted and the
            // connection dropped. Confirm against the freshly active config
            // before reporting a failure.
            const confirmed = await waitForSavedConfig(payload)
            if (confirmed === null) throw error
            applyState(confirmed, true)
            setNotice({ kind: 'success', text: successText ?? t('saved') })
            if ((confirmed.status?.peers ?? []).some((peer) => typeof peer.url === 'string')) void runProbe()
            return
          }
          const next = await readFreshState()
          applyState(next, true)
          setNotice({ kind: 'success', text: successText ?? t('saved') })
          if ((next.status?.peers ?? []).some((peer) => typeof peer.url === 'string')) void runProbe()
        } catch (error) {
          setNotice({ kind: 'error', text: t('saveFailed') + describeApiError(error, t) })
        } finally {
          setSaving(false)
        }
      }

      async function enableLan() {
        if (saving || draft === null) return
        const host = draft.listenHost.trim()
        const reachableHost = host === '' || host.includes(':') || isLoopbackHost(host) ? '0.0.0.0' : host
        const candidate = {
          ...draft,
          listenEnabled: true,
          listenHost: reachableHost,
          listenPort: draft.listenPort.trim() === '' ? '43871' : draft.listenPort,
          tlsEnabled: false,
        }
        setLanError(null)
        await save(undefined, candidate)
      }

      async function runLanAction(action, fields = {}) {
        if (lanBusy !== null) return null
        if (dirty && (action === 'pair' || action === 'approve')) {
          setNotice({ kind: 'error', text: t('lanSaveFirst') })
          return null
        }
        setLanBusy(action)
        setLanError(null)
        if (action === 'cancel') lanOutgoingRef.current = []
        try {
          const response = await apiRequest('/lan', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ action, ...fields }),
          })
          if (response.lan !== undefined) {
            setLan(response.lan)
            lanOutgoingRef.current = response.lan.outgoing ?? []
          }
          if (action === 'approve') {
            await loadInitial()
            setNotice({ kind: 'success', text: t('lanPaired') })
          }
          return response
        } catch (error) {
          setLanError(t('lanActionFailed') + describeLanError(error, t))
          return null
        } finally {
          setLanBusy(null)
        }
      }

      async function toggleConnections() {
        if (saving || draft === null) return
        await save(undefined, { ...draft, enabled: draft.enabled === false })
      }

      async function saveName() {
        if (saving || draft === null) return
        const nextName = nameInput.trim()
        if (nextName === '') {
          setNotice({ kind: 'error', text: t('nameEmpty') })
          return
        }
        if (nextName === status?.node) return
        await save(undefined, { ...draft, name: nextName })
      }

      async function cancelPeer(peer) {
        if (saving || draft === null) return
        const relay = draft.relays.find((candidate) => candidate.url === peer.url)
        await save(undefined, {
          ...draft,
          peers: draft.peers.filter((candidate) => candidate.name !== peer.name),
          relays: relay === undefined
            ? draft.relays
            : draft.relays.map((candidate) => candidate.url === relay.url
                ? { ...candidate, blocked: [...new Set([...(candidate.blocked ?? []), peer.name])] }
                : candidate),
        }, t('pairCanceled'))
      }

      async function removeRelay(url) {
        if (saving || draft === null) return
        if (editingRelayUrl === url) {
          setEditingRelayUrl(null)
          setRemoteAddress('')
          setRemoteConnectPassword('')
        }
        setRemoteError(null)
        setRemoteSuccess(false)
        await save(undefined, {
          ...draft,
          relays: draft.relays.filter((relay) => relay.url !== url),
          peers: draft.peers.filter((peer) => peer.url !== url),
        }, t('relayRemoved'))
      }

      function startEditRelay(relay) {
        setEditingRelayUrl(relay.url)
        setRemoteAddress(relay.url)
        setRemoteConnectPassword(relay.secret)
        setRemoteError(null)
        setRemoteSuccess(false)
      }

      function cancelEditRelay() {
        setEditingRelayUrl(null)
        setRemoteAddress('')
        setRemoteConnectPassword('')
        setRemoteError(null)
        setRemoteSuccess(false)
      }

      async function saveRemotePassword() {
        if (saving || draft === null) return
        await save(undefined, draft)
      }

      async function remoteConnect() {
        if (remoteBusy || saving) return null
        setRemoteError(null)
        setRemoteSuccess(false)
        if (dirty) {
          setNotice({ kind: 'error', text: t('lanSaveFirst') })
          return null
        }
        setRemoteBusy(true)
        try {
          const previousUrl = editingRelayUrl
          const result = await apiRequest('/relay', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              url: remoteAddress,
              password: remoteConnectPassword,
              ...(previousUrl === null ? {} : { previousUrl }),
            }),
          })
          const next = await readFreshState()
          applyState(next, true)
          setNotice({ kind: 'success', text: previousUrl === null ? t('wanConnected') : t('relayUpdated') })
          setRemoteSuccess(true)
          setEditingRelayUrl(null)
          setRemoteAddress('')
          setRemoteConnectPassword('')
          if ((next.status?.peers ?? []).some((peer) => typeof peer.url === 'string')) void runProbe()
          return result
        } catch (error) {
          setRemoteError(t('wanFailed') + describeApiError(error, t))
          return null
        } finally {
          setRemoteBusy(false)
        }
      }

      async function reload() {
        if (dirty && typeof window.confirm === 'function' && !window.confirm(t('reloadConfirm'))) return
        await loadInitial()
      }

      async function prepareInbox() {
        setInboxBusy(true)
        setNotice(null)
        try {
          const result = await apiRequest('/inbox', { method: 'POST' })
          setStatus((previous) => previous === null ? previous : {
            ...previous,
            inbox: { session_id: result.inbox.session_id, title: result.inbox.title },
          })
          setNotice({ kind: 'success', text: t('inboxReady') })
        } catch (error) {
          setNotice({ kind: 'error', text: t('inboxFailed') + messageOf(error) })
        } finally {
          setInboxBusy(false)
        }
      }

      const style = h('style', null, CSS)

      if (loading) {
        return h(React.Fragment, null, style,
          h('div', { className: 'dshpl-page', 'data-dsh-peer-link-settings': '', 'aria-busy': true },
            h('div', { className: 'dshpl-loading' }, h('span', { className: 'dshpl-spinner', 'aria-hidden': true }), t('loading')),
          ),
        )
      }

      if (loadError !== null || draft === null || status === null) {
        return h(React.Fragment, null, style,
          h('div', { className: 'dshpl-page', 'data-dsh-peer-link-settings': '' },
            h('div', { className: 'dshpl-header' },
              h('h2', { className: 'dshpl-title' }, t('title')),
              h('p', { className: 'dshpl-subtitle' }, t('subtitle')),
            ),
            h('div', { className: 'dshpl-notice dshpl-notice-error', role: 'alert' },
              t('loadFailed') + (loadError ?? ''),
            ),
            h('div', null,
              h('button', { type: 'button', className: 'dshpl-btn', onClick: () => { void loadInitial() } }, t('retry')),
            ),
          ),
        )
      }

      const template = activeTemplate(draft)
      const pollNumber = Number(draft.pollIntervalMs)
      const inbox = status.inbox ?? { session_id: null, title: null }
      const listen = status.listen ?? { enabled: false }
      const canSave = capabilities === null || capabilities.configEditor !== false

      const statusLine = listen.enabled
        ? `${t('listening')} · ${listen.host}:${listen.port}${listen.tls ? ' · HTTPS' : ''}`
        : t('notListening')
      const pollingLine = status.poll_interval_ms > 0
        ? `${t('pollingOn')} · ${status.poll_interval_ms} ms`
        : t('pollingOff')

      const guide = h('div', { className: 'dshpl-guide' },
        h('div', { className: 'dshpl-guide-title' }, t('guideTitle')),
        h('ul', { className: 'dshpl-guide-list' },
          h('li', null, t('guideLan')),
          h('li', null, t('guidePublic')),
        ),
        h('div', { className: 'dshpl-template-row' },
          h('button', {
            type: 'button',
            className: 'dshpl-template',
            'aria-pressed': template === 'listen',
            onClick: () => applyTemplate('listen'),
          },
            h('span', null, t('templateListen')),
            h('span', { className: 'dshpl-template-hint' }, t('templateListenHint')),
          ),
          h('button', {
            type: 'button',
            className: 'dshpl-template',
            'aria-pressed': template === 'poll',
            onClick: () => applyTemplate('poll'),
          },
            h('span', null, t('templatePoll')),
            h('span', { className: 'dshpl-template-hint' }, t('templatePollHint')),
          ),
          h('span', { className: 'dshpl-hint' }, t('templateHint')),
        ),
      )

      const peerStatusList = status.peers ?? []
      const lanNodes = lan?.nodes ?? []
      const lanNearbyNodes = lanNodes.filter((node) => !peerStatusList.some((peer) => peer.name === node.name || peer.url === node.url))
      const lanIncoming = lan?.incoming ?? []
      const lanOutgoing = lan?.outgoing ?? []
      const listenerUsesTls = listen.enabled === true && listen.tls === true
      const lanReady = listen.enabled === true
        && !listenerUsesTls
        && !isLoopbackHost(listen.host ?? '')
        && !String(listen.host ?? '').includes(':')
      const nameDirty = nameInput.trim() !== status.node
      const hasUnsavedChanges = dirty || nameDirty
      const topContent = []
      topContent.push(h('div', { className: 'dshpl-top-name', key: 'top-name' },
        h('div', { className: 'dshpl-name-editor' },
          h('label', { className: 'dshpl-kv-label', htmlFor: 'dshpl-main-name' }, t('currentDshName')),
          h('div', { className: 'dshpl-name-line' },
            h('input', {
              id: 'dshpl-main-name',
              className: 'dshpl-input dshpl-name-input',
              type: 'text',
              value: nameInput,
              maxLength: 48,
              autoComplete: 'off',
              spellCheck: false,
              onChange: (event) => setNameInput(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void saveName()
                }
              },
            }),
            h('button', {
              type: 'button',
              className: 'dshpl-btn dshpl-btn-primary',
              disabled: saving || nameInput.trim() === '' || nameInput.trim() === status.node,
              onClick: () => { void saveName() },
            }, t('saveName')),
          ),
        ),
      ))
      topContent.push(h('div', { className: 'dshpl-wifi-head', key: 'wifi-head' },
        h('span', { className: 'dshpl-wifi-icon' }, h(WifiIcon, { size: 22 })),
        h('div', { className: 'dshpl-wifi-info' },
          h('strong', { className: 'dshpl-wifi-title' }, t('connectionsTitle')),
        ),
        h('label', { className: 'dshpl-switch' },
          h('input', {
            type: 'checkbox',
            role: 'switch',
            checked: connectionsEnabled,
            disabled: saving || lanBusy !== null,
            'aria-label': t('connectionsTitle'),
            onChange: () => { void toggleConnections() },
          }),
          h('span', { className: 'dshpl-switch-track' }),
        ),
      ))
      topContent.push(h('div', { className: 'dshpl-saved-row', key: 'saved-line' },
        h('span', { className: hasUnsavedChanges ? 'dshpl-saved-state dshpl-saved-unsaved' : 'dshpl-saved-state dshpl-saved-ok' },
          hasUnsavedChanges ? h('span', { className: 'dshpl-saved-dot' }) : h(CheckIcon, { size: 14 }),
          h('span', null, hasUnsavedChanges ? t('unsavedShort') : t('savedShort')),
        ),
      ))
      const topSection = h('section', { className: 'dshpl-group' },
        h('div', { className: 'dshpl-card dshpl-top-card' }, topContent),
      )

      const nearbyContent = []
      if (listenerUsesTls) {
        nearbyContent.push(h('div', { className: 'dshpl-warning', key: 'tls-blocked' }, t('lanTlsBlocked')))
      } else if (!lanReady) {
        nearbyContent.push(h('p', { className: 'dshpl-section-intro', key: 'need-listener' }, t('lanNeedListener')))
        nearbyContent.push(h('div', { className: 'dshpl-hint', key: 'need-listener-hint' }, t('lanNeedListenerHint')))
        nearbyContent.push(h('div', { key: 'enable-lan' },
          h('button', {
            type: 'button',
            className: 'dshpl-btn dshpl-btn-primary',
            disabled: saving,
            onClick: () => { void enableLan() },
          }, t('lanEnable')),
        ))
      } else {
        if (lanError !== null) {
          nearbyContent.push(h('div', { className: 'dshpl-error-text', role: 'alert', key: 'lan-error' }, lanError))
        }
        if (lan?.error !== null && lan?.error !== undefined) {
          nearbyContent.push(h('div', { className: 'dshpl-warning', key: 'lan-backend-error' }, lan.error))
        }
        if (lanIncoming.length > 0) {
          nearbyContent.push(h('div', { className: 'dshpl-lan-block', key: 'lan-incoming' },
            h('div', { className: 'dshpl-lan-block-title' }, t('lanIncomingTitle')),
            lanIncoming.map((request) => h('div', { className: 'dshpl-lan-request', key: request.requestId },
              h('div', { className: 'dshpl-lan-request-head' },
                h('strong', null, request.fromName),
                h('code', { className: 'dshpl-url' }, request.fromUrl),
              ),
              h('div', { className: 'dshpl-hint' }, t('lanIncomingText')),
              h('div', { className: 'dshpl-lan-actions' },
                h('button', {
                  type: 'button',
                  className: 'dshpl-btn dshpl-btn-primary dshpl-btn-small',
                  disabled: lanBusy !== null,
                  onClick: () => { void runLanAction('approve', { requestId: request.requestId }) },
                }, t('lanApprove')),
                h('button', {
                  type: 'button',
                  className: 'dshpl-btn dshpl-btn-small',
                  disabled: lanBusy !== null,
                  onClick: () => { void runLanAction('reject', { requestId: request.requestId }) },
                }, t('lanReject')),
              ),
            )),
          ))
        }
        for (const node of lanNearbyNodes) {
          const pairingThisNode = lanOutgoing.some((pending) => pending.peerName === node.name)
          let action
          if (node.tls) action = h('span', { className: 'dshpl-muted' }, t('lanTlsNode'))
          else if (pairingThisNode) action = h('span', { className: 'dshpl-muted' }, t('lanWaitingTitle'))
          else {
            action = h('button', {
              type: 'button',
              className: 'dshpl-btn dshpl-btn-primary dshpl-btn-small',
              disabled: lanBusy !== null || lanOutgoing.length > 0,
              onClick: () => { void runLanAction('pair', { instanceId: node.instanceId }) },
            }, t('lanConnect'))
          }
          nearbyContent.push(h('div', { className: 'dshpl-net-row', key: `nearby:${node.instanceId}` },
            h('div', { className: 'dshpl-net-head' },
              h('span', { className: 'dshpl-net-icon' }, h(WifiIcon, { size: 18 })),
              h('div', { className: 'dshpl-net-main' },
                h('div', { className: 'dshpl-net-title-line' },
                  h('strong', { className: 'dshpl-net-name' }, node.name),
                ),
                h('div', { className: 'dshpl-net-sub' }, `${t('nearbyTag')} · ${node.url}`),
              ),
              action,
            ),
          ))
        }
        if (lanOutgoing.length > 0) {
          nearbyContent.push(h('div', { className: 'dshpl-lan-block', key: 'lan-outgoing' },
            h('div', { className: 'dshpl-lan-block-title' }, t('lanWaitingTitle')),
            lanOutgoing.map((pending) => h('div', { className: 'dshpl-lan-request', key: pending.requestId },
              h('div', { className: 'dshpl-lan-request-head' },
                h('strong', null, pending.peerName),
                h('code', { className: 'dshpl-url' }, pending.peerUrl),
              ),
              h('div', { className: 'dshpl-hint' }, pending.delivered ? t('lanDelivered') : t('lanWaitingText')),
              pending.error !== null && pending.error !== undefined
                ? h('div', { className: 'dshpl-error-text' }, pending.error)
                : null,
              h('div', { className: 'dshpl-lan-actions' },
                h('button', {
                  type: 'button',
                  className: 'dshpl-btn dshpl-btn-small',
                  disabled: lanBusy !== null,
                  onClick: () => { void runLanAction('cancel', { requestId: pending.requestId }) },
                }, t('lanCancel')),
              ),
            )),
          ))
        }
        if (lan?.lastOutcome?.kind === 'rejected' && lanOutgoing.length === 0) {
          nearbyContent.push(h('div', { className: 'dshpl-warning', key: 'lan-last-rejected' }, t('lanRejected')))
        }
      }
      const isAvailablePeer = (peer) => connectionsEnabled && (
        peer.status === 'online' || peer.status === 'pull_only' || (peer.status === 'not_probed' && probing)
      )
      const directPeers = peerStatusList.filter((peer) => !draft.relays.some((relay) => relay.url === peer.url))
      const directNetRows = directPeers.filter(isAvailablePeer).map((peer) => {
        const statusKey = peer.status ?? 'not_probed'
        const transport = peer.url === undefined ? t('pairedViaPull') : t('pairedViaDirect')
        return h('div', { className: 'dshpl-net-row', key: `peer:${peer.name}` },
          h('div', { className: 'dshpl-net-head' },
            h('span', { className: 'dshpl-net-icon' }, h(WifiIcon, { size: 18 })),
            h('div', { className: 'dshpl-net-main' },
              h('div', { className: 'dshpl-net-title-line' },
                h('strong', { className: 'dshpl-net-name' }, peer.name),
                h('span', { className: `dshpl-badge dshpl-badge-${statusKey}` }, t(STATUS_KEYS[statusKey] ?? 'statusNotProbed')),
              ),
              h('div', { className: 'dshpl-net-sub' },
                peer.url === undefined ? transport : `${transport} · ${peer.url}`),
            ),
            statusKey === 'online'
              ? h('span', { className: 'dshpl-net-check', 'aria-label': t('statusOnline') }, h(CheckIcon, { size: 18 }))
              : null,
          ),
          h('div', { className: 'dshpl-net-actions' },
            h('button', {
              type: 'button',
              className: 'dshpl-btn dshpl-btn-small',
              disabled: saving || probing,
              onClick: () => { void cancelPeer(peer) },
            }, t('unpair')),
          ),
        )
      })
      const relayNetRows = draft.relays.map((relay) => {
        const relayPeers = peerStatusList.filter((peer) => peer.url === relay.url)
        const shownPeers = relayPeers.filter(isAvailablePeer)
        if (shownPeers.length === 0) return null
        const blocked = relay.blocked ?? []
        const hasOnline = shownPeers.some((peer) => peer.status === 'online')
        return h('div', { className: 'dshpl-net-row', key: `relay:${relay.url}` },
          h('div', { className: 'dshpl-net-head' },
            h('span', { className: 'dshpl-net-icon' }, h(WifiIcon, { size: 18 })),
            h('div', { className: 'dshpl-net-main' },
              h('div', { className: 'dshpl-net-title-line' },
                h('strong', { className: 'dshpl-net-name' }, relay.url),
                h('span', { className: 'dshpl-transport' }, t('viaRelayTag')),
                h('span', { className: `dshpl-badge dshpl-badge-${hasOnline ? 'online' : 'not_probed'}` },
                  t(hasOnline ? 'statusOnline' : 'statusNotProbed')),
              ),
              h('div', { className: 'dshpl-net-sub' },
                t('relayAvailableCount').replace('{count}', String(shownPeers.length))),
            ),
            hasOnline
              ? h('span', { className: 'dshpl-net-check', 'aria-label': t('statusOnline') }, h(CheckIcon, { size: 18 }))
              : null,
          ),
          h('div', { className: 'dshpl-net-devices' },
            shownPeers.map((peer) => {
              const statusKey = peer.status ?? 'not_probed'
              return h('div', { className: 'dshpl-net-device', key: peer.name },
                h('span', { className: 'dshpl-tree-branch', 'aria-hidden': true }, '↳'),
                h('strong', { className: 'dshpl-net-device-name' }, peer.name),
                h('span', { className: `dshpl-badge dshpl-badge-${statusKey}` }, t(STATUS_KEYS[statusKey] ?? 'statusNotProbed')),
                h('button', {
                  type: 'button',
                  className: 'dshpl-btn dshpl-btn-small',
                  disabled: saving || probing,
                  onClick: () => { void cancelPeer(peer) },
                }, t('unpair')),
              )
            }),
          ),
          blocked.length > 0
            ? h('div', { className: 'dshpl-hint' }, `${t('relayBlockedPeers')}${blocked.join('、')}${t('relayBlockedHint')}`)
            : null,
        )
      }).filter(Boolean)
      const availableRelayRows = draft.relays.map((relay) => {
        const relayPeers = peerStatusList.filter((peer) => peer.url === relay.url)
        if (relayPeers.some(isAvailablePeer)) return null
        const offlineCount = relayPeers.filter((peer) => peer.status === 'offline').length
        return h('div', { className: 'dshpl-net-row', key: `available-relay:${relay.url}` },
          h('div', { className: 'dshpl-net-head' },
            h('span', { className: 'dshpl-net-icon' }, h(WifiIcon, { size: 18 })),
            h('div', { className: 'dshpl-net-main' },
              h('div', { className: 'dshpl-net-title-line' },
                h('strong', { className: 'dshpl-net-name' }, relay.url),
                h('span', { className: 'dshpl-transport' }, t('relayTag')),
              ),
              h('div', { className: 'dshpl-net-sub' },
                offlineCount > 0
                  ? t('relayOfflineNote').replace('{count}', String(offlineCount))
                  : t('relayWaiting')),
            ),
          ),
        )
      }).filter(Boolean)
      const offlinePeerCount = connectionsEnabled
        ? peerStatusList.filter((peer) => peer.status === 'offline').length
        : 0
      const hasSavedAvailable = relayNetRows.length > 0 || directNetRows.length > 0
      const networksSection = h('section', { className: 'dshpl-group' },
        h('div', { className: 'dshpl-group-head' },
          h('h3', { className: 'dshpl-group-title' }, t('myNetworksTitle')),
        ),
        h('div', { className: 'dshpl-card dshpl-net-list' },
          hasSavedAvailable
            ? h(React.Fragment, null, relayNetRows, directNetRows)
            : h('div', { className: 'dshpl-empty' },
                connectionsEnabled ? t('networksNone') : t('connectionsOffEmpty')),
          offlinePeerCount > 0
            ? h('div', { className: 'dshpl-hint dshpl-saved-offline-note' },
                t('savedOfflineNote').replace('{count}', String(offlinePeerCount)))
            : null,
        ),
      )

      const availableSection = connectionsEnabled
        ? h('section', { className: 'dshpl-group' },
            h('div', { className: 'dshpl-group-head' },
              h('h3', { className: 'dshpl-group-title' }, t('nearbyTitle')),
              lan?.discovering === true ? h('span', { className: 'dshpl-caption' }, t('lanScanning')) : null,
              lanReady
                ? h('button', {
                    type: 'button',
                    className: 'dshpl-btn dshpl-btn-small dshpl-group-action',
                    disabled: lanBusy !== null,
                    onClick: () => { void runLanAction('scan') },
                  }, lanBusy === 'scan' ? t('lanScanning') : t('lanScan'))
                : null,
            ),
            h('div', { className: 'dshpl-card dshpl-net-list' },
              availableRelayRows.length > 0 || nearbyContent.length > 0
                ? h(React.Fragment, null, availableRelayRows, nearbyContent)
                : h('div', { className: 'dshpl-empty' }, t('lanNoDevices')),
            ),
          )
        : null

      const statusSection = h('section', { className: 'dshpl-group' },
        h('div', { className: 'dshpl-group-head' },
          h('h3', { className: 'dshpl-group-title' }, t('statusTitle')),
          h('span', { className: 'dshpl-caption' }, t('statusCurrent')),
        ),
        h('div', { className: 'dshpl-card' },
          h('div', { className: 'dshpl-summary' },
            h('div', { className: 'dshpl-kv' },
              h('span', { className: 'dshpl-kv-label' }, t('statusNode')),
              h('span', { className: 'dshpl-kv-value' }, status.node),
            ),
            h('div', { className: 'dshpl-kv' },
              h('span', { className: 'dshpl-kv-label' }, t('listenToggle')),
              h('span', { className: 'dshpl-kv-value' }, statusLine),
            ),
            h('div', { className: 'dshpl-kv' },
              h('span', { className: 'dshpl-kv-label' }, t('pollLabel')),
              h('span', { className: 'dshpl-kv-value' }, pollingLine),
            ),
          ),
          !listen.enabled && status.poll_interval_ms === 0
            ? h('div', { className: 'dshpl-warning' }, t('receiveWarning'))
            : null,
          h('div', { className: 'dshpl-inbox' },
            h('div', { className: 'dshpl-inbox-copy' },
              h('div', { className: 'dshpl-kv-label' }, t('inboxTitle')),
              inbox.session_id == null
                ? h('div', { className: 'dshpl-muted' }, t('inboxNotReady'))
                : h('div', { className: 'dshpl-inbox-title' },
                    h('code', null, inbox.title),
                    h('span', { className: 'dshpl-muted dshpl-inbox-id' }, inbox.session_id),
                  ),
            ),
            h('button', {
              type: 'button',
              className: 'dshpl-btn',
              onClick: () => { void prepareInbox() },
              disabled: inboxBusy || saving,
            }, inboxBusy ? t('inboxBusy') : t('ensureInbox')),
          ),
          peerStatusList.length === 0
            ? h('div', { className: 'dshpl-empty' }, t('noPeersSaved'))
            : h('div', { className: 'dshpl-status-list' },
                peerStatusList.map((peer) => h('div', { className: 'dshpl-status-row', key: peer.name },
                  h('div', { className: 'dshpl-status-head' },
                    h('strong', { className: 'dshpl-status-name' }, peer.name),
                    h('span', { className: `dshpl-badge dshpl-badge-${peer.status}` }, t(STATUS_KEYS[peer.status] ?? 'statusNotProbed')),
                  ),
                  h('div', { className: 'dshpl-status-meta' },
                    peer.url !== undefined ? h('code', { className: 'dshpl-url' }, peer.url) : null,
                    peer.queued_messages > 0
                      ? h('span', { className: 'dshpl-queued' }, `${t('queued')} ${peer.queued_messages} ${t('queueUnit')}`)
                      : null,
                  ),
                  peer.error !== undefined
                    ? h('div', { className: 'dshpl-error-text' }, `${t('lastError')}: ${peer.error}`)
                    : null,
                )),
              ),
          probeError !== null ? h('div', { className: 'dshpl-error-text', role: 'alert' }, t('probeFailed') + probeError) : null,
          dirty ? h('div', { className: 'dshpl-hint' }, t('unsavedProbe')) : null,
        ),
      )

      const nodeSection = h('section', { className: 'dshpl-group' },
        h('h3', { className: 'dshpl-group-title' }, t('nodeSection')),
        h('div', { className: 'dshpl-card' },
          h(Field, {
            id: 'dshpl-node-name',
            label: t('nodeName'),
            hint: t('nodeNameHint'),
          },
            h('input', {
              id: 'dshpl-node-name',
              className: 'dshpl-input',
              type: 'text',
              value: draft.name,
              placeholder: t('nodeNamePlaceholder'),
              autoComplete: 'off',
              spellCheck: false,
              onChange: (event) => setField('name', event.target.value),
            }),
          ),
          h('label', { className: 'dshpl-check' },
            h('input', {
              type: 'checkbox',
              checked: draft.listenEnabled,
              onChange: (event) => setField('listenEnabled', event.target.checked),
            }),
            h('span', null, t('listenToggle')),
          ),
          h('div', { className: 'dshpl-hint' }, t('listenHint')),
          draft.listenEnabled
            ? h('div', { className: 'dshpl-subcard' },
                h('div', { className: 'dshpl-grid2' },
                  h(Field, { id: 'dshpl-listen-host', label: t('hostLabel'), hint: t('hostHint') },
                    h('input', {
                      id: 'dshpl-listen-host',
                      className: 'dshpl-input dshpl-mono',
                      type: 'text',
                      value: draft.listenHost,
                      autoComplete: 'off',
                      spellCheck: false,
                      onChange: (event) => setField('listenHost', event.target.value),
                    }),
                  ),
                  h(Field, { id: 'dshpl-listen-port', label: t('portLabel') },
                    h('input', {
                      id: 'dshpl-listen-port',
                      className: 'dshpl-input',
                      type: 'number',
                      min: 1,
                      max: 65535,
                      step: 1,
                      value: draft.listenPort,
                      onChange: (event) => setField('listenPort', event.target.value),
                    }),
                  ),
                ),
                h('label', { className: 'dshpl-check' },
                  h('input', {
                    type: 'checkbox',
                    checked: draft.tlsEnabled,
                    onChange: (event) => setField('tlsEnabled', event.target.checked),
                  }),
                  h('span', null, t('tlsToggle')),
                ),
                h('div', { className: 'dshpl-hint' }, t('tlsHint')),
                draft.tlsEnabled
                  ? h('div', { className: 'dshpl-grid2' },
                      h(Field, { id: 'dshpl-cert-file', label: t('certLabel') },
                        h('input', {
                          id: 'dshpl-cert-file',
                          className: 'dshpl-input dshpl-mono',
                          type: 'text',
                          value: draft.certFile,
                          placeholder: t('certPlaceholder'),
                          autoComplete: 'off',
                          spellCheck: false,
                          onChange: (event) => setField('certFile', event.target.value),
                        }),
                      ),
                      h(Field, { id: 'dshpl-key-file', label: t('keyLabel') },
                        h('input', {
                          id: 'dshpl-key-file',
                          className: 'dshpl-input dshpl-mono',
                          type: 'text',
                          value: draft.keyFile,
                          placeholder: t('keyPlaceholder'),
                          autoComplete: 'off',
                          spellCheck: false,
                          onChange: (event) => setField('keyFile', event.target.value),
                        }),
                      ),
                    )
                  : h('div', { className: 'dshpl-warning' }, t('plaintextWarning')),
              )
            : null,
          h(Field, { id: 'dshpl-poll', label: t('pollLabel'), hint: t('pollHint') },
            h('input', {
              id: 'dshpl-poll',
              className: 'dshpl-input',
              type: 'number',
              min: 0,
              max: 60000,
              step: 250,
              value: draft.pollIntervalMs,
              onChange: (event) => setField('pollIntervalMs', event.target.value),
            }),
          ),
          !draft.listenEnabled && pollNumber === 0
            ? h('div', { className: 'dshpl-warning' }, t('receiveWarning'))
            : null,
        ),
      )

      const peersSection = h('section', { className: 'dshpl-group' },
        h('h3', { className: 'dshpl-group-title' }, t('peersSection')),
        h('p', { className: 'dshpl-section-intro' }, t('peersIntro')),
        h('div', { className: 'dshpl-peer-list' },
          draft.peers.length === 0
            ? h('div', { className: 'dshpl-empty dshpl-card' }, t('noPeers'))
            : draft.peers.map((peer, index) => h('div', { className: 'dshpl-peer dshpl-card', key: index },
                h('div', { className: 'dshpl-peer-head' },
                  h('strong', { className: 'dshpl-peer-title' }, `${t('peerTitle')} ${index + 1}`),
                  h('button', {
                    type: 'button',
                    className: 'dshpl-link-danger',
                    onClick: () => removePeer(index),
                  }, t('removePeer')),
                ),
                h('div', { className: 'dshpl-grid2' },
                  h(Field, { id: `dshpl-peer-name-${index}`, label: t('peerName'), hint: t('peerNameHint') },
                    h('input', {
                      id: `dshpl-peer-name-${index}`,
                      className: 'dshpl-input',
                      type: 'text',
                      value: peer.name,
                      placeholder: t('peerNamePlaceholder'),
                      autoComplete: 'off',
                      spellCheck: false,
                      onChange: (event) => setPeerField(index, 'name', event.target.value),
                    }),
                  ),
                  h(Field, { id: `dshpl-peer-url-${index}`, label: t('peerUrl'), hint: t('peerUrlHint') },
                    h('input', {
                      id: `dshpl-peer-url-${index}`,
                      className: 'dshpl-input dshpl-mono',
                      type: 'text',
                      value: peer.url,
                      placeholder: t('peerUrlPlaceholder'),
                      autoComplete: 'off',
                      spellCheck: false,
                      onChange: (event) => setPeerField(index, 'url', event.target.value),
                    }),
                  ),
                ),
                h(Field, { id: `dshpl-peer-token-${index}`, label: t('token'), hint: t('tokenHint') },
                  h('div', { className: 'dshpl-token-row' },
                    h('input', {
                      id: `dshpl-peer-token-${index}`,
                      className: 'dshpl-input dshpl-mono',
                      type: 'text',
                      value: peer.token,
                      placeholder: t('tokenPlaceholder'),
                      autoComplete: 'off',
                      spellCheck: false,
                      onChange: (event) => setPeerField(index, 'token', event.target.value),
                    }),
                    h('button', {
                      type: 'button',
                      className: 'dshpl-btn dshpl-btn-small',
                      onClick: () => regenerateToken(index),
                    }, t('generateToken')),
                    h('button', {
                      type: 'button',
                      className: 'dshpl-btn dshpl-btn-small',
                      onClick: () => { void copyToken(index) },
                    }, copiedPeer === index ? t('copiedToken') : t('copyToken')),
                  ),
                ),
                h('details', { className: 'dshpl-details' },
                  h('summary', null, t('peerAdvanced')),
                  h('div', { className: 'dshpl-details-body' },
                    h(Field, { id: `dshpl-peer-ca-${index}`, label: t('caFile'), hint: t('caFileHint') },
                      h('input', {
                        id: `dshpl-peer-ca-${index}`,
                        className: 'dshpl-input dshpl-mono',
                        type: 'text',
                        value: peer.caFile,
                        placeholder: t('caFilePlaceholder'),
                        autoComplete: 'off',
                        spellCheck: false,
                        onChange: (event) => setPeerField(index, 'caFile', event.target.value),
                      }),
                    ),
                  ),
                ),
              ),
            ),
        ),
        h('div', null,
          h('button', {
            type: 'button',
            className: 'dshpl-btn dshpl-btn-dashed',
            onClick: addPeer,
          }, `＋ ${t('addPeer')}`),
        ),
      )

      const advancedSection = h('details', { className: 'dshpl-details dshpl-advanced' },
        h('summary', { className: 'dshpl-advanced-summary' }, t('moreSettings')),
        h('div', { className: 'dshpl-card dshpl-details-body' },
          h(Field, { id: 'dshpl-inbox-session', label: t('inboxId'), hint: t('inboxIdHint') },
            h('input', {
              id: 'dshpl-inbox-session',
              className: 'dshpl-input dshpl-mono',
              type: 'text',
              value: draft.inboxSessionId,
              autoComplete: 'off',
              spellCheck: false,
              onChange: (event) => setField('inboxSessionId', event.target.value),
            }),
          ),
          h('div', { className: 'dshpl-grid3' },
            h(Field, { id: 'dshpl-max-message', label: t('maxMessageBytes') },
              h('input', {
                id: 'dshpl-max-message',
                className: 'dshpl-input',
                type: 'number',
                min: 1,
                max: 65536,
                step: 1,
                value: draft.maxMessageBytes,
                onChange: (event) => setField('maxMessageBytes', event.target.value),
              }),
            ),
            h(Field, { id: 'dshpl-timeout', label: t('requestTimeoutMs') },
              h('input', {
                id: 'dshpl-timeout',
                className: 'dshpl-input',
                type: 'number',
                min: 1000,
                max: 60000,
                step: 1000,
                value: draft.requestTimeoutMs,
                onChange: (event) => setField('requestTimeoutMs', event.target.value),
              }),
            ),
            h(Field, { id: 'dshpl-rate-limit', label: t('rateLimitPerMinute') },
              h('input', {
                id: 'dshpl-rate-limit',
                className: 'dshpl-input',
                type: 'number',
                min: 1,
                max: 600,
                step: 1,
                value: draft.rateLimitPerMinute,
                onChange: (event) => setField('rateLimitPerMinute', event.target.value),
              }),
            ),
          ),
        ),
      )

      const footer = h('div', { className: 'dshpl-footer' },
        notice !== null
          ? h('div', {
              className: `dshpl-notice dshpl-notice-${notice.kind}`,
              role: notice.kind === 'error' ? 'alert' : 'status',
              'aria-live': 'polite',
            }, notice.text)
          : null,
        capabilities !== null && capabilities.configEditor === false
          ? h('div', { className: 'dshpl-warning' }, t('configEditorUnavailable'))
          : null,
        h('div', { className: 'dshpl-footer-row' },
          h('div', { className: 'dshpl-footer-state' },
            dirty ? h('span', { className: 'dshpl-dirty' }, t('dirty')) : null,
            h('span', { className: 'dshpl-caption' }, t('saveHint')),
          ),
          h('div', { className: 'dshpl-actions' },
            h('button', { type: 'button', className: 'dshpl-btn', onClick: () => { void reload() }, disabled: saving || probing }, t('reload')),
            h('button', { type: 'button', className: 'dshpl-btn', onClick: () => { void runProbe() }, disabled: saving || probing }, probing ? t('detecting') : t('detect')),
            h('button', { type: 'submit', className: 'dshpl-btn dshpl-btn-primary', disabled: saving || !canSave }, saving ? t('saving') : t('save')),
          ),
        ),
      )

      const relayManageRows = draft.relays.map((relay) => h('div', { className: 'dshpl-lan-node', key: relay.url },
        h('code', { className: 'dshpl-url' }, relay.url),
        h('div', { className: 'dshpl-lan-actions' },
          h('button', {
            type: 'button',
            className: 'dshpl-btn dshpl-btn-small',
            disabled: saving || probing || remoteBusy,
            onClick: () => { startEditRelay(relay) },
          }, t('editRelay')),
          h('button', {
            type: 'button',
            className: 'dshpl-btn dshpl-btn-small',
            disabled: saving || probing || remoteBusy,
            onClick: () => { void removeRelay(relay.url) },
          }, t('removeRelay')),
        ),
      ))
      const wanSection = h('details', { className: 'dshpl-main-advanced' },
        h('summary', { className: 'dshpl-advanced-summary' }, t('relayManagementTitle')),
        h('div', { className: 'dshpl-card dshpl-details-body' },
          h('div', { className: 'dshpl-lan-block' },
            h('div', { className: 'dshpl-lan-block-title' }, t('savedRelaysTitle')),
            draft.relays.length === 0
              ? h('div', { className: 'dshpl-empty' }, t('relayManagementEmpty'))
              : relayManageRows,
          ),
          h('p', { className: 'dshpl-section-intro' }, t('wanDescription')),
          h('div', { className: 'dshpl-lan-block' },
            h('div', { className: 'dshpl-lan-block-title' },
              editingRelayUrl === null ? t('wanConnectTitle') : t('wanEditTitle')),
            h('div', { className: 'dshpl-grid2' },
              h(Field, { id: 'dshpl-wan-address', label: t('wanAddressLabel') },
                h('input', {
                  id: 'dshpl-wan-address',
                  className: 'dshpl-input dshpl-mono',
                  type: 'text',
                  value: remoteAddress,
                  placeholder: t('wanAddressPlaceholder'),
                  autoComplete: 'off',
                  spellCheck: false,
                  onChange: (event) => {
                    setRemoteAddress(event.target.value)
                    setRemoteSuccess(false)
                  },
                }),
              ),
              h(Field, { id: 'dshpl-wan-connect-password', label: t('wanConnectPasswordLabel') },
                h('input', {
                  id: 'dshpl-wan-connect-password',
                  className: 'dshpl-input',
                  type: 'password',
                  value: remoteConnectPassword,
                  autoComplete: 'new-password',
                  onChange: (event) => {
                    setRemoteConnectPassword(event.target.value)
                    setRemoteSuccess(false)
                  },
                }),
              ),
            ),
            h('div', { className: 'dshpl-hint' }, t('wanHttpsHint')),
            remoteError !== null
              ? h('div', { className: 'dshpl-error-text', role: 'alert' }, remoteError)
              : null,
            remoteSuccess
              ? h('div', { className: 'dshpl-notice dshpl-notice-success', role: 'status' }, t('wanConnected'))
              : null,
            h('div', { className: 'dshpl-lan-actions' },
              h('button', {
                type: 'button',
                className: 'dshpl-btn dshpl-btn-primary',
                disabled: remoteBusy || saving,
                onClick: () => { void remoteConnect() },
              }, remoteBusy ? t('wanConnecting') : editingRelayUrl === null ? t('wanConnect') : t('wanSaveEdit')),
              editingRelayUrl !== null
                ? h('button', {
                    type: 'button',
                    className: 'dshpl-btn',
                    disabled: remoteBusy,
                    onClick: cancelEditRelay,
                  }, t('cancelEdit'))
                : null,
            ),
          ),
        ),
      )

      const noticeNode = notice !== null
        ? h('div', {
            className: `dshpl-notice dshpl-notice-${notice.kind}`,
            role: notice.kind === 'error' ? 'alert' : 'status',
            'aria-live': 'polite',
          }, notice.text)
        : null

      const advancedForm = h('form', {
        className: 'dshpl-advanced-form',
        onSubmit: (event) => { void save(event) },
        noValidate: true,
      },
        guide,
        statusSection,
        nodeSection,
        peersSection,
        advancedSection,
        footer,
      )
      const advancedDetails = h('details', { className: 'dshpl-main-advanced' },
        h('summary', { className: 'dshpl-advanced-summary' }, t('advanced')),
        h('div', { className: 'dshpl-advanced-intro' }, t('advancedIntro')),
        advancedForm,
      )

      return h(React.Fragment, null, style,
        h('div', { className: 'dshpl-page', 'data-dsh-peer-link-settings': '' },
          h('div', { className: 'dshpl-header' },
            h('div', { className: 'dshpl-title-row' },
              h('h2', { className: 'dshpl-title' }, t('title')),
              h('button', {
                type: 'button',
                className: 'dshpl-help-button',
                'aria-label': t('helpTitle'),
                'aria-expanded': helpOpen,
                title: t('helpTitle'),
                onClick: () => setHelpOpen((value) => !value),
              }, '?'),
            ),
            helpOpen ? h('div', { className: 'dshpl-help-text' }, t('helpText')) : null,
          ),
          noticeNode,
          topSection,
          networksSection,
          availableSection,
          wanSection,
          advancedDetails,
        ),
      )
    }

    const CSS = `
.dshpl-page {
  display: flex;
  flex-direction: column;
  gap: 20px;
  width: 100%;
  min-width: 0;
  padding: 8px 0 4px;
  box-sizing: border-box;
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.5;
}
.dshpl-page *, .dshpl-page *::before, .dshpl-page *::after { box-sizing: border-box; }
.dshpl-header { display: flex; flex-direction: column; gap: 4px; }
.dshpl-title-row { display: flex; align-items: center; gap: 8px; }
.dshpl-title { margin: 0; font-size: 18px; line-height: 28px; font-weight: 500; }
.dshpl-help-button { display: inline-flex; align-items: center; justify-content: center; width: 21px; height: 21px; padding: 0; border: 1px solid var(--dsw-alias-border-l2); border-radius: 50%; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 1; cursor: pointer; }
.dshpl-help-button:hover { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); }
.dshpl-help-text { padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base)); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
.dshpl-subtitle { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dshpl-group { display: flex; flex-direction: column; gap: 8px; min-width: 0; }
.dshpl-group-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.dshpl-group-title { margin: 0; font-size: 13px; line-height: 22px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.dshpl-caption { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshpl-section-intro { margin: 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshpl-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  padding: 14px 16px;
  border: 0.5px solid var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l1));
  border-radius: var(--dsw-radius-xl, 14px);
  background: var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1));
}
.dshpl-subcard { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 12px; border-radius: 10px; background: var(--dsw-alias-bg-base); }
.dshpl-grid2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; min-width: 0; }
.dshpl-grid3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 12px; min-width: 0; }
.dshpl-field { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.dshpl-label { font-size: 12px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.dshpl-hint { font-size: 12px; line-height: 1.5; color: var(--dsw-alias-label-secondary); }
.dshpl-input {
  width: 100%;
  min-width: 0;
  padding: 7px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font-family: inherit;
  font-size: 13px;
  line-height: 1.4;
  outline: none;
}
.dshpl-input::placeholder { color: var(--dsw-alias-label-secondary); opacity: 0.8; }
.dshpl-input:focus { border-color: var(--dsw-alias-brand-primary); box-shadow: 0 0 0 1px var(--dsw-alias-brand-primary); }
.dshpl-input:hover { border-color: var(--dsw-alias-label-secondary); }
.dshpl-mono, .dshpl-url, .dshpl-inbox-id { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.dshpl-check { display: flex; align-items: center; gap: 8px; min-height: 22px; cursor: pointer; font-size: 13px; }
.dshpl-check input { width: 15px; height: 15px; margin: 0; accent-color: var(--dsw-alias-brand-primary); cursor: pointer; flex: none; }
.dshpl-warning {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-2, var(--dsw-alias-bg-base));
  color: var(--dsw-alias-state-warn-primary);
  font-size: 12px;
  line-height: 1.5;
  overflow-wrap: anywhere;
}
.dshpl-guide {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border: 0.5px solid var(--dsw-alias-border-l1);
  border-radius: var(--dsw-radius-xl, 14px);
  background: var(--dsw-alias-bg-layer-1);
}
.dshpl-guide-title { font-size: 12px; font-weight: 600; }
.dshpl-guide-list { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 3px; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshpl-template-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
.dshpl-template {
  display: inline-flex;
  align-items: baseline;
  gap: 6px;
  padding: 5px 10px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  cursor: pointer;
}
.dshpl-template:hover { border-color: var(--dsw-alias-brand-primary); }
.dshpl-template[aria-pressed="true"] { border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-brand-primary); font-weight: 600; }
.dshpl-template-hint { color: var(--dsw-alias-label-secondary); font-size: 11px; font-weight: 400; }
.dshpl-template-row > .dshpl-hint { flex-basis: 100%; }
.dshpl-summary { display: flex; flex-wrap: wrap; gap: 8px 20px; }
.dshpl-kv { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.dshpl-kv-label { color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 1.4; }
.dshpl-kv-value { font-size: 13px; overflow-wrap: anywhere; }
.dshpl-muted { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshpl-inbox { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-top: 10px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-inbox-copy { display: flex; flex-direction: column; gap: 3px; min-width: 0; flex: 1; }
.dshpl-inbox-title { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 12px; }
.dshpl-inbox-title code { font-size: 12px; }
.dshpl-inbox-id { font-size: 11px; overflow-wrap: anywhere; }
.dshpl-status-list { display: flex; flex-direction: column; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-status-row { display: flex; flex-direction: column; gap: 4px; padding: 10px 0 2px; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-status-row:last-child { border-bottom: none; padding-bottom: 0; }
.dshpl-status-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.dshpl-status-name { font-size: 13px; }
.dshpl-status-meta { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.dshpl-url { color: var(--dsw-alias-label-secondary); font-size: 11px; overflow-wrap: anywhere; }
.dshpl-queued { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshpl-badge { display: inline-flex; align-items: center; gap: 5px; padding: 1px 8px; border: 1px solid currentColor; border-radius: 999px; font-size: 11px; line-height: 1.6; }
.dshpl-badge::before { content: ''; width: 5px; height: 5px; border-radius: 50%; background: currentColor; }
.dshpl-badge-online { color: var(--dsw-alias-state-success-primary); }
.dshpl-badge-offline { color: var(--dsw-alias-state-error-primary); }
.dshpl-badge-pull_only, .dshpl-badge-not_probed { color: var(--dsw-alias-label-secondary); }
.dshpl-error-text { color: var(--dsw-alias-state-error-primary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; white-space: pre-wrap; }
.dshpl-empty { color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshpl-empty.dshpl-card { padding: 14px 16px; }
.dshpl-main-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }
.dshpl-name-editor { display: flex; flex-direction: column; gap: 6px; flex: 1 1 320px; min-width: 0; }
.dshpl-name-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.dshpl-name-input { flex: 1 1 190px; width: auto; min-width: 150px; }
.dshpl-main-advanced { margin-top: 4px; padding-top: 10px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-main-advanced > summary { cursor: pointer; font-size: 13px; font-weight: 600; line-height: 1.8; color: var(--dsw-alias-label-primary); }
.dshpl-main-advanced > summary:hover { color: var(--dsw-alias-brand-primary); }
.dshpl-advanced-intro { margin: 8px 0 0; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshpl-advanced-form { display: flex; flex-direction: column; gap: 20px; min-width: 0; margin-top: 14px; }
.dshpl-lan-toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.dshpl-lan-toolbar > .dshpl-hint { flex: 1; min-width: 180px; }
.dshpl-lan-block { display: flex; flex-direction: column; gap: 8px; padding-top: 10px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-lan-block-title { font-size: 12px; font-weight: 600; }
.dshpl-lan-node, .dshpl-lan-request {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--dsw-alias-bg-base);
}
.dshpl-lan-request { flex-direction: column; align-items: stretch; }
.dshpl-lan-request-head { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; }
.dshpl-lan-node-info { display: flex; flex-direction: column; gap: 2px; min-width: 0; flex: 1; }
.dshpl-paired-node { align-items: flex-start; }
.dshpl-paired-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.dshpl-paired-name { font-size: 13px; }
.dshpl-transport { font-size: 11px; line-height: 1.6; color: var(--dsw-alias-label-secondary); padding: 1px 7px; border: 0.5px solid var(--dsw-alias-border-l2); border-radius: 999px; white-space: nowrap; }
.dshpl-relay-entry { display: flex; flex-direction: column; gap: 6px; padding: 8px 10px; border-radius: 8px; background: var(--dsw-alias-bg-base); }
.dshpl-relay-entry-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.dshpl-relay-url { font-size: 12px; overflow-wrap: anywhere; }
.dshpl-wifi-head { display: flex; align-items: center; gap: 12px; }
.dshpl-top-card { gap: 14px; }
.dshpl-top-name { display: flex; flex-direction: column; gap: 5px; }
.dshpl-top-name .dshpl-name-editor { flex: none; }
.dshpl-top-card .dshpl-wifi-head { padding-top: 12px; border-top: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-saved-row { display: flex; align-items: center; margin-top: -6px; }
.dshpl-saved-state { display: inline-flex; align-items: center; gap: 5px; font-size: 12px; line-height: 1.5; }
.dshpl-saved-ok { color: var(--dsw-alias-state-success-primary); }
.dshpl-saved-unsaved { color: var(--dsw-alias-state-warn-primary); }
.dshpl-saved-dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.dshpl-saved-offline-note { padding-top: 8px; }
.dshpl-group-action { margin-left: auto; }
.dshpl-wifi-icon { display: flex; align-items: center; justify-content: center; flex: none; width: 42px; height: 42px; border-radius: 12px; color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-base); border: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-wifi-info { display: flex; flex-direction: column; gap: 2px; flex: 1; min-width: 0; }
.dshpl-wifi-title { font-size: 15px; line-height: 1.4; font-weight: 600; }
.dshpl-switch { position: relative; display: inline-flex; flex: none; width: 42px; height: 24px; }
.dshpl-switch input { position: absolute; inset: 0; z-index: 1; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: pointer; }
.dshpl-switch-track { position: absolute; inset: 0; border-radius: 999px; background: var(--dsw-alias-border-l2); transition: background 0.15s ease; }
.dshpl-switch-track::after { content: ''; position: absolute; top: 3px; left: 3px; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2); transition: transform 0.15s ease; }
.dshpl-switch input:checked + .dshpl-switch-track { background: var(--dsw-alias-state-success-primary); }
.dshpl-switch input:checked + .dshpl-switch-track::after { transform: translateX(18px); }
.dshpl-switch input:focus-visible + .dshpl-switch-track { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.dshpl-switch input:disabled { cursor: not-allowed; }
.dshpl-switch input:disabled + .dshpl-switch-track { opacity: 0.55; }
.dshpl-net-list { gap: 0; }
.dshpl-net-row { display: flex; flex-direction: column; gap: 8px; padding: 12px 0; border-bottom: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-net-row:first-child { padding-top: 2px; }
.dshpl-net-row:last-child { padding-bottom: 2px; border-bottom: none; }
.dshpl-net-head { display: flex; align-items: center; gap: 10px; }
.dshpl-net-icon { display: flex; align-items: center; justify-content: center; flex: none; width: 34px; height: 34px; border-radius: 10px; color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-base); border: 0.5px solid var(--dsw-alias-border-l2); }
.dshpl-net-main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.dshpl-net-title-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dshpl-net-name { font-size: 13px; line-height: 1.5; overflow-wrap: anywhere; }
.dshpl-net-sub { color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; }
.dshpl-net-check { display: inline-flex; flex: none; color: var(--dsw-alias-state-success-primary); }
.dshpl-net-devices { display: flex; flex-direction: column; gap: 6px; margin-left: 44px; padding: 8px 10px; border-left: 2px solid var(--dsw-alias-border-l2); border-radius: 0 8px 8px 0; background: var(--dsw-alias-bg-base); }
.dshpl-net-device { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.dshpl-tree-branch { flex: none; color: var(--dsw-alias-label-secondary); font-size: 12px; }
.dshpl-net-device-name { flex: 1; min-width: 80px; font-size: 12px; }
.dshpl-net-actions { display: flex; gap: 8px; flex-wrap: wrap; margin-left: 44px; }
.dshpl-lan-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.dshpl-peer-list { display: flex; flex-direction: column; gap: 10px; }
.dshpl-peer-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.dshpl-peer-title { font-size: 13px; font-weight: 600; }
.dshpl-link-danger { padding: 2px 0; border: none; background: transparent; color: var(--dsw-alias-state-error-primary); font: inherit; font-size: 12px; cursor: pointer; }
.dshpl-link-danger:hover { text-decoration: underline; }
.dshpl-token-row { display: flex; align-items: stretch; gap: 8px; }
.dshpl-token-row .dshpl-input { flex: 1; min-width: 0; }
.dshpl-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 30px;
  padding: 5px 12px;
  border: 1px solid var(--dsw-alias-border-l2);
  border-radius: 8px;
  background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12px;
  line-height: 1.4;
  cursor: pointer;
  white-space: nowrap;
}
.dshpl-btn:hover { border-color: var(--dsw-alias-brand-primary); }
.dshpl-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.dshpl-btn:focus-visible, .dshpl-template:focus-visible, .dshpl-link-danger:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.dshpl-btn-primary { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-brand-primary); color: #fff; font-weight: 600; }
.dshpl-btn-primary:hover { filter: brightness(1.06); }
.dshpl-btn-small { padding: 4px 9px; min-height: 30px; flex: none; }
.dshpl-btn-dashed { border-style: dashed; align-self: flex-start; background: transparent; }
.dshpl-details { border: none; min-width: 0; }
.dshpl-details > summary { cursor: pointer; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.8; list-style-position: outside; }
.dshpl-details > summary:hover { color: var(--dsw-alias-label-primary); }
.dshpl-details-body { margin-top: 8px; }
.dshpl-details.dshpl-advanced > .dshpl-card { margin-top: 8px; }
.dshpl-advanced-summary { margin: 0; }
.dshpl-footer {
  position: sticky;
  bottom: 0;
  z-index: 2;
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 2px;
  padding: 10px 0 4px;
  border-top: 0.5px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2);
}
.dshpl-footer-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; }
.dshpl-footer-state { display: flex; flex-direction: column; gap: 2px; min-width: 160px; flex: 1; }
.dshpl-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
.dshpl-dirty { color: var(--dsw-alias-state-warn-primary); font-size: 12px; font-weight: 500; }
.dshpl-notice { padding: 8px 10px; border-radius: 8px; font-size: 12px; line-height: 1.5; overflow-wrap: anywhere; white-space: pre-wrap; max-height: 140px; overflow: auto; }
.dshpl-notice-success { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-state-success-primary); border: 0.5px solid var(--dsw-alias-state-success-primary); }
.dshpl-notice-error { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-state-error-primary); border: 0.5px solid var(--dsw-alias-state-error-primary); }
.dshpl-notice-info { background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); border: 0.5px solid var(--dsw-alias-border-l1); }
.dshpl-loading { display: flex; align-items: center; justify-content: center; gap: 8px; min-height: 180px; color: var(--dsw-alias-label-secondary); font-size: 13px; }
.dshpl-spinner { width: 14px; height: 14px; border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); border-radius: 50%; animation: dshpl-spin 0.8s linear infinite; }
@keyframes dshpl-spin { to { transform: rotate(360deg); } }
@media (max-width: 560px) {
  .dshpl-grid2, .dshpl-grid3 { grid-template-columns: 1fr; }
  .dshpl-token-row { flex-wrap: wrap; }
  .dshpl-token-row .dshpl-input { flex-basis: 100%; }
  .dshpl-footer-row { align-items: stretch; }
  .dshpl-actions { justify-content: flex-start; }
}
@media (prefers-reduced-motion: reduce) {
  .dshpl-spinner { animation: none; }
}
`

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'dsh-peer-link: settings locale')
        ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'dsh-peer-link',
          order: 80,
          label: () => t('nav'),
          locale: NS,
        }, PeerLinkSettingsPage))
        ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
          name: 'settings.section.icon',
          id: 'dsh-peer-link',
        }, PeerLinkIcon))
      },
    }
  },
})
