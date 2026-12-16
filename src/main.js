import { createApp } from 'vue'
import { createPinia } from 'pinia'
import { createAppRouter } from './router'
import { useLanguageStore } from './stores/language'
import { useAuthStore } from './stores/auth'
import './style.css'
import App from './App.vue'

const pinia = createPinia()
const language = useLanguageStore(pinia)
language.initialize()
const auth = useAuthStore(pinia)
void auth.initialize()
const router = createAppRouter(pinia)

createApp(App).use(pinia).use(router).mount('#app')
