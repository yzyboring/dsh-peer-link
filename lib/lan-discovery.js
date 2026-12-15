import dgram from 'node:dgram'
import os from 'node:os'
import { randomBytes, randomUUID } from 'node:crypto'
import { isValidNodeName, isValidPeerToken } from './config.js'

/** Fixed UDP port used by DSH Peer Link LAN discovery. */
export const LAN_DISCOVERY_PORT = 43872

/** Wire marker that distinguishes discovery datagrams from other UDP traffic. */
export const LAN_MAGIC = 'dsh-peer-link-lan'

/** Discovery and pairing message protocol version. */
export const LAN_PROTOCOL_VERSION = 1

const REQUEST_ID_PATTERN = /^[\x21-\x7e]{8,128}$/
const MAX_NODES = 64
const MAX_PENDING = 8
const DEFAULT_ANNOUNCE_INTERVAL_MS = 2_000
const DEFAULT_NODE_TTL_MS = 12_000
const DEFAULT_PAIR_TTL_MS = 120_000
const DEFAULT_IDLE_TIMEOUT_MS = 0

/**
 * A user-actionable LAN discovery failure with a stable code.
 */
export class LanDiscoveryError extends Error {
  /**
   * @param {string} code - Stable machine-readable code.
   * @param {string} message - Actionable English message.
   */
  constructor(code, message) {
    super(message)
    this.name = 'LanDiscoveryError'
    this.code = code
  }
}

/**
 * @param {string} host - Listen host from config.
 * @returns {boolean} Whether the host only accepts loopback clients.
 */
function isLoopbackHost(host) {
  return host === 'localhost' || host === '::1' || host === '[::1]' || host.startsWith('127.')
}

/**
 * @param {string} address - Dotted IPv4 address.
 * @returns {number} Unsigned 32-bit value.
 */
function ipv4ToInt(address) {
  return address.split('.').reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0)
}

/**
 * @param {number} value - Unsigned 32-bit value.
 * @returns {string} Dotted IPv4 address.
 */
function intToIpv4(value) {
  return [value >>> 24, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff].join('.')
}

/**
 * @param {string} address - IPv4 address on an interface.
 * @param {string} netmask - Dotted netmask for the interface.
 * @returns {string | undefined} Directed broadcast address, when parseable.
 */
function broadcastFor(address, netmask) {
  if (typeof address !== 'string' || typeof netmask !== 'string') return undefined
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(address) || !/^\d{1,3}(\.\d{1,3}){3}$/.test(netmask)) return undefined
  const value = (ipv4ToInt(address) | (~ipv4ToInt(netmask) >>> 0)) >>> 0
  return intToIpv4(value)
}

/**
 * @returns {string[]} Global broadcast plus every non-loopback IPv4 subnet's directed broadcast.
 */
export function defaultBroadcastTargets() {
  const targets = new Set(['255.255.255.255'])
  let interfaces
  try {
    interfaces = os.networkInterfaces()
  } catch {
    return [...targets]
  }
  for (const entries of Object.values(interfaces)) {
    for (const entry of entries ?? []) {
      const family = entry.family
      if ((family === 'IPv4' || family === 4) && !entry.internal) {
        const target = broadcastFor(entry.address, entry.netmask)
        if (target !== undefined) targets.add(target)
      }
    }
  }
  return [...targets]
}

/**
 * @param {string} address - Socket-reported IPv4 address (possibly IPv4-mapped IPv6).
 * @returns {string} Plain IPv4 text when available.
 */
function normalizeRemoteAddress(address) {
  if (address.startsWith('::ffff:')) return address.slice('::ffff:'.length)
  return address
}

/**
 * @param {string} host - Host text for a URL.
 * @returns {string} Host text with brackets when it is an IPv6 literal.
 */
function urlHost(host) {
  return host.includes(':') ? `[${host}]` : host
}

/**
 * @param {unknown} value - Candidate pairing request ID.
 * @returns {boolean} Whether the value looks like an opaque request ID.
 */
