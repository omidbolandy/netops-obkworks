import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import { ApiError, normalizeApiError } from '../api/client.js'
import { authApi } from '../api/auth.js'

const roleCodes = Object.freeze({
  Admin: 'admin',
  'Network Engineer': 'network-engineer',
  Viewer: 'viewer',
})

const roleCapabilities = Object.freeze({
  admin: Object.freeze({
    canRead: true,
    canCreate: true,
    canEdit: true,
    canDelete: true,
    canManageUsers: true,
  }),
  'network-engineer': Object.freeze({
    canRead: true,
    canCreate: true,
    canEdit: true,
    canDelete: false,
    canManageUsers: false,
  }),
  viewer: Object.freeze({
    canRead: true,
    canCreate: false,
    canEdit: false,
    canDelete: false,
    canManageUsers: false,
  }),
})

function toSafeError(error) {
  const normalized = normalizeApiError(error)
  const safeError = {
    status: normalized.status,
    code: normalized.code,
  }
  if (typeof normalized.retryAfter === 'string' || typeof normalized.retryAfter === 'number') {
    safeError.retryAfter = normalized.retryAfter
  }
  return Object.freeze(safeError)
}

function toUser(session) {
  const userId = session?.userId
  const roleName = session?.role
  if (
    typeof userId !== 'string'
    || userId.length !== 36
    || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(userId)
    || !Object.hasOwn(roleCodes, roleName)
  ) {
    throw new ApiError('The session response is invalid.', {
      code: 'INVALID_SESSION_RESPONSE',
    })
  }
  return Object.freeze({ userId, role: roleCodes[roleName] })
}

export function createAuthStoreDefinition(api = authApi) {
  return defineStore('auth', () => {
    const status = ref('initializing')
    const user = ref(null)
    const error = ref(null)
    let initializationPromise = null
    let hasInitialized = false
    let operationVersion = 0

    const isAuthenticated = computed(() => status.value === 'authenticated' && user.value !== null)
    const role = computed(() => user.value?.role ?? null)
    const capabilities = computed(() => roleCapabilities[role.value] ?? roleCapabilities.viewer)

    function beginOperation() {
      operationVersion += 1
      initializationPromise = null
      return operationVersion
    }

    function isCurrentOperation(version) {
      return operationVersion === version
    }

    function clearSession(nextStatus = 'anonymous') {
      api.clearCsrfToken()
      user.value = null
      error.value = null
      status.value = nextStatus
    }

    function handleUnauthorized() {
      beginOperation()
      clearSession('anonymous')
      hasInitialized = true
    }

    async function establishSession(session, version) {
      const currentUser = toUser(session)
      if (!isCurrentOperation(version)) return false

      const csrf = await api.getCsrfToken()
      if (!isCurrentOperation(version)) return false
      if (typeof csrf?.csrfToken !== 'string' || csrf.csrfToken.length === 0) {
        throw new ApiError('The session security response is invalid.', {
          code: 'INVALID_CSRF_RESPONSE',
        })
      }

      api.setCsrfToken(csrf.csrfToken)
      user.value = currentUser
      error.value = null
      status.value = 'authenticated'
      hasInitialized = true
      return true
    }

    function initialize() {
      if (isAuthenticated.value || hasInitialized) return Promise.resolve()
      if (initializationPromise) return initializationPromise

      const version = beginOperation()
      status.value = 'initializing'
      error.value = null
      const pendingInitialization = Promise.resolve()
        .then(async () => {
          const session = await api.getSession()
          if (!isCurrentOperation(version)) return
          await establishSession(session, version)
        })
        .catch((cause) => {
          if (!isCurrentOperation(version)) return
          const normalized = normalizeApiError(cause)
          if (normalized.status === 401) {
            clearSession('anonymous')
          } else {
            clearSession('error')
            error.value = toSafeError(normalized)
          }
          hasInitialized = true
        })
        .finally(() => {
          if (initializationPromise === pendingInitialization) {
            initializationPromise = null
          }
        })

      initializationPromise = pendingInitialization
      return pendingInitialization
    }

    function retryInitialization() {
      if (status.value === 'authenticated') return Promise.resolve()
      beginOperation()
      hasInitialized = false
      status.value = 'initializing'
      error.value = null
      return initialize()
    }

    async function login(credentials) {
      const version = beginOperation()
      api.clearCsrfToken()
      user.value = null
      status.value = 'initializing'
      error.value = null

      try {
        await api.login(credentials)
        if (!isCurrentOperation(version)) return false
        const session = await api.getSession()
        if (!isCurrentOperation(version)) return false
        return await establishSession(session, version)
      } catch (cause) {
        const normalized = normalizeApiError(cause)
        if (!isCurrentOperation(version)) return false

        api.clearCsrfToken()
        user.value = null
        status.value = normalized.status === 401 ? 'anonymous' : 'error'
        error.value = toSafeError(normalized)
        hasInitialized = true
        throw normalized
      }
    }

    async function logout() {
      const version = beginOperation()
      if (!isAuthenticated.value) {
        clearSession('anonymous')
        hasInitialized = true
        return
      }

      error.value = null
      try {
        await api.logout()
        if (!isCurrentOperation(version)) return
        clearSession('anonymous')
        hasInitialized = true
      } catch (cause) {
        if (!isCurrentOperation(version)) return
        const normalized = normalizeApiError(cause)
        if (normalized.status === 401) {
          handleUnauthorized()
          return
        }
        error.value = toSafeError(normalized)
        throw normalized
      }
    }

    api.setUnauthorizedHandler(handleUnauthorized)

    return {
      status,
      user,
      error,
      isAuthenticated,
      role,
      capabilities,
      initialize,
      retryInitialization,
      login,
      logout,
    }
  })
}

export const useAuthStore = createAuthStoreDefinition()
