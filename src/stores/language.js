import { defineStore } from 'pinia'

const storageKey = 'obk-netops-language'

function getSavedLanguage() {
  return localStorage.getItem(storageKey) === 'fa' ? 'fa' : 'en'
}

export const useLanguageStore = defineStore('language', {
  state: () => ({
    locale: getSavedLanguage(),
  }),
  getters: {
    direction: (state) => (state.locale === 'fa' ? 'rtl' : 'ltr'),
  },
  actions: {
    setLanguage(locale) {
      if (locale !== 'en' && locale !== 'fa') return

      this.locale = locale
      localStorage.setItem(storageKey, locale)
      document.documentElement.lang = locale
      document.documentElement.dir = locale === 'fa' ? 'rtl' : 'ltr'
    },
    initialize() {
      this.setLanguage(this.locale)
    },
  },
})
