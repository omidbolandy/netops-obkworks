<script setup>
import { computed } from 'vue'
import { RouterLink } from 'vue-router'
import {
  ArrowRight,
  Cable,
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
  { key: 'inventory', icon: MapPin, title: t('public.home.capabilities.inventory.title'), description: t('public.home.capabilities.inventory.description') },
  { key: 'devices', icon: Router, title: t('public.home.capabilities.devices.title'), description: t('public.home.capabilities.devices.description') },
  { key: 'connectivity', icon: Cable, title: t('public.home.capabilities.connectivity.title'), description: t('public.home.capabilities.connectivity.description') },
  { key: 'ipam', icon: Globe, title: t('public.home.capabilities.ipam.title'), description: t('public.home.capabilities.ipam.description') },
  { key: 'vlans', icon: Tags, title: t('public.home.capabilities.vlans.title'), description: t('public.home.capabilities.vlans.description') },
  { key: 'racks', icon: Server, title: t('public.home.capabilities.racks.title'), description: t('public.home.capabilities.racks.description') },
  { key: 'roles', icon: ShieldCheck, title: t('public.home.capabilities.roles.title'), description: t('public.home.capabilities.roles.description') },
])

const organizationBenefits = computed(() => [
  { title: t('public.home.value.items.centralized.title'), description: t('public.home.value.items.centralized.description') },
  { title: t('public.home.value.items.documentation.title'), description: t('public.home.value.items.documentation.description') },
  { title: t('public.home.value.items.relationships.title'), description: t('public.home.value.items.relationships.description') },
  { title: t('public.home.value.items.logical.title'), description: t('public.home.value.items.logical.description') },
  { title: t('public.home.value.items.access.title'), description: t('public.home.value.items.access.description') },
])

const ecosystemSites = computed(() => [
  {
    key: 'obkworks',
    href: 'https://www.obkworks.tr',
    title: t('public.home.ecosystem.sites.obkworks.title'),
    description: t('public.home.ecosystem.sites.obkworks.description'),
  },
  {
    key: 'invoice',
    href: 'https://invoice.obkworks.tr',
    title: t('public.home.ecosystem.sites.invoice.title'),
    description: t('public.home.ecosystem.sites.invoice.description'),
  },
  {
    key: 'sla',
    href: 'https://sla.obkworks.tr',
    title: t('public.home.ecosystem.sites.sla.title'),
    description: t('public.home.ecosystem.sites.sla.description'),
  },
  {
    key: 'topology',
    href: 'https://topology.obkworks.tr',
    title: t('public.home.ecosystem.sites.topology.title'),
    description: t('public.home.ecosystem.sites.topology.description'),
  },
])
</script>

