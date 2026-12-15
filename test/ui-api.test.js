import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { normalizeConfig } from '../lib/config.js'
import {
  PeerLinkUiService,
  UI_API_PATHS,
  UiRequestError,
  createUiHandlers,
  registerUiApi,
} from '../lib/ui-api.js'

/**
 * Build a service with a capturing config editor and a minimal link stand-in.
 * @param {{ editor?: object | null | undefined, entry?: object | undefined, lan?: object }} [options] - Test overrides.
 * @returns {object} Service and captured calls.
 */
function makeService(options = {}) {
  const { editor, lan } = options
  const entry = 'entry' in options ? options.entry : { options: { id: 'dsh-peer-link' } }
  const config = normalizeConfig({
    name: 'office',
    listen: { host: '127.0.0.1', port: 43871 },
    peers: [{ name: 'lab', url: 'http://127.0.0.1:43872', token: 'a'.repeat(32) }],
  })
  const edits = []
  const statusCalls = []
  const inboxCalls = []
  const link = {
    async status(options) {
      statusCalls.push(options)
      return {
        node: 'office',
        protocol: 1,
        connections_enabled: true,
        poll_interval_ms: 0,
        polling_active: false,
        listen: { enabled: true, host: '127.0.0.1', port: 43871, tls: false },
        inbox: { session_id: null, title: 'DSH Peer Inbox · office' },
        peers: [{ name: 'lab', url: 'http://127.0.0.1:43872', status: 'not_probed', queued_messages: 0 }],
      }
    },
    async ensureInbox(signal) {
      inboxCalls.push(signal)
      return { session_id: 'session-inbox', title: 'DSH Peer Inbox · office', created: true }
    },
  }
  const editorService = editor === null
    ? undefined
    : editor === undefined
      ? {
          async edit(target, change) {
            const next = change({}, {})
            edits.push({ target, next })
          },
        }
      : editor
  const ctx = {
    fiber: { entry },
    get(name) {
      return name === 'configEditor' ? editorService : undefined
    },
  }
  return {
    service: new PeerLinkUiService({ config, link, ctx, lan }),
    config,
    ctx,
    edits,
    statusCalls,
    inboxCalls,
  }
}

test('state returns the active config, probe status, and capabilities', async () => {
  const { service, config, statusCalls } = makeService()
  const controller = new AbortController()
  const state = await service.state({ probe: true, signal: controller.signal })
  assert.deepEqual(state.config, config)
  assert.equal(state.status.node, 'office')
  assert.equal(state.capabilities.configEditor, true)
  assert.equal(statusCalls[0].probe, true)
  assert.equal(statusCalls[0].signal, controller.signal)
  assert.notEqual(state.config, config)
})

test('save normalizes the complete config before calling the config editor once', async () => {
  const { service, edits } = makeService()
  const result = await service.save({
    name: ' office ',
    listen: { host: '127.0.0.1', port: 43871 },
    peers: [{ name: 'lab', url: 'http://127.0.0.1:43872/', token: 'b'.repeat(32) }],
  })
  assert.deepEqual(result, { ok: true, saved: true })
  assert.equal(edits.length, 1)
  assert.equal(edits[0].target.options.id, 'dsh-peer-link')
  assert.equal(edits[0].next.name, 'office')
  assert.equal(edits[0].next.peers[0].url, 'http://127.0.0.1:43872')
  assert.equal(edits[0].next.maxMessageBytes, 16384)
})

test('save rejects invalid config without touching the config editor', async () => {
  const { service, edits } = makeService()
  await assert.rejects(
    service.save({ name: 'office', peers: [{ name: 'lab', token: 'short' }] }),
    (error) => error.name === 'ConfigValidationError' && error.issues.some((issue) => issue.path?.at(-1) === 'token'),
  )
  assert.equal(edits.length, 0)
})

