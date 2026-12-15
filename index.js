import { Config, defaultNodeName, normalizeConfig } from './lib/config.js'
import { PeerInbox } from './lib/inbox.js'
import { PeerLink } from './lib/peer-link.js'
import { createTools } from './lib/tools.js'
import { LanDiscovery } from './lib/lan-discovery.js'
import { registerUiApi } from './lib/ui-api.js'
import { mergeRelayPeers, registerRelay } from './lib/relay.js'

/** Cordis plugin name. */
export const name = 'dsh-peer-link'

/** Services required before the plugin can provide peer tools. */
export const inject = ['tools', 'sessionController']

export { Config }

/**
 * Mount the peer-link listener and model tools.
 *
 * The listener is optional: with `listen: null` this node can still send to
 * directly reachable peers and poll peers' pull queues; it cannot accept
 * direct inbound pushes from peers that cannot reach it.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Plugin context.
 * @param {unknown} rawConfig - Row config validated by the exported Config schema.
 */
export function apply(ctx, rawConfig) {
  const config = normalizeConfig(rawConfig)
  const optional = (serviceName) => typeof ctx.get === 'function' ? ctx.get(serviceName) : undefined
  // Sockets opened from a plugin's activation effect inherit DSH's HMR
  // AsyncLocalStorage context. Config edits made in their event handlers must
  // leave that context first or HMR will reject them as nested transactions.
  const runOutsideHmr = (callback) => {
    const hmr = optional('hmr')
    if (hmr !== undefined && hmr.executing !== undefined && typeof hmr.executing.exit === 'function') {
      return hmr.executing.exit(callback)
    }
    return callback()
  }
  const inbox = new PeerInbox({
    sessionController: ctx.sessionController,
    workspaceRegistry: optional('workspaceRegistry'),
    workingDirectory: optional('workingDirectory'),
    config,
    logger: ctx.logger,
  })

  const commitConfig = async (next) => {
    const editor = optional('configEditor')
    const entry = ctx.fiber?.entry
    if (editor === undefined || entry === undefined) {
      throw new Error('This deployment has no editable profile configuration.')
    }
    await runOutsideHmr(() => editor.edit(entry, () => next))
  }

  let remotePairing
  if (config.remotePassword !== undefined) {
    remotePairing = {
      password: config.remotePassword,
      prepare({ name, token }) {
        const existing = config.peers.find((peer) => peer.name === name)
        if (existing !== undefined) {
          if (existing.token === token) return { already: true }
          if (existing.url !== undefined) {
            throw new Error(`A direct peer named "${name}" is already configured.`)
          }
          return {
            already: false,
            next: normalizeConfig({
              ...config,
              peers: [...config.peers.filter((peer) => peer.name !== name), { name, token }],
            }),
          }
        }
        const next = normalizeConfig({
          ...config,
          peers: [...config.peers, { name, token }],
        })
        return { already: false, next }
      },
      commit: commitConfig,
    }
  }

  const link = new PeerLink({ config, inbox, logger: ctx.logger, remotePairing })

  // The old bundle hard-coded the node name as "dsh-node". Treat that legacy
  // default as a placeholder and rename it automatically, without requiring
  // the owner to click anything. Explicit non-default names are never touched.
  if (config.name === 'dsh-node') {
    ctx.effect(() => {
      const timer = setTimeout(() => {
        void commitConfig(normalizeConfig({ ...config, name: defaultNodeName() })).catch((error) => {
          ctx.logger?.warn?.(`[dsh-peer-link] Cannot migrate the legacy default node name: ${error instanceof Error ? error.message : String(error)}`)
        })
      }, 750)
      timer.unref?.()
      return () => { clearTimeout(timer) }
    }, 'dsh-peer-link: legacy node-name migration')
  }

  // A poll-only node has listen: null but still needs start() for its pull loop.
  // Listener shutdown, polling abort, and active sockets are awaited on unload.
  ctx.effect(async () => {
    await link.start()
    return async () => {
      await link.stop()
    }
  })

  for (const tool of createTools({ link })) {
    ctx.tools.register(tool)
  }

  const addLanPeer = async ({ name, url, token }) => {
    if (config.peers.some((peer) => peer.name === name && peer.url === url && peer.token === token)) return
    const next = normalizeConfig({
      ...config,
      peers: [...config.peers, { name, url, token }],
    })
    await commitConfig(next)
  }
  const lan = new LanDiscovery({ config, addPeer: addLanPeer, logger: ctx.logger })
  ctx.effect(async () => {
    if (config.enabled !== false) {
      try {
        await lan.ensureStarted()
      } catch (error) {
        ctx.logger?.warn?.(`[dsh-peer-link] LAN discovery is inactive: ${error instanceof Error ? error.message : String(error)}`)
      }
    }
    return async () => {
      await lan.stop()
    }
  }, 'dsh-peer-link: LAN discovery lifecycle')

  if (config.enabled !== false && Array.isArray(config.relays) && config.relays.length > 0) {
    ctx.effect(() => {
      let disposed = false
      let syncing = false
      const sync = async () => {
        if (disposed || syncing) return
        syncing = true
        try {
          const directories = (await Promise.all(config.relays.map(async (relay) => {
            try {
              const directory = await registerRelay({
                url: relay.url,
                secret: relay.secret,
                clientId: relay.clientId,
                name: config.name,
                timeoutMs: Math.min(config.requestTimeoutMs, 15_000),
              })
              return { url: relay.url, peers: directory.peers }
            } catch (error) {
              if (!disposed) {
                ctx.logger?.debug?.(`[dsh-peer-link] Relay directory sync failed for ${relay.url}: ${error instanceof Error ? error.message : String(error)}`)
              }
              return null
            }
          }))).filter((directory) => directory !== null)
          if (disposed || directories.length === 0) return
          const next = mergeRelayPeers(config, directories)
          if (next !== null) await commitConfig(next)
        } catch (error) {
          if (!disposed) {
            ctx.logger?.debug?.(`[dsh-peer-link] Relay directory sync failed: ${error instanceof Error ? error.message : String(error)}`)
          }
        } finally {
          syncing = false
        }
      }
      void sync()
      const timer = setInterval(() => { void sync() }, 5_000)
      timer.unref?.()
      return () => {
        disposed = true
        clearInterval(timer)
      }
    }, 'dsh-peer-link: relay directory sync')
  }

  // The visual settings page is optional: Profiles without the Web API keep
  // the normal listener, polling loop, and Agent tools.
  registerUiApi(ctx, { config, link, lan })
}
