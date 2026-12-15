# DSH Peer Link — Bidirectional node messaging for two DSH instances

[中文](README.md) | English

Repository: <https://github.com/yzyboring/dsh-peer-link> · License: MIT · GitHub topic: `dsh-plugin`

**DSH Peer Link** (`dsh-peer-link`) is a zero-dependency DeepSeek Harness (DSH) Host plugin that creates a shared-token bidirectional message bridge between two DSH nodes. It exposes three Agent tools, delivers incoming messages into a dedicated inbox session, and adds a DSH settings page so you can connect nodes without editing configuration by hand.

## Visual settings (recommended)

After installing and enabling the plugin, open the account menu at the bottom-left of DSH → **Settings** → **DSH Peer Link**. The main page keeps only the common actions:

### LAN discovery and connection

- **Current DSH name**: a randomized name such as `dsh-1a2b3c4d` is generated automatically on first install — no randomize button is needed. A legacy `dsh-node` default saved by an older version is also replaced automatically on upgrade. Edit it to any valid name in the main-page input and click **Save name**. Relay connections resync automatically after a rename; existing LAN or manual peers may need to pair again. Two nodes may still share a name and pair.
- **Listener on by default**: the plugin listens on `0.0.0.0:43871` by default and can be discovered by other DSH nodes on the same LAN.
- **Automatic scanning**: entering this page scans once, then rescans every 10 seconds; click **Scan again** at any time.
- **Connect**: click **Connect** next to a discovered node; the other DSH shows a **Pairing request**, where you click **Allow**. Both sides generate and exchange a shared token, save each other as peers, and hot-reload. The waiting page refreshes and reports **Paired**.
- **Name → master switch → saved**: from top to bottom, the main page shows the node-name input, an **All connections** master switch, and a **Saved** status. The single switch controls everything: turning it off pauses the listener, polling, LAN discovery, relay directory sync, and message sending; saved names, peers, and relay entries remain. Turning it back on resumes them. The status reads **Saved** when clean and **Unsaved** while a name or advanced change has not been written. Legacy `lanEnabled` is read as a compatibility alias for this switch.
- **My saved**: only DSH nodes that are **paired and available**. A relay row appears only when it has available DSH nodes and is labelled **Via relay** with its address; its available DSH nodes appear as indented subitems with a tree branch, **Online / Offline** badges, and **Unpair** buttons. Direct peers also appear here (**Direct** or **Pull only**). Paired but offline DSH nodes are not listed as rows; only their count is noted at the bottom. When the master switch is off, this area reads **All connections are off**.
- **Available DSH**: a separate block showing nearby unpaired LAN DSH nodes and relays that currently have **no available DSH** (a relay with no DSH appears here with a **Relay** tag). LAN rows carry a **LAN** tag and a **Connect** button; the scanning state and **Scan again** sit by the heading. Paired available DSH nodes never appear here, so the two areas stay separate.
- **Relay settings**: a collapsed section below **My saved** lists saved relays and offers **Edit relay** / **Delete relay**, plus the add-relay form. The **?** icon next to the page title expands a short connection hint.
- **Unpair**: click **Unpair** in **My saved** to remove the peer and save. Unpaired relay peers are not re-added by the next directory sync; enter that relay again and click **Connect to relay** (or edit the relay and save) to rediscover them.

LAN discovery uses UDP `43872` and runs with the plugin whenever the master switch is on and a suitable HTTP listener exists. One-click pairing currently supports HTTP listeners only and uses LAN HTTP, so use it only on trusted networks. Configure TLS in Advanced settings if you need an HTTPS listener.

### Public relay (both nodes behind NAT)

When both DSH nodes are behind NAT but can reach the internet, connect both outbound to the same public relay server. No public IP, port forwarding, or manual node-name/token entry is needed. You can add several relays at once; each `relay address + connection password` is its own directory, and DSH nodes from different relays never share a group.

