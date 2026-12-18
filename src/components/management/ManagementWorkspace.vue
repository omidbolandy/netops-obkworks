<script setup>
import { computed, inject, onBeforeUnmount, ref, watch } from 'vue'
import {
  Cable,
  EthernetPort,
  Globe,
  MapPin,
  Network,
  Router,
  Server,
  Tags,
} from '@lucide/vue'
import { managementApi } from '../../api/management.js'
import { t } from '../../i18n'
import { useAuthStore } from '../../stores/auth.js'
import { useLanguageStore } from '../../stores/language.js'
import {
  auditActions,
  inventoryResources,
  relations,
  reports,
} from '../../management/featureConfig.js'
import {
  formatDashboardMetric,
  formatDashboardTimestamp,
  formatIsoTimestamp,
  getDashboardMetricGroups,
} from '../../management/dashboardMetrics.js'
import {
  buildFormPayload,
  buildInventoryListParams,
  getPageFailureRollbackOffset,
  getValidPageOffset,
  getPaginationState,
  filterRelationRows,
  filterCreateRelationRows,
  getActivePhysicalConnectionInterfaceIds,
  filterConnectionInterfaceOptions,
  canCreateConnectionWithOptions,
  canManageConnectionActions,
  filterCreatePrefixParentRows,
  filterCreateRackRows,
  filterCreatePlacementDeviceRows,
  filterCreateVlanRowsForInterface,
  canCreateNetworkPrefixWithOptions,
  canCreateRackPlacementWithOptions,
  canCreateVlanWithOptions,
  canCreateVlanMembershipWithOptions,
  canShowNetworkPrefixActions,
  getPrefixDisplayValue,
  canShowRackPlacementEndAction,
  getActiveAssignedIpAddressIds,
  filterUnassignedIpAddressOptions,
  canCreateIpAddressAssignment,
  canReleaseIpAddressAssignment,
  isCreateParentRelation,
  getDeviceTypeCreateState,
  isResourceWritable,
  getRoleScopedFields,
  buildRecordPath,
  buildResourcePath,
  getMembershipOperationOutcome,
  getManagementErrorMessage,
  getManagementValidationPresentation,
  isTechnicalValueField,
  getAuditDetailFields,
  getRelationInvalidationKeys,
  getRelationLookupState,
  getWorkspaceViewState,
  isLatestRelationRequest,
  isCurrentRequest,
  nextRequestGeneration,
  validateFieldValue,
} from '../../management/viewLogic.js'
import { runSiteMutationWithRefresh } from '../../management/siteLookup.js'
import { canRevokeUserSessions } from '../../management/sessionLogic.js'
import BaseButton from '../shared/BaseButton.vue'
import BaseInput from '../shared/BaseInput.vue'
import BaseSelect from '../shared/BaseSelect.vue'
import DataTable from '../shared/DataTable.vue'
import EmptyState from '../shared/EmptyState.vue'
import ErrorState from '../shared/ErrorState.vue'
import LoadingState from '../shared/LoadingState.vue'
import ModalDialog from '../shared/ModalDialog.vue'
import PaginationControls from '../shared/PaginationControls.vue'

const props = defineProps({ pageKey: { type: String, required: true } })
const siteFilter = inject('management-site-filter', null)
const auth = useAuthStore()
const language = useLanguageStore()
const resourceKey = ref('')
const rows = ref([])
const loading = ref(false)
const error = ref(null)
const success = ref('')
const operationNotice = ref(null)
const membershipNotice = ref(null)
const siteRefreshError = ref(null)
const siteRefreshRetrying = ref(false)
const pagination = ref(null)
const itemCount = computed(() => rows.value.length)
const offset = ref(0)
const lastSuccessfulPage = ref({ contextKey: null, offset: 0 })
const reportKey = ref('sites')
const reportFilters = ref({})
const dashboardSiteId = ref('')
const dashboard = ref(null)
const relationsData = ref({})
const relationErrors = ref({})
const loadedRelations = ref(new Set())
const pendingRelations = ref(new Set())
const selectedRow = ref(null)
const modalOpen = ref(false)
const modalMode = ref('create')
const formValues = ref({})
const dirtyFields = ref(new Set())
const formError = ref(null)
const formFieldErrors = ref({})
const submitting = ref(false)
const submittingSelectionKey = ref(null)
const detailLoading = ref(false)
const detailError = ref(null)
const membershipPending = ref(false)
const failedMembershipOperation = ref(null)
const userOperationPending = ref(false)
const userOperationError = ref(null)
const failedUserOperationRow = ref(null)
const auditFilters = ref({})
const inventorySearch = ref('')
const inventorySearchPending = ref(false)
const pageSize = 50
let inventorySearchTimer = null

const routeResources = {
  sites: ['sites'],
  devices: ['devices'],
  interfaces: ['interfaces'],
  ipam: ['prefixes', 'addresses', 'assignments'],
  vlans: ['vlans', 'memberships'],
  racks: ['racks', 'placements'],
  connections: ['connections'],
}
const localizedEnumFields = new Set([
  'status', 'administrativeStatus', 'vlanMode', 'membershipMode', 'connectionType',
  'isActive', 'retirementStatus', 'addressFamily', 'assignmentStatus', 'placementStatus',
  'statusAtAsOf',
  'ended', 'sortOrder',
])
const resource = computed(() => inventoryResources[resourceKey.value] ?? null)
const selectedSiteId = computed(() => siteFilter?.selectedSiteId?.value ?? '')
const report = computed(() => reports.find((item) => item.key === reportKey.value) ?? reports[0])
const isDashboard = computed(() => props.pageKey === 'dashboard')
const isReports = computed(() => props.pageKey === 'reports')
const isDeviceTypes = computed(() => props.pageKey === 'deviceTypes')
const isDeviceCreate = computed(() => props.pageKey === 'devices'
  && resourceKey.value === 'devices'
  && modalMode.value === 'create')
const isConnectionCreate = computed(() => resourceKey.value === 'connections'
  && modalMode.value === 'create')
const isAssignmentCreate = computed(() => resourceKey.value === 'assignments'
  && modalMode.value === 'create')
const isPrefixCreate = computed(() => resourceKey.value === 'prefixes'
  && modalMode.value === 'create')
const isVlanCreate = computed(() => resourceKey.value === 'vlans'
  && modalMode.value === 'create')
const isMembershipCreate = computed(() => resourceKey.value === 'memberships'
  && modalMode.value === 'create')
const isPlacementCreate = computed(() => resourceKey.value === 'placements'
  && modalMode.value === 'create')
const isScopedCreate = computed(() =>
  isPrefixCreate.value || isVlanCreate.value || isMembershipCreate.value || isPlacementCreate.value)
const isUsers = computed(() => props.pageKey === 'usersRoles')
const isAudit = computed(() => props.pageKey === 'auditLogs')
const isNotFound = computed(() => props.pageKey === 'notFound')
const canAdminister = computed(() => auth.role === 'admin')
const canWriteResource = computed(() => isResourceWritable(auth.role, resource.value))
const destructiveTableActions = new Set(['deactivate', 'end', 'release', 'retire', 'removeMembership'])
const deviceTypeOptions = computed(() => relationOptions({ relation: 'deviceTypes' }))
const deviceTypeCreateState = computed(() => getDeviceTypeCreateState({
  pending: pendingRelations.value.has('deviceTypes'),
  loaded: loadedRelations.value.has('deviceTypes'),
  error: relationErrors.value.deviceTypes,
  activeOptions: deviceTypeOptions.value,
  selectedId: formValues.value.deviceTypeId,
}))
const connectionCreateReady = computed(() => loadedRelations.value.has('interfaces')
  && loadedRelations.value.has('connections')
  && !pendingRelations.value.has('interfaces')
  && !pendingRelations.value.has('connections')
  && !relationErrors.value.interfaces
  && !relationErrors.value.connections)
const claimedConnectionInterfaceIds = computed(() =>
  getActivePhysicalConnectionInterfaceIds(relationsData.value.connections ?? []))
const availableConnectionInterfaceOptions = computed(() =>
  filterConnectionInterfaceOptions(relationOptions({ relation: 'interfaces' }), {
    claimedInterfaceIds: claimedConnectionInterfaceIds.value,
  }))
const canSubmitConnectionCreate = computed(() => canCreateConnectionWithOptions({
  interfaceAId: formValues.value.interfaceAId,
  interfaceBId: formValues.value.interfaceBId,
  availableInterfaceIds: availableConnectionInterfaceOptions.value.map(({ value }) => value),
  lookupsReady: connectionCreateReady.value,
}))
const activeAssignedIpAddressIds = computed(() =>
  getActiveAssignedIpAddressIds(relationsData.value.addresses ?? []))
const assignmentAddressOptions = computed(() => filterUnassignedIpAddressOptions(
  relationOptions({ relation: 'addresses' }),
  activeAssignedIpAddressIds.value,
))
const assignmentAddressLookupReady = computed(() => loadedRelations.value.has('addresses')
  && !pendingRelations.value.has('addresses')
  && !relationErrors.value.addresses
  && activeAssignedIpAddressIds.value instanceof Set)
const canSubmitAssignmentCreate = computed(() => canCreateIpAddressAssignment({
  interfaceId: formValues.value.interfaceId,
  ipAddressId: formValues.value.ipAddressId,
  availableIpAddressIds: assignmentAddressOptions.value.map(({ value }) => value),
  lookupReady: assignmentAddressLookupReady.value,
}))
const prefixCreateLookupsReady = computed(() => areRelationsReady(['sites', 'prefixes']))
const activeSiteOptions = computed(() =>
  relationOptions({ relation: 'sites' }, { createResourceKey: resourceKey.value }))
const eligiblePrefixParentRows = computed(() => filterCreatePrefixParentRows(
  relationsData.value.prefixes ?? [],
  formValues.value.siteId,
))
const eligiblePrefixParentIds = computed(() =>
  eligiblePrefixParentRows.value.map(({ id }) => id))
const prefixParentOptions = computed(() => {
  const allowedIds = new Set(eligiblePrefixParentIds.value)
  return relationOptions({ relation: 'prefixes' })
    .filter(({ value }) => allowedIds.has(value))
})
const canSubmitPrefixCreate = computed(() => canCreateNetworkPrefixWithOptions({
  siteId: formValues.value.siteId,
  parentPrefixId: formValues.value.parentPrefixId,
  activeSiteIds: activeSiteOptions.value.map(({ value }) => value),
  eligibleParentPrefixIds: eligiblePrefixParentIds.value,
  lookupsReady: prefixCreateLookupsReady.value,
}))
const vlanCreateLookupsReady = computed(() => areRelationsReady(['sites']))
const canSubmitVlanCreate = computed(() => canCreateVlanWithOptions({
  siteId: formValues.value.siteId,
  activeSiteIds: activeSiteOptions.value.map(({ value }) => value),
  lookupsReady: vlanCreateLookupsReady.value,
}))
const membershipCreateLookupsReady = computed(() => areRelationsReady(['interfaces', 'vlans']))
const selectedMembershipInterface = computed(() =>
  (relationsData.value.interfaces ?? [])
    .find(({ id }) => id === formValues.value.interfaceId) ?? null)
