<script setup>
import { computed, inject, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { VueFlow, useVueFlow } from '@vue-flow/core'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import { Maximize2, Minus, Plus, RotateCcw, X } from '@lucide/vue'
import { managementApi } from '../../api/management.js'
import { t } from '../../i18n'
import {
  buildTopologyLayout,
  createTopologyDetailLoader,
  validateTopologyPayload,
} from '../../management/topologyLogic.js'
import LoadingState from '../shared/LoadingState.vue'
import ErrorState from '../shared/ErrorState.vue'
import EmptyState from '../shared/EmptyState.vue'
import BaseButton from '../shared/BaseButton.vue'
import TopologyDeviceNode from './TopologyDeviceNode.vue'

const siteFilter = inject('management-site-filter', null)
const selectedSiteId = siteFilter?.selectedSiteId ?? ref('')

const topology = ref(null)
const loading = ref(false)
const error = ref(null)
const refreshWarning = ref(null)
const nodes = ref([])
const edges = ref([])
const selectedNodeId = ref(null)
const selectedEdgeId = ref(null)
const selectedDevice = ref(null)
const deviceDetailsState = ref({ deviceId: null, details: {}, pending: {}, errors: {} })
const requestId = ref(0)
const deviceDetailsLoader = createTopologyDetailLoader(managementApi, (state) => {
  deviceDetailsState.value = state
})

const nodeTypes = { device: TopologyDeviceNode }
const { fitView, zoomIn, zoomOut } = useVueFlow()

const counts = computed(() => topology.value?.counts ?? {
  sites: 0,
  devices: 0,
  interfaces: 0,
  physicalEdges: 0,
})

const selectedDeviceRecord = computed(() => {
  if (!selectedNodeId.value) return null
  return topology.value?.devices?.find((device) => device.id === selectedNodeId.value) ?? null
})

const selectedEdgeRecord = computed(() => {
  if (!selectedEdgeId.value) return null
  return topology.value?.physicalEdges?.find((edge) => edge.id === selectedEdgeId.value) ?? null
})
const selectedDeviceDetails = computed(() => deviceDetailsState.value.details)
const deviceDetailsLoading = computed(() => Object.keys(deviceDetailsState.value.pending).length > 0)
const deviceDetailsErrorCount = computed(() => Object.keys(deviceDetailsState.value.errors).length)
const failedDeviceDetailKeys = computed(() => Object.keys(deviceDetailsState.value.errors))

function hasDeviceDetail(key) {
  return Object.prototype.hasOwnProperty.call(selectedDeviceDetails.value, key)
}

function deviceDetailLabel(key) {
  const translationKeys = {
    device: 'topology.deviceDetails',
    interfaces: 'topology.interfaces',
    assignments: 'topology.ipAssignments',
    memberships: 'topology.vlanMemberships',
    placements: 'topology.rackPlacement',
  }
  return t(translationKeys[key])
}

function applyLayout(payload) {
  const layout = buildTopologyLayout(payload)
  nodes.value = layout.nodes
  edges.value = layout.edges
}

async function loadTopology({ preserve = true } = {}) {
  const currentRequest = ++requestId.value
  loading.value = true
  error.value = null
  refreshWarning.value = null

  try {
    const params = selectedSiteId.value ? { siteId: selectedSiteId.value } : undefined
    const response = await managementApi.get('/topology', params)
    if (currentRequest !== requestId.value) return

    const nextTopology = response?.topology ?? null
    if (!validateTopologyPayload(nextTopology)) {
      throw new Error('invalid-topology-response')
    }

    topology.value = nextTopology
    applyLayout(nextTopology)

    const nodeStillExists = nodes.value.some((node) => node.id === selectedNodeId.value)
    const edgeStillExists = edges.value.some((edge) => edge.id === selectedEdgeId.value)
    if (!nodeStillExists) {
      selectedNodeId.value = null
    }
    if (!edgeStillExists) selectedEdgeId.value = null

    await nextTick()
    fitView({ padding: 0.18, includeHiddenNodes: false })
  } catch (cause) {
    if (currentRequest !== requestId.value) return
    error.value = cause
    if (topology.value && preserve) {
      refreshWarning.value = cause
      error.value = null
    }
  } finally {
    if (currentRequest === requestId.value) loading.value = false
  }
}

function loadDeviceDetails(deviceId, options) {
  return deviceDetailsLoader.load(deviceId, options)
}

function retryDeviceDetail(key) {
  if (!selectedNodeId.value || deviceDetailsState.value.pending[key]) return
  void loadDeviceDetails(selectedNodeId.value, { keys: [key] })
}

function retryFailedDeviceDetails() {
  if (!selectedNodeId.value || deviceDetailsLoading.value) return
  void loadDeviceDetails(selectedNodeId.value, { failedOnly: true })
}

function onNodeClick(event) {
  const deviceId = event?.node?.id
  if (typeof deviceId !== 'string') return
  selectedEdgeId.value = null
  selectedNodeId.value = deviceId
  selectedDevice.value = topology.value?.devices?.find((device) => device.id === deviceId) ?? null
  void loadDeviceDetails(deviceId)
}

function onEdgeClick(event) {
  const edgeId = event?.edge?.id
  if (typeof edgeId !== 'string') return
  selectedNodeId.value = null
  selectedEdgeId.value = edgeId
}

function closeDetails() {
  selectedNodeId.value = null
  selectedEdgeId.value = null
  selectedDevice.value = null
}

function resetLayout() {
  if (topology.value) applyLayout(topology.value)
  nextTick(() => fitView({ padding: 0.18, includeHiddenNodes: false }))
}

watch(selectedSiteId, () => {
  closeDetails()
  void loadTopology()
})

onMounted(() => {
  void loadTopology()
})

onBeforeUnmount(() => {
  requestId.value += 1
})
</script>

<template>
  <div class="grid gap-4">
    <div class="topology-summary flex flex-wrap items-center justify-between gap-3">
      <div>
        <p class="text-sm text-slate-600">
          {{ counts.sites }} {{ t('topology.sitesCount') }} · {{ counts.devices }} {{ t('topology.devicesCount') }} · {{ counts.physicalEdges }} {{ t('topology.connectionsCount') }}
        </p>
      </div>
      <div class="flex flex-wrap gap-2" aria-label="Diagram controls">
        <BaseButton type="button" variant="secondary" @click="zoomIn">
          <Plus class="size-4" aria-hidden="true" /> {{ t('topology.zoomIn') }}
        </BaseButton>
        <BaseButton type="button" variant="secondary" @click="zoomOut">
          <Minus class="size-4" aria-hidden="true" /> {{ t('topology.zoomOut') }}
        </BaseButton>
        <BaseButton type="button" variant="secondary" @click="fitView({ padding: 0.18 })">
          <Maximize2 class="size-4" aria-hidden="true" /> {{ t('topology.fit') }}
        </BaseButton>
        <BaseButton type="button" variant="secondary" @click="resetLayout">
          <RotateCcw class="size-4" aria-hidden="true" /> {{ t('topology.reset') }}
        </BaseButton>
      </div>
    </div>

    <div v-if="refreshWarning" class="rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-800" role="alert">
      {{ t('topology.refreshFailed') }}
      <button type="button" class="ml-2 font-semibold underline" @click="loadTopology">{{ t('management.retry') }}</button>
    </div>

    <LoadingState v-if="loading && !topology" :label="t('topology.loading')" />
    <ErrorState v-else-if="error" :title="t('topology.loadError')" :description="t('topology.loadErrorDescription')">
      <template #actions><BaseButton @click="loadTopology">{{ t('management.retry') }}</BaseButton></template>
    </ErrorState>
    <EmptyState v-else-if="topology && !nodes.length" :title="t('topology.emptyTitle')" :description="t('topology.empty')" />

    <div v-else-if="topology" class="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section class="ui-card topology-canvas relative min-h-[520px] overflow-hidden" aria-label="Network topology diagram">
        <VueFlow
          v-model:nodes="nodes"
          v-model:edges="edges"
          :node-types="nodeTypes"
          :fit-view-on-init="true"
          :nodes-draggable="true"
          :nodes-connectable="false"
          :elements-selectable="true"
          :pan-on-scroll="true"
          :min-zoom="0.25"
          :max-zoom="2"
          @node-click="onNodeClick"
          @edge-click="onEdgeClick"
        />
        <div class="topology-legend absolute z-10 rounded-lg border border-slate-200 bg-white/95 px-3 py-2 text-xs text-slate-700 shadow-sm">
          <p class="font-semibold">{{ t('topology.legend') }}</p>
          <p><span class="mr-2 inline-block h-0 w-6 border-t-2 border-blue-600"></span>{{ t('topology.verifiedPhysical') }}</p>
          <p><span class="mr-2 inline-block h-0 w-6 border-t-2 border-dashed border-blue-600"></span>{{ t('topology.unverifiedPhysical') }}</p>
        </div>
      </section>

      <aside
        v-if="selectedNodeId || selectedEdgeId"
        class="fixed inset-x-3 bottom-3 z-40 max-h-[70vh] overflow-auto rounded-lg border border-slate-200 bg-white p-4 shadow-xl sm:inset-x-6 lg:relative lg:inset-auto lg:z-auto lg:max-h-[520px] lg:w-auto"
        aria-label="Topology details"
      >
        <div class="flex items-center justify-between gap-3">
          <h2 class="font-semibold text-slate-900">
            {{ selectedNodeId ? t('topology.deviceDetails') : t('topology.connectionDetails') }}
          </h2>
          <button type="button" class="rounded p-1 text-slate-500 hover:bg-slate-100" :aria-label="t('management.close')" @click="closeDetails">
            <X class="size-5" />
          </button>
        </div>

        <div v-if="selectedNodeId" class="mt-4 space-y-3 text-sm">
          <p><span class="font-medium">{{ t('topology.deviceName') }}:</span> {{ selectedDeviceRecord?.name ?? '—' }}</p>
          <p><span class="font-medium">{{ t('topology.deviceType') }}:</span> {{ selectedDeviceRecord?.deviceType?.displayName || selectedDeviceRecord?.deviceType?.code || '—' }}</p>
          <p><span class="font-medium">{{ t('topology.site') }}:</span> {{ selectedDeviceRecord?.site?.displayName || '—' }}</p>
          <p><span class="font-medium">{{ t('topology.status') }}:</span> {{ selectedDeviceRecord?.status || '—' }}</p>

          <LoadingState v-if="deviceDetailsLoading" :label="t('topology.loadingDetails')" />
          <div v-if="deviceDetailsErrorCount" class="rounded-md border border-amber-300 bg-amber-50 p-3 text-amber-900" role="status">
            <p>{{ t('topology.partialDetailsWarning') }}</p>
            <ul class="mt-2 space-y-2">
              <li v-for="key in failedDeviceDetailKeys" :key="key" class="flex items-center justify-between gap-2">
                <span>{{ deviceDetailLabel(key) }}: {{ t('topology.detailUnavailable') }}</span>
                <BaseButton
                  type="button"
                  variant="secondary"
                  :disabled="deviceDetailsState.pending[key]"
                  @click="retryDeviceDetail(key)"
                >
                  {{ deviceDetailsState.pending[key] ? t('topology.loadingDetails') : t('management.retry') }}
                </BaseButton>
              </li>
            </ul>
            <BaseButton
              v-if="failedDeviceDetailKeys.length > 1"
              type="button"
              class="mt-2"
              variant="secondary"
              :disabled="deviceDetailsLoading"
              @click="retryFailedDeviceDetails"
            >
              {{ t('topology.retryFailedDetails') }}
            </BaseButton>
          </div>
          <template v-if="hasDeviceDetail('device')">
            <p v-if="selectedDeviceDetails.device?.hostname"><span class="font-medium">{{ t('topology.hostname') }}:</span> <bdi dir="ltr">{{ selectedDeviceDetails.device.hostname }}</bdi></p>
            <p v-if="selectedDeviceDetails.device?.manufacturer || selectedDeviceDetails.device?.model">
              <span class="font-medium">{{ t('topology.manufacturerModel') }}:</span>
              {{ [selectedDeviceDetails.device.manufacturer, selectedDeviceDetails.device.model].filter(Boolean).join(' · ') || '—' }}
            </p>
            <p v-if="selectedDeviceDetails.device?.serialNumber"><span class="font-medium">{{ t('topology.assetId') }}:</span> <bdi dir="ltr">{{ selectedDeviceDetails.device.serialNumber }}</bdi></p>
          </template>

          <template v-if="hasDeviceDetail('interfaces')">
            <div>
              <p class="font-medium">{{ t('topology.interfaces') }}</p>
              <p v-if="!selectedDeviceDetails.interfaces.length" class="text-slate-500">—</p>
              <ul v-else class="mt-1 space-y-1 text-slate-700">
                <li v-for="item in selectedDeviceDetails.interfaces" :key="item.id">
                  <bdi dir="ltr">{{ item.name }}</bdi> <span v-if="item.macAddress">· <bdi dir="ltr">{{ item.macAddress }}</bdi></span>
                  <span v-if="item.vlanMode">· {{ item.vlanMode }}</span>
                </li>
              </ul>
            </div>
          </template>

          <template v-if="hasDeviceDetail('assignments')">
            <div>
              <p class="font-medium">{{ t('topology.ipAssignments') }}</p>
              <p v-if="!selectedDeviceDetails.assignments.length" class="text-slate-500">—</p>
              <ul v-else class="mt-1 space-y-1 text-slate-700">
                <li v-for="item in selectedDeviceDetails.assignments" :key="item.id">
                  <bdi dir="ltr">{{ item.ipAddress?.address }}</bdi><span v-if="item.ipAddress?.networkPrefix?.prefix"> / <bdi dir="ltr">{{ item.ipAddress.networkPrefix.prefix }}</bdi></span>
                </li>
              </ul>
            </div>
          </template>

          <template v-if="hasDeviceDetail('memberships')">
            <div>
              <p class="font-medium">{{ t('topology.vlanMemberships') }}</p>
              <p v-if="!selectedDeviceDetails.memberships.length" class="text-slate-500">—</p>
              <ul v-else class="mt-1 space-y-1 text-slate-700">
                <li v-for="item in selectedDeviceDetails.memberships" :key="item.id">
                  VLAN <bdi dir="ltr">{{ item.vlan?.vlanNumber }}</bdi> · {{ item.vlan?.name || item.membershipMode }}
                </li>
              </ul>
            </div>
          </template>

          <template v-if="hasDeviceDetail('placements')">
            <div>
              <p class="font-medium">{{ t('topology.rackPlacement') }}</p>
              <p v-if="!selectedDeviceDetails.placements.length" class="text-slate-500">—</p>
              <ul v-else class="mt-1 space-y-1 text-slate-700">
                <li v-for="item in selectedDeviceDetails.placements" :key="item.id">
                <bdi v-if="item.rack?.code" dir="ltr">{{ item.rack.code }}</bdi>
                <span v-else>{{ item.rack?.name || '—' }}</span>
                · <bdi dir="ltr">{{ item.startUnit }}–{{ item.endUnit }}</bdi>
              </li>
              </ul>
            </div>
          </template>
        </div>

        <div v-else-if="selectedEdgeRecord" class="mt-4 space-y-3 text-sm">
          <p><span class="font-medium">{{ t('topology.connectionType') }}:</span> Physical</p>
          <p><span class="font-medium">{{ t('topology.verificationStatus') }}:</span> {{ t(`management.values.${selectedEdgeRecord.verificationStatus ?? 'unverified'}`) }}</p>
          <p><span class="font-medium">{{ t('topology.description') }}:</span> {{ selectedEdgeRecord.description || '—' }}</p>
          <div v-for="endpoint in selectedEdgeRecord.endpoints" :key="endpoint.role">
            <p class="font-medium">{{ endpoint.role === 'A' ? 'A' : 'B' }}</p>
            <p>{{ endpoint.device.name }} · {{ endpoint.interface.name }}</p>
            <p class="text-slate-500">{{ endpoint.device.site.displayName }}</p>
          </div>
        </div>
      </aside>
    </div>
  </div>
</template>
