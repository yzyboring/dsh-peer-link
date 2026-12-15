import { createHash } from 'node:crypto'
import os from 'node:os'
import { ConfigValidationError } from './errors.js'

/** Current protocol version carried by every peer request. */
export const PROTOCOL_VERSION = 1

/** Stable prefix used to recognize the automatically managed inbox session. */
export const INBOX_TITLE_PREFIX = 'DSH Peer Inbox'

const DEFAULT_MAX_MESSAGE_BYTES = 16 * 1024
const DEFAULT_REQUEST_TIMEOUT_MS = 10_000
const DEFAULT_RATE_LIMIT_PER_MINUTE = 60
const DEFAULT_POLL_INTERVAL_MS = 0
const MAX_MESSAGE_BYTES_LIMIT = 64 * 1024
const MAX_REQUEST_TIMEOUT_MS = 60_000
const MAX_RATE_LIMIT_PER_MINUTE = 600
const MIN_POLL_INTERVAL_MS = 250
const MAX_POLL_INTERVAL_MS = 60_000
// DSH's default session-title limit is 80 UTF-8 bytes and the inbox prefix is
// 18 bytes, so names are capped at 48 bytes. Limiting names to letters,
// numbers, marks, '.', '_' and '-' also keeps DSH title normalization from
// changing the title that auto-discovery relies on.
const MAX_NAME_LENGTH = 48
const MAX_NAME_BYTES = 48
const NAME_PATTERN = /^[\p{L}\p{N}\p{M}._-]+$/u
const TOKEN_PATTERN = /^[\x21-\x7e]{16,512}$/
const SESSION_ID_PATTERN = /^[\x21-\x7e]{1,128}$/

/**
 * Build a stable, machine-specific default node name that looks random.
 * It is derived from the host name and first non-loopback MAC address, so a
 * config that omits `name` keeps the same identity across plugin reloads
 * without having to rewrite the profile first.
 * @returns {string} Generated node name, for example `dsh-1a2b3c4d`.
 */
export function defaultNodeName() {
  let mac = ''
  try {
    for (const entries of Object.values(os.networkInterfaces())) {
      for (const entry of entries ?? []) {
        if (entry !== null && typeof entry === 'object' && !entry.internal
          && typeof entry.mac === 'string' && entry.mac !== '' && entry.mac !== '00:00:00:00:00:00') {
          mac = entry.mac
          break
        }
      }
      if (mac !== '') break
    }
  } catch {
    // Some sandboxes deny network-interface enumeration; the host name still
    // supplies a deterministic seed in that case.
  }
  const digest = createHash('sha256')
    .update(`dsh-peer-link|${os.hostname()}|${mac}`)
    .digest('hex')
  return `dsh-${digest.slice(0, 8)}`
}

/**
 * Check whether a trimmed string is an acceptable node or peer name.
 * The UDP discovery protocol uses the same rules as validated configuration.
 * @param {unknown} value - Candidate name.
 * @returns {boolean} Whether the value is a valid name.
 */
export function isValidNodeName(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= MAX_NAME_LENGTH
    && Buffer.byteLength(value, 'utf8') <= MAX_NAME_BYTES
    && NAME_PATTERN.test(value)
}

/**
 * Check whether a token is acceptable for a configured peer.
 * @param {unknown} value - Candidate token.
 * @returns {boolean} Whether the value is a valid token.
 */
export function isValidPeerToken(value) {
  return typeof value === 'string' && TOKEN_PATTERN.test(value)
}

/**
 * Build the title of a node's dedicated inbox session.
 * @param {string} nodeName - This node's configured name.
 * @returns {string} Human-readable session title.
 */
export function inboxTitleFor(nodeName) {
  return `${INBOX_TITLE_PREFIX} · ${nodeName}`
}

/**
 * @param {unknown} value - Candidate configuration.
 * @returns {value is Record<string, unknown>} Whether value is a plain object.
 */