const eligibleMembershipVlanRows = computed(() => filterCreateVlanRowsForInterface(
  relationsData.value.vlans ?? [],
  selectedMembershipInterface.value,
))
const eligibleMembershipVlanIds = computed(() =>
  eligibleMembershipVlanRows.value.map(({ id }) => id))
const membershipVlanOptions = computed(() => {
  const allowedIds = new Set(eligibleMembershipVlanIds.value)
  return relationOptions({ relation: 'vlans' })
    .filter(({ value }) => allowedIds.has(value))
})
const canSubmitMembershipCreate = computed(() => canCreateVlanMembershipWithOptions({
  interfaceId: formValues.value.interfaceId,
  vlanId: formValues.value.vlanId,
  interfaces: relationsData.value.interfaces ?? [],
  eligibleVlanIds: eligibleMembershipVlanIds.value,
  lookupsReady: membershipCreateLookupsReady.value,
}))
const placementCreateLookupsReady = computed(() => areRelationsReady(['racks', 'devices']))
const selectedPlacementRack = computed(() =>
  (relationsData.value.racks ?? []).find(({ id }) => id === formValues.value.rackId) ?? null)
const selectedPlacementDevice = computed(() =>
  (relationsData.value.devices ?? []).find(({ id }) => id === formValues.value.deviceId) ?? null)
const eligiblePlacementRackIds = computed(() => new Set(filterCreateRackRows(
  relationsData.value.racks ?? [],
  selectedPlacementDevice.value,
).map(({ id }) => id)))
const eligiblePlacementDeviceIds = computed(() => new Set(filterCreatePlacementDeviceRows(
  relationsData.value.devices ?? [],
  selectedPlacementRack.value,
).map(({ id }) => id)))
const placementRackOptions = computed(() => relationOptions({ relation: 'racks' })
  .filter(({ value }) => eligiblePlacementRackIds.value.has(value)))
const placementDeviceOptions = computed(() => relationOptions({ relation: 'devices' })
  .filter(({ value }) => eligiblePlacementDeviceIds.value.has(value)))
const canSubmitPlacementCreate = computed(() => canCreateRackPlacementWithOptions({
  rackId: formValues.value.rackId,
  deviceId: formValues.value.deviceId,
  racks: relationsData.value.racks ?? [],
  devices: relationsData.value.devices ?? [],
  lookupsReady: placementCreateLookupsReady.value,
}))
const createParentField = computed(() => modalMode.value === 'create'
  ? formFields.value.find((field) => isCreateParentRelation(resourceKey.value, field.relation))
  : null)
const canSubmitForm = computed(() => {
  if (isConnectionCreate.value) return canSubmitConnectionCreate.value
  if (isAssignmentCreate.value) return canSubmitAssignmentCreate.value
  if (isPrefixCreate.value) return canSubmitPrefixCreate.value
  if (isVlanCreate.value) return canSubmitVlanCreate.value
  if (isMembershipCreate.value) return canSubmitMembershipCreate.value
  if (isPlacementCreate.value) return canSubmitPlacementCreate.value
  if (isDeviceCreate.value && !deviceTypeCreateState.value.canSubmit) return false
  if (!createParentField.value) return true
  return formRelationOptions(createParentField.value)
    .some(({ value }) => value === formValues.value[createParentField.value.key])
})
const columns = computed(() => {
  const keys = isReports.value ? report.value.columns : resource.value?.columns ?? []
  return keys.map((key) => ({ key, label: t(`management.fields.${key}`) }))
})
const formFields = computed(() => {
  if (isUsers.value) {
    if (modalMode.value === 'create') {
      return [
        { key: 'email', type: 'text', required: true, validation: 'email' },
        { key: 'displayName', type: 'text', required: true },
        { key: 'roleCode', type: 'choice', options: ['admin', 'network-engineer', 'viewer'], required: true },
        { key: 'password', type: 'password', required: true },
      ]
    }
    if (modalMode.value === 'profile') return [{ key: 'displayName', type: 'text', required: true }]
    if (modalMode.value === 'role') {
      return [{ key: 'roleCode', type: 'choice', options: ['admin', 'network-engineer', 'viewer'], required: true }]
    }
    if (modalMode.value === 'password') return [{ key: 'newPassword', type: 'password', required: true }]
    return []
  }
  if (modalMode.value === 'create') return resource.value?.create ?? []
  if (modalMode.value === 'edit') return resource.value?.update ?? []
  if (modalMode.value === 'action') {
    const action = resource.value?.actions?.find((item) => item.key === selectedAction.value)
    if (action?.key === 'status') return getRoleScopedFields(resource.value.actionFields, auth.role)
    if (action?.key === 'replace') return resource.value.actionFields
    return []
  }
  return []
})
const selectedAction = ref('')
const modalTitle = computed(() => {
  if (modalMode.value === 'detail') return t('management.details')
  if (modalMode.value === 'create') return t('management.create')
  if (modalMode.value === 'edit' || modalMode.value === 'profile') return t('management.edit')
  if (modalMode.value === 'role') return t('management.changeRole')
  if (modalMode.value === 'password') return t('management.resetPassword')
  const action = resource.value?.actions?.find((item) => item.key === selectedAction.value)
  return action ? t(`management.actions.${action.titleKey}`) : t('management.action')
})
const tableRows = computed(() => rows.value)
const tableEmptyText = computed(() => t('management.empty'))
const viewState = computed(() => getWorkspaceViewState({
  loading: loading.value,
  error: error.value,
  items: isDashboard.value ? dashboardMetrics.value : rows.value,
}))
const reportFilterFields = computed(() => [
  ...report.value.filters,
  { key: 'sortBy', type: 'choice', options: report.value.sort, required: false },
  { key: 'sortOrder', type: 'choice', options: ['asc', 'desc'], required: false },
])
const auditFilterFields = [
  { key: 'action', type: 'choice', required: false, options: [
    ...auditActions,
  ] },
  { key: 'actorUserId', type: 'uuid', required: false },
  { key: 'targetUserId', type: 'uuid', required: false },
  { key: 'from', type: 'timestamp', required: false, validation: 'auditTimestamp' },
  { key: 'to', type: 'timestamp', required: false, validation: 'auditTimestamp' },
]
let dataRequestId = 0
let detailRequestId = 0
const relationRequestIds = new Map()
const relationRequestSelectionKeys = new Map()

function routeResourceKey(pageKey) {
  return ({
    sites: 'sites', deviceTypes: 'deviceTypes', devices: 'devices', interfaces: 'interfaces',
    ipam: 'prefixes', vlans: 'vlans', racks: 'racks', connections: 'connections',
  })[pageKey] ?? ''
}

function relationOptions(field, { createResourceKey = null } = {}) {
  if (!field.relation) return []
  const config = relations[field.relation]
  const rows = filterCreateRelationRows(
    createResourceKey,
    field.relation,
    filterRelationRows(field.relation, relationsData.value[field.relation] ?? []),
  )
  return rows.map((row) => ({
    value: row.id,
    label: config.label(row) || t('management.relatedRecord'),
  }))
}

function areRelationsReady(names) {
  return names.every((name) => loadedRelations.value.has(name)
    && !pendingRelations.value.has(name)
    && !relationErrors.value[name]
    && Array.isArray(relationsData.value[name]))
}

function scopedCreateRelationNames() {
  if (isPrefixCreate.value) return ['sites', 'prefixes']
  if (isVlanCreate.value) return ['sites']
  if (isMembershipCreate.value) return ['interfaces', 'vlans']
  if (isPlacementCreate.value) return ['racks', 'devices']
  return []
}

function isScopedCreateRelationField(field) {
  if (!isScopedCreate.value || !field.relation) return false
  if ((isPrefixCreate.value || isVlanCreate.value)
    && field.key === 'siteId' && field.relation === 'sites') return true
  if (isPrefixCreate.value && field.key === 'parentPrefixId' && field.relation === 'prefixes') {
    return true
  }
  if (isMembershipCreate.value
    && ((field.key === 'interfaceId' && field.relation === 'interfaces')
      || (field.key === 'vlanId' && field.relation === 'vlans'))) return true
  if (isPlacementCreate.value
    && ((field.key === 'rackId' && field.relation === 'racks')
      || (field.key === 'deviceId' && field.relation === 'devices'))) return true
  return false
}

function scopedCreateRelationOptions(field) {
  if ((isPrefixCreate.value || isVlanCreate.value)
    && field.key === 'siteId' && field.relation === 'sites') {
    return activeSiteOptions.value
  }
  if (isPrefixCreate.value && field.key === 'parentPrefixId') {
    return prefixParentOptions.value
  }
  if (isMembershipCreate.value && field.key === 'interfaceId') {
    return relationOptions(field)
  }
  if (isMembershipCreate.value && field.key === 'vlanId') {
    return membershipVlanOptions.value
  }
  if (isPlacementCreate.value && field.key === 'rackId') return placementRackOptions.value
  if (isPlacementCreate.value && field.key === 'deviceId') return placementDeviceOptions.value
  return []
}

function scopedCreateRelationMessage(field) {
  const stateName = field.relation
  if (pendingRelations.value.has(stateName)) return t('management.relationLoading')
  if (!loadedRelations.value.has(stateName) || relationErrors.value[stateName]) {
    return t('management.createRelationLoadFailed')
  }
  if (field.relation === 'sites') return t('management.noActiveSitesForResource')
  if (field.key === 'vlanId' && !formValues.value.interfaceId) {
    return t('management.selectInterfaceFirst')
  }
  if (field.key === 'vlanId') return t('management.noVlansForInterfaceSite')
  if (field.relation === 'racks' || field.relation === 'devices') {
    return t('management.noEligiblePlacementOptions')
  }
  return t('management.noEligibleRelation')
}

async function retryScopedCreateRelations() {
  const names = scopedCreateRelationNames()
  invalidateRelationCaches(names)
  await loadRelations(names.map((relation) => ({ relation })), currentSelectionKey())
  if (areRelationsReady(names)) formError.value = null
}

function canRetryScopedCreateRelations() {
  return scopedCreateRelationNames().some((name) => canRetryRelation({ relation: name }))
}

function isCreateParentRelationField(field) {
  return modalMode.value === 'create'
    && isCreateParentRelation(resourceKey.value, field.relation)
}

function formRelationOptions(field) {
  return relationOptions(field, {
    createResourceKey: isCreateParentRelationField(field) ? resourceKey.value : null,
  })
}

