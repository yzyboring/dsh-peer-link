import { randomBytes, randomUUID } from 'node:crypto'
import { normalizeConfig, PROTOCOL_VERSION } from './config.js'
import { ConfigValidationError } from './errors.js'
import { requestRemotePair } from './transport.js'
import { mergeRelayPeers, normalizeRelayOrigin, registerRelay } from './relay.js'

/** Owner-only DSH API routes used by the visual settings page. */
export const UI_API_PATHS = Object.freeze({
  state: '/api/peer-link/state',
  save: '/api/peer-link/save',
  inbox: '/api/peer-link/inbox',
  lan: '/api/peer-link/lan',
  remoteConnect: '/api/peer-link/remote-connect',
  relayConnect: '/api/peer-link/relay',
})

const MAX_BODY_BYTES = 64 * 1024

/**
 * Normalize an external node address to an HTTP(S) origin.
 * Bare IP/host input uses HTTPS and the plugin's default port 43871.
 * @param {unknown} value - User-provided address.
 * @returns {string} Normalized origin.
 */
function normalizeRemoteAddress(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new UiRequestError(400, 'invalid_request', 'A remote address is required.')
  }
  const text = value.trim()
  let url
  try {
    if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text)) {
      url = new URL(text)
    } else {
      url = new URL(`https://${text}`)
      if (url.port === '') url.port = '43871'
    }
  } catch {
    throw new UiRequestError(400, 'invalid_request', 'The remote address is not a valid URL.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new UiRequestError(400, 'invalid_request', 'The remote address must use http:// or https://.')
  }
  if (url.username !== '' || url.password !== '') {
    throw new UiRequestError(400, 'invalid_request', 'The remote address must not include credentials.')
  }
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    throw new UiRequestError(400, 'invalid_request', 'The remote address must be an origin without a path, query, or fragment.')
  }
  return url.origin
}

/**
 * A failure with an HTTP status and a stable code, suitable for the settings UI.
 */
export class UiRequestError extends Error {
  /**
   * @param {number} status - HTTP response status.
   * @param {string} code - Stable machine-readable error code.
   * @param {string} message - Human-readable explanation.
   * @param {Array<{ message: string, path?: PropertyKey[] }>} [issues] - Optional field issues.
   */
  constructor(status, code, message, issues) {
    super(message)
    this.name = 'UiRequestError'
    this.status = status
    this.code = code
    this.issues = issues
  }
}

/**
 * @param {number} status - HTTP status code.
 * @param {unknown} value - JSON-serializable response body.
 * @returns {Response} JSON response that browsers must not cache.
 */
function jsonResponse(status, value) {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  })
}

/**
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Validation issues.
 * @returns {string} One readable line per issue, prefixed by its field path.
 */
function describeIssues(issues) {
  return issues.map((issue) => {
    const path = Array.isArray(issue.path) && issue.path.length > 0
      ? issue.path.map(String).join('.')
      : ''
    return path.length > 0 ? `${path}: ${issue.message}` : issue.message
  }).join('; ')
}

/**
 * @param {unknown} error - Thrown value.
 * @returns {Response} A JSON error response that never includes a token or stack.
 */
function failureResponse(error) {
  if (error instanceof ConfigValidationError) {
    const issues = error.issues ?? [{ message: error.message }]
    return jsonResponse(400, {
      ok: false,
      error: { code: 'invalid_config', message: describeIssues(issues), issues },
    })
  }
  if (error instanceof UiRequestError) {
    return jsonResponse(error.status, {
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        ...(error.issues === undefined ? {} : { issues: error.issues }),
      },
    })
  }
  const message = error instanceof Error ? error.message : String(error)
  return jsonResponse(500, {
    ok: false,
    error: { code: 'internal_error', message },
  })
}

/**
 * The settings page's Host operations: read state, save complete config, and
 * prepare the inbox. All methods run for the local owner only because they are
 * registered on Connection's owner-only exact Fetch channel.
 */