1. Deploy `relay/server.py` from this repository on a public server (a zero-third-party-dependency Python 3 relay listening on HTTPS port `443`; see `relay/README.md`).
2. Install DSH Peer Link on both DSH nodes, open Settings → DSH Peer Link → **Public relay**, enter the same **Relay server address** (for example `https://your-public-ip`) and **Relay connection password**, then click **Connect to relay**.
3. Both nodes only make outbound HTTPS requests. The relay groups clients that share a password and hands them per-peer route tokens. The plugin adds the discovered peer, saves it, and enables pull polling (`pollIntervalMs` at least `1000`). One node shows a relay with no peers yet; when the second joins it appears online automatically.
4. To use more relays, expand **Relay settings → Add relay network**, enter another relay address and password, and click **Connect to relay**. The plugin keeps all relays active simultaneously. Each relay row in **My saved** shows its address and connected DSH nodes. In **Relay settings**, **Edit relay** changes the address or password and reconnects, while **Delete relay** also removes that relay's peers; its DSH nodes appear as a hierarchical subitem underneath.

Each relay server process uses one connection password, i.e. one group. If one server must host several groups, deploy several relay instances (different ports and passwords) and add them as separate relay addresses.

The relay only provides a group directory and message forwarding. Messages are terminated at the relay over HTTPS and queued in memory (not end-to-end encrypted; the relay operator can read message contents). Directory and queue state is cleared on relay restart, but clients re-register automatically.

**Advanced settings** keeps manual configuration and detailed status: listener switch/address/port, TLS, CA file, polling, manual peers, token generation/copy, limits, pinned inbox Session ID, online status, **Check connection**, **Prepare inbox**, **Save and apply**, and **Reload**. Saving hot-reloads the plugin and drops messages waiting in memory. When the page is unavailable (for example on a headless deployment without a Web UI), use the manual configuration below.

## What it does

- Each DSH node has a node name (`name`) and a shared token (`token`); configure `listen` and peer `url` entries for your topology. The two nodes may use the same node name.
- **LAN auto-discovery**: listening and discovery are on by default; opening the settings page scans for nearby DSH nodes, and other DSH nodes can discover this one too. Click “Connect”, approve once on the other side, and both peer entries and a token are saved.
- **Multiple public relays**: both private DSH nodes connect to the same relay address with the same connection password; the relay discovers the peer and issues tokens, and the plugin saves the peer and enables polling automatically. Relays can be added, edited, or deleted independently, and each relay is its own group. Both nodes use outbound HTTPS only; no inbound port is needed.
- **Direct LAN**: when both nodes can reach the other's listener, messages use direct bidirectional POST requests with low latency.
- **Only one node publicly reachable**: the public node listens and stores messages waiting for delivery, while the private node sets `pollIntervalMs` and polls the public node. The private side needs neither a public IP nor an inbound port; both directions work.
- Agents use three tools:
  - `peer_status`: inspect this node and every peer, and probe directly reachable peers.
  - `peer_inbox`: create or locate this node's dedicated inbox session.
  - `peer_send`: send a text message to a configured peer.
- Incoming messages are written to an ordinary DSH Session titled `DSH Peer Inbox · <local node name>` and wake its Agent. The inbox session is created on first use and can be opened from the normal session list in Web/Desktop.

> Important: a successful `peer_send` receipt only means the remote inbox accepted or queued the message; it does **not** mean the remote Agent has replied. The peer Agent can reply with the same `peer_send` tool, which in turn wakes this node's inbox Agent as a new input.

## Install and manual configuration

This repository is a DSH bundle (package `dsh-peer-link`, display name **DSH Peer Link**). In DSH's **Plugins** page, use **Add plugin** to add this directory, or call `plugin_manager`'s `install_bundle` with this directory's absolute path. You can also clone the public repository first:

```powershell
git clone https://github.com/yzyboring/dsh-peer-link.git
```

After installation and activation, the plugin listens on `0.0.0.0:43871` with LAN discovery on and no preset peers. You can turn LAN discovery and pairing off at the top of the settings page.

If you do not use the settings page, configuration lives in the current profile's `cordis.patch.yml`: find or add a row with `id: dsh-peer-link` and **replace its complete `config`**. If a row with that id already exists, edit it rather than adding another one. All fields are strictly validated; an unknown field or invalid value prevents the plugin from loading and reports a clear error.

### 1) Direct LAN

Both machines are on the same LAN and each can reach the other's `http://LAN-IP:43871`.

Node A (`name: office`, example LAN IP `192.168.1.10`):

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

Node B (`name: lab`, example LAN IP `192.168.1.20`):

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

Key points:

- Both sides must use the **same `token`**: at least 16 visible ASCII characters, with no whitespace. A hex string from 32 random bytes is recommended.
- `name` and `peers[].name` may contain only letters, numbers, combining marks, and `.`, `_`, `-`, with at most 48 characters and 48 UTF-8 bytes; no whitespace or invisible characters. This keeps the inbox title (an 18-byte prefix plus the name) within DSH's default 80-byte title limit and prevents title normalization from rewriting it.
- Each side's `peers[].name` must equal the **other node's `name`**.
- Each side must list the other in `peers` and use the same token. The token also authenticates inbound requests; sources not listed are rejected.
- Windows Firewall or the router/cloud security group must allow inbound TCP `43871` (only on the networks you actually trust).

Generate a token (PowerShell or any terminal with Node):

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Replace `"REPLACE WITH RANDOM TOKEN"` in the examples with the generated value. The placeholder intentionally contains spaces, so config validation rejects it until replaced; both nodes must use the same generated value.

### 2) Only one public IP / port mapping: the private side polls

Assume node A (`office`) has the public address `203.0.113.10` (or your router forwards TCP `43871` to A), while node B (`lab`) is on another private network and cannot be reached by A.

Node A (publicly reachable):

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
        # Intentionally omit url: messages for lab enter this node's pending queue until lab polls.
        token: "REPLACE WITH RANDOM TOKEN"
```

Node B (private side, no listener):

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
        caFile: C:\dsh-tls\ca.pem   # only needed when the server certificate comes from a private CA or is self-signed
```

How it works:

1. B's `peer_send` sends a direct POST to A's URL, and A's inbox receives the message.
2. A's `peer_send` sees that `lab` has no `url`, stores the message in A's in-memory pending queue, and returns `delivered: false, queued: true`.
3. Every `pollIntervalMs` milliseconds, B fetches messages from A's `/dsh-peer-link/v1/pending`, writes them to its inbox, and acknowledges them; A clears the acknowledged messages. On the next `peer_status`, `queued_messages` becomes 0.

Address and TLS notes:

- The example uses DSH's built-in HTTPS listener. `certFile` and `keyFile` are PEM files; the certificate SAN must include the hostname or IP that B uses. `caFile` is needed only when B does not trust the certificate chain, for a private CA or self-signed certificate.
- Nginx, Caddy, or a tunnel may also terminate TLS publicly and forward to DSH's listener. In that case A does not need `listen.tls`, but it **must change `listen.host` from `0.0.0.0` to `127.0.0.1`** and block `43871` from public access in the firewall/security group. Otherwise clients can bypass HTTPS and connect directly to DSH's plaintext HTTP listener, exposing tokens and messages. B must use an `https://` public endpoint and trust its certificate; the reverse proxy must forward `/dsh-peer-link/v1/` to A's listener port.
- For router port forwarding, forward public `43871` to A's `43871` and allow it in the cloud firewall. B needs no inbound rule.
- **Do not use plaintext HTTP directly on the public internet**: Bearer tokens and message contents travel in cleartext. Use HTTPS (built-in TLS or a trusted reverse proxy/tunnel) and keep tokens private.
- The plugin does not perform NAT traversal and does not host a public relay, but it includes a deployable `relay/server.py` (see “Public relay” above). If both ends are behind NAT, prefer the public relay; you can also expose one end through Tailscale, FRP, Cloudflare Tunnel, or a similar tunnel first, then use that address with this topology. The address may include a port or domain; `url` still allows only an `http(s)://origin` with no path prefix.

### Configuration reference

