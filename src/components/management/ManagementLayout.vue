<script setup>
import { computed, provide, ref, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import { managementApi } from '../../api/management.js'
import { useAuthStore } from '../../stores/auth'
import LanguageSwitcher from '../shared/LanguageSwitcher.vue'
import { t } from '../../i18n'
import { createSiteLookup, getSharedSiteOptions } from '../../management/siteLookup.js'
import { managementPages, managementSectionIcons } from '../../router/managementPages'
import ManagementShell from './ManagementShell.vue'

const auth = useAuthStore()
const route = useRoute()
const router = useRouter()
const selectedSiteId = ref('')
const siteRecords = ref(null)
const siteOptions = ref([])
const siteOptionsLoading = ref(false)
const siteOptionsError = ref(null)
const siteLookupVersion = ref(0)
let siteOptionsRequestId = 0
const siteLookup = createSiteLookup(async () => {
  const response = await managementApi.get('/sites/lookup')
  return response.sites
})
const siteFilterPages = new Set([
  'app-devices',
  'app-interfaces',
  'app-ipam',
  'app-vlans',
  'app-racks',
  'app-connections',
  'app-topology',
])
const showSiteFilter = computed(() => siteFilterPages.has(route.name))
const siteFilterOptions = computed(() => [
  { value: '', label: t('management.allSites') },
  ...siteOptions.value,
])

provide('management-site-filter', {
  selectedSiteId,
  siteRecords,
  siteLookupVersion,
  siteOptionsLoading,
  siteOptionsError,
  loadSites: loadSiteOptions,
  refreshSites: refreshSiteOptions,
})

const visiblePages = computed(() =>
  managementPages.filter((page) => page.allowedRoles.includes(auth.role)),
)
const navigationGroups = computed(() => {
  const groups = new Map()
  for (const page of visiblePages.value) {
    if (!groups.has(page.sectionKey)) {
      groups.set(page.sectionKey, {
        sectionKey: page.sectionKey,
        label: t(`management.${page.sectionKey}`),
        icon: managementSectionIcons[page.sectionKey],
        pages: [],
      })
    }
    groups.get(page.sectionKey).pages.push({
      name: page.name,
      label: t(page.titleKey),
      icon: page.icon,
      to: { name: page.name },
    })
  }
  return [...groups.values()]
})

async function loadSiteOptions({ force = false } = {}) {
  const requestId = ++siteOptionsRequestId
  const cached = Boolean(siteRecords.value && !force)
  if (!cached || force) siteOptionsLoading.value = true
  if (force) {
    siteRecords.value = null
    siteOptions.value = []
  }
  try {
    const sites = await siteLookup.load({ force })
    if (requestId !== siteOptionsRequestId) return sites
    const options = getSharedSiteOptions(sites)
    siteRecords.value = sites
    siteOptions.value = options
    siteOptionsError.value = null
    siteLookupVersion.value += 1
    if (!siteOptions.value.some(({ value }) => value === selectedSiteId.value)) {
      selectedSiteId.value = ''
    }
    return sites
  } catch (cause) {
    if (requestId === siteOptionsRequestId) siteOptionsError.value = cause
    throw cause
  } finally {
    if (requestId === siteOptionsRequestId) siteOptionsLoading.value = false
  }
}

async function refreshSiteOptions() {
  return loadSiteOptions({ force: true })
}

async function signOut() {
  try {
    await auth.logout()
  } catch {
    return
  }
}

watch(
  () => auth.status,
  (status) => {
    if (status === 'anonymous' && route.meta.requiresAuth) {
      void router.replace({ name: 'login', query: { redirect: route.fullPath } })
    }
  },
)

watch(
  showSiteFilter,
  (visible) => {
    if (visible) void loadSiteOptions().catch(() => {})
  },
  { immediate: true },
)
</script>

<template>
  <ManagementShell
    :role-label="t(`roles.${auth.role === 'network-engineer' ? 'networkEngineer' : auth.role}`)"
    :navigation-label="t('management.navigation')"
    :navigation-groups="navigationGroups"
    :active-page="route.name"
    :site-filter-visible="showSiteFilter"
    :site-filter-label="t('management.siteFilter')"
    :site-filter-options="siteFilterOptions"
    :selected-site-id="selectedSiteId"
    :site-filter-disabled="siteOptionsLoading || siteOptionsError"
    :notice="t('management.shellNotice')"
    :error="auth.error ? t('management.logoutError') : ''"
    @update:selected-site-id="selectedSiteId = $event"
  >
    <template #brand>
      <RouterLink class="management-brand" to="/app/">
        <img class="management-brand-logo" src="/obk-logo.png" alt="OBK NetOps logo">
        <span class="management-brand-divider" aria-hidden="true">|</span>
        <span>NetOps</span>
      </RouterLink>
    </template>
    <template #sidebar-tools>
      <LanguageSwitcher />
      <button class="management-sidebar-signout lg:hidden" type="button" @click="signOut">
        {{ t('actions.signOut') }}
      </button>
    </template>
    <template #site-filter-status>
      <button v-if="siteOptionsError" class="ui-button ui-button-secondary" type="button"
        @click="loadSiteOptions({ force: true }).catch(() => {})">
        {{ t('management.retry') }}
      </button>
      <p v-if="siteOptionsError" class="text-sm text-red-700" role="alert">
        {{ t('management.siteFilterUnavailable') }}
      </p>
    </template>
    <template #header-actions>
      <button class="management-header-signout ui-button ui-button-secondary hidden lg:inline-flex" type="button" @click="signOut">
        {{ t('actions.signOut') }}
      </button>
    </template>
    <RouterView />
  </ManagementShell>
</template>
