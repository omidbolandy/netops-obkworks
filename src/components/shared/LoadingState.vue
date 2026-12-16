<script setup>
defineProps({
  label: { type: String, required: true },
})
</script>

<template>
  <div class="ui-state ui-state-loading" role="status" aria-live="polite">
    <span class="size-4 animate-spin rounded-full border-2 border-brand-600 border-e-transparent" aria-hidden="true" />
    <span>{{ label }}</span>
  </div>
</template>