export class PeerLinkUiService {
  /**
   * @param {{ config: object, link: object, ctx: object }} options - Live plugin dependency graph.
   */
  constructor({ config, link, ctx, lan }) {
    this.config = config
    this.link = link
    this.ctx = ctx
    this.lan = lan
  }

  /**
   * @returns {object} A detached copy of the active normalized config.
   */
  configSnapshot() {
    return JSON.parse(JSON.stringify(this.config))
  }

  /**
   * @returns {{ configEditor: boolean }} Which optional settings operations are available.
   */
  capabilities() {
    const getService = typeof this.ctx?.get === 'function' ? this.ctx.get.bind(this.ctx) : undefined
    return { configEditor: getService?.('configEditor') !== undefined }
  }

  /**
   * @param {{ probe?: boolean, signal?: AbortSignal }} [options] - Status options.
   * @returns {Promise<object>} The active config and optional node status.
   */
  async state({ probe = false, signal } = {}) {
    const status = await this.link.status({ probe, signal })
    return {
      ok: true,
      config: this.configSnapshot(),
      status,
      capabilities: this.capabilities(),
    }
  }

  /**
   * Validate and persist a complete config through the profile's normal config editor.
   * The resulting plugin reload owns the new listener, polling loop, and tools.
   * @param {unknown} raw - Complete candidate config from the settings form.
   * @returns {Promise<{ ok: true, saved: true }>} Whether the edit committed.
   */
  async save(raw) {
    const next = normalizeConfig(raw)
    const getService = typeof this.ctx?.get === 'function' ? this.ctx.get.bind(this.ctx) : undefined
    const editor = getService?.('configEditor')
    const entry = this.ctx?.fiber?.entry
    if (editor === undefined || entry === undefined) {
      throw new UiRequestError(
        503,
        'config_editor_unavailable',
        'This deployment has no editable profile configuration; change the plugin config file manually.',
      )
    }
    try {
      await editor.edit(entry, () => next)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new UiRequestError(400, 'save_failed', message)
    }
    return { ok: true, saved: true }
  }

  /**
   * @param {AbortSignal} [signal] - Optional request cancellation.
   * @returns {Promise<{ ok: true, inbox: { session_id: string, title: string, created: boolean } }>}
   *   The ensured inbox session.
   */
  async inbox(signal) {
    try {
      return { ok: true, inbox: await this.link.ensureInbox(signal) }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw new UiRequestError(400, 'inbox_failed', message)
    }
  }

  /**
   * @returns {Promise<{ ok: true, lan: object }>} Owner-visible LAN discovery state.
   */
  async lanState() {
    if (this.lan === undefined) {
      return {
        ok: true,
        lan: {
          available: false,
          reason: 'unavailable',
          discovering: false,
          port: null,
          error: null,
          nodes: [],
          incoming: [],
          outgoing: [],
          lastOutcome: null,
        },
      }
    }
    return { ok: true, lan: await this.lan.snapshot() }
  }

  /**
   * Run one explicit LAN action from the settings page.
   * @param {unknown} input - `{ action, instanceId?, requestId? }`.
   * @returns {Promise<object>} Result; approve omits snapshot because it hot-reloads the plugin.
   */
  async lanAction(input) {
    if (this.lan === undefined) {
      throw new UiRequestError(503, 'lan_unavailable', 'LAN discovery is not available in this deployment.')
    }
    if (input === null || typeof input !== 'object' || Array.isArray(input) || typeof input.action !== 'string') {
      throw new UiRequestError(400, 'invalid_request', 'A LAN action is required.')
    }
    const id = typeof input.requestId === 'string' ? input.requestId : undefined
    try {
      switch (input.action) {
        case 'scan':
          return { ok: true, lan: await this.lan.scan() }
        case 'pair': {
          if (typeof input.instanceId !== 'string' || input.instanceId.length === 0) {
            throw new UiRequestError(400, 'invalid_request', 'instanceId is required to pair.')
          }
          return { ok: true, lan: await this.lan.pair(input.instanceId) }
        }
        case 'approve': {
          if (id === undefined) throw new UiRequestError(400, 'invalid_request', 'requestId is required to approve.')
          return { ok: true, approved: true, ...(await this.lan.approve(id)) }
        }
        case 'reject': {
          if (id === undefined) throw new UiRequestError(400, 'invalid_request', 'requestId is required to reject.')
          return { ok: true, lan: await this.lan.reject(id) }
        }
        case 'cancel': {
          if (id === undefined) throw new UiRequestError(400, 'invalid_request', 'requestId is required to cancel.')
          return { ok: true, lan: await this.lan.cancel(id) }
        }
        default:
          throw new UiRequestError(400, 'invalid_request', `Unknown LAN action "${input.action}".`)
      }
    } catch (error) {
      if (error instanceof UiRequestError) throw error
      if (error !== null && typeof error === 'object' && typeof error.code === 'string' && error.code.startsWith('lan_')) {
        throw new UiRequestError(400, error.code, error.message)
      }
      throw error
    }
  }

