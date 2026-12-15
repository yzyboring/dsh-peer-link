import http from 'node:http'
import https from 'node:https'
import { readFile } from 'node:fs/promises'
import { createHash, timingSafeEqual } from 'node:crypto'
import { PeerLinkError } from './errors.js'
import { isValidNodeName, isValidPeerToken } from './config.js'
import {
  DEDUPE_CAPACITY,
  MAX_PENDING_RESPONSE_BYTES,
  MAX_RESPONSE_BYTES,
  PENDING_RESPONSE_BUDGET,
  PROTOCOL_VERSION,
  ROUTE_PREFIX,
  isRecord,
  isValidMessageId,
  isValidSenderSessionId,
  messageDigest,
  utf8Bytes,
} from './protocol.js'
import { findPeerByToken, readBearerToken } from './security.js'

/** Enough for the protocol's worst-case bounded ack body with rejected entries. */
const ACK_BODY_LIMIT = 4 * 1024 * 1024
const REMOTE_PAIR_PATH = `${ROUTE_PREFIX}/remote-pair`

/**
 * @param {string} message - Human-facing error.
 * @param {number} status - HTTP status code.
 * @param {string} code - Stable lowercase error code.
 * @param {Record<string, string>} [headers] - Extra response headers.
 * @returns {PeerLinkError} Error carrying an HTTP status.
 */
function httpProblem(message, status, code, headers) {
  const error = new PeerLinkError(message, code, { status })
  if (headers !== undefined) error.headers = headers
  return error
}

/**
 * @param {http.ServerResponse} res - Response.
 * @param {number} status - HTTP status code.
 * @param {unknown} payload - JSON-serializable body.
 * @param {Record<string, string>} [headers] - Extra response headers.
 */
function sendJson(res, status, payload, headers = {}) {
  if (res.headersSent) {
    res.end()
    return
  }
  const data = Buffer.from(JSON.stringify(payload), 'utf8')
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'content-length': String(data.length),
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...headers,
  })
  res.end(data)
}

/**
 * @param {http.ServerResponse} res - Response.
 * @param {number} status - HTTP status code.
 * @param {string} code - Stable error code.
 * @param {string} message - Human-facing error.
 * @param {Record<string, string>} [headers] - Extra response headers.
 */
function sendProblem(res, status, code, message, headers = {}) {
  sendJson(res, status, { error: { code, message } }, headers)
}

/**
 * Compare two pairing passwords without leaking their contents through timing.
 * @param {unknown} supplied - Password supplied by a remote node.
 * @param {string} expected - Configured remote pairing password.
 * @returns {boolean} Whether they are equal.
 */
function sameRemotePassword(supplied, expected) {
  if (typeof supplied !== 'string' || typeof expected !== 'string') return false
  const left = createHash('sha256').update(supplied).digest()
  const right = createHash('sha256').update(expected).digest()
  return timingSafeEqual(left, right)
}

/**
 * @param {http.IncomingMessage} req - Incoming request.
 * @param {number} limit - Maximum accepted body bytes.
 * @returns {Promise<unknown>} Parsed JSON value.
 */
