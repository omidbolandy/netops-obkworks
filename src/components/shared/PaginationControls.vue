<script setup>
import { computed } from 'vue'
import { t } from '../../i18n'
import { getPaginationState } from '../../management/viewLogic.js'
import BaseButton from './BaseButton.vue'

const props = defineProps({
  pagination: { type: Object, required: true },
  offset: { type: Number, required: true },
  itemCount: { type: Number, required: true },
  loading: { type: Boolean, default: false },
})

const paginationState = computed(() => getPaginationState(props.pagination, props.offset))

defineEmits(['previous', 'next'])
</script>

<template>
  <nav class="ui-pagination" :aria-label="t('management.pagination')">
    <BaseButton variant="secondary" :disabled="loading || !paginationState.hasPrevious" @click="$emit('previous')">
      {{ t('management.previous') }}
    </BaseButton>
    <span class="ui-pagination-count" aria-live="polite">
      {{ itemCount ? offset + 1 : 0 }}–{{ offset + itemCount }}
    </span>
    <BaseButton variant="secondary" :disabled="loading || !paginationState.hasNext" @click="$emit('next')">
      {{ t('management.next') }}
    </BaseButton>
  </nav>
</template>
