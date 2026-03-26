// electron-chrome-store — Shared API context type
// MIT License — (c) 2026 ArcNext Labs

import type { ExtensionRouter } from '../router'
import type { ExtensionStore } from '../store'
import type { Session } from 'electron'
import type { ExtensionOptions } from '../types'

export interface ApiContext {
  router: ExtensionRouter
  store: ExtensionStore
  session: Session
  options: ExtensionOptions
}
