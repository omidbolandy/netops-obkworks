<script setup>
import { useLanguageStore } from '../../stores/language'
import { t } from '../../i18n'

const language = useLanguageStore()
</script>

<template>
  <div
    class="language-switcher"
    role="group"
    :aria-label="t('language.switch')"
  >
    <button
      class="language-switcher-option"
      :class="{ 'language-switcher-option-active': language.locale === 'en' }"
      type="button"
      :aria-pressed="language.locale === 'en'"
      @click="language.setLanguage('en')"
    >
      EN
    </button>
    <button
      class="language-switcher-option"
      :class="{ 'language-switcher-option-active': language.locale === 'fa' }"
      type="button"
      :aria-pressed="language.locale === 'fa'"
      @click="language.setLanguage('fa')"
    >
      فارسی
    </button>
  </div>
</template>
