import assert from 'node:assert/strict'
import test from 'node:test'
import { getLoginErrorMessage } from './loginFlow.js'
import { translate } from '../../i18n/translations.js'

function localize(locale) {
  return (key) => translate(locale, key)
}

test('presents a neutral localized wait message for a positive Retry-After value', () => {
  const english = getLoginErrorMessage(
    { status: 429, retryAfter: '30' },
    localize('en'),
    'en',
  )
  const persian = getLoginErrorMessage(
    { status: 429, retryAfter: '30' },
    localize('fa'),
    'fa',
  )

  assert.equal(english, 'Sign-in is temporarily unavailable. Please wait 30 seconds before trying again.')
  assert.equal(persian, 'ورود موقتاً در دسترس نیست. لطفاً ۳۰ ثانیه صبر کنید و سپس دوباره تلاش کنید.')
  assert.doesNotMatch(english + persian, /email|account|credential/i)
})

test('supports a valid HTTP-date Retry-After value', () => {
  const retryAfter = new Date(Date.now() + 5 * 60_000).toUTCString()
  const message = getLoginErrorMessage(
    { status: 429, retryAfter },
    localize('en'),
    'en',
  )

  assert.match(message, /Please wait \d+ seconds before trying again\./)
})

test('uses a neutral later message when Retry-After is missing or invalid', () => {
  for (const retryAfter of [null, 'soon', '-3', '0', '1.5', '9007199254740992']) {
    assert.equal(getLoginErrorMessage({
      status: 429,
      retryAfter,
    }, localize('en')), translate('en', 'login.errors.rateLimited'))
  }
})

test('preserves existing generic and known authentication error messages', () => {
  assert.equal(getLoginErrorMessage({
    status: 401,
    code: 'INVALID_CREDENTIALS',
    retryAfter: '30',
  }, localize('en')), translate('en', 'login.errors.invalidCredentials'))
  assert.equal(getLoginErrorMessage({
    status: 503,
    code: 'API_ERROR',
  }, localize('fa')), translate('fa', 'login.errors.generic'))
})
