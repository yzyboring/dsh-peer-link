import { PROTOCOL_VERSION, isValidNodeName, isValidPeerToken, normalizeConfig } from './config.js'

/** Pattern for randomly generated relay client identities. */
const CLIENT_ID_PATTERN = /^[A-Za-z0-9_-]{8,128}$/

/**
 * A user-actionable relay client failure with a stable code.
 */
export class RelayClientError extends Error {
  /**
   * @param {string} code - Stable machine-readable code.
   * @param {string} message - Actionable message.
   * @param {unknown} [cause] - Underlying error.
   */
  constructor(code, message, cause) {
    super(message, cause === undefined ? undefined : { cause })
    this.name = 'RelayClientError'
    this.code = code
  }
}

/**
 * Describe an error from fetch without exposing credentials or request bodies.
 * @param {unknown} error - Fetch rejection.
 * @returns {string} Concise diagnostic.
 */
function describeFetchError(error) {
  const cause = error !== null && typeof error === 'object' && 'cause' in error ? error.cause : undefined
  const code = cause !== null && typeof cause === 'object' && 'code' in cause ? String(cause.code) : ''
  const message = cause instanceof Error && cause.message !== '' ? cause.message : (error instanceof Error ? error.message : String(error))
  return code === '' ? message : `${code}: ${message}`
}

/**
 * Register this node with a relay and obtain the current per-peer route tokens.
 * The relay password travels only in the HTTPS request body.
 * @param {{ url: string, secret: string, clientId?: string, name: string, timeoutMs?: number }} options - Registration options.
 * @returns {Promise<{ clientId: string, peers: Array<{ name: string, token: string }> }>} Current directory.
 */
export async function registerRelay({ url, secret, clientId, name, timeoutMs = 10_000 }) {
  let response
  try {
    response = await fetch(new URL('/relay/register', url), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        protocol: PROTOCOL_VERSION,
        name,
        secret,
        ...(clientId === undefined ? {} : { clientId }),
      }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    throw new RelayClientError('relay_unreachable', `Cannot reach the public relay: ${describeFetchError(error)}`, error)
  }
  let body = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (!response.ok) {
    const message = body !== null && typeof body === 'object' && body.error !== null && typeof body.error === 'object'
      && typeof body.error.message === 'string'
      ? body.error.message
      : `the relay returned HTTP ${response.status}`
    const code = body !== null && typeof body === 'object' && body.error !== null && typeof body.error === 'object'
      && typeof body.error.code === 'string'
      ? body.error.code
      : 'relay_http_error'
    throw new RelayClientError(`relay_${code}`, `The relay rejected the connection: ${message}`)
  }
  if (body === null || typeof body !== 'object' || body.ok !== true || body.protocol !== PROTOCOL_VERSION
    || typeof body.clientId !== 'string' || !CLIENT_ID_PATTERN.test(body.clientId)
    || !Array.isArray(body.peers)) {
    throw new RelayClientError('relay_bad_response', 'The relay returned an unexpected registration response')
  }
  const peers = []
  for (const peer of body.peers) {
    if (peer === null || typeof peer !== 'object'
      || !isValidNodeName(peer.name) || !isValidPeerToken(peer.token)) {
      throw new RelayClientError('relay_bad_response', 'The relay returned an invalid peer entry')
    }
    peers.push({ name: peer.name, token: peer.token })
  }
  return { clientId: body.clientId, peers }
}

/**
 * Reconcile all relay-managed peers from directory snapshots without disturbing
 * manual peers or LAN peers with other URLs. Each relay is an independent group
 * with its own URL and block list. A relay that has no snapshot in `directories`
 * keeps its current peers, so one unreachable relay does not remove its routes.
 * @param {ReturnType<import('./config.js').normalizeConfig>} config - Active config.
 * @param {Array<{ url: string, peers: Array<{ name: string, token: string }> }>} directories - Successful directory snapshots keyed by relay origin.
 * @returns {object | null} Candidate normalized config, or null.
 */
export function mergeRelayPeers(config, directories) {
  const relays = Array.isArray(config.relays) ? config.relays : []
  const directoriesByUrl = new Map()
  for (const directory of directories) {
    if (directory !== null && typeof directory === 'object'
      && typeof directory.url === 'string' && Array.isArray(directory.peers)) {
      directoriesByUrl.set(directory.url, directory.peers)
    }
  }
  const relayUrls = new Set(relays.map((relay) => relay.url))
  const relayPeers = []
  const seenNames = new Set()
  // A relay directory peer is authoritative for its name. Replacing a
  // same-named manual/LAN entry matters after a node is renamed: the old
  // entry would otherwise keep the previous name and block the relay path.
  for (const relay of relays) {
    const blocked = new Set(Array.isArray(relay.blocked) ? relay.blocked : [])
    const source = directoriesByUrl.has(relay.url)
      ? directoriesByUrl.get(relay.url).map((peer) => ({ name: peer.name, url: relay.url, token: peer.token }))
      : config.peers.filter((peer) => peer.url === relay.url)
    for (const peer of source) {
      if (blocked.has(peer.name) || seenNames.has(peer.name)) continue
      seenNames.add(peer.name)
      relayPeers.push({ name: peer.name, url: peer.url, token: peer.token })
    }
  }
  const otherPeers = config.peers.filter((peer) => !relayUrls.has(peer.url) && !seenNames.has(peer.name))
  const nextPeers = [...otherPeers, ...relayPeers]
  if (JSON.stringify(nextPeers) === JSON.stringify(config.peers)) return null
  return normalizeConfig({
    ...config,
    pollIntervalMs: Math.max(config.pollIntervalMs, 1000),
    peers: nextPeers,
  })
}

/**
 * Validate and normalize a relay origin entered in the settings page.
 * @param {unknown} value - User input; a bare hostname gets an https:// prefix.
 * @returns {string} Normalized origin.
 */
export function normalizeRelayOrigin(value) {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RelayClientError('invalid_relay_url', 'A relay URL is required.')
  }
  let url
  try {
    const text = value.trim()
    url = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? new URL(text) : new URL(`https://${text}`)
  } catch {
    throw new RelayClientError('invalid_relay_url', 'The relay URL is not valid.')
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new RelayClientError('invalid_relay_url', 'The relay URL must use https:// (or http:// for local testing).')
  }
  if (url.username !== '' || url.password !== '') {
    throw new RelayClientError('invalid_relay_url', 'The relay URL must not contain credentials.')
  }
  if ((url.pathname !== '/' && url.pathname !== '') || url.search !== '' || url.hash !== '') {
    throw new RelayClientError('invalid_relay_url', 'The relay URL must be an origin without a path, query, or fragment.')
  }
  return url.origin
}
