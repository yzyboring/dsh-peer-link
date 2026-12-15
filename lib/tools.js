import { PeerLinkError } from './errors.js'
import { isRecord } from './protocol.js'

/**
 * @param {unknown} raw - Tool arguments supplied by the registry.
 * @param {readonly string[]} allowed - Allowed top-level keys.
 * @param {string} toolName - Tool name for diagnostics.
 * @returns {Record<string, unknown>} Validated argument object.
 */
function readArgs(raw, allowed, toolName) {
  if (raw === undefined || raw === null) return {}
  if (!isRecord(raw)) throw new PeerLinkError(`${toolName} expects an object argument`, 'invalid_arguments')
  const unknown = Object.keys(raw).filter(key => !allowed.includes(key))
  if (unknown.length > 0) {
    throw new PeerLinkError(`${toolName} received unknown argument(s): ${unknown.join(', ')}`, 'invalid_arguments')
  }
  return raw
}

/**
 * @param {unknown} value - JSON value.
 * @returns {Array<{ type: 'text', text: string }>} Native tool content.
 */
function renderJson(_args, value) {
  return [{ type: 'text', text: JSON.stringify(value) }]
}

/** JSON schema for the `peer_status` result. */
const STATUS_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['node', 'protocol', 'connections_enabled', 'poll_interval_ms', 'polling_active', 'listen', 'inbox', 'peers'],
  properties: {
    node: { type: 'string' },
    protocol: { type: 'integer' },
    connections_enabled: { type: 'boolean' },
    poll_interval_ms: { type: 'integer' },
    polling_active: { type: 'boolean' },
    listen: {
      type: 'object',
      additionalProperties: false,
      required: ['enabled'],
      properties: {
        enabled: { type: 'boolean' },
        host: { type: 'string' },
        port: { type: 'integer' },
        tls: { type: 'boolean' },
      },
    },
    inbox: {
      type: 'object',
      additionalProperties: false,
      required: ['session_id', 'title'],
      properties: {
        session_id: { oneOf: [{ type: 'string' }, { type: 'null' }] },
        title: { type: 'string' },
      },
    },
    peers: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['name', 'status'],
        properties: {
          name: { type: 'string' },
          url: { type: 'string' },
          status: { type: 'string', enum: ['online', 'offline', 'not_probed', 'pull_only'] },
          queued_messages: { type: 'integer' },
          remote_node_name: { type: 'string' },
          remote_inbox_title: { type: 'string' },
          remote_inbox_session_id: { type: 'string' },
          error: { type: 'string' },
          last_inbound_at: { type: 'number' },
          last_outbound_at: { type: 'number' },
          last_error: { type: 'string' },
        },
      },
    },
  },
}

/** JSON schema for the `peer_inbox` result. */
const INBOX_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['session_id', 'title', 'created'],
  properties: {
    session_id: { type: 'string' },
    title: { type: 'string' },
    created: { type: 'boolean' },
  },
}

/** JSON schema for the `peer_send` result. */
const SEND_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['delivered', 'queued', 'message_id', 'peer'],
  properties: {
    delivered: { type: 'boolean' },
    queued: { type: 'boolean' },
    message_id: { type: 'string' },
    peer: { type: 'string' },
    inbox_session_id: { type: 'string' },
    inbox_title: { type: 'string' },
    received_at: { type: 'number' },
    duplicate: { type: 'boolean' },
    queued_at: { type: 'number' },
  },
}

/**
 * Build the three model-facing tools over a peer-link runtime.
 * @param {{ link: import('./peer-link.js').PeerLink }} options - Runtime services.
 * @returns {object[]} Raw DSH tool definitions.
 */
