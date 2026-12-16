import 'dotenv/config'

function parseHmacKey(value, variableName, required) {
  const key = value?.trim()
  if (!key && !required) return null
  if (!key || !/^[a-f0-9]{64}$/i.test(key)) {
    throw new Error(`${variableName} must be a 32-byte (64 hexadecimal character) key`)
  }
  return key.toLowerCase()
}

export function parseLoginRateLimitKeys(currentValue, previousValue) {
  const currentKey = parseHmacKey(currentValue, 'AUTH_RATE_LIMIT_HMAC_KEY', true)
  const previousKey = parseHmacKey(
    previousValue,
    'AUTH_RATE_LIMIT_HMAC_PREVIOUS_KEY',
    false,
  )
  if (currentKey === previousKey) {
    throw new Error('AUTH_RATE_LIMIT_HMAC_PREVIOUS_KEY must differ from the current key')
  }
  return Object.freeze({ currentKey, previousKey })
}

function parsePort(value) {
  const port = Number(value ?? 3000)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('PORT must be an integer between 1 and 65535')
  }
  return port
}

function resolveNodeEnv() {
  if (process.env.NODE_ENV !== undefined) return process.env.NODE_ENV
  if (process.env.VERCEL_ENV === 'development') return 'development'
  if (process.env.VERCEL_ENV || process.env.VERCEL === '1') return 'production'
  return 'development'
}

function parsePublicOrigin(value) {
  const origin = value?.trim()
  if (!origin) return null

  let parsed
  try {
    parsed = new URL(origin)
  } catch {
    throw new Error('APP_ORIGIN must be an HTTPS origin without a path')
  }

  if (
    parsed.protocol !== 'https:'
    || parsed.origin !== origin
    || parsed.username
    || parsed.password
    || parsed.pathname !== '/'
    || parsed.search
    || parsed.hash
  ) {
    throw new Error('APP_ORIGIN must be an HTTPS origin without a path')
  }

  return parsed.origin
}

const loginRateLimitKeys = parseLoginRateLimitKeys(
  process.env.AUTH_RATE_LIMIT_HMAC_KEY,
  process.env.AUTH_RATE_LIMIT_HMAC_PREVIOUS_KEY,
)

export const config = Object.freeze({
  nodeEnv: resolveNodeEnv(),
  port: parsePort(process.env.PORT),
  databaseUrl: process.env.DATABASE_URL?.trim() || null,
  publicOrigin: parsePublicOrigin(process.env.APP_ORIGIN),
  loginRateLimitHmacKey: loginRateLimitKeys.currentKey,
  loginRateLimitPreviousHmacKey: loginRateLimitKeys.previousKey,
})
