import { createApp } from 'vue'
import { createPinia } from 'pinia'
import '../style.css'
import './preview.css'
import PreviewApp from './PreviewApp.vue'

const app = createApp(PreviewApp)
app.use(createPinia())
app.mount('#preview-app')
