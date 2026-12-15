import { randomUUID } from 'node:crypto'
import { PeerLinkError } from './errors.js'
import {
  DEDUPE_CAPACITY,
  PROTOCOL_VERSION,
  isRecord,
  isValidMessageId,
  isValidSenderSessionId,
  messageDigest,
  utf8Bytes,
} from './protocol.js'
import {
  parseInboundMessage,
  requestPeerAck,
  requestPeerInfo,
  requestPeerMessage,
  requestPeerPending,
  startPeerServer,
} from './transport.js'

/** Timeout for status probes, kept shorter than the normal request timeout. */
const PROBE_TIMEOUT_CAP_MS = 3_000

/** Maximum messages kept per peer in the in-memory pull queue. */
const OUTBOX_CAPACITY = 256

/**
 * @param {string} host - Configured listen host.
 * @returns {boolean} Whether host is a loopback-only host.
 */
function isLoopbackHost(host) {
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.')
}

/**
 * The peer-link runtime shared by the listener, the optional pull queue, and
 * the three model tools. It owns:
 * - direct HTTP(S) delivery to peers that expose a URL;
 * - an in-memory outbox for pull-only peers (peers without `url`);
 * - a polling loop for peers whose URL this node can reach;
 * - authenticated inbound delivery, deduplication, and connection stats.
 */
export class PeerLink {
  /**
   * @param {object} options - Runtime options.
   * @param {ReturnType<import('./config.js').normalizeConfig>} options.config - Normalized config.
   * @param {{ deliver: Function, ensure: Function, knownInfo: Function }} options.inbox - Inbox service.
   * @param {{ prepare: Function, commit: Function, password: string } | undefined} [options.remotePairing] - Optional remote pairing callbacks.
   * @param {{ info?: Function, warn?: Function, error?: Function } | undefined} [options.logger] - Optional logger.
   */
  constructor({ config, inbox, logger, remotePairing }) {
    this.config = config
    this.inbox = inbox
    this.logger = logger
    this.remotePairing = remotePairing
    this.peersByName = new Map(config.peers.map(peer => [peer.name, peer]))
    /** @type {Map<string, { lastInboundAt?: number, lastOutboundAt?: number, lastError?: string, lastProbeAt?: number }>} */
    this.stats = new Map()
    /** @type {{ close: () => Promise<void>, port: number, secure: boolean, host: string } | undefined} */
    this.server = undefined
    /** @type {Map<string, object[]>} Outbound pull queue keyed by peer name. */
    this.outbox = new Map()
    /** @type {Map<string, { digest: string, destination: { sessionId: string, title: string } }>} */
    this.inboundSeen = new Map()
    /** @type {Map<string, { digest: string, promise: Promise<{ sessionId: string, title: string }> }>} */
    this.inboundPending = new Map()
    /** @type {Map<string, string>} Last logged polling error per peer, to avoid a line every interval. */
    this.loggedPollErrors = new Map()
    this.polling = false
    /** @type {NodeJS.Timeout | undefined} */
    this.pollTimer = undefined
    /** @type {AbortController | undefined} */
    this.pollAbort = undefined
    /** @type {Promise<void> | undefined} */
    this.pollRun = undefined
  }

  /**
   * Start the optional HTTP(S) listener and, when configured, the pull loop.
   * A poll-only node with `listen: null` still starts its polling loop here.
   * @returns {Promise<void>} Resolves after the listener is bound (if any).
   */
  async start() {
    if (this.config.enabled === false) {
      this.logger?.debug?.('[dsh-peer-link] Connections are disabled by the master switch.')
      return
    }
    if (this.config.listen !== null && this.server === undefined) {
      const listen = this.config.listen
      this.server = await startPeerServer({
        listen,
        nodeName: this.config.name,
        peers: this.config.peers,
        maxMessageBytes: this.config.maxMessageBytes,
        rateLimitPerMinute: this.config.rateLimitPerMinute,
        onInfo: async () => this.inbox.knownInfo(),
        onMessage: async (peer, message) => this.#deliverInbound(peer, message),
        onPending: async (peer) => this.#pendingFor(peer),
        onAck: async (peer, ids, rejected) => this.#ack(peer, ids, rejected),
        remotePairing: this.remotePairing,
        logger: this.logger,
      })
      this.logger?.info?.(
        `[dsh-peer-link] "${this.config.name}" listening on ${listen.host}:${this.server.port} via ${this.server.secure ? 'HTTPS' : 'HTTP'}`,
      )
      if (!this.server.secure && !isLoopbackHost(listen.host)) {
        this.logger?.warn?.(
          '[dsh-peer-link] Listener is bound beyond loopback without TLS; bearer tokens and messages are sent in cleartext. Use listen.tls or a trusted tunnel on public networks.',
        )
      }
    }
    if (!this.polling && this.config.pollIntervalMs > 0 && this.config.peers.some(peer => peer.url !== undefined)) {
      this.polling = true
      this.pollAbort = new AbortController()
      this.#schedulePoll(0)
    }
    if (this.config.listen === null && this.config.pollIntervalMs === 0) {
      this.logger?.warn?.(
        '[dsh-peer-link] Listener is disabled and pollIntervalMs is 0; this node cannot receive messages.',
      )
    }
  }