function readJsonBody(req, limit) {
  const declared = Number(req.headers['content-length'])
  if (Number.isFinite(declared) && declared > limit) {
    req.resume()
    return Promise.reject(httpProblem(
      `Request body is larger than the configured limit of ${limit} bytes`,
      413,
      'payload_too_large',
      { connection: 'close' },
    ))
  }
  return new Promise((resolve, reject) => {
    const chunks = []
    let size = 0
    let settled = false
    const fail = (error) => {
      if (settled) return
      settled = true
      reject(error)
    }
    req.on('data', (chunk) => {
      if (settled) return
      size += chunk.length
      if (size > limit) {
        fail(httpProblem(
          `Request body is larger than the configured limit of ${limit} bytes`,
          413,
          'payload_too_large',
          { connection: 'close' },
        ))
        req.resume()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (settled) return
      settled = true
      const text = Buffer.concat(chunks).toString('utf8')
      if (text.trim().length === 0) {
        reject(httpProblem('Request body must be a JSON object', 400, 'invalid_json'))
        return
      }
      try {
        resolve(JSON.parse(text))
      } catch {
        reject(httpProblem('Request body is not valid JSON', 400, 'invalid_json'))
      }
    })
    req.on('error', (error) => fail(httpProblem(`Failed to read request body: ${error.message}`, 400, 'bad_request', { connection: 'close' })))
  })
}

/**
 * @param {unknown} body - Parsed request body.
 * @param {{ name: string, token: string, url: string, caFile?: string }} peer - Authenticated peer.
 * @param {number} maxMessageBytes - Configured text byte limit.
 * @returns {{ id: string, text: string, senderSessionId: string | undefined }} Parsed message.
 */
export function parseInboundMessage(body, peer, maxMessageBytes) {
  if (!isRecord(body)) throw httpProblem('Request body must be a JSON object', 400, 'invalid_request')
  if (body.protocol !== PROTOCOL_VERSION) {
    throw httpProblem(
      `Unsupported protocol version; this node speaks version ${PROTOCOL_VERSION}`,
      400,
      'unsupported_protocol',
    )
  }
  if (!isValidMessageId(body.id)) {
    throw httpProblem('Message id must be 8–128 visible ASCII characters', 400, 'invalid_message_id')
  }
  if (body.from !== peer.name) {
    throw httpProblem(
      `The "from" field must equal the configured peer name "${peer.name}" for the presented token`,
      403,
      'sender_mismatch',
    )
  }
  if (typeof body.text !== 'string' || body.text.trim().length === 0) {
    throw httpProblem('Message text must contain non-whitespace text', 400, 'invalid_message')
  }
  if (utf8Bytes(body.text) > maxMessageBytes) {
    throw httpProblem(
      `Message text is larger than the configured limit of ${maxMessageBytes} UTF-8 bytes`,
      413,
      'message_too_large',
    )
  }
  let senderSessionId
  if (body.senderSessionId !== undefined && body.senderSessionId !== null) {
    if (!isValidSenderSessionId(body.senderSessionId)) {
      throw httpProblem('senderSessionId must be 1–128 visible ASCII characters', 400, 'invalid_sender_session_id')
    }
    senderSessionId = body.senderSessionId
  }
  return { id: body.id, text: body.text, senderSessionId }
}

/**
 * Load the server certificate and key.
 * @param {{ certFile: string, keyFile: string } | undefined} tls - TLS file config.
 * @returns {Promise<{ cert: Buffer, key: Buffer } | null>} Node TLS options.
 */
async function loadServerTls(tls) {
  if (tls === undefined) return null
  try {
    const [cert, key] = await Promise.all([readFile(tls.certFile), readFile(tls.keyFile)])
    return { cert, key }
  } catch (error) {
    throw new PeerLinkError(
      `Cannot read TLS certificate or key (${tls.certFile}, ${tls.keyFile}): ${error.message}`,
      'tls_material_unreadable',
      { cause: error },
    )
  }
}

/**
 * Load an optional custom CA bundle for one HTTPS peer.
 * @param {{ caFile?: string, name: string, url: string }} peer - Peer config.
 * @returns {Promise<Buffer | undefined>} CA bytes.
 */
async function loadPeerCa(peer) {
  if (peer.caFile === undefined) return undefined
  try {
    return await readFile(peer.caFile)
  } catch (error) {
    throw new PeerLinkError(
      `Cannot read caFile for peer "${peer.name}" (${peer.caFile}): ${error.message}`,
      'peer_ca_unreadable',
      { cause: error },
    )
  }
}

/**
 * Start the authenticated peer-link HTTP(S) listener.
 * @param {object} options - Listener options.
 * @param {{ host: string, port: number, tls?: { certFile: string, keyFile: string } }} options.listen - Bind config.
 * @param {string} options.nodeName - This node's name.
 * @param {readonly { name: string, token: string, url?: string, caFile?: string }[]} options.peers - Peers allowed to authenticate.
 * @param {number} options.maxMessageBytes - Inbound message text byte limit.
 * @param {number} options.rateLimitPerMinute - Per-peer message request limit.
 * @param {() => Promise<{ sessionId: string | null, title: string }>} options.onInfo - Read inbox metadata without creating a session.
 * @param {(peer: object, message: { id: string, text: string, senderSessionId: string | undefined }) => Promise<{ sessionId: string, title: string }>} options.onMessage - Deliver a validated message.
 * @param {(peer: object) => Promise<object[]> | object[]} options.onPending - Return pull-only messages queued for this peer.
 * @param {(peer: object, ids: string[], rejected: Array<{ id: string, code?: string, reason: string }>) => Promise<{ acknowledged: string[], rejected: string[], remaining: number }> | { acknowledged: string[], rejected: string[], remaining: number }} options.onAck - Forget acknowledged/rejected queued messages.
 * @param {{ password: string, prepare: (peer: { name: string, token: string }) => Promise<{ already: boolean, next?: object }> | { already: boolean, next?: object }, commit: (next: object) => Promise<void> }} [options.remotePairing] - Optional password-authenticated remote pairing callbacks.
 * @param {{ warn?: Function, error?: Function } | undefined} [options.logger] - Optional logger.
 * @returns {Promise<{ host: string, port: number, secure: boolean, close: () => Promise<void> }>} Running server handle.
 */
export async function startPeerServer({
  listen,
  nodeName,
  peers,
  maxMessageBytes,
  rateLimitPerMinute,
  onInfo,
  onMessage,
  onPending,
  onAck,
  remotePairing,
  logger,
}) {
  // JSON escaping can expand one text byte to six bytes (`\u0000`).
  const bodyLimit = Math.min(1024 * 1024, maxMessageBytes * 6 + 8192)
  const tls = await loadServerTls(listen.tls)
  /** @type {Map<string, { digest: string, receipt: object }>} */
  const receipts = new Map()
  /** @type {Map<string, Promise<object>>} */
  const pending = new Map()
  /** @type {Map<string, { count: number, resetAt: number }>} */
  const rateBuckets = new Map()

  /**
   * @param {string} peerName - Authenticated peer name.
   * @returns {{ allowed: boolean, retryAfter?: number }} Rate decision.
   */
  const consumeRate = (peerName) => {
    const now = Date.now()
    let bucket = rateBuckets.get(peerName)
    if (bucket === undefined || now >= bucket.resetAt) {
      bucket = { count: 0, resetAt: now + 60_000 }
      rateBuckets.set(peerName, bucket)
    }
    if (bucket.count >= rateLimitPerMinute) {
      return { allowed: false, retryAfter: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) }
    }
    bucket.count += 1
    return { allowed: true }
  }

  /**
   * Store a receipt and evict the oldest entries after the cap.
   * @param {string} key - Peer name plus message ID.
   * @param {{ digest: string, receipt: object }} entry - Cached receipt.
   */
  const rememberReceipt = (key, entry) => {
    receipts.set(key, entry)
    while (receipts.size > DEDUPE_CAPACITY) {
      const oldest = receipts.keys().next().value
      if (oldest === undefined) break
      receipts.delete(oldest)
    }
  }

  /**
   * Deduplicate and deliver one validated message. Concurrent retries with the
   * same sender + message ID wait for the first attempt and share its receipt.
   * @param {{ name: string }} peer - Authenticated peer.
   * @param {{ id: string, text: string, senderSessionId: string | undefined }} message - Validated message.
   * @returns {Promise<{ receipt: object, duplicate: boolean }>} Delivery result.
   */
  const acceptMessage = async (peer, message) => {
    const key = `${peer.name}\u0000${message.id}`
    const digest = messageDigest(message.text)
    const cached = receipts.get(key)
    if (cached !== undefined) {
      if (cached.digest !== digest) {
        throw httpProblem('This message ID was already used with different text', 409, 'message_id_conflict')
      }
      return { receipt: cached.receipt, duplicate: true }
    }
    const inFlight = pending.get(key)
    if (inFlight !== undefined) {
      const receipt = await inFlight
      const seen = receipts.get(key)
      if (seen !== undefined && seen.digest !== digest) {
        throw httpProblem('This message ID was already used with different text', 409, 'message_id_conflict')
      }
      return { receipt, duplicate: true }
    }
    const work = (async () => {
      const receivedAt = Date.now()
      const destination = await onMessage(peer, message)
      const receipt = {
        accepted: true,
        messageId: message.id,
        peer: peer.name,
        inbox: { sessionId: destination.sessionId, title: destination.title },
        receivedAt,
      }
      rememberReceipt(key, { digest, receipt })
      return receipt
    })()
    pending.set(key, work)
    try {
      return { receipt: await work, duplicate: false }
    } finally {
      pending.delete(key)
    }
  }

  /**
   * @param {http.IncomingMessage} req - Request.
   * @param {http.ServerResponse} res - Response.
   */
  const handler = async (req, res) => {
    try {
      let pathname
      try {
        pathname = new URL(req.url ?? '/', 'http://localhost').pathname
      } catch {
        throw httpProblem('Malformed request URL', 400, 'bad_request')
      }
      const infoPath = `${ROUTE_PREFIX}/info`
      const messagePath = `${ROUTE_PREFIX}/messages`
      const pendingPath = `${ROUTE_PREFIX}/pending`
      const ackPath = `${ROUTE_PREFIX}/ack`
      if (pathname !== infoPath && pathname !== messagePath && pathname !== pendingPath && pathname !== ackPath
        && pathname !== REMOTE_PAIR_PATH) {
        throw httpProblem('Not found', 404, 'not_found')
      }
      if ((pathname === infoPath || pathname === pendingPath) && req.method !== 'GET') {
        throw httpProblem('Method not allowed', 405, 'method_not_allowed', { allow: 'GET' })
      }
      if ((pathname === messagePath || pathname === ackPath) && req.method !== 'POST') {
        throw httpProblem('Method not allowed', 405, 'method_not_allowed', { allow: 'POST' })
      }
      if (pathname === REMOTE_PAIR_PATH && req.method !== 'POST') {
        throw httpProblem('Method not allowed', 405, 'method_not_allowed', { allow: 'POST' })
      }
      if (pathname === REMOTE_PAIR_PATH) {
        if (remotePairing === undefined) throw httpProblem('Not found', 404, 'not_found')
        const remoteRate = consumeRate(`remote-pair:${req.socket.remoteAddress ?? 'unknown'}`)
        if (!remoteRate.allowed) {
          throw httpProblem(
            `Too many remote pairing attempts; retry after ${remoteRate.retryAfter ?? 60} seconds`,
            429,
            'rate_limited',
            { 'retry-after': String(remoteRate.retryAfter ?? 60) },
          )
        }
        if (typeof req.headers['content-type'] !== 'string'
          || req.headers['content-type'].split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
          throw httpProblem('Content-Type must be application/json', 415, 'unsupported_media_type')
        }
        const body = await readJsonBody(req, 16 * 1024)
        if (!isRecord(body) || body.protocol !== PROTOCOL_VERSION
          || !isRecord(body.from) || !isValidNodeName(body.from.name)
          || !isValidPeerToken(body.token) || typeof body.password !== 'string'
          || typeof body.requestId !== 'string' || !/^[\x21-\x7e]{8,128}$/.test(body.requestId)) {
          throw httpProblem('Invalid remote pairing request', 400, 'invalid_remote_pair_request')
        }
        if (!sameRemotePassword(body.password, remotePairing.password)) {
          throw httpProblem('Invalid remote pairing password', 401, 'invalid_remote_password')
        }
        let prepared
        try {
          prepared = await remotePairing.prepare({ name: body.from.name, token: body.token })
        } catch (error) {
          throw httpProblem(error instanceof Error ? error.message : String(error), 409, 'remote_pair_rejected')
        }
        let finishWait
        if (prepared.already !== true) {
          finishWait = new Promise((resolve) => {
            let done = false
            const finish = () => {
              if (done) return
              done = true
              clearTimeout(timer)
              resolve()
            }
            const timer = setTimeout(finish, 1_000)
            timer.unref?.()
            res.once('finish', finish)
            res.once('close', finish)
          })
        }
        sendJson(res, 200, {
          protocol: PROTOCOL_VERSION,
          accepted: true,
          node: { name: nodeName },
          requestId: body.requestId,
        })
        if (finishWait !== undefined) {
          await finishWait
          try {
            await remotePairing.commit(prepared.next)
          } catch (error) {
            logger?.error?.(`[dsh-peer-link] Remote pairing config commit failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        }
        return
      }
      const token = readBearerToken(req.headers.authorization)
      const peer = token === undefined ? undefined : findPeerByToken(peers, token)
      if (peer === undefined) {
        throw httpProblem(
          token === undefined ? 'Missing bearer token' : 'Invalid bearer token',
          401,
          'unauthorized',
          { 'www-authenticate': 'Bearer realm="dsh-peer-link"' },
        )
      }
      if (pathname === infoPath) {
        const inbox = await onInfo(peer)
        sendJson(res, 200, {
          protocol: PROTOCOL_VERSION,
          node: { name: nodeName },
          inbox: { sessionId: inbox.sessionId, title: inbox.title },
        })
        return
      }
      if (pathname === pendingPath) {
        const pendingMessages = await onPending(peer)
        const messages = []
        let budget = 0
        for (const message of pendingMessages) {
          const size = Buffer.byteLength(JSON.stringify(message), 'utf8') + 1
          if (messages.length > 0 && budget + size > PENDING_RESPONSE_BUDGET) break
          messages.push(message)
          budget += size
        }
        sendJson(res, 200, {
          protocol: PROTOCOL_VERSION,
          node: { name: nodeName },
          messages,
        })
        return
      }
      if (pathname === ackPath) {
        if (typeof req.headers['content-type'] !== 'string'
          || req.headers['content-type'].split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
          throw httpProblem('Content-Type must be application/json', 415, 'unsupported_media_type')
        }
        const body = await readJsonBody(req, ACK_BODY_LIMIT)
        const rejectedInput = isRecord(body) ? (body.rejected ?? []) : []
        const rejectedValid = Array.isArray(rejectedInput)
          && rejectedInput.length <= DEDUPE_CAPACITY
          && rejectedInput.every(item => isRecord(item)
            && isValidMessageId(item.id)
            && typeof item.reason === 'string' && item.reason.trim().length > 0
            && item.reason.length <= 1000
            && (item.code === undefined
              || (typeof item.code === 'string' && item.code.length > 0 && item.code.length <= 80)))
        if (!isRecord(body) || body.protocol !== PROTOCOL_VERSION || !Array.isArray(body.ids)
          || body.ids.length > DEDUPE_CAPACITY || !body.ids.every(isValidMessageId) || !rejectedValid) {
          throw httpProblem('Ack body must contain protocol, bounded ids, and optional bounded rejected entries', 400, 'invalid_ack')
        }
        const ids = [...new Set(body.ids)]
        const rejected = rejectedInput.map(item => ({
          id: item.id,
          reason: item.reason,
          ...(item.code === undefined ? {} : { code: item.code }),
        }))
        const outcome = await onAck(peer, ids, rejected)
        sendJson(res, 200, {
          protocol: PROTOCOL_VERSION,
          node: { name: nodeName },
          acknowledged: outcome.acknowledged,
          rejected: outcome.rejected,
          remaining: outcome.remaining,
        })
        return
      }

      const rate = consumeRate(peer.name)
      if (!rate.allowed) {
        throw httpProblem(
          `Too many messages from this peer; retry after ${rate.retryAfter ?? 60} seconds`,
          429,
          'rate_limited',
          { 'retry-after': String(rate.retryAfter ?? 60) },
        )
      }
      if (typeof req.headers['content-type'] !== 'string'
        || req.headers['content-type'].split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
        throw httpProblem('Content-Type must be application/json', 415, 'unsupported_media_type')
      }
      const body = await readJsonBody(req, bodyLimit)
      const message = parseInboundMessage(body, peer, maxMessageBytes)
      const { receipt, duplicate } = await acceptMessage(peer, message)
      sendJson(res, duplicate ? 200 : 202, { ...receipt, duplicate })
    } catch (error) {
      const status = error instanceof PeerLinkError && typeof error.status === 'number' ? error.status : 503
      const code = error instanceof PeerLinkError ? error.code : 'internal_error'
      const message = error instanceof Error ? error.message : String(error)
      if (status >= 500) logger?.error?.(`[dsh-peer-link] request failed: ${message}`)
      if (!res.headersSent) {
        sendProblem(
          res,
          status,
          status >= 500 && !(error instanceof PeerLinkError) ? 'internal_error' : code,
          status >= 500 && !(error instanceof PeerLinkError) ? 'Internal peer-link error' : message,
          error instanceof PeerLinkError && error.headers !== undefined ? error.headers : {},
        )
      } else {
        res.end()
      }
    }
  }

  const server = tls === null ? http.createServer(handler) : https.createServer(tls, handler)
  server.headersTimeout = 15_000
  server.requestTimeout = 30_000
  server.keepAliveTimeout = 5_000

  let rejectStart
  server.on('error', (error) => {
    if (rejectStart !== undefined) {
      const reject = rejectStart
      rejectStart = undefined
      reject(error)
    } else {
      logger?.error?.(`[dsh-peer-link] listener error: ${error.message}`)
    }
  })
  await new Promise((resolve, reject) => {
    rejectStart = reject
    server.once('listening', () => {
      rejectStart = undefined
      resolve()
    })
    server.listen(listen.port, listen.host)
  }).catch((error) => {
    throw new PeerLinkError(
      `Cannot listen on ${listen.host}:${listen.port}: ${error.message}`,
      'listen_failed',
      { cause: error },
    )
  })

  const address = server.address()
  const port = typeof address === 'object' && address !== null ? address.port : listen.port
  let closed = false
  return {
    host: listen.host,
    port,
    secure: tls !== null,
    async close() {
      if (closed) return
      closed = true
      await new Promise((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections?.()
      })
    },
  }
}

/**
 * @param {unknown} reason - Abort reason.
 * @returns {Error} An Error suitable for propagation.
 */
function abortError(reason) {
  if (reason instanceof Error) return reason
  const error = new Error(reason === undefined ? 'Peer request cancelled' : String(reason))
  error.name = 'AbortError'
  return error
}

/**
 * @param {unknown} error - Low-level socket/TLS error.
 * @param {{ name: string, url: string }} peer - Peer being contacted.
 * @param {{ timedOut: boolean, timeoutMs: number, signal: AbortSignal | undefined }} context - Request cancellation facts.
 * @returns {Error} Typed, actionable error.
 */
function mapTransportError(error, peer, context) {
  if (context.timedOut) {
    return new PeerLinkError(
      `Timed out after ${context.timeoutMs} ms contacting peer "${peer.name}" at ${peer.url}`,
      'peer_timeout',
      { cause: error },
    )
  }
  if (context.signal?.aborted) return abortError(context.signal.reason)
  if (error instanceof PeerLinkError) return error
  const code = isRecord(error) && typeof error.code === 'string' ? error.code : undefined
  if (code === 'ECONNREFUSED') {
    return new PeerLinkError(`Peer "${peer.name}" refused the connection at ${peer.url}`, 'peer_unreachable', { cause: error })
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return new PeerLinkError(`Cannot resolve the host name for peer "${peer.name}" (${peer.url})`, 'peer_unreachable', { cause: error })
  }
  if (typeof code === 'string' && /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY/.test(code)) {
    return new PeerLinkError(
      `TLS verification failed for peer "${peer.name}" at ${peer.url}: ${error.message}. Configure the correct CA via caFile or use a trusted certificate.`,
      'peer_tls',
      { cause: error },
    )
  }
  const message = error instanceof Error ? error.message : String(error)
  return new PeerLinkError(`Cannot reach peer "${peer.name}" at ${peer.url}: ${message}`, 'peer_unreachable', { cause: error })
}

/**
 * Perform one authenticated JSON request against a configured peer.
 * @param {{ name: string, url: string, token: string, caFile?: string }} peer - Peer config.
 * @param {{ path: string, method?: string, body?: unknown, timeoutMs?: number, signal?: AbortSignal, maxResponseBytes?: number }} options - Request options.
 * @returns {Promise<{ status: number, body: unknown }>} Validated transport result (HTTP 2xx only).
 */
export async function requestPeer(peer, {
  path,
  method = 'GET',
  body,
  timeoutMs = 10_000,
  signal,
  maxResponseBytes = MAX_RESPONSE_BYTES,
}) {
  if (signal?.aborted) throw abortError(signal.reason)
  const url = new URL(path, peer.url)
  const client = url.protocol === 'https:' ? https : http
  const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body), 'utf8')
  /** @type {Record<string, string | number>} */
  const headers = {
    accept: 'application/json',
    authorization: `Bearer ${peer.token}`,
  }
  if (payload !== undefined) {
    headers['content-type'] = 'application/json'
    headers['content-length'] = payload.length
  }
  /** @type {Record<string, unknown>} */
  const requestOptions = { method, headers }
  if (url.protocol === 'https:') {
    const ca = await loadPeerCa(peer)
    if (ca !== undefined) requestOptions.ca = ca
  }
  // `loadPeerCa` may yield; a cancellation that arrives during that read must
  // win before any request is dispatched.
  if (signal?.aborted) throw abortError(signal.reason)

  const controller = new AbortController()
  let timedOut = false
  let timer
  const onAbort = () => controller.abort(signal?.reason)
  signal?.addEventListener('abort', onAbort, { once: true })
  requestOptions.signal = controller.signal

  return await new Promise((resolve, reject) => {
    let settled = false
    const finish = (fn, value) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      signal?.removeEventListener('abort', onAbort)
      fn(value)
    }
    const request = client.request(url, requestOptions, (response) => {
      const status = response.statusCode ?? 0
      const chunks = []
      let size = 0
      response.on('data', (chunk) => {
        if (settled) return
        size += chunk.length
        if (size > maxResponseBytes) {
          response.destroy()
          finish(reject, new PeerLinkError(
            `Response from peer "${peer.name}" is larger than ${maxResponseBytes} bytes`,
            'peer_response_too_large',
          ))
          return
        }
        chunks.push(chunk)
      })
      response.on('error', (error) => {
        finish(reject, mapTransportError(error, peer, { timedOut, timeoutMs, signal }))
      })
      response.on('end', () => {
        if (settled) return
        const text = Buffer.concat(chunks).toString('utf8')
        let parsed = null
        try {
          parsed = text.length === 0 ? null : JSON.parse(text)
        } catch {
          // Non-JSON responses are reported below with a bounded excerpt.
        }
        if (status < 200 || status >= 300) {
          const remoteCode = isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.code === 'string'
            ? parsed.error.code
            : undefined
          const remoteMessage = isRecord(parsed) && isRecord(parsed.error) && typeof parsed.error.message === 'string'
            ? parsed.error.message
            : (text.slice(0, 300) || response.statusMessage || 'request failed')
          finish(reject, new PeerLinkError(
            `Peer "${peer.name}" rejected the request (HTTP ${status}${remoteCode === undefined ? '' : `, ${remoteCode}`}): ${remoteMessage}`,
            remoteCode === undefined ? 'peer_http_error' : `peer_${remoteCode}`,
            { status, ...(remoteCode === undefined ? {} : { remoteCode }) },
          ))
          return
        }
        if (parsed === null) {
          finish(reject, new PeerLinkError(
            `Peer "${peer.name}" returned a non-JSON success response`,
            'peer_bad_response',
            { status },
          ))
          return
        }
        finish(resolve, { status, body: parsed })
      })
    })
    request.on('error', (error) => {
      finish(reject, mapTransportError(error, peer, { timedOut, timeoutMs, signal }))
    })
    timer = setTimeout(() => {
      timedOut = true
      controller.abort(new PeerLinkError(
        `Timed out after ${timeoutMs} ms contacting peer "${peer.name}" at ${peer.url}`,
        'peer_timeout',
      ))
    }, timeoutMs)
    if (payload !== undefined) request.write(payload)
    request.end()
  })
}

/**
 * Read an authenticated peer's identity and known inbox metadata.
 * @param {{ name: string, url: string, token: string, caFile?: string }} peer - Peer config.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options] - Request options.
 * @returns {Promise<{ protocol: number, node: { name: string }, inbox: { sessionId: string | null, title: string } }>}
 *   Peer info response.
 */
export async function requestPeerInfo(peer, { timeoutMs = 10_000, signal } = {}) {
  const { body } = await requestPeer(peer, {
    path: `${ROUTE_PREFIX}/info`,
    timeoutMs,
    signal,
  })
  if (!isRecord(body)
    || body.protocol !== PROTOCOL_VERSION
    || !isRecord(body.node) || typeof body.node.name !== 'string'
    || !isRecord(body.inbox) || typeof body.inbox.title !== 'string'
    || !(typeof body.inbox.sessionId === 'string' || body.inbox.sessionId === null)) {
    throw new PeerLinkError(`Peer "${peer.name}" returned an unexpected info response`, 'peer_bad_response')
  }
  return body
}

/**
 * Ask a publicly reachable node to add this node using the configured remote pairing password.
 * The remote endpoint is unauthenticated by bearer token and verifies the password itself.
 * @param {{ url: string, caFile?: string }} peer - Remote HTTPS origin.
 * @param {{ protocol: number, requestId: string, password: string, token: string, from: { name: string } }} payload - Pairing request.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options] - Request options.
 * @returns {Promise<{ protocol: number, accepted: true, node: { name: string }, requestId: string }>} Remote acceptance.
 */
export async function requestRemotePair(peer, payload, { timeoutMs = 10_000, signal } = {}) {
  const { body } = await requestPeer(
    { name: 'remote peer', url: peer.url, token: 'remote-pairing', ...(peer.caFile === undefined ? {} : { caFile: peer.caFile }) },
    { path: REMOTE_PAIR_PATH, method: 'POST', body: payload, timeoutMs, signal },
  )
  if (!isRecord(body) || body.protocol !== PROTOCOL_VERSION || body.accepted !== true
    || !isRecord(body.node) || !isValidNodeName(body.node.name)) {
    throw new PeerLinkError('The remote node returned an unexpected remote-pairing response', 'remote_pair_bad_response')
  }
  return body
}

/**
 * Deliver one message to a peer's inbox.
 * @param {{ name: string, url: string, token: string, caFile?: string }} peer - Peer config.
 * @param {{ protocol: number, id: string, from: string, text: string, senderSessionId?: string, sentAt: number }} message - Outbound payload.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options] - Request options.
 * @returns {Promise<{ accepted: true, messageId: string, peer: string, inbox: { sessionId: string, title: string }, receivedAt: number, duplicate: boolean }>}
 *   Delivery receipt.
 */
export async function requestPeerMessage(peer, message, { timeoutMs = 10_000, signal } = {}) {
  const { body } = await requestPeer(peer, {
    path: `${ROUTE_PREFIX}/messages`,
    method: 'POST',
    body: message,
    timeoutMs,
    signal,
  })
  if (!isRecord(body)
    || body.accepted !== true
    || typeof body.messageId !== 'string'
    || typeof body.peer !== 'string'
    || !isRecord(body.inbox)
    || typeof body.inbox.sessionId !== 'string'
    || typeof body.inbox.title !== 'string'
    || typeof body.receivedAt !== 'number') {
    throw new PeerLinkError(`Peer "${peer.name}" returned an unexpected delivery receipt`, 'peer_bad_response')
  }
  return body
}

/**
 * Fetch messages that a pull-only peer queued for this node.
 * @param {{ name: string, url: string, token: string, caFile?: string }} peer - Peer config.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options] - Request options.
 * @returns {Promise<unknown[]>} Raw queued message payloads; the caller validates each entry.
 */
export async function requestPeerPending(peer, { timeoutMs = 10_000, signal } = {}) {
  const { body } = await requestPeer(peer, {
    path: `${ROUTE_PREFIX}/pending`,
    timeoutMs,
    signal,
    maxResponseBytes: MAX_PENDING_RESPONSE_BYTES,
  })
  if (!isRecord(body) || body.protocol !== PROTOCOL_VERSION || !Array.isArray(body.messages)) {
    throw new PeerLinkError(`Peer "${peer.name}" returned an unexpected pending-message response`, 'peer_bad_response')
  }
  return body.messages
}

/**
 * Acknowledge messages that this node has accepted into its local inbox.
 * @param {{ name: string, url: string, token: string, caFile?: string }} peer - Peer config.
 * @param {string[]} ids - Delivered message IDs.
 * @param {Array<{ id: string, code?: string, reason: string }>} [rejected] - Messages this node refuses permanently.
 * @param {{ timeoutMs?: number, signal?: AbortSignal }} [options] - Request options.
 * @returns {Promise<{ acknowledged: string[], rejected: string[], remaining: number }>} Sender-side queue cleanup result.
 */
export async function requestPeerAck(peer, ids, rejected = [], { timeoutMs = 10_000, signal } = {}) {
  const { body } = await requestPeer(peer, {
    path: `${ROUTE_PREFIX}/ack`,
    method: 'POST',
    body: { protocol: PROTOCOL_VERSION, ids, rejected },
    timeoutMs,
    signal,
  })
  if (!isRecord(body)
    || !Array.isArray(body.acknowledged)
    || !body.acknowledged.every(id => typeof id === 'string')
    || !Array.isArray(body.rejected)
    || !body.rejected.every(id => typeof id === 'string')
    || typeof body.remaining !== 'number') {
    throw new PeerLinkError(`Peer "${peer.name}" returned an unexpected ack response`, 'peer_bad_response')
  }
  return { acknowledged: body.acknowledged, rejected: body.rejected, remaining: body.remaining }
}
