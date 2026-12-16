<script setup>
defineProps({
  status: {
    type: String,
    default: 'neutral',
    validator: (value) => ['success', 'warning', 'danger', 'info', 'neutral'].includes(value),
  },
})
</script>

<template>
  <span class="ui-badge" :class="`ui-badge-${status}`">
    <slot />
  </span>
</template>