function isValidRequestId(value) {
  return typeof value === 'string' && REQUEST_ID_PATTERN.test(value) && value.length <= 128
}

/**
 * @param {unknown} value - Candidate boolean.
 * @returns {value is boolean} Whether the value is a real boolean.
 */
function isBoolean(value) {
  return typeof value === 'boolean'
}

/**
 * LAN discovery and pairing over UDP.
 *
 * The plugin activates this when the master `enabled` switch is true and a discoverable HTTP
 * listener is available. The settings page scans and reads snapshots; the
 * default idle timeout of zero keeps the socket open until the plugin unloads
 * or LAN discovery is turned off. Pairing uses explicit approval on the
 * receiving node; no LAN node is trusted merely because it answered a
 * broadcast.
 */
export class LanDiscovery {
  /**
   * @param {object} options - Discovery options.
   * @param {ReturnType<import('./config.js').normalizeConfig>} options.config - Current active config.
   * @param {(peer: { name: string, url: string, token: string }) => Promise<unknown>} options.addPeer - Add one peer to the active profile.
   * @param {{ warn?: Function, debug?: Function } | undefined} [options.logger] - Optional logger.
   * @param {number} [options.port] - UDP port, primarily for tests.
   * @param {string[]} [options.broadcastTargets] - Broadcast targets, primarily for tests.
   * @param {number} [options.announceIntervalMs] - Discovery announce interval.
   * @param {number} [options.nodeTtlMs] - How long a quiet peer stays visible.
   * @param {number} [options.pairTtlMs] - How long a pending pairing request stays valid.
   * @param {number} [options.idleTimeoutMs] - Socket idle timeout after the last settings-page request.
   * @param {() => number} [options.now] - Clock, primarily for tests.
   */
  constructor({
    config,
    addPeer,
    logger,
    port = LAN_DISCOVERY_PORT,
    broadcastTargets,
    announceIntervalMs = DEFAULT_ANNOUNCE_INTERVAL_MS,
    nodeTtlMs = DEFAULT_NODE_TTL_MS,
    pairTtlMs = DEFAULT_PAIR_TTL_MS,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    now = () => Date.now(),
  }) {
    this.config = config
    this.addPeer = addPeer
    this.logger = logger
    this.port = port
    this.broadcastTargets = broadcastTargets ?? defaultBroadcastTargets()
    this.announceIntervalMs = announceIntervalMs
    this.nodeTtlMs = nodeTtlMs
    this.pairTtlMs = pairTtlMs
    this.idleTimeoutMs = idleTimeoutMs
    this.now = now
    this.instanceId = randomUUID()
    /** @type {Map<string, object>} */
    this.nodes = new Map()
    /** @type {Map<string, object>} */
    this.incoming = new Map()
    /** @type {Map<string, object>} */
    this.outgoing = new Map()
    /** @type {object | undefined} */
    this.lastOutcome = undefined
    /** @type {string | undefined} */
    this.lastError = undefined
    /** @type {import('node:dgram').Socket | undefined} */
    this.socket = undefined
    /** @type {NodeJS.Timeout | undefined} */
    this.announceTimer = undefined
    /** @type {NodeJS.Timeout | undefined} */
    this.idleTimer = undefined
    /** @type {Promise<void> | undefined} */
    this.startPromise = undefined
  }

  /**
   * @returns {string | undefined} Why this node cannot currently advertise over LAN, if anything.
   */
  unavailableReason() {
    if (this.config.enabled === false) return 'disabled'
    if (this.config.listen === null) return 'no_listener'
    if (this.config.listen.tls !== undefined) return 'tls_listener'
    if (isLoopbackHost(this.config.listen.host)) return 'loopback_listener'
    if (String(this.config.listen.host).includes(':')) return 'ipv6_listener'
    return undefined
  }

