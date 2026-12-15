import { Config, normalizeConfig } from './lib/config.js'
import { PeerInbox } from './lib/inbox.js'
import { PeerLink } from './lib/peer-link.js'
import { createTools } from './lib/tools.js'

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
  const inbox = new PeerInbox({
    sessionController: ctx.sessionController,
    workspaceRegistry: optional('workspaceRegistry'),
    workingDirectory: optional('workingDirectory'),
    config,
    logger: ctx.logger,
  })
  const link = new PeerLink({ config, inbox, logger: ctx.logger })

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
}
