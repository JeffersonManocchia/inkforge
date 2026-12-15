import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import WindowApp from './WindowApp.vue'
import './styles.css'

const params = new URLSearchParams(window.location.search)
const Root = params.get('win') ? WindowApp : App

createApp(Root).use(createPinia()).mount('#app')
