<script setup>
import { t } from '../../i18n'
import PageHeader from '../shared/PageHeader.vue'
import BaseButton from '../shared/BaseButton.vue'
</script>

<template>
  <section class="page-stack">
    <PageHeader :eyebrow="t('management.accessControl')" :title="t('management.accessDenied')" />
    <div class="ui-card">
      <div class="ui-card-body">
        <p class="text-sm leading-6 text-slate-600">{{ t('management.accessDeniedDescription') }}</p>
        <RouterLink class="ui-button ui-button-primary mt-5" :to="{ name: 'app-dashboard' }">
          {{ t('management.returnDashboard') }}
        </RouterLink>
      </div>
    </div>
  </section>
</template>