  /**
   * @returns {string | undefined} Human-readable detail for the unavailable reason.
   */
  #unavailableMessage() {
    switch (this.unavailableReason()) {
      case 'no_listener':
        return 'This node has no LAN listener. Enable listening and save before scanning.'
      case 'disabled':
        return 'LAN discovery and pairing are turned off on this node.'
      case 'tls_listener':
        return 'One-click LAN pairing supports only HTTP listeners. Use manual configuration for HTTPS.'
      case 'loopback_listener':
        return 'The listener is loopback-only. Use 0.0.0.0 or a LAN address before scanning.'
      case 'ipv6_listener':
        return 'LAN auto-discovery currently supports IPv4 listeners only.'
      default:
        return undefined
    }
  }

  /**
   * @returns {LanDiscoveryError} Availability failure.
   */
  #unavailableError() {
    const reason = this.unavailableReason()
    const code = reason === undefined
      ? 'lan_unavailable'
      : reason === 'disabled'
        ? 'lan_disabled'
      : reason === 'no_listener'
        ? 'lan_no_listener'
        : reason === 'loopback_listener'
          ? 'lan_loopback_only'
          : 'lan_listener_unsupported'
    return new LanDiscoveryError(code, this.#unavailableMessage() ?? 'LAN discovery is unavailable.')
  }

  /**
   * @returns {object} Public snapshot without tokens.
   */
  #snapshot() {
    return {
      available: this.unavailableReason() === undefined,
      reason: this.unavailableReason() ?? null,
      discovering: this.socket !== undefined,
      port: this.port,
      error: this.lastError ?? null,
      nodes: [...this.nodes.values()]
        .map((node) => ({ instanceId: node.instanceId, name: node.name, url: node.url, tls: node.tls, lastSeen: node.lastSeen }))
        .sort((left, right) => right.lastSeen - left.lastSeen || left.name.localeCompare(right.name)),
      incoming: [...this.incoming.values()]
        .map((item) => ({ requestId: item.requestId, fromName: item.fromName, fromUrl: item.fromUrl, receivedAt: item.receivedAt }))
        .sort((left, right) => right.receivedAt - left.receivedAt),
      outgoing: [...this.outgoing.values()]
        .map((item) => ({
          requestId: item.requestId,
          peerName: item.peerName,
          peerUrl: item.peerUrl,
          createdAt: item.createdAt,
          delivered: item.delivered === true,
          error: item.error ?? null,
        }))
        .sort((left, right) => right.createdAt - left.createdAt),
      peerNames: this.config.peers.map((peer) => peer.name),
      lastOutcome: this.lastOutcome === undefined
        ? null
        : { ...this.lastOutcome },
    }
  }

  /**
   * Read the current discovery state. This is the settings page's polling call;
   * it starts the UDP socket when this node can advertise and no socket exists.
   * @returns {Promise<object>} Current discovery state.
   */
  async snapshot() {
    this.#prune()
    if (this.unavailableReason() === undefined) {
      try {
        await this.ensureStarted()
      } catch (error) {
        this.lastError = error instanceof Error ? error.message : String(error)
      }
    }
    this.#scheduleIdleStop()
    this.#prune()
    return this.#snapshot()
  }

  /**
   * Open the UDP discovery socket and start answering/announcing.
   * @returns {Promise<void>} Resolves once the socket is bound and its timers are active.
   */
  async ensureStarted() {
    if (this.unavailableReason() !== undefined) throw this.#unavailableError()
    if (this.socket !== undefined) return
    if (this.startPromise !== undefined) {
      await this.startPromise
      return
    }
    this.startPromise = this.#start().finally(() => {
      this.startPromise = undefined
    })
    await this.startPromise
  }

  /**
   * Bind the UDP4 socket. Kept separate so ensureStarted can coalesce concurrent calls.
   * @returns {Promise<void>} Bind result.
   */
  async #start() {
    const socket = dgram.createSocket('udp4')
    this.socket = socket
    try {
      await new Promise((resolve, reject) => {
        const onError = (error) => {
          socket.off('listening', onListening)
          reject(error)
        }
        const onListening = () => {
          socket.off('error', onError)
          resolve()
        }
        socket.once('error', onError)
        socket.once('listening', onListening)
        socket.bind(this.port, '0.0.0.0')
      })
    } catch (error) {
      this.socket = undefined
      try { socket.close() } catch {}
      throw new LanDiscoveryError(
        'lan_socket_unavailable',
        `Cannot listen for LAN discovery on UDP port ${this.port}: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
    const address = socket.address()
    if (typeof address === 'object' && address !== null) this.port = address.port
    this.lastError = undefined
    socket.on('error', (error) => {
      this.lastError = `LAN discovery socket error: ${error.message}`
      this.logger?.warn?.(`[dsh-peer-link] ${this.lastError}`)
    })
    socket.on('message', (buffer, rinfo) => {
      void this.#handlePacket(buffer, rinfo)
    })
    try {
      socket.setBroadcast(true)
    } catch (error) {
      this.logger?.warn?.(`[dsh-peer-link] Cannot enable UDP broadcast: ${error instanceof Error ? error.message : String(error)}`)
    }
    this.announceTimer = setInterval(() => {
      this.#sendBroadcast('announce')
    }, this.announceIntervalMs)
    this.announceTimer.unref?.()
    this.#sendBroadcast('announce')
    this.#sendBroadcast('probe')
    this.#scheduleIdleStop()
  }

  /**
   * Close the discovery socket and stop announce timers. Pending requests remain until their TTL.
   * @returns {Promise<void>} Close result.
   */
  async stop() {
    if (this.announceTimer !== undefined) {
      clearInterval(this.announceTimer)
      this.announceTimer = undefined
    }
    if (this.idleTimer !== undefined) {
      clearTimeout(this.idleTimer)
      this.idleTimer = undefined
    }
    const socket = this.socket
    this.socket = undefined
    if (socket !== undefined) {
      await new Promise((resolve) => {
        try {
          socket.close(() => resolve())
        } catch {
          resolve()
        }
      })
    }
  }

  /**
   * Reset the idle timeout; called whenever the settings page polls or acts.
   */
  #scheduleIdleStop() {
    if (this.idleTimer !== undefined) clearTimeout(this.idleTimer)
    if (this.idleTimeoutMs <= 0) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = undefined
      void this.stop()
    }, this.idleTimeoutMs)
    this.idleTimer.unref?.()
  }

  /**
   * Remove expired peers and pairing requests, and bound both pending queues.
   */
  #prune() {
    const now = this.now()
    for (const [id, node] of this.nodes) {
      if (now - node.lastSeen > this.nodeTtlMs) this.nodes.delete(id)
    }
    for (const [id, request] of this.incoming) {
      if (now - request.receivedAt > this.pairTtlMs) this.incoming.delete(id)
    }
    for (const [id, pending] of this.outgoing) {
      if (now - pending.createdAt > this.pairTtlMs) this.outgoing.delete(id)
    }
    this.#trimOldest(this.incoming, 'receivedAt')
    this.#trimOldest(this.outgoing, 'createdAt')
    if (this.lastOutcome !== undefined && now - this.lastOutcome.at > this.pairTtlMs) this.lastOutcome = undefined
  }

  /**
   * @param {Map<string, object>} map - Pending request map.
   * @param {string} timestampField - Field used to find the oldest entries.
   */
  #trimOldest(map, timestampField) {
    while (map.size > MAX_PENDING) {
      let oldestId
      let oldestAt = Infinity
      for (const [id, item] of map) {
        const at = item[timestampField]
        if (typeof at === 'number' && at < oldestAt) {
          oldestAt = at
          oldestId = id
        }
      }
      if (oldestId === undefined) break
      map.delete(oldestId)
    }
  }

  /**
   * @returns {{ name: string, port: number, tls: boolean }} This node's discovery identity.
   */
  #selfInfo() {
    return {
      name: this.config.name,
      port: this.config.listen?.port ?? 0,
      tls: this.config.listen?.tls !== undefined,
    }
  }

  /**
   * @param {string} kind - Wire message kind.
   * @param {object} extra - Kind-specific fields.
   * @returns {object} Complete discovery message.
   */
  #packet(kind, extra) {
    return {
      magic: LAN_MAGIC,
      protocol: LAN_PROTOCOL_VERSION,
      kind,
      instanceId: this.instanceId,
      sentAt: this.now(),
      ...extra,
    }
  }

  /**
   * Send one discovery packet to a unicast address.
   * @param {string} kind - Wire message kind.
   * @param {object} extra - Kind-specific fields.
   * @param {string} address - Destination IPv4 address.
   * @param {number} port - Destination UDP port.
   */
  #sendUnicast(kind, extra, address, port) {
    if (this.socket === undefined) return
    const payload = Buffer.from(JSON.stringify(this.#packet(kind, extra)))
    try {
      this.socket.send(payload, port, address, (error) => {
        if (error) this.logger?.debug?.(`[dsh-peer-link] LAN send failed: ${error.message}`)
      })
    } catch (error) {
      this.logger?.debug?.(`[dsh-peer-link] LAN send failed: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /**
   * Send a discovery packet to global and directed broadcast addresses.
   * @param {'announce' | 'probe'} kind - Discovery message kind.
   */
  #sendBroadcast(kind) {
    if (this.socket === undefined) return
    const payload = Buffer.from(JSON.stringify(this.#packet(kind, { node: this.#selfInfo() })))
    for (const target of this.broadcastTargets) {
      try {
        this.socket.send(payload, this.port, target, (error) => {
          if (error) this.logger?.debug?.(`[dsh-peer-link] LAN broadcast to ${target} failed: ${error.message}`)
        })
      } catch (error) {
        this.logger?.debug?.(`[dsh-peer-link] LAN broadcast to ${target} failed: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
  }

  /**
   * Send a pairing reply from a short-lived ephemeral socket so it still works
   * after this plugin row has reloaded (for example after adding the peer).
   * @param {string} kind - `pair-approved`, `pair-rejected`, or `pair-cancel`.
   * @param {object} extra - Kind-specific fields.
   * @param {string} address - Destination IPv4 address.
   * @param {number} port - Destination UDP port.
   * @returns {Promise<void>} Resolves after the datagram is sent or the attempt fails.
   */
  #sendEphemeral(kind, extra, address, port) {
    return new Promise((resolve) => {
      let settled = false
      const finish = () => {
        if (settled) return
        settled = true
        try { socket.close() } catch {}
        resolve()
      }
      const socket = dgram.createSocket('udp4')
      socket.on('error', finish)
      socket.bind(0, '0.0.0.0', () => {
        const payload = Buffer.from(JSON.stringify(this.#packet(kind, extra)))
        try {
          socket.send(payload, port, address, (error) => {
            if (error) this.logger?.debug?.(`[dsh-peer-link] LAN reply failed: ${error.message}`)
            finish()
          })
        } catch (error) {
          this.logger?.debug?.(`[dsh-peer-link] LAN reply failed: ${error instanceof Error ? error.message : String(error)}`)
          finish()
        }
      })
      setTimeout(finish, 2_000).unref?.()
    })
  }

  /**
   * Explicitly broadcast a scan probe and announce this node.
   * @returns {Promise<object>} Current discovery state.
   */
  async scan() {
    if (this.unavailableReason() !== undefined) throw this.#unavailableError()
    await this.ensureStarted()
    this.#scheduleIdleStop()
    this.#sendBroadcast('probe')
    this.#sendBroadcast('announce')
    return this.#snapshot()
  }

  /**
   * Ask a discovered node to pair, generating a shared token for both sides.
   * The peer still must explicitly approve in its own DSH Peer Link settings page.
   * @param {string} instanceId - Discovery instance ID of the target node.
   * @returns {Promise<object>} Public discovery state including the outgoing request.
   */
  async pair(instanceId) {
    if (this.unavailableReason() !== undefined) throw this.#unavailableError()
    if (typeof instanceId !== 'string' || instanceId.length === 0) {
      throw new LanDiscoveryError('lan_invalid_request', 'A discovered instanceId is required.')
    }
    await this.ensureStarted()
    this.#scheduleIdleStop()
    this.#prune()
    const node = this.nodes.get(instanceId)
    if (node === undefined) {
      throw new LanDiscoveryError('lan_node_not_found', 'That node is no longer visible. Scan again.')
    }
    if (node.tls) {
      throw new LanDiscoveryError('lan_tls_unsupported', 'One-click LAN pairing supports only HTTP peers. Configure HTTPS peers manually with a CA file.')
    }
    if (this.config.peers.some((peer) => peer.name === node.name)) {
      throw new LanDiscoveryError('lan_already_configured', `A peer named "${node.name}" is already configured.`)
    }
    if (this.outgoing.size > 0) {
      throw new LanDiscoveryError('lan_pending_exists', 'A pairing request is already pending. Cancel it or wait for an answer.')
    }
    const requestId = randomUUID()
    const token = randomBytes(32).toString('hex')
    const pending = {
      requestId,
      peerName: node.name,
      peerUrl: node.url,
      instanceId: node.instanceId,
      address: node.address,
      udpPort: node.udpPort,
      token,
      createdAt: this.now(),
      delivered: false,
      error: undefined,
    }
    this.outgoing.set(requestId, pending)
    this.lastOutcome = undefined
    const extra = {
      requestId,
      token,
      from: {
        name: this.config.name,
        port: this.config.listen?.port ?? 0,
        tls: false,
      },
    }
    this.#sendUnicast('pair-request', extra, pending.address, pending.udpPort)
    const retryTimer = setTimeout(() => {
      if (this.outgoing.has(requestId)) {
        this.#sendUnicast('pair-request', extra, pending.address, pending.udpPort)
      }
    }, 350)
    retryTimer.unref?.()
    return this.#snapshot()
  }

  /**
   * Approve a pending incoming pairing request. The requester is added through
   * the normal config editor, then the requester is told to add this node too.
   * @param {string} requestId - Pending request ID shown in the settings page.
   * @returns {Promise<object>} Details of the approved request.
   */
  async approve(requestId) {
    this.#prune()
    const pending = this.incoming.get(requestId)
    if (pending === undefined) {
      throw new LanDiscoveryError('lan_request_not_found', 'The pairing request has expired or was already handled.')
    }
    if (this.config.peers.some((peer) => peer.name === pending.fromName)) {
      throw new LanDiscoveryError('lan_already_configured', `A peer named "${pending.fromName}" is already configured.`)
    }
    await this.addPeer({ name: pending.fromName, url: pending.fromUrl, token: pending.token })
    this.incoming.delete(requestId)
    await this.#sendEphemeral(
      'pair-approved',
      { requestId, token: pending.token, from: { name: this.config.name } },
      pending.replyAddress,
      pending.replyPort,
    )
    return { requestId, peerName: pending.fromName, peerUrl: pending.fromUrl }
  }

  /**
   * Reject an incoming pairing request and tell the requester.
   * @param {string} requestId - Pending request ID.
   * @returns {Promise<object>} Current discovery state.
   */
  async reject(requestId) {
    this.#prune()
    const pending = this.incoming.get(requestId)
    if (pending !== undefined) {
      this.incoming.delete(requestId)
      await this.#sendEphemeral(
        'pair-rejected',
        { requestId, token: pending.token },
        pending.replyAddress,
        pending.replyPort,
      )
    }
    return this.#snapshot()
  }

  /**
   * Cancel an outgoing pairing request and tell the target to withdraw it.
   * @param {string} requestId - Outgoing request ID.
   * @returns {Promise<object>} Current discovery state.
   */
  async cancel(requestId) {
    const pending = this.outgoing.get(requestId)
    if (pending !== undefined) {
      this.outgoing.delete(requestId)
      await this.#sendEphemeral(
        'pair-cancel',
        { requestId, token: pending.token },
        pending.address,
        pending.udpPort,
      )
    }
    return this.#snapshot()
  }

  /**
   * Validate the shared fields of a discovery packet.
   * @param {unknown} message - Parsed packet.
   * @returns {object | undefined} Valid message, or undefined when it must be ignored.
   */
  #validMessage(message) {
    if (message === null || typeof message !== 'object' || Array.isArray(message)) return undefined
    if (message.magic !== LAN_MAGIC || message.protocol !== LAN_PROTOCOL_VERSION) return undefined
    if (typeof message.kind !== 'string' || typeof message.instanceId !== 'string') return undefined
    if (message.instanceId.length === 0 || message.instanceId.length > 128) return undefined
    return message
  }

  /**
   * @param {unknown} node - `node` member of an announce or probe.
   * @returns {{ name: string, port: number, tls: boolean } | undefined} Validated own-node descriptor.
   */
  #validNodeDescriptor(node) {
    if (node === null || typeof node !== 'object' || Array.isArray(node)) return undefined
    if (!isValidNodeName(node.name) || !Number.isInteger(node.port) || node.port < 1 || node.port > 65535) return undefined
    if (!isBoolean(node.tls)) return undefined
    return { name: node.name, port: node.port, tls: node.tls }
  }

  /**
   * @param {unknown} requestId - Pair request ID.
   * @param {unknown} token - Proposed shared token.
   * @returns {boolean} Whether both fields are well-formed.
   */
  #validPairClaim(requestId, token) {
    return isValidRequestId(requestId) && isValidPeerToken(token)
  }

  /**
   * Process one incoming UDP datagram.
   * @param {Buffer} buffer - Datagram bytes.
   * @param {import('node:dgram').RemoteInfo} rinfo - UDP source.
   */
  async #handlePacket(buffer, rinfo) {
    let message
    try {
      message = JSON.parse(buffer.toString('utf8'))
    } catch {
      return
    }
    const valid = this.#validMessage(message)
    if (valid === undefined) return
    try {
      if (valid.kind === 'announce' || valid.kind === 'probe') {
        await this.#handleDiscovery(valid, rinfo)
        return
      }
      if (valid.kind === 'pair-request') {
        await this.#handlePairRequest(valid, rinfo)
        return
      }
      if (valid.kind === 'pair-received') {
        this.#handlePairReceived(valid)
        return
      }
      if (valid.kind === 'pair-approved') {
        await this.#handlePairApproved(valid)
        return
      }
      if (valid.kind === 'pair-rejected') {
        this.#handlePairRejected(valid)
        return
      }
      if (valid.kind === 'pair-cancel') {
        this.#handlePairCancel(valid)
      }
    } catch (error) {
      this.lastError = error instanceof Error ? error.message : String(error)
      this.logger?.warn?.(`[dsh-peer-link] LAN packet failed: ${this.lastError}`)
    }
  }

  /**
   * Record a discovered node and answer probes with our own announcement.
   * @param {object} message - Valid announce/probe packet.
   * @param {import('node:dgram').RemoteInfo} rinfo - UDP source.
   */
  async #handleDiscovery(message, rinfo) {
    if (message.instanceId === this.instanceId) return
    const node = this.#validNodeDescriptor(message.node)
    if (node === undefined) return
    const address = normalizeRemoteAddress(rinfo.address)
    const url = `${node.tls ? 'https' : 'http'}://${urlHost(address)}:${node.port}`
    if (this.nodes.size >= MAX_NODES && !this.nodes.has(message.instanceId)) {
      this.#prune()
      if (this.nodes.size >= MAX_NODES) return
    }
    this.nodes.set(message.instanceId, {
      instanceId: message.instanceId,
      name: node.name,
      url,
      address,
      port: node.port,
      udpPort: rinfo.port,
      tls: node.tls,
      lastSeen: this.now(),
    })
    if (message.kind === 'probe' && this.socket !== undefined) {
      this.#sendUnicast(
        'announce',
        { node: this.#selfInfo() },
        rinfo.address,
        rinfo.port,
      )
    }
  }

  /**
   * Queue an incoming pairing request for explicit owner approval.
   * @param {object} message - Valid pair-request packet.
   * @param {import('node:dgram').RemoteInfo} rinfo - UDP source.
   */
  async #handlePairRequest(message, rinfo) {
    if (!this.#validPairClaim(message.requestId, message.token)) return
    if (message.from === null || typeof message.from !== 'object' || Array.isArray(message.from)) return
    const from = message.from
    if (!isValidNodeName(from.name)) return
    if (!Number.isInteger(from.port) || from.port < 1 || from.port > 65535) return
    if (!isBoolean(from.tls)) return
    const address = normalizeRemoteAddress(rinfo.address)
    const fromUrl = `${from.tls ? 'https' : 'http'}://${urlHost(address)}:${from.port}`
    if (!this.incoming.has(message.requestId) && this.incoming.size >= MAX_PENDING) {
      this.#prune()
      if (this.incoming.size >= MAX_PENDING) return
    }
    if (!this.incoming.has(message.requestId)) {
      this.incoming.set(message.requestId, {
        requestId: message.requestId,
        fromName: from.name,
        fromUrl,
        token: message.token,
        replyAddress: address,
        replyPort: rinfo.port,
        receivedAt: this.now(),
      })
    }
    // Tell the requester that this node saw the request.
    if (this.socket !== undefined) {
      this.#sendUnicast(
        'pair-received',
        { requestId: message.requestId, token: message.token },
        address,
        rinfo.port,
      )
    }
  }

  /**
   * @param {object} message - Valid pair-received packet.
   */
  #handlePairReceived(message) {
    if (!this.#validPairClaim(message.requestId, message.token)) return
    const pending = this.outgoing.get(message.requestId)
    if (pending !== undefined && pending.token === message.token) pending.delivered = true
  }

  /**
   * Complete the requester side after the target approved the request.
   * @param {object} message - Valid pair-approved packet.
   */
  async #handlePairApproved(message) {
    if (!this.#validPairClaim(message.requestId, message.token)) return
    const pending = this.outgoing.get(message.requestId)
    if (pending === undefined || pending.token !== message.token) return
    if (message.from !== null && typeof message.from === 'object' && typeof message.from.name === 'string'
      && message.from.name !== pending.peerName) return
    if (pending.approving === true) return
    pending.approving = true
    try {
      await this.addPeer({ name: pending.peerName, url: pending.peerUrl, token: pending.token })
      this.outgoing.delete(message.requestId)
    } catch (error) {
      pending.approving = false
      pending.error = error instanceof Error ? error.message : String(error)
      this.lastError = pending.error
      this.logger?.warn?.(`[dsh-peer-link] Cannot add LAN peer "${pending.peerName}": ${pending.error}`)
    }
  }

  /**
   * @param {object} message - Valid pair-rejected packet.
   */
  #handlePairRejected(message) {
    if (!this.#validPairClaim(message.requestId, message.token)) return
    const pending = this.outgoing.get(message.requestId)
    if (pending === undefined || pending.token !== message.token) return
    this.outgoing.delete(message.requestId)
    this.lastOutcome = { kind: 'rejected', peerName: pending.peerName, at: this.now() }
  }

  /**
   * @param {object} message - Valid pair-cancel packet.
   */
  #handlePairCancel(message) {
    if (!this.#validPairClaim(message.requestId, message.token)) return
    const pending = this.incoming.get(message.requestId)
    if (pending === undefined || pending.token !== message.token) return
    this.incoming.delete(message.requestId)
  }
}