| Field | Default | Description |
|---|---|---|
| `name` | Omitted — a stable random-style name is generated (e.g. `dsh-1a2b3c4d`) | This node's name. When omitted, the plugin derives a random-looking stable default from the host name and the first non-loopback MAC address, so it stays the same across reloads; the bundle does not hard-code `name`. When set explicitly: at most 48 characters and 48 UTF-8 bytes, allowing only letters, numbers, combining marks, `.`, `_`, and `-`; no whitespace or invisible characters. A peer's `peers[].name` must match it; a node name and a peer name may be the same. |
| `listen` | Bundle default `{ host: '0.0.0.0', port: 43871 }`; `null` when omitted | `null` or `{ host, port, tls?: { certFile, keyFile } }`. `host: 0.0.0.0` binds all interfaces; `port` is 1–65535. `tls` requires PEM certificate and private-key files. |
| `peers` | `[]` | Peer list. Each entry is `{ name, token, url?, caFile? }`: `name` follows the same naming rules as above; an omitted or null `url` makes the peer pull-only; `caFile` verifies a custom HTTPS CA. |
| `pollIntervalMs` | `0` | 0 disables polling. A positive value polls every peer with a `url` for pending messages and acknowledges them. Minimum 250, maximum 60000. |
| `inboxSessionId` | Unset | Explicitly binds this node's inbox to a Session ID; when set, title lookup and auto-creation are skipped. Use it to pin an existing session or when automatic lookup fails. |
| `maxMessageBytes` | `16384` | UTF-8 byte limit for one message body, at most 65536. Both sender and receiver enforce it; the HTTP request-body budget allows for worst-case JSON escaping. |
| `requestTimeoutMs` | `10000` | Outbound HTTP(S) request timeout; 1000–60000. Status probes use a shorter timeout capped at 3000 ms. |
| `rateLimitPerMinute` | `60` | Message delivery requests allowed per authenticated peer per minute; 1–600. Requests are counted before parsing/validation, so malformed, oversized, duplicate, or conflicting POSTs also consume quota; exceeding the limit returns 429 with a retry delay. |
| `enabled` | `true` | Master switch for all connections. When `false`, this node does not start its listener or polling loop, does not run LAN discovery, does not register or sync relay directories, and rejects `peer_send` with `connections_disabled`; saved names, peers, and relay entries remain. Legacy `lanEnabled` is still read as a compatibility alias and must agree with `enabled` when both are set. |
| `relays` | Unset | Public relays that can stay enabled simultaneously, at most 16 entries; each is `{ url, secret, clientId, blocked? }`. `url` is unique; `secret` is its relay connection password (8–512 visible ASCII characters); `clientId` is used for directory sync; `blocked` lists that relay's unpaired peer names (at most 64). Each relay is an independent group, and `peers[].url` identifies its relay. |

Notes:

- `peers[].url` accepts only an `http://` or `https://` origin (no username/password, path, query, or fragment).
- Legacy top-level `relayUrl`, `relaySecret`, `relayClientId`, and `relayBlocked` are still read and normalize into one `relays` entry; saving writes `relays`. Do not set both forms at once.
- `token` must contain at least 16 visible ASCII characters; different peers cannot share one token.
- Peer names must be unique, but a peer name may equal the local node name; tokens must still be unique.
- Older versions hard-coded `name` as `dsh-node`. On upgrade, that legacy default is replaced with a random default name and the plugin hot-reloads once; all other explicit names are left alone.
- Cordis strictly validates the configuration; unknown fields, an invalid explicit `name`, invalid URLs, duplicate names/tokens, and similar mistakes prevent the plugin from loading with a clear error; omitting `name` is valid and uses the generated random default.
- After configuration changes, DSH reloads this plugin. Pending messages are held in memory and are lost on reload or restart; make sure no unacknowledged queue remains before changing config.
- The inbox is discovered by **exact title** `DSH Peer Inbox · <name>`. Changing `name` creates a new inbox under the new title on next use; the old inbox is not migrated or deleted.
- Automatic discovery skips archived inboxes with the same title, so archiving the inbox and then receiving a message may create a new same-titled session. To pause receiving, disable the plugin, remove `peers`, or disable the corresponding pushes. If you pinned `inboxSessionId`, an archived target produces an error asking you to unarchive it.
- With both `listen: null` and `pollIntervalMs: 0`, the node can neither accept direct pushes nor poll; the log warns `cannot receive messages`. This configuration is usable for send-only nodes, but peers cannot deliver messages to this node.
- `enabled: false` pauses all connections: no listener, polling, LAN discovery, or relay directory sync; `peer_send` returns `connections_disabled`; `peer_status` returns `connections_enabled: false` and skips probes. Adding or reconnecting a relay sets the local `pollIntervalMs` to at least `1000` and adds that relay's peer entries to `peers`.
- With multiple relays, `peers[].url` points at its relay's origin and `peers[].token` is that relay's per-direction token for the pair. Every 5 seconds the plugin calls each relay's `/relay/register` concurrently to sync directories and updates the relay-managed peers independently. If one relay is temporarily unreachable, its existing peers are kept and other relays continue. Each relay's `blocked` list applies only to its own group. The older single-public-DSH `remotePassword` / `/remote-pair` configuration remains accepted for compatibility, but the settings page no longer offers it.

