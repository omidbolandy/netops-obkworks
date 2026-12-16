<script setup>
defineProps({
  title: { type: String, required: true },
  description: { type: String, default: '' },
})
</script>

<template>
  <section class="ui-state ui-state-error" role="alert">
    <h2 class="ui-state-title">{{ title }}</h2>
    <p v-if="description" class="ui-state-description">{{ description }}</p>
    <div v-if="$slots.actions" class="ui-state-actions">
      <slot name="actions" />
    </div>
  </section>
</template>
