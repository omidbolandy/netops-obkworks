<script setup>
import { RouterLink } from 'vue-router'

defineProps({
  items: { type: Array, default: () => [] },
  label: { type: String, required: true },
})
</script>

<template>
  <nav v-if="items.length" class="ui-breadcrumbs" :aria-label="label">
    <ol>
      <li v-for="(item, index) in items" :key="`${item.label}-${index}`">
        <RouterLink
          v-if="item.to && index < items.length - 1"
          :to="item.to"
        >
          {{ item.label }}
        </RouterLink>
        <span v-else :aria-current="index === items.length - 1 ? 'page' : undefined">
          {{ item.label }}
        </span>
        <span v-if="index < items.length - 1" class="ui-breadcrumb-separator" aria-hidden="true">/</span>
      </li>
    </ol>
  </nav>
</template>