<template>
  <div class="home-page">
    <section class="home-hero" aria-labelledby="home-hero-title">
      <div class="home-hero-inner">
        <div class="home-hero-copy">
          <p class="home-eyebrow"><Network aria-hidden="true" />{{ t('public.home.eyebrow') }}</p>
          <h1 id="home-hero-title" class="home-hero-title">{{ t('public.home.hero.title') }}</h1>
          <p class="home-hero-description">{{ t('public.home.hero.description') }}</p>
          <div class="home-hero-actions" :aria-label="t('public.home.hero.actionsLabel')">
            <RouterLink class="ui-button ui-button-primary home-primary-action" to="/login">
              {{ t('public.home.hero.signIn') }}
              <ArrowRight class="home-action-icon" aria-hidden="true" />
            </RouterLink>
            <RouterLink class="ui-button ui-button-secondary home-secondary-action" to="/features">
              {{ t('public.home.hero.explore') }}
            </RouterLink>
          </div>
        </div>

        <div class="home-hero-visual">
          <svg viewBox="0 0 620 470" role="img" :aria-label="t('public.home.hero.illustrationAlt')">
            <rect x="20" y="20" width="580" height="430" rx="24" fill="#E6EFFB" stroke="#B5D9F5" />
            <rect x="46" y="58" width="528" height="354" rx="18" fill="#ffffff" stroke="#cbd7e6" />
            <path d="M310 160V178M310 238L166 286M310 238L454 286M166 286V332M454 286V332" fill="none" stroke="#94a3b8" stroke-width="4" stroke-linecap="round" />
            <path d="M310 238V286" fill="none" stroke="#0f766e" stroke-width="4" stroke-dasharray="9 8" />

            <g transform="translate(254 82)">
              <rect width="112" height="78" rx="10" fill="#101b2e" />
              <rect x="12" y="12" width="88" height="32" rx="5" fill="#1d4ed8" />
              <circle cx="24" cy="58" r="4" fill="#5eead4" /><circle cx="43" cy="58" r="4" fill="#94a3b8" /><circle cx="62" cy="58" r="4" fill="#94a3b8" />
            </g>

            <g transform="translate(112 286)">
              <rect width="108" height="74" rx="10" fill="#17243b" />
              <rect x="10" y="10" width="88" height="24" rx="4" fill="#2563eb" />
              <circle cx="20" cy="51" r="5" fill="#5eead4" /><circle cx="40" cy="51" r="5" fill="#94a3b8" /><circle cx="60" cy="51" r="5" fill="#94a3b8" /><circle cx="80" cy="51" r="5" fill="#94a3b8" />
            </g>

            <g transform="translate(400 286)">
              <rect width="108" height="74" rx="10" fill="#17243b" />
              <rect x="10" y="10" width="88" height="24" rx="4" fill="#2563eb" />
              <circle cx="20" cy="51" r="5" fill="#5eead4" /><circle cx="40" cy="51" r="5" fill="#94a3b8" /><circle cx="60" cy="51" r="5" fill="#94a3b8" /><circle cx="80" cy="51" r="5" fill="#94a3b8" />
            </g>

            <g transform="translate(252 286)">
              <rect width="116" height="132" rx="10" fill="#f1f5f9" stroke="#c7d2e0" />
              <rect x="12" y="14" width="92" height="26" rx="4" fill="#101b2e" /><rect x="12" y="48" width="92" height="26" rx="4" fill="#17243b" /><rect x="12" y="82" width="92" height="26" rx="4" fill="#17243b" />
              <circle cx="24" cy="27" r="4" fill="#5eead4" /><circle cx="24" cy="61" r="4" fill="#5eead4" /><circle cx="24" cy="95" r="4" fill="#5eead4" />
            </g>

            <g fill="#ffffff" stroke="#bfd0e5" stroke-width="2">
              <circle cx="70" cy="208" r="28" /><circle cx="550" cy="208" r="28" /><circle cx="310" cy="208" r="30" />
            </g>
            <g fill="none" stroke="#2563eb" stroke-width="3">
              <circle cx="70" cy="208" r="10" /><circle cx="550" cy="208" r="10" /><circle cx="310" cy="208" r="12" />
            </g>
            <path d="M98 208H280M340 208H522" fill="none" stroke="#2563eb" stroke-width="4" stroke-linecap="round" />
          </svg>
        </div>
      </div>
    </section>

    <section class="home-section home-overview" aria-labelledby="home-overview-title">
      <div class="home-section-inner">
        <div class="home-section-heading home-section-heading-centered">
          <p class="home-section-eyebrow">{{ t('public.home.overview.eyebrow') }}</p>
          <h2 id="home-overview-title">{{ t('public.home.overview.title') }}</h2>
        </div>
        <p class="home-overview-description">{{ t('public.home.overview.description') }}</p>
        <div class="home-overview-principles">
          <article v-for="item in ['organization', 'relationships', 'documentation', 'visibility']" :key="item">
            <span class="home-principle-mark" aria-hidden="true"></span>
            <h3>{{ t(`public.home.overview.principles.${item}.title`) }}</h3>
            <p>{{ t(`public.home.overview.principles.${item}.description`) }}</p>
          </article>
        </div>
      </div>
    </section>

    <section class="home-section" aria-labelledby="home-capabilities-title">
      <div class="home-section-inner">
        <div class="home-section-heading">
          <p class="home-section-eyebrow">{{ t('public.home.capabilities.eyebrow') }}</p>
          <h2 id="home-capabilities-title">{{ t('public.home.capabilities.title') }}</h2>
          <p>{{ t('public.home.capabilities.description') }}</p>
        </div>
        <div class="home-capability-grid">
          <article v-for="capability in capabilities" :key="capability.key" class="home-capability-card">
            <div class="home-capability-icon"><component :is="capability.icon" aria-hidden="true" /></div>
            <h3>{{ capability.title }}</h3>
            <p>{{ capability.description }}</p>
            <RouterLink
              :to="capability.key === 'roles' ? '/features' : '/features'"
              class="home-text-link"
              :aria-label="`${t('public.home.capabilities.linkPrefix')} ${capability.title} ${t('public.home.capabilities.linkSuffix')}`"
            >
              {{ t('public.home.capabilities.learnMore') }}<ArrowRight aria-hidden="true" />
            </RouterLink>
          </article>
        </div>
      </div>
    </section>

    <section class="home-section home-explore" aria-labelledby="home-explore-title">
      <div class="home-section-inner">
        <div class="home-section-heading">
          <p class="home-section-eyebrow">{{ t('public.home.explore.eyebrow') }}</p>
          <h2 id="home-explore-title">{{ t('public.home.explore.title') }}</h2>
        </div>

        <div class="home-panel-grid">
          <article class="home-capability-panel">
            <div class="home-panel-copy">
              <p class="home-panel-kicker">01</p>
              <h3>{{ t('public.home.explore.network.title') }}</h3>
              <p>{{ t('public.home.explore.network.description') }}</p>
              <div class="home-panel-tags">
                <span>{{ t('public.home.explore.network.tags.sites') }}</span>
                <span>{{ t('public.home.explore.network.tags.interfaces') }}</span>
              </div>
            </div>
            <svg viewBox="0 0 520 260" role="img" :aria-label="t('public.home.explore.network.alt')">
              <rect x="12" y="12" width="496" height="236" rx="16" fill="#E6EFFB" stroke="#B5D9F5" />
              <path d="M126 146H230M290 146H394M260 146V74M260 146V218" fill="none" stroke="#94a3b8" stroke-width="3" />
              <rect x="74" y="112" width="104" height="68" rx="8" fill="#17243b" /><rect x="208" y="112" width="104" height="68" rx="8" fill="#101b2e" /><rect x="342" y="112" width="104" height="68" rx="8" fill="#17243b" />
              <rect x="216" y="38" width="88" height="54" rx="8" fill="#B5D9F5" /><rect x="216" y="218" width="88" height="30" rx="7" fill="#0f766e" />
              <circle cx="126" cy="146" r="8" fill="#5eead4" /><circle cx="260" cy="146" r="8" fill="#5eead4" /><circle cx="394" cy="146" r="8" fill="#5eead4" />
            </svg>
          </article>

          <article class="home-capability-panel">
            <div class="home-panel-copy">
              <p class="home-panel-kicker">02</p>
              <h3>{{ t('public.home.explore.ipam.title') }}</h3>
              <p>{{ t('public.home.explore.ipam.description') }}</p>
              <div class="home-panel-tags">
                <span>{{ t('public.home.explore.ipam.tags.prefixes') }}</span>
                <span>{{ t('public.home.explore.ipam.tags.vlans') }}</span>
              </div>
            </div>
            <svg viewBox="0 0 520 260" role="img" :aria-label="t('public.home.explore.ipam.alt')">
              <rect x="12" y="12" width="496" height="236" rx="16" fill="#E6EFFB" stroke="#B5D9F5" />
              <rect x="58" y="58" width="404" height="144" rx="12" fill="#D3E4FA" stroke="#B5D9F5" />
              <rect x="82" y="82" width="168" height="96" rx="8" fill="#ffffff" stroke="#93c5fd" /><rect x="270" y="82" width="168" height="96" rx="8" fill="#C8EEE7" stroke="#99c7bd" />
              <path d="M250 130H270" stroke="#64748b" stroke-width="3" stroke-dasharray="7 6" />
              <rect x="104" y="104" width="124" height="18" rx="5" fill="#1d4ed8" /><rect x="104" y="138" width="124" height="18" rx="5" fill="#B5D9F5" /><rect x="292" y="104" width="124" height="18" rx="5" fill="#0f766e" /><rect x="292" y="138" width="124" height="18" rx="5" fill="#C8EEE7" />
            </svg>
          </article>

          <article class="home-capability-panel">
            <div class="home-panel-copy">
              <p class="home-panel-kicker">03</p>
              <h3>{{ t('public.home.explore.physical.title') }}</h3>
              <p>{{ t('public.home.explore.physical.description') }}</p>
              <div class="home-panel-tags">
                <span>{{ t('public.home.explore.physical.tags.racks') }}</span>
                <span>{{ t('public.home.explore.physical.tags.placements') }}</span>
              </div>
            </div>
            <svg viewBox="0 0 520 260" role="img" :aria-label="t('public.home.explore.physical.alt')">
              <rect x="12" y="12" width="496" height="236" rx="16" fill="#E6EFFB" stroke="#B5D9F5" />
              <rect x="112" y="46" width="296" height="168" rx="10" fill="#17243b" /><rect x="128" y="62" width="264" height="136" rx="6" fill="#101b2e" />
              <g fill="#B5D9F5"><rect x="148" y="74" width="224" height="20" rx="4" /><rect x="148" y="104" width="224" height="20" rx="4" /><rect x="148" y="134" width="224" height="20" rx="4" /><rect x="148" y="164" width="224" height="20" rx="4" /></g>
              <g fill="#5eead4"><circle cx="162" cy="84" r="4" /><circle cx="162" cy="114" r="4" /><circle cx="162" cy="144" r="4" /><circle cx="162" cy="174" r="4" /></g>
              <path d="M408 214H112" stroke="#94a3b8" stroke-width="4" stroke-linecap="round" />
            </svg>
          </article>

          <article class="home-capability-panel">
            <div class="home-panel-copy">
              <p class="home-panel-kicker">04</p>
              <h3>{{ t('public.home.explore.roles.title') }}</h3>
              <p>{{ t('public.home.explore.roles.description') }}</p>
              <div class="home-panel-tags">
                <span>{{ t('public.home.explore.roles.tags.admin') }}</span>
                <span>{{ t('public.home.explore.roles.tags.engineer') }}</span>
                <span>{{ t('public.home.explore.roles.tags.viewer') }}</span>
              </div>
            </div>
            <svg viewBox="0 0 520 260" role="img" :aria-label="t('public.home.explore.roles.alt')">
              <rect x="12" y="12" width="496" height="236" rx="16" fill="#E6EFFB" stroke="#B5D9F5" />
              <path d="M260 88V132M260 132L138 178M260 132L382 178" stroke="#94a3b8" stroke-width="3" />
              <rect x="214" y="42" width="92" height="58" rx="10" fill="#101b2e" /><rect x="92" y="178" width="92" height="58" rx="10" fill="#2563eb" /><rect x="336" y="178" width="92" height="58" rx="10" fill="#0f766e" />
              <circle cx="260" cy="71" r="10" fill="#5eead4" /><circle cx="138" cy="207" r="10" fill="#dbeafe" /><circle cx="382" cy="207" r="10" fill="#ccfbf1" />
            </svg>
          </article>
        </div>
      </div>
    </section>

    <section class="home-section home-value" aria-labelledby="home-value-title">
      <div class="home-section-inner">
        <div class="home-section-heading">
          <p class="home-section-eyebrow">{{ t('public.home.value.eyebrow') }}</p>
          <h2 id="home-value-title">{{ t('public.home.value.title') }}</h2>
        </div>
        <div class="home-value-grid">
          <article v-for="(item, index) in organizationBenefits" :key="item.title">
            <span class="home-value-number">{{ String(index + 1).padStart(2, '0') }}</span>
            <h3>{{ item.title }}</h3>
            <p>{{ item.description }}</p>
          </article>
        </div>
      </div>
    </section>

    <section class="home-section home-ecosystem" aria-labelledby="home-ecosystem-title">
      <div class="home-section-inner">
        <div class="home-section-heading home-section-heading-centered">
          <p class="home-section-eyebrow">{{ t('public.home.ecosystem.eyebrow') }}</p>
          <h2 id="home-ecosystem-title">{{ t('public.home.ecosystem.title') }}</h2>
          <p>{{ t('public.home.ecosystem.description') }}</p>
        </div>

        <div class="home-ecosystem-grid">
          <a
            v-for="site in ecosystemSites"
            :key="site.key"
            :href="site.href"
            target="_blank"
            rel="noopener noreferrer"
            class="home-ecosystem-card"
            :class="`home-ecosystem-card-${site.key}`"
          >
            <span class="home-ecosystem-icon" aria-hidden="true">
              <svg v-if="site.key === 'obkworks'" viewBox="0 0 64 64" fill="none">
                <circle cx="32" cy="32" r="22" fill="#101b2e" />
                <path d="M32 10c6 6 9 13.2 9 22s-3 16-9 22c-6-6-9-13.2-9-22s3-16 9-22Z" stroke="#5eead4" stroke-width="2.2" fill="none" />
                <path d="M10 32h44M14.5 20h35M14.5 44h35" stroke="#2563eb" stroke-width="2.2" stroke-linecap="round" />
              </svg>
              <svg v-else-if="site.key === 'invoice'" viewBox="0 0 64 64" fill="none">
                <rect x="14" y="8" width="36" height="48" rx="6" fill="#101b2e" />
                <rect x="21" y="18" width="22" height="5" rx="2.5" fill="#5eead4" />
                <rect x="21" y="29" width="22" height="4" rx="2" fill="#2563eb" />
                <rect x="21" y="37" width="14" height="4" rx="2" fill="#2563eb" />
                <circle cx="44" cy="46" r="10" fill="#0f766e" />
                <path d="M39.5 46.3l3 3 6-6.4" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none" />
              </svg>
              <svg v-else-if="site.key === 'sla'" viewBox="0 0 64 64" fill="none">
                <path d="M32 8l20 7v15c0 13-8.5 21.5-20 26-11.5-4.5-20-13-20-26V15l20-7Z" fill="#101b2e" />
                <path d="M32 8l20 7v15c0 13-8.5 21.5-20 26V8Z" fill="#17243b" />
                <path d="M22 32l7 7 13-14" stroke="#5eead4" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none" />
              </svg>
              <svg v-else viewBox="0 0 64 64" fill="none">
                <path d="M32 16v12M32 44v-8M32 36L18 46M32 36l14 10" stroke="#94a3b8" stroke-width="2.4" stroke-linecap="round" />
                <circle cx="32" cy="12" r="6" fill="#2563eb" />
                <circle cx="18" cy="50" r="6" fill="#0f766e" />
                <circle cx="46" cy="50" r="6" fill="#0f766e" />
                <circle cx="32" cy="36" r="5" fill="#101b2e" />
              </svg>
            </span>

            <h3>{{ site.title }}</h3>
            <p>{{ site.description }}</p>

            <span class="home-ecosystem-link">
              {{ t('public.home.ecosystem.visit') }}
              <ArrowRight class="home-action-icon" aria-hidden="true" />
            </span>
          </a>
        </div>
      </div>
    </section>

    <section class="home-final-cta" aria-labelledby="home-final-title">
      <div class="home-final-inner public-final-cta-panel">
        <div class="public-final-cta-copy">
          <p class="home-section-eyebrow">{{ t('public.home.final.eyebrow') }}</p>
          <h2 id="home-final-title">{{ t('public.home.final.title') }}</h2>
          <p>{{ t('public.home.final.description') }}</p>
        </div>
        <div class="home-final-actions public-final-cta-actions">
          <RouterLink class="ui-button ui-button-primary" to="/login">{{ t('public.home.final.signIn') }}</RouterLink>
          <RouterLink class="ui-button ui-button-secondary" to="/features">{{ t('public.home.final.explore') }}</RouterLink>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.home-ecosystem-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 1.5rem;
  margin-top: 2.5rem;
}

