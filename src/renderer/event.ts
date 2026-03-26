/**
 * Event subscription system for the renderer side.
 * Manages chrome.* event listeners, bridging them to IPC when the first
 * listener is added and removing the bridge when the last is removed.
 */

interface ElectronChromeStoreBridge {
  invoke(extensionId: string, method: string, ...args: unknown[]): Promise<unknown>
  addListener(extensionId: string, eventName: string): void
  removeListener(extensionId: string, eventName: string): void
  onEvent(callback: (eventName: string, ...args: unknown[]) => void): void
}

/** Global registry so we only subscribe to the bridge's onEvent once */
const globalListeners = new Map<string, Set<(...args: any[]) => void>>()
let bridgeInitialized = false

function ensureBridgeListener(): void {
  if (bridgeInitialized) return
  bridgeInitialized = true

  const bridge = (window as any).electronChromeStore as ElectronChromeStoreBridge | undefined
  if (!bridge) return

  bridge.onEvent((eventName: string, ...args: unknown[]) => {
    const callbacks = globalListeners.get(eventName)
    if (!callbacks) return
    for (const cb of callbacks) {
      try {
        cb(...args)
      } catch {
        // Swallow errors in individual listeners to avoid breaking dispatch
      }
    }
  })
}

export class ExtensionEvent<T extends (...args: any[]) => void> {
  private readonly callbacks = new Set<T>()

  constructor(
    private readonly eventName: string,
    private readonly extensionId: string,
  ) {}

  /**
   * Register a listener. On the first listener for this event, notifies the
   * main process so it knows to start dispatching.
   */
  addListener(callback: T): void {
    ensureBridgeListener()

    const wasEmpty = this.callbacks.size === 0
    this.callbacks.add(callback)

    // Register in the global map
    let globalSet = globalListeners.get(this.eventName)
    if (!globalSet) {
      globalSet = new Set()
      globalListeners.set(this.eventName, globalSet)
    }
    globalSet.add(callback)

    // First listener for this event — tell the main process
    if (wasEmpty) {
      const bridge = (window as any).electronChromeStore as ElectronChromeStoreBridge | undefined
      bridge?.addListener(this.extensionId, this.eventName)
    }
  }

  /**
   * Remove a previously registered listener. When the last listener is removed,
   * notifies the main process so it can stop dispatching.
   */
  removeListener(callback: T): void {
    this.callbacks.delete(callback)

    // Remove from global map
    const globalSet = globalListeners.get(this.eventName)
    if (globalSet) {
      globalSet.delete(callback)
      if (globalSet.size === 0) {
        globalListeners.delete(this.eventName)
      }
    }

    // Last listener removed — tell the main process
    if (this.callbacks.size === 0) {
      const bridge = (window as any).electronChromeStore as ElectronChromeStoreBridge | undefined
      bridge?.removeListener(this.extensionId, this.eventName)
    }
  }

  /** Check whether a specific callback is registered. */
  hasListener(callback: T): boolean {
    return this.callbacks.has(callback)
  }

  /** Check whether any listeners are registered for this event. */
  hasListeners(): boolean {
    return this.callbacks.size > 0
  }
}
