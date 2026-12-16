import {
  apiClient,
  clearCsrfToken,
  setCsrfToken,
  setUnauthorizedHandler,
} from './client.js'

export const authApi = Object.freeze({
  login(credentials) {
    return apiClient.post('/auth/login', credentials)
  },
  getCsrfToken() {
    return apiClient.get('/auth/csrf', { authStoreOwnsUnauthorized: true })
  },
  getSession() {
    return apiClient.get('/auth/session', { authStoreOwnsUnauthorized: true })
  },
  listSessions() {
    return apiClient.get('/auth/sessions')
  },
  revokeSession(sessionId) {
    return apiClient.post(`/auth/sessions/${encodeURIComponent(sessionId)}/revoke`, {})
  },
  revokeOtherSessions() {
    return apiClient.post('/auth/sessions/revoke-others', {})
  },
  logout() {
    return apiClient.post('/auth/logout')
  },
  setCsrfToken,
  clearCsrfToken,
  setUnauthorizedHandler,
})
