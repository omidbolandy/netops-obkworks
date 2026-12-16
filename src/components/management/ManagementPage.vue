<script setup>
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { t } from '../../i18n'
import { managementPageKeys } from '../../router/managementPages'
import PageHeader from '../shared/PageHeader.vue'
import ManagementWorkspace from './ManagementWorkspace.vue'
import SessionManagementPage from './SessionManagementPage.vue'
import NetworkTopologyPage from './NetworkTopologyPage.vue'

const route = useRoute()
const pageKey = computed(() => managementPageKeys[route.name] ?? '')
const isSessionsPage = computed(() => pageKey.value === 'sessions')
const isTopologyPage = computed(() => pageKey.value === 'topology')
</script>

<template>
  <section class="page-stack">
    <PageHeader
      :eyebrow="t(`management.sections.${route.meta.sectionKey || 'management'}`)"
      :title="t(route.meta.titleKey)"
    />
    <SessionManagementPage v-if="isSessionsPage" />
    <NetworkTopologyPage v-else-if="isTopologyPage" />
    <ManagementWorkspace v-else :page-key="pageKey" />
  </section>
</template>
