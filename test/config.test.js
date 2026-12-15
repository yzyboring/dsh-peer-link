import test from 'node:test'
import assert from 'node:assert/strict'
import { Config, defaultNodeName, inboxTitleFor, normalizeConfig } from '../lib/config.js'

const TOKEN_A = 'a'.repeat(32)
const TOKEN_B = 'b'.repeat(32)

test('normalizes defaults and peer URLs', () => {
  const config = normalizeConfig({
    name: '  office  ',
    peers: [
      { name: 'lab', url: 'http://192.168.1.20:43871/', token: TOKEN_A },
      { name: 'cloud', url: 'https://peer.example.com:443', token: TOKEN_B, caFile: 'C:\\certs\\ca.pem' },
    ],
  })
  assert.equal(config.name, 'office')
  assert.equal(config.listen, null)
  assert.equal(config.peers[0].url, 'http://192.168.1.20:43871')
  assert.equal(config.peers[1].url, 'https://peer.example.com')
  assert.equal(config.maxMessageBytes, 16384)
  assert.equal(config.requestTimeoutMs, 10000)
  assert.equal(config.rateLimitPerMinute, 60)
  assert.equal(config.pollIntervalMs, 0)
  assert.equal(config.enabled, true)
  assert.equal(config.remotePassword, undefined)
  assert.equal(config.peers[1].caFile, 'C:\\certs\\ca.pem')
  assert.equal(inboxTitleFor('office'), 'DSH Peer Inbox · office')
})

test('config accepts a complete TLS listener config', () => {
  const config = normalizeConfig({
    name: 'office',
    listen: { host: '0.0.0.0', port: 43871, tls: { certFile: 'cert.pem', keyFile: 'key.pem' } },
    peers: [],
    inboxSessionId: 'session-123',
    maxMessageBytes: 1024,
    requestTimeoutMs: 5000,
    rateLimitPerMinute: 5,
  })
  assert.deepEqual(config.listen, {
    host: '0.0.0.0',
    port: 43871,
    tls: { certFile: 'cert.pem', keyFile: 'key.pem' },
  })
  assert.equal(config.inboxSessionId, 'session-123')
  assert.equal(config.maxMessageBytes, 1024)
})

test('Standard Schema returns structured issues instead of throwing', () => {
  const result = Config['~standard'].validate({ name: '', peers: [{ name: 'x', url: 'ftp://x', token: 'short' }] })
  assert.ok(Array.isArray(result.issues))
  assert.ok(result.issues.some(issue => issue.path?.includes('name')))
  assert.ok(result.issues.some(issue => issue.path?.includes('url')))
  assert.ok(result.issues.some(issue => issue.path?.includes('token')))
})

test('Standard Schema returns normalized value for valid input', () => {
  const result = Config['~standard'].validate({ name: 'office', peers: [] })
  assert.equal(result.issues, undefined)
  assert.equal(result.value.name, 'office')
  assert.equal(result.value.listen, null)
})

test('rejects malformed top-level config and unknown fields', () => {
  assert.throws(() => normalizeConfig(null), /config must be an object/)
  assert.throws(
    () => normalizeConfig({ name: 'office', typoField: true }),
    error => error.name === 'ConfigValidationError'
      && error.issues.some(issue => issue.message.includes('typoField')),
  )
})

test('generates a stable default node name when name is omitted and validates explicit names and listen fields', () => {
  const first = normalizeConfig({ peers: [] })
  const second = normalizeConfig({ peers: [] })
  assert.match(first.name, /^dsh-[0-9a-f]{8}$/)
  assert.equal(first.name, second.name)
  assert.equal(first.name, defaultNodeName())
  assert.throws(() => normalizeConfig({ name: null, peers: [] }), /name must be a string/)
  assert.throws(() => normalizeConfig({ name: '   ' }), /name must not be empty/)
  assert.throws(() => normalizeConfig({ name: 'x'.repeat(65) }), /at most 48 characters/)
  assert.throws(() => normalizeConfig({ name: 'office pc' }), /letters, numbers/)
  assert.throws(() => normalizeConfig({ name: 'office\u200Bpc' }), /letters, numbers/)
  assert.throws(() => normalizeConfig({ name: '中'.repeat(17) }), /at most 48 UTF-8 bytes/)
  assert.equal(normalizeConfig({ name: '中'.repeat(16) }).name, '中'.repeat(16))
  assert.ok(Buffer.byteLength(inboxTitleFor('中'.repeat(16)), 'utf8') <= 80)
  assert.throws(
    () => normalizeConfig({ name: 'office', listen: { host: '0.0.0.0', port: 0 } }),
    /listen.port must be an integer from 1 to 65535/,
  )
  assert.throws(
    () => normalizeConfig({ name: 'office', listen: { host: '', port: 1234 } }),
    /listen.host must not be empty/,
  )
  assert.throws(
    () => normalizeConfig({ name: 'office', listen: { host: 'localhost', port: 1234, tls: { certFile: 'cert.pem' } } }),
    /listen.tls.keyFile/,
  )
})

