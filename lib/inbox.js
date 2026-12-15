import { inboxTitleFor } from './config.js'
import { PeerLinkError } from './errors.js'
import { createInboundMessage } from './protocol.js'

const INBOX_OPERATION_TIMEOUT_MS = 30_000

/**
 * Race an operation that does not accept an AbortSignal against a deadline.
 * The underlying Session controller work is allowed to finish; callers only
 * stop waiting after the deadline.
 * @template T
 * @param {Promise<T>} operation - Work to await.
 * @param {number} timeoutMs - Maximum wait.
 * @param {string} message - Timeout error message.
 * @returns {Promise<T>} Operation result.
 */
async function withDeadline(operation, timeoutMs, message) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new PeerLinkError(message, 'inbox_timeout')), timeoutMs)
  })
  try {
    return await Promise.race([operation, timeout])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * @param {unknown} reason - AbortSignal reason.
 * @returns {Error} Error suitable for tool cancellation.
 */
function abortError(reason) {
  if (reason instanceof Error) return reason
  const error = new Error(reason === undefined ? 'Peer inbox operation cancelled' : String(reason))
  error.name = 'AbortError'
  return error
}

/**
 * Wait for shared inbox work, but let one caller stop waiting when its tool
 * signal aborts. The shared work continues for other callers and caches its
 * result when it finishes.
 * @template T
 * @param {Promise<T>} operation - Shared work.
 * @param {AbortSignal} signal - Caller cancellation.
 * @returns {Promise<T>} Shared result if not cancelled first.
 */
async function untilAborted(operation, signal) {
  if (signal.aborted) throw abortError(signal.reason)
  const aborted = Promise.withResolvers()
  const onAbort = () => aborted.reject(abortError(signal.reason))
  signal.addEventListener('abort', onAbort, { once: true })
  try {
    return await Promise.race([operation, aborted.promise])
  } finally {
    signal.removeEventListener('abort', onAbort)
  }
}

/**
 * Owns the dedicated DSH Session that receives remote peer messages.
 *
 * The inbox is auto-discovered by its stable title. An explicit
 * `inboxSessionId` in config always wins and skips lookup/creation.
 */
export class PeerInbox {
  /**
   * @param {object} options - Inbox dependencies.
   * @param {object} options.sessionController - DSH Session controller service.
   * @param {{ archivedSessionIds: readonly string[] } | undefined} options.workspaceRegistry - Optional archive state.
   * @param {{ defaultDirectory?: string } | undefined} options.workingDirectory - Optional default CWD for new sessions.
   * @param {ReturnType<import('./config.js').normalizeConfig>} options.config - Normalized plugin config.
   * @param {{ warn?: Function, error?: Function } | undefined} [options.logger] - Optional logger.
   */
  constructor({ sessionController, workspaceRegistry, workingDirectory, config, logger }) {
    this.sessionController = sessionController
    this.workspaceRegistry = workspaceRegistry
    this.workingDirectory = workingDirectory
    this.config = config
    this.logger = logger
    this.inboxTitle = inboxTitleFor(config.name)
    /** @type {string | undefined} */
    this.sessionId = undefined
    /** @type {string | undefined} */
    this.sessionTitle = undefined
    /** @type {Promise<{ agent: object, sessionId: string, title: string, created: boolean }> | undefined} */
    this.ensuring = undefined
  }

  /**
   * Inbox metadata that can be reported without creating or resuming a session.
   * @returns {{ sessionId: string | null, title: string }} Known inbox facts.
   */
  knownInfo() {
    return {
      sessionId: this.config.inboxSessionId ?? this.sessionId ?? null,
      title: this.sessionTitle ?? this.inboxTitle,
    }
  }

  /**
   * Resolve or create the local inbox Session and return its live Agent.
   * Concurrent callers share one lookup/creation.
   * @param {AbortSignal} [signal] - Optional tool cancellation; only this caller stops waiting.
   * @returns {Promise<{ agent: object, sessionId: string, title: string, created: boolean }>}
   *   Live Agent plus inbox identity.
   */
  async ensure(signal) {
    if (signal?.aborted) throw abortError(signal.reason)
    if (this.ensuring === undefined) {
      const work = this.#ensureNow().finally(() => {
        if (this.ensuring === work) this.ensuring = undefined
      })
      this.ensuring = work
    }
    const shared = this.ensuring
    return signal === undefined ? await shared : await untilAborted(shared, signal)
  }

  /**
   * Deliver one authenticated remote message by enqueuing it as a new turn on
   * the inbox Agent. This returns once input is accepted, not after the Agent
   * replies.
   * @param {{ from: string, messageId: string, text: string, senderSessionId?: string }} input - Peer message.
   * @returns {Promise<{ sessionId: string, title: string }>} Delivery destination.
   */
  async deliver({ from, messageId, text, senderSessionId }) {
    const inbox = await this.ensure()
    const message = createInboundMessage({ from, messageId, text, senderSessionId })
    try {
      inbox.agent.followup(message)
    } catch (error) {
      throw new PeerLinkError(
        `Remote message was authenticated but could not be queued in inbox session "${inbox.sessionId}": ${error instanceof Error ? error.message : String(error)}`,
        'inbox_delivery_failed',
        { cause: error },
      )
    }
    return { sessionId: inbox.sessionId, title: inbox.title }
  }

  /**
   * @returns {Promise<{ agent: object, sessionId: string, title: string, created: boolean }>}
   *   Live inbox Agent.
   */
  async #ensureNow() {
    let created = false
    let sessionId
    let title = this.inboxTitle

    if (this.config.inboxSessionId !== undefined) {
      sessionId = this.config.inboxSessionId
    } else if (this.sessionId !== undefined) {
      sessionId = this.sessionId
      title = this.sessionTitle ?? title
    } else {
      const found = await this.#findByTitle()
      if (found !== undefined) {
        sessionId = found.sessionId
        title = found.title
      }
    }

    if (sessionId === undefined) {
      const request = typeof this.workingDirectory?.defaultDirectory === 'string'
        && this.workingDirectory.defaultDirectory.length > 0
        ? { cwd: this.workingDirectory.defaultDirectory }
        : {}
      let createdSession
      try {
        createdSession = await withDeadline(
          this.sessionController.create(request),
          INBOX_OPERATION_TIMEOUT_MS,
          'Timed out while creating the peer inbox session',
        )
      } catch (error) {
        throw new PeerLinkError(
          `Cannot create the peer inbox session: ${error instanceof Error ? error.message : String(error)}`,
          'inbox_unavailable',
          { cause: error },
        )
      }
      if (typeof createdSession?.sessionId !== 'string' || createdSession.sessionId.length === 0) {
        throw new PeerLinkError('The Session controller did not return an inbox session ID', 'inbox_unavailable')
      }
      sessionId = createdSession.sessionId
      created = true
      try {
        const renamed = await withDeadline(
          this.sessionController.rename({ sessionId, title }),
          INBOX_OPERATION_TIMEOUT_MS,
          'Timed out while naming the peer inbox session',
        )
        // Use the title actually accepted by DSH; valid config names should
        // leave it unchanged, but this keeps the cache truthful if DSH's
        // title normalizer ever differs.
        if (typeof renamed?.title === 'string' && renamed.title.length > 0) title = renamed.title
      } catch (error) {
        // A failed rename must not lose an authenticated message. The stable
        // in-memory cache still identifies this inbox until the Host restarts.
        this.logger?.warn?.(
          `[dsh-peer-link] Created inbox session "${sessionId}" but could not name it "${title}": ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }

    this.#assertUnarchived(sessionId)
    const agent = await this.#resolveAgent(sessionId)
    this.#assertUnarchived(sessionId)
    this.sessionId = sessionId
    this.sessionTitle = title
    return { agent, sessionId, title, created }
  }

  /**
   * Find an existing non-archived inbox session by its stable title.
   * @returns {Promise<{ sessionId: string, title: string } | undefined>} Newest matching session.
   */
  async #findByTitle() {
    let result
    try {
      result = await withDeadline(
        this.sessionController.list({}, AbortSignal.timeout(INBOX_OPERATION_TIMEOUT_MS)),
        INBOX_OPERATION_TIMEOUT_MS,
        'Timed out while looking for an existing peer inbox session',
      )
    } catch (error) {
      throw new PeerLinkError(
        `Cannot search for an existing peer inbox session: ${error instanceof Error ? error.message : String(error)}`,
        'inbox_unavailable',
        { cause: error },
      )
    }
    const items = Array.isArray(result?.items) ? result.items : []
    const archived = new Set(Array.isArray(this.workspaceRegistry?.archivedSessionIds)
      ? this.workspaceRegistry.archivedSessionIds
      : [])
    let best
    for (const item of items) {
      if (typeof item?.sessionId !== 'string') continue
      if (archived.has(item.sessionId)) continue
      const itemTitle = item?.projections?.values?.title
      if (itemTitle !== this.inboxTitle) continue
      if (best === undefined || (typeof item.updatedAt === 'number' && item.updatedAt > (best.updatedAt ?? 0))) {
        best = { sessionId: item.sessionId, title: this.inboxTitle, updatedAt: item.updatedAt }
      }
    }
    return best === undefined ? undefined : { sessionId: best.sessionId, title: best.title }
  }

  /**
   * @param {string} sessionId - Target session.
   * @returns {object} Live Agent.
   */
  async #resolveAgent(sessionId) {
    let found
    try {
      found = await withDeadline(
        this.sessionController.resolveAgent(sessionId),
        INBOX_OPERATION_TIMEOUT_MS,
        'Timed out while resuming the peer inbox session',
      )
    } catch (error) {
      throw new PeerLinkError(
        `Cannot open peer inbox session "${sessionId}": ${error instanceof Error ? error.message : String(error)}`,
        'inbox_unavailable',
        { cause: error },
      )
    }
    if (found !== null && typeof found === 'object' && 'error' in found && found.error !== undefined) {
      const failure = found.error
      const reason = failure instanceof Error
        ? failure.message
        : (typeof failure === 'object' && failure !== null && typeof failure.message === 'string'
            ? failure.message
            : String(failure))
      throw new PeerLinkError(
        `Cannot open peer inbox session "${sessionId}": ${reason} (code: ${failure?.code ?? 'unknown'})`,
        'inbox_unavailable',
        { cause: failure },
      )
    }
    const agent = found?.agent
    if (agent === undefined || agent === null || typeof agent.followup !== 'function') {
      throw new PeerLinkError(`Peer inbox session "${sessionId}" has no live Agent`, 'inbox_unavailable')
    }
    return agent
  }

  /**
   * @param {string} sessionId - Target session.
   */
  #assertUnarchived(sessionId) {
    const archived = this.workspaceRegistry?.archivedSessionIds
    if (Array.isArray(archived) && archived.includes(sessionId)) {
      throw new PeerLinkError(
        `Peer inbox session "${sessionId}" is archived; unarchive it or set another inboxSessionId in config`,
        'inbox_archived',
      )
    }
  }
}
