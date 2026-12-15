import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { normalizeConfig } from '../lib/config.js'
import { mergeRelayPeers, normalizeRelayOrigin } from '../lib/relay.js'
import { PeerLinkUiService, UiRequestError } from '../lib/ui-api.js'
import { getFreePort } from './helpers.js'

const TOKEN = 'r'.repeat(32)
const MANUAL_TOKEN = 'm'.repeat(32)

/**
 * Start a tiny relay registration mock.
 * @param {{ passwords: string[], peers: Array<{ name: string, token: string }> }} options - Accepted passwords and directory.
 * @returns {Promise<{ url: string, received: object[], close: () => Promise<void> }>} Mock relay descriptor.
 */
async function startMockRelay({ passwords, peers }) {
  const port = await getFreePort()
  const received = []
  const server = http.createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      const parsed = JSON.parse(body)
      received.push(parsed)
      response.setHeader('content-type', 'application/json')
      if (request.url === '/relay/register' && passwords.includes(parsed.secret)) {
        response.writeHead(200)
        response.end(JSON.stringify({
          ok: true,
          protocol: 1,
          clientId: parsed.clientId,
          name: parsed.name,
          peers,
        }))
      } else {
        response.writeHead(401)
        response.end(JSON.stringify({ error: { code: 'invalid_password', message: 'Invalid relay connection password' } }))
      }
    })
  })
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${port}`,
    received,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

test('normalizes relay origins and merges relay directories without touching manual peers', () => {
  assert.equal(normalizeRelayOrigin('relay.example.com'), 'https://relay.example.com')
  assert.throws(() => normalizeRelayOrigin('https://relay.example.com/path'), /without a path/)
  assert.throws(() => normalizeRelayOrigin('ftp://relay.example.com'), /must use https/)
  const base = normalizeConfig({
    name: 'this-node',
    peers: [{ name: 'manual', url: 'http://192.168.1.20:43871', token: MANUAL_TOKEN }],
    relays: [{
      url: 'https://relay.example.com',
      secret: 'relay-pass-123',
      clientId: 'client_abcdef123456',
    }],
  })
  const merged = mergeRelayPeers(base, [{
    url: 'https://relay.example.com',
    peers: [{ name: 'other-node', token: TOKEN }],
  }])
  assert.equal(merged.pollIntervalMs, 1000)
  assert.deepEqual(merged.peers.map((peer) => peer.name), ['manual', 'other-node'])
  assert.equal(merged.peers[1].url, 'https://relay.example.com')
  assert.equal(mergeRelayPeers(merged, [{ url: 'https://relay.example.com', peers: [{ name: 'other-node', token: TOKEN }] }]), null)
  const removed = mergeRelayPeers(merged, [{ url: 'https://relay.example.com', peers: [] }])
  assert.deepEqual(removed.peers.map((peer) => peer.name), ['manual'])
  const collision = normalizeConfig({
    name: 'this-node',
    peers: [{ name: 'other-node', url: 'http://192.168.1.20:43871', token: MANUAL_TOKEN }],
    relays: [{
      url: 'https://relay.example.com',
      secret: 'relay-pass-123',
      clientId: 'client_abcdef123456',
    }],
  })
  const migrated = mergeRelayPeers(collision, [{
    url: 'https://relay.example.com',
    peers: [{ name: 'other-node', token: TOKEN }],
  }])
  assert.deepEqual(migrated.peers, [{ name: 'other-node', url: 'https://relay.example.com', token: TOKEN }])
  const blocked = normalizeConfig({
    name: 'this-node',
    relays: [{
      url: 'https://relay.example.com',
      secret: 'relay-pass-123',
      clientId: 'client_abcdef123456',
      blocked: ['other-node'],
    }],
  })
  assert.equal(mergeRelayPeers(blocked, [{
    url: 'https://relay.example.com',
    peers: [{ name: 'other-node', token: TOKEN }],
  }]), null)
})

test('merges multiple relay directories independently and keeps groups isolated', () => {
  const relayA = 'https://relay-a.example.com'
  const relayB = 'https://relay-b.example.com'
  const config = normalizeConfig({
    name: 'hub-node',
    peers: [{ name: 'manual', url: 'http://192.168.1.20:43871', token: MANUAL_TOKEN }],
    relays: [
      { url: relayA, secret: 'relay-pass-aaa', clientId: 'client_aaaaaaaaaaaa' },
      {
        url: relayB,
        secret: 'relay-pass-bbb',
        clientId: 'client_bbbbbbbbbbbb',
        blocked: ['blocked-node'],
      },
    ],
  })
  const alphaToken = 'a'.repeat(32)
  const betaToken = 'b'.repeat(32)
  const blockedToken = 'c'.repeat(32)
  const merged = mergeRelayPeers(config, [
    { url: relayA, peers: [{ name: 'alpha', token: alphaToken }] },
    {
      url: relayB,
      peers: [
        { name: 'beta', token: betaToken },
        { name: 'blocked-node', token: blockedToken },
      ],
    },
  ])
  assert.deepEqual(merged.peers.map((peer) => peer.name), ['manual', 'alpha', 'beta'])
  assert.equal(merged.peers.find((peer) => peer.name === 'alpha').url, relayA)
  assert.equal(merged.peers.find((peer) => peer.name === 'beta').url, relayB)
  // A missing snapshot preserves that relay's existing peers.
  assert.equal(mergeRelayPeers(merged, [{ url: relayA, peers: [{ name: 'alpha', token: alphaToken }] }]), null)
  const replacedB = mergeRelayPeers(merged, [{
    url: relayB,
    peers: [{ name: 'beta-2', token: 'd'.repeat(32) }],
  }])
  assert.deepEqual(replacedB.peers.map((peer) => peer.name), ['manual', 'alpha', 'beta-2'])
  assert.equal(replacedB.peers.find((peer) => peer.name === 'alpha').url, relayA)
  // If two relays return the same name, the first relay owns the peer.
  const shared = mergeRelayPeers(config, [
    { url: relayA, peers: [{ name: 'same-node', token: 'e'.repeat(32) }] },
    { url: relayB, peers: [{ name: 'same-node', token: 'f'.repeat(32) }] },
  ])
  assert.equal(shared.peers.filter((peer) => peer.name === 'same-node').length, 1)
  assert.equal(shared.peers.find((peer) => peer.name === 'same-node').url, relayA)
})

test('relayConnect adds, reconnects and edits relay entries', async () => {
  const relay = await startMockRelay({
    passwords: ['relay-pass-123', 'relay-pass-edit'],
    peers: [{ name: 'other-node', token: TOKEN }],
  })
  let lastEdited
  const ctx = {
    fiber: { entry: { options: { id: 'dsh-peer-link' } } },
    get(serviceName) {
      if (serviceName !== 'configEditor') return undefined
      return { async edit(target, change) { lastEdited = change({}, {}) } }
    },
  }
  const makeService = (config) => new PeerLinkUiService({ config, ctx, link: {} })
  try {
    const service = makeService(normalizeConfig({ name: 'this-node', peers: [] }))
    const result = await service.relayConnect({ url: relay.url, password: 'relay-pass-123' })
    assert.equal(result.ok, true)
    assert.deepEqual(result.peers, ['other-node'])
    assert.equal(relay.received.length, 1)
    assert.equal(relay.received[0].name, 'this-node')
    assert.equal(relay.received[0].secret, 'relay-pass-123')
    assert.match(relay.received[0].clientId, /^[a-f0-9]{32}$/)
    assert.equal(lastEdited.relays.length, 1)
    assert.equal(lastEdited.relays[0].url, relay.url)
    assert.equal(lastEdited.relays[0].secret, 'relay-pass-123')
    assert.equal(lastEdited.relays[0].clientId, relay.received[0].clientId)
    assert.equal(lastEdited.relays[0].blocked, undefined)
    assert.equal(lastEdited.relayUrl, undefined)
    assert.equal(lastEdited.relayBlocked, undefined)
    assert.equal(lastEdited.pollIntervalMs, 1000)
    assert.deepEqual(lastEdited.peers.map((peer) => peer.name), ['other-node'])
    assert.equal(lastEdited.peers[0].url, relay.url)
    assert.equal(lastEdited.peers[0].token, TOKEN)

    // Reconnecting an existing relay clears its block list and keeps its client ID.
    const blockedConfig = normalizeConfig({
      ...lastEdited,
      relays: [{ ...lastEdited.relays[0], blocked: ['stale-peer'] }],
    })
    await makeService(blockedConfig).relayConnect({ url: relay.url, password: 'relay-pass-123' })
    assert.equal(lastEdited.relays.length, 1)
    assert.equal(lastEdited.relays[0].blocked, undefined)
    assert.equal(lastEdited.relays[0].clientId, relay.received[0].clientId)

    // Editing keeps the relay entry count and client ID while replacing its password.
    await makeService(lastEdited).relayConnect({
      url: relay.url,
      password: 'relay-pass-edit',
      previousUrl: relay.url,
    })
    assert.equal(lastEdited.relays.length, 1)
    assert.equal(lastEdited.relays[0].secret, 'relay-pass-edit')
    assert.equal(lastEdited.relays[0].clientId, relay.received[0].clientId)
    assert.deepEqual(lastEdited.peers.map((peer) => peer.name), ['other-node'])

    await assert.rejects(
      makeService(lastEdited).relayConnect({ url: relay.url, password: 'relay-pass-edit', previousUrl: 'http://127.0.0.1:1' }),
      (error) => error instanceof UiRequestError && error.code === 'relay_not_found',
    )
    const conflictConfig = normalizeConfig({
      name: 'this-node',
      relays: [
        { url: 'https://relay-a.example.com', secret: 'relay-pass-aaa', clientId: 'client_aaaaaaaaaaaa' },
        { url: 'https://relay-b.example.com', secret: 'relay-pass-bbb', clientId: 'client_bbbbbbbbbbbb' },
      ],
    })
    await assert.rejects(
      makeService(conflictConfig).relayConnect({
        url: 'https://relay-b.example.com',
        password: 'relay-pass-bbb',
        previousUrl: 'https://relay-a.example.com',
      }),
      (error) => error instanceof UiRequestError && error.code === 'relay_exists',
    )
    await assert.rejects(
      service.relayConnect({ url: relay.url, password: 'wrong-password' }),
      (error) => error instanceof UiRequestError
        && error.code === 'relay_connect_failed'
        && /Invalid relay connection password/.test(error.message),
    )
  } finally {
    await relay.close()
  }
})

test('relayConnect can add a second relay while preserving the first relay group', async () => {
  const firstRelay = await startMockRelay({
    passwords: ['relay-pass-111'],
    peers: [{ name: 'first-peer', token: '1'.repeat(32) }],
  })
  const secondRelay = await startMockRelay({
    passwords: ['relay-pass-222'],
    peers: [{ name: 'second-peer', token: '2'.repeat(32) }],
  })
  let lastEdited
  const ctx = {
    fiber: { entry: { options: { id: 'dsh-peer-link' } } },
    get(serviceName) {
      if (serviceName !== 'configEditor') return undefined
      return { async edit(target, change) { lastEdited = change({}, {}) } }
    },
  }
  try {
    await new PeerLinkUiService({
      config: normalizeConfig({ name: 'hub-node', peers: [] }),
      ctx,
      link: {},
    }).relayConnect({ url: firstRelay.url, password: 'relay-pass-111' })
    await new PeerLinkUiService({ config: lastEdited, ctx, link: {} })
      .relayConnect({ url: secondRelay.url, password: 'relay-pass-222' })
    assert.equal(lastEdited.relays.length, 2)
    assert.deepEqual(lastEdited.relays.map((relay) => relay.url), [firstRelay.url, secondRelay.url])
    assert.deepEqual(lastEdited.peers.map((peer) => peer.name), ['first-peer', 'second-peer'])
    assert.equal(lastEdited.peers[0].url, firstRelay.url)
    assert.equal(lastEdited.peers[1].url, secondRelay.url)
  } finally {
    await firstRelay.close()
    await secondRelay.close()
  }
})

test('relayConnect can edit an existing relay address and replace only its group', async () => {
  const firstRelay = await startMockRelay({
    passwords: ['relay-pass-first'],
    peers: [{ name: 'old-peer', token: '1'.repeat(32) }],
  })
  const secondRelay = await startMockRelay({
    passwords: ['relay-pass-second'],
    peers: [{ name: 'new-peer', token: '2'.repeat(32) }],
  })
  let lastEdited
  const ctx = {
    fiber: { entry: { options: { id: 'dsh-peer-link' } } },
    get(serviceName) {
      if (serviceName !== 'configEditor') return undefined
      return { async edit(target, change) { lastEdited = change({}, {}) } }
    },
  }
  try {
    await new PeerLinkUiService({
      config: normalizeConfig({ name: 'edit-node', peers: [] }),
      ctx,
      link: {},
    }).relayConnect({ url: firstRelay.url, password: 'relay-pass-first' })
    const editedClientId = lastEdited.relays[0].clientId
    await new PeerLinkUiService({ config: lastEdited, ctx, link: {} }).relayConnect({
      url: secondRelay.url,
      password: 'relay-pass-second',
      previousUrl: firstRelay.url,
    })
    assert.equal(lastEdited.relays.length, 1)
    assert.equal(lastEdited.relays[0].url, secondRelay.url)
    assert.equal(lastEdited.relays[0].secret, 'relay-pass-second')
    assert.equal(lastEdited.relays[0].clientId, editedClientId)
    assert.deepEqual(lastEdited.peers.map((peer) => peer.name), ['new-peer'])
    assert.equal(lastEdited.peers[0].url, secondRelay.url)
    assert.equal(lastEdited.peers[0].token, '2'.repeat(32))
  } finally {
    await firstRelay.close()
    await secondRelay.close()
  }
})
