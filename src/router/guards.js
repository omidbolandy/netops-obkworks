import { useAuthStore } from '../stores/auth.js'

export function createAuthNavigationGuard(getAuthStore = useAuthStore) {
  return async (to) => {
    const auth = getAuthStore()
    if (to.meta.requiresAuth || to.name === 'login') await auth.initialize()

    if (to.meta.requiresAuth && !auth.isAuthenticated) {
      return { name: 'login', query: { redirect: to.fullPath } }
    }

    if (to.name === 'login' && auth.isAuthenticated) {
      return { name: 'app-dashboard' }
    }

    if (to.meta.requiresAuth && !to.meta.allowedRoles?.includes(auth.role)) {
      return { name: 'app-access-denied' }
    }

    return true
  }
}
