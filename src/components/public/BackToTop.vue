<script setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { t } from '../../i18n'

const route = useRoute()
const visible = ref(false)
const progress = ref(0)
const circumference = 2 * Math.PI * 21
const progressOffset = computed(() => circumference * (1 - progress.value))

let resizeObserver
let resizeFrame = 0
let scrollFrame = 0
let lastScrollY = -1
let lastScrollHeight = -1
let lastClientHeight = -1

function updateScrollState() {
  const scrollTop = window.scrollY || document.documentElement.scrollTop || 0
  const scrollHeight = document.documentElement.scrollHeight
  const clientHeight = document.documentElement.clientHeight
  const scrollableRange = scrollHeight - clientHeight
  const hasScrollableContent = scrollableRange > 160
  const visibilityThreshold = Math.min(300, scrollableRange * 0.65)
  const nextVisible = hasScrollableContent && scrollTop > visibilityThreshold
  const nextProgress = hasScrollableContent
    ? Math.min(1, Math.max(0, scrollTop / scrollableRange))
    : 0

  if (
    scrollTop !== lastScrollY
    || scrollHeight !== lastScrollHeight
    || clientHeight !== lastClientHeight
  ) {
    lastScrollY = scrollTop
    lastScrollHeight = scrollHeight
    lastClientHeight = clientHeight
    visible.value = nextVisible
    progress.value = nextProgress
  }
}

function scheduleScrollUpdate() {
  if (scrollFrame) return

  scrollFrame = window.requestAnimationFrame(() => {
    scrollFrame = 0
    updateScrollState()
  })
}

function scheduleResizeUpdate() {
  if (resizeFrame) return

  resizeFrame = window.requestAnimationFrame(() => {
    resizeFrame = 0
    updateScrollState()
  })
}

function scrollToTop() {
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches

  window.scrollTo({
    top: 0,
    behavior: reducedMotion ? 'auto' : 'smooth',
  })
}

onMounted(() => {
  window.addEventListener('scroll', scheduleScrollUpdate, { passive: true })
  window.addEventListener('resize', scheduleResizeUpdate, { passive: true })
  if ('ResizeObserver' in window) {
    resizeObserver = new ResizeObserver(scheduleResizeUpdate)
    resizeObserver.observe(document.documentElement)
    resizeObserver.observe(document.body)
  }
  updateScrollState()
})

watch(() => route.fullPath, scheduleScrollUpdate, { flush: 'post' })

onUnmounted(() => {
  window.removeEventListener('scroll', scheduleScrollUpdate)
  window.removeEventListener('resize', scheduleResizeUpdate)
  resizeObserver?.disconnect()

  if (scrollFrame) window.cancelAnimationFrame(scrollFrame)
  if (resizeFrame) window.cancelAnimationFrame(resizeFrame)
})
</script>

<template>
  <button
    v-if="visible"
    class="back-to-top"
    type="button"
    :aria-label="t('public.backToTop')"
    :title="t('public.backToTop')"
    @click="scrollToTop"
  >
    <svg
      class="back-to-top-progress"
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
    >
      <circle class="back-to-top-track" cx="24" cy="24" r="21" />
      <circle
        class="back-to-top-indicator"
        cx="24"
        cy="24"
        r="21"
        :stroke-dasharray="circumference"
        :stroke-dashoffset="progressOffset"
      />
    </svg>
    <svg class="back-to-top-arrow" viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <path d="M12 19V5m0 0L6.5 10.5M12 5l5.5 5.5" />
    </svg>
  </button>
</template>