function isConnectionInterfaceField(field) {
  return isConnectionCreate.value
    && field.relation === 'interfaces'
    && ['interfaceAId', 'interfaceBId'].includes(field.key)
}

function connectionInterfaceOptions(field) {
  const otherField = field.key === 'interfaceAId' ? 'interfaceBId' : 'interfaceAId'
  return filterConnectionInterfaceOptions(relationOptions(field), {
    claimedInterfaceIds: claimedConnectionInterfaceIds.value,
    otherInterfaceId: formValues.value[otherField],
  })
}

function isAssignmentAddressField(field) {
  return isAssignmentCreate.value && field.key === 'ipAddressId' && field.relation === 'addresses'
}

function assignmentAddressMessage() {
  if (pendingRelations.value.has('addresses')) return t('management.relationLoading')
  if (!assignmentAddressLookupReady.value) return t('management.ipAssignmentLookupFailed')
  return t('management.noUnassignedIpAddresses')
}

async function retryAssignmentAddressLookup() {
  invalidateRelationCaches(['addresses'])
  await loadRelations([{ relation: 'addresses' }], currentSelectionKey())
  if (assignmentAddressLookupReady.value) formError.value = null
}

function connectionCreateMessage(field) {
  if (pendingRelations.value.has('interfaces') || pendingRelations.value.has('connections')) {
    return t('management.relationLoading')
  }
  if (relationErrors.value.interfaces || relationErrors.value.connections) {
    return t('management.connectionLookupFailed')
  }
  if (!connectionInterfaceOptions(field).length) return t('management.noConnectionInterfaces')
  return t('management.connectionSelectionInvalid')
}

async function retryConnectionRelations() {
  invalidateRelationCaches(['interfaces', 'connections'])
  await loadRelations([{ relation: 'interfaces' }, { relation: 'connections' }])
  if (!relationErrors.value.interfaces && !relationErrors.value.connections) {
    formError.value = null
  }
}

function createParentRelationMessage(field) {
  const options = formRelationOptions(field)
  const state = getRelationLookupState({
    pending: pendingRelations.value.has(field.relation),
    loaded: loadedRelations.value.has(field.relation),
    error: relationErrors.value[field.relation],
    itemCount: options.length,
  })
  if (state === 'loading') return t('management.relationLoading')
  if (state === 'empty') {
    return t(field.relation === 'sites'
      ? 'management.noActiveSites'
      : 'management.noActiveDevices')
  }
  return t('management.createRelationLoadFailed')
}

function relationStatusMessage(field) {
  const name = field.relation
  const cause = relationErrors.value[name]
  const state = getRelationLookupState({
    pending: pendingRelations.value.has(name),
    loaded: loadedRelations.value.has(name),
    error: cause,
    itemCount: relationsData.value[name]?.length ?? 0,
  })
  if (state === 'error') {
    if (cause.status === 401 || cause.status === 403) return showError(cause)
    const messageKey = cause.status >= 500
      ? 'management.relationServerError'
      : cause.status === null && cause.code === 'API_ERROR'
        ? 'management.relationNetworkError'
        : 'management.relationLoadFailed'
    return `${t(messageKey)} ${showError(cause)}`
  }
  if (state === 'loading') return t('management.relationLoading')
  if (state === 'unavailable') return t('management.relationUnavailable')
  if (state === 'empty') return t('management.relationEmpty')
  return ''
}

function canRetryRelation(field) {
  return ['error', 'unavailable'].includes(getRelationLookupState({
    pending: pendingRelations.value.has(field.relation),
    loaded: loadedRelations.value.has(field.relation),
    error: relationErrors.value[field.relation],
    itemCount: relationsData.value[field.relation]?.length ?? 0,
  }))
}

function isDeviceTypeCreateField(field) {
  return isDeviceCreate.value && field.key === 'deviceTypeId' && field.relation === 'deviceTypes'
}

function deviceTypeCreateMessage() {
  if (deviceTypeCreateState.value.state === 'loading') return t('management.relationLoading')
  if (deviceTypeCreateState.value.state === 'empty') return t('management.noActiveDeviceTypes')
  return t('management.deviceTypesLoadFailed')
}

function updateRelationSet(name, update) {
  const values = new Set(name.value)
  update(values)
  name.value = values
}

function invalidateRelationCaches(names) {
  for (const name of names) {
    nextRequestGeneration(relationRequestIds, name)
    relationRequestSelectionKeys.delete(name)
    updateRelationSet(loadedRelations, (values) => values.delete(name))
    updateRelationSet(pendingRelations, (values) => values.delete(name))
    const remainingData = { ...relationsData.value }
    delete remainingData[name]
    relationsData.value = remainingData
    const remainingErrors = { ...relationErrors.value }
    delete remainingErrors[name]
    relationErrors.value = remainingErrors
  }
}

function invalidateSiteRelationForRefresh() {
  nextRequestGeneration(relationRequestIds, 'sites')
  relationRequestSelectionKeys.delete('sites')
  updateRelationSet(loadedRelations, (values) => values.delete('sites'))
  updateRelationSet(pendingRelations, (values) => values.delete('sites'))
  const remainingData = { ...relationsData.value }
  delete remainingData.sites
  relationsData.value = remainingData
}

function syncSharedSiteRecords(records) {
  if (!Array.isArray(records)) return
  invalidateRelationCaches(['sites'])
  relationsData.value = { ...relationsData.value, sites: records }
  loadedRelations.value = new Set([...loadedRelations.value, 'sites'])
  const remainingErrors = { ...relationErrors.value }
  delete remainingErrors.sites
  relationErrors.value = remainingErrors
  if (props.pageKey === 'sites') siteRefreshError.value = null
}

watch(
  () => siteFilter?.siteLookupVersion?.value,
  () => syncSharedSiteRecords(siteFilter?.siteRecords?.value),
  { flush: 'sync' },
)

watch(
  () => siteFilter?.siteOptionsLoading?.value,
  (loading) => {
    if (!loading) return
    invalidateSiteRelationForRefresh()
  },
  { flush: 'sync' },
)

watch(
  () => siteFilter?.siteOptionsError?.value,
  (cause) => {
    if (!cause) return
    updateRelationSet(pendingRelations, (values) => values.delete('sites'))
    relationErrors.value = { ...relationErrors.value, sites: cause }
  },
  { flush: 'sync' },
)

async function retryRelation(field) {
  if (!canRetryRelation(field)) return
  invalidateRelationCaches([field.relation])
  await loadRelations([field], currentSelectionKey(), {
    forceSiteLookup: field.relation === 'sites',
  })
}

async function retrySiteLookupRefresh() {
  if (siteRefreshRetrying.value || !siteFilter?.refreshSites) return
  siteRefreshRetrying.value = true
  try {
    await siteFilter.refreshSites()
  } catch (cause) {
    siteRefreshError.value = cause
  } finally {
    siteRefreshRetrying.value = false
  }
}

function createFieldOptions(field) {
  return (field.options ?? []).map((value) => ({
    value,
    label: field.key === 'roleCode'
      ? t(`roles.${value === 'network-engineer' ? 'networkEngineer' : value}`)
      : localizedValue(value, field.key),
  }))
}

function localizedValue(value, fieldKey) {
  if (typeof value !== 'string' || !localizedEnumFields.has(fieldKey)) return value
  const key = `management.values.${value}`
  const translated = t(key)
  return translated === key ? value : translated
}

function setValue(key, value) {
  formValues.value[key] = value
  if (formFieldErrors.value[key]) {
    const nextErrors = { ...formFieldErrors.value }
    delete nextErrors[key]
    formFieldErrors.value = nextErrors
  }
  if (isMembershipCreate.value && key === 'interfaceId'
    && formValues.value.vlanId
    && !eligibleMembershipVlanIds.value.includes(formValues.value.vlanId)) {
    formValues.value.vlanId = ''
  }
  if (isPlacementCreate.value && ['rackId', 'deviceId'].includes(key)) {
    const otherKey = key === 'rackId' ? 'deviceId' : 'rackId'
    if (formValues.value[otherKey] && !canCreateRackPlacementWithOptions({
      rackId: key === 'rackId' ? value : formValues.value.rackId,
      deviceId: key === 'deviceId' ? value : formValues.value.deviceId,
      racks: relationsData.value.racks ?? [],
      devices: relationsData.value.devices ?? [],
      lookupsReady: placementCreateLookupsReady.value,
    })) {
      formValues.value[otherKey] = ''
    }
  }
  dirtyFields.value = new Set([...dirtyFields.value, key])
  if (isConnectionCreate.value || isScopedCreate.value) formError.value = null
}

function defaultValues(fields = []) {
  return Object.fromEntries(fields.map((field) => [field.key, '']))
}

function openCreate() {
  operationNotice.value = null
  modalMode.value = 'create'
  selectedRow.value = null
  formValues.value = defaultValues(isUsers.value ? formFields.value : resource.value?.create)
  dirtyFields.value = new Set()
  formError.value = null
  formFieldErrors.value = {}
  modalOpen.value = true
  if (resourceKey.value === 'connections') {
    void loadRelations([{ relation: 'interfaces' }, { relation: 'connections' }], currentSelectionKey())
  }
}

function openEdit(row) {
  operationNotice.value = null
  modalMode.value = isUsers.value ? 'profile' : 'edit'
  selectedRow.value = row
  const fields = isUsers.value ? formFields.value : resource.value?.update ?? []
  formValues.value = Object.fromEntries(fields.map((field) => [field.key, row[field.key] ?? '']))
  dirtyFields.value = new Set()
  formError.value = null
  formFieldErrors.value = {}
  modalOpen.value = true
}

function openUserAction(row, mode) {
  operationNotice.value = null
  modalMode.value = mode
  selectedRow.value = row
  formValues.value = defaultValues(mode === 'role' || mode === 'password' ? formFields.value : [])
  dirtyFields.value = new Set()
  formError.value = null
  formFieldErrors.value = {}
  modalOpen.value = true
}

function openResourceAction(row, action) {
  operationNotice.value = null
  selectedAction.value = action.key
  modalMode.value = 'action'
  selectedRow.value = row
  formValues.value = { ...action.body, ...defaultValues(
    action.key === 'status' || action.key === 'replace' ? resource.value.actionFields : [],
  ) }
  dirtyFields.value = new Set()
  formError.value = null
  formFieldErrors.value = {}
  modalOpen.value = true
}

function closeModal() {
  if (submitting.value) return
  modalOpen.value = false
  detailRequestId += 1
  detailLoading.value = false
}

function isUuidField(field) {
  return field.type === 'uuid'
}

function fieldControlType(field) {
  return field.type === 'number' ? 'number' : field.type === 'password' ? 'password' : 'text'
}

function apiPathFor(resourceConfig, row, suffix = '') {
  return buildResourcePath(resourceConfig, row, suffix)
}