  /**
   * Configure this node as a poller of a password-protected public node.
   * The remote node must have `remotePassword` set and be reachable at `address`.
   * @param {unknown} input - `{ address, password }`.
   * @returns {Promise<{ ok: true, peer: { name: string, url: string }, polling_interval_ms: number }>}
   *   The saved peer summary.
   */
  async remoteConnect(input) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw new UiRequestError(400, 'invalid_request', 'A remote address and password are required.')
    }
    const url = normalizeRemoteAddress(input.address)
    const password = typeof input.password === 'string' ? input.password.trim() : ''
    if (password.length === 0) {
      throw new UiRequestError(400, 'invalid_request', 'A remote connection password is required.')
    }
    const getService = typeof this.ctx?.get === 'function' ? this.ctx.get.bind(this.ctx) : undefined
    const editor = getService?.('configEditor')
    const entry = this.ctx?.fiber?.entry
    if (editor === undefined || entry === undefined) {
      throw new UiRequestError(503, 'config_editor_unavailable', 'This deployment has no editable profile configuration.')
    }
    const token = randomBytes(32).toString('hex')
    const requestId = randomUUID()
    const timeoutMs = Math.min(Math.max(this.config.requestTimeoutMs ?? 10_000, 10_000), 30_000)
    let response
    try {
      response = await requestRemotePair(
        { url },
        { protocol: PROTOCOL_VERSION, requestId, password, token, from: { name: this.config.name } },
        { timeoutMs },
      )
    } catch (error) {
      throw new UiRequestError(
        400,
        'remote_connect_failed',
        error instanceof Error ? error.message : String(error),
      )
    }
    const receiverName = response.node.name
    const existing = this.config.peers.find((peer) => peer.name === receiverName)
    if (existing !== undefined && existing.url !== url) {
      throw new UiRequestError(409, 'remote_pair_conflict', `A peer named "${receiverName}" is already configured.`)
    }
    const next = normalizeConfig({
      ...this.config,
      pollIntervalMs: Math.max(this.config.pollIntervalMs, 1_000),
      peers: [
        ...this.config.peers.filter((peer) => peer.name !== receiverName),
        { name: receiverName, url, token },
      ],
    })
    try {
      await editor.edit(entry, () => next)
    } catch (error) {
      throw new UiRequestError(400, 'remote_save_failed', error instanceof Error ? error.message : String(error))
    }
    return {
      ok: true,
      peer: { name: receiverName, url },
      polling_interval_ms: next.pollIntervalMs,
    }
  }

  /**
   * Connect this node to a public relay and save the currently known relay peers.
   * The background directory sync in index.js will add peers that join later.
   * @param {unknown} input - `{ url, password, previousUrl? }`. `previousUrl` edits an existing relay.
   * @returns {Promise<{ ok: true, clientId: string, peers: string[], relay_url: string }>}
   *   Relay registration summary.
   */
  async relayConnect(input) {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) {
      throw new UiRequestError(400, 'invalid_request', 'A relay URL and password are required.')
    }
    let url
    try {
      url = normalizeRelayOrigin(input.url)
    } catch (error) {
      throw new UiRequestError(400, 'invalid_request', error instanceof Error ? error.message : String(error))
    }
    const password = typeof input.password === 'string' ? input.password.trim() : ''
    if (password.length === 0) {
      throw new UiRequestError(400, 'invalid_request', 'A relay connection password is required.')
    }
    let previousUrl = null
    if (input.previousUrl !== undefined && input.previousUrl !== null && input.previousUrl !== '') {
      try {
        previousUrl = normalizeRelayOrigin(input.previousUrl)
      } catch (error) {
        throw new UiRequestError(400, 'invalid_request', error instanceof Error ? error.message : String(error))
      }
    }
    const getService = typeof this.ctx?.get === 'function' ? this.ctx.get.bind(this.ctx) : undefined
    const editor = getService?.('configEditor')
    const entry = this.ctx?.fiber?.entry
    if (editor === undefined || entry === undefined) {
      throw new UiRequestError(503, 'config_editor_unavailable', 'This deployment has no editable profile configuration.')
    }
    const existingRelays = Array.isArray(this.config.relays) ? this.config.relays : []
    const existingRelay = existingRelays.find((relay) => relay.url === url)
    const editingRelay = previousUrl === null
      ? undefined
      : existingRelays.find((relay) => relay.url === previousUrl)
    if (previousUrl !== null && editingRelay === undefined) {
      throw new UiRequestError(400, 'relay_not_found', 'The relay being edited is no longer configured.')
    }
    if (previousUrl !== null && previousUrl !== url && existingRelay !== undefined) {
      throw new UiRequestError(400, 'relay_exists', 'A relay with this URL is already configured.')
    }
    const currentRelay = editingRelay ?? existingRelay
    const clientId = currentRelay !== undefined
      ? currentRelay.clientId
      : randomBytes(16).toString('hex')
    const timeoutMs = Math.min(Math.max(this.config.requestTimeoutMs ?? 10_000, 10_000), 30_000)
    let result
    try {
      result = await registerRelay({
        url,
        secret: password,
        clientId,
        name: this.config.name,
        timeoutMs,
      })
    } catch (error) {
      throw new UiRequestError(400, 'relay_connect_failed', error instanceof Error ? error.message : String(error))
    }
    let nextRelays
    let nextPeers = this.config.peers
    if (previousUrl !== null) {
      nextRelays = existingRelays.map((relay) => relay.url === previousUrl
        ? { url, secret: password, clientId: result.clientId }
        : relay)
      nextPeers = this.config.peers.filter((peer) => peer.url !== previousUrl && peer.url !== url)
    } else if (existingRelay === undefined) {
      nextRelays = [...existingRelays, { url, secret: password, clientId: result.clientId }]
    } else {
      nextRelays = existingRelays.map((relay) => relay.url === url
        ? { url, secret: password, clientId: result.clientId }
        : relay)
    }
    const base = normalizeConfig({
      ...this.config,
      peers: nextPeers,
      relays: nextRelays,
      pollIntervalMs: Math.max(this.config.pollIntervalMs, 1_000),
    })
    const next = mergeRelayPeers(base, [{ url, peers: result.peers }]) ?? base
    try {
      await editor.edit(entry, () => next)
    } catch (error) {
      throw new UiRequestError(400, 'relay_save_failed', error instanceof Error ? error.message : String(error))
    }
    return {
      ok: true,
      clientId: result.clientId,
      peers: next.peers.filter((peer) => peer.url === url).map((peer) => peer.name),
      relay_url: url,
    }
  }
}

