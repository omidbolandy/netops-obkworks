<script setup>
import { computed } from 'vue'
import { FileText, Mail, ShieldCheck } from '@lucide/vue'
import { t } from '../../i18n'

const sections = computed(() => Array.from({ length: 15 }, (_, index) => {
  const key = `section${index + 1}`
  const baseKey = `public.privacyPage.sections.${key}`

  return {
    id: index + 1,
    title: t(`${baseKey}.title`),
    paragraphs: t(`${baseKey}.paragraphs`),
    bullets: t(`${baseKey}.bullets`),
  }
}))
</script>

<template>
  <div class="privacy-page">
    <section class="privacy-hero" aria-labelledby="privacy-title">
      <div class="privacy-container privacy-hero-inner">
        <p class="privacy-eyebrow"><ShieldCheck aria-hidden="true" />{{ t('public.privacyPage.hero.eyebrow') }}</p>
        <h1 id="privacy-title">{{ t('public.privacyPage.hero.title') }}</h1>
        <p class="privacy-lead">{{ t('public.privacyPage.hero.description') }}</p>
      </div>
    </section>

    <div class="privacy-content">
      <div class="privacy-container privacy-layout">
        <aside class="privacy-contact" :aria-label="t('public.privacyPage.contact.label')">
          <div class="privacy-contact-icon" aria-hidden="true"><Mail /></div>
          <div>
            <p>{{ t('public.privacyPage.contact.label') }}</p>
            <a href="mailto:omidbolandy@gmail.com">omidbolandy@gmail.com</a>
          </div>
        </aside>

        <article class="privacy-document">
          <header class="privacy-document-header">
            <p><FileText aria-hidden="true" />{{ t('public.privacyPage.documentLabel') }}</p>
          </header>

          <section
            v-for="section in sections"
            :id="`privacy-section-${section.id}`"
            :key="section.id"
            class="privacy-section"
            :aria-labelledby="`privacy-section-title-${section.id}`"
          >
            <h2 :id="`privacy-section-title-${section.id}`">
              <span class="privacy-section-number" aria-hidden="true">{{ String(section.id).padStart(2, '0') }}</span>
              <span>{{ section.title }}</span>
            </h2>
            <template v-for="(paragraph, paragraphIndex) in section.paragraphs" :key="paragraphIndex">
              <p>{{ paragraph }}</p>
            </template>
            <ul v-if="section.bullets.length">
              <li v-for="bullet in section.bullets" :key="bullet">{{ bullet }}</li>
            </ul>
          </section>
        </article>
      </div>
    </div>
  </div>
</template>