function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * @param {unknown} value - Candidate text.
 * @param {string} label - Field label for diagnostics.
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Issue collector.
 * @param {PropertyKey[]} path - Current config path.
 * @returns {string | undefined} Trimmed visible text, or undefined after recording an issue.
 */
function readVisibleText(value, label, issues, path) {
  if (typeof value !== 'string') {
    issues.push({ message: `${label} must be a string`, path })
    return undefined
  }
  const text = value.trim()
  if (text.length === 0) {
    issues.push({ message: `${label} must not be empty`, path })
    return undefined
  }
  if (/[\u0000-\u001f\u007f]/.test(text)) {
    issues.push({ message: `${label} must not contain control characters`, path })
    return undefined
  }
  return text
}

/**
 * @param {unknown} value - Candidate node or peer name.
 * @param {string} label - Field label.
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Issue collector.
 * @param {PropertyKey[]} path - Current config path.
 * @returns {string | undefined} Normalized name.
 */
function readName(value, label, issues, path) {
  const name = readVisibleText(value, label, issues, path)
  if (name === undefined) return undefined
  if (name.length > MAX_NAME_LENGTH) {
    issues.push({ message: `${label} must be at most ${MAX_NAME_LENGTH} characters`, path })
    return undefined
  }
  if (Buffer.byteLength(name, 'utf8') > MAX_NAME_BYTES) {
    issues.push({ message: `${label} must be at most ${MAX_NAME_BYTES} UTF-8 bytes`, path })
    return undefined
  }
  if (!NAME_PATTERN.test(name)) {
    issues.push({
      message: `${label} may contain only letters, numbers, '.', '_' or '-' (no spaces or invisible characters)`,
      path,
    })
    return undefined
  }
  return name
}

/**
 * Validate and normalize a peer URL. Only an HTTP(S) origin is accepted:
 * credentials, paths, queries, and fragments are deliberately rejected so
 * the fixed peer-link routes cannot be redirected elsewhere.
 * @param {unknown} value - Candidate URL.
 * @param {string} label - Field label.
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Issue collector.
 * @param {PropertyKey[]} path - Current config path.
 * @returns {{ url: string, protocol: string } | undefined} Normalized URL info.
 */
function readPeerUrl(value, label, issues, path) {
  // Omitted/null marks a pull-only peer: this node accepts inbound messages
  // from it and queues outbound messages until that peer polls `/pending`.
  if (value === undefined || value === null) return undefined
  if (typeof value !== 'string' || value.trim().length === 0) {
    issues.push({ message: `${label} must be a non-empty HTTP(S) URL when provided`, path })
    return undefined
  }
  let parsed
  try {
    parsed = new URL(value.trim())
  } catch {
    issues.push({ message: `${label} is not a valid URL`, path })
    return undefined
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    issues.push({ message: `${label} must use http:// or https://`, path })
    return undefined
  }
  if (parsed.username !== '' || parsed.password !== '') {
    issues.push({ message: `${label} must not include credentials`, path })
    return undefined
  }
  if ((parsed.pathname !== '/' && parsed.pathname !== '') || parsed.search !== '' || parsed.hash !== '') {
    issues.push({ message: `${label} must be an origin without a path, query, or fragment`, path })
    return undefined
  }
  return { url: parsed.origin, protocol: parsed.protocol.slice(0, -1) }
}

/**
 * Validate one relay connection password.
 * @param {unknown} value - Candidate password.
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Issue collector.
 * @param {PropertyKey[]} path - Current config path.
 * @returns {string | undefined} Trimmed password.
 */
function readRelaySecret(value, issues, path) {
  if (typeof value !== 'string' || !/^[\x21-\x7e]{8,512}$/.test(value.trim())) {
    issues.push({ message: 'relay secret must be 8–512 visible ASCII characters without whitespace', path })
    return undefined
  }
  return value.trim()
}

/**
 * Validate one relay client ID.
 * @param {unknown} value - Candidate client ID.
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Issue collector.
 * @param {PropertyKey[]} path - Current config path.
 * @returns {string | undefined} Client ID.
 */