  /**
   * Stop polling and the listener. Safe to call more than once.
   * @returns {Promise<void>} Resolves after background work and the server close.
   */
  async stop() {
    this.polling = false
    if (this.pollTimer !== undefined) {
      clearTimeout(this.pollTimer)
      this.pollTimer = undefined
    }
    this.pollAbort?.abort()
    const runningPoll = this.pollRun
    const server = this.server
    this.server = undefined
    if (runningPoll !== undefined) await runningPoll.catch(() => {})
    if (server !== undefined) await server.close()
  }

  /**
   * Ensure the local inbox session exists and report its identity.
   * @param {AbortSignal} [signal] - Optional tool cancellation.
   * @returns {Promise<{ session_id: string, title: string, created: boolean }>} Inbox facts.
   */
  async ensureInbox(signal) {
    const result = await this.inbox.ensure(signal)
    return { session_id: result.sessionId, title: result.title, created: result.created }
  }

  /**
   * Build the model-facing status, optionally probing every directly reachable peer.
   * Pull-only peers (no `url`) report `pull_only` and how many messages await their poll.
   * @param {{ probe?: boolean, signal?: AbortSignal }} [options] - Status options.
   * @returns {Promise<object>} Status payload.
   */
  async status({ probe = true, signal } = {}) {
    const timeoutMs = Math.min(PROBE_TIMEOUT_CAP_MS, this.config.requestTimeoutMs)
    const connectionsEnabled = this.config.enabled !== false
    const inbox = this.inbox.knownInfo()
    const peerReports = await Promise.all(this.config.peers.map(async (peer) => {
      const before = this.stats.get(peer.name) ?? {}
      const queued = this.outbox.get(peer.name)?.length ?? 0
      const report = {
        name: peer.name,
        ...(peer.url === undefined ? {} : { url: peer.url }),
        status: peer.url === undefined ? 'pull_only' : 'not_probed',
        queued_messages: queued,
        ...(before.lastInboundAt === undefined ? {} : { last_inbound_at: before.lastInboundAt }),
        ...(before.lastOutboundAt === undefined ? {} : { last_outbound_at: before.lastOutboundAt }),
        ...(before.lastError === undefined ? {} : { last_error: before.lastError }),
      }
      if (!probe || peer.url === undefined || !connectionsEnabled) return report
      try {
        const info = await requestPeerInfo(peer, { timeoutMs, signal })
        const stat = this.#stat(peer.name)
        stat.lastProbeAt = Date.now()
        stat.lastError = undefined
        const { last_error: _staleError, ...withoutStaleError } = report
        return {
          ...withoutStaleError,
          status: 'online',
          remote_node_name: info.node.name,
          remote_inbox_title: info.inbox.title,
          ...(info.inbox.sessionId === null ? {} : { remote_inbox_session_id: info.inbox.sessionId }),
        }
      } catch (error) {
        if (signal?.aborted) throw error
        const message = error instanceof Error ? error.message : String(error)
        const stat = this.#stat(peer.name)
        stat.lastProbeAt = Date.now()
        stat.lastError = message
        return {
          ...report,
          status: 'offline',
          error: message,
          last_error: message,
        }
      }
    }))

    return {
      node: this.config.name,
      protocol: PROTOCOL_VERSION,
      connections_enabled: connectionsEnabled,
      poll_interval_ms: this.config.pollIntervalMs,
      polling_active: this.polling,
      listen: !connectionsEnabled || this.config.listen === null
        ? { enabled: false }
        : {
            enabled: true,
            host: this.config.listen.host,
            port: this.config.listen.port,
            tls: this.config.listen.tls !== undefined,
          },
      inbox: { session_id: inbox.sessionId, title: inbox.title },
      peers: peerReports,
    }
  }

