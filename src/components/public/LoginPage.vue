<script setup>
import { computed, ref } from 'vue'
import { Globe, LockKeyhole, Mail, Send } from '@lucide/vue'
import { useAuthStore } from '../../stores/auth'
import { useLanguageStore } from '../../stores/language.js'
import { useRoute, useRouter } from 'vue-router'
import { t } from '../../i18n'
import BaseButton from '../shared/BaseButton.vue'
import BaseInput from '../shared/BaseInput.vue'
import UiCard from '../shared/UiCard.vue'
import { getLoginErrorMessage, submitLogin } from './loginFlow.js'

const auth = useAuthStore()
const language = useLanguageStore()
const route = useRoute()
const router = useRouter()
const email = ref('')
const password = ref('')
const submitting = ref(false)

const errorMessage = computed(() => getLoginErrorMessage(auth.error, t, language.locale))

async function submit() {
  if (submitting.value || auth.status === 'initializing') return
  submitting.value = true

  try {
    await submitLogin({
      auth,
      credentials: { email: email.value.trim(), password: password.value },
      redirect: route.query.redirect,
      router,
      onAuthenticated() {
        password.value = ''
      },
    })
  } catch {
    // The store exposes only a safe error code and status for presentation.
  } finally {
    submitting.value = false
  }
}
</script>

<template>
  <section class="login-page">
    <div class="login-container">
      <header class="login-heading">
        <p class="login-eyebrow"><LockKeyhole aria-hidden="true" />{{ t('login.welcome') }}</p>
        <h1>{{ t('login.title') }}</h1>
        <p>{{ t('login.description') }}</p>
      </header>

      <UiCard class="login-card">
        <form class="login-form" @submit.prevent="submit">
          <BaseInput
            id="login-email"
            v-model="email"
            type="email"
            autocomplete="username"
            :label="t('login.email')"
            :placeholder="t('login.emailPlaceholder')"
            required
          />
          <BaseInput
            id="login-password"
            v-model="password"
            type="password"
            autocomplete="current-password"
            :label="t('login.password')"
            :placeholder="t('login.passwordPlaceholder')"
            required
          />
          <p v-if="errorMessage" class="login-error" role="alert">
            {{ errorMessage }}
          </p>
          <BaseButton class="login-submit" type="submit" :disabled="submitting || auth.status === 'initializing'">
            {{ submitting ? t('login.signingIn') : t('login.submit') }}
          </BaseButton>
          <BaseButton
            v-if="auth.status === 'error'"
            class="login-retry"
            variant="secondary"
            type="button"
            :disabled="submitting || auth.status === 'initializing'"
            @click="auth.retryInitialization"
          >
            {{ t('login.retry') }}
          </BaseButton>
        </form>

        <section class="login-demo" aria-labelledby="login-demo-title">
          <div class="login-demo-copy">
            <span class="login-demo-mark" aria-hidden="true"><Globe /></span>
            <div>
              <p class="login-demo-eyebrow">{{ t('login.demo.eyebrow') }}</p>
              <h2 id="login-demo-title">{{ t('login.demo.title') }}</h2>
              <p>{{ t('login.demo.description') }}</p>
            </div>
          </div>
          <a
            class="login-demo-primary"
            href="https://www.obkworks.tr/contact"
            target="_blank"
            rel="noopener noreferrer"
            :aria-label="t('login.demo.primaryAria')"
          >
            <span class="login-demo-primary-icon" aria-hidden="true"><Globe /></span>
            <span class="login-demo-primary-copy">
              <strong>{{ t('login.demo.primaryLabel') }}</strong>
              <span>{{ t('login.demo.primaryDescription') }}</span>
              <span class="login-demo-primary-action">{{ t('login.demo.primaryAction') }}</span>
            </span>
          </a>
          <nav class="login-demo-links" :aria-label="t('login.demo.linksLabel')">
            <a class="login-demo-link" href="mailto:omidbolandy@gmail.com">
              <span class="login-demo-icon" aria-hidden="true"><Mail /></span>
              <span>
                <small>{{ t('login.demo.email') }}</small>
                <strong dir="ltr">omidbolandy@gmail.com</strong>
              </span>
            </a>
            <a
              class="login-demo-link"
              href="https://t.me/obkWorksBot"
              target="_blank"
              rel="noopener noreferrer"
              :aria-label="t('login.demo.telegramAria')"
            >
              <span class="login-demo-icon" aria-hidden="true"><Send /></span>
              <span>
                <small>{{ t('login.demo.telegram') }}</small>
                <strong dir="ltr">obkWorksBot</strong>
              </span>
            </a>
          </nav>
        </section>
      </UiCard>
    </div>
  </section>
</template>
