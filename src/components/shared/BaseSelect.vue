<script setup>
defineProps({
  id: { type: String, required: true },
  label: { type: String, default: '' },
  ariaLabel: { type: String, default: '' },
  modelValue: { type: [String, Number], default: '' },
  options: { type: Array, default: () => [] },
  error: { type: String, default: '' },
  dir: { type: String, default: undefined },
  chevron: { type: Boolean, default: false },
})

defineEmits(['update:modelValue'])
</script>

<template>
  <div>
    <label v-if="label" class="ui-label" :for="id">{{ label }}</label>
    <div :class="['ui-select-wrap', { 'ui-select-wrap-chevron': chevron }]">
      <select
        :id="id"
        class="ui-select"
        :value="modelValue"
        :aria-label="ariaLabel || undefined"
        :aria-invalid="Boolean(error)"
        :aria-describedby="error ? `${id}-error` : undefined"
        :dir="dir"
        @change="$emit('update:modelValue', $event.target.value)"
      >
        <option v-for="option in options" :key="option.value" :value="option.value">
          {{ option.label }}
        </option>
      </select>
      <svg
        v-if="chevron"
        class="ui-select-chevron"
        aria-hidden="true"
        viewBox="0 0 20 20"
        fill="none"
      >
        <path d="m5 7.5 5 5 5-5" />
      </svg>
    </div>
    <p v-if="error" :id="`${id}-error`" class="ui-field-error" role="alert">
      {{ error }}
    </p>
  </div>
</template>
