import { contextBridge, ipcRenderer } from 'electron'

/**
 * Preload for the browser action host page.
 * Exposes an API for <browser-action> and <browser-action-list> custom
 * elements to communicate with the main process.
 */

export interface ActionInfo {
  extensionId: string
  title: string
  icon: string | Record<string, string>
  popup: string
  badgeText: string
  badgeBackgroundColor: string
  enabled: boolean
}

export interface ActionState {
  icon?: string | Record<string, string>
  title?: string
  badgeText?: string
  badgeBackgroundColor?: string
  popup?: string
  enabled: boolean
}

contextBridge.exposeInMainWorld('browserActionApi', {
  /**
   * Get all extension actions for the given session partition.
   */
  getActions(partition: string): Promise<ActionInfo[]> {
    return ipcRenderer.invoke('ecs:browser-action:get-actions', partition)
  },

  /**
   * Get the current state of a specific action for a tab.
   */
  getActionState(extensionId: string, tabId: number): Promise<ActionState> {
    return ipcRenderer.invoke('ecs:browser-action:get-state', extensionId, tabId)
  },

  /**
   * Trigger the action click (open popup or fire onClicked event).
   */
  activateAction(extensionId: string, tabId: number): void {
    ipcRenderer.send('ecs:browser-action:activate', extensionId, tabId)
  },

  /**
   * Listen for state change notifications from the main process.
   */
  onUpdate(callback: (extensionId: string) => void): void {
    ipcRenderer.on('ecs:browser-action:updated', (_event, extensionId: string) => {
      callback(extensionId)
    })
  },
})
