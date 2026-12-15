import test from 'node:test'
import assert from 'node:assert/strict'
import dgram from 'node:dgram'
import { normalizeConfig } from '../lib/config.js'
import {
  LAN_MAGIC,
  LAN_PROTOCOL_VERSION,
  LanDiscovery,
  defaultBroadcastTargets,
} from '../lib/lan-discovery.js'
import { isValidNodeName, isValidPeerToken } from '../lib/config.js'

/**
 * Reserve an ephemeral UDP port on loopback.
 * @returns {Promise<number>} A currently free UDP port.
 */
async function freeUdpPort() {
  return await new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4')
    socket.once('error', reject)
    socket.bind(0, '127.0.0.1', () => {
      const address = socket.address()
      const port = typeof address === 'object' && address !== null ? address.port : 0
      socket.close(() => resolve(port))
    })
  })
}

/**
 * Bind a fake peer UDP socket and collect its JSON datagrams.
 * @returns {Promise<{ socket: import('node:dgram').Socket, port: number, messages: object[] }>} Fake peer.
 */
async function bindPeer() {
  const socket = dgram.createSocket('udp4')
  const messages = []
  socket.on('message', (buffer) => {
    try {
      messages.push(JSON.parse(buffer.toString('utf8')))
    } catch {
      // Ignore unrelated traffic in this test.
    }
  })
  await new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.bind(0, '127.0.0.1', resolve)
  })
  const address = socket.address()
  return { socket, port: typeof address === 'object' && address !== null ? address.port : 0, messages }
}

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
  throw new Error('Timed out waiting for LAN discovery state')
}

/**
 * @param {object[]} messages - Captured fake-peer messages.
 * @param {(message: object) => boolean} predicate - Message matcher.
 * @param {number} [timeoutMs] - Maximum wait.
 * @returns {Promise<object>} First matching message.
 */
async function waitForMessage(messages, predicate, timeoutMs = 3_000) {
  await waitFor(() => messages.some(predicate), timeoutMs)
  return messages.find(predicate)
}

/**
 * Send one JSON datagram.
 * @param {import('node:dgram').Socket} socket - Sender.
 * @param {number} port - Destination port.
 * @param {object} payload - JSON payload.
 */
async function sendJson(socket, port, payload) {
  await new Promise((resolve, reject) => {
    socket.send(Buffer.from(JSON.stringify(payload)), port, '127.0.0.1', (error) => {
      if (error) reject(error)
      else resolve()
    })
  })
}

/**
 * @param {string} kind - Discovery packet kind.
 * @param {object} extra - Kind-specific fields.
 * @returns {object} Wire packet.
 */
function packet(kind, extra) {
  return {
    magic: LAN_MAGIC,
    protocol: LAN_PROTOCOL_VERSION,
    kind,
    instanceId: 'fake-instance',
    sentAt: Date.now(),
    ...extra,
  }
}

/**
 * Create a manager and a fake peer for one LAN pairing scenario.
 * @returns {Promise<object>} Test rig.
 */
async function makeRig() {
  const discoveryPort = await freeUdpPort()
  const listenPort = await freeUdpPort()
  const config = normalizeConfig({
    name: 'alpha',
    listen: { host: '0.0.0.0', port: listenPort },
  })
  const adds = []
  const manager = new LanDiscovery({
    config,
    addPeer: async (peer) => { adds.push(peer) },
    port: discoveryPort,
    broadcastTargets: [],
    announceIntervalMs: 60_000,
    nodeTtlMs: 5_000,
    pairTtlMs: 60_000,
    idleTimeoutMs: 0,
  })
  const peer = await bindPeer()
  await manager.snapshot()
  return { manager, peer, adds, listenPort, discoveryPort }
}

/** @param {object} rig - Test rig returned by makeRig. */
async function closeRig(rig) {
  await rig.manager.stop()
  await new Promise((resolve) => rig.peer.socket.close(resolve))
}

test('name and token helpers match the config constraints used by discovery', () => {
  assert.equal(isValidNodeName('office'), true)
  assert.equal(isValidNodeName('中文节点'), true)
  assert.equal(isValidNodeName(''), false)
  assert.equal(isValidNodeName('bad name'), false)
  assert.equal(isValidNodeName('a'.repeat(49)), false)
  assert.equal(isValidPeerToken('a'.repeat(16)), true)
  assert.equal(isValidPeerToken('a'.repeat(15)), false)
  assert.equal(isValidPeerToken('a'.repeat(16) + ' '), false)
  assert.ok(defaultBroadcastTargets().includes('255.255.255.255'))
})

