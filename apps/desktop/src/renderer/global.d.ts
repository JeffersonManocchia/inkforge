import type { InkforgeAPI } from '../../electron/preload'

declare global {
  interface Window {
    inkforge: InkforgeAPI
  }
}

export {}
