import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { PeerLinkError } from '../lib/errors.js'
import { PeerLink } from '../lib/peer-link.js'
import { PROTOCOL_VERSION } from '../lib/protocol.js'
import { requestPeerInfo, requestPeerMessage } from '../lib/transport.js'
import { FakeInbox, getFreePort, makeNodeConfig, makeToken } from './helpers.js'

/**
 * Poll a predicate until it succeeds or the deadline expires.
 * @param {() => boolean | Promise<boolean>} predicate - Condition.
 * @param {number} [timeoutMs] - Maximum wait.
 */
async function waitFor(predicate, timeoutMs = 4_000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    if (await predicate()) return
    if (Date.now() > deadline) throw new Error('Timed out waiting for condition')
    await delay(25)
  }
}

/**
 * Start two linked nodes with symmetric peer rows on loopback.
 * @param {(context: object) => Promise<void>} run - Test body.
 * @param {{ alphaOverrides?: object, betaOverrides?: object }} [options] - Per-node config overrides.
 */
async function withPair(run, { alphaOverrides = {}, betaOverrides = {} } = {}) {
  const [alphaPort, betaPort] = await Promise.all([getFreePort(), getFreePort()])
  const token = makeToken(`pair-${alphaPort}-${betaPort}`)
  const alphaConfig = makeNodeConfig('alpha', alphaPort, [
    { name: 'beta', url: `http://127.0.0.1:${betaPort}`, token },
  ], alphaOverrides)
  const betaConfig = makeNodeConfig('beta', betaPort, [
    { name: 'alpha', url: `http://127.0.0.1:${alphaPort}`, token },
  ], betaOverrides)
  const alphaInbox = new FakeInbox('alpha')
  const betaInbox = new FakeInbox('beta')
  const alpha = new PeerLink({ config: alphaConfig, inbox: alphaInbox })
  const beta = new PeerLink({ config: betaConfig, inbox: betaInbox })
  let started = false
  try {
    await Promise.all([alpha.start(), beta.start()])
    started = true
    await run({
      alpha, beta, alphaInbox, betaInbox, alphaConfig, betaConfig, token, alphaPort, betaPort,
    })
  } finally {
    await Promise.allSettled([alpha.stop(), beta.stop()])
  }
}

test('two nodes exchange messages in both directions and report online', async () => {
  await withPair(async ({ alpha, beta, alphaInbox, betaInbox }) => {
    const sent = await alpha.send({ peer: 'beta', message: 'hello from alpha', senderSessionId: 'session-alpha' })
    assert.equal(sent.delivered, true)
    assert.equal(sent.peer, 'beta')
    assert.equal(sent.inbox_title, 'DSH Peer Inbox · beta')
    assert.equal(sent.inbox_session_id, 'inbox-alpha')
    assert.equal(sent.duplicate, false)
    assert.match(sent.message_id, /^[0-9a-f-]{36}$/)
    assert.equal(betaInbox.deliveries.length, 1)
    assert.equal(betaInbox.deliveries[0].from, 'alpha')
    assert.equal(betaInbox.deliveries[0].text, 'hello from alpha')
    assert.equal(betaInbox.deliveries[0].senderSessionId, 'session-alpha')

    const reply = await beta.send({ peer: 'alpha', message: 'hello back from beta' })
    assert.equal(reply.delivered, true)
    assert.equal(alphaInbox.deliveries.length, 1)
    assert.equal(alphaInbox.deliveries[0].from, 'beta')
    assert.equal(alphaInbox.deliveries[0].text, 'hello back from beta')
    assert.equal(alphaInbox.deliveries[0].senderSessionId, undefined)

    const status = await alpha.status()
    assert.equal(status.node, 'alpha')
    assert.equal(status.protocol, PROTOCOL_VERSION)
    assert.equal(status.listen.enabled, true)
    assert.equal(status.peers.length, 1)
    assert.equal(status.peers[0].status, 'online')
    assert.equal(status.peers[0].remote_node_name, 'beta')
    assert.equal(status.peers[0].remote_inbox_session_id, 'inbox-alpha')
    assert.equal(status.peers[0].last_outbound_at > 0, true)
    assert.equal(status.inbox.session_id, 'inbox-beta')

    const notProbed = await beta.status({ probe: false })
    assert.equal(notProbed.peers[0].status, 'not_probed')
    assert.equal(notProbed.peers[0].remote_node_name, undefined)
  })
})

