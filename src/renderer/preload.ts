import { contextBridge, ipcRenderer } from 'electron'

/**
 * Preload script for extension contexts (background, popup, options, content scripts).
 * Bridges chrome.* API calls to the main process via IPC.
 */

const EVENT_PREFIX = 'ecs:crx-event-'

contextBridge.exposeInMainWorld('electronChromeStore', {
  /**
   * Invoke a chrome.* API method on the main process and return the result.
   */
  invoke(extensionId: string, method: string, ...args: unknown[]): Promise<unknown> {
    return ipcRenderer.invoke('ecs:crx-msg', extensionId, method, ...args)
  },

  /**
   * Notify the main process that a listener has been added for the given event.
   */
  addListener(extensionId: string, eventName: string): void {
    ipcRenderer.send('ecs:crx-add-listener', extensionId, eventName)
  },

  /**
   * Notify the main process that a listener has been removed for the given event.
   */
  removeListener(extensionId: string, eventName: string): void {
    ipcRenderer.send('ecs:crx-remove-listener', extensionId, eventName)
  },

  /**
   * Register a callback for events dispatched from the main process.
   * Events arrive on channels prefixed with `ecs:crx-event-`.
   */
  onEvent(callback: (eventName: string, ...args: unknown[]) => void): void {
    // Electron's ipcRenderer doesn't support wildcard listeners, so we hook
    // into the raw channel receiver. The main process sends events on channels
    // like `ecs:crx-event-tabs.onUpdated`. We register a single handler per
    // call that inspects every incoming IPC message.
    const handler = (_event: Electron.IpcRendererEvent, ...args: unknown[]) => {
      // The first positional arg from the main process is the event name
      const eventName = args[0] as string
      callback(eventName, ...args.slice(1))
    }

    // Listen on a known dispatch channel that the main process uses to fan-out events
    ipcRenderer.on('ecs:crx-event', handler)
  },
})