test('rejects invalid peer URLs, tokens, and duplicate names/tokens, but allows same-name nodes', () => {
  const base = { name: 'office' }
  assert.throws(
    () => normalizeConfig({ ...base, peers: [{ name: 'lab', url: 'ftp://host:1234', token: TOKEN_A }] }),
    /must use http:\/\/ or https:\/\//,
  )
  assert.throws(
    () => normalizeConfig({ ...base, peers: [{ name: 'lab', url: 'http://host:1234/path', token: TOKEN_A }] }),
    /must be an origin without a path/,
  )
  assert.throws(
    () => normalizeConfig({ ...base, peers: [{ name: 'lab', url: 'http://user:pass@host:1234', token: TOKEN_A }] }),
    /must not include credentials/,
  )
  assert.throws(
    () => normalizeConfig({ ...base, peers: [{ name: 'lab', url: 'http://host:1234', token: 'short' }] }),
    /16–512/,
  )
  const sameName = normalizeConfig({
    ...base,
    peers: [{ name: 'office', url: 'http://host:1234', token: TOKEN_A }],
  })
  assert.equal(sameName.peers[0].name, 'office')
  assert.throws(
    () => normalizeConfig({
      ...base,
      peers: [
        { name: 'lab', url: 'http://host1:1234', token: TOKEN_A },
        { name: 'lab', url: 'http://host2:1234', token: TOKEN_B },
      ],
    }),
    /peer names must be unique/,
  )
  assert.throws(
    () => normalizeConfig({
      ...base,
      peers: [
        { name: 'lab', url: 'http://host1:1234', token: TOKEN_A },
        { name: 'home', url: 'http://host2:1234', token: TOKEN_A },
      ],
    }),
    /different token/,
  )
  assert.throws(
    () => normalizeConfig({ ...base, peers: [{ name: 'lab', url: 'http://host:1234', token: TOKEN_A, caFile: 'ca.pem' }] }),
    /caFile is only meaningful with an https:\/\/ URL/,
  )
})

test('validates the master connection switch and optional remote pairing password', () => {
  assert.equal(normalizeConfig({ name: 'office' }).enabled, true)
  assert.equal(normalizeConfig({ name: 'office', enabled: false }).enabled, false)
  assert.equal(normalizeConfig({ name: 'office', lanEnabled: false }).enabled, false)
  assert.equal(normalizeConfig({ name: 'office', enabled: true, lanEnabled: true }).enabled, true)
  assert.equal(normalizeConfig({ name: 'office' }).lanEnabled, undefined)
  assert.throws(() => normalizeConfig({ name: 'office', enabled: 'yes' }), /enabled must be a boolean/)
  assert.throws(() => normalizeConfig({ name: 'office', lanEnabled: 'yes' }), /lanEnabled must be a boolean/)
  assert.throws(
    () => normalizeConfig({ name: 'office', enabled: true, lanEnabled: false }),
    /must not disagree/,
  )
  assert.equal(normalizeConfig({ name: 'office', remotePassword: '  remote-pass-123  ' }).remotePassword, 'remote-pass-123')
  assert.throws(() => normalizeConfig({ name: 'office', remotePassword: 'short' }), /8–128/)
  assert.throws(() => normalizeConfig({ name: 'office', remotePassword: 'has\u0000control' }), /control characters/)
  assert.throws(() => normalizeConfig({ name: 'office', remotePassword: 12345678 }), /non-empty string/)
})

test('validates numeric bounds and inboxSessionId', () => {
  assert.throws(() => normalizeConfig({ name: 'office', maxMessageBytes: 0 }), /maxMessageBytes/)
  assert.throws(() => normalizeConfig({ name: 'office', maxMessageBytes: 65537 }), /maxMessageBytes/)
  assert.throws(() => normalizeConfig({ name: 'office', requestTimeoutMs: 999 }), /requestTimeoutMs/)
  assert.throws(() => normalizeConfig({ name: 'office', rateLimitPerMinute: 0 }), /rateLimitPerMinute/)
  assert.throws(() => normalizeConfig({ name: 'office', inboxSessionId: 'bad id' }), /inboxSessionId/)
})