test('the master switch blocks listening, probing, and sending', async () => {
  const port = await getFreePort()
  const token = makeToken('disabled-master-switch')
  const config = makeNodeConfig('off-node', port, [
    { name: 'beta', url: 'http://127.0.0.1:1', token },
  ], { enabled: false, pollIntervalMs: 1000 })
  const link = new PeerLink({ config, inbox: new FakeInbox('off-node') })
  try {
    await link.start()
    assert.equal(link.server, undefined)
    assert.equal(link.polling, false)
    const status = await link.status()
    assert.equal(status.connections_enabled, false)
    assert.equal(status.polling_active, false)
    assert.equal(status.peers[0].status, 'not_probed')
    await assert.rejects(
      link.send({ peer: 'beta', message: 'should not send' }),
      (error) => error instanceof PeerLinkError && error.code === 'connections_disabled',
    )
  } finally {
    await link.stop()
  }
})

test('duplicate message ids are accepted once and conflicting reuse is rejected', async () => {
  await withPair(async ({ alphaConfig, betaInbox }) => {
    const peer = alphaConfig.peers[0]
    const message = {
      protocol: PROTOCOL_VERSION,
      id: 'dedupe-message-0001',
      from: 'alpha',
      text: 'deliver me exactly once',
      sentAt: Date.now(),
    }
    const first = await requestPeerMessage(peer, message, { timeoutMs: 2000 })
    assert.equal(first.duplicate, false)
    assert.equal(first.accepted, true)
    const second = await requestPeerMessage(peer, message, { timeoutMs: 2000 })
    assert.equal(second.duplicate, true)
    assert.equal(second.messageId, message.id)
    assert.equal(betaInbox.deliveries.length, 1)

    await assert.rejects(
      () => requestPeerMessage(peer, { ...message, text: 'different text, same id' }, { timeoutMs: 2000 }),
      error => error.code === 'peer_message_id_conflict' && error.status === 409,
    )
    assert.equal(betaInbox.deliveries.length, 1)
  })
})

test('authentication, sender identity, content type, and malformed bodies are enforced', async () => {
  await withPair(async ({ token, alphaPort, betaPort, alphaConfig }) => {
    const info = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/info`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(info.status, 200)
    const infoBody = await info.json()
    assert.equal(infoBody.node.name, 'beta')
    assert.equal(infoBody.protocol, PROTOCOL_VERSION)

    const missing = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/info`)
    assert.equal(missing.status, 401)
    assert.equal((await missing.json()).error.code, 'unauthorized')

    const wrongUrl = await fetch(`http://127.0.0.1:${betaPort}/not-a-route`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(wrongUrl.status, 404)

    const getMessages = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/messages`, {
      headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(getMessages.status, 405)
    assert.equal(getMessages.headers.get('allow'), 'POST')

    const wrongMethodInfo = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/info`, {
      method: 'POST', headers: { authorization: `Bearer ${token}` },
    })
    assert.equal(wrongMethodInfo.status, 405)

    const badType = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'text/plain' },
      body: JSON.stringify({ protocol: 1, id: 'abcdefgh', from: 'alpha', text: 'x' }),
    })
    assert.equal(badType.status, 415)

    const wrongSender = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ protocol: 1, id: 'abcdefgh', from: 'beta', text: 'x' }),
    })
    assert.equal(wrongSender.status, 403)
    assert.equal((await wrongSender.json()).error.code, 'sender_mismatch')

    const invalidJson = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: '{not-json',
    })
    assert.equal(invalidJson.status, 400)
    assert.equal((await invalidJson.json()).error.code, 'invalid_json')

    const unsupported = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/messages`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ protocol: 99, id: 'abcdefgh', from: 'alpha', text: 'x' }),
    })
    assert.equal(unsupported.status, 400)
    assert.equal((await unsupported.json()).error.code, 'unsupported_protocol')

    const wrongToken = await fetch(`http://127.0.0.1:${betaPort}/dsh-peer-link/v1/info`, {
      headers: { authorization: `Bearer ${makeToken('wrong')}` },
    })
    assert.equal(wrongToken.status, 401)

    // Unreachable peer and unauthorized responses surface as typed errors.
    const wrongClient = alphaConfig.peers[0]
    await assert.rejects(
      () => requestPeerMessage(
        { ...wrongClient, token: makeToken('wrong') },
        { protocol: 1, id: 'wrong-token-0001', from: 'alpha', text: 'x', sentAt: Date.now() },
        { timeoutMs: 2000 },
      ),
      error => error.code === 'peer_unauthorized' && error.status === 401,
    )
    const refusedPort = await getFreePort()
    await assert.rejects(
      () => requestPeerInfo({ name: 'offline', url: `http://127.0.0.1:${refusedPort}`, token }, { timeoutMs: 1000 }),
      error => error.code === 'peer_unreachable',
    )
  })
})

