<script setup>
import {
  Boxes,
  Cable,
  CodeXml,
  Globe,
  GraduationCap,
  Lightbulb,
  Mail,
  MapPin,
  Router,
  Send,
  Server,
  Tags,
} from '@lucide/vue'
import { t } from '../../i18n'

const concepts = [
  { key: 'sites', icon: MapPin },
  { key: 'devices', icon: Router },
  { key: 'connectivity', icon: Cable },
  { key: 'addressing', icon: Globe },
  { key: 'vlans', icon: Tags },
  { key: 'physical', icon: Server },
]

const contacts = [
  { key: 'email', href: 'mailto:omidbolandy@gmail.com', icon: Mail },
  { key: 'github', href: 'https://github.com/omidbolandy', icon: null },
  { key: 'linkedin', href: 'https://www.linkedin.com/in/omid-bolandy', icon: null },
  { key: 'telegram', href: 'https://t.me/obkWorksBot', icon: Send },
  { key: 'website', href: 'https://obkworks.tr', icon: Globe },
]
</script>

<template>
  <div class="about-page">
    <section class="about-hero" aria-labelledby="about-title">
      <div class="about-container about-hero-inner">
        <div class="about-hero-copy">
          <p class="about-eyebrow"><Boxes aria-hidden="true" />{{ t('public.aboutPage.hero.eyebrow') }}</p>
          <h1 id="about-title">{{ t('public.aboutPage.hero.title') }}</h1>
          <p class="about-lead">{{ t('public.aboutPage.hero.description') }}</p>
        </div>
        <div class="about-hero-mark" aria-hidden="true">
          <span class="about-hero-mark-orbit about-hero-mark-orbit-outer"></span>
          <span class="about-hero-mark-orbit about-hero-mark-orbit-inner"></span>
          <div class="about-hero-brand">
            <img src="/obk-logo.png" alt="" />
            <span class="about-hero-brand-divider"></span>
            <span class="about-hero-brand-name"><strong>NetOps</strong></span>
          </div>
          <span class="about-hero-brand-caption">{{ t('public.aboutPage.hero.brandTagline') }}</span>
        </div>
      </div>
    </section>

    <section class="about-purpose" aria-labelledby="about-purpose-title">
      <div class="about-container about-purpose-inner">
        <div class="about-purpose-icon" aria-hidden="true"><Lightbulb /></div>
        <div>
          <p class="about-section-eyebrow">{{ t('public.aboutPage.purpose.eyebrow') }}</p>
          <h2 id="about-purpose-title">{{ t('public.aboutPage.purpose.title') }}</h2>
          <p>{{ t('public.aboutPage.purpose.description') }}</p>
        </div>
      </div>
    </section>

    <section class="about-approach" aria-labelledby="about-approach-title">
      <div class="about-container">
        <header class="about-section-heading">
          <p class="about-section-eyebrow">{{ t('public.aboutPage.approach.eyebrow') }}</p>
          <h2 id="about-approach-title">{{ t('public.aboutPage.approach.title') }}</h2>
          <p>{{ t('public.aboutPage.approach.description') }}</p>
        </header>
        <div class="about-concept-grid">
          <article v-for="concept in concepts" :key="concept.key" class="about-concept">
            <span class="about-concept-icon"><component :is="concept.icon" aria-hidden="true" /></span>
            <h3>{{ t(`public.aboutPage.approach.concepts.${concept.key}.title`) }}</h3>
            <p>{{ t(`public.aboutPage.approach.concepts.${concept.key}.description`) }}</p>
          </article>
        </div>
        <p class="about-concept-note">
          <CodeXml aria-hidden="true" />
          {{ t('public.aboutPage.approach.note') }}
        </p>
      </div>
    </section>

    <section class="about-creator" aria-labelledby="about-creator-title">
      <div class="about-container">
        <header class="about-section-heading about-creator-heading">
          <p class="about-section-eyebrow">{{ t('public.aboutPage.creator.eyebrow') }}</p>
          <h2 id="about-creator-title">{{ t('public.aboutPage.creator.title') }}</h2>
        </header>
        <article class="about-creator-card">
          <div class="about-creator-identity">
            <div class="about-creator-logo-frame">
              <img src="/obk-logo.png" :alt="t('public.aboutPage.creator.logoAlt')" />
            </div>
            <div class="about-creator-name">
              <h3>{{ t('public.aboutPage.creator.name') }}</h3>
              <p>{{ t('public.aboutPage.creator.role') }}</p>
            </div>
            <div class="about-creator-education">
              <span><GraduationCap aria-hidden="true" /></span>
              <p>{{ t('public.aboutPage.creator.education') }}</p>
            </div>
          </div>
          <div class="about-creator-bio">
            <span class="about-creator-quote" aria-hidden="true">“</span>
            <p>{{ t('public.aboutPage.creator.biography') }}</p>
            <span class="about-creator-project">{{ t('public.aboutPage.creator.projectLabel') }}</span>
          </div>
        </article>
      </div>
    </section>

    <section class="about-contact" aria-labelledby="about-contact-title">
      <div class="about-container about-contact-inner">
        <header class="about-section-heading">
          <p class="about-section-eyebrow">{{ t('public.aboutPage.contact.eyebrow') }}</p>
          <h2 id="about-contact-title">{{ t('public.aboutPage.contact.title') }}</h2>
          <p>{{ t('public.aboutPage.contact.description') }}</p>
        </header>
        <nav class="about-contact-links" :aria-label="t('public.aboutPage.contact.title')">
          <a
            v-for="contact in contacts"
            :key="contact.key"
            class="about-contact-link"
            :href="contact.href"
            :target="contact.key === 'email' ? undefined : '_blank'"
            :rel="contact.key === 'email' ? undefined : 'noopener noreferrer'"
          >
            <span class="about-contact-icon" aria-hidden="true">
              <component v-if="contact.icon" :is="contact.icon" />
              <svg v-else-if="contact.key === 'github'" viewBox="0 0 24 24" focusable="false">
                <path fill="currentColor" d="M12 0C5.37 0 0 5.37 0 12c0 5.3 3.438 9.8 8.205 11.387.6.112.82-.262.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.09-.745.083-.73.083-.73 1.205.085 1.84 1.237 1.84 1.237 1.07 1.834 2.807 1.304 3.492.997.108-.776.42-1.305.763-1.605-2.665-.3-5.467-1.333-5.467-5.93 0-1.31.468-2.38 1.235-3.22-.124-.303-.535-1.523.117-3.176 0 0 1.008-.322 3.3 1.23.957-.266 1.983-.4 3.003-.405 1.02.005 2.047.139 3.006.405 2.29-1.552 3.296-1.23 3.296-1.23.653 1.653.242 2.873.119 3.176.77.84 1.233 1.91 1.233 3.22 0 4.61-2.807 5.625-5.48 5.92.43.372.814 1.102.814 2.222 0 1.605-.015 2.9-.015 3.293 0 .319.216.694.825.576C20.565 21.795 24 17.297 24 12c0-6.63-5.37-12-12-12" />
              </svg>
              <svg v-else viewBox="0 0 24 24" focusable="false">
                <path fill="currentColor" d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.35V9h3.414v1.561h.049c.476-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.124 2.062 2.062 0 0 1 0 4.124zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
              </svg>
            </span>
            <span class="about-contact-copy">
              <strong>{{ t(`public.aboutPage.contact.links.${contact.key}.label`) }}</strong>
              <small>{{ t(`public.aboutPage.contact.links.${contact.key}.value`) }}</small>
            </span>
          </a>
        </nav>
      </div>
    </section>
  </div>
</template>
