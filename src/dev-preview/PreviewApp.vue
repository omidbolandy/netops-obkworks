<script setup>
import { computed, ref, watch } from 'vue'
import ManagementShell from '../components/management/ManagementShell.vue'
import BaseButton from '../components/shared/BaseButton.vue'
import BaseInput from '../components/shared/BaseInput.vue'
import BaseSelect from '../components/shared/BaseSelect.vue'
import Breadcrumbs from '../components/shared/Breadcrumbs.vue'
import DashboardStatCard from '../components/shared/DashboardStatCard.vue'
import DataTable from '../components/shared/DataTable.vue'
import EmptyState from '../components/shared/EmptyState.vue'
import ErrorState from '../components/shared/ErrorState.vue'
import LoadingState from '../components/shared/LoadingState.vue'
import ModalDialog from '../components/shared/ModalDialog.vue'
import PageHeader from '../components/shared/PageHeader.vue'
import PaginationControls from '../components/shared/PaginationControls.vue'
import StatusBadge from '../components/shared/StatusBadge.vue'
import UiCard from '../components/shared/UiCard.vue'
import { reports } from '../management/featureConfig.js'
import { managementPages, managementPageKeys, managementSectionIcons } from '../router/managementPages.js'
import { translate } from '../i18n/translations.js'
import { useLanguageStore } from '../stores/language'
import { previewData, previewDictionary, previewSites } from './previewData.js'