function userPathFor(row, suffix = '') {
  return buildRecordPath('/users', row, suffix)
}

function auditPathFor(row) {
  return buildRecordPath('/audit-logs', row)
}

function currentPageContextKey() {
  return JSON.stringify({
    page: props.pageKey,
    resource: resourceKey.value,
    report: reportKey.value,
    reportFilters: reportFilters.value,
    auditFilters: auditFilters.value,
    inventorySearch: inventorySearch.value.trim(),
    siteId: resource.value?.siteFiltered ? selectedSiteId.value : '',
    dashboardSiteId: dashboardSiteId.value,
  })
}

function currentSelectionKey() {
  return JSON.stringify({
    page: props.pageKey,
    resource: resourceKey.value,
    report: reportKey.value,
    reportFilters: reportFilters.value,
    auditFilters: auditFilters.value,
    inventorySearch: inventorySearch.value.trim(),
    dashboardSiteId: dashboardSiteId.value,
    siteId: resource.value?.siteFiltered ? selectedSiteId.value : '',
    offset: offset.value,
  })
}

function isSelectionCurrent(key) {
  return key === currentSelectionKey()
}

async function loadRelations(
  fields,
  selectionKey = currentSelectionKey(),
  { forceSiteLookup = false } = {},
) {
  const needed = [...new Set(fields.map((field) => field.relation).filter(Boolean))]
  await Promise.all(needed.map(async (name) => {
    if (loadedRelations.value.has(name)) return
    if (pendingRelations.value.has(name)
      && relationRequestSelectionKeys.get(name) === selectionKey) return
    const requestId = nextRequestGeneration(relationRequestIds, name)
    relationRequestSelectionKeys.set(name, selectionKey)
    updateRelationSet(pendingRelations, (values) => values.add(name))
    try {
      const response = name === 'sites' && siteFilter?.loadSites
        ? {
          [relations[name].key]: await siteFilter.loadSites({ force: forceSiteLookup }),
        }
        : await managementApi.get(relations[name].path)
      if (!isLatestRelationRequest(requestId, relationRequestIds.get(name))
        || !isSelectionCurrent(selectionKey)) return
      const records = response[relations[name].key]
      if (!Array.isArray(records)) throw new Error('invalid-relation-response')
      relationsData.value = { ...relationsData.value, [name]: records }
      loadedRelations.value = new Set([...loadedRelations.value, name])
      const remainingErrors = { ...relationErrors.value }
      delete remainingErrors[name]
      relationErrors.value = remainingErrors
    } catch (cause) {
      if (isLatestRelationRequest(requestId, relationRequestIds.get(name))
        && isSelectionCurrent(selectionKey)) {
        relationErrors.value = { ...relationErrors.value, [name]: cause }
      }
    } finally {
      if (isLatestRelationRequest(requestId, relationRequestIds.get(name))) {
        updateRelationSet(pendingRelations, (values) => values.delete(name))
        relationRequestSelectionKeys.delete(name)
      }
    }
  }))
}

function queryValues(fields, values) {
  const params = {}
  for (const field of fields) {
    const value = values[field.key]
    if (value === '' || value === null || value === undefined) continue
    validateFieldValue(field, String(value))
    params[field.key] = field.type === 'number' ? Number(value) : value
  }
  return params
}

async function loadData({ resetOffset = false } = {}) {
  if (resetOffset) {
    offset.value = 0
    rows.value = []
    pagination.value = null
    lastSuccessfulPage.value = { contextKey: currentPageContextKey(), offset: 0 }
  }
  const requestId = ++dataRequestId
  const pageContextKey = currentPageContextKey()
  const requestedOffset = offset.value
  const selectionKey = currentSelectionKey()
  loading.value = true
  error.value = null
  try {
    if (isDashboard.value) {
      await loadRelations([{ relation: 'sites' }], selectionKey)
      if (!isCurrentRequest(requestId, dataRequestId, selectionKey, currentSelectionKey())) return
      const params = dashboardSiteId.value.trim() ? { siteId: dashboardSiteId.value.trim() } : undefined
      const response = await managementApi.get('/dashboard/summary', params)
      if (!isCurrentRequest(requestId, dataRequestId, selectionKey, currentSelectionKey())) return
      dashboard.value = response.data?.dashboard ?? null
    } else if (isReports.value) {
      await loadRelations(report.value.filters, selectionKey)
      if (!isCurrentRequest(requestId, dataRequestId, selectionKey, currentSelectionKey())) return
      const params = queryValues(reportFilterFields.value, reportFilters.value)
      params.limit = pageSize
      params.offset = offset.value
      const response = await managementApi.get(report.value.path, params)
      if (!isCurrentRequest(requestId, dataRequestId, selectionKey, currentSelectionKey())) return
      rows.value = response.data?.[report.value.collection] ?? []
      pagination.value = response.data?.pagination ?? null
      lastSuccessfulPage.value = { contextKey: pageContextKey, offset: requestedOffset }
    } else if (isUsers.value) {
      const response = await managementApi.get('/users', { limit: pageSize, offset: offset.value })
      if (!isCurrentRequest(requestId, dataRequestId, selectionKey, currentSelectionKey())) return
      rows.value = response.users ?? []
      pagination.value = response.pagination ?? null
      lastSuccessfulPage.value = { contextKey: pageContextKey, offset: requestedOffset }
    } else if (isAudit.value) {
      const params = queryValues(auditFilterFields, auditFilters.value)
      params.limit = pageSize
      params.offset = offset.value
      const response = await managementApi.get('/audit-logs', params)
      if (!isCurrentRequest(requestId, dataRequestId, selectionKey, currentSelectionKey())) return
      rows.value = response.auditLogs ?? []
      pagination.value = response.pagination ?? null
      lastSuccessfulPage.value = { contextKey: pageContextKey, offset: requestedOffset }
    } else if (resource.value) {
      const params = buildInventoryListParams(
        inventorySearch.value,
        pageSize,
        offset.value,
        resource.value.siteFiltered ? selectedSiteId.value : '',
      )
      const response = await managementApi.get(resource.value.path, params)
      if (!isCurrentRequest(requestId, dataRequestId, selectionKey, currentSelectionKey())) return
      rows.value = response[resource.value.key] ?? []
      pagination.value = response.pagination ?? null
      const total = Number(pagination.value?.total)
      const validOffset = getValidPageOffset(total, pageSize, requestedOffset)
      if (validOffset !== null && validOffset !== requestedOffset) {
        offset.value = validOffset
        await loadData()
        return
      }
      lastSuccessfulPage.value = { contextKey: pageContextKey, offset: requestedOffset }
      await loadRelations([
        ...(resource.value.create ?? []),
        ...(resource.value.actionFields ?? []),
      ], selectionKey)
    }
  } catch (cause) {
    if (isCurrentRequest(requestId, dataRequestId, selectionKey, currentSelectionKey())) {
      error.value = cause
      if (lastSuccessfulPage.value.contextKey === pageContextKey) {
        const rollbackOffset = getPageFailureRollbackOffset({
          requestKey: selectionKey,
          currentKey: currentSelectionKey(),
          lastSuccessfulOffset: lastSuccessfulPage.value.offset,
        })
        if (rollbackOffset !== null) offset.value = rollbackOffset
      }
    }
  } finally {
    if (requestId === dataRequestId) loading.value = false
  }
}

function showError(cause) {
  return getManagementErrorMessage(cause, t)
}

async function submitForm() {
  if (submitting.value || (!isScopedCreate.value && !canSubmitForm.value)) return
  submitting.value = true
  formError.value = null
  formFieldErrors.value = {}
  operationNotice.value = null
  const selectionKey = currentSelectionKey()
  submittingSelectionKey.value = selectionKey
  let mutationKey = null
  let siteMutationInvalidated = false
  try {
    if (isScopedCreate.value) {
      const relationNames = scopedCreateRelationNames()
      invalidateRelationCaches(relationNames)
      await loadRelations(relationNames.map((relation) => ({ relation })), selectionKey)
      if (!isSelectionCurrent(selectionKey)) return
      if (!areRelationsReady(relationNames)) {
        formError.value = t('management.createRelationLoadFailed')
        return
      }
      if (!canSubmitForm.value) {
        formError.value = t(isPlacementCreate.value
          ? 'management.rackPlacementSelectionInvalid'
          : 'management.relationSelectionInvalid')
        return
      }
    }
    if (isAssignmentCreate.value) {
      invalidateRelationCaches(['addresses'])
      await loadRelations([{ relation: 'addresses' }], selectionKey)
      if (!isSelectionCurrent(selectionKey)) return
      if (!assignmentAddressLookupReady.value) {
        formError.value = t('management.ipAssignmentLookupFailed')
        return
      }
      if (!canSubmitForm.value) {
        formError.value = t('management.ipAssignmentSelectionInvalid')
        return
      }
    }
    if (isConnectionCreate.value) {
      invalidateRelationCaches(['interfaces', 'connections'])
      await loadRelations([{ relation: 'interfaces' }, { relation: 'connections' }], selectionKey)
      if (!isSelectionCurrent(selectionKey)) return
      if (relationErrors.value.interfaces || relationErrors.value.connections) {
        formError.value = t('management.connectionLookupFailed')
        return
      }
      if (!canSubmitForm.value) {
        formError.value = t('management.connectionSelectionInvalid')
        return
      }
    }
    if (isUsers.value) {
      const fields = formFields.value
      const payload = buildFormPayload(fields, formValues.value, dirtyFields.value, {
        patch: modalMode.value !== 'create',
      })
      if (modalMode.value === 'create') await managementApi.post('/users', payload)
      else if (modalMode.value === 'profile') await managementApi.patch(userPathFor(selectedRow.value), payload)
      else if (modalMode.value === 'role') await managementApi.patch(userPathFor(selectedRow.value, 'role'), payload)
      else await managementApi.patch(userPathFor(selectedRow.value, 'password'), payload)
    } else {
      const config = resource.value
      const saveResource = async () => {
        if (modalMode.value === 'create') {
          mutationKey = `${resourceKey.value}:create`
          await managementApi.post(config.path, buildFormPayload(config.create, formValues.value))
        } else if (modalMode.value === 'edit') {
          mutationKey = `${resourceKey.value}:update`
          await managementApi.patch(
            apiPathFor(config, selectedRow.value),
            buildFormPayload(config.update, formValues.value, dirtyFields.value, { patch: true }),
          )
        } else if (modalMode.value === 'action') {
          const action = config.actions.find((item) => item.key === selectedAction.value)
          mutationKey = `${resourceKey.value}:${action.key}`
          const body = action.key === 'status'
            ? buildFormPayload(formFields.value, formValues.value, dirtyFields.value)
            : action.key === 'replace'
              ? buildFormPayload(formFields.value, formValues.value, dirtyFields.value)
              : action.body
          const path = apiPathFor(config, selectedRow.value, action.suffix)
          if (action.method === 'delete') await managementApi.delete(path, body)
          else await managementApi[action.method](path, body)
        }
      }
      if (resourceKey.value === 'sites') {
        const { refreshError } = await runSiteMutationWithRefresh(
          saveResource,
          () => {
            invalidateRelationCaches(getRelationInvalidationKeys(mutationKey))
            siteMutationInvalidated = true
          },
          () => siteFilter?.refreshSites?.(),
        )
        if (refreshError) siteRefreshError.value = refreshError
      } else await saveResource()
    }
    if (mutationKey && !siteMutationInvalidated) {
      invalidateRelationCaches(getRelationInvalidationKeys(mutationKey))
    }
    if (isSelectionCurrent(selectionKey)) {
      modalOpen.value = false
      success.value = t('management.saved')
    } else {
      operationNotice.value = { type: 'success', message: t('management.saved') }
    }
    await loadData()
  } catch (cause) {
    if (isSelectionCurrent(selectionKey)) {
      const validation = getManagementValidationPresentation(cause, formFields.value, t)
      if (validation) {
        formError.value = validation.summary || null
        formFieldErrors.value = validation.fieldErrors
      } else {
        formError.value = showError(cause)
      }
    }
    else operationNotice.value = { type: 'error', message: showError(cause) }
  } finally {
    submitting.value = false
    if (!isSelectionCurrent(selectionKey)) modalOpen.value = false
    submittingSelectionKey.value = null
  }
}

