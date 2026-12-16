import { useLanguageStore } from '../stores/language'
import { translate } from './translations'

export function t(key) {
  const language = useLanguageStore()
  return translate(language.locale, key)
}