const role = ref('admin')
const locale = ref('en')
const languageStore = useLanguageStore()
languageStore.locale = 'en'
const page = ref('app-dashboard')
const site = ref('')
const modalOpen = ref(false)
const formName = ref('')
const statePreview = ref('normal')
const paginationOffset = ref(0)
const reportKey = ref('devices')
const reportSearch = ref('')
const inventorySearch = ref('')
const copy = computed(() => previewDictionary[locale.value])
const isAdmin = computed(() => role.value === 'admin')
const previewPages = computed(() => managementPages.map((item) => ({
  ...item,
  previewKey: managementPageKeys[item.name],
  label: translate(locale.value, item.titleKey),
})))
const visiblePages = computed(() => previewPages.value.filter((item) => item.allowedRoles.includes(role.value)))
const previewComponentsPage = computed(() => ({
  name: 'preview-components',
  previewKey: 'components',
  sectionKey: 'design',
  icon: 'PanelsTopLeft',
  label: copy.value.title.components,
  allowedRoles: ['admin', 'viewer'],
}))
const pageMeta = computed(() =>
  [...previewPages.value, previewComponentsPage.value].find((item) => item.name === page.value) ?? previewPages.value[0],
)
const pageKey = computed(() => pageMeta.value.previewKey)
const title = computed(() => copy.value.title[pageKey.value] ?? pageMeta.value.label)
const navigationGroups = computed(() => {
  const grouped = new Map()
  for (const item of [...visiblePages.value, previewComponentsPage.value]) {
    if (!grouped.has(item.sectionKey)) {
      grouped.set(item.sectionKey, {
        sectionKey: item.sectionKey,
        icon: managementSectionIcons[item.sectionKey],
        label: item.sectionKey === 'design'
          ? copy.value.designSection
          : translate(locale.value, `management.${item.sectionKey}`),
        pages: [],
      })
    }
    grouped.get(item.sectionKey).pages.push({
      name: item.name,
      label: item.label,
      icon: item.icon,
    })
  }
  return [...grouped.values()]
})
const breadcrumbs = computed(() => [
  { label: pageMeta.value.sectionKey === 'design'
    ? copy.value.designSection
    : translate(locale.value, `management.${pageMeta.value.sectionKey}`) },
  { label: title.value },
])
const dataKeyByPage = {
  sites: 'sites',
  deviceTypes: 'deviceTypes',
  devices: 'devices',
  interfaces: 'interfaces',
  connections: 'connections',
  ipam: 'ipAddresses',
  vlans: 'vlans',
  racks: 'racks',
}
const activeRows = computed(() => previewData[dataKeyByPage[pageKey.value]] ?? [])
const filteredActiveRows = computed(() => {
  const search = inventorySearch.value.trim().toLocaleLowerCase()
  return activeRows.value.filter((row) => {
    const matchesSearch = !search || Object.values(row)
      .some((value) => String(value).toLocaleLowerCase().includes(search))
    const rowSite = row.site ?? row.displayName
    const matchesSite = !showSiteFilter.value || !site.value || !rowSite || rowSite === site.value
    return matchesSearch && matchesSite
  })
})
const reportRows = computed(() => previewData.reports[reportKey.value] ?? [])
const filteredReportRows = computed(() => {
  const search = reportSearch.value.trim().toLocaleLowerCase()
  if (!search) return reportRows.value
  return reportRows.value.filter((row) =>
    Object.values(row).some((value) => String(value).toLocaleLowerCase().includes(search)))
})
const reportColumns = computed(() => {
  const selectedReport = reports.find((item) => item.key === reportKey.value) ?? reports[0]
  return selectedReport.columns.map((key) => ({
    key,
    label: copy.value.table[key] ?? copy.value.fieldLabels[key] ?? translate(locale.value, `management.fields.${key}`),
  }))
})
const reportOptions = computed(() => reports.map((item) => ({
  value: item.key,
  label: copy.value.reportNames[item.key] ?? item.key,
})))
const reportTitle = computed(() => copy.value.reportNames[reportKey.value] ?? reportKey.value)
const previewUsersColumns = computed(() => [
  { key: 'email', label: copy.value.table.email },
  { key: 'displayName', label: copy.value.table.displayName },
  { key: 'roleCode', label: copy.value.table.roleCode },
  { key: 'status', label: copy.value.table.status },
  { key: 'createdAt', label: copy.value.table.createdAt },
  ...(isAdmin.value ? [{ key: 'previewAction', label: copy.value.actions }] : []),
])
const previewAuditColumns = computed(() => [
  { key: 'occurredAt', label: copy.value.table.occurredAt },
  { key: 'actorLabel', label: copy.value.table.actorLabel },
  { key: 'action', label: copy.value.table.action },
  { key: 'resourceType', label: copy.value.table.resourceType },
  { key: 'summary', label: copy.value.table.summary },
])
const tableColumns = computed(() => {
  const rows = activeRows.value
  if (!rows.length) return []
  const columns = Object.keys(rows[0])
    .filter((key) => key !== 'id')
    .map((key) => ({ key, label: copy.value.table[key] ?? copy.value.fieldLabels[key] ?? key }))
  if (isAdmin.value) columns.push({ key: 'previewAction', label: copy.value.edit })
  return columns
})
const recentColumns = computed(() => [
  { key: 'device', label: copy.value.table.device },
  { key: 'type', label: copy.value.table.type },
  { key: 'site', label: copy.value.table.site },
  { key: 'status', label: copy.value.table.status },
])
const genericColumns = computed(() => [
  { key: 'item', label: title.value },
  { key: 'scope', label: copy.value.site },
  { key: 'status', label: copy.value.table.status },
])
const genericRows = computed(() => [
  { id: 'MOCK-OPS-01', item: 'Preview record', scope: 'All Sites', status: 'Active' },
  { id: 'MOCK-OPS-02', item: 'Read-only data', scope: 'Current user', status: 'Assigned' },
])
const previewSessions = computed(() => previewData.sessions)
const previewUsers = computed(() => previewData.users)
const filteredAuditLogs = computed(() => {
  const search = inventorySearch.value.trim().toLocaleLowerCase()
  return previewData.auditLogs.filter((row) =>
    !search || Object.values(row).some((value) => String(value).toLocaleLowerCase().includes(search)))
})
const pageCreateLabel = computed(() => copy.value.createForPage[pageKey.value] ?? copy.value.create)
const localizedSites = computed(() => [
  { value: '', label: copy.value.allSites },
  ...previewSites.map((name) => ({ value: name, label: copy.value.mockValues[name] ?? name })),
])
const previewTypes = computed(() => [
  { value: '', label: copy.value.chooseType },
  { value: 'switch', label: locale.value === 'fa' ? 'سوئیچ' : 'Switch' },
  { value: 'server', label: locale.value === 'fa' ? 'سرور' : 'Server' },
  { value: 'access-point', label: locale.value === 'fa' ? 'نقطهٔ دسترسی' : 'Access point' },
])
const metricCards = computed(() => [
  { label: copy.value.metric.sites, value: '03', status: 'info', badge: locale.value === 'fa' ? 'چند سایت' : 'Multi-site' },
  { label: copy.value.metric.devices, value: '128', status: 'success', badge: locale.value === 'fa' ? 'فعال' : 'Operational' },
  { label: copy.value.metric.interfaces, value: '94%', status: 'success', badge: locale.value === 'fa' ? 'پایدار' : 'Healthy' },
  { label: copy.value.metric.connections, value: '76', status: 'warning', badge: locale.value === 'fa' ? '۳ تأییدنشده' : '3 unverified' },
])
const showSiteFilter = computed(() => new Set([
  'app-topology',
  'app-devices',
  'app-interfaces',
  'app-ipam',
  'app-vlans',
  'app-racks',
  'app-connections',
]).has(page.value))
const shellNotice = computed(() => role.value === 'viewer'
  ? `${copy.value.notice} ${copy.value.viewerNotice}`
  : copy.value.notice)