async function runUserOperation(row, mode) {
  if (userOperationPending.value) return
  selectedRow.value = row
  if (mode === 'profile' || mode === 'role' || mode === 'password') {
    openUserAction(row, mode)
    return
  }
  if (!canRevokeUserSessions(row.id, auth.userId)) return
  if (!window.confirm(`${t('management.confirmRevokeSessionsFor')} ${row.displayName || row.email}?`)) return
  const selectionKey = currentSelectionKey()
  userOperationPending.value = true
  userOperationError.value = null
  failedUserOperationRow.value = null
  operationNotice.value = null
  try {
    const response = await managementApi.post(userPathFor(row, 'revoke-sessions'), {})
    if (!Number.isSafeInteger(response?.revokedCount) || response.revokedCount < 0) {
      throw new Error('Session revocation response is invalid')
    }
    const count = response.revokedCount
    const message = count > 0
      ? `${count} ${t('management.userSessionsRevokedCount')}`
      : t('management.noUserSessionsToRevoke')
    if (isSelectionCurrent(selectionKey)) success.value = message
    else operationNotice.value = { type: 'success', message }
    await loadData()
  } catch (cause) {
    if (isSelectionCurrent(selectionKey)) {
      userOperationError.value = cause
      failedUserOperationRow.value = row
    } else operationNotice.value = { type: 'error', message: showError(cause) }
  } finally {
    userOperationPending.value = false
  }
}

async function retryUserOperation() {
  if (failedUserOperationRow.value) await runUserOperation(failedUserOperationRow.value, 'revoke')
}

function tableActionVariant(actionKey) {
  return destructiveTableActions.has(actionKey) ? 'danger' : 'neutral'
}

async function openDetails(row) {
  const requestId = ++detailRequestId
  const selectionKey = currentSelectionKey()
  detailError.value = null
  detailLoading.value = true
  selectedRow.value = row
  modalMode.value = 'detail'
  modalOpen.value = true
  try {
    let response
    if (isUsers.value) response = await managementApi.get(userPathFor(row))
    else if (isAudit.value) response = await managementApi.get(auditPathFor(row))
    else if (resource.value) response = await managementApi.get(apiPathFor(resource.value, row))
    if (!isCurrentRequest(requestId, detailRequestId, selectionKey, currentSelectionKey())
      || !modalOpen.value || modalMode.value !== 'detail') return
    selectedRow.value = response?.[isAudit.value ? 'auditLog' : isUsers.value ? 'user' : resource.value.entityKey] ?? row
  } catch (cause) {
    if (isCurrentRequest(requestId, detailRequestId, selectionKey, currentSelectionKey())
      && modalOpen.value && modalMode.value === 'detail') detailError.value = cause
  } finally {
    if (requestId === detailRequestId) detailLoading.value = false
  }
}

async function removeMembership(row, operation = null) {
  if (membershipPending.value) return
  if (!operation && !window.confirm(t('management.confirmRemoveMembership'))) return
  const membershipOperation = operation ?? {
    path: apiPathFor(resource.value, row),
    selectionKey: currentSelectionKey(),
  }
  membershipPending.value = true
  failedMembershipOperation.value = null
  membershipNotice.value = {
    type: 'pending',
    message: t('management.membershipRemoving'),
    detail: t('management.membershipContinuesAfterNavigation'),
  }
  try {
    await managementApi.delete(membershipOperation.path, {})
    invalidateRelationCaches(getRelationInvalidationKeys('memberships:remove'))
    const outcome = getMembershipOperationOutcome(
      isSelectionCurrent(membershipOperation.selectionKey),
      true,
    )
    membershipNotice.value = {
      type: outcome.noticeType,
      message: t('management.membershipRemoved'),
    }
    if (outcome.refreshOriginal) {
      await loadData()
    }
  } catch (cause) {
    const outcome = getMembershipOperationOutcome(
      isSelectionCurrent(membershipOperation.selectionKey),
      false,
    )
    failedMembershipOperation.value = membershipOperation
    membershipNotice.value = {
      type: outcome.noticeType,
      message: cause?.status === 401 || cause?.status === 403
        ? showError(cause)
        : t('management.membershipRemovalFailed'),
      action: 'retryMembership',
    }
  } finally {
    membershipPending.value = false
  }
}

async function retryMembershipRemoval() {
  if (failedMembershipOperation.value) {
    await removeMembership(null, failedMembershipOperation.value)
  }
}

async function changeResourceTab(key) {
  if (!submitting.value) closeModal()
  clearInventorySearchTimer()
  inventorySearch.value = ''
  resourceKey.value = key
  rows.value = []
  success.value = ''
  await loadData({ resetOffset: true })
}

async function changeReport(key) {
  reportKey.value = key
  reportFilters.value = {}
  success.value = ''
  await loadData({ resetOffset: true })
}

async function applyFilters() {
  await loadData({ resetOffset: true })
}

function clearInventorySearchTimer() {
  inventorySearchPending.value = false
  if (inventorySearchTimer !== null) {
    clearTimeout(inventorySearchTimer)
    inventorySearchTimer = null
  }
}

function updateInventorySearch(value) {
  inventorySearch.value = value
  offset.value = 0
  rows.value = []
  pagination.value = null
  error.value = null
  clearInventorySearchTimer()
  inventorySearchPending.value = true
  inventorySearchTimer = setTimeout(() => {
    inventorySearchTimer = null
    inventorySearchPending.value = false
    void loadData({ resetOffset: true })
  }, 300)
}

function submitInventorySearch() {
  clearInventorySearchTimer()
  void loadData({ resetOffset: true })
}

async function nextPage() {
  if (!getPaginationState(pagination.value, offset.value).hasNext) return
  offset.value += pageSize
  await loadData()
}

async function previousPage() {
  if (!getPaginationState(pagination.value, offset.value).hasPrevious) return
  offset.value = Math.max(0, offset.value - pageSize)
  await loadData()
}

function formatCell(value, fieldKey) {
  if (value === null || value === undefined || value === '') return '—'
  if (isDeviceTypes.value && fieldKey === 'isActive') {
    return t(`management.values.${value ? 'active' : 'inactive'}`)
  }
  if (typeof value === 'boolean') return value ? t('management.yes') : t('management.no')
  if (typeof value === 'object') return t('management.relatedRecord')
  if (fieldKey === 'roleCode' && ['admin', 'network-engineer', 'viewer'].includes(value)) {
    return t(`roles.${value === 'network-engineer' ? 'networkEngineer' : value}`)
  }
  if (typeof value === 'string') {
    return formatIsoTimestamp(value, language.locale) ?? localizedValue(value, fieldKey)
  }
  return String(value)
}

function tableValue(row, key) {
  if (row[key] !== undefined) {
    if (['site', 'deviceType', 'parentPrefix', 'prefix', 'rack', 'device', 'endpoints']
      .includes(key)) {
      return relationDetailValue(key, row[key])
    }
    if (key === 'membershipCounts' && row[key] && typeof row[key] === 'object') {
      return ['total', 'access', 'tagged', 'native']
        .filter((countKey) => row[key][countKey] !== undefined)
        .map((countKey) => `${t(`management.reportCounts.${countKey}`)}: ${
          formatDashboardMetric(row[key][countKey], language.locale)
        }`).join(' · ')
    }
    return row[key]
  }
  const nested = {
    interfaceName: row.interface?.name ?? row.networkInterface?.name,
    address: row.ipAddress?.address,
    vlanNumber: row.vlan?.vlanNumber,
    rackCode: row.rack?.code,
    deviceName: row.device?.name,
  }[key]
  if (nested !== undefined) return nested
  const relationForKey = {
    interfaceName: ['interfaces', row.interfaceId],
    address: ['addresses', row.ipAddressId],
    vlanNumber: ['vlans', row.vlanId],
    rackCode: ['racks', row.rackId],
    deviceName: ['devices', row.deviceId],
  }[key]
  if (relationForKey?.[1]) {
    const [name, id] = relationForKey
    const record = relationsData.value[name]?.find((item) => item.id === id)
    if (record) {
      if (key === 'interfaceName' || key === 'deviceName') return record.name
      if (key === 'address') return record.address
      if (key === 'vlanNumber') return record.vlanNumber
      if (key === 'rackCode') return record.code
    }
  }
  return undefined
}

const dashboardGroups = computed(() => getDashboardMetricGroups(dashboard.value))
const dashboardMetrics = computed(() =>
  dashboardGroups.value.flatMap(({ metrics }) => metrics))
const dashboardTimestamp = computed(() => {
  if (!dashboard.value?.generatedAt) return null
  return formatDashboardTimestamp(dashboard.value.generatedAt, language.locale)
})

function dashboardMetricIcon(key) {
  if (key.startsWith('sites')) return MapPin
  if (key.startsWith('devices')) return Router
  if (key.startsWith('interfaces')) return EthernetPort
  if (key.startsWith('ipAddresses') || key.startsWith('prefixes')) return Globe
  if (key.startsWith('vlans') || key.startsWith('memberships')) return Tags
  if (key.startsWith('racks') || key.startsWith('rack')) return Server
  if (key.startsWith('physicalConnections') || key.startsWith('logicalConnections')) return Cable
  return Network
}

