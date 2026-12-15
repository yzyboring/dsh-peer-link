import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import { normalizeConfig } from '../lib/config.js'
import { mergeRelayPeers, normalizeRelayOrigin } from '../lib/relay.js'
import { PeerLinkUiService, UiRequestError } from '../lib/ui-api.js'
import { getFreePort } from './helpers.js'

const TOKEN = 'r'.repeat(32)
const MANUAL_TOKEN = 'm'.repeat(32)

test('normalizes relay origins and merges relay directories without touching manual peers', () => {
  assert.equal(normalizeRelayOrigin('relay.example.com'), 'https://relay.example.com')
  assert.throws(() => normalizeRelayOrigin('https://relay.example.com/path'), /without a path/)
  assert.throws(() => normalizeRelayOrigin('ftp://relay.example.com'), /must use https/)
  const base = normalizeConfig({
    name: 'this-node',
    peers: [{ name: 'manual', url: 'http://192.168.1.20:43871', token: MANUAL_TOKEN }],
  })
  const merged = mergeRelayPeers(base, {
    url: 'https://relay.example.com',
    peers: [{ name: 'other-node', token: TOKEN }],
  })
  assert.equal(merged.pollIntervalMs, 1000)
  assert.deepEqual(merged.peers.map((peer) => peer.name), ['manual', 'other-node'])
  assert.equal(merged.peers[1].url, 'https://relay.example.com')
  assert.equal(mergeRelayPeers(merged, { url: 'https://relay.example.com', peers: [{ name: 'other-node', token: TOKEN }] }), null)
  const removed = mergeRelayPeers(merged, { url: 'https://relay.example.com', peers: [] })
  assert.deepEqual(removed.peers.map((peer) => peer.name), ['manual'])
  const collision = normalizeConfig({
    name: 'this-node',
    peers: [{ name: 'other-node', url: 'http://192.168.1.20:43871', token: MANUAL_TOKEN }],
  })
  const migrated = mergeRelayPeers(collision, {
    url: 'https://relay.example.com',
    peers: [{ name: 'other-node', token: TOKEN }],
  })
  assert.deepEqual(migrated.peers, [{ name: 'other-node', url: 'https://relay.example.com', token: TOKEN }])
  const blocked = normalizeConfig({
    name: 'this-node',
    relayUrl: 'https://relay.example.com',
    relaySecret: 'relay-pass-123',
    relayClientId: 'client_abcdef123456',
    relayBlocked: ['other-node'],
  })
  assert.equal(mergeRelayPeers(blocked, {
    url: 'https://relay.example.com',
    peers: [{ name: 'other-node', token: TOKEN }],
  }), null)
})

test('relayConnect registers with the relay and saves relay fields and peer tokens', async () => {
  const port = await getFreePort()
  const received = []
  const server = http.createServer((request, response) => {
    let body = ''
    request.on('data', (chunk) => { body += chunk })
    request.on('end', () => {
      const parsed = JSON.parse(body)
      received.push(parsed)
      response.setHeader('content-type', 'application/json')
      if (request.url === '/relay/register' && parsed.secret === 'relay-pass-123') {
        response.writeHead(200)
        response.end(JSON.stringify({
          ok: true,
          protocol: 1,
          clientId: parsed.clientId,
          name: parsed.name,
          peers: [{ name: 'other-node', token: TOKEN }],
        }))
      } else {
        response.writeHead(401)
        response.end(JSON.stringify({ error: { code: 'invalid_password', message: 'Invalid relay connection password' } }))
      }
    })
  })
  await new Promise((resolve) => server.listen(port, '127.0.0.1', resolve))
  try {
    const config = normalizeConfig({ name: 'this-node', peers: [], relayBlocked: ['stale-peer'] })
    let edited
    const ctx = {
      fiber: { entry: { options: { id: 'dsh-peer-link' } } },
      get(serviceName) {
        if (serviceName !== 'configEditor') return undefined
        return { async edit(target, change) { edited = change({}, {}) } }
      },
    }
    const service = new PeerLinkUiService({ config, ctx, link: {} })
    const result = await service.relayConnect({ url: `http://127.0.0.1:${port}`, password: 'relay-pass-123' })
    assert.equal(result.ok, true)
    assert.deepEqual(result.peers, ['other-node'])
    assert.equal(received.length, 1)
    assert.equal(received[0].name, 'this-node')
    assert.equal(received[0].secret, 'relay-pass-123')
    assert.match(received[0].clientId, /^[a-f0-9]{32}$/)
    assert.equal(edited.relayUrl, `http://127.0.0.1:${port}`)
    assert.equal(edited.relaySecret, 'relay-pass-123')
    assert.equal(edited.relayClientId, received[0].clientId)
    assert.equal(edited.relayBlocked, undefined)
    assert.equal(edited.pollIntervalMs, 1000)
    assert.deepEqual(edited.peers.map((peer) => peer.name), ['other-node'])
    assert.equal(edited.peers[0].url, `http://127.0.0.1:${port}`)
    assert.equal(edited.peers[0].token, TOKEN)

    await assert.rejects(
      service.relayConnect({ url: `http://127.0.0.1:${port}`, password: 'wrong-password' }),
      (error) => error instanceof UiRequestError
        && error.code === 'relay_connect_failed'
        && /Invalid relay connection password/.test(error.message),
    )
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
