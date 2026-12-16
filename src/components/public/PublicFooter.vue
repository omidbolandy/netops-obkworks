<script setup>
import { RouterLink } from 'vue-router'
import { Mail, Send } from '@lucide/vue'
import { t } from '../../i18n'

const currentYear = new Date().getFullYear()
</script>

<template>
  <footer class="public-footer">
    <div class="public-footer-inner">
      <div class="public-footer-brand">
        <RouterLink
          class="public-footer-brand-link"
          to="/"
          :aria-label="`${t('brand.name')} — ${t('brand.tagline')}`"
        >
          <span class="public-footer-brand-copy">
            <span class="public-footer-brand-heading">
              <img class="public-footer-logo" src="/obk-logo.png" alt="" aria-hidden="true" />
              <span class="public-footer-brand-separator" aria-hidden="true">|</span>
              <strong class="public-footer-brand-name">{{ t('brand.name') }}</strong>
            </span>
            <small class="public-footer-brand-tagline">{{ t('brand.tagline') }}</small>
          </span>
        </RouterLink>
        <p>{{ t('public.footerDescription') }}</p>
      </div>

      <nav class="public-footer-group" :aria-label="t('public.footerNavigation')">
        <h2>{{ t('public.footerProduct') }}</h2>
        <RouterLink to="/features">{{ t('public.navigation.features') }}</RouterLink>
        <RouterLink to="/about">{{ t('public.navigation.about') }}</RouterLink>
        <RouterLink to="/faq">{{ t('public.navigation.faq') }}</RouterLink>
        <RouterLink to="/contact">{{ t('public.navigation.contact') }}</RouterLink>
      </nav>

      <nav class="public-footer-group" :aria-label="t('public.footerInformation')">
        <h2>{{ t('public.footerInformation') }}</h2>
        <RouterLink to="/privacy">{{ t('public.navigation.privacy') }}</RouterLink>
        <RouterLink to="/login">{{ t('public.navigation.signIn') }}</RouterLink>
      </nav>

      <div class="public-footer-bottom">
        <p class="public-footer-copyright">© {{ currentYear }} {{ t('public.copyright') }}</p>
        <nav class="public-footer-social" :aria-label="t('public.social.label')">
          <a
            class="public-footer-social-link"
            href="https://www.linkedin.com/in/omid-bolandy"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="t('public.social.linkedin')"
          >
            <svg class="public-footer-social-brand-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path fill="currentColor" d="M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.35V9h3.414v1.561h.049c.476-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433a2.062 2.062 0 1 1 0-4.124 2.062 2.062 0 0 1 0 4.124zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" />
            </svg>
          </a>
          <a
            class="public-footer-social-link"
            href="https://t.me/obkWorksBot"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="t('public.social.telegram')"
          >
            <Send aria-hidden="true" focusable="false" />
          </a>
          <a
            class="public-footer-social-link"
            href="https://github.com/omidbolandy"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="t('public.social.github')"
          >
            <svg class="public-footer-social-brand-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
              <path fill="currentColor" d="M12 0C5.37 0 0 5.37 0 12c0 5.3 3.438 9.8 8.205 11.387.6.112.82-.262.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61-.546-1.387-1.333-1.756-1.333-1.756-1.09-.745.083-.73.083-.73 1.205.085 1.84 1.237 1.84 1.237 1.07 1.834 2.807 1.304 3.492.997.108-.776.42-1.305.763-1.605-2.665-.3-5.467-1.333-5.467-5.93 0-1.31.468-2.38 1.235-3.22-.124-.303-.535-1.523.117-3.176 0 0 1.008-.322 3.3 1.23.957-.266 1.983-.4 3.003-.405 1.02.005 2.047.139 3.006.405 2.29-1.552 3.296-1.23 3.296-1.23.653 1.653.242 2.873.119 3.176.77.84 1.233 1.91 1.233 3.22 0 4.61-2.807 5.625-5.48 5.92.43.372.814 1.102.814 2.222 0 1.605-.015 2.9-.015 3.293 0 .319.216.694.825.576C20.565 21.795 24 17.297 24 12c0-6.63-5.37-12-12-12" />
            </svg>
          </a>
          <a
            class="public-footer-social-link"
            href="mailto:omidbolandy@gmail.com"
            :aria-label="t('public.social.email')"
          >
            <Mail aria-hidden="true" focusable="false" />
          </a>
        </nav>
      </div>
    </div>
  </footer>
</template>