export function createTools({ link }) {
  const peerStatus = {
    name: 'peer_status',
    host: 'independent',
    description: 'Inspect this DSH node\'s peer-link configuration and optionally test connectivity to every configured peer. Direct peers can be online or offline; pull-only peers report pull_only and queued_messages. Use it to discover valid peer names, check reachability, confirm whether polling is active, or diagnose the local inbox.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        probe: {
          type: 'boolean',
          description: 'When true (default), make a bounded authenticated info request to each peer.',
          default: true,
        },
      },
      required: [],
    },
    output: {
      schema: STATUS_OUTPUT_SCHEMA,
      render: renderJson,
    },
    async execute(rawArgs, exec) {
      const args = readArgs(rawArgs, ['probe'], 'peer_status')
      if (args.probe !== undefined && typeof args.probe !== 'boolean') {
        throw new PeerLinkError('peer_status.probe must be a boolean', 'invalid_arguments')
      }
      return await link.status({ probe: args.probe ?? true, signal: exec?.signal })
    },
  }

  const peerInbox = {
    name: 'peer_inbox',
    host: 'independent',
    description: 'Ensure this DSH node\'s dedicated peer-inbox session exists and return its session ID and title. Peer messages received from remote nodes appear in that session; use this to locate it or to prepare it before testing.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {},
      required: [],
    },
    output: {
      schema: INBOX_OUTPUT_SCHEMA,
      render: renderJson,
    },
    async execute(rawArgs, exec) {
      readArgs(rawArgs, [], 'peer_inbox')
      return await link.ensureInbox(exec?.signal)
    },
  }

  const peerSend = {
    name: 'peer_send',
    host: 'independent',
    description: 'Send a text message to a configured remote DSH node\'s peer inbox. Delivery is asynchronous: delivered=true means the remote node accepted and queued the message, not that it replied. For a pull-only peer (no url), delivered=false and queued=true means the message is only in this node\'s in-memory outbox; that receipt will not update, and queued_messages drops after the peer polls and acknowledges. Use only when the user explicitly asks to message a peer, or when a received peer message clearly needs a substantive answer. Do not reply merely to acknowledge receipt and do not start an automated back-and-forth. If a call fails with an unknown outcome, reuse its message_id when retrying.',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        peer: {
          type: 'string',
          description: 'The configured peer name to send to (see peer_status).',
        },
        message: {
          type: 'string',
          description: 'Nonblank message text to deliver to the peer\'s inbox session.',
        },
        message_id: {
          type: 'string',
          description: 'Optional idempotency key: 8–128 visible ASCII characters. Reuse the same value when retrying an uncertain send so the receiver can deduplicate it.',
        },
      },
      required: ['peer', 'message'],
    },
    output: {
      schema: SEND_OUTPUT_SCHEMA,
      render: renderJson,
    },
    presentCall(rawArgs) {
      if (!isRecord(rawArgs)) return undefined
      const peer = typeof rawArgs.peer === 'string' ? rawArgs.peer : ''
      const message = typeof rawArgs.message === 'string' ? rawArgs.message : ''
      return {
        card: 'generic',
        kind: 'other',
        title: 'Send peer message',
        rawInput: { peer },
        content: message.length === 0 ? [] : [{ type: 'text', text: message.slice(0, 2000) }],
      }
    },
    async execute(rawArgs, exec) {
      const args = readArgs(rawArgs, ['peer', 'message', 'message_id'], 'peer_send')
      if (typeof args.peer !== 'string' || args.peer.trim().length === 0) {
        throw new PeerLinkError('peer_send.peer must name a configured peer', 'invalid_arguments')
      }
      if (typeof args.message !== 'string' || args.message.trim().length === 0) {
        throw new PeerLinkError('peer_send.message must contain non-whitespace text', 'invalid_arguments')
      }
      if (args.message_id !== undefined && typeof args.message_id !== 'string') {
        throw new PeerLinkError('peer_send.message_id must be a string when provided', 'invalid_arguments')
      }
      const senderSessionId = typeof exec?.agent?.id === 'string' ? exec.agent.id : undefined
      return await link.send({
        peer: args.peer,
        message: args.message,
        senderSessionId,
        ...(args.message_id === undefined ? {} : { messageId: args.message_id }),
        signal: exec?.signal,
      })
    },
  }

  return [peerStatus, peerInbox, peerSend]
}