  /**
   * Send a text message to a configured peer.
   *
   * A peer with `url` receives a direct authenticated POST and this method
   * returns its acceptance receipt. A peer without `url` is pull-only: the
   * message is queued locally until that peer polls `/pending`; the result then
   * reports `delivered: false, queued: true`.
   * @param {{ peer: string, message: string, senderSessionId?: string, messageId?: string, signal?: AbortSignal }} input
   *   Send request.
   * @returns {Promise<object>} Delivery or queue receipt.
   */
  async send({ peer: peerName, message, senderSessionId, messageId, signal }) {
    if (this.config.enabled === false) {
      throw new PeerLinkError(
        'All connections are turned off. Turn on the connection switch in DSH Peer Link settings first.',
        'connections_disabled',
      )
    }
    if (typeof peerName !== 'string' || peerName.trim().length === 0) {
      throw new PeerLinkError('peer must name a configured peer', 'invalid_peer')
    }
    const peer = this.peersByName.get(peerName.trim())
    if (peer === undefined) {
      const available = [...this.peersByName.keys()]
      throw new PeerLinkError(
        available.length === 0
          ? `No peers are configured on this node. Add entries to the peers list in dsh-peer-link config (configured peers must also list this node).`
          : `Unknown peer "${peerName}". Configured peers: ${available.join(', ')}`,
        'unknown_peer',
      )
    }
    if (typeof message !== 'string' || message.trim().length === 0) {
      throw new PeerLinkError('message must contain non-whitespace text', 'invalid_message')
    }
    if (utf8Bytes(message) > this.config.maxMessageBytes) {
      throw new PeerLinkError(
        `message exceeds maxMessageBytes (${this.config.maxMessageBytes} UTF-8 bytes)`,
        'message_too_large',
      )
    }
    if (messageId !== undefined && !isValidMessageId(messageId)) {
      throw new PeerLinkError('message_id must be 8–128 visible ASCII characters', 'invalid_message_id')
    }
    if (senderSessionId !== undefined && !isValidSenderSessionId(senderSessionId)) {
      throw new PeerLinkError('senderSessionId must be 1–128 visible ASCII characters', 'invalid_sender_session_id')
    }
    const id = messageId ?? randomUUID()
    const payload = {
      protocol: PROTOCOL_VERSION,
      id,
      from: this.config.name,
      text: message,
      sentAt: Date.now(),
      ...(typeof senderSessionId === 'string' && senderSessionId.length > 0
        ? { senderSessionId }
        : {}),
    }

    if (peer.url === undefined) {
      let queue = this.outbox.get(peer.name)
      if (queue === undefined) {
        queue = []
        this.outbox.set(peer.name, queue)
      }
      const existing = queue.find(item => item.id === payload.id)
      if (existing !== undefined) {
        if (existing.text !== message) {
          throw new PeerLinkError('This message ID was already used with different text', 'message_id_conflict')
        }
        return {
          delivered: false,
          queued: true,
          message_id: payload.id,
          peer: peer.name,
          queued_at: existing.sentAt,
          duplicate: true,
        }
      }
      if (queue.length >= OUTBOX_CAPACITY) {
        throw new PeerLinkError(
          `Outbox for peer "${peer.name}" is full (${OUTBOX_CAPACITY} pending messages); wait for the peer to poll and acknowledge messages`,
          'outbox_full',
        )
      }
      queue.push(payload)
      const stat = this.#stat(peer.name)
      stat.lastOutboundAt = Date.now()
      stat.lastError = undefined
      return {
        delivered: false,
        queued: true,
        message_id: payload.id,
        peer: peer.name,
        queued_at: payload.sentAt,
      }
    }

    try {
      const receipt = await requestPeerMessage(peer, payload, {
        timeoutMs: this.config.requestTimeoutMs,
        signal,
      })
      const stat = this.#stat(peer.name)
      stat.lastOutboundAt = Date.now()
      stat.lastError = undefined
      return {
        delivered: true,
        queued: false,
        message_id: receipt.messageId,
        peer: peer.name,
        inbox_session_id: receipt.inbox.sessionId,
        inbox_title: receipt.inbox.title,
        received_at: receipt.receivedAt,
        duplicate: receipt.duplicate === true,
      }
    } catch (error) {
      if (signal?.aborted) throw error
      const original = error instanceof Error ? error : new Error(String(error))
      const definitive = original instanceof PeerLinkError
        && typeof original.status === 'number' && original.status >= 400 && original.status < 500
      const hint = definitive
        ? ` (message_id: ${payload.id}; this attempt was rejected)`
        : ` (message_id: ${payload.id}; the delivery outcome may be unknown — if you retry, reuse this message_id so the receiver can deduplicate)`
      const wrapped = original instanceof PeerLinkError
        ? new PeerLinkError(original.message + hint, original.code, {
            cause: original,
            ...(original.status === undefined ? {} : { status: original.status }),
            ...(original.remoteCode === undefined ? {} : { remoteCode: original.remoteCode }),
          })
        : new PeerLinkError(`Cannot send to peer "${peer.name}": ${original.message}${hint}`, 'peer_send_failed', { cause: original })
      this.#stat(peer.name).lastError = wrapped.message
      throw wrapped
    }
  }

