<script setup>
import { useRoute } from 'vue-router'
import { computed } from 'vue'
import { t } from '../../i18n'

const route = useRoute()
const page = computed(() => ({
  title: t(`public.pages.${route.meta.pageKey}.title`),
  description: t(`public.pages.${route.meta.pageKey}.description`),
}))
</script>

<template>
  <section class="public-content public-hero">
    <p class="mb-4 text-sm font-semibold uppercase tracking-[0.12em] text-brand-700">
      {{ t('brand.name') }}
    </p>
    <h1 class="page-title max-w-3xl text-4xl sm:text-6xl">
      {{ page.title }}
    </h1>
    <p class="page-description max-w-2xl text-lg">
      {{ page.description }}
    </p>
    <RouterLink
      v-if="route.name === 'home'"
      class="ui-button ui-button-primary mt-8 w-fit"
      to="/login"
    >
      {{ t('public.signInToManagement') }}
    </RouterLink>
    <RouterLink
      v-else
      class="ui-button ui-button-secondary mt-8 w-fit"
      to="/"
    >
      {{ t('public.backHome') }}
    </RouterLink>
  </section>
</template>
