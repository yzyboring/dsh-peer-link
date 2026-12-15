import { createHash, timingSafeEqual } from 'node:crypto'

/**
 * Hash a bearer token to a fixed-size digest. Comparing digests avoids
 * leaking the configured token length through `timingSafeEqual`.
 * @param {string} token - Raw token.
 * @returns {Buffer} SHA-256 digest.
 */
export function tokenDigest(token) {
  return createHash('sha256').update(token, 'utf8').digest()
}

/**
 * Return the configured peer whose token matches the presented bearer token.
 * All configured peers are inspected so a valid token's position does not
 * short-circuit the comparison loop.
 * @param {readonly { name: string, token: string }[]} peers - Configured peers.
 * @param {string} token - Presented token.
 * @returns {{ name: string, token: string } | undefined} Matching peer.
 */
export function findPeerByToken(peers, token) {
  const presented = tokenDigest(token)
  let matched
  for (const peer of peers) {
    if (timingSafeEqual(presented, tokenDigest(peer.token))) matched = peer
  }
  return matched
}

/**
 * Parse an `Authorization: Bearer ...` header.
 * @param {string | string[] | undefined} header - Request header value.
 * @returns {string | undefined} The bearer token, only for a well-formed header.
 */
export function readBearerToken(header) {
  if (typeof header !== 'string') return undefined
  const match = /^Bearer[ \t]+([^\s]+)$/i.exec(header.trim())
  return match?.[1]
}
