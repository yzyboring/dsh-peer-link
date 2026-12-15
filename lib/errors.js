/**
 * Typed errors shared by configuration, transport, inbox, and tools.
 * The `code` field is stable enough for callers to branch on without parsing
 * human-facing messages.
 */
export class PeerLinkError extends Error {
  /**
   * @param {string} message - Actionable description for the user or model.
   * @param {string} code - Stable machine-readable failure code.
   * @param {{ cause?: unknown, status?: number, remoteCode?: string }} [options]
   *   Optional original cause and HTTP details.
   */
  constructor(message, code = 'peer_link_error', options = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = 'PeerLinkError'
    this.code = code
    if (options.status !== undefined) this.status = options.status
    if (options.remoteCode !== undefined) this.remoteCode = options.remoteCode
  }
}

/**
 * Error raised while validating configuration before the plugin starts.
 */
export class ConfigValidationError extends Error {
  /**
   * @param {Array<{ message: string, path?: PropertyKey[] }>} issues - Validation issues.
   */
  constructor(issues) {
    super(issues.map(issue => issue.message).join('; '))
    this.name = 'ConfigValidationError'
    this.issues = issues
  }
}
