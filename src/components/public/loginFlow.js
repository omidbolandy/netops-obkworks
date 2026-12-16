function getRetryAfterSeconds(value) {
  const raw = typeof value === 'number' ? String(value) : value
  if (typeof raw !== 'string') return null
  const normalized = raw.trim()
  if (/^\d+$/.test(normalized)) {
    const seconds = Number(normalized)
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : null
  }

  const retryAt = Date.parse(normalized)
  if (!Number.isFinite(retryAt) || new Date(retryAt).toUTCString() !== normalized) return null
  const remainingSeconds = Math.ceil((retryAt - Date.now()) / 1000)
  return Number.isSafeInteger(remainingSeconds) && remainingSeconds > 0
    ? remainingSeconds
    : null
}

export function getLoginErrorMessage(error, translate, locale = 'en') {
  if (error?.status === 429) {
    const seconds = getRetryAfterSeconds(error.retryAfter)
    if (seconds === null) return translate('login.errors.rateLimited')
    const template = translate('login.errors.rateLimitedWithWait')
    return template.replace('{seconds}', new Intl.NumberFormat(locale).format(seconds))
  }

  const code = error?.code
  if (code === 'INVALID_CREDENTIALS') {
    return translate('login.errors.invalidCredentials')
  }
  if (code === 'AUTHENTICATION_REQUIRED') return translate('login.errors.session')
  if (code === 'CSRF_INVALID' || code === 'INVALID_ORIGIN') {
    return translate('login.errors.security')
  }
  if (code === 'API_ERROR' && error?.status === null) {
    return translate('login.errors.unavailable')
  }
  return error ? translate('login.errors.generic') : ''
}

function loginDestination(redirect) {
  return typeof redirect === 'string'
    && redirect.startsWith('/app/')
    && !redirect.startsWith('//')
    && !redirect.includes('\\')
    ? redirect
    : { name: 'app-dashboard' }
}

export async function submitLogin({ auth, credentials, redirect, router, onAuthenticated }) {
  const authenticated = await auth.login(credentials)
  if (!authenticated) return false

  onAuthenticated()
  await router.replace(loginDestination(redirect))
  return true
}
