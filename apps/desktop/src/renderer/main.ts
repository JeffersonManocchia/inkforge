import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import WindowApp from './WindowApp.vue'
import './styles.css'

const params = new URLSearchParams(window.location.search)
const Root = params.get('win') ? WindowApp : App
const pinia = createPinia()
createApp(Root).use(pinia).mount('#app')

if (import.meta.env.DEV) {
  // 仅开发模式：挂出 store 便于调试与自动化验收（生产构建不包含）
  void import('./store').then(({ useStore }) => {
    ;(window as unknown as Record<string, unknown>).__inkforgeStore = useStore(pinia)
  })
}