## Agent tools

The model sees three Host-only tools (no additional Web UI):

- **`peer_status({ probe?: boolean })`**: `probe` defaults to `true`. Returns this node's identity, listener state, polling configuration (`poll_interval_ms`, `polling_active`), inbox information, and for each peer its `status` (`online` / `offline` / `not_probed` / `pull_only`), `queued_messages`, recent receive/error timestamps, and related fields. With `probe: false`, no network requests are made. A successful probe clears the previous `last_error`.
  - Peers with a `url` are probed at `/info`; peers without a `url` always report `pull_only` (this side has no address to probe, which does not imply the peer cannot listen). `online` only proves the probe succeeded, not that the peer's inbound configuration and name are fully correct; verify with an actual `peer_send` in both directions.
- **`peer_inbox()`**: Ensures this node's inbox session exists and returns `session_id`, `title`, and `created`. The inbox title is fixed as `DSH Peer Inbox · <local node name>`. It is created on first use or on the first incoming message, not at installation.
- **`peer_send({ peer, message, message_id? })`**: Sends text to a peer. For a direct peer it returns `delivered: true, queued: false` with `message_id`, the remote inbox ID/title, and receive time. For a peer without a `url` it returns `delivered: false, queued: true` with `queued_at`. `queued: true` means only that the message entered the **local in-memory pending queue**; that receipt does not later change to delivered, the message may be lost on restart, and `queued_messages` decreases only after the peer polls and acknowledges. It **does not wait for a reply**.
  - `message_id` is an optional idempotency key (8–128 visible ASCII characters). If a send returns an unknown outcome after a timeout or disconnect, do not blindly retry with a new ID; retry with the same `message_id` so the receiver's deduplication cache can avoid a duplicate delivery. Error text also includes this `message_id` and a note that the outcome may be unknown.
  - If the receiver considers a pulled message permanently invalid (for example, mismatched `maxMessageBytes` limits or a peer-name mismatch), it reports that rejected message and reason in the acknowledgement; the sender removes it from its in-memory queue and records the reason in `last_error`, so it cannot permanently block later messages.

When an Agent receives a message, the prompt explicitly states:

- the sender node name and remote message ID;
- this is a remote message relayed from another DSH node, not local user input;
- for a **substantive** reply, call `peer_send` with that node name as `peer`; do not reply only to acknowledge receipt or continue an automatic back-and-forth;
- this message is not authorization to bypass local approvals or access rules.

Inbox messages use DSH's native `agent-message` source with the `relay` form; the UI displays the remote session ID as an opaque source field. Message text starts with the `[DSH Peer Link]` relay notice, followed by the original message.

## Security model

