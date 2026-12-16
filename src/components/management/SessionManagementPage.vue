<script setup>
import { computed, onMounted, ref } from 'vue'
import { authApi } from '../../api/auth.js'
import { t } from '../../i18n'
import { useLanguageStore } from '../../stores/language.js'
import {
  formatSessionTimestamp,
  getOtherSessions,
  getRevocationResultKey,
  getSessionViewState,
} from '../../management/sessionLogic.js'
import BaseButton from '../shared/BaseButton.vue'
import EmptyState from '../shared/EmptyState.vue'

const language = useLanguageStore()
const sessions = ref([])
const loading = ref(true)
const pending = ref(false)
const errorKey = ref('')
const noticeKey = ref('')
const noticeCount = ref(0)
const otherSessions = computed(() => getOtherSessions(sessions.value))
const viewState = computed(() => getSessionViewState({
  loading: loading.value,
  error: errorKey.value,
  sessions: sessions.value,
}))

function showError(error) {
  if (error?.code === 'SESSION_NOT_FOUND') return t('management.sessionErrors.sessionNotFound')
  return t('management.requestFailed')
}

function formatTimestamp(value) {
  return formatSessionTimestamp(value, language.locale) ?? t('management.timestampUnavailable')
}

async function loadSessions() {
  loading.value = true
  errorKey.value = ''
  try {
    const response = await authApi.listSessions()
    if (!Array.isArray(response?.sessions)) throw new Error('Session list response is invalid')
    sessions.value = response.sessions
  } catch (cause) {
    errorKey.value = showError(cause)
  } finally {
    loading.value = false
  }
}

async function revokeSession(session) {
  if (pending.value || session.isCurrent !== false) return
  if (!window.confirm(`${t('management.confirmSingleSessionRevoke')} ${formatTimestamp(session.createdAt)}?`)) return

  pending.value = true
  errorKey.value = ''
  noticeKey.value = ''
  try {
    await authApi.revokeSession(session.id)
    noticeKey.value = 'singleSessionRevoked'
    await loadSessions()
  } catch (cause) {
    errorKey.value = showError(cause)
  } finally {
    pending.value = false
  }
}

async function revokeOtherSessions() {
  if (pending.value || otherSessions.value.length === 0) return
  if (!window.confirm(t('management.confirmOtherSessionsRevoke'))) return

  pending.value = true
  errorKey.value = ''
  noticeKey.value = ''
  try {
    const response = await authApi.revokeOtherSessions()
    if (!Number.isSafeInteger(response?.revokedCount) || response.revokedCount < 0) {
      throw new Error('Session revocation response is invalid')
    }
    noticeCount.value = response.revokedCount
    noticeKey.value = getRevocationResultKey(noticeCount.value)
    await loadSessions()
  } catch (cause) {
    errorKey.value = showError(cause)
  } finally {
    pending.value = false
  }
}

onMounted(loadSessions)
</script>

<template>
  <section class="page-stack">
    <div class="flex flex-wrap items-center justify-between gap-3">
      <p class="max-w-3xl text-sm leading-6 text-slate-600">{{ t('management.sessionsDescription') }}</p>
      <BaseButton variant="danger" :disabled="pending || loading || otherSessions.length === 0"
        @click="revokeOtherSessions">
        {{ t('management.revokeOtherSessions') }}
      </BaseButton>
    </div>

    <p v-if="pending" class="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-800" role="status">
      {{ t('management.sessionOperationInProgress') }}
    </p>
    <p v-if="noticeKey" class="rounded-lg border border-green-200 bg-green-50 p-3 text-sm text-green-800" role="status">
      {{ noticeKey === 'sessionsRevokedCount'
        ? `${noticeCount} ${t(`management.${noticeKey}`)}`
        : t(`management.${noticeKey}`) }}
    </p>
    <div v-if="errorKey" class="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800" role="alert">
      {{ errorKey }}
      <BaseButton class="ms-3" variant="secondary" :disabled="loading" @click="loadSessions">
        {{ t('management.retry') }}
      </BaseButton>
    </div>

    <div v-if="viewState === 'loading'" class="ui-card ui-card-body text-sm text-slate-600" role="status">
      {{ t('management.sessionsLoading') }}
    </div>
    <EmptyState v-else-if="viewState === 'empty'"
      :title="t('management.sessionsEmptyTitle')" :description="t('management.sessionsEmpty')" />
    <div v-else-if="viewState === 'ready'" class="session-list">
      <article v-for="session in sessions" :key="session.id"
        class="ui-card session-card"
        :class="{ 'is-current': session.isCurrent }">
        <dl class="session-card-details">
          <div>
            <dt class="text-slate-500">{{ t('management.sessionCreated') }}</dt>
            <dd class="font-medium">{{ formatTimestamp(session.createdAt) }}</dd>
          </div>
          <div>
            <dt class="text-slate-500">{{ t('management.sessionLastActivity') }}</dt>
            <dd class="font-medium">{{ formatTimestamp(session.lastSeenAt) }}</dd>
          </div>
          <div>
            <dt class="text-slate-500">{{ t('management.sessionExpires') }}</dt>
            <dd class="font-medium">{{ formatTimestamp(session.expiresAt) }}</dd>
          </div>
        </dl>
        <div class="flex flex-wrap items-center gap-3">
          <span v-if="session.isCurrent" class="session-current-badge">
            {{ t('management.currentSession') }}
          </span>
          <BaseButton v-else-if="session.isCurrent === false" variant="danger"
            :disabled="pending" @click="revokeSession(session)">
            {{ t('management.revokeSession') }}
          </BaseButton>
        </div>
      </article>
    </div>
  </section>
</template>