test('message size limits apply locally and on the receiving node', async () => {
  await withPair(async ({ alpha, beta, alphaInbox }) => {
    await assert.rejects(
      () => alpha.send({ peer: 'beta', message: 'x'.repeat(16385) }),
      error => error.code === 'message_too_large',
    )
    const status = await alpha.status({ probe: false })
    assert.equal(status.peers[0].status, 'not_probed')
    assert.equal(alphaInbox.deliveries.length, 0)
  })
  await withPair(async ({ alpha }) => {
    await assert.rejects(
      () => alpha.send({ peer: 'beta', message: 'sixsix' }),
      error => error.code === 'peer_message_too_large' && error.status === 413,
    )
  }, { betaOverrides: { maxMessageBytes: 5 } })
})

test('per-peer rate limiting rejects a burst with retry metadata', async () => {
  await withPair(async ({ alpha, betaInbox }) => {
    await alpha.send({ peer: 'beta', message: 'first' })
    await assert.rejects(
      () => alpha.send({ peer: 'beta', message: 'second' }),
      error => error.code === 'peer_rate_limited' && error.status === 429,
    )
    assert.equal(betaInbox.deliveries.length, 1)
  }, { betaOverrides: { rateLimitPerMinute: 1 } })
})

test('unknown peers, blank messages, and delivered inbox errors produce actionable failures', async () => {
  await withPair(async ({ alpha, beta, betaInbox }) => {
    await assert.rejects(
      () => alpha.send({ peer: 'ghost', message: 'hello' }),
      error => error.code === 'unknown_peer' && error.message.includes('beta'),
    )
    await assert.rejects(
      () => alpha.send({ peer: 'beta', message: '   ' }),
      error => error.code === 'message_too_large' || error.code === 'invalid_message',
    )
    await assert.rejects(
      () => alpha.send({ peer: 'beta', message: 42 }),
      error => error.code === 'invalid_message',
    )
    betaInbox.deliverError = new PeerLinkError('inbox disk unavailable', 'inbox_unavailable')
    await assert.rejects(
      () => alpha.send({ peer: 'beta', message: 'should fail' }),
      error => error.code === 'peer_inbox_unavailable',
    )
    assert.equal(betaInbox.deliveries.length, 0)
    const report = await alpha.status({ probe: false })
    assert.match(report.peers[0].last_error, /inbox disk unavailable/)
    void beta
  })
})

test('status probes handle offline peers without failing the whole status', async () => {
  await withPair(async () => {
    const offlinePort = await getFreePort()
    const offlineConfig = makeNodeConfig('alpha', await getFreePort(), [
      { name: 'offline', url: `http://127.0.0.1:${offlinePort}`, token: makeToken('offline') },
    ])
    const offlineNode = new PeerLink({
      config: { ...offlineConfig, listen: null },
      inbox: new FakeInbox('alpha'),
    })
    // Only probe this node's config; it does not need to listen.
    const status = await offlineNode.status({ probe: true })
    assert.equal(status.listen.enabled, false)
    assert.equal(status.peers.find(peer => peer.name === 'offline').status, 'offline')
    assert.match(status.peers.find(peer => peer.name === 'offline').error, /refused|Cannot reach|refused the connection/)
  })
})

