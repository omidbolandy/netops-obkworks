<script setup>
import {
  Boxes,
  Cable,
  ChartNoAxesColumn,
  ChartNoAxesCombined,
  ClipboardList,
  Clock3,
  EthernetPort,
  Gauge,
  Globe,
  LayoutDashboard,
  MapPin,
  Network,
  Palette,
  PanelsTopLeft,
  Router,
  Server,
  Settings2,
  Tags,
  UsersRound,
} from '@lucide/vue'
import { RouterLink } from 'vue-router'
import BaseSelect from '../shared/BaseSelect.vue'

const navigationIcons = {
  Boxes,
  Cable,
  ChartNoAxesColumn,
  ChartNoAxesCombined,
  ClipboardList,
  Clock3,
  EthernetPort,
  Gauge,
  Globe,
  LayoutDashboard,
  MapPin,
  Network,
  Palette,
  PanelsTopLeft,
  Router,
  Server,
  Settings2,
  Tags,
  UsersRound,
}

function getNavigationIcon(icon) {
  return navigationIcons[icon]
}

defineProps({
  roleLabel: { type: String, required: true },
  navigationLabel: { type: String, required: true },
  navigationGroups: { type: Array, required: true },
  activePage: { type: String, default: '' },
  siteFilterVisible: { type: Boolean, default: false },
  siteFilterLabel: { type: String, default: '' },
  siteFilterOptions: { type: Array, default: () => [] },
  selectedSiteId: { type: [String, Number], default: '' },
  siteFilterDisabled: { type: Boolean, default: false },
  notice: { type: String, default: '' },
  error: { type: String, default: '' },
})

const emit = defineEmits(['update:selectedSiteId', 'selectPage'])
</script>

<template>
  <div class="management-shell">
    <aside class="management-sidebar">
      <div class="management-sidebar-header">
        <slot name="brand" />
        <div class="management-sidebar-tools">
          <slot name="sidebar-tools" />
        </div>
      </div>
      <nav class="management-nav" :aria-label="navigationLabel">
        <div v-for="group in navigationGroups" :key="group.sectionKey" class="management-nav-group">
          <p class="management-nav-heading">
            <component :is="getNavigationIcon(group.icon)" class="management-nav-group-icon" aria-hidden="true" />
            <span>{{ group.label }}</span>
          </p>
          <template v-for="page in group.pages" :key="page.name">
            <RouterLink
              v-if="page.to"
              class="management-nav-link"
              active-class="router-link-active"
              :aria-current="page.name === activePage ? 'page' : undefined"
              :to="page.to"
            >
              <component :is="getNavigationIcon(page.icon)" class="management-nav-icon" aria-hidden="true" />
              <span>{{ page.label }}</span>
            </RouterLink>
            <button
              v-else
              class="management-nav-link"
              :class="{ 'router-link-active': page.name === activePage }"
              :aria-current="page.name === activePage ? 'page' : undefined"
              type="button"
              @click="emit('selectPage', page.name)"
            >
              <component :is="getNavigationIcon(page.icon)" class="management-nav-icon" aria-hidden="true" />
              <span>{{ page.label }}</span>
            </button>
          </template>
        </div>
      </nav>
    </aside>

    <div class="management-main">
      <header class="management-header">
        <div class="management-header-context">
          <p class="management-role">{{ roleLabel }}</p>
          <div v-if="siteFilterVisible" class="management-site-filter">
            <BaseSelect
              id="management-site-filter"
              :chevron="true"
              :model-value="selectedSiteId"
              :aria-label="siteFilterLabel"
              :options="siteFilterOptions"
              :disabled="siteFilterDisabled"
              @update:model-value="emit('update:selectedSiteId', $event)"
            />
            <slot name="site-filter-status" />
          </div>
        </div>
        <slot name="header-actions" />
      </header>

      <div v-if="notice" class="management-notice">{{ notice }}</div>
      <div v-if="error" class="management-error" role="alert">{{ error }}</div>
      <main class="management-content">
        <slot />
      </main>
    </div>
  </div>
</template>