/**
 * @param {Request} request - Incoming Fetch request.
 * @returns {Promise<unknown>} Parsed JSON body.
 */
async function readJson(request) {
  const text = await request.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_BODY_BYTES) {
    throw new UiRequestError(413, 'body_too_large', 'The settings request is too large.')
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new UiRequestError(400, 'invalid_json', 'The settings request body is not valid JSON.')
  }
}

/**
 * Build the three Fetch handlers for a service instance.
 * @param {PeerLinkUiService} service - Host operations.
 * @returns {{ state: Function, save: Function, inbox: Function, lan: Function, remoteConnect: Function, relayConnect: Function }} Fetch route handlers.
 */
export function createUiHandlers(service) {
  return {
    /** @param {Request} request - GET /api/peer-link/state?probe=1 */
    async state(request) {
      try {
        const url = new URL(request.url)
        const probe = url.searchParams.get('probe') === '1' || url.searchParams.get('probe') === 'true'
        return jsonResponse(200, await service.state({ probe, signal: request.signal }))
      } catch (error) {
        return failureResponse(error)
      }
    },
    /** @param {Request} request - POST /api/peer-link/save with { config } */
    async save(request) {
      try {
        const body = await readJson(request)
        if (typeof body !== 'object' || body === null || Array.isArray(body) || !('config' in body)) {
          throw new UiRequestError(400, 'invalid_request', 'The request must include a config object.')
        }
        return jsonResponse(200, await service.save(body.config))
      } catch (error) {
        return failureResponse(error)
      }
    },
    /** @param {Request} request - POST /api/peer-link/inbox */
    async inbox(request) {
      try {
        return jsonResponse(200, await service.inbox(request.signal))
      } catch (error) {
        return failureResponse(error)
      }
    },
    /** @param {Request} request - GET/POST /api/peer-link/lan */
    async lan(request) {
      try {
        if (request.method === 'GET') return jsonResponse(200, await service.lanState())
        const body = await readJson(request)
        return jsonResponse(200, await service.lanAction(body))
      } catch (error) {
        return failureResponse(error)
      }
    },
    /** @param {Request} request - POST /api/peer-link/remote-connect */
    async remoteConnect(request) {
      try {
        const body = await readJson(request)
        return jsonResponse(200, await service.remoteConnect(body))
      } catch (error) {
        return failureResponse(error)
      }
    },
    /** @param {Request} request - POST /api/peer-link/relay */
    async relayConnect(request) {
      try {
        const body = await readJson(request)
        return jsonResponse(200, await service.relayConnect(body))
      } catch (error) {
        return failureResponse(error)
      }
    },
  }
}