test('one-way reachability: a NATed node polls the public node and both directions work', async () => {
  const [alphaPort, betaPort] = await Promise.all([getFreePort(), getFreePort()])
  const token = makeToken(`pull-${alphaPort}-${betaPort}`)
  const alphaConfig = makeNodeConfig('alpha', alphaPort, [
    { name: 'beta', token },
  ])
  // beta has no listener: it relies entirely on outbound requests to alpha.
  const betaConfig = makeNodeConfig('beta', betaPort, [
    { name: 'alpha', url: `http://127.0.0.1:${alphaPort}`, token },
  ], { listen: null, pollIntervalMs: 250 })
  const alphaInbox = new FakeInbox('alpha')
  const betaInbox = new FakeInbox('beta')
  const alpha = new PeerLink({ config: alphaConfig, inbox: alphaInbox })
  const beta = new PeerLink({ config: betaConfig, inbox: betaInbox })
  try {
    await alpha.start()
    await beta.start()
    assert.equal(beta.server, undefined, 'beta is poll-only and has no listener')

    const queued = await alpha.send({ peer: 'beta', message: 'queued for the NATed node' })
    assert.equal(queued.delivered, false)
    assert.equal(queued.queued, true)
    assert.equal(queued.peer, 'beta')
    assert.equal(queued.inbox_session_id, undefined)
    const before = await alpha.status({ probe: true })
    assert.equal(before.peers[0].status, 'pull_only')
    assert.equal(before.peers[0].queued_messages, 1)

    await waitFor(() => betaInbox.deliveries.length === 1)
    assert.equal(betaInbox.deliveries[0].from, 'alpha')
    assert.equal(betaInbox.deliveries[0].text, 'queued for the NATed node')
    await waitFor(async () => {
      const current = await alpha.status({ probe: false })
      return current.peers[0].queued_messages === 0
    })

    // The NATed node initiates the outbound request, so its reply reaches alpha directly.
    const reply = await beta.send({ peer: 'alpha', message: 'hello from behind NAT' })
    assert.equal(reply.delivered, true)
    assert.equal(reply.queued, false)
    assert.equal(alphaInbox.deliveries.length, 1)
    assert.equal(alphaInbox.deliveries[0].from, 'beta')
    assert.equal(alphaInbox.deliveries[0].text, 'hello from behind NAT')

    const betaStatus = await beta.status({ probe: true })
    assert.equal(betaStatus.listen.enabled, false)
    assert.equal(betaStatus.poll_interval_ms, 250)
    assert.equal(betaStatus.polling_active, true)
    assert.equal(betaStatus.peers[0].status, 'online')
    assert.equal(betaStatus.peers[0].remote_node_name, 'alpha')
  } finally {
    await Promise.allSettled([alpha.stop(), beta.stop()])
  }
})

test('a successful probe clears a previous last_error', async () => {
  const [alphaPort, betaPort] = await Promise.all([getFreePort(), getFreePort()])
  const token = makeToken(`recover-${alphaPort}-${betaPort}`)
  const alphaConfig = makeNodeConfig('alpha', alphaPort, [
    { name: 'beta', url: `http://127.0.0.1:${betaPort}`, token },
  ], { requestTimeoutMs: 1_000 })
  const betaConfig = makeNodeConfig('beta', betaPort, [
    { name: 'alpha', url: `http://127.0.0.1:${alphaPort}`, token },
  ], { requestTimeoutMs: 1_000 })
  const alpha = new PeerLink({ config: alphaConfig, inbox: new FakeInbox('alpha') })
  const beta = new PeerLink({ config: betaConfig, inbox: new FakeInbox('beta') })
  const offline = await alpha.status()
  assert.equal(offline.peers[0].status, 'offline')
  assert.match(offline.peers[0].last_error, /refused|Cannot reach/)
  try {
    await Promise.all([alpha.start(), beta.start()])
    const online = await alpha.status()
    assert.equal(online.peers[0].status, 'online')
    assert.equal(online.peers[0].last_error, undefined)
    assert.equal(online.peers[0].error, undefined)
  } finally {
    await Promise.allSettled([alpha.stop(), beta.stop()])
  }
})