test('discovers a LAN peer, pairs with approval, and adds it without exposing tokens in snapshots', async () => {
  const rig = await makeRig()
  try {
    await sendJson(
      rig.peer.socket,
      rig.discoveryPort,
      packet('announce', {
        node: { name: 'beta', port: 43999, tls: false },
      }),
    )
    await waitFor(async () => (await rig.manager.snapshot()).nodes.length === 1)
    let snapshot = await rig.manager.snapshot()
    assert.equal(snapshot.nodes[0].name, 'beta')
    assert.equal(snapshot.nodes[0].url, 'http://127.0.0.1:43999')

    snapshot = await rig.manager.pair('fake-instance')
    assert.equal(snapshot.outgoing.length, 1)
    assert.equal(snapshot.outgoing[0].peerName, 'beta')
    const request = await waitForMessage(rig.peer.messages, (message) => message.kind === 'pair-request')
    assert.equal(request.from.name, 'alpha')
    assert.equal(request.from.port, rig.listenPort)
    assert.equal(request.from.tls, false)
    assert.equal(request.token.length, 64)
    assert.equal(request.requestId, snapshot.outgoing[0].requestId)
    assert.equal(JSON.stringify(snapshot).includes(request.token), false)

    await sendJson(rig.peer.socket, rig.discoveryPort, {
      magic: LAN_MAGIC,
      protocol: LAN_PROTOCOL_VERSION,
      kind: 'pair-received',
      instanceId: 'fake-instance',
      requestId: request.requestId,
      token: request.token,
      sentAt: Date.now(),
    })
    await waitFor(async () => (await rig.manager.snapshot()).outgoing[0].delivered === true)

    await sendJson(rig.peer.socket, rig.discoveryPort, {
      magic: LAN_MAGIC,
      protocol: LAN_PROTOCOL_VERSION,
      kind: 'pair-approved',
      instanceId: 'fake-instance',
      requestId: request.requestId,
      token: request.token,
      from: { name: 'beta' },
      sentAt: Date.now(),
    })
    await waitFor(() => rig.adds.length === 1)
    assert.deepEqual(rig.adds[0], {
      name: 'beta',
      url: 'http://127.0.0.1:43999',
      token: request.token,
    })
    await waitFor(async () => (await rig.manager.snapshot()).outgoing.length === 0)
  } finally {
    await closeRig(rig)
  }
})

test('queues incoming pairing requests, approves or rejects them, and notifies the requester', async () => {
  const rig = await makeRig()
  try {
    const token = 'c'.repeat(64)
    const firstId = 'incoming-request-one'
    await sendJson(rig.peer.socket, rig.discoveryPort, packet('pair-request', {
      requestId: firstId,
      token,
      from: { name: 'beta', port: 43998, tls: false },
    }))
    await waitFor(async () => (await rig.manager.snapshot()).incoming.length === 1)
    let snapshot = await rig.manager.snapshot()
    assert.equal(snapshot.incoming[0].fromName, 'beta')
    assert.equal(snapshot.incoming[0].fromUrl, 'http://127.0.0.1:43998')
    assert.equal(JSON.stringify(snapshot).includes(token), false)
    assert.equal((await waitForMessage(rig.peer.messages, (message) => message.kind === 'pair-received')).requestId, firstId)

    await rig.manager.approve(firstId)
    assert.deepEqual(rig.adds[0], {
      name: 'beta',
      url: 'http://127.0.0.1:43998',
      token,
    })
    const approved = await waitForMessage(rig.peer.messages, (message) => message.kind === 'pair-approved')
    assert.equal(approved.requestId, firstId)
    assert.equal(approved.token, token)
    assert.equal((await rig.manager.snapshot()).incoming.length, 0)

    const secondId = 'incoming-request-two'
    const secondToken = 'd'.repeat(64)
    await sendJson(rig.peer.socket, rig.discoveryPort, packet('pair-request', {
      requestId: secondId,
      token: secondToken,
      from: { name: 'gamma', port: 43997, tls: false },
    }))
    await waitFor(async () => (await rig.manager.snapshot()).incoming.some((item) => item.requestId === secondId))
    await rig.manager.reject(secondId)
    const rejected = await waitForMessage(rig.peer.messages, (message) => message.kind === 'pair-rejected')
    assert.equal(rejected.requestId, secondId)
    assert.equal((await rig.manager.snapshot()).incoming.length, 0)
  } finally {
    await closeRig(rig)
  }
})

test('reports unavailable listener states and refuses to scan or pair', async () => {
  const manager = new LanDiscovery({
    config: normalizeConfig({ name: 'alpha' }),
    addPeer: async () => {},
    port: await freeUdpPort(),
    broadcastTargets: [],
    idleTimeoutMs: 0,
  })
  try {
    const snapshot = await manager.snapshot()
    assert.equal(snapshot.available, false)
    assert.equal(snapshot.reason, 'no_listener')
    await assert.rejects(manager.scan(), (error) => error.code === 'lan_no_listener')
    await assert.rejects(manager.pair('anything'), (error) => error.code === 'lan_no_listener')
  } finally {
    await manager.stop()
  }
})