/**
 * Register the settings page's Host API on DSH's owner-only exact Fetch channel.
 * The UI is optional: a host without Connection keeps the plugin's normal tools
 * and peer-link listener running without exposing this settings API.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Plugin context.
 * @param {{ config: object, link: object, lan?: object }} options - The active plugin's config, link, and LAN discovery.
 */
export function registerUiApi(ctx, { config, link, lan }) {
  if (typeof ctx.inject !== 'function') return
  ctx.inject(['connection'], (scope) => {
    const service = new PeerLinkUiService({ config, link, ctx, lan })
    const handlers = createUiHandlers(service)
    scope.effect(
      () => scope.connection.fetch.register({
        path: UI_API_PATHS.state,
        methods: ['GET'],
        requestBody: 'buffered',
        fetch: handlers.state,
      }),
      'dsh-peer-link: settings state API',
    )
    scope.effect(
      () => scope.connection.fetch.register({
        path: UI_API_PATHS.save,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: handlers.save,
      }),
      'dsh-peer-link: settings save API',
    )
    scope.effect(
      () => scope.connection.fetch.register({
        path: UI_API_PATHS.inbox,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: handlers.inbox,
      }),
      'dsh-peer-link: settings inbox API',
    )
    scope.effect(
      () => scope.connection.fetch.register({
        path: UI_API_PATHS.lan,
        methods: ['GET', 'POST'],
        requestBody: 'buffered',
        fetch: handlers.lan,
      }),
      'dsh-peer-link: LAN discovery API',
    )
    scope.effect(
      () => scope.connection.fetch.register({
        path: UI_API_PATHS.remoteConnect,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: handlers.remoteConnect,
      }),
      'dsh-peer-link: remote connection API',
    )
    scope.effect(
      () => scope.connection.fetch.register({
        path: UI_API_PATHS.relayConnect,
        methods: ['POST'],
        requestBody: 'buffered',
        fetch: handlers.relayConnect,
      }),
      'dsh-peer-link: relay connection API',
    )
  })
}