  /**
   * @param {{ name: string }} peer - Authenticated peer.
   * @param {{ id: string, text: string, senderSessionId?: string }} message - Validated inbound message.
   * @returns {Promise<{ sessionId: string, title: string }>} Delivery destination.
   */
  async #deliverInbound(peer, message) {
    const key = `${peer.name}\u0000${message.id}`
    const digest = messageDigest(message.text)
    const conflict = () => new PeerLinkError(
      'This message ID was already used with different text',
      'message_id_conflict',
      { status: 409 },
    )
    const cached = this.inboundSeen.get(key)
    if (cached !== undefined) {
      if (cached.digest !== digest) throw conflict()
      this.#stat(peer.name).lastInboundAt = Date.now()
      return cached.destination
    }
    const inFlight = this.inboundPending.get(key)
    if (inFlight !== undefined) {
      if (inFlight.digest !== digest) throw conflict()
      return await inFlight.promise
    }

    const work = (async () => {
      const destination = await this.inbox.deliver({
        from: peer.name,
        messageId: message.id,
        text: message.text,
        senderSessionId: message.senderSessionId,
      })
      this.inboundSeen.set(key, { digest, destination })
      while (this.inboundSeen.size > DEDUPE_CAPACITY) {
        const oldest = this.inboundSeen.keys().next().value
        if (oldest === undefined) break
        this.inboundSeen.delete(oldest)
      }
      return destination
    })()
    this.inboundPending.set(key, { digest, promise: work })
    try {
      const destination = await work
      const stat = this.#stat(peer.name)
      stat.lastInboundAt = Date.now()
      stat.lastError = undefined
      return destination
    } catch (error) {
      this.#stat(peer.name).lastError = error instanceof Error ? error.message : String(error)
      throw error
    } finally {
      this.inboundPending.delete(key)
    }
  }

  /**
   * Return queued messages for an authenticated pull-only peer. Messages stay
   * queued until the peer acknowledges them via `/ack`.
   * @param {{ name: string }} peer - Authenticated peer.
   * @returns {object[]} Queued outbound payloads.
   */
  #pendingFor(peer) {
    return [...(this.outbox.get(peer.name) ?? [])]
  }

  /**
   * Remove acknowledged messages from a peer's outbox.
   * @param {{ name: string }} peer - Authenticated peer.
   * @param {string[]} ids - Acknowledged message IDs.
   * @param {Array<{ id: string, code?: string, reason: string }>} [rejected] - Permanently rejected messages.
   * @returns {{ acknowledged: string[], rejected: string[], remaining: number }} Cleanup outcome.
   */
  #ack(peer, ids, rejected = []) {
    const queue = this.outbox.get(peer.name) ?? []
    const rejectedById = new Map(rejected.map(item => [item.id, item]))
    const wanted = new Set([...ids, ...rejectedById.keys()])
    const acknowledged = []
    const rejectedIds = []
    const remaining = []
    for (const message of queue) {
      if (!wanted.has(message.id)) {
        remaining.push(message)
      } else if (rejectedById.has(message.id)) {
        rejectedIds.push(message.id)
      } else {
        acknowledged.push(message.id)
      }
    }
    if (remaining.length === 0) this.outbox.delete(peer.name)
    else this.outbox.set(peer.name, remaining)
    if (rejectedIds.length > 0) {
      const firstReason = rejected.find(item => item.id === rejectedIds[0])?.reason ?? 'unspecified'
      const message = `Peer "${peer.name}" permanently rejected ${rejectedIds.length} queued message(s); first reason: ${firstReason}`
      this.#stat(peer.name).lastError = message
      this.logger?.warn?.(`[dsh-peer-link] ${message}`)
    }
    return { acknowledged, rejected: rejectedIds, remaining: remaining.length }
  }

  /**
   * Schedule the next polling round after `delay`. Only one timer exists.
   * @param {number} delay - Milliseconds.
   */
  #schedulePoll(delay) {
    if (!this.polling) return
    this.pollTimer = setTimeout(() => {
      this.pollTimer = undefined
      if (!this.polling) return
      this.pollRun = this.#pollRound()
        .catch((error) => {
          if (!this.pollAbort?.signal.aborted) {
            this.logger?.warn?.(`[dsh-peer-link] pull loop failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        })
        .finally(() => {
          this.pollRun = undefined
          if (this.polling) this.#schedulePoll(this.config.pollIntervalMs)
        })
    }, delay)
    this.pollTimer.unref?.()
  }

  /**
   * Poll every configured peer that has a URL.
   * @returns {Promise<void>} Resolves after this round finishes.
   */
  async #pollRound() {
    const signal = this.pollAbort?.signal
    await Promise.all(this.config.peers
      .filter(peer => peer.url !== undefined)
      .map(async (peer) => {
        try {
          await this.#pollPeer(peer, signal)
          this.#stat(peer.name).lastError = undefined
          this.loggedPollErrors.delete(peer.name)
        } catch (error) {
          if (signal?.aborted) return
          const message = error instanceof Error ? error.message : String(error)
          this.#stat(peer.name).lastError = message
          if (this.loggedPollErrors.get(peer.name) !== message) {
            this.loggedPollErrors.set(peer.name, message)
            this.logger?.warn?.(`[dsh-peer-link] polling peer "${peer.name}" failed: ${message}`)
          }
        }
      }))
  }

  /**
   * Pull pending messages from one peer, deliver them locally, then acknowledge
   * only the IDs that were accepted. Unacknowledged messages are redelivered
   * on the next round and deduplicated by the inbound ledger.
   * @param {{ name: string, url: string, token: string, caFile?: string }} peer - Pull source.
   * @param {AbortSignal | undefined} signal - Abort signal for this polling lifetime.
   * @returns {Promise<void>} Resolves after this peer is drained.
   */
  async #pollPeer(peer, signal) {
    const rawMessages = await requestPeerPending(peer, {
      timeoutMs: this.config.requestTimeoutMs,
      signal,
    })
    const acknowledged = []
    const rejected = []
    let firstError
    for (const raw of rawMessages) {
      if (signal?.aborted) return
      let message
      try {
        message = parseInboundMessage(raw, peer, this.config.maxMessageBytes)
      } catch (error) {
        firstError ??= error
        if (isRecord(raw) && isValidMessageId(raw.id)) {
          rejected.push({
            id: raw.id,
            ...(error instanceof PeerLinkError ? { code: error.code } : {}),
            reason: (error instanceof Error ? error.message : String(error)).slice(0, 1000),
          })
        }
        continue
      }
      try {
        await this.#deliverInbound(peer, message)
        acknowledged.push(message.id)
      } catch (error) {
        firstError ??= error
        if (error instanceof PeerLinkError && error.code === 'message_id_conflict') {
          rejected.push({ id: message.id, code: error.code, reason: error.message.slice(0, 1000) })
        }
      }
    }
    if (signal?.aborted) return
    if (acknowledged.length > 0 || rejected.length > 0) {
      await requestPeerAck(peer, acknowledged, rejected, {
        timeoutMs: this.config.requestTimeoutMs,
        signal,
      })
    }
    if (firstError !== undefined) throw firstError
  }

  /**
   * @param {string} peerName - Configured peer name.
   * @returns {{ lastInboundAt?: number, lastOutboundAt?: number, lastError?: string, lastProbeAt?: number }}
   *   Mutable connection stats entry.
   */
  #stat(peerName) {
    let stat = this.stats.get(peerName)
    if (stat === undefined) {
      stat = {}
      this.stats.set(peerName, stat)
    }
    return stat
  }
}