function readRelayClientId(value, issues, path) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]{8,128}$/.test(value)) {
    issues.push({ message: 'relay clientId must be 8–128 letters, digits, underscore or dash characters', path })
    return undefined
  }
  return value
}

/**
 * Validate a per-relay list of unpaired peer names.
 * @param {unknown} value - Candidate blocked list.
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Issue collector.
 * @param {PropertyKey[]} path - Current config path.
 * @returns {string[] | undefined} Unique blocked names.
 */
function readBlockedNames(value, issues, path) {
  if (value === undefined) return undefined
  if (!Array.isArray(value)) {
    issues.push({ message: 'blocked must be an array of peer names', path })
    return undefined
  }
  if (value.length > 64) {
    issues.push({ message: 'blocked may contain at most 64 names', path })
    return undefined
  }
  const names = []
  const seen = new Set()
  for (const [index, entry] of value.entries()) {
    const peerName = readName(entry, 'blocked peer name', issues, [...path, index])
    if (peerName !== undefined && !seen.has(peerName)) {
      seen.add(peerName)
      names.push(peerName)
    }
  }
  return names
}

/**
 * @param {unknown} value - Candidate value.
 * @param {string} label - Field label.
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Issue collector.
 * @param {PropertyKey[]} path - Current config path.
 * @param {number} fallback - Default used when omitted.
 * @param {number} min - Inclusive minimum.
 * @param {number} max - Inclusive maximum.
 * @returns {number | undefined} Normalized integer.
 */
function readInteger(value, label, issues, path, fallback, min, max) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    issues.push({ message: `${label} must be an integer from ${min} to ${max}`, path })
    return undefined
  }
  return value
}

/**
 * Validate unknown configuration keys so typos fail loudly instead of being
 * silently ignored.
 * @param {Record<string, unknown>} object - Object to check.
 * @param {readonly string[]} allowed - Allowed keys.
 * @param {string} label - Path label.
 * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Issue collector.
 * @param {PropertyKey[]} path - Current config path.
 */
function rejectUnknownKeys(object, allowed, label, issues, path) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) {
      issues.push({ message: `${label} has unknown field "${key}"`, path: [...path, key] })
    }
  }
}

/**
 * Validate and normalize the raw plugin config. Returns a fresh object that
 * is safe to treat as immutable.
 * @param {unknown} raw - Raw configuration from Cordis.
 * @returns {ReturnType<typeof normalizeConfig>} Normalized configuration.
 * @throws {ConfigValidationError} When any field is invalid.
 */
