import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { PeerLink } from '../lib/peer-link.js'
import { requestPeerInfo } from '../lib/transport.js'
import { FakeInbox, getFreePort, makeNodeConfig, makeToken } from './helpers.js'

const fixture = (name) => fileURLToPath(new URL(`./fixtures/tls/${name}`, import.meta.url))
const certFile = fixture('server.crt')
const keyFile = fixture('server.key')
const caFile = fixture('ca.crt')

test('HTTPS listener and peer verified with caFile exchange messages', async () => {
  const [alphaPort, betaPort] = await Promise.all([getFreePort(), getFreePort()])
  const token = makeToken(`tls-${alphaPort}-${betaPort}`)
  const tls = { certFile, keyFile }
  const alphaConfig = makeNodeConfig('alpha', alphaPort, [
    { name: 'beta', url: `https://127.0.0.1:${betaPort}`, token, caFile },
  ], { listen: { host: '127.0.0.1', port: alphaPort, tls } })
  const betaConfig = makeNodeConfig('beta', betaPort, [
    { name: 'alpha', url: `https://127.0.0.1:${alphaPort}`, token, caFile },
  ], { listen: { host: '127.0.0.1', port: betaPort, tls } })
  const alphaInbox = new FakeInbox('alpha')
  const betaInbox = new FakeInbox('beta')
  const alpha = new PeerLink({ config: alphaConfig, inbox: alphaInbox })
  const beta = new PeerLink({ config: betaConfig, inbox: betaInbox })
  try {
    await Promise.all([alpha.start(), beta.start()])
    const sent = await alpha.send({ peer: 'beta', message: 'encrypted hello' })
    assert.equal(sent.delivered, true)
    assert.equal(betaInbox.deliveries.length, 1)
    assert.equal(betaInbox.deliveries[0].text, 'encrypted hello')
    const status = await alpha.status({ probe: true })
    assert.equal(status.listen.tls, true)
    assert.equal(status.peers[0].status, 'online')
  } finally {
    await Promise.allSettled([alpha.stop(), beta.stop()])
  }
})

test('HTTPS peer verification fails without the matching CA', async () => {
  const port = await getFreePort()
  const token = makeToken('tls-negative')
  const config = makeNodeConfig('beta', port, [
    { name: 'alpha', url: 'https://127.0.0.1:1', token },
  ], {
    listen: { host: '127.0.0.1', port, tls: { certFile, keyFile } },
  })
  const beta = new PeerLink({ config, inbox: new FakeInbox('beta') })
  try {
    await beta.start()
    assert.ok(beta.server?.secure)
    await assert.rejects(
      () => requestPeerInfo(
        { name: 'beta', url: `https://127.0.0.1:${port}`, token },
        { timeoutMs: 2000 },
      ),
      error => error.code === 'peer_tls' && /TLS verification failed/.test(error.message),
    )
    const info = await requestPeerInfo(
      { name: 'beta', url: `https://127.0.0.1:${port}`, token, caFile },
      { timeoutMs: 2000 },
    )
    assert.equal(info.node.name, 'beta')
  } finally {
    await beta.stop()
  }
})

test('an HTTPS request that is aborted while reading its CA never connects', async () => {
  const controller = new AbortController()
  const pending = requestPeerInfo(
    { name: 'beta', url: 'https://127.0.0.1:1', token: makeToken('abort-tls'), caFile },
    { timeoutMs: 2000, signal: controller.signal },
  )
  controller.abort()
  await assert.rejects(pending, error => error.name === 'AbortError')
})
