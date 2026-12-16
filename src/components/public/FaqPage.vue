<script setup>
import { computed } from 'vue'
import { ChevronDown, CircleHelp } from '@lucide/vue'
import { t } from '../../i18n'

const faqItems = computed(() => Array.from({ length: 11 }, (_, index) => {
  const key = `question${index + 1}`
  const translationKey = `public.faqPage.items.${key}`

  return {
    id: index + 1,
    number: t(`${translationKey}.number`),
    question: t(`${translationKey}.question`),
    answer: t(`${translationKey}.answer`),
    bullets: t(`${translationKey}.bullets`),
    note: t(`${translationKey}.note`),
  }
}))
</script>

<template>
  <div class="faq-page">
    <section class="faq-hero" aria-labelledby="faq-title">
      <div class="faq-container faq-hero-inner">
        <p class="faq-eyebrow"><CircleHelp aria-hidden="true" />{{ t('public.faqPage.hero.eyebrow') }}</p>
        <h1 id="faq-title">{{ t('public.faqPage.hero.title') }}</h1>
        <p>{{ t('public.faqPage.hero.description') }}</p>
      </div>
    </section>

    <section class="faq-content" :aria-label="t('public.faqPage.listLabel')">
      <div class="faq-container faq-list">
        <details
          v-for="(item, index) in faqItems"
          :key="item.id"
          class="faq-item"
          :open="index === 0"
        >
          <summary>
            <span class="faq-number" aria-hidden="true">{{ item.number }}</span>
            <h2>{{ item.question }}</h2>
            <ChevronDown class="faq-chevron" aria-hidden="true" />
          </summary>
          <div class="faq-answer">
            <p>{{ item.answer }}</p>
            <ul v-if="item.bullets.length">
              <li v-for="bullet in item.bullets" :key="bullet">{{ bullet }}</li>
            </ul>
            <p v-if="item.note" class="faq-note">{{ item.note }}</p>
          </div>
        </details>
      </div>
    </section>
  </div>
</template>
