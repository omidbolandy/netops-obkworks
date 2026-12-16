<script setup>
defineProps({
  variant: {
    type: String,
    default: 'primary',
    validator: (value) => ['primary', 'secondary', 'danger'].includes(value),
  },
  type: { type: String, default: 'button' },
  disabled: { type: Boolean, default: false },
})
</script>

<template>
  <button
    class="ui-button"
    :class="`ui-button-${variant}`"
    :type="type"
    :disabled="disabled"
  >
    <slot />
  </button>
</template>
