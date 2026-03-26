/**
 * Main world chrome.* API injection.
 * Runs in extension pages to build and attach chrome.* namespaces that
 * proxy calls to the main process via the electronChromeStore bridge.
 */

import { ExtensionEvent } from './event'

type InvokeFn = (extensionId: string, method: string, ...args: unknown[]) => Promise<unknown>
type ExtEventCtor = typeof ExtensionEvent

// ---------------------------------------------------------------------------
// API factory functions
// ---------------------------------------------------------------------------

function createTabsApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  return {
    ...base,
    get: (tabId: number) => invoke(extId, 'tabs.get', tabId),
    query: (queryInfo: any) => invoke(extId, 'tabs.query', queryInfo),
    create: (props: any) => invoke(extId, 'tabs.create', props),
    update: (tabId: number, props: any) => invoke(extId, 'tabs.update', tabId, props),
    remove: (tabIds: number | number[]) => invoke(extId, 'tabs.remove', tabIds),
    reload: (tabId: number) => invoke(extId, 'tabs.reload', tabId),
    sendMessage: (tabId: number, msg: any) => invoke(extId, 'tabs.sendMessage', tabId, msg),
    executeScript: (tabId: number, details: any) =>
      invoke(extId, 'tabs.executeScript', tabId, details),
    onCreated: new ExtEvent('tabs.onCreated', extId),
    onRemoved: new ExtEvent('tabs.onRemoved', extId),
    onActivated: new ExtEvent('tabs.onActivated', extId),
    onUpdated: new ExtEvent('tabs.onUpdated', extId),
  }
}

function createRuntimeApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  return {
    ...base,
    getURL: (path: string) => `chrome-extension://${extId}/${path.replace(/^\//, '')}`,
    getManifest: () => invoke(extId, 'runtime.getManifest'),
    sendMessage: (msg: any, options?: any) => invoke(extId, 'runtime.sendMessage', msg, options),
    sendNativeMessage: (app: string, msg: any) =>
      invoke(extId, 'runtime.sendNativeMessage', app, msg),
    getPlatformInfo: () => invoke(extId, 'runtime.getPlatformInfo'),
    getBackgroundPage: () => invoke(extId, 'runtime.getBackgroundPage'),
    openOptionsPage: () => invoke(extId, 'runtime.openOptionsPage'),
    setUninstallURL: (url: string) => invoke(extId, 'runtime.setUninstallURL', url),
    reload: () => invoke(extId, 'runtime.reload'),
    connect: (connectInfo?: any) => invoke(extId, 'runtime.connect', connectInfo),
    onMessage: new ExtEvent('runtime.onMessage', extId),
    onInstalled: new ExtEvent('runtime.onInstalled', extId),
    onStartup: new ExtEvent('runtime.onStartup', extId),
    onConnect: new ExtEvent('runtime.onConnect', extId),
    onSuspend: new ExtEvent('runtime.onSuspend', extId),
  }
}

function createBrowserActionApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  return {
    ...base,
    setTitle: (details: any) => invoke(extId, 'browserAction.setTitle', details),
    getTitle: (details: any) => invoke(extId, 'browserAction.getTitle', details),
    setIcon: (details: any) => invoke(extId, 'browserAction.setIcon', details),
    setPopup: (details: any) => invoke(extId, 'browserAction.setPopup', details),
    getPopup: (details: any) => invoke(extId, 'browserAction.getPopup', details),
    setBadgeText: (details: any) => invoke(extId, 'browserAction.setBadgeText', details),
    getBadgeText: (details: any) => invoke(extId, 'browserAction.getBadgeText', details),
    setBadgeBackgroundColor: (details: any) =>
      invoke(extId, 'browserAction.setBadgeBackgroundColor', details),
    getBadgeBackgroundColor: (details: any) =>
      invoke(extId, 'browserAction.getBadgeBackgroundColor', details),
    enable: (tabId?: number) => invoke(extId, 'browserAction.enable', tabId),
    disable: (tabId?: number) => invoke(extId, 'browserAction.disable', tabId),
    onClicked: new ExtEvent('browserAction.onClicked', extId),
  }
}

function createActionApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  // MV3 action API is identical to browserAction
  return {
    ...base,
    setTitle: (details: any) => invoke(extId, 'action.setTitle', details),
    getTitle: (details: any) => invoke(extId, 'action.getTitle', details),
    setIcon: (details: any) => invoke(extId, 'action.setIcon', details),
    setPopup: (details: any) => invoke(extId, 'action.setPopup', details),
    getPopup: (details: any) => invoke(extId, 'action.getPopup', details),
    setBadgeText: (details: any) => invoke(extId, 'action.setBadgeText', details),
    getBadgeText: (details: any) => invoke(extId, 'action.getBadgeText', details),
    setBadgeBackgroundColor: (details: any) =>
      invoke(extId, 'action.setBadgeBackgroundColor', details),
    getBadgeBackgroundColor: (details: any) =>
      invoke(extId, 'action.getBadgeBackgroundColor', details),
    enable: (tabId?: number) => invoke(extId, 'action.enable', tabId),
    disable: (tabId?: number) => invoke(extId, 'action.disable', tabId),
    openPopup: () => invoke(extId, 'action.openPopup'),
    onClicked: new ExtEvent('action.onClicked', extId),
  }
}

function createCookiesApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  return {
    ...base,
    get: (details: any) => invoke(extId, 'cookies.get', details),
    getAll: (details: any) => invoke(extId, 'cookies.getAll', details),
    set: (details: any) => invoke(extId, 'cookies.set', details),
    remove: (details: any) => invoke(extId, 'cookies.remove', details),
    getAllCookieStores: () => invoke(extId, 'cookies.getAllCookieStores'),
    onChanged: new ExtEvent('cookies.onChanged', extId),
  }
}