test('allows pull-only peers without a URL and validates pollIntervalMs', () => {
  const config = normalizeConfig({
    name: 'office',
    peers: [{ name: 'laptop', token: TOKEN_A }],
    pollIntervalMs: 1000,
  })
  assert.equal(config.peers[0].url, undefined)
  assert.equal(config.peers[0].name, 'laptop')
  assert.equal(config.pollIntervalMs, 1000)
  assert.throws(
    () => normalizeConfig({ name: 'office', pollIntervalMs: 100 }),
    /pollIntervalMs must be 0 \(disabled\) or from 250 to 60000/,
  )
  assert.throws(
    () => normalizeConfig({ name: 'office', pollIntervalMs: 60001 }),
    /pollIntervalMs must be an integer/,
  )
  assert.throws(
    () => normalizeConfig({ name: 'office', peers: [{ name: 'laptop', token: TOKEN_A, caFile: 'ca.pem' }] }),
    /caFile requires a peer url/,
  )
})

test('the documented token placeholder is rejected until replaced', () => {
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      peers: [{ name: 'lab', url: 'http://192.168.1.20:43871', token: 'REPLACE WITH RANDOM TOKEN' }],
    }),
    /token must be 16–512 visible ASCII characters without whitespace/,
  )
})

test('validates multiple relay entries and migrates legacy single-relay fields', () => {
  const config = normalizeConfig({
    name: 'office',
    relays: [
      {
        url: 'https://relay.example.com/',
        secret: 'relay-secret-123',
        clientId: 'client_abcdef123456',
        blocked: ['other-node', 'other-node', 'another-node'],
      },
      {
        url: 'http://127.0.0.1:9443',
        secret: 'relay-secret-456',
        clientId: 'client_abcdef654321',
      },
    ],
  })
  assert.equal(config.relays.length, 2)
  assert.equal(config.relays[0].url, 'https://relay.example.com')
  assert.equal(config.relays[0].secret, 'relay-secret-123')
  assert.equal(config.relays[0].clientId, 'client_abcdef123456')
  assert.deepEqual(config.relays[0].blocked, ['other-node', 'another-node'])
  assert.equal(config.relays[1].url, 'http://127.0.0.1:9443')
  assert.equal(config.relayUrl, undefined)
  assert.equal(config.relayBlocked, undefined)

  const legacy = normalizeConfig({
    name: 'office',
    relayUrl: 'https://relay.example.com/',
    relaySecret: 'relay-secret-123',
    relayClientId: 'client_abcdef123456',
    relayBlocked: ['legacy-peer'],
  })
  assert.deepEqual(legacy.relays, [{
    url: 'https://relay.example.com',
    secret: 'relay-secret-123',
    clientId: 'client_abcdef123456',
    blocked: ['legacy-peer'],
  }])
  assert.equal(legacy.relayUrl, undefined)
  assert.equal(legacy.relayBlocked, undefined)
  assert.equal(normalizeConfig({ name: 'office' }).relays, undefined)

  assert.throws(
    () => normalizeConfig({ name: 'office', relays: 'not-an-array' }),
    /relays must be an array/,
  )
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      relays: [{
        url: 'ftp://relay.example.com',
        secret: 'relay-secret-123',
        clientId: 'client_abcdef123456',
      }],
    }),
    /relays\[0\]\.url must use http/,
  )
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      relays: [{ url: 'https://relay.example.com', secret: 'short', clientId: 'client_abcdef123456' }],
    }),
    /relay secret must be 8–512/,
  )
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      relays: [{ url: 'https://relay.example.com', secret: 'relay-secret-123', clientId: 'bad id' }],
    }),
    /relay clientId/,
  )
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      relays: [{
        url: 'https://relay.example.com',
        secret: 'relay-secret-123',
        clientId: 'client_abcdef123456',
        blocked: 'other-node',
      }],
    }),
    /blocked must be an array/,
  )
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      relays: [{
        url: 'https://relay.example.com',
        secret: 'relay-secret-123',
        clientId: 'client_abcdef123456',
        blocked: ['bad name'],
      }],
    }),
    /blocked peer name/,
  )
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      relays: [
        { url: 'https://relay.example.com', secret: 'relay-secret-123', clientId: 'client_abcdef123456' },
        { url: 'https://relay.example.com/', secret: 'relay-secret-456', clientId: 'client_abcdef654321' },
      ],
    }),
    /Duplicate relay URL/,
  )
  assert.throws(
    () => normalizeConfig({ name: 'office', relayUrl: 'https://relay.example.com', relaySecret: 'relay-secret-123' }),
    /must be set together/,
  )
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      relays: [{ url: 'https://relay.example.com', secret: 'relay-secret-123', clientId: 'client_abcdef123456' }],
      relayUrl: 'https://relay.example.com',
      relaySecret: 'relay-secret-123',
      relayClientId: 'client_abcdef123456',
    }),
    /cannot be combined/,
  )
  assert.throws(
    () => normalizeConfig({
      name: 'office',
      relays: Array.from({ length: 17 }, (_, index) => ({
        url: `https://relay${index}.example.com`,
        secret: 'relay-secret-123',
        clientId: 'client_abcdef123456',
      })),
    }),
    /at most 16 entries/,
  )
})
