import { createRouter, createWebHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'
import { createAuthNavigationGuard } from './guards'
import PublicLayout from '../components/public/PublicLayout.vue'
import { managementPages } from './managementPages'

const allRoles = ['admin', 'network-engineer', 'viewer']

const publicPages = [
  {
    path: '',
    name: 'home',
    pageKey: 'home',
  },
  {
    path: 'features',
    name: 'features',
    pageKey: 'features',
  },
  {
    path: 'about',
    name: 'about',
    pageKey: 'about',
  },
  {
    path: 'faq',
    name: 'faq',
    pageKey: 'faq',
  },
  {
    path: 'privacy',
    name: 'privacy',
    pageKey: 'privacy',
  },
  {
    path: 'contact',
    name: 'contact',
    pageKey: 'contact',
  },
]

export function createAppRouter(pinia) {
  const router = createRouter({
    history: createWebHistory(),
    routes: [
      {
        path: '/',
        component: PublicLayout,
        children: [
          ...publicPages.map(({ path, name, pageKey }) => ({
            path,
            name,
            component: name === 'home'
              ? () => import('../components/public/HomePage.vue')
              : name === 'features'
                ? () => import('../components/public/FeaturesPage.vue')
                : name === 'about'
                  ? () => import('../components/public/AboutPage.vue')
                  : name === 'faq'
                    ? () => import('../components/public/FaqPage.vue')
                    : name === 'privacy'
                      ? () => import('../components/public/PrivacyPage.vue')
                      : name === 'contact'
                        ? () => import('../components/public/ContactPage.vue')
                        : () => import('../components/public/PublicPage.vue'),
            meta: { pageKey },
          })),
          {
            path: 'login',
            name: 'login',
            component: () => import('../components/public/LoginPage.vue'),
            meta: { titleKey: 'login.title', robots: 'noindex, nofollow' },
          },
          {
            path: ':pathMatch(.*)*',
            name: 'public-not-found',
            component: () => import('../components/public/NotFoundPage.vue'),
            meta: {
              pageKey: 'notFound',
            },
          },
        ],
      },
      {
        path: '/app',
        component: () => import('../components/management/ManagementLayout.vue'),
        redirect: { name: 'app-dashboard' },
        children: [
          ...managementPages.map((page) => ({
            path: page.path,
            name: page.name,
            component: () => import('../components/management/ManagementPage.vue'),
            meta: {
              titleKey: page.titleKey,
              sectionKey: page.sectionKey,
              requiresAuth: true,
              allowedRoles: page.allowedRoles,
            },
          })),
          {
            path: 'access-denied',
            name: 'app-access-denied',
            component: () => import('../components/management/AccessDeniedPage.vue'),
            meta: {
              titleKey: 'management.accessDenied',
              requiresAuth: true,
              allowedRoles: allRoles,
            },
          },
          {
            path: ':pathMatch(.*)*',
            name: 'app-not-found',
            component: () => import('../components/management/ManagementPage.vue'),
            meta: {
              titleKey: 'management.notFound',
              requiresAuth: true,
              allowedRoles: allRoles,
            },
          },
        ],
      },
    ],
    scrollBehavior(to, from, savedPosition) {
      if (savedPosition) return savedPosition

      const isPublicRoute = to.matched.some(
        (record) => record.components?.default === PublicLayout,
      )

      return isPublicRoute ? { top: 0, left: 0, behavior: 'instant' } : undefined
    },
  })

  router.beforeEach(createAuthNavigationGuard(() => useAuthStore(pinia)))

  return router
}