function relationDetailValue(key, record) {
  if (!record) return undefined
  if (Array.isArray(record)) {
    if (key === 'endpoints') {
      return record.map((endpoint) => {
        const networkInterface = endpoint.interface
        const deviceName = endpoint.device?.name ?? networkInterface?.device?.name
        return [
          endpoint.endpointRole === 'A' ? t('management.endpointA')
            : endpoint.endpointRole === 'B' ? t('management.endpointB') : '',
          networkInterface?.name,
          deviceName ? `(${deviceName})` : '',
        ].filter(Boolean).join(' ')
      }).join(', ')
    }
    if (key === 'memberships') {
      return record.map((membership) => {
        const networkInterface = membership.interface
        return [
          networkInterface?.name,
          networkInterface?.device?.name ? `(${networkInterface.device.name})` : '',
          localizedValue(membership.membershipMode, 'membershipMode'),
        ].filter(Boolean).join(' ')
      }).join(', ')
    }
    return undefined
  }
  if (key === 'site') return [record.code, record.displayName].filter(Boolean).join(' · ')
  if (key === 'deviceType') return record.displayName || record.code
  if (key === 'parentPrefix' || key === 'networkPrefix') return record.prefix
  if (key === 'prefix') return getPrefixDisplayValue(record)
  if (key === 'ipAddress') return record.address
  if (key === 'vlan') return [record.vlanNumber, record.name].filter(Boolean).join(' · ')
  if (key === 'rack') return [record.code, record.name].filter(Boolean).join(' · ')
  if (key === 'device') return [record.name, record.hostname].filter(Boolean).join(' · ')
  if (key === 'interface') return [record.name, record.device?.name].filter(Boolean).join(' · ')
  return undefined
}

const detailEntries = computed(() => {
  const record = selectedRow.value
  if (!record) return []
  let fields
  let detailRelations = []
  if (isUsers.value) {
    fields = ['email', 'displayName', 'roleCode', 'createdAt', 'updatedAt']
  } else if (isAudit.value) {
    fields = getAuditDetailFields(record)
  } else {
    fields = resource.value?.detailFields ?? []
    detailRelations = resource.value?.detailRelations ?? []
  }
  const entries = fields
    .filter((key) => record[key] !== undefined && record[key] !== null && record[key] !== '')
    .map((key) => [key, record[key]])
  for (const key of detailRelations) {
    const value = relationDetailValue(key, record[key])
    if (value) entries.push([key, value])
  }
  return entries
})

watch(
  () => props.pageKey,
  async (pageKey) => {
    if (!submitting.value) closeModal()
    clearInventorySearchTimer()
    inventorySearch.value = ''
    resourceKey.value = routeResourceKey(pageKey)
    rows.value = []
    dashboard.value = null
    pagination.value = null
    success.value = ''
    userOperationError.value = null
    failedUserOperationRow.value = null
    if (pageKey === 'ipam') resourceKey.value = 'prefixes'
    if (pageKey === 'vlans') resourceKey.value = 'vlans'
    if (pageKey === 'racks') resourceKey.value = 'racks'
    await loadData({ resetOffset: true })
  },
  { immediate: true },
)

watch(
  selectedSiteId,
  () => {
    if (!resource.value?.siteFiltered) return
    clearInventorySearchTimer()
    void loadData({ resetOffset: true })
  },
)

onBeforeUnmount(clearInventorySearchTimer)

</script>

