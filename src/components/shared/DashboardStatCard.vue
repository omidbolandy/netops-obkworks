<script setup>
import StatusBadge from './StatusBadge.vue'

defineProps({
  label: { type: String, required: true },
  value: { type: String, required: true },
  status: { type: String, default: 'info' },
  mockLabel: { type: String, required: true },
})
</script>

<template>
  <article class="ui-card">
    <div class="ui-card-body">
      <div class="flex items-start justify-between gap-2">
        <p class="dashboard-stat-label">{{ label }}</p>
        <StatusBadge :status="status">{{ mockLabel }}</StatusBadge>
      </div>
      <p class="dashboard-stat-value">{{ value }}</p>
    </div>
  </article>
</template>