export function normalizeConfig(raw) {
  /** @type {Array<{ message: string, path?: PropertyKey[] }>} */
  const issues = []
  if (!isRecord(raw)) {
    throw new ConfigValidationError([{ message: 'config must be an object' }])
  }
  rejectUnknownKeys(raw, [
    'name', 'listen', 'peers', 'inboxSessionId', 'maxMessageBytes',
    'requestTimeoutMs', 'rateLimitPerMinute', 'pollIntervalMs', 'enabled', 'lanEnabled', 'remotePassword',
    'relays', 'relayUrl', 'relaySecret', 'relayClientId', 'relayBlocked',
  ], 'config', issues, [])

  const name = raw.name === undefined
    ? defaultNodeName()
    : readName(raw.name, 'name', issues, ['name'])

  /** @type {Array<{ name?: string, url?: string, token?: string, caFile?: string }>} */
  const peers = []
  if (raw.peers !== undefined && !Array.isArray(raw.peers)) {
    issues.push({ message: 'peers must be an array', path: ['peers'] })
  } else {
    const sourcePeers = Array.isArray(raw.peers) ? raw.peers : []
    const seenNames = new Set()
    const seenTokens = new Set()
    for (const [index, source] of sourcePeers.entries()) {
      const path = ['peers', index]
      if (!isRecord(source)) {
        issues.push({ message: `peers[${index}] must be an object`, path })
        continue
      }
      rejectUnknownKeys(source, ['name', 'url', 'token', 'caFile'], `peers[${index}]`, issues, path)
      const peerName = readName(source.name, 'peer name', issues, [...path, 'name'])
      const urlInfo = readPeerUrl(source.url, 'peer url', issues, [...path, 'url'])
      let token
      if (typeof source.token !== 'string' || !TOKEN_PATTERN.test(source.token)) {
        issues.push({
          message: 'peer token must be 16–512 visible ASCII characters without whitespace',
          path: [...path, 'token'],
        })
      } else {
        token = source.token
        if (seenTokens.has(token)) {
          issues.push({ message: 'each peer must use a different token', path: [...path, 'token'] })
        }
        seenTokens.add(token)
      }
      let caFile
      if (source.caFile !== undefined) {
        if (typeof source.caFile !== 'string' || source.caFile.trim().length === 0) {
          issues.push({ message: 'peer caFile must be a non-empty file path', path: [...path, 'caFile'] })
        } else if (urlInfo === undefined) {
          issues.push({ message: 'peer caFile requires a peer url', path: [...path, 'caFile'] })
        } else if (urlInfo.protocol === 'http') {
          issues.push({ message: 'peer caFile is only meaningful with an https:// URL', path: [...path, 'caFile'] })
        } else {
          caFile = source.caFile.trim()
        }
      }
      if (peerName !== undefined) {
        if (seenNames.has(peerName)) {
          issues.push({ message: 'peer names must be unique', path: [...path, 'name'] })
        }
        seenNames.add(peerName)
      }
      peers.push({
        ...(peerName === undefined ? {} : { name: peerName }),
        ...(urlInfo === undefined ? {} : { url: urlInfo.url }),
        ...(token === undefined ? {} : { token }),
        ...(caFile === undefined ? {} : { caFile }),
      })
    }
  }

  /** @type {null | { host: string, port: number, tls?: { certFile: string, keyFile: string } }} */
  let listen = null
  if (raw.listen !== undefined && raw.listen !== null) {
    if (!isRecord(raw.listen)) {
      issues.push({ message: 'listen must be an object or null', path: ['listen'] })
    } else {
      rejectUnknownKeys(raw.listen, ['host', 'port', 'tls'], 'listen', issues, ['listen'])
      const host = readVisibleText(raw.listen.host, 'listen.host', issues, ['listen', 'host'])
      const port = typeof raw.listen.port === 'number' && Number.isInteger(raw.listen.port)
        && raw.listen.port >= 1 && raw.listen.port <= 65535
        ? raw.listen.port
        : (issues.push({ message: 'listen.port must be an integer from 1 to 65535', path: ['listen', 'port'] }), undefined)
      let tls
      if (raw.listen.tls !== undefined) {
        if (!isRecord(raw.listen.tls)) {
          issues.push({ message: 'listen.tls must be an object', path: ['listen', 'tls'] })
        } else {
          rejectUnknownKeys(raw.listen.tls, ['certFile', 'keyFile'], 'listen.tls', issues, ['listen', 'tls'])
          const certFile = raw.listen.tls.certFile
          const keyFile = raw.listen.tls.keyFile
          if (typeof certFile !== 'string' || certFile.trim().length === 0) {
            issues.push({ message: 'listen.tls.certFile must be a non-empty file path', path: ['listen', 'tls', 'certFile'] })
          }
          if (typeof keyFile !== 'string' || keyFile.trim().length === 0) {
            issues.push({ message: 'listen.tls.keyFile must be a non-empty file path', path: ['listen', 'tls', 'keyFile'] })
          }
          if (typeof certFile === 'string' && certFile.trim().length > 0
            && typeof keyFile === 'string' && keyFile.trim().length > 0) {
            tls = { certFile: certFile.trim(), keyFile: keyFile.trim() }
          }
        }
      }
      if (host !== undefined && port !== undefined) {
        listen = { host, port, ...(tls === undefined ? {} : { tls }) }
      }
    }
  }

  let inboxSessionId
  if (raw.inboxSessionId !== undefined && raw.inboxSessionId !== null) {
    if (typeof raw.inboxSessionId !== 'string' || !SESSION_ID_PATTERN.test(raw.inboxSessionId.trim())) {
      issues.push({ message: 'inboxSessionId must be a non-empty visible session ID', path: ['inboxSessionId'] })
    } else {
      inboxSessionId = raw.inboxSessionId.trim()
    }
  }

  const maxMessageBytes = readInteger(
    raw.maxMessageBytes, 'maxMessageBytes', issues, ['maxMessageBytes'],
    DEFAULT_MAX_MESSAGE_BYTES, 1, MAX_MESSAGE_BYTES_LIMIT,
  )
  const requestTimeoutMs = readInteger(
    raw.requestTimeoutMs, 'requestTimeoutMs', issues, ['requestTimeoutMs'],
    DEFAULT_REQUEST_TIMEOUT_MS, 1_000, MAX_REQUEST_TIMEOUT_MS,
  )
  const rateLimitPerMinute = readInteger(
    raw.rateLimitPerMinute, 'rateLimitPerMinute', issues, ['rateLimitPerMinute'],
    DEFAULT_RATE_LIMIT_PER_MINUTE, 1, MAX_RATE_LIMIT_PER_MINUTE,
  )
  const pollIntervalMs = readInteger(
    raw.pollIntervalMs, 'pollIntervalMs', issues, ['pollIntervalMs'],
    DEFAULT_POLL_INTERVAL_MS, 0, MAX_POLL_INTERVAL_MS,
  )
  if (pollIntervalMs !== undefined && pollIntervalMs > 0 && pollIntervalMs < MIN_POLL_INTERVAL_MS) {
    issues.push({
      message: `pollIntervalMs must be 0 (disabled) or from ${MIN_POLL_INTERVAL_MS} to ${MAX_POLL_INTERVAL_MS}`,
      path: ['pollIntervalMs'],
    })
  }

  let enabled = true
  if (raw.enabled !== undefined) {
    if (typeof raw.enabled !== 'boolean') {
      issues.push({ message: 'enabled must be a boolean', path: ['enabled'] })
    } else {
      enabled = raw.enabled
    }
  }
  if (raw.lanEnabled !== undefined) {
    if (typeof raw.lanEnabled !== 'boolean') {
      issues.push({ message: 'lanEnabled must be a boolean', path: ['lanEnabled'] })
    } else if (raw.enabled === undefined) {
      // Compatibility: old configs used lanEnabled for what is now the
      // single master switch controlling every peer-link connection.
      enabled = raw.lanEnabled
    } else if (typeof raw.enabled === 'boolean' && raw.lanEnabled !== raw.enabled) {
      issues.push({ message: 'enabled and legacy lanEnabled must not disagree', path: ['enabled'] })
    }
  }

  let remotePassword
  if (raw.remotePassword !== undefined && raw.remotePassword !== null) {
    if (typeof raw.remotePassword !== 'string' || raw.remotePassword.trim().length === 0) {
      issues.push({ message: 'remotePassword must be a non-empty string', path: ['remotePassword'] })
    } else if (/[\u0000-\u001f\u007f]/.test(raw.remotePassword)) {
      issues.push({ message: 'remotePassword must not contain control characters', path: ['remotePassword'] })
    } else if (raw.remotePassword.trim().length < 8 || raw.remotePassword.trim().length > 128) {
      issues.push({ message: 'remotePassword must contain 8–128 characters', path: ['remotePassword'] })
    } else {
      remotePassword = raw.remotePassword.trim()
    }
  }

  const legacyRelayFields = ['relayUrl', 'relaySecret', 'relayClientId', 'relayBlocked']
  const hasLegacyRelay = legacyRelayFields.some((key) => raw[key] !== undefined)
  /** @type {Array<{ url: string, secret: string, clientId: string, blocked?: string[] }> | undefined} */
  let relays

  if (raw.relays !== undefined) {
    if (hasLegacyRelay) {
      issues.push({
        message: 'relays cannot be combined with relayUrl, relaySecret, relayClientId or relayBlocked',
        path: ['relays'],
      })
    }
    if (!Array.isArray(raw.relays)) {
      issues.push({ message: 'relays must be an array', path: ['relays'] })
    } else if (raw.relays.length > 16) {
      issues.push({ message: 'relays may contain at most 16 entries', path: ['relays'] })
    } else {
      const entries = []
      const seenUrls = new Set()
      for (const [index, rawRelay] of raw.relays.entries()) {
        const path = ['relays', index]
        if (!isRecord(rawRelay)) {
          issues.push({ message: 'relay entries must be objects', path })
          continue
        }
        rejectUnknownKeys(rawRelay, ['url', 'secret', 'clientId', 'blocked'], `relays[${index}]`, issues, path)
        const urlInfo = readPeerUrl(rawRelay.url, `relays[${index}].url`, issues, [...path, 'url'])
        const secret = readRelaySecret(rawRelay.secret, issues, [...path, 'secret'])
        const clientId = readRelayClientId(rawRelay.clientId, issues, [...path, 'clientId'])
        const blocked = readBlockedNames(rawRelay.blocked, issues, [...path, 'blocked'])
        if (urlInfo === undefined || secret === undefined || clientId === undefined) continue
        if (seenUrls.has(urlInfo.url)) {
          issues.push({ message: `Duplicate relay URL: ${urlInfo.url}`, path: [...path, 'url'] })
          continue
        }
        seenUrls.add(urlInfo.url)
        entries.push({
          url: urlInfo.url,
          secret,
          clientId,
          ...(blocked === undefined || blocked.length === 0 ? {} : { blocked }),
        })
      }
      if (entries.length > 0) relays = entries
    }
  } else if (hasLegacyRelay) {
    // Backward compatibility: the previous single-relay fields become one
    // entry in the new relay list on the next config normalization.
    const relayUrlInfo = readPeerUrl(raw.relayUrl, 'relayUrl', issues, ['relayUrl'])
    const relaySecret = readRelaySecret(raw.relaySecret, issues, ['relaySecret'])
    const relayClientId = readRelayClientId(raw.relayClientId, issues, ['relayClientId'])
    const relayBlocked = readBlockedNames(raw.relayBlocked, issues, ['relayBlocked'])
    if (relayUrlInfo === undefined || relaySecret === undefined || relayClientId === undefined) {
      issues.push({ message: 'relayUrl, relaySecret and relayClientId must be set together', path: ['relayUrl'] })
    } else {
      relays = [{
        url: relayUrlInfo.url,
        secret: relaySecret,
        clientId: relayClientId,
        ...(relayBlocked === undefined || relayBlocked.length === 0 ? {} : { blocked: relayBlocked }),
      }]
    }
  }

  if (issues.length > 0) throw new ConfigValidationError(issues)
  return {
    name,
    listen,
    peers,
    ...(inboxSessionId === undefined ? {} : { inboxSessionId }),
    maxMessageBytes,
    requestTimeoutMs,
    rateLimitPerMinute,
    pollIntervalMs,
    enabled,
    ...(remotePassword === undefined ? {} : { remotePassword }),
    ...(relays === undefined ? {} : { relays }),
  }
}

/**
 * Standard Schema v1 adapter consumed by Cordis before `apply` runs.
 * A custom schema avoids adding any runtime dependency to the plugin bundle.
 */
export const Config = {
  '~standard': {
    version: 1,
    vendor: 'dsh-peer-link',
    /**
     * @param {unknown} value - Raw Cordis config.
     * @returns {{ value: ReturnType<typeof normalizeConfig> } | { issues: Array<{ message: string, path?: PropertyKey[] }> }}
     *   Normalized value or Standard Schema issues.
     */
    validate(value) {
      try {
        return { value: normalizeConfig(value) }
      } catch (error) {
        if (error instanceof ConfigValidationError) return { issues: error.issues }
        throw error
      }
    },
  },
}