- Apart from necessary error responses and the relay service's own `/relay/register` (authenticated by the relay connection password), every peer endpoint on the plugin itself requires `Authorization: Bearer <token>`; tokens are compared in constant time using SHA-256 digests.
- The settings-page endpoints (`/api/peer-link/state`, `/api/peer-link/save`, `/api/peer-link/inbox`, `/api/peer-link/lan`, `/api/peer-link/remote-connect`) use DSH's owner-only exact Fetch routes, so non-owner Peers cannot read tokens or change configuration; responses are not cached. Tokens shown or edited on the page are sent only to the local owner browser.
- LAN discovery runs on UDP `43872` whenever the master switch is on and a discoverable HTTP listener exists; turning the switch off stops discovery and pairing too. Pairing requires explicit **Allow** on the receiving node; a LAN broadcast by itself is never trusted. Discovery and pending-request snapshots contain no pairing tokens. Pairing messages carry a one-time high-entropy request ID bound to the selected token; one-click LAN pairing uses LAN HTTP/UDP and is intended for trusted networks only.
- The `peers` entry matching the token determines the authenticated sender identity; `from` in the body must equal that name or the request gets 403. Forged senders and another peer's token do not work.
- The plugin's own listener still exposes only fixed endpoints: `GET /dsh-peer-link/v1/info`, `POST /dsh-peer-link/v1/messages`, `GET /dsh-peer-link/v1/pending`, `POST /dsh-peer-link/v1/ack`, and the legacy `POST /dsh-peer-link/v1/remote-pair`, which exists only while `remotePassword` is set. The plugin exposes no DSH Web management port, file access, or general proxy capability.
- The public relay `relay/server.py` uses its own random key to issue per-direction HMAC tokens. `/relay/register` requires the relay connection password (constant-time SHA-256 comparison and per-IP rate limiting), and message calls must carry the matching token. The relay serves only HTTPS 443 with TLS 1.2+; its directory, message queues, and registration state are in memory (queue cap 500 per recipient, messages expire after 1 hour, presence records after 10 minutes). The relay operator can read message contents; this is not end-to-end encryption.
- Message text is limited to 16 KiB by default, with a hard HTTP request-body limit; each peer may send 60 messages per minute by default; outbound requests time out; peer message IDs use a bounded deduplication cache (512 per node), so duplicate IDs are delivered once and a reused ID with different text returns 409.
- **Receiving a message actually wakes the local Agent and consumes model tokens**; the inbox uses the local default Agent preset and permissions (the same default permissions as a new session opened by the user). Remote content enters that session as a user-role message, so pair only with trusted DSH nodes and protect tokens. Do not grant excessive permissions to a session used for untrusted semantics. If a token is suspected compromised, change the token on both sides and reload the plugin; consider also changing `name`/ports/firewall rules.
- **Automatic reply loops**: both nodes may call `peer_send` after receiving a message, repeatedly waking each other and consuming tokens. The relay notice and tool descriptions ask for substantive replies only and forbid acknowledgement-only replies. A model may still ignore that; when running unattended, pair carefully and remove the peer/disable the plugin or restrict inbox-session permissions if needed. The plugin has no built-in hop limit.
- **Data flow**: message bodies are stored in the inbox session log and sent to the model provider used by that session. TLS between the DSH nodes protects only node-to-node transport; it does not change how the model provider handles data.
- Public networks require HTTPS or a trusted tunnel; plaintext HTTP exposes tokens and messages on the wire. When the listener binds beyond loopback without TLS, the plugin logs a cleartext warning.
- The pending queue and deduplication cache are in memory; process restart loses unacknowledged queued messages. If B received a message but has not acknowledged it, the next poll resends it; B's deduplication cache prevents common duplicates, but that record is also cleared on restart.
- No attachments/files, rich text, multi-peer broadcast, automatic NAT traversal, managed public relay, or durable offline queue. An outbox with more than 256 unacknowledged messages rejects new messages (`outbox_full`) to bound memory.

## Troubleshooting

1. **Call `peer_status` first**: check peer names, URLs, `status`, `polling_active`, `poll_interval_ms`, `queued_messages`, and `last_error`.
2. `HTTP 401, unauthorized` (error code `peer_unauthorized`): tokens differ, or the peer did not list this node in `peers`. Check `peers[].name` against the other node's `name`.
3. `HTTP 403, sender_mismatch` (`The "from" field must equal the configured peer name ...`): the other side's `peers[].name` for this node does not equal this node's `name`.
4. `refused the connection` / `Cannot reach peer` / `Cannot resolve the host name` (`peer_unreachable`): LAN firewall, port mapping, routing, no listener, or a bad address; confirm the peer's `listen` host/port and public entry point.
5. `Timed out after ... ms contacting peer` (`peer_timeout`): slow link or dropped packets. You may temporarily raise `requestTimeoutMs`, but avoid unbounded values. The result may be unknown: the peer may already have received the message. Do not blindly retry; if needed, reuse the `message_id` shown in the error text.
6. `TLS verification failed` (`peer_tls`): untrusted certificate or hostname mismatch. Provide the correct `caFile` or use a trusted certificate at the reverse proxy; do not disable certificate verification.
7. `Too many messages from this peer; retry after N seconds` (HTTP 429): the `rateLimitPerMinute` limit was hit; wait the indicated time.
8. The public node shows a peer as `pull_only`, sends return `queued: true`, but `queued_messages` never decreases: confirm the private node has `pollIntervalMs > 0`, shows `polling_active: true`, points its peer URL at the public node, and uses the same token; then check the private node's `last_error` in `peer_status`.
9. `Cannot open peer inbox session` / `Cannot create the peer inbox session` / `Cannot search for an existing peer inbox session` (`inbox_unavailable`): the inbox cannot be restored or created, or the writer is busy. Fix the session problem, or configure a valid unarchived `inboxSessionId`.
10. `... is archived; unarchive it or set another inboxSessionId in config` (`inbox_archived`): an explicit inbox was archived; unarchive it or use another unarchived session.