test('caller-supplied message ids make direct and queued retries idempotent', async () => {
  await withPair(async ({ alpha, betaInbox }) => {
    const first = await alpha.send({ peer: 'beta', message: 'once only', messageId: 'direct-retry-0001' })
    const second = await alpha.send({ peer: 'beta', message: 'once only', messageId: 'direct-retry-0001' })
    assert.equal(first.delivered, true)
    assert.equal(first.duplicate, false)
    assert.equal(second.delivered, true)
    assert.equal(second.duplicate, true)
    assert.equal(betaInbox.deliveries.length, 1)
    await assert.rejects(
      () => alpha.send({ peer: 'beta', message: 'changed text', messageId: 'direct-retry-0001' }),
      error => error.code === 'peer_message_id_conflict',
    )
  })

  const port = await getFreePort()
  const token = makeToken(`queued-retry-${port}`)
  const config = makeNodeConfig('alpha', port, [{ name: 'beta', token }])
  const link = new PeerLink({ config, inbox: new FakeInbox('alpha') })
  const one = await link.send({ peer: 'beta', message: 'queued once', messageId: 'queued-retry-0001' })
  const two = await link.send({ peer: 'beta', message: 'queued once', messageId: 'queued-retry-0001' })
  assert.equal(one.queued, true)
  assert.equal(one.duplicate, undefined)
  assert.equal(two.duplicate, true)
  const status = await link.status({ probe: false })
  assert.equal(status.peers[0].queued_messages, 1)
  await assert.rejects(
    () => link.send({ peer: 'beta', message: 'different', messageId: 'queued-retry-0001' }),
    error => error.code === 'message_id_conflict',
  )
  await assert.rejects(
    () => link.send({ peer: 'beta', message: 'bad id', messageId: 'short' }),
    error => error.code === 'invalid_message_id',
  )
})

test('maximum-size text with JSON-escaped characters is accepted', async () => {
  await withPair(async ({ alpha, betaInbox }) => {
    const text = '"'.repeat(16384)
    const receipt = await alpha.send({ peer: 'beta', message: text })
    assert.equal(receipt.delivered, true)
    assert.equal(betaInbox.deliveries.length, 1)
    assert.equal(betaInbox.deliveries[0].text, text)
  })
})

test('pull queue drains large batches and a maximum-size message', async () => {
  /**
   * @param {string[]} messages - Texts to queue from alpha to beta.
   * @param {number} maxMessageBytes - Limit configured on both nodes.
   */
  const runCase = async (messages, maxMessageBytes) => {
    const [alphaPort, betaPort] = await Promise.all([getFreePort(), getFreePort()])
    const token = makeToken(`pull-large-${alphaPort}-${betaPort}-${maxMessageBytes}`)
    const alpha = new PeerLink({
      config: makeNodeConfig('alpha', alphaPort, [{ name: 'beta', token }], { maxMessageBytes }),
      inbox: new FakeInbox('alpha'),
    })
    const betaInbox = new FakeInbox('beta')
    const beta = new PeerLink({
      config: makeNodeConfig('beta', betaPort, [
        { name: 'alpha', url: `http://127.0.0.1:${alphaPort}`, token },
      ], { listen: null, pollIntervalMs: 250, maxMessageBytes }),
      inbox: betaInbox,
    })
    try {
      await alpha.start()
      await beta.start()
      for (const message of messages) {
        const receipt = await alpha.send({ peer: 'beta', message })
        assert.equal(receipt.queued, true)
      }
      await waitFor(() => betaInbox.deliveries.length === messages.length, 8_000)
      assert.deepEqual(betaInbox.deliveries.map(item => item.text), messages)
      await waitFor(async () => {
        const current = await alpha.status({ probe: false })
        return current.peers[0].queued_messages === 0
      }, 8_000)
    } finally {
      await Promise.allSettled([alpha.stop(), beta.stop()])
    }
  }

  await runCase(Array.from({ length: 5 }, (_, index) => `${index}:${'a'.repeat(15998)}`), 16384)
  await runCase(
    Array.from({ length: 140 }, (_, index) => `${String(index).padStart(3, '0')}${'b'.repeat(15997)}`),
    16384,
  )
  await runCase(['q'.repeat(65536)], 65536)
})

