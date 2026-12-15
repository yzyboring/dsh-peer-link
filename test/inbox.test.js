import test from 'node:test'
import assert from 'node:assert/strict'
import { inboxTitleFor, normalizeConfig } from '../lib/config.js'
import { PeerInbox } from '../lib/inbox.js'

const INBOX_ID = '44444444-4444-4444-8444-444444444444'

/**
 * @param {object} [options] - Fake behavior.
 * @returns {{ controller: object, inbox: PeerInbox, calls: object, followups: object[] }}
 *   Fake Session controller and inbox.
 */
function makeInbox({ listItems = [], archived = [], resolveError, createError, renameError } = {}) {
  const calls = { list: 0, create: 0, rename: 0, resolve: 0, createRequests: [] }
  const followups = []
  const controller = {
    async list(_request, signal) {
      calls.list += 1
      assert.ok(signal instanceof AbortSignal)
      return { items: listItems }
    },
    async create(request) {
      calls.create += 1
      calls.createRequests.push(request)
      if (createError !== undefined) throw createError
      return { sessionId: 'created-inbox' }
    },
    async rename(request) {
      calls.rename += 1
      if (renameError !== undefined) throw renameError
      return { title: request.title, seq: 1 }
    },
    async resolveAgent(sessionId) {
      calls.resolve += 1
      if (resolveError !== undefined) return { error: resolveError }
      return {
        agent: {
          id: sessionId,
          followup(message) {
            followups.push({ sessionId, message })
          },
        },
      }
    },
  }
  const config = normalizeConfig({ name: 'office' })
  const inbox = new PeerInbox({
    sessionController: controller,
    workspaceRegistry: { archivedSessionIds: archived },
    workingDirectory: { defaultDirectory: 'F:\\work\\plugin' },
    config,
  })
  return { controller, inbox, calls, followups }
}

test('ensure creates, renames, and resolves a new inbox session once', async () => {
  const { inbox, calls } = makeInbox()
  const [first, second] = await Promise.all([inbox.ensure(), inbox.ensure()])
  assert.equal(first.created, true)
  assert.equal(first.sessionId, 'created-inbox')
  assert.equal(first.title, inboxTitleFor('office'))
  assert.equal(second.sessionId, 'created-inbox')
  assert.equal(calls.create, 1)
  assert.equal(calls.rename, 1)
  assert.deepEqual(calls.createRequests, [{ cwd: 'F:\\work\\plugin' }])
  assert.equal(inbox.knownInfo().sessionId, 'created-inbox')

  const third = await inbox.ensure()
  assert.equal(third.created, false)
  assert.equal(calls.create, 1)
})

test('ensure discovers an existing inbox by stable title and skips archived rows', async () => {
  const title = inboxTitleFor('office')
  const { inbox, calls } = makeInbox({
    listItems: [
      { sessionId: 'old', updatedAt: 10, projections: { values: { title } } },
      { sessionId: 'newer', updatedAt: 20, projections: { values: { title } } },
      { sessionId: 'archived', updatedAt: 30, projections: { values: { title: 'DSH Peer Inbox · office' } } },
      { sessionId: 'other', updatedAt: 40, projections: { values: { title: 'Something else' } } },
    ],
    archived: ['archived'],
  })
  const result = await inbox.ensure()
  assert.equal(result.created, false)
  assert.equal(result.sessionId, 'newer')
  assert.equal(calls.create, 0)
  assert.equal(calls.list, 1)
  assert.equal(calls.rename, 0)
})

test('an explicit inboxSessionId bypasses lookup and creation', async () => {
  const { inbox, calls } = makeInbox({ listItems: [] })
  inbox.config.inboxSessionId = INBOX_ID
  const result = await inbox.ensure()
  assert.equal(result.sessionId, INBOX_ID)
  assert.equal(result.created, false)
  assert.equal(calls.list, 0)
  assert.equal(calls.create, 0)
  assert.equal(inbox.knownInfo().sessionId, INBOX_ID)
})