test('save reports a missing config editor or entry and wraps editor failures', async () => {
  const { service } = makeService({ editor: null })
  await assert.rejects(
    service.save({ name: 'office' }),
    (error) => error instanceof UiRequestError && error.status === 503 && error.code === 'config_editor_unavailable',
  )

  const failing = makeService({
    editor: {
      async edit() {
        throw new Error('listen port is already in use')
      },
    },
  })
  await assert.rejects(
    failing.service.save({ name: 'office' }),
    (error) => error instanceof UiRequestError && error.status === 400 && error.code === 'save_failed'
      && /already in use/.test(error.message),
  )

  const missingEntry = makeService({ entry: undefined })
  await assert.rejects(
    missingEntry.service.save({ name: 'office' }),
    (error) => error instanceof UiRequestError && error.code === 'config_editor_unavailable',
  )
})

test('inbox prepares the inbox and maps inbox failures', async () => {
  const { service, inboxCalls } = makeService()
  const controller = new AbortController()
  assert.deepEqual(await service.inbox(controller.signal), {
    ok: true,
    inbox: { session_id: 'session-inbox', title: 'DSH Peer Inbox · office', created: true },
  })
  assert.equal(inboxCalls[0], controller.signal)

  service.link.ensureInbox = async () => { throw new Error('session storage unavailable') }
  await assert.rejects(
    service.inbox(),
    (error) => error instanceof UiRequestError && error.code === 'inbox_failed'
      && error.message.includes('session storage unavailable'),
  )
})

test('Fetch handlers parse probe queries, JSON bodies, and return JSON errors', async () => {
  const { service, statusCalls, edits } = makeService()
  const handlers = createUiHandlers(service)

  const stateResponse = await handlers.state(
    new Request(`http://dsh.internal${UI_API_PATHS.state}?probe=1`),
  )
  assert.equal(stateResponse.status, 200)
  assert.equal(stateResponse.headers.get('content-type'), 'application/json; charset=utf-8')
  assert.equal((await stateResponse.json()).status.node, 'office')
  assert.equal(statusCalls[0].probe, true)

  const badJson = await handlers.save(new Request(`http://dsh.internal${UI_API_PATHS.save}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{',
  }))
  assert.equal(badJson.status, 400)
  assert.equal((await badJson.json()).error.code, 'invalid_json')

  const missingConfig = await handlers.save(new Request(`http://dsh.internal${UI_API_PATHS.save}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ other: true }),
  }))
  assert.equal(missingConfig.status, 400)
  assert.equal((await missingConfig.json()).error.code, 'invalid_request')

  const invalidConfig = await handlers.save(new Request(`http://dsh.internal${UI_API_PATHS.save}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config: { name: '', peers: [] } }),
  }))
  assert.equal(invalidConfig.status, 400)
  const invalidPayload = await invalidConfig.json()
  assert.equal(invalidPayload.error.code, 'invalid_config')
  assert.ok(invalidPayload.error.issues.length > 0)
  assert.match(invalidPayload.error.message, /name/)

  const saveResponse = await handlers.save(new Request(`http://dsh.internal${UI_API_PATHS.save}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ config: { name: 'office' } }),
  }))
  assert.equal(saveResponse.status, 200)
  assert.deepEqual(await saveResponse.json(), { ok: true, saved: true })
  assert.equal(edits.length, 1)

  const inboxResponse = await handlers.inbox(new Request(`http://dsh.internal${UI_API_PATHS.inbox}`, { method: 'POST' }))
  assert.equal(inboxResponse.status, 200)
  assert.equal((await inboxResponse.json()).inbox.created, true)
})

