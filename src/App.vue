<script setup>
import { watchEffect } from 'vue'
import { useRoute } from 'vue-router'
import { translate } from './i18n/translations'
import { useLanguageStore } from './stores/language'

const route = useRoute()
const language = useLanguageStore()
const siteOrigin = 'https://netops.obkworks.tr'
const socialImageUrl = new URL('/og-image.png', siteOrigin).href

function setMetaContent(selector, attribute, content, tagName = 'meta') {
  let element = document.head.querySelector(selector)

  if (!element) {
    element = document.createElement(tagName)
    if (tagName === 'meta') {
      const [attributeName, attributeValue] = selector.match(/\[([^=]+)="([^"]+)"\]/).slice(1)
      element.setAttribute(attributeName, attributeValue)
    } else {
      element.setAttribute('rel', 'canonical')
    }
    document.head.append(element)
  }

  element.setAttribute(attribute, content)
}

watchEffect(() => {
  const pageKey = route.meta.pageKey
  const titleKey = route.meta.titleKey
  const translatedTitle = pageKey
    ? translate(language.locale, `public.pages.${pageKey}.title`)
    : titleKey
      ? translate(language.locale, titleKey)
      : 'obk NetOps'
  const pageTitle = translatedTitle.includes('obk NetOps')
    ? translatedTitle
    : `${translatedTitle} · obk NetOps`
  const description = pageKey
    ? translate(language.locale, `public.pages.${pageKey}.description`)
    : route.name === 'login'
      ? translate(language.locale, 'login.description')
      : translate(language.locale, 'public.footerDescription')
  const imageAlt = `${translate(language.locale, 'brand.name')} — ${translate(language.locale, 'brand.tagline')}`
  const locale = language.locale === 'fa' ? 'fa_IR' : 'en_US'
  const isNotFound = route.name === 'public-not-found'
  const isManagementRoute = route.matched.some((record) => record.path === '/app')
  const isPublicIndexableRoute = route.matched.some((record) => record.path === '/')
    && !isNotFound
    && !isManagementRoute
  const robots = route.meta.robots
    ?? (isNotFound || isManagementRoute ? 'noindex, nofollow' : 'index, follow')
  const canonicalUrl = isPublicIndexableRoute
    ? new URL(route.path, siteOrigin).href
    : null
  const socialUrl = new URL(route.path, siteOrigin).href

  document.title = pageTitle
  setMetaContent('meta[name="description"]', 'content', description)

  const canonicalElement = document.head.querySelector('link[rel="canonical"]')
  if (canonicalUrl) {
    setMetaContent('link[rel="canonical"]', 'href', canonicalUrl, 'link')
  } else if (canonicalElement) {
    canonicalElement.remove()
  }
  setMetaContent('meta[property="og:title"]', 'content', pageTitle)
  setMetaContent('meta[property="og:description"]', 'content', description)
  setMetaContent('meta[property="og:type"]', 'content', 'website')
  setMetaContent('meta[property="og:url"]', 'content', socialUrl)
  setMetaContent('meta[property="og:site_name"]', 'content', 'obk NetOps')
  setMetaContent('meta[property="og:locale"]', 'content', locale)
  setMetaContent('meta[property="og:image"]', 'content', socialImageUrl)
  setMetaContent('meta[property="og:image:secure_url"]', 'content', socialImageUrl)
  setMetaContent('meta[property="og:image:type"]', 'content', 'image/png')
  setMetaContent('meta[property="og:image:width"]', 'content', '1200')
  setMetaContent('meta[property="og:image:height"]', 'content', '630')
  setMetaContent('meta[property="og:image:alt"]', 'content', imageAlt)
  setMetaContent('meta[name="twitter:card"]', 'content', 'summary_large_image')
  setMetaContent('meta[name="twitter:title"]', 'content', pageTitle)
  setMetaContent('meta[name="twitter:description"]', 'content', description)
  setMetaContent('meta[name="twitter:image"]', 'content', socialImageUrl)
  setMetaContent('meta[name="twitter:image:alt"]', 'content', imageAlt)
  setMetaContent('meta[name="robots"]', 'content', robots)
})
</script>

<template>
  <RouterView />
</template>
