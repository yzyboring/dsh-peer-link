# DSH Peer Link — Bidirectional node messaging for two DSH instances

[中文](README.md) | English

Repository: <https://github.com/yzyboring/dsh-peer-link> · License: MIT · GitHub topic: `dsh-plugin`

**DSH Peer Link** (`dsh-peer-link`) is a zero-dependency DeepSeek Harness (DSH) Host plugin that creates a shared-token bidirectional message bridge between two DSH nodes. It exposes three Agent tools and delivers incoming messages into a dedicated inbox session.

## What it does

- Each DSH node configures a node name (`name`) and a shared token (`token`); configure `listen` and peer `url` entries for your topology.
- **Direct LAN**: when both nodes can reach the other's listener, messages use direct bidirectional POST requests with low latency.
- **Only one node publicly reachable**: the public node listens and stores messages waiting for delivery, while the private node sets `pollIntervalMs` and polls the public node. The private side needs neither a public IP nor an inbound port; both directions work.
- Agents use three tools:
  - `peer_status`: inspect this node and every peer, and probe directly reachable peers.
  - `peer_inbox`: create or locate this node's dedicated inbox session.
  - `peer_send`: send a text message to a configured peer.
- Incoming messages are written to an ordinary DSH Session titled `DSH Peer Inbox · <local node name>` and wake its Agent. The inbox session is created on first use and can be opened from the normal session list in Web/Desktop.

> Important: a successful `peer_send` receipt only means the remote inbox accepted or queued the message; it does **not** mean the remote Agent has replied. The peer Agent can reply with the same `peer_send` tool, which in turn wakes this node's inbox Agent as a new input.

## Install and configure

This repository is a DSH bundle (package `dsh-peer-link`, display name **DSH Peer Link**). In DSH's **Plugins** page, use **Add plugin** to add this directory, or call `plugin_manager`'s `install_bundle` with this directory's absolute path. You can also clone the public repository first:

```powershell
git clone https://github.com/yzyboring/dsh-peer-link.git
```

By default the plugin binds no port and has no peers.

Configuration lives in the current profile's `cordis.patch.yml`: find or add a row with `id: dsh-peer-link` and **replace its complete `config`**. If a row with that id already exists, edit it rather than adding another one. All fields are strictly validated; an unknown field or invalid value prevents the plugin from loading and reports a clear error.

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
- This plugin does not perform NAT traversal and does not include a standalone relay server. If both ends are behind NAT and neither is publicly reachable, expose one end through Tailscale, FRP, Cloudflare Tunnel, or a similar tunnel first, then use that address with this topology. The address may include a port or domain; `url` still allows only an `http(s)://origin` with no path prefix.

### Configuration reference

| Field | Default | Description |
|---|---|---|
| `name` | Required | This node's name; at most 48 characters and 48 UTF-8 bytes, allowing only letters, numbers, combining marks, `.`, `_`, and `-`; no whitespace or invisible characters. A peer's `peers[].name` must match it. |
| `listen` | `null` | `null` or `{ host, port, tls?: { certFile, keyFile } }`. `host: 0.0.0.0` binds all interfaces; `port` is 1–65535. `tls` requires PEM certificate and private-key files. |
| `peers` | `[]` | Peer list. Each entry is `{ name, token, url?, caFile? }`: `name` follows the same naming rules as above; an omitted or null `url` makes the peer pull-only; `caFile` verifies a custom HTTPS CA. |
| `pollIntervalMs` | `0` | 0 disables polling. A positive value polls every peer with a `url` for pending messages and acknowledges them. Minimum 250, maximum 60000. |
| `inboxSessionId` | Unset | Explicitly binds this node's inbox to a Session ID; when set, title lookup and auto-creation are skipped. Use it to pin an existing session or when automatic lookup fails. |
| `maxMessageBytes` | `16384` | UTF-8 byte limit for one message body, at most 65536. Both sender and receiver enforce it; the HTTP request-body budget allows for worst-case JSON escaping. |
| `requestTimeoutMs` | `10000` | Outbound HTTP(S) request timeout; 1000–60000. Status probes use a shorter timeout capped at 3000 ms. |
| `rateLimitPerMinute` | `60` | Message delivery requests allowed per authenticated peer per minute; 1–600. Requests are counted before parsing/validation, so malformed, oversized, duplicate, or conflicting POSTs also consume quota; exceeding the limit returns 429 with a retry delay. |

Notes:

- `peers[].url` accepts only an `http://` or `https://` origin (no username/password, path, query, or fragment).
- `token` must contain at least 16 visible ASCII characters; different peers cannot share one token.
- Cordis strictly validates the configuration; unknown fields, a missing `name`, invalid URLs, duplicate names/tokens, and similar mistakes prevent the plugin from loading with a clear error.
- After configuration changes, DSH reloads this plugin. Pending messages are held in memory and are lost on reload or restart; make sure no unacknowledged queue remains before changing config.
- The inbox is discovered by **exact title** `DSH Peer Inbox · <name>`. Changing `name` creates a new inbox under the new title on next use; the old inbox is not migrated or deleted.
- Automatic discovery skips archived inboxes with the same title, so archiving the inbox and then receiving a message may create a new same-titled session. To pause receiving, disable the plugin, remove `peers`, or disable the corresponding pushes. If you pinned `inboxSessionId`, an archived target produces an error asking you to unarchive it.
- With both `listen: null` and `pollIntervalMs: 0`, the node can neither accept direct pushes nor poll; the log warns `cannot receive messages`. This configuration is usable for send-only nodes, but peers cannot deliver messages to this node.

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