test('deliver enqueues a user message with peer attribution and full text', async () => {
  const { inbox, followups, calls } = makeInbox()
  const destination = await inbox.deliver({
    from: 'lab',
    messageId: 'remote-msg-123',
    text: 'Please inspect the build log.',
    senderSessionId: 'session-on-remote',
  })
  assert.equal(destination.sessionId, 'created-inbox')
  assert.equal(followups.length, 1)
  const message = followups[0].message
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, 'agent-message')
  assert.equal(message.source.form, 'relay')
  assert.equal(message.source.senderSessionId, 'session-on-remote')
  const content = message.content[0].text
  assert.match(content, /Incoming remote message from peer "lab"/)
  assert.match(content, /remote-msg-123/)
  assert.match(content, /Please inspect the build log\./)
  assert.ok(Object.isFrozen(message))
  assert.equal(calls.create, 1)
})

test('deliver uses a stable fallback sender when none was supplied', async () => {
  const { inbox, followups } = makeInbox()
  await inbox.deliver({ from: 'lab', messageId: 'remote-msg-abc', text: 'hi' })
  assert.equal(followups[0].message.source.senderSessionId, 'remote:lab')
})

test('archived, missing, or invalid inbox sessions fail with clear codes', async () => {
  const archived = makeInbox({ archived: ['created-inbox'] })
  archived.inbox.config.inboxSessionId = 'created-inbox'
  await assert.rejects(() => archived.inbox.ensure(), error => error.code === 'inbox_archived')

  const missing = makeInbox({ resolveError: { code: 'session/not-found', message: 'Session not found' } })
  missing.inbox.config.inboxSessionId = 'missing'
  await assert.rejects(
    () => missing.inbox.ensure(),
    error => error.code === 'inbox_unavailable' && /Session not found/.test(error.message),
  )

  const createError = makeInbox({ createError: new Error('writer held') })
  await assert.rejects(
    () => createError.inbox.ensure(),
    error => error.code === 'inbox_unavailable' && /writer held/.test(error.message),
  )
})

test('rename failure is logged but still allows delivery', async () => {
  const logs = []
  const { inbox, followups } = makeInbox({ renameError: new Error('title store unavailable') })
  inbox.logger = { warn: (line) => logs.push(line) }
  const result = await inbox.deliver({ from: 'lab', messageId: 'remote-msg-xyz', text: 'still delivered' })
  assert.equal(result.sessionId, 'created-inbox')
  assert.equal(followups.length, 1)
  assert.ok(logs.some(line => line.includes('could not name it')))
})

test('ensure uses the title accepted by rename', async () => {
  const harness = makeInbox()
  harness.controller.rename = async (request) => ({ title: `${request.title} (accepted)`, seq: 1 })
  const result = await harness.inbox.ensure()
  assert.equal(result.title, `${inboxTitleFor('office')} (accepted)`)
  assert.equal(harness.inbox.knownInfo().title, `${inboxTitleFor('office')} (accepted)`)
})

test('ensure honors an already-aborted caller signal without starting work', async () => {
  const harness = makeInbox()
  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () => harness.inbox.ensure(controller.signal),
    error => error.name === 'AbortError',
  )
  assert.equal(harness.calls.list, 0)
  assert.equal(harness.calls.create, 0)
})

test('a cancelled caller stops waiting while shared ensure continues and caches its result', async () => {
  const harness = makeInbox()
  let release
  const gate = new Promise(resolve => { release = resolve })
  harness.controller.list = async () => {
    await gate
    return { items: [] }
  }
  const controller = new AbortController()
  const waiting = harness.inbox.ensure(controller.signal)
  controller.abort()
  await assert.rejects(waiting, error => error.name === 'AbortError')
  release()
  const shared = await harness.inbox.ensure()
  assert.equal(shared.sessionId, 'created-inbox')
  assert.equal(harness.calls.create, 1)
})
