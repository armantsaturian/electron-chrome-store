// electron-chrome-store — Chrome extension & Web Store support for Electron
// MIT License — (c) 2026 ArcNext Labs

export { ElectronChromeExtensions } from './extensions'
export { installChromeWebStore } from './web-store/index'
export { installExtension, uninstallExtension, downloadExtension } from './web-store/installer'
export { loadAllExtensions } from './web-store/loader'
export { updateExtensions } from './web-store/updater'

export type {
  ExtensionOptions,
  WebStoreOptions,
  ChromeTabDetails,
  InstallDetails,
  ManagedExtension,
  ChromeManifest,
  ActionState,
} from './types'
