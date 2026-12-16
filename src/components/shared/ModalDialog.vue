<script setup>
import { nextTick, onBeforeUnmount, ref, watch } from 'vue'

const props = defineProps({
  open: { type: Boolean, default: false },
  title: { type: String, required: true },
  closeDisabled: { type: Boolean, default: false },
})

const emit = defineEmits(['close'])
const dialog = ref(null)
let previouslyFocusedElement

function onKeydown(event) {
  if (event.key === 'Escape' && !props.closeDisabled) {
    emit('close')
    return
  }

  if (event.key !== 'Tab') return

  const focusable = dialog.value?.querySelectorAll(
    'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
  )
  if (!focusable?.length) {
    event.preventDefault()
    dialog.value?.focus()
    return
  }

  const first = focusable[0]
  const last = focusable[focusable.length - 1]

  if (event.shiftKey && document.activeElement === first) {
    event.preventDefault()
    last.focus()
  } else if (!event.shiftKey && document.activeElement === last) {
    event.preventDefault()
    first.focus()
  }
}

watch(
  () => props.open,
  async (open) => {
    if (open) {
      previouslyFocusedElement = document.activeElement
      window.addEventListener('keydown', onKeydown)
      await nextTick()
      const firstFocusable = dialog.value?.querySelector(
        'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])',
      )
      const focusTarget = firstFocusable ?? dialog.value
      focusTarget?.focus()
    } else {
      window.removeEventListener('keydown', onKeydown)
      previouslyFocusedElement?.focus?.()
      previouslyFocusedElement = undefined
    }
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown)
  previouslyFocusedElement?.focus?.()
})
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="ui-modal-backdrop" @click.self="!closeDisabled && emit('close')">
      <section
        class="ui-modal"
        role="dialog"
        aria-modal="true"
        :aria-label="title"
        ref="dialog"
        tabindex="-1"
        @keydown="onKeydown"
      >
        <header class="border-b border-slate-200 px-5 py-4">
          <h2 class="text-lg font-semibold">{{ title }}</h2>
        </header>
        <div class="p-5">
          <slot />
        </div>
        <footer v-if="$slots.footer" class="border-t border-slate-200 px-5 py-4">
          <slot name="footer" />
        </footer>
      </section>
    </div>
  </Teleport>
</template>