- Apart from necessary error responses, every endpoint requires `Authorization: Bearer <token>`; tokens are compared in constant time using SHA-256 digests.
- The `peers` entry matching the token determines the authenticated sender identity; `from` in the body must equal that name or the request gets 403. Forged senders and another peer's token do not work.
- Only fixed endpoints are exposed: `GET /dsh-peer-link/v1/info`, `POST /dsh-peer-link/v1/messages`, `GET /dsh-peer-link/v1/pending`, and `POST /dsh-peer-link/v1/ack`. The plugin exposes no DSH Web management port, file access, or general proxy capability.
- Message text is limited to 16 KiB by default, with a hard HTTP request-body limit; each peer may send 60 messages per minute by default; outbound requests time out; peer message IDs use a bounded deduplication cache (512 per node), so duplicate IDs are delivered once and a reused ID with different text returns 409.
- **Receiving a message actually wakes the local Agent and consumes model tokens**; the inbox uses the local default Agent preset and permissions (the same default permissions as a new session opened by the user). Remote content enters that session as a user-role message, so pair only with trusted DSH nodes and protect tokens. Do not grant excessive permissions to a session used for untrusted semantics. If a token is suspected compromised, change the token on both sides and reload the plugin; consider also changing `name`/ports/firewall rules.
- **Automatic reply loops**: both nodes may call `peer_send` after receiving a message, repeatedly waking each other and consuming tokens. The relay notice and tool descriptions ask for substantive replies only and forbid acknowledgement-only replies. A model may still ignore that; when running unattended, pair carefully and remove the peer/disable the plugin or restrict inbox-session permissions if needed. The plugin has no built-in hop limit.
- **Data flow**: message bodies are stored in the inbox session log and sent to the model provider used by that session. TLS between the DSH nodes protects only node-to-node transport; it does not change how the model provider handles data.
- Public networks require HTTPS or a trusted tunnel; plaintext HTTP exposes tokens and messages on the wire. When the listener binds beyond loopback without TLS, the plugin logs a cleartext warning.
- The pending queue and deduplication cache are in memory; process restart loses unacknowledged queued messages. If B received a message but has not acknowledged it, the next poll resends it; B's deduplication cache prevents common duplicates, but that record is also cleared on restart.
- No attachments/files, rich text, multi-peer broadcast, NAT traversal, built-in public relay, or durable offline queue. An outbox with more than 256 unacknowledged messages rejects new messages (`outbox_full`) to bound memory.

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
npm test        # config, inbox, transport, pull queue, tools, TLS tests
```

Test coverage includes:

- config validation and standard-schema error structure (including rejection of the unreplaced example token placeholder);
- inbox auto-creation, title discovery, explicit IDs, archive/failure errors;
- two-node bidirectional direct messaging, auth/sender validation, content type, message size, rate limiting, deduplication/conflicts, and caller idempotency-key retries;
- pull queue with one-way reachability (private node has no listener), ack cleanup, bidirectional exchange, multi-page pulls beyond one response budget, maximum-size messages, and rejected-message cleanup (including a batch of 256 long IDs);
- maximum-length text with JSON escaping, name constraints, and HTTPS cancellation signals;
- clearing a previous error after recovery, polling status fields;
- TLS (self-signed CA + `caFile` verification) and rejection without the CA;
- argument validation and signal/caller identity forwarding for all three tools.

Source layout:

| File | Role |
|---|---|
| `index.js` | Cordis plugin entry; wires config, inbox, listener service, and tools. |
| `lib/config.js` | Config defaults, strict validation, Standard Schema adapter, inbox-title rules. |
| `lib/transport.js` | Authenticated HTTP(S) listener routes, limits, rate limiting, deduplication, and outbound client. |
| `lib/inbox.js` | Discovery/creation/waking of the dedicated inbox Session via `ctx.sessionController`. |
| `lib/peer-link.js` | Runtime for sending, pull polling, pending outbox, and status. |
| `lib/tools.js` | DSH tool definitions for `peer_status`, `peer_inbox`, and `peer_send`. |
| `lib/protocol.js` | Message format, source tagging, freezing, and deduplication helpers. |
| `lib/security.js` | Bearer parsing and constant-time token comparison. |
| `cordis.patch.yml` | Default bundle row (no listener, no peers). |
| `locale/*.json`, `icon.svg` | Plugin Manager display resources. |

Compatibility: `engines.dsh` is `^0.3.0-rc.2` (implemented and verified against the Host/Service APIs of the running DSH `0.3.0-rc.2`).

## License

MIT; see [LICENSE](LICENSE).
