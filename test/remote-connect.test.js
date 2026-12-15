import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeConfig } from '../lib/config.js'
import { PeerLink } from '../lib/peer-link.js'
import { PeerLinkUiService, UiRequestError } from '../lib/ui-api.js'
import { getFreePort } from './helpers.js'

/**
 * @param {() => boolean | Promise<boolean>} predicate - Condition to wait for.
 * @param {number} [timeoutMs] - Maximum wait.
 * @returns {Promise<void>} Resolves once the predicate is truthy.
 */
async function waitFor(predicate, timeoutMs = 3_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await predicate()) return
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
  throw new Error('Timed out waiting for remote pairing state')
}

/**
 * @param {object} options - Test options.
 * @returns {object} Private UI service and its captured edited config.
 */
function makePrivateService(name, options = {}) {
  const config = normalizeConfig({ name, peers: [] })
  const edits = []
  const ctx = {
    fiber: { entry: { options: { id: 'dsh-peer-link' } } },
    get(serviceName) {
      if (serviceName !== 'configEditor') return undefined
      return {
        async edit(target, change) {
          const next = change({}, {})
          edits.push({ target, next })
          if (options.onEdit !== undefined) await options.onEdit(next)
        },
      }
    },
  }
  return { service: new PeerLinkUiService({ config, ctx, link: {} }), edits, config }
}

test('remote connection pairs with a password-protected public node and configures polling', async () => {
  const port = await getFreePort()
  const publicInbox = {
    knownInfo: () => ({ sessionId: null, title: 'DSH Peer Inbox · public-node' }),
    async deliver() { throw new Error('not used') },
    async ensure() { throw new Error('not used') },
  }
  const publicConfig = normalizeConfig({
    name: 'public-node',
    listen: { host: '127.0.0.1', port },
    peers: [],
    remotePassword: 'public-password-123',
  })
  let publicPeers = publicConfig.peers
  let publicCommits = 0
  const remotePairing = {
    password: publicConfig.remotePassword,
    prepare({ name, token }) {
      const existing = publicPeers.find((peer) => peer.name === name)
      if (existing !== undefined) {
        if (existing.token === token) return { already: true }
        throw new Error(`A different peer named "${name}" is already configured.`)
      }
      const next = normalizeConfig({ ...publicConfig, peers: [...publicPeers, { name, token }] })
      return { already: false, next }
    },
    async commit(next) {
      publicPeers = next.peers
      publicCommits += 1
    },
  }
  const link = new PeerLink({ config: publicConfig, inbox: publicInbox, logger: undefined, remotePairing })
  await link.start()
  try {
    const { service, edits } = makePrivateService('private-node')
    const result = await service.remoteConnect({
      address: `http://127.0.0.1:${port}`,
      password: 'public-password-123',
    })
    assert.equal(result.peer.name, 'public-node')
    assert.equal(result.peer.url, `http://127.0.0.1:${port}`)
    assert.equal(result.polling_interval_ms, 1000)
    assert.equal(edits.length, 1)
    const localPeer = edits[0].next.peers[0]
    assert.equal(localPeer.name, 'public-node')
    assert.equal(localPeer.url, `http://127.0.0.1:${port}`)
    assert.equal(localPeer.token.length, 64)
    assert.equal(edits[0].next.pollIntervalMs, 1000)

    await waitFor(() => publicPeers.length === 1)
    assert.equal(publicPeers[0].name, 'private-node')
    assert.equal(publicPeers[0].token, localPeer.token)
    assert.equal(publicPeers[0].url, undefined)
    assert.equal(publicCommits, 1)

    const second = makePrivateService('other-private-node')
    await assert.rejects(
      second.service.remoteConnect({ address: `http://127.0.0.1:${port}`, password: 'wrong-password' }),
      (error) => error instanceof UiRequestError
        && error.code === 'remote_connect_failed'
        && /invalid_remote_password/.test(error.message),
    )
  } finally {
    await link.stop()
  }
})
