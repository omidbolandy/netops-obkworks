<script setup>
import { Handle, Position } from '@vue-flow/core'

defineProps({
  data: { type: Object, required: true },
  selected: { type: Boolean, default: false },
})
</script>

<template>
  <div
    class="min-w-44 rounded-lg border px-3 py-2 shadow-sm"
    :class="selected
      ? 'border-brand-600 bg-brand-50 ring-2 ring-brand-200'
      : 'border-slate-300 bg-white'"
  >
    <Handle type="target" :position="Position.Left" class="!size-2 !border-0 !bg-slate-500" />
    <p class="truncate text-sm font-semibold text-slate-900">{{ data.name || 'اطلاعات ناقص' }}</p>
    <p class="mt-1 truncate text-xs text-slate-600">
      {{ data.deviceType || 'اطلاعات ناقص' }}
    </p>
    <p class="mt-1 truncate text-xs text-slate-500">{{ data.siteName || '—' }}</p>
    <Handle type="source" :position="Position.Right" class="!size-2 !border-0 !bg-slate-500" />
  </div>
</template>
