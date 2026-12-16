<script setup>
import { RouterLink } from 'vue-router'
import { t } from '../../i18n'
</script>

<template>
  <section class="not-found-page" aria-labelledby="not-found-title">
    <div class="not-found-card">
      <div class="not-found-copy">
        <p class="not-found-status">{{ t('public.notFound.status') }}</p>
        <h1 id="not-found-title">{{ t('public.notFound.heading') }}</h1>
        <p class="not-found-description">{{ t('public.notFound.description') }}</p>
        <div class="not-found-actions">
          <RouterLink class="ui-button ui-button-primary not-found-home" to="/">
            {{ t('public.notFound.backHome') }}
          </RouterLink>
          <RouterLink class="not-found-features" to="/features">
            {{ t('public.notFound.exploreFeatures') }}
          </RouterLink>
        </div>
      </div>

      <svg
        class="not-found-illustration"
        viewBox="0 0 420 300"
        fill="none"
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="not-found-surface" x1="25" y1="18" x2="387" y2="286" gradientUnits="userSpaceOnUse">
            <stop stop-color="#fff" />
            <stop offset="1" stop-color="#ECF4FF" />
          </linearGradient>
          <pattern id="not-found-grid" width="22" height="22" patternUnits="userSpaceOnUse">
            <circle cx="1" cy="1" r="1" fill="#AFC5E2" />
          </pattern>
          <filter id="not-found-node-shadow" x="-30%" y="-30%" width="160%" height="180%" color-interpolation-filters="sRGB">
            <feDropShadow dx="0" dy="6" stdDeviation="7" flood-color="#203B61" flood-opacity=".12" />
          </filter>
        </defs>
        <rect x="8" y="8" width="404" height="284" rx="30" fill="url(#not-found-surface)" />
        <rect x="8.5" y="8.5" width="403" height="283" rx="29.5" stroke="#D9E6F5" />
        <rect x="22" y="22" width="376" height="256" rx="22" fill="url(#not-found-grid)" opacity=".34" />
        <circle cx="210" cy="150" r="104" stroke="#DCE8F7" stroke-width="1.5" />
        <circle cx="210" cy="150" r="78" stroke="#E6EEF8" stroke-width="1.5" stroke-dasharray="3 8" />

        <path d="M99 150H156M264 150H321" stroke="#B8CAE1" stroke-width="6" stroke-linecap="round" />
        <path d="M103 150H154M266 150H317" stroke="#7FA5D7" stroke-width="2" stroke-linecap="round" />
        <path d="M210 73V108M210 192V227" stroke="#B8CAE1" stroke-width="4" stroke-linecap="round" stroke-dasharray="3 8" />
        <path d="M210 78V103M210 197V222" stroke="#7FA5D7" stroke-width="2" stroke-linecap="round" stroke-dasharray="2 7" />
        <circle cx="128" cy="150" r="4" fill="#2563EB" />
        <circle cx="292" cy="150" r="4" fill="#0F766E" />

        <g filter="url(#not-found-node-shadow)">
          <rect x="29" y="119" width="76" height="62" rx="19" fill="#fff" />
          <rect x="29.75" y="119.75" width="74.5" height="60.5" rx="18.25" stroke="#C9DDF8" stroke-width="1.5" />
          <rect x="48" y="136" width="38" height="28" rx="8" fill="#EAF2FF" />
          <path d="M55 144H79M55 150H69" stroke="#2563EB" stroke-width="2.5" stroke-linecap="round" />
          <circle cx="57" cy="157" r="1.8" fill="#2563EB" />
          <circle cx="64" cy="157" r="1.8" fill="#8AA9D4" />

          <rect x="315" y="119" width="76" height="62" rx="19" fill="#fff" />
          <rect x="315.75" y="119.75" width="74.5" height="60.5" rx="18.25" stroke="#BFE5DC" stroke-width="1.5" />
          <rect x="334" y="136" width="38" height="28" rx="8" fill="#E7F7F3" />
          <path d="M341 144H365M341 150H355" stroke="#0F766E" stroke-width="2.5" stroke-linecap="round" />
          <circle cx="343" cy="157" r="1.8" fill="#0F766E" />
          <circle cx="350" cy="157" r="1.8" fill="#82C8B9" />
        </g>

        <g filter="url(#not-found-node-shadow)">
          <circle cx="210" cy="53" r="20" fill="#fff" />
          <circle cx="210" cy="53" r="19.25" stroke="#CADBF0" stroke-width="1.5" />
          <circle cx="210" cy="53" r="7" fill="#E6EFFB" stroke="#7FA5D7" stroke-width="2" />
          <circle cx="210" cy="247" r="20" fill="#fff" />
          <circle cx="210" cy="247" r="19.25" stroke="#CADBF0" stroke-width="1.5" />
          <circle cx="210" cy="247" r="7" fill="#C8EEE7" stroke="#65AA9C" stroke-width="2" />
        </g>

        <circle cx="210" cy="150" r="49" fill="#DCE9F9" opacity=".55" />
        <g filter="url(#not-found-node-shadow)">
          <circle cx="210" cy="150" r="41" fill="#fff" />
          <circle cx="210" cy="150" r="40.25" stroke="#C9DAF0" stroke-width="1.5" />
          <circle cx="210" cy="150" r="31" fill="#F5F9FF" />
          <circle cx="210" cy="150" r="30.25" stroke="#E1EBF7" stroke-width="1.5" />
          <rect x="192" y="132" width="36" height="36" rx="12" fill="#fff" stroke="#D6E4F5" stroke-width="1.5" />
          <path d="M202 142L218 158M218 142L202 158" stroke="#2563EB" stroke-width="4.5" stroke-linecap="round" />
        </g>
        <circle cx="239" cy="122" r="8" fill="#C8EEE7" stroke="#fff" stroke-width="3" />
      </svg>
    </div>
  </section>
</template>
