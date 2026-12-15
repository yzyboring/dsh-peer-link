import net from 'node:net'
import { createHash } from 'node:crypto'
import { inboxTitleFor, normalizeConfig } from '../lib/config.js'

/**
 * Reserve a loopback TCP port by opening and closing an ephemeral listener.
 * Tests use the returned port immediately afterwards.
 * @returns {Promise<number>} Free port on 127.0.0.1.
 */
export async function getFreePort() {
  return await new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      server.close((error) => error === undefined ? resolve(port) : reject(error))
    })
  })
}

/**
 * Deterministic, test-only tokens that satisfy the config minimum length.
 * @param {string} label - Unique seed label.
 * @returns {string} 64-character hex token.
 */
export function makeToken(label) {
  return createHash('sha256').update(`dsh-peer-link-test:${label}`).digest('hex')
}

/**
 * Build a normalized node config for tests.
 * @param {string} name - Node name.
 * @param {number} port - Listener port.
 * @param {object[]} peers - Peer config rows.
 * @param {object} [overrides] - Top-level config overrides.
 * @returns {ReturnType<typeof normalizeConfig>} Normalized config.
 */
export function makeNodeConfig(name, port, peers, overrides = {}) {
  return normalizeConfig({
    name,
    listen: { host: '127.0.0.1', port },
    peers,
    requestTimeoutMs: 2_000,
    ...overrides,
  })
}

/**
 * Stand-in for PeerInbox used by pure transport tests.
 */
export class FakeInbox {
  /**
   * @param {string} nodeName - Node name used for the default title.
   * @param {{ sessionId?: string | null }} [options] - Initial inbox state.
   */
  constructor(nodeName, { sessionId = null } = {}) {
    this.title = inboxTitleFor(nodeName)
    this.sessionId = sessionId
    this.deliveries = []
    this.ensureCalls = 0
    this.deliverError = undefined
  }

  /** @returns {{ sessionId: string | null, title: string }} Known metadata. */
  knownInfo() {
    return { sessionId: this.sessionId, title: this.title }
  }

  /**
   * @param {{ from: string, messageId: string, text: string, senderSessionId?: string }} input - Inbound message.
   * @returns {Promise<{ sessionId: string, title: string }>} Destination.
   */
  async deliver(input) {
    if (this.deliverError !== undefined) throw this.deliverError
    this.deliveries.push(input)
    if (this.sessionId === null) this.sessionId = `inbox-${input.from}`
    return { sessionId: this.sessionId, title: this.title }
  }

  /** @returns {Promise<{ agent: { id: string }, sessionId: string, title: string, created: boolean }>} Fake inbox. */
  async ensure() {
    this.ensureCalls += 1
    if (this.sessionId === null) this.sessionId = 'fake-inbox-session'
    return {
      agent: { id: this.sessionId },
      sessionId: this.sessionId,
      title: this.title,
      created: false,
    }
  }
}
