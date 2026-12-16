<script setup>
import { ref, watch } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { Menu, X } from '@lucide/vue'
import LanguageSwitcher from '../shared/LanguageSwitcher.vue'
import { t } from '../../i18n'

const route = useRoute()
const mobileOpen = ref(false)
const menuButton = ref(null)

function closeMenuAndRestoreFocus() {
  if (!mobileOpen.value) return
  mobileOpen.value = false
  menuButton.value?.focus()
}

watch(() => route.fullPath, () => {
  mobileOpen.value = false
})
</script>

<template>
  <header class="public-header" @keydown.esc.stop.prevent="closeMenuAndRestoreFocus">
    <div class="public-nav">
      <RouterLink class="public-nav-brand" to="/" :aria-label="`${t('brand.name').replace(/^obk\s+/i, '')} — ${t('brand.tagline')}`">
        <span class="public-nav-brand-copy">
          <span class="public-nav-brand-heading">
            <img class="public-nav-logo" src="/obk-logo.png" alt="" aria-hidden="true" />
            <span class="public-nav-brand-separator" aria-hidden="true">|</span>
            <span class="public-nav-brand-name">{{ t('brand.name').replace(/^obk\s+/i, '') }}</span>
          </span>
          <span class="public-nav-brand-tagline">{{ t('brand.tagline') }}</span>
        </span>
      </RouterLink>

      <button
        ref="menuButton"
        class="public-menu-toggle"
        type="button"
        :aria-label="mobileOpen ? t('public.navigation.closeMenu') : t('public.navigation.openMenu')"
        :aria-expanded="mobileOpen"
        aria-controls="public-navigation-panel"
        @click="mobileOpen = !mobileOpen"
      >
        <X v-if="mobileOpen" aria-hidden="true" />
        <Menu v-else aria-hidden="true" />
      </button>

      <div id="public-navigation-panel" class="public-nav-panel" :class="{ 'public-nav-panel-open': mobileOpen }">
        <nav class="public-nav-links" :aria-label="t('public.navigation.label')">
          <RouterLink class="public-nav-link" exact-active-class="public-nav-link-active" to="/">
            {{ t('public.navigation.home') }}
          </RouterLink>
          <RouterLink class="public-nav-link" active-class="public-nav-link-active" to="/features">
            {{ t('public.navigation.features') }}
          </RouterLink>
          <RouterLink class="public-nav-link" active-class="public-nav-link-active" to="/about">
            {{ t('public.navigation.about') }}
          </RouterLink>
          <RouterLink class="public-nav-link" active-class="public-nav-link-active" to="/faq">
            {{ t('public.navigation.faq') }}
          </RouterLink>
          <RouterLink class="public-nav-link" active-class="public-nav-link-active" to="/contact">
            {{ t('public.navigation.contact') }}
          </RouterLink>
        </nav>
        <div class="public-nav-actions">
          <RouterLink class="public-nav-login ui-button ui-button-primary" to="/login">
            {{ t('public.navigation.signIn') }}
          </RouterLink>
          <LanguageSwitcher />
        </div>
      </div>
    </div>
  </header>
</template>
