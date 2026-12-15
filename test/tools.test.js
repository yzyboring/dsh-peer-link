import test from 'node:test'
import assert from 'node:assert/strict'
import { createTools } from '../lib/tools.js'

/**
 * @returns {{ tools: Record<string, object>, calls: object[], statusOutput: object }} Tool fixtures.
 */
function makeTools() {
  const calls = []
  const statusOutput = {
    node: 'alpha',
    protocol: 1,
    connections_enabled: true,
    poll_interval_ms: 0,
    polling_active: false,
    listen: { enabled: false },
    inbox: { session_id: null, title: 'DSH Peer Inbox · alpha' },
    peers: [],
  }
  const link = {
    async status(options) {
      calls.push(['status', options])
      return statusOutput
    },
    async ensureInbox(signal) {
      calls.push(['ensureInbox', signal])
      return { session_id: 'inbox-id', title: 'DSH Peer Inbox · alpha', created: true }
    },
    async send(input) {
      calls.push(['send', input])
      return {
        delivered: true,
        queued: false,
        message_id: 'message-id',
        peer: input.peer,
        inbox_session_id: 'remote-inbox',
        inbox_title: 'DSH Peer Inbox · beta',
        received_at: 123456789,
        duplicate: false,
      }
    },
  }
  const list = createTools({ link })
  return {
    tools: Object.fromEntries(list.map(tool => [tool.name, tool])),
    calls,
    statusOutput,
  }
}

test('exposes peer_status, peer_inbox, and peer_send with raw DSH tool definitions', () => {
  const { tools } = makeTools()
  assert.deepEqual(Object.keys(tools).sort(), ['peer_inbox', 'peer_send', 'peer_status'])
  for (const tool of Object.values(tools)) {
    assert.equal(typeof tool.execute, 'function')
    assert.equal(typeof tool.output.render, 'function')
    assert.equal(tool.output.schema.type, 'object')
    assert.equal(tool.host, 'independent')
  }
  assert.equal(tools.peer_status.output.schema.properties.connections_enabled.type, 'boolean')
  assert.ok(tools.peer_status.output.schema.required.includes('connections_enabled'))
  assert.match(tools.peer_send.description, /asynchronous/i)
  assert.ok(tools.peer_send.presentCall({ peer: 'beta', message: 'hello' }).title.length > 0)
  assert.equal(tools.peer_send.presentCall(null), undefined)
})

test('peer_status probes by default, honors probe=false, and forwards the tool signal', async () => {
  const { tools, calls, statusOutput } = makeTools()
  const controller = new AbortController()
  const defaultResult = await tools.peer_status.execute({}, { signal: controller.signal })
  assert.equal(defaultResult, statusOutput)
  assert.equal(calls[0][1].probe, true)
  assert.equal(calls[0][1].signal, controller.signal)

  await tools.peer_status.execute({ probe: false }, { signal: controller.signal })
  assert.equal(calls[1][1].probe, false)
  await assert.rejects(() => tools.peer_status.execute({ probe: 'yes' }, {}), /must be a boolean/)
  await assert.rejects(() => tools.peer_status.execute({ extra: true }, {}), /unknown argument/)
})

test('peer_inbox ensures the inbox and rejects unknown arguments', async () => {
  const { tools, calls } = makeTools()
  const controller = new AbortController()
  assert.deepEqual(await tools.peer_inbox.execute({}, { signal: controller.signal }), {
    session_id: 'inbox-id', title: 'DSH Peer Inbox · alpha', created: true,
  })
  assert.deepEqual(calls.at(-1), ['ensureInbox', controller.signal])
  await assert.rejects(() => tools.peer_inbox.execute({ force: true }, {}), /unknown argument/)
})

test('peer_send forwards caller agent identity and rejects blank or unexpected input', async () => {
  const { tools, calls } = makeTools()
  const controller = new AbortController()
  const result = await tools.peer_send.execute({ peer: 'beta', message: 'hi' }, {
    agent: { id: 'local-session-1' },
    signal: controller.signal,
  })
  assert.equal(result.delivered, true)
  assert.deepEqual(calls.at(-1), ['send', {
    peer: 'beta',
    message: 'hi',
    senderSessionId: 'local-session-1',
    signal: controller.signal,
  }])
  await assert.rejects(() => tools.peer_send.execute({ peer: 'beta' }, {}), /must contain non-whitespace/)
  await assert.rejects(() => tools.peer_send.execute({ peer: '', message: 'hi' }, {}), /must name a configured peer/)
  await assert.rejects(() => tools.peer_send.execute({ peer: 'beta', message: 'hi', extra: 1 }, {}), /unknown argument/)
})

test('peer_send forwards an optional caller-supplied message_id for safe retries', async () => {
  const { tools, calls } = makeTools()
  await tools.peer_send.execute(
    { peer: 'beta', message: 'retry-safe', message_id: 'retry-key-0001' },
    { agent: { id: 'local-session-2' }, signal: new AbortController().signal },
  )
  assert.equal(calls.at(-1)[1].messageId, 'retry-key-0001')
  await assert.rejects(
    () => tools.peer_send.execute({ peer: 'beta', message: 'hi', message_id: 42 }, {}),
    /message_id must be a string/,
  )
})
