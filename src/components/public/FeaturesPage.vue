<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  Cable,
  EthernetPort,
  Globe,
  MapPin,
  Network,
  Router,
  Server,
  ShieldCheck,
  Tags,
} from '@lucide/vue'
import { t } from '../../i18n'

const capabilities = computed(() => [
  { key: 'sites', icon: MapPin },
  { key: 'devices', icon: Router },
  { key: 'connectivity', icon: Cable },
  { key: 'ipam', icon: Globe },
  { key: 'vlans', icon: Tags },
  { key: 'racks', icon: Server },
  { key: 'roles', icon: ShieldCheck },
])

const relationships = computed(() => [
  'sitesDevices',
  'devicesInterfaces',
  'interfacesConnections',
  'interfacesAddresses',
  'interfacesVlans',
  'racksDevices',
])

function list(key, count) {
  return Array.from({ length: count }, (_, index) =>
    t(`public.featuresPage.capabilities.${key}.items.${index}`))
}
</script>

<template>
  <div class="features-page">
    <section class="features-hero" aria-labelledby="features-hero-title">
      <div class="features-container features-hero-inner">
        <div class="features-hero-copy">
          <p class="features-eyebrow"><Network aria-hidden="true" />{{ t('public.featuresPage.hero.eyebrow') }}</p>
          <h1 id="features-hero-title">{{ t('public.featuresPage.hero.title') }}</h1>
          <p class="features-lead">{{ t('public.featuresPage.hero.description') }}</p>
          <div class="features-actions">
            <RouterLink class="ui-button ui-button-primary features-primary-action" to="/login">
              {{ t('public.featuresPage.hero.signIn') }}
              <ArrowRight class="features-action-icon" aria-hidden="true" />
            </RouterLink>
            <a class="ui-button ui-button-secondary" href="#features-capabilities">
              {{ t('public.featuresPage.hero.explore') }}
            </a>
          </div>
        </div>

        <div class="features-map" role="img" :aria-label="t('public.featuresPage.hero.diagramAlt')">
          <div class="features-map-site">
            <MapPin aria-hidden="true" />
            <span>{{ t('public.featuresPage.diagram.site') }}</span>
          </div>
          <div class="features-map-branch">
            <span class="features-map-line" aria-hidden="true"></span>
            <div class="features-map-device">
              <Router aria-hidden="true" />
              <span>{{ t('public.featuresPage.diagram.device') }}</span>
            </div>
            <span class="features-map-line" aria-hidden="true"></span>
            <div class="features-map-interface">
              <EthernetPort aria-hidden="true" />
              <span>{{ t('public.featuresPage.diagram.interface') }}</span>
            </div>
          </div>
          <span class="features-map-line features-map-record-line" aria-hidden="true"></span>
          <div class="features-map-records">
            <span class="features-map-record-connection">{{ t('public.featuresPage.diagram.connection') }}</span>
            <span class="features-map-record-address">{{ t('public.featuresPage.diagram.address') }}</span>
            <span class="features-map-record-vlan">{{ t('public.featuresPage.diagram.vlan') }}</span>
          </div>
        </div>
      </div>
    </section>

    <section id="features-capabilities" class="features-capabilities" aria-labelledby="features-capabilities-title">
      <div class="features-container">
        <header class="features-section-heading">
          <p class="features-section-eyebrow">{{ t('public.featuresPage.capabilitiesEyebrow') }}</p>
          <h2 id="features-capabilities-title">{{ t('public.featuresPage.capabilitiesTitle') }}</h2>
          <p>{{ t('public.featuresPage.capabilitiesDescription') }}</p>
        </header>

        <div class="features-grid">
          <article
            v-for="(capability, index) in capabilities"
            :key="capability.key"
            class="features-card"
            :class="`features-card-${capability.key}`"
          >
            <div class="features-card-icon"><component :is="capability.icon" aria-hidden="true" /></div>
            <p class="features-card-number">{{ String(index + 1).padStart(2, '0') }}</p>
            <h3>{{ t(`public.featuresPage.capabilities.${capability.key}.title`) }}</h3>
            <p class="features-card-description">
              {{ t(`public.featuresPage.capabilities.${capability.key}.description`) }}
            </p>
            <ul>
              <li
                v-for="item in list(capability.key, capability.key === 'connectivity' ? 5 : capability.key === 'ipam' ? 6 : 5)"
                :key="item"
              >
                {{ item }}
              </li>
            </ul>
            <aside v-if="capability.key === 'connectivity'" class="features-note">
              <strong>{{ t('public.featuresPage.capabilities.connectivity.noteTitle') }}</strong>
              <p>{{ t('public.featuresPage.capabilities.connectivity.note') }}</p>
            </aside>
            <div v-if="capability.key === 'roles'" class="features-role-list">
              <div v-for="role in ['admin', 'engineer', 'viewer']" :key="role">
                <strong>{{ t(`public.featuresPage.roles.${role}.title`) }}</strong>
                <span>{{ t(`public.featuresPage.roles.${role}.description`) }}</span>
              </div>
              <p class="features-role-note">{{ t('public.featuresPage.capabilities.roles.note') }}</p>
            </div>
          </article>
        </div>
      </div>
    </section>

    <section class="features-relationships" aria-labelledby="features-relationships-title">
      <div class="features-container features-relationships-inner">
        <div class="features-relationships-copy">
          <p class="features-section-eyebrow">{{ t('public.featuresPage.relationshipsEyebrow') }}</p>
          <h2 id="features-relationships-title">{{ t('public.featuresPage.relationshipsTitle') }}</h2>
          <p>{{ t('public.featuresPage.relationshipsDescription') }}</p>
        </div>
        <ul class="features-relationship-list">
          <li v-for="item in relationships" :key="item">
            <span class="features-relationship-mark" aria-hidden="true"></span>
            {{ t(`public.featuresPage.relationships.${item}`) }}
          </li>
        </ul>
      </div>
    </section>

    <section class="features-final" aria-labelledby="features-final-title">
      <div class="features-container features-final-inner public-final-cta-panel">
        <div class="public-final-cta-copy">
          <p class="features-final-eyebrow">{{ t('public.featuresPage.final.eyebrow') }}</p>
          <h2 id="features-final-title">{{ t('public.featuresPage.final.title') }}</h2>
          <p>{{ t('public.featuresPage.final.description') }}</p>
        </div>
        <div class="features-actions features-final-actions public-final-cta-actions">
          <RouterLink class="ui-button ui-button-primary" to="/login">
            {{ t('public.featuresPage.final.signIn') }}
            <ArrowRight class="features-action-icon" aria-hidden="true" />
          </RouterLink>
          <RouterLink class="ui-button ui-button-secondary" to="/">
            {{ t('public.featuresPage.final.backHome') }}
          </RouterLink>
        </div>
      </div>
    </section>
  </div>
</template>