test('LAN state and actions proxy discovery state through the owner-only service', async () => {
  const calls = []
  const base = {
    available: true,
    reason: null,
    discovering: true,
    port: 43872,
    error: null,
    nodes: [],
    incoming: [],
    outgoing: [],
    lastOutcome: null,
  }
  const fakeLan = {
    async snapshot() {
      calls.push('snapshot')
      return { ...base }
    },
    async scan() {
      calls.push('scan')
      return { ...base, nodes: [{ instanceId: 'node-1', name: 'beta', url: 'http://127.0.0.1:43999', tls: false, lastSeen: 1 }] }
    },
    async pair(instanceId) {
      calls.push(['pair', instanceId])
      return {
        ...base,
        outgoing: [{ requestId: 'request-1', peerName: 'beta', peerUrl: 'http://127.0.0.1:43999', createdAt: 1, delivered: false, error: null }],
      }
    },
    async approve(requestId) {
      calls.push(['approve', requestId])
      return { requestId, peerName: 'beta', peerUrl: 'http://127.0.0.1:43999' }
    },
    async reject(requestId) {
      calls.push(['reject', requestId])
      return { ...base }
    },
    async cancel(requestId) {
      calls.push(['cancel', requestId])
      return { ...base }
    },
  }
  const { service } = makeService({ lan: fakeLan })
  const state = await service.lanState()
  assert.deepEqual(state, { ok: true, lan: base })

  const scanned = await service.lanAction({ action: 'scan' })
  assert.equal(scanned.ok, true)
  assert.equal(scanned.lan.nodes[0].name, 'beta')
  const paired = await service.lanAction({ action: 'pair', instanceId: 'node-1' })
  assert.equal(paired.lan.outgoing[0].peerName, 'beta')
  const approved = await service.lanAction({ action: 'approve', requestId: 'request-1' })
  assert.equal(approved.approved, true)
  assert.equal(approved.peerName, 'beta')
  await service.lanAction({ action: 'reject', requestId: 'request-1' })
  await service.lanAction({ action: 'cancel', requestId: 'request-1' })
  assert.deepEqual(calls, ['snapshot', 'scan', ['pair', 'node-1'], ['approve', 'request-1'], ['reject', 'request-1'], ['cancel', 'request-1']])

  await assert.rejects(service.lanAction({ action: 'pair', instanceId: '' }), (error) => error instanceof UiRequestError && error.code === 'invalid_request')
  await assert.rejects(service.lanAction({ action: 'approve' }), (error) => error instanceof UiRequestError && error.code === 'invalid_request')
  await assert.rejects(service.lanAction({ action: 'bogus' }), (error) => error instanceof UiRequestError && error.code === 'invalid_request')

  const handlers = createUiHandlers(service)
  const lanGet = await handlers.lan(new Request(`http://dsh.internal${UI_API_PATHS.lan}`))
  assert.equal(lanGet.status, 200)
  assert.equal((await lanGet.json()).lan.available, true)
  const lanPost = await handlers.lan(new Request(`http://dsh.internal${UI_API_PATHS.lan}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'scan' }),
  }))
  assert.equal(lanPost.status, 200)
  assert.equal((await lanPost.json()).lan.nodes[0].name, 'beta')

  const bare = makeService().service
  assert.equal((await bare.lanState()).lan.reason, 'unavailable')
})

test('registerUiApi installs six owner-only connection.fetch routes', () => {
  const routes = []
  const injected = []
  const { service, ctx } = makeService()
  const scope = {
    connection: {
      fetch: {
        register(route) {
          routes.push(route)
          return async () => {}
        },
      },
    },
    effect(factory) {
      return factory()
    },
  }
  ctx.inject = (deps, callback) => {
    injected.push(deps)
    callback(scope)
  }
  // The service built by registerUiApi needs these options only when a route is called.
  ctx.fiber = { entry: {} }
  ctx.get = () => undefined
  registerUiApi(ctx, { config: normalizeConfig({ name: 'office' }), link: service.link })
  assert.deepEqual(injected, [['connection']])
  assert.deepEqual(routes.map((route) => route.path), [UI_API_PATHS.state, UI_API_PATHS.save, UI_API_PATHS.inbox, UI_API_PATHS.lan, UI_API_PATHS.remoteConnect, UI_API_PATHS.relayConnect])
  assert.deepEqual(routes.map((route) => route.methods), [['GET'], ['POST'], ['POST'], ['GET', 'POST'], ['POST'], ['POST']])
  assert.ok(routes.every((route) => route.requestBody === 'buffered'))
  assert.ok(routes.every((route) => typeof route.fetch === 'function'))
})

test('client bundle registers the settings page and has matching Chinese and English dictionaries', () => {
  let definition
  runInNewContext(readFileSync(new URL('../client.js', import.meta.url), 'utf8'), {
    window: {
      __ModuleLoader__: {
        load(value) {
          definition = value
        },
      },
    },
  })
  assert.equal(definition.id, 'dsh-peer-link')
  const ReactStub = {
    createElement: () => null,
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
    useState: () => [],
  }
  const plugin = definition.factory((name) => {
    assert.equal(name, 'react')
    return ReactStub
  })
  assert.deepEqual(Array.from(plugin.inject), ['slots', 'locale'])

  const registrations = []
  let dictionary
  let namespace
  plugin.apply({
    locale: {
      bind(value) {
        namespace = value
        return (key) => key
      },
      register(value, dict) {
        assert.equal(value, namespace)
        dictionary = dict
        return () => {}
      },
    },
    effect(factory) {
      return factory()
    },
    slots: {
      inject(slotName, factory) {
        assert.ok(['settings.section', 'settings.section.icon'].includes(slotName))
        return factory()
      },
      register(options, Component) {
        registrations.push({ options, Component })
        return () => {}
      },
    },
  })
  assert.equal(namespace, 'settings.peerLink')
  assert.ok(dictionary !== undefined)
  assert.deepEqual(Object.keys(dictionary.zh).sort(), Object.keys(dictionary.en).sort())
  assert.equal(registrations.length, 2)
  const page = registrations.find((entry) => entry.options.name === 'settings.section')
  assert.equal(page.options.id, 'dsh-peer-link')
  assert.equal(page.options.locale, namespace)
  assert.equal(typeof page.options.label, 'function')
  assert.equal(typeof page.Component, 'function')

  const source = readFileSync(new URL('../client.js', import.meta.url), 'utf8')
  const keys = new Set([...source.matchAll(/\bt\('([^']+)'\)/g)].map((match) => match[1]))
  for (const key of keys) {
    assert.ok(key in dictionary.zh, `missing zh key: ${key}`)
    assert.ok(key in dictionary.en, `missing en key: ${key}`)
  }
  for (const key of ['statusOnline', 'statusOffline', 'statusPullOnly', 'statusNotProbed']) {
    assert.ok(key in dictionary.zh)
  }
  const errorKeys = new Set([...source.matchAll(/'(err[A-Z][A-Za-z]+)'/g)].map((match) => match[1]))
  for (const key of errorKeys) {
    assert.ok(key in dictionary.zh, `missing zh key: ${key}`)
    assert.ok(key in dictionary.en, `missing en key: ${key}`)
  }
  const lanErrorKeys = new Set([...source.matchAll(/'(lanErr[A-Z][A-Za-z]+)'/g)].map((match) => match[1]))
  for (const key of lanErrorKeys) {
    assert.ok(key in dictionary.zh, `missing zh key: ${key}`)
    assert.ok(key in dictionary.en, `missing en key: ${key}`)
  }
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(pkg.exports['./client'], './client.js')
  assert.ok(pkg.files.includes('client.js'))
  assert.equal(pkg.dsh.client.platform, 'web')
  assert.deepEqual(pkg.dsh.client.inject, [
    '@deepseek-ai/dsh-client-locale',
    '@deepseek-ai/dsh-client-ui-settings',
    '@deepseek-ai/dsh-client-ui-settings-general',
  ])
})