<template>
  <section class="page-stack management-workspace" :class="`management-workspace-${pageKey}`">
    <div v-if="pageKey === 'sites' && siteRefreshError"
      class="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
      <p>{{ t('management.siteLookupRefreshFailed') }} {{ showError(siteRefreshError) }}</p>
      <BaseButton class="mt-2" variant="secondary" :disabled="siteRefreshRetrying"
        @click="retrySiteLookupRefresh">
        {{ t('management.retry') }}
      </BaseButton>
    </div>
    <div v-if="membershipNotice" class="rounded-lg border p-3 text-sm"
      :class="membershipNotice.type === 'error'
        ? 'border-red-200 bg-red-50 text-red-800'
        : membershipNotice.type === 'pending'
          ? 'border-blue-200 bg-blue-50 text-blue-800'
          : 'border-green-200 bg-green-50 text-green-800'"
      :role="membershipNotice.type === 'error' ? 'alert' : 'status'">
      {{ membershipNotice.message }}
      <span v-if="membershipNotice.detail" class="block mt-1">{{ membershipNotice.detail }}</span>
      <BaseButton v-if="membershipNotice.action === 'retryMembership'" class="mt-2"
        variant="secondary" :disabled="membershipPending" @click="retryMembershipRemoval">
        {{ t('management.retry') }}
      </BaseButton>
    </div>
    <div v-if="operationNotice" class="rounded-lg border p-3 text-sm"
      :class="operationNotice.type === 'error'
        ? 'border-red-200 bg-red-50 text-red-800'
        : operationNotice.type === 'pending'
          ? 'border-blue-200 bg-blue-50 text-blue-800'
          : 'border-green-200 bg-green-50 text-green-800'"
      :role="operationNotice.type === 'error' ? 'alert' : 'status'">
      {{ operationNotice.message }}
      <span v-if="operationNotice.detail" class="block mt-1">{{ operationNotice.detail }}</span>
    </div>
    <EmptyState v-if="isNotFound" :title="t('management.notFound')"
      :description="t('management.notFoundDescription')" />
    <template v-else>
    <div v-if="resource && routeResources[pageKey]?.length > 1" class="flex flex-wrap gap-2" role="tablist"
      :aria-label="t('management.subsections')">
      <BaseButton v-for="key in routeResources[pageKey]" :key="key" type="button"
        :variant="resourceKey === key ? 'primary' : 'secondary'" :disabled="submitting" role="tab"
        :aria-selected="resourceKey === key" @click="changeResourceTab(key)">
        {{ t(`management.entities.${inventoryResources[key].titleKey}`) }}
      </BaseButton>
    </div>

    <template v-if="isDashboard">
      <form class="ui-card ui-card-body dashboard-filter-panel" @submit.prevent="loadData({ resetOffset: true })">
        <BaseSelect v-if="relationOptions({ relation: 'sites' }).length" id="dashboard-site"
          v-model="dashboardSiteId" :label="t('management.fields.siteId')"
          :options="[{ value: '', label: t('management.any') }, ...relationOptions({ relation: 'sites' })]" />
        <BaseInput v-else id="dashboard-site" v-model="dashboardSiteId" :label="t('management.fields.siteId')"
          :placeholder="t('management.uuidPlaceholder')" />
        <div v-if="!relationOptions({ relation: 'sites' }).length" class="text-xs text-slate-500">
          {{ relationStatusMessage({ relation: 'sites' }) }}
          <BaseButton v-if="canRetryRelation({ relation: 'sites' })" type="button"
            class="ml-2" variant="secondary" @click="retryRelation({ relation: 'sites' })">
            {{ t('management.retry') }}
          </BaseButton>
        </div>
        <BaseButton type="submit" :disabled="loading">{{ t('management.apply') }}</BaseButton>
      </form>
      <LoadingState v-if="viewState === 'loading'" :label="t('management.loading')" />
      <ErrorState v-else-if="viewState === 'error' || viewState === 'forbidden'" :title="t('management.loadError')" :description="showError(error)">
        <template #actions><BaseButton @click="loadData">{{ t('management.retry') }}</BaseButton></template>
      </ErrorState>
      <template v-else-if="dashboardMetrics.length">
        <p v-if="dashboard?.generatedAt" class="text-sm text-slate-500">
          {{ t('management.dashboardGeneratedAt') }}:
          {{ dashboardTimestamp ?? t('management.dashboardTimestampUnavailable') }}
        </p>
        <section v-for="group in dashboardGroups" :key="group.key" class="dashboard-metric-group"
          :aria-labelledby="`dashboard-group-${group.key}`">
          <h2 :id="`dashboard-group-${group.key}`" class="dashboard-group-title">
            {{ t(`management.dashboardGroups.${group.key}`) }}
          </h2>
          <div class="dashboard-metric-grid">
            <article v-for="metric in group.metrics" :key="metric.key" class="ui-card dashboard-metric-card">
              <div class="dashboard-metric-label">
                <component :is="dashboardMetricIcon(metric.key)" aria-hidden="true" />
                <p>{{ t(`management.dashboardMetrics.${metric.key}`) }}</p>
              </div>
              <p class="dashboard-metric-value">
                {{ formatDashboardMetric(metric.value, language.locale) }}
              </p>
            </article>
          </div>
        </section>
      </template>
      <EmptyState v-else-if="viewState === 'empty'" :title="t('management.emptyTitle')" :description="t('management.empty')" />
    </template>

    <template v-else-if="isReports">
      <div class="report-selector-row">
        <BaseSelect id="report-type" :label="t('management.report')" :model-value="reportKey"
          :options="reports.map(({ key }) => ({ value: key, label: t(`management.reportNames.${key}`) }))"
          @update:model-value="changeReport" />
      </div>
      <form class="ui-card ui-card-body report-filter-panel" @submit.prevent="applyFilters">
        <template v-for="field in reportFilterFields" :key="field.key">
          <BaseSelect v-if="field.type === 'choice' && field.options?.length"
            :id="`report-${field.key}`" :label="t(`management.fields.${field.key}`)"
            :model-value="reportFilters[field.key] ?? ''"
            :options="[{ value: '', label: t('management.any') }, ...createFieldOptions(field)]"
            @update:model-value="reportFilters[field.key] = $event" />
          <BaseSelect v-else-if="isUuidField(field) && relationOptions(field).length"
            :id="`report-${field.key}`" :label="t(`management.fields.${field.key}`)"
            :model-value="reportFilters[field.key] ?? ''"
            :options="[{ value: '', label: t('management.any') }, ...relationOptions(field)]"
            @update:model-value="reportFilters[field.key] = $event" />
          <template v-else>
            <BaseInput :id="`report-${field.key}`" :label="t(`management.fields.${field.key}`)"
              :type="field.type === 'number' ? 'number' : 'text'"
              :model-value="reportFilters[field.key] ?? ''"
              :placeholder="field.type === 'uuid' ? t('management.uuidPlaceholder') : ''"
              @update:model-value="reportFilters[field.key] = $event" />
            <div v-if="field.relation" class="text-xs text-slate-500">
              {{ relationStatusMessage(field) }}
              <BaseButton v-if="canRetryRelation(field)" type="button" class="ml-2"
                variant="secondary" @click="retryRelation(field)">
                {{ t('management.retry') }}
              </BaseButton>
            </div>
          </template>
        </template>
        <div class="flex flex-wrap items-end gap-2">
          <BaseButton type="submit" :disabled="loading">{{ t('management.apply') }}</BaseButton>
          <span class="text-xs text-slate-500">{{ t('management.pageSizeNotice') }}</span>
        </div>
      </form>
      <LoadingState v-if="viewState === 'loading'" :label="t('management.loading')" />
      <ErrorState v-else-if="viewState === 'error' || viewState === 'forbidden'" :title="t('management.loadError')" :description="showError(error)">
        <template #actions><BaseButton @click="loadData">{{ t('management.retry') }}</BaseButton></template>
      </ErrorState>
      <EmptyState v-else-if="viewState === 'empty'" :title="t('management.emptyTitle')" :description="t('management.empty')" />
      <div v-if="viewState === 'ready'" class="workspace-result-heading">
        <h2>{{ t(`management.reportNames.${report.key}`) }}</h2>
        <span>{{ rows.length }}</span>
      </div>
      <div v-if="viewState === 'ready'" class="workspace-table report-result-table">
        <DataTable :columns="columns" :rows="tableRows" row-key="id" :empty-text="tableEmptyText">
          <template v-for="column in columns" :key="column.key" #[`cell-${column.key}`]="{ row }">
            <bdi v-if="isTechnicalValueField(column.key, resourceKey, reportKey)" dir="ltr">
              {{ formatCell(tableValue(row, column.key), column.key) }}
            </bdi>
            <template v-else>{{ formatCell(tableValue(row, column.key), column.key) }}</template>
          </template>
        </DataTable>
      </div>
      <PaginationControls v-if="pagination" :pagination="pagination" :offset="offset" :item-count="itemCount" :loading="loading"
        @previous="previousPage" @next="nextPage" />
    </template>

    <template v-else-if="isUsers || isAudit">
      <form v-if="isAudit" class="ui-card ui-card-body audit-filter-panel" @submit.prevent="applyFilters">
        <template v-for="field in auditFilterFields" :key="field.key">
          <BaseSelect v-if="field.type === 'choice'" :id="`audit-${field.key}`"
            :label="t(`management.fields.${field.key}`)" :model-value="auditFilters[field.key] ?? ''"
            :options="[{ value: '', label: t('management.any') }, ...createFieldOptions(field)]"
            @update:model-value="auditFilters[field.key] = $event" />
          <BaseInput v-else :id="`audit-${field.key}`" :label="t(`management.fields.${field.key}`)"
            :model-value="auditFilters[field.key] ?? ''"
            :placeholder="field.type === 'uuid' ? t('management.uuidPlaceholder') : t('management.timestampPlaceholder')"
            @update:model-value="auditFilters[field.key] = $event" />
        </template>
        <div class="flex items-end gap-2">
          <BaseButton type="submit" :disabled="loading">{{ t('management.apply') }}</BaseButton>
          <span class="text-xs text-slate-500">{{ t('management.pageSizeNotice') }}</span>
        </div>
      </form>
      <div v-if="isUsers && canAdminister" class="workspace-actions">
        <BaseButton @click="openCreate">{{ t('management.createUser') }}</BaseButton>
      </div>
      <p v-if="userOperationPending" class="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800"
        role="status">
        {{ t('management.operationInProgress') }}
      </p>
      <div v-if="userOperationError" class="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
        <p>{{ showError(userOperationError) }}</p>
        <BaseButton class="mt-2" variant="secondary" :disabled="userOperationPending" @click="retryUserOperation">
          {{ t('management.retry') }}
        </BaseButton>
      </div>
      <LoadingState v-if="viewState === 'loading'" :label="t('management.loading')" />
      <ErrorState v-else-if="viewState === 'error' || viewState === 'forbidden'" :title="viewState === 'forbidden' ? t('management.forbiddenTitle') : t('management.loadError')"
        :description="showError(error)">
        <template #actions><BaseButton @click="loadData">{{ t('management.retry') }}</BaseButton></template>
      </ErrorState>
      <EmptyState v-else-if="viewState === 'empty'" :title="t('management.emptyTitle')" :description="t('management.empty')" />
      <div v-else-if="viewState === 'ready'" class="workspace-table" :class="{ 'audit-event-table': isAudit, 'user-management-table': isUsers }">
      <DataTable :columns="(isAudit
        ? ['occurredAt', 'actorLabel', 'action', 'resourceType', 'summary']
        : ['email', 'displayName', 'roleCode', 'createdAt']).map((key) => ({ key, label: t(`management.fields.${key}`) }))
        .concat([{ key: 'rowActions', label: t('management.actionsLabel') }])"
        :rows="rows" row-key="id" :empty-text="tableEmptyText">
        <template #cell-rowActions="{ row }">
          <div class="ui-table-actions">
            <button class="ui-table-action ui-table-action-primary" type="button" @click="openDetails(row)">
              {{ t('management.details') }}
            </button>
            <template v-if="isUsers && canAdminister">
              <button class="ui-table-action ui-table-action-neutral" type="button" @click="openEdit(row)">{{ t('management.edit') }}</button>
              <button class="ui-table-action ui-table-action-neutral" type="button" @click="runUserOperation(row, 'role')">{{ t('management.changeRole') }}</button>
              <button class="ui-table-action ui-table-action-neutral" type="button" @click="runUserOperation(row, 'password')">{{ t('management.resetPassword') }}</button>
              <button v-if="canRevokeUserSessions(row.id, auth.userId)" class="ui-table-action ui-table-action-danger" type="button" :disabled="userOperationPending"
                @click="runUserOperation(row, 'revoke')">{{ t('management.revokeSessions') }}</button>
            </template>
          </div>
        </template>
        <template #cell-roleCode="{ value }">
          {{ t(`roles.${value === 'network-engineer' ? 'networkEngineer' : value}`) }}
        </template>
        <template #cell-createdAt="{ value }">
          {{ formatCell(value, 'createdAt') }}
        </template>
        <template #cell-occurredAt="{ value }">
          {{ formatCell(value, 'occurredAt') }}
        </template>
      </DataTable>
      </div>
      <PaginationControls v-if="pagination" :pagination="pagination" :offset="offset" :item-count="itemCount" :loading="loading"
        @previous="previousPage" @next="nextPage" />
    </template>

    <template v-else-if="resource">
      <form class="ui-card ui-card-body workspace-toolbar"
        @submit.prevent="submitInventorySearch">
        <BaseInput id="inventory-search" :label="t('management.search')"
          :model-value="inventorySearch" :placeholder="t('management.inventorySearchPlaceholder')"
          @update:model-value="updateInventorySearch" />
        <div class="workspace-toolbar-actions">
          <p v-if="!canWriteResource" class="workspace-readonly">{{ t('management.readOnly') }}</p>
          <BaseButton v-if="canWriteResource && resource.create" type="button" @click="openCreate">
            {{ t('management.create') }}
          </BaseButton>
        </div>
      </form>
      <p v-if="success" class="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800" role="status">
        {{ success }}
      </p>
      <LoadingState v-if="loading || inventorySearchPending" :label="t('management.loading')" />
      <ErrorState v-else-if="error" :title="error?.status === 403 ? t('management.forbiddenTitle') : t('management.loadError')"
        :description="showError(error)">
        <template #actions><BaseButton @click="loadData">{{ t('management.retry') }}</BaseButton></template>
      </ErrorState>
      <EmptyState v-else-if="!rows.length" :title="t('management.emptyTitle')"
        :description="inventorySearch.trim() ? t('management.inventorySearchEmpty') : t('management.empty')" />
      <DataTable v-else :columns="columns" :rows="rows" row-key="id" :empty-text="tableEmptyText">
        <template v-for="column in columns" :key="column.key" #[`cell-${column.key}`]="{ row, value }">
          <div v-if="column.key === columns[0]?.key" class="ui-table-actions">
            <button class="ui-table-action ui-table-action-primary" type="button"
              @click="openDetails(row)">
              <bdi v-if="isTechnicalValueField(column.key, resourceKey)" dir="ltr">
                {{ formatCell(tableValue(row, column.key), column.key) }}
              </bdi>
              <template v-else>{{ formatCell(tableValue(row, column.key), column.key) }}</template>
            </button>
            <template v-if="canWriteResource">
              <template v-if="resourceKey !== 'connections' || canManageConnectionActions(row)">
                <button v-if="resource.update" class="ui-table-action ui-table-action-neutral" type="button" @click="openEdit(row)">
                  {{ t('management.edit') }}
                </button>
                <template v-for="action in resource.actions ?? []" :key="action.key">
                  <button v-if="(action.key !== 'deactivate' || canAdminister)
                    && (action.key !== 'deactivate' || !isDeviceTypes || row.isActive)
                    && (resourceKey !== 'assignments' || action.key !== 'release'
                      || canReleaseIpAddressAssignment(row))
                    && (resourceKey !== 'prefixes' || !['replace', 'retire'].includes(action.key)
                      || canShowNetworkPrefixActions(row))
                    && (resourceKey !== 'placements' || action.key !== 'end'
                      || canShowRackPlacementEndAction(row))"
                    class="ui-table-action"
                    :class="`ui-table-action-${tableActionVariant(action.key)}`"
                    type="button" @click="openResourceAction(row, action)">
                    {{ t(`management.actions.${action.titleKey}`) }}
                  </button>
                </template>
              </template>
              <button v-if="resource.remove" class="ui-table-action ui-table-action-danger" type="button"
                :disabled="membershipPending" @click="removeMembership(row)">
                {{ t('management.actions.removeMembership') }}
              </button>
            </template>
          </div>
          <bdi v-else-if="isTechnicalValueField(column.key, resourceKey)" dir="ltr">
            {{ formatCell(tableValue(row, column.key), column.key) }}
          </bdi>
          <span v-else>{{ formatCell(tableValue(row, column.key), column.key) }}</span>
        </template>
      </DataTable>
      <PaginationControls v-if="pagination" :pagination="pagination" :offset="offset" :item-count="itemCount" :loading="loading"
        @previous="previousPage" @next="nextPage" />
    </template>

    <p v-if="success && !resource" class="text-sm text-green-700" role="status">{{ success }}</p>

    <ModalDialog :open="modalOpen" :title="modalTitle" :close-disabled="submitting" @close="closeModal">
      <p v-if="submitting && submittingSelectionKey !== currentSelectionKey()" class="text-sm text-slate-700"
        role="status">
        {{ t('management.writeDialogInProgress') }}
      </p>
      <div v-if="modalMode === 'detail'" class="max-h-[65vh] space-y-3 overflow-auto">
        <div class="flex justify-end">
          <BaseButton variant="secondary" @click="closeModal">{{ t('management.close') }}</BaseButton>
        </div>
        <LoadingState v-if="detailLoading" :label="t('management.loading')" />
        <ErrorState v-else-if="detailError" :title="t('management.loadError')" :description="showError(detailError)">
          <template #actions>
            <BaseButton @click="openDetails(selectedRow)">{{ t('management.retry') }}</BaseButton>
          </template>
        </ErrorState>
        <dl v-if="!detailLoading && !detailError" class="grid gap-3 sm:grid-cols-2">
          <div v-for="[key, value] in detailEntries" :key="key" class="rounded-md bg-slate-50 p-3">
            <dt class="text-xs font-medium text-slate-500">{{ t(`management.fields.${key}`) }}</dt>
            <dd class="mt-1 break-all text-sm text-slate-900">
              <bdi v-if="isTechnicalValueField(key, resourceKey)" dir="ltr">{{ formatCell(value, key) }}</bdi>
              <template v-else>{{ formatCell(value, key) }}</template>
            </dd>
          </div>
        </dl>
        <p v-if="!detailLoading && !detailError && !detailEntries.length" class="text-sm text-slate-600">
          {{ t('management.noDetails') }}
        </p>
      </div>
      <form v-else-if="!submitting || submittingSelectionKey === currentSelectionKey()"
        class="space-y-4" @submit.prevent="submitForm">
        <p v-if="modalMode === 'action' && !formFields.length" class="text-sm text-slate-600">
          {{ t('management.confirmAction') }}
        </p>
        <template v-for="field in formFields" :key="field.key">
          <template v-if="isConnectionInterfaceField(field)">
            <BaseSelect v-if="connectionCreateReady && connectionInterfaceOptions(field).length"
              :id="`form-${field.key}`" :label="t(`management.fields.${field.key}`)"
              :model-value="formValues[field.key] ?? ''"
              :options="[{ value: '', label: t('management.selectOption') }, ...connectionInterfaceOptions(field)]"
              :required="field.required" :error="formFieldErrors[field.key] || ''"
              :dir="isTechnicalValueField(field.key, resourceKey) ? 'ltr' : undefined"
              @update:model-value="setValue(field.key, $event)" />
            <div v-else class="space-y-1 text-sm text-slate-600" role="status">
              <p>{{ connectionCreateMessage(field) }}</p>
              <BaseButton v-if="relationErrors.interfaces || relationErrors.connections"
                type="button" variant="secondary" @click="retryConnectionRelations">
                {{ t('management.retry') }}
              </BaseButton>
            </div>
            <p v-if="formValues[field.key]
              && !connectionInterfaceOptions(field).some(({ value }) => value === formValues[field.key])"
              class="text-xs text-amber-700" role="alert">
              {{ t('management.connectionSelectionInvalid') }}
            </p>
          </template>
          <template v-else-if="isAssignmentAddressField(field)">
            <BaseSelect v-if="assignmentAddressLookupReady && assignmentAddressOptions.length"
              :id="`form-${field.key}`" :label="t(`management.fields.${field.key}`)"
              :model-value="formValues[field.key] ?? ''"
              :options="[{ value: '', label: t('management.selectOption') }, ...assignmentAddressOptions]"
              :required="field.required" :error="formFieldErrors[field.key] || ''"
              :dir="isTechnicalValueField(field.key, resourceKey) ? 'ltr' : undefined"
              @update:model-value="setValue(field.key, $event)" />
            <div v-else class="space-y-1 text-sm text-slate-600" role="status">
              <p>{{ assignmentAddressMessage() }}</p>
              <BaseButton v-if="!assignmentAddressLookupReady && !pendingRelations.has('addresses')"
                type="button" variant="secondary" @click="retryAssignmentAddressLookup">
                {{ t('management.retry') }}
              </BaseButton>
            </div>
            <p v-if="formValues[field.key]
              && !assignmentAddressOptions.some(({ value }) => value === formValues[field.key])"
              class="text-xs text-amber-700" role="alert">
              {{ t('management.ipAssignmentSelectionInvalid') }}
            </p>
          </template>
          <template v-else-if="isPlacementCreate && isScopedCreateRelationField(field)">
            <BaseSelect v-if="areRelationsReady([field.relation])
              && scopedCreateRelationOptions(field).length"
              :id="`form-${field.key}`" :label="t(`management.fields.${field.key}`)"
              :model-value="formValues[field.key] ?? ''"
              :options="[{ value: '', label: t('management.selectOption') },
                ...scopedCreateRelationOptions(field)]"
              :required="field.required" :error="formFieldErrors[field.key] || ''"
              :dir="isTechnicalValueField(field.key, resourceKey) ? 'ltr' : undefined"
              @update:model-value="setValue(field.key, $event)" />
            <div v-else class="space-y-1 text-sm text-slate-600" role="status">
              <p>{{ scopedCreateRelationMessage(field) }}</p>
              <BaseButton v-if="canRetryScopedCreateRelations()"
                type="button" variant="secondary" @click="retryScopedCreateRelations">
                {{ t('management.retry') }}
              </BaseButton>
            </div>
            <p v-if="formValues[field.key]
              && !scopedCreateRelationOptions(field).some(({ value }) => value === formValues[field.key])"
              class="text-xs text-amber-700" role="alert">
              {{ t('management.rackPlacementSelectionInvalid') }}
            </p>
          </template>
          <template v-else-if="isScopedCreateRelationField(field)">
            <BaseSelect
              v-if="(isPrefixCreate && field.key === 'parentPrefixId'
                ? prefixCreateLookupsReady
                : areRelationsReady([field.relation]))
                && (scopedCreateRelationOptions(field).length
                  || (isPrefixCreate && field.key === 'parentPrefixId'))"
              :id="`form-${field.key}`" :label="t(`management.fields.${field.key}`)"
              :model-value="formValues[field.key] ?? ''"
              :options="[
                ...((!field.required || field.nullable || field.key === 'parentPrefixId')
                  ? [{ value: '', label: t('management.selectOption') }] : []),
                ...scopedCreateRelationOptions(field),
              ]"
              :required="field.required && !field.nullable"
              :error="formFieldErrors[field.key] || ''"
              :dir="isTechnicalValueField(field.key, resourceKey) ? 'ltr' : undefined"
              @update:model-value="setValue(field.key, $event)" />
            <div v-else class="space-y-1 text-sm text-slate-600" role="status">
              <p>{{ scopedCreateRelationMessage(field) }}</p>
              <BaseButton v-if="canRetryScopedCreateRelations()"
                type="button" variant="secondary" @click="retryScopedCreateRelations">
                {{ t('management.retry') }}
              </BaseButton>
            </div>
            <p v-if="(field.key === 'interfaceId'
              && selectedMembershipInterface?.device?.status === 'inactive')
              || (formValues[field.key]
                && !scopedCreateRelationOptions(field).some(({ value }) => value === formValues[field.key]))"
              class="text-xs text-amber-700" role="alert">
              {{ field.key === 'interfaceId' && selectedMembershipInterface?.device?.status === 'inactive'
                ? t('management.interfaceVlanMembershipDeviceInactive')
                : t('management.relationSelectionInvalid') }}
            </p>
          </template>
          <template v-else-if="isDeviceTypeCreateField(field)">
            <BaseSelect v-if="deviceTypeCreateState.state === 'ready'"
              :id="`form-${field.key}`" :label="t(`management.fields.${field.key}`)"
              :model-value="formValues[field.key] ?? ''"
              :options="[{ value: '', label: t('management.selectOption') }, ...deviceTypeOptions]"
              :required="field.required" :error="formFieldErrors[field.key] || ''"
              :dir="isTechnicalValueField(field.key, resourceKey) ? 'ltr' : undefined"
              @update:model-value="setValue(field.key, $event)" />
            <div v-else class="space-y-1 text-sm text-slate-600" role="status">
              <p>{{ deviceTypeCreateMessage() }}</p>
              <BaseButton v-if="['error', 'unavailable'].includes(deviceTypeCreateState.state)"
                type="button" variant="secondary" @click="retryRelation(field)">
                {{ t('management.retry') }}
              </BaseButton>
            </div>
          </template>
          <template v-else>
            <BaseSelect v-if="field.type === 'choice' || (isUuidField(field) && formRelationOptions(field).length)"
              :id="`form-${field.key}`" :label="t(`management.fields.${field.key}`)"
              :model-value="formValues[field.key] ?? ''"
              :options="[
                ...((!field.required || field.nullable) ? [{ value: '', label: t('management.selectOption') }] : []),
                ...(field.type === 'choice' ? createFieldOptions(field) : formRelationOptions(field)),
              ]"
              :required="field.required && !field.nullable"
              :error="formFieldErrors[field.key] || ''"
              :dir="isTechnicalValueField(field.key, resourceKey) ? 'ltr' : undefined"
              @update:model-value="setValue(field.key, $event)" />
            <div v-else-if="isCreateParentRelationField(field)" class="space-y-1 text-sm text-slate-600" role="status">
              <p>{{ createParentRelationMessage(field) }}</p>
              <BaseButton v-if="canRetryRelation(field)" type="button" class="ml-2"
                variant="secondary" @click="retryRelation(field)">
                {{ t('management.retry') }}
              </BaseButton>
            </div>
            <div v-else-if="field.type === 'uuid' && field.relation" class="space-y-1">
              <BaseInput :id="`form-${field.key}`" :label="`${t(`management.fields.${field.key}`)} · ${t('management.uuidInput')}`"
                :model-value="formValues[field.key] ?? ''" :required="field.required"
                :placeholder="t('management.uuidPlaceholder')" :error="formFieldErrors[field.key] || ''"
                :dir="isTechnicalValueField(field.key, resourceKey) ? 'ltr' : undefined"
                @update:model-value="setValue(field.key, $event)" />
              <p class="text-xs text-slate-500">{{ relationStatusMessage(field) }}</p>
              <BaseButton v-if="canRetryRelation(field)" type="button" class="ml-2"
                variant="secondary" @click="retryRelation(field)">
                {{ t('management.retry') }}
              </BaseButton>
            </div>
            <BaseInput v-else :id="`form-${field.key}`" :label="t(`management.fields.${field.key}`)"
              :type="fieldControlType(field)" :model-value="formValues[field.key] ?? ''"
              :required="field.required" :autocomplete="field.type === 'password' ? 'new-password' : 'off'"
              :error="formFieldErrors[field.key] || ''"
              :dir="isTechnicalValueField(field.key, resourceKey) ? 'ltr' : undefined"
              :placeholder="field.type === 'uuid' ? t('management.uuidPlaceholder') : ''"
              @update:model-value="setValue(field.key, $event)" />
          </template>
        </template>
        <ErrorState v-if="formError" :title="t('management.saveError')" :description="formError" />
        <div class="flex justify-end gap-2">
          <BaseButton type="button" variant="secondary" :disabled="submitting" @click="closeModal">
            {{ t('management.cancel') }}
          </BaseButton>
          <BaseButton v-if="formFields.length || modalMode === 'action'" type="submit"
            :disabled="submitting || !canSubmitForm">
            {{ submitting ? t('management.saving') : t('management.save') }}
          </BaseButton>
        </div>
      </form>
    </ModalDialog>
    </template>
  </section>
</template>