test('permanently rejected pull messages are reported and removed from the outbox', async () => {
  const [alphaPort, betaPort] = await Promise.all([getFreePort(), getFreePort()])
  const token = makeToken(`pull-reject-${alphaPort}-${betaPort}`)
  const alpha = new PeerLink({
    config: makeNodeConfig('alpha', alphaPort, [{ name: 'beta', token }]),
    inbox: new FakeInbox('alpha'),
  })
  const betaInbox = new FakeInbox('beta')
  const beta = new PeerLink({
    config: makeNodeConfig('beta', betaPort, [
      { name: 'alpha', url: `http://127.0.0.1:${alphaPort}`, token },
    ], { listen: null, pollIntervalMs: 250, maxMessageBytes: 5 }),
    inbox: betaInbox,
  })
  try {
    await alpha.start()
    await beta.start()
    await alpha.send({ peer: 'beta', message: 'sixsix' })
    await alpha.send({ peer: 'beta', message: 'ok' })
    await waitFor(() => betaInbox.deliveries.length === 1, 6_000)
    assert.equal(betaInbox.deliveries[0].text, 'ok')
    await waitFor(async () => {
      const current = await alpha.status({ probe: false })
      return current.peers[0].queued_messages === 0
        && /permanently rejected 1 queued message/.test(current.peers[0].last_error ?? '')
        && /larger than the configured limit of 5/.test(current.peers[0].last_error ?? '')
    }, 6_000)
  } finally {
    await Promise.allSettled([alpha.stop(), beta.stop()])
  }
})

test('large rejected acks with long message ids still clear the outbox', async () => {
  const [alphaPort, betaPort] = await Promise.all([getFreePort(), getFreePort()])
  const token = makeToken(`pull-reject-large-${alphaPort}-${betaPort}`)
  const wrongPeerName = 'n'.repeat(48)
  const alpha = new PeerLink({
    config: makeNodeConfig('alpha', alphaPort, [{ name: 'beta', token }]),
    inbox: new FakeInbox('alpha'),
  })
  const betaInbox = new FakeInbox('beta')
  const beta = new PeerLink({
    config: makeNodeConfig('beta', betaPort, [
      { name: wrongPeerName, url: `http://127.0.0.1:${alphaPort}`, token },
    ], { listen: null, pollIntervalMs: 250 }),
    inbox: betaInbox,
  })
  try {
    await alpha.start()
    await beta.start()
    for (let index = 0; index < 256; index += 1) {
      const messageId = `m${String(index).padStart(3, '0')}${'x'.repeat(124)}`
      const receipt = await alpha.send({ peer: 'beta', message: 'short', messageId })
      assert.equal(receipt.queued, true)
    }
    assert.equal(alpha.outbox.get('beta')?.length, 256)
    await waitFor(async () => {
      const current = await alpha.status({ probe: false })
      return current.peers[0].queued_messages === 0
        && /permanently rejected 256 queued message/.test(current.peers[0].last_error ?? '')
    }, 10_000)
    assert.equal(betaInbox.deliveries.length, 0)
  } finally {
    await Promise.allSettled([alpha.stop(), beta.stop()])
  }
})

test('start warns when a node has neither a listener nor polling', async () => {
  const port = await getFreePort()
  const warnings = []
  const link = new PeerLink({
    config: makeNodeConfig('alpha', port, [], { listen: null }),
    inbox: new FakeInbox('alpha'),
    logger: { warn: (line) => warnings.push(line) },
  })
  await link.start()
  try {
    assert.ok(warnings.some(line => line.includes('cannot receive messages')))
  } finally {
    await link.stop()
  }
})