watch(role, (value) => {
  if (!visiblePages.value.some((item) => item.name === page.value)
    && page.value !== previewComponentsPage.value.name) {
    page.value = 'app-dashboard'
  }
})

watch(locale, (value) => {
  document.documentElement.lang = value
  document.documentElement.dir = value === 'fa' ? 'rtl' : 'ltr'
})

function openPage(key) {
  page.value = key
  statePreview.value = 'normal'
  paginationOffset.value = 0
  inventorySearch.value = ''
}

function showState(state) {
  statePreview.value = state
}

function updateRole(value) {
  role.value = value
}

function updateLocale(value) {
  locale.value = value
  languageStore.locale = value
}

function badgeStatus(value) {
  if (/verified|up|active|assigned|service/i.test(value)) return 'success'
  if (/unverified|planned|reserved|review|capacity/i.test(value)) return 'warning'
  if (/down|error/i.test(value)) return 'danger'
  return 'neutral'
}

function localizedStatus(value) {
  return copy.value.status[value] ?? copy.value.mockValues[value] ?? value
}

function localizedCell(value) {
  return copy.value.sampleText[value] ?? copy.value.mockValues[value] ?? localizedStatus(value)
}

function localizedRole(value) {
  return copy.value.roles[value] ?? value
}
</script>