function createContextMenusApi(
  base: any,
  invoke: InvokeFn,
  _ExtEvent: ExtEventCtor,
  extId: string,
) {
  return {
    ...base,
    create: (props: any, callback?: () => void) => {
      const result = invoke(extId, 'contextMenus.create', props)
      if (callback) result.then(() => callback()).catch(() => callback())
      return result
    },
    update: (id: string | number, props: any) =>
      invoke(extId, 'contextMenus.update', id, props),
    remove: (menuItemId: string | number) => invoke(extId, 'contextMenus.remove', menuItemId),
    removeAll: () => invoke(extId, 'contextMenus.removeAll'),
  }
}

function createWebNavigationApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  return {
    ...base,
    getFrame: (details: any) => invoke(extId, 'webNavigation.getFrame', details),
    getAllFrames: (details: any) => invoke(extId, 'webNavigation.getAllFrames', details),
    onBeforeNavigate: new ExtEvent('webNavigation.onBeforeNavigate', extId),
    onCommitted: new ExtEvent('webNavigation.onCommitted', extId),
    onCompleted: new ExtEvent('webNavigation.onCompleted', extId),
    onCreatedNavigationTarget: new ExtEvent('webNavigation.onCreatedNavigationTarget', extId),
    onErrorOccurred: new ExtEvent('webNavigation.onErrorOccurred', extId),
  }
}

function createWindowsApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  return {
    ...base,
    WINDOW_ID_NONE: -1,
    WINDOW_ID_CURRENT: -2,
    get: (windowId: number, queryOptions?: any) =>
      invoke(extId, 'windows.get', windowId, queryOptions),
    getAll: (queryOptions?: any) => invoke(extId, 'windows.getAll', queryOptions),
    getCurrent: (queryOptions?: any) => invoke(extId, 'windows.getCurrent', queryOptions),
    getLastFocused: (queryOptions?: any) =>
      invoke(extId, 'windows.getLastFocused', queryOptions),
    create: (createData?: any) => invoke(extId, 'windows.create', createData),
    update: (windowId: number, updateInfo: any) =>
      invoke(extId, 'windows.update', windowId, updateInfo),
    remove: (windowId: number) => invoke(extId, 'windows.remove', windowId),
    onCreated: new ExtEvent('windows.onCreated', extId),
    onRemoved: new ExtEvent('windows.onRemoved', extId),
    onFocusChanged: new ExtEvent('windows.onFocusChanged', extId),
  }
}

function createStorageApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  const createArea = (area: string) => ({
    get: (keys?: any) => invoke(extId, `storage.${area}.get`, keys),
    getBytesInUse: (keys?: any) => invoke(extId, `storage.${area}.getBytesInUse`, keys),
    set: (items: any) => invoke(extId, `storage.${area}.set`, items),
    remove: (keys: any) => invoke(extId, `storage.${area}.remove`, keys),
    clear: () => invoke(extId, `storage.${area}.clear`),
  })

  return {
    ...base,
    local: createArea('local'),
    sync: createArea('sync'),
    session: createArea('session'),
    managed: createArea('managed'),
    onChanged: new ExtEvent('storage.onChanged', extId),
  }
}

function createNotificationsApi(
  base: any,
  invoke: InvokeFn,
  ExtEvent: ExtEventCtor,
  extId: string,
) {
  return {
    ...base,
    create: (notificationId: string | any, options?: any) => {
      // chrome.notifications.create can be called with or without an id
      if (typeof notificationId === 'object') {
        return invoke(extId, 'notifications.create', undefined, notificationId)
      }
      return invoke(extId, 'notifications.create', notificationId, options)
    },
    update: (notificationId: string, options: any) =>
      invoke(extId, 'notifications.update', notificationId, options),
    clear: (notificationId: string) => invoke(extId, 'notifications.clear', notificationId),
    getAll: () => invoke(extId, 'notifications.getAll'),
    onClicked: new ExtEvent('notifications.onClicked', extId),
    onClosed: new ExtEvent('notifications.onClosed', extId),
    onButtonClicked: new ExtEvent('notifications.onButtonClicked', extId),
  }
}

// ---------------------------------------------------------------------------
// Main entry: inject all APIs into chrome.*
// ---------------------------------------------------------------------------

export function injectChromeApis(): void {
  const chromeObj = (globalThis as any).chrome
  if (!chromeObj) return

  const extensionId: string | undefined = chromeObj.runtime?.id
  if (!extensionId) return

  const bridge = (window as any).electronChromeStore as
    | { invoke: InvokeFn; addListener: any; removeListener: any; onEvent: any }
    | undefined
  if (!bridge) return

  const invoke: InvokeFn = bridge.invoke.bind(bridge)

  const factories: [string, (base: any, i: InvokeFn, E: ExtEventCtor, id: string) => any][] = [
    ['tabs', createTabsApi],
    ['runtime', createRuntimeApi],
    ['browserAction', createBrowserActionApi],
    ['action', createActionApi],
    ['cookies', createCookiesApi],
    ['contextMenus', createContextMenusApi],
    ['webNavigation', createWebNavigationApi],
    ['windows', createWindowsApi],
    ['storage', createStorageApi],
    ['notifications', createNotificationsApi],
  ]

  for (const [namespace, factory] of factories) {
    const existing = chromeObj[namespace] ?? {}
    chromeObj[namespace] = factory(existing, invoke, ExtensionEvent, extensionId)
  }
}

// Auto-run injection when this script is loaded in the main world
injectChromeApis()
