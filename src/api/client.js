import axios from 'axios'

const API_BASE_URL = '/api/v1'
const MUTATION_METHODS = new Set(['delete', 'patch', 'post', 'put'])
const LOGIN_PATH = '/auth/login'
let csrfToken = null
let unauthorizedHandler = () => {}

export class ApiError extends Error {
  constructor(message, { status = null, code = 'API_ERROR', details, retryAfter = null } = {}) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
    this.retryAfter = retryAfter
  }
}

export function normalizeApiError(error) {
  if (error instanceof ApiError) return error

  const response = error?.response
  const payload = response?.data?.error
  const retryAfter = response?.headers?.get?.('retry-after')
    ?? response?.headers?.['retry-after']
    ?? response?.headers?.['Retry-After']
  const message =
    typeof payload?.message === 'string'
      ? payload.message
      : response
        ? 'The API request failed.'
        : 'Unable to reach the API.'

  return new ApiError(message, {
    status: response?.status ?? null,
    code: typeof payload?.code === 'string' ? payload.code : 'API_ERROR',
    details: payload?.details,
    retryAfter: retryAfter ?? null,
  })
}

export function setCsrfToken(token) {
  if (typeof token !== 'string' || token.length === 0) {
    throw new TypeError('A non-empty CSRF token is required')
  }
  csrfToken = token
}

export function clearCsrfToken() {
  csrfToken = null
}

export function setUnauthorizedHandler(handler) {
  if (typeof handler !== 'function') {
    throw new TypeError('An unauthorized handler function is required')
  }
  unauthorizedHandler = handler
}

function isLoginRequest(config) {
  const path = String(config.url ?? '').split('?')[0].replace(/\/+$/, '')
  return path === LOGIN_PATH || path === `${API_BASE_URL}${LOGIN_PATH}`
}

export function createApiClient({ baseURL = API_BASE_URL } = {}) {
  const client = axios.create({
    baseURL,
    withCredentials: true,
    headers: { Accept: 'application/json' },
  })

  client.interceptors.request.use((config) => {
    if (MUTATION_METHODS.has(config.method?.toLowerCase()) && !isLoginRequest(config)) {
      if (!csrfToken) {
        throw new ApiError('A valid session is required for this request.', {
          status: 403,
          code: 'CSRF_TOKEN_UNAVAILABLE',
        })
      }
      config.headers.set('X-CSRF-Token', csrfToken)
    }

    return config
  })

  client.interceptors.response.use(
    (response) => response.data,
    (error) => {
      const requestConfig = error?.config ?? error?.response?.config
      if (
        error?.response?.status === 401
        && !isLoginRequest(requestConfig ?? {})
        && requestConfig?.authStoreOwnsUnauthorized !== true
      ) {
        clearCsrfToken()
        unauthorizedHandler()
      }
      return Promise.reject(normalizeApiError(error))
    },
  )

  return client
}

export const apiClient = createApiClient()