<template>
  <ManagementShell
    :role-label="copy.role[role]"
    :navigation-label="translate(locale, 'management.navigation')"
    :navigation-groups="navigationGroups"
    :active-page="page"
    :site-filter-visible="showSiteFilter"
    :site-filter-label="copy.site"
    :site-filter-options="localizedSites"
    :selected-site-id="site"
    :notice="shellNotice"
    :error="''"
    @select-page="openPage"
    @update:selected-site-id="site = $event"
  >
    <template #brand>
      <a class="management-brand" href="#dashboard" @click.prevent="openPage('app-dashboard')">
        <img class="management-brand-logo" src="/obk-logo.png" alt="OBK NetOps logo">
        <span class="management-brand-divider" aria-hidden="true">|</span>
        <span>NetOps</span>
      </a>
    </template>
    <template #sidebar-tools>
      <div class="preview-locale" role="group" :aria-label="copy.language">
        <button type="button" :aria-pressed="locale === 'en'" @click="updateLocale('en')">{{ copy.english }}</button>
        <button type="button" :aria-pressed="locale === 'fa'" @click="updateLocale('fa')">{{ copy.persian }}</button>
      </div>
      <div class="preview-role-switch" role="group" :aria-label="copy.roleLabels.group">
        <button type="button" :aria-pressed="role === 'admin'" @click="updateRole('admin')">{{ copy.roleLabels.admin }}</button>
        <button type="button" :aria-pressed="role === 'viewer'" @click="updateRole('viewer')">{{ copy.roleLabels.viewer }}</button>
      </div>
      <button class="management-sidebar-signout lg:hidden" type="button">{{ copy.signOut }}</button>
    </template>
    <template #header-actions>
      <button class="management-header-signout ui-button ui-button-secondary hidden lg:inline-flex" type="button">
        {{ copy.signOut }}
      </button>
    </template>
    <div class="preview-content">
        <Breadcrumbs :items="breadcrumbs" :label="copy.breadcrumb" />
        <PageHeader :title="title" :eyebrow="copy.sectionLabel">
          <template v-if="isAdmin && pageKey !== 'components'" #actions>
            <BaseButton v-if="dataKeyByPage[pageKey] || pageKey === 'dashboard'" @click="modalOpen = true">{{ pageCreateLabel }}</BaseButton>
            <BaseButton v-if="dataKeyByPage[pageKey] || pageKey === 'reports'" variant="secondary">{{ copy.export }}</BaseButton>
          </template>
        </PageHeader>

        <template v-if="pageKey === 'dashboard'">
          <section class="preview-metrics" :aria-label="title">
            <DashboardStatCard
              v-for="metric in metricCards"
              :key="metric.label"
              :label="metric.label"
              :value="metric.value"
              :status="metric.status"
              :mock-label="metric.badge"
            />
          </section>
          <section class="preview-dashboard-grid">
            <UiCard>
              <h2 class="preview-section-title">{{ copy.recent }}</h2>
              <ul class="preview-activity-list">
                <li v-for="(activity, index) in copy.activity" :key="activity">
                  <span class="preview-activity-marker" :class="`marker-${index}`"></span>
                  <span>{{ activity }}</span>
                  <time>{{ index === 0 ? '10:42' : index === 1 ? '09:18' : copy.yesterday }}</time>
                </li>
              </ul>
            </UiCard>
            <UiCard>
              <h2 class="preview-section-title">{{ copy.metric.alerts }}</h2>
              <div class="preview-alert-row">
                <StatusBadge status="warning">{{ localizedStatus('Unverified') }}</StatusBadge>
                <span>3 {{ copy.unverifiedAttention }}</span>
              </div>
              <div class="preview-alert-row">
                <StatusBadge status="danger">{{ copy.capacity }}</StatusBadge>
                <span>{{ copy.rackAttention }}</span>
              </div>
            </UiCard>
          </section>
          <DataTable :columns="recentColumns" :rows="previewData.devices.slice(0, 3)" row-key="id">
            <template #cell-type="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-status="{ value }">
              <StatusBadge :status="badgeStatus(value)">{{ localizedStatus(value) }}</StatusBadge>
            </template>
          </DataTable>
        </template>

        <template v-else-if="pageKey === 'topology'">
          <section class="preview-topology-card" :aria-label="title">
            <div class="preview-topology-header">
              <div>
                <h2>{{ copy.topologyMockTitle }}</h2>
                <p>{{ copy.topologyMockSubtitle }}</p>
              </div>
              <StatusBadge status="info">{{ copy.allSites }}</StatusBadge>
            </div>
            <div class="preview-topology" aria-label="Mock network diagram">
              <div v-if="!site || site === 'Main Office'" class="preview-topology-site site-main">
                <span>{{ copy.mockSites.main }}</span>
                <article class="preview-node node-core"><b>CORE-SW1</b><small>{{ copy.nodeRole.core }}</small><StatusBadge status="success">{{ localizedStatus('Active') }}</StatusBadge></article>
                <article class="preview-node node-access"><b>SW2</b><small>{{ copy.nodeRole.access }}</small><StatusBadge status="success">{{ localizedStatus('Active') }}</StatusBadge></article>
                <article class="preview-node node-server"><b>SRV1</b><small>{{ copy.nodeRole.server }}</small><StatusBadge status="success">{{ localizedStatus('Active') }}</StatusBadge></article>
                <article class="preview-node node-server-two"><b>SRV2</b><small>{{ copy.nodeRole.server }}</small><StatusBadge status="warning">{{ localizedStatus('Planned') }}</StatusBadge></article>
              </div>
              <div v-if="!site || site === 'North Campus'" class="preview-topology-site site-north">
                <span>{{ copy.mockSites.north }}</span>
                <article class="preview-node node-ap"><b>AP1</b><small>{{ copy.nodeRole.ap }}</small><StatusBadge status="danger">{{ localizedStatus('Down') }}</StatusBadge></article>
              </div>
              <svg v-if="!site || site === 'Main Office'" class="preview-topology-links" viewBox="0 0 1000 380" preserveAspectRatio="none" aria-hidden="true">
                <path class="link-verified" d="M170 100 C200 100 200 185 230 185" />
                <path class="link-verified" d="M300 220 C300 265 280 275 280 300" />
                <path class="link-unverified" d="M330 220 C360 265 380 275 380 300" />
                <path v-if="!site" class="link-unverified" d="M430 190 C560 190 580 120 720 120" />
              </svg>
              <p v-if="site === 'DR Site'" class="preview-topology-empty">{{ copy.topologyNoSiteData }}</p>
            </div>
            <p class="preview-topology-legend"><span class="legend-solid"></span>{{ copy.topologyHint.split(' · ')[0] }} <span class="legend-dashed"></span>{{ copy.topologyHint.split(' · ')[1] }}</p>
          </section>
        </template>

        <template v-else-if="pageKey === 'reports'">
          <section class="preview-report-panel">
            <UiCard>
              <div class="preview-report-controls">
                <BaseSelect id="preview-report-select" v-model="reportKey" :label="copy.reportSelect" :options="reportOptions" />
                <BaseInput id="preview-report-search" v-model="reportSearch" :label="copy.search" :placeholder="copy.reportSearch" />
              </div>
              <div class="preview-report-heading">
                <div>
                  <h2>{{ reportTitle }}</h2>
                  <p>{{ filteredReportRows.length }} {{ copy.mockRecordCount }}</p>
                </div>
                <StatusBadge status="info">{{ copy.readOnlyReport }}</StatusBadge>
              </div>
              <div class="preview-table-scroll">
                <DataTable :columns="reportColumns" :rows="filteredReportRows" row-key="id">
                  <template #cell-status="{ value }"><StatusBadge :status="badgeStatus(value)">{{ localizedStatus(value) }}</StatusBadge></template>
                  <template #cell-isActive="{ value }"><StatusBadge :status="value ? 'success' : 'neutral'">{{ localizedStatus(value ? 'Active' : 'Inactive') }}</StatusBadge></template>
                  <template #cell-site="{ value }">{{ localizedCell(value) }}</template>
                  <template #cell-deviceType="{ value }">{{ localizedCell(value) }}</template>
                  <template #cell-connectionType="{ value }">{{ localizedCell(value) }}</template>
                  <template #cell-assignmentStatus="{ value }"><StatusBadge :status="badgeStatus(value)">{{ localizedStatus(value) }}</StatusBadge></template>
                  <template #cell-siteType="{ value }">{{ localizedCell(value) }}</template>
                  <template #cell-displayName="{ value }">{{ localizedCell(value) }}</template>
                  <template #cell-name="{ value }">{{ localizedCell(value) }}</template>
                  <template #cell-description="{ value }">{{ localizedCell(value) }}</template>
                  <template #cell-statusAtAsOf="{ value }"><StatusBadge :status="badgeStatus(value)">{{ localizedStatus(value) }}</StatusBadge></template>
                  <template #cell-address="{ value }"><bdi dir="auto">{{ localizedCell(value) }}</bdi></template>
                  <template #cell-hostname="{ value }"><bdi dir="ltr">{{ value }}</bdi></template>
                  <template #cell-prefix="{ value }"><bdi dir="ltr">{{ value }}</bdi></template>
                  <template #cell-macAddress="{ value }"><bdi dir="ltr">{{ value }}</bdi></template>
                  <template #cell-endpoints="{ value }"><bdi dir="ltr">{{ value }}</bdi></template>
                </DataTable>
              </div>
            </UiCard>
            <p class="preview-field-note">{{ copy.reportDescription }}</p>
          </section>
        </template>

        <template v-else-if="pageKey === 'sessions'">
          <section class="preview-session-page">
            <p class="preview-field-note">{{ copy.sessionsDescription }}</p>
            <div class="preview-session-list">
              <UiCard v-for="session in previewSessions" :key="session.id" class="preview-session-card" :class="{ 'is-current': session.isCurrent }">
                <div class="preview-session-heading">
                  <div>
                    <h2>{{ session.isCurrent ? copy.currentSession : copy.otherSession }}</h2>
                    <p class="preview-record-id">{{ session.id }}</p>
                  </div>
                  <StatusBadge :status="session.isCurrent ? 'success' : 'neutral'">{{ session.isCurrent ? localizedStatus('Current') : localizedStatus('Active') }}</StatusBadge>
                </div>
                <dl class="preview-session-details">
                  <div><dt>{{ copy.sessionCreated }}</dt><dd><time>{{ session.createdAt }}</time></dd></div>
                  <div><dt>{{ copy.sessionLastActivity }}</dt><dd><time>{{ session.lastSeenAt }}</time></dd></div>
                  <div><dt>{{ copy.sessionExpires }}</dt><dd><time>{{ session.expiresAt }}</time></dd></div>
                </dl>
                <BaseButton v-if="!session.isCurrent && isAdmin" variant="secondary" :disabled="true">{{ copy.sessionAction }}</BaseButton>
              </UiCard>
            </div>
          </section>
        </template>

        <template v-else-if="pageKey === 'usersRoles'">
          <section class="preview-page-panel">
            <p class="preview-field-note">{{ copy.usersDescription }}</p>
            <div class="preview-table-scroll">
              <DataTable :columns="previewUsersColumns" :rows="previewUsers" row-key="id">
                <template #cell-status="{ value }"><StatusBadge :status="badgeStatus(value)">{{ localizedStatus(value) }}</StatusBadge></template>
                <template #cell-roleCode="{ value }">{{ localizedRole(value) }}</template>
                <template #cell-displayName="{ value }">{{ localizedCell(value) }}</template>
                <template #cell-email="{ value }"><bdi dir="ltr">{{ value }}</bdi></template>
                <template #cell-previewAction><BaseButton variant="secondary" :disabled="true">{{ copy.edit }}</BaseButton></template>
              </DataTable>
            </div>
          </section>
        </template>

        <template v-else-if="pageKey === 'auditLogs'">
          <section class="preview-page-panel">
            <p class="preview-field-note">{{ copy.auditDescription }}</p>
            <BaseInput id="preview-audit-search" v-model="inventorySearch" :label="copy.search" :placeholder="copy.searchPlaceholder" />
            <div class="preview-table-scroll">
              <DataTable :columns="previewAuditColumns" :rows="filteredAuditLogs" row-key="id">
                <template #cell-action="{ value }">{{ localizedCell(value) }}</template>
                <template #cell-resourceType="{ value }">{{ localizedCell(value) }}</template>
                <template #cell-summary="{ value }">{{ localizedCell(value) }}</template>
                <template #cell-actorLabel="{ value }"><bdi dir="ltr">{{ value }}</bdi></template>
              </DataTable>
            </div>
          </section>
        </template>

        <template v-else-if="dataKeyByPage[pageKey]">
          <div class="preview-table-heading">
            <div>
              <h2>{{ title }}</h2>
              <p>{{ filteredActiveRows.length }} {{ copy.mockRecordCount }}</p>
            </div>
            <BaseInput id="preview-search" v-model="inventorySearch" :label="copy.search" :placeholder="copy.searchPlaceholder" />
          </div>
          <div class="preview-table-scroll">
          <DataTable :columns="tableColumns" :rows="filteredActiveRows" row-key="id">
            <template #cell-status="{ value }">
              <StatusBadge :status="badgeStatus(value)">{{ localizedStatus(value) }}</StatusBadge>
            </template>
            <template #cell-verification="{ value }">
              <StatusBadge :status="badgeStatus(value)">{{ localizedStatus(value) }}</StatusBadge>
            </template>
            <template #cell-state="{ value }">
              <StatusBadge :status="badgeStatus(value)">{{ localizedStatus(value) }}</StatusBadge>
            </template>
            <template #cell-type="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-name="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-siteType="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-displayName="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-deviceType="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-vlan="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-site="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-location="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-capacity="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-item="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-scope="{ value }">{{ localizedCell(value) }}</template>
            <template #cell-device="{ row, value }">
              <strong>{{ value }}</strong><small class="preview-record-id">{{ row.id }}</small>
            </template>
            <template #cell-rack="{ row, value }">
              <strong>{{ value }}</strong><small class="preview-record-id">{{ row.id }}</small>
            </template>
            <template #cell-previewAction>
              <BaseButton variant="secondary">{{ copy.edit }}</BaseButton>
            </template>
          </DataTable>
          </div>
          <div class="preview-table-footer">
            <span>{{ copy.pageActionHint }}</span>
            <PaginationControls
              :pagination="{ limit: 10, total: filteredActiveRows.length }"
              :offset="paginationOffset"
              :item-count="filteredActiveRows.length"
              @previous="paginationOffset = Math.max(0, paginationOffset - 10)"
              @next="paginationOffset += 10"
            />
          </div>
        </template>

        <template v-else-if="pageKey === 'components'">
          <section class="preview-component-grid">
            <UiCard>
              <h2 class="preview-section-title">{{ copy.stateTitle }}</h2>
              <div class="preview-button-row">
                <BaseButton variant="secondary" @click="showState('empty')">{{ copy.emptyButton }}</BaseButton>
                <BaseButton variant="secondary" @click="showState('error')">{{ copy.errorButton }}</BaseButton>
                <BaseButton variant="secondary" @click="showState('loading')">{{ copy.loadingButton }}</BaseButton>
              </div>
              <EmptyState v-if="statePreview === 'empty'" :title="copy.emptyTitle" :description="copy.emptyDescription" />
              <ErrorState v-else-if="statePreview === 'error'" :title="copy.errorTitle" :description="copy.errorDescription" />
              <LoadingState v-else-if="statePreview === 'loading'" :label="copy.loading" />
              <div v-else class="preview-demo-placeholder">{{ copy.pageActionHint }}</div>
            </UiCard>
            <UiCard>
              <h2 class="preview-section-title">{{ copy.controls }}</h2>
              <div class="preview-demo-fields">
                <BaseInput id="demo-device-name" :label="copy.deviceName" :placeholder="copy.devicePlaceholder" />
                <BaseSelect id="demo-device-type" :label="copy.deviceType" :options="previewTypes" />
              </div>
              <div v-if="isAdmin" class="preview-button-row">
                <BaseButton>{{ copy.create }}</BaseButton>
                <BaseButton variant="secondary">{{ copy.cancel }}</BaseButton>
                <BaseButton variant="danger">{{ copy.deleteMock }}</BaseButton>
              </div>
              <p v-else class="preview-field-note">{{ copy.viewerNotice }}</p>
              <div class="preview-badge-row">
                <StatusBadge status="success">{{ localizedStatus('Verified') }}</StatusBadge>
                <StatusBadge status="warning">{{ localizedStatus('Unverified') }}</StatusBadge>
                <StatusBadge status="danger">{{ localizedStatus('Down') }}</StatusBadge>
                <StatusBadge status="info">{{ copy.technical }}</StatusBadge>
                <StatusBadge status="neutral">{{ localizedStatus('Inactive') }}</StatusBadge>
              </div>
              <p class="preview-demo-note">{{ copy.pageActionHint }}</p>
            </UiCard>
            <UiCard>
              <h2 class="preview-section-title">{{ copy.formAndPagination }}</h2>
              <p class="preview-field-note">{{ copy.formReviewHint }}</p>
              <form v-if="isAdmin" class="preview-demo-form" @submit.prevent>
                <BaseInput id="modal-demo-name" v-model="formName" :label="copy.deviceName" :placeholder="copy.devicePlaceholder" />
                <BaseSelect id="modal-demo-type" :label="copy.deviceType" :options="previewTypes" />
                <div class="preview-button-row">
                  <BaseButton type="button" @click="modalOpen = true">{{ copy.openModal }}</BaseButton>
                  <BaseButton variant="secondary" :disabled="true">{{ copy.disabled }}</BaseButton>
                </div>
              </form>
              <p v-else class="preview-field-note">{{ copy.viewerNotice }}</p>
              <PaginationControls :pagination="{ limit: 10, total: 26 }" :offset="paginationOffset" :item-count="10" @previous="paginationOffset = Math.max(0, paginationOffset - 10)" @next="paginationOffset += 10" />
            </UiCard>
            <UiCard>
              <h2 class="preview-section-title">{{ copy.formControls }}</h2>
              <div class="preview-demo-fields">
                <BaseInput id="demo-invalid-input" :label="copy.invalidField" :error="copy.invalidMessage" />
                <BaseSelect id="demo-site-select" :label="copy.site" :options="localizedSites" />
              </div>
              <div class="preview-demo-placeholder">{{ copy.cardNote }}</div>
            </UiCard>
          </section>
        </template>

        <template v-else>
          <section class="preview-component-grid">
            <UiCard>
              <h2 class="preview-section-title">{{ title }}</h2>
              <p class="preview-field-note">{{ copy.pageActionHint }}</p>
              <DataTable :columns="genericColumns" :rows="genericRows" row-key="id" />
            </UiCard>
            <UiCard>
              <h2 class="preview-section-title">{{ copy.stateTitle }}</h2>
              <StatusBadge :status="role === 'admin' ? 'info' : 'neutral'">{{ role === 'admin' ? copy.roleLabels.admin : copy.viewOnly }}</StatusBadge>
            </UiCard>
          </section>
        </template>

        <footer class="preview-content-footer">
          <span>{{ copy.mock }}</span>
          <span>{{ copy.pageActionHint }}</span>
        </footer>
    </div>
  </ManagementShell>

    <ModalDialog :open="modalOpen" :title="copy.modalTitle" @close="modalOpen = false">
      <form class="preview-modal-form" @submit.prevent="modalOpen = false">
        <BaseInput id="preview-modal-device" v-model="formName" :label="copy.deviceName" :placeholder="copy.devicePlaceholder" />
        <BaseSelect id="preview-modal-type" :label="copy.deviceType" :options="previewTypes" />
        <p class="preview-field-note">{{ copy.pageActionHint }}</p>
      </form>
      <template #footer>
        <div class="preview-modal-actions">
          <BaseButton variant="secondary" @click="modalOpen = false">{{ copy.cancel }}</BaseButton>
          <BaseButton @click="modalOpen = false">{{ copy.save }}</BaseButton>
        </div>
      </template>
    </ModalDialog>
</template>