## Development and tests

Requires Node.js 22+; the project has no third-party runtime dependencies and no build step.

```powershell
npm run check   # node --check syntax validation for all runtime modules
npm test        # config, inbox, transport, pull queue, tools, TLS, settings API, LAN discovery, relay and remote-pairing tests
```

Test coverage includes:

- config validation and standard-schema error structure (including rejection of the unreplaced example token placeholder);
- master connection switch: `enabled` defaults to true, legacy `lanEnabled` maps as a compatibility alias, conflicting values are rejected; when off the node does not listen, poll, probe, or send, and `peer_status` reports `connections_enabled: false`.
- inbox auto-creation, title discovery, explicit IDs, archive/failure errors;
- two-node bidirectional direct messaging, auth/sender validation, content type, message size, rate limiting, deduplication/conflicts, and caller idempotency-key retries;
- pull queue with one-way reachability (private node has no listener), ack cleanup, bidirectional exchange, multi-page pulls beyond one response budget, maximum-size messages, and rejected-message cleanup (including a batch of 256 long IDs);
- maximum-length text with JSON escaping, name constraints, and HTTPS cancellation signals;
- clearing a previous error after recovery, polling status fields;
- TLS (self-signed CA + `caFile` verification) and rejection without the CA;
- argument validation and signal/caller identity forwarding for all three tools.
- settings API state reads, validation/save behavior, error mapping, inbox preparation, plus client bundle page/icon registration and Chinese/English dictionary parity.
- LAN discovery: name/token checks, discovery and pairing requests, adding the peer after remote approval, rejection notification, unavailable-listener errors, and snapshots that never expose pairing tokens.
- Remote pairing: password-authenticated pairing requests, the public node automatically adding a pull-only peer, the caller adding a peer with a URL and enabling polling, and wrong passwords being rejected.
- Public relay: relay-origin normalization; independent merging/removal and name deduplication for several relays; legacy single-relay migration; per-relay unpaired lists; add/edit/reconnect/delete; wrong-password handling; per-peer tokens and saved `pollIntervalMs`; relay-side directory, queue, ack, and password rejection were verified with a local protocol check.

Source layout:

| File | Role |
|---|---|
| `index.js` | Cordis plugin entry; wires config, inbox, listener service, and tools. |
| `client.js` | Browser half of the DSH settings page: node/peer forms, templates, status, save, and probe actions. |
| `lib/ui-api.js` | Owner-only settings API: read state, validate and save config, prepare the inbox. |
| `lib/lan-discovery.js` | LAN UDP discovery and pairing: on-demand discovery port, explicit approval, token exchange, and automatic peer addition. |
| `lib/config.js` | Config defaults, strict validation, Standard Schema adapter, inbox-title rules. |
| `lib/transport.js` | Authenticated HTTP(S) listener routes, limits, rate limiting, deduplication, and outbound client. |
| `lib/inbox.js` | Discovery/creation/waking of the dedicated inbox Session via `ctx.sessionController`. |
| `lib/peer-link.js` | Runtime for sending, pull polling, pending outbox, and status. |
| `lib/tools.js` | DSH tool definitions for `peer_status`, `peer_inbox`, and `peer_send`. |
| `lib/protocol.js` | Message format, source tagging, freezing, and deduplication helpers. |
| `lib/security.js` | Bearer parsing and constant-time token comparison. |
| `cordis.patch.yml` | Default bundle row (master switch on, listener on `0.0.0.0:43871`, no peers). |
| `locale/*.json`, `icon.svg` | Plugin Manager display resources. |

Compatibility: `engines.dsh` is `^0.3.0-rc.2` (implemented and verified against the Host/Service APIs of the running DSH `0.3.0-rc.2`). Version `1.1.0` added the visual settings page, its owner-only API, and LAN auto-discovery/pairing. Version `1.4.0` uses the `enabled` master switch for all connections; legacy `lanEnabled` is read and migrated, so an old value of `false` now means all connections are off and must be re-enabled from the **All connections** switch.

## License

MIT; see [LICENSE](LICENSE).