.home-ecosystem-card {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.6rem;
  padding: 1.75rem 1.5rem;
  border-radius: 1.1rem;
  background: #ffffff;
  border: 1px solid #e2e8f0;
  text-decoration: none;
  color: inherit;
  transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease;
}

.home-ecosystem-card:hover,
.home-ecosystem-card:focus-visible {
  transform: translateY(-4px);
  border-color: #B5D9F5;
  box-shadow: 0 16px 32px -18px rgba(16, 27, 46, 0.35);
}

.home-ecosystem-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 56px;
  height: 56px;
  border-radius: 14px;
  background: #E6EFFB;
}

.home-ecosystem-icon svg {
  width: 36px;
  height: 36px;
}

.home-ecosystem-card h3 {
  margin: 0;
  font-size: 1.05rem;
  font-weight: 600;
  color: #101b2e;
}

.home-ecosystem-card p {
  margin: 0;
  font-size: 0.92rem;
  line-height: 1.6;
  color: #55657d;
}

.home-ecosystem-link {
  margin-top: auto;
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  font-size: 0.9rem;
  font-weight: 600;
  color: #2563eb;
}

.home-ecosystem-link .home-action-icon {
  width: 16px;
  height: 16px;
  transition: transform 0.2s ease;
}

.home-ecosystem-card:hover .home-ecosystem-link .home-action-icon {
  transform: translateX(4px);
}

.home-ecosystem-link .home-action-icon:dir(rtl) {
  transform: scaleX(-1);
}

.home-ecosystem-card:hover .home-ecosystem-link .home-action-icon:dir(rtl) {
  transform: scaleX(-1) translateX(4px);
}
</style>
