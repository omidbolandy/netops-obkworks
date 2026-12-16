import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

export const SESSION_COOKIE_NAME = '__Host-obk_session'
export const SESSION_ABSOLUTE_LIFETIME_SECONDS = 8 * 60 * 60
export const SESSION_IDLE_TIMEOUT_SECONDS = 30 * 60

const SESSION_TOKEN_BYTES = 32
const CSRF_CONTEXT = 'obk-netops/session-csrf/v1'

export function canonicalizeEmail(value) {
  if (typeof value !== 'string') return null
  const email = value.trim().toLowerCase()
  if (!email || /\s/u.test(email)) return null

  const separator = email.indexOf('@')
  if (separator <= 0 || separator !== email.lastIndexOf('@') || separator === email.length - 1) {
    return null
  }

  return email
}

export function passwordPolicyError(password) {
  if (typeof password !== 'string' || !password.isWellFormed()) {
    return 'Password must be a well-formed Unicode string'
  }
  if (Array.from(password).length < 12) return 'Password must contain at least 12 characters'
  if (Buffer.byteLength(password, 'utf8') > 1024) {
    return 'Password must not exceed 1024 UTF-8 bytes'
  }
  return null
}

export function createSessionToken() {
  return randomBytes(SESSION_TOKEN_BYTES).toString('base64url')
}

export function digestSessionToken(token) {
  if (typeof token !== 'string') return null
  const bytes = Buffer.from(token, 'base64url')
  if (bytes.length !== SESSION_TOKEN_BYTES || bytes.toString('base64url') !== token) return null
  return createHash('sha256').update(bytes).digest()
}

export function createCsrfToken(sessionToken) {
  if (!digestSessionToken(sessionToken)) return null
  return createHmac('sha256', Buffer.from(sessionToken, 'base64url'))
    .update(CSRF_CONTEXT)
    .digest('base64url')
}

export function csrfTokensMatch(expected, supplied) {
  if (typeof expected !== 'string' || typeof supplied !== 'string') return false
  const expectedBytes = Buffer.from(expected)
  const suppliedBytes = Buffer.from(supplied)
  return expectedBytes.length === suppliedBytes.length
    && timingSafeEqual(expectedBytes, suppliedBytes)
}

export function readSessionCookie(request) {
  const header = request.headers?.cookie
  if (typeof header !== 'string') return null

  const matches = header
    .split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${SESSION_COOKIE_NAME}=`))

  if (matches.length !== 1) return null
  const token = matches[0].slice(SESSION_COOKIE_NAME.length + 1)
  return digestSessionToken(token) ? token : null
}

export function serializeSessionCookie(token, expiresAt) {
  if (!digestSessionToken(token) || !(expiresAt instanceof Date) || Number.isNaN(expiresAt.valueOf())) {
    throw new TypeError('A valid session token and expiry are required')
  }

  return `${SESSION_COOKIE_NAME}=${token}; Path=/; Expires=${expiresAt.toUTCString()}; Max-Age=${SESSION_ABSOLUTE_LIFETIME_SECONDS}; Secure; HttpOnly; SameSite=Lax`
}

export function serializeClearedSessionCookie() {
  return `${SESSION_COOKIE_NAME}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Secure; HttpOnly; SameSite=Lax`
}
