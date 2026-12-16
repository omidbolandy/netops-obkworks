<script setup>
import { RouterView } from 'vue-router'
import PublicHeader from './PublicHeader.vue'
import PublicFooter from './PublicFooter.vue'
import BackToTop from './BackToTop.vue'
import { t } from '../../i18n'
</script>

<template>
  <div class="public-shell">
    <a class="skip-to-content" href="#public-main">{{ t('public.skipToContent') }}</a>
    <PublicHeader />

    <main id="public-main" class="public-main" tabindex="-1">
      <RouterView />
    </main>

    <PublicFooter />
    <BackToTop />
  </div>
</template>
