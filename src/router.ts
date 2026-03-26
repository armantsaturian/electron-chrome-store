import { ipcMain, Session, WebContents } from 'electron'
import { IPC_CHANNELS } from './types'

/** Context passed to every API handler */
export interface HandlerContext {
  sender: WebContents
  extensionId: string
  session: Session
}

/** Signature for chrome.* API handler functions */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type HandlerFn = (ctx: HandlerContext, ...args: any[]) => unknown | Promise<unknown>

/** Tracks a single event listener subscription from a renderer */
interface ListenerInfo {
  webContents: WebContents
  extensionId: string
}

/** Callback shape for add/remove listener hooks */
type ListenerHookCallback = (
  extensionId: string,
  eventName: string,
  webContents: WebContents,
) => void

/**
 * Per-session router that dispatches chrome.* API calls and manages event
 * subscriptions for extensions loaded in a particular session.
 */
export class ExtensionRouter {
  private handlers = new Map<string, HandlerFn>()
  private listeners = new Map<string, Set<ListenerInfo>>()
  private addListenerHooks: ListenerHookCallback[] = []
  private removeListenerHooks: ListenerHookCallback[] = []

  constructor(public readonly session: Session) {}

  /** Register a handler for a chrome.* method (e.g. "tabs.query") */
  handle(name: string, handler: HandlerFn): void {
    if (this.handlers.has(name)) {
      console.warn(`[electron-chrome-store] handler "${name}" registered twice — overwriting`)
    }
    this.handlers.set(name, handler)
  }

  /** Look up a handler by method name */
  getHandler(name: string): HandlerFn | undefined {
    return this.handlers.get(name)
  }

  /**
   * Send an event to all listeners of a specific extension.
   * For MV3 service workers the worker is woken before delivery.
   */
  async sendEvent(extensionId: string, eventName: string, ...args: unknown[]): Promise<void> {
    const subs = this.listeners.get(eventName)
    if (!subs) return

    for (const info of subs) {
      if (info.extensionId !== extensionId) continue
      await this.deliverEvent(info, eventName, args)
    }
  }

  /**
   * Broadcast an event to every listener regardless of extension.
   */
  async broadcastEvent(eventName: string, ...args: unknown[]): Promise<void> {
    const subs = this.listeners.get(eventName)
    if (!subs) return

    for (const info of subs) {
      await this.deliverEvent(info, eventName, args)
    }
  }

  /** Alias for broadcastEvent — used by API handlers */
  async broadcast(eventName: string, ...args: unknown[]): Promise<void> {
    return this.broadcastEvent(eventName, ...args)
  }

  /** Alias for sendEvent — used by API handlers */
  async sendToExtension(extensionId: string, eventName: string, ...args: unknown[]): Promise<void> {
    return this.sendEvent(extensionId, eventName, ...args)
  }

  /** Hook called when a renderer subscribes to an event */
  onAddListener(callback: ListenerHookCallback): void {
    this.addListenerHooks.push(callback)
  }

  /** Hook called when a renderer unsubscribes from an event */
  onRemoveListener(callback: ListenerHookCallback): void {
    this.removeListenerHooks.push(callback)
  }

  // ---- internal --------------------------------------------------------

  /** Add a listener entry (called from the routing delegate's IPC handler) */
  addListener(extensionId: string, eventName: string, webContents: WebContents): void {
    let subs = this.listeners.get(eventName)
    if (!subs) {
      subs = new Set()
      this.listeners.set(eventName, subs)
    }

    // Avoid duplicates from the same webContents + extension pair
    for (const existing of subs) {
      if (existing.webContents === webContents && existing.extensionId === extensionId) return
    }

    const info: ListenerInfo = { webContents, extensionId }
    subs.add(info)

    // Auto-cleanup when the WebContents is destroyed
    webContents.once('destroyed', () => {
      subs!.delete(info)
      if (subs!.size === 0) this.listeners.delete(eventName)
    })

    for (const hook of this.addListenerHooks) {
      try {
        hook(extensionId, eventName, webContents)
      } catch (err) {
        console.error('[electron-chrome-store] addListener hook error:', err)
      }
    }
  }

  /** Remove a listener entry */
  removeListener(extensionId: string, eventName: string, webContents: WebContents): void {
    const subs = this.listeners.get(eventName)
    if (!subs) return

    for (const info of subs) {
      if (info.webContents === webContents && info.extensionId === extensionId) {
        subs.delete(info)
        if (subs.size === 0) this.listeners.delete(eventName)

        for (const hook of this.removeListenerHooks) {
          try {
            hook(extensionId, eventName, webContents)
          } catch (err) {
            console.error('[electron-chrome-store] removeListener hook error:', err)
          }
        }
        return
      }
    }
  }

  /** Deliver a single event to a listener, waking service workers if needed */
  private async deliverEvent(
    info: ListenerInfo,
    eventName: string,
    args: unknown[],
  ): Promise<void> {
    const { webContents, extensionId } = info

    if (webContents.isDestroyed()) return

    // For MV3 service workers: attempt to wake the worker before sending.
    // Service workers are backed by a special type of WebContents that
    // Electron exposes through session.serviceWorkers.
    try {
      const ext = this.session.getExtension(extensionId)
      if (ext?.manifest?.background?.service_worker) {
        const scope = `chrome-extension://${extensionId}/`
        // startWorkerForScope resolves when the worker is ready
        await (this.session.serviceWorkers as any).startWorkerForScope?.(scope)
      }
    } catch {
      // Best-effort — if it fails the worker may already be running
    }

    try {
      webContents.send('ecs:crx-event', extensionId, eventName, ...args)
    } catch {
      // WebContents may have been destroyed between the check and the send
    }
  }
}

/**
 * Singleton that installs global ipcMain handlers once and routes calls
 * to the correct per-session ExtensionRouter.
 */
class RoutingDelegate {
  private static instance: RoutingDelegate | null = null
  private routersBySession = new WeakMap<Session, ExtensionRouter>()

  private constructor() {
    this.registerIpcHandlers()
  }

  static getInstance(): RoutingDelegate {
    if (!RoutingDelegate.instance) {
      RoutingDelegate.instance = new RoutingDelegate()
    }
    return RoutingDelegate.instance
  }

  /** Create or retrieve the router for a session */
  getOrCreateRouter(session: Session): ExtensionRouter {
    let router = this.routersBySession.get(session)
    if (!router) {
      router = new ExtensionRouter(session)
      this.routersBySession.set(session, router)
    }
    return router
  }

  /** Retrieve router without creating */
  getRouter(session: Session): ExtensionRouter | undefined {
    return this.routersBySession.get(session)
  }

  // ---- IPC wiring ------------------------------------------------------

  private registerIpcHandlers(): void {
    // chrome.* API invocations
    ipcMain.handle(
      IPC_CHANNELS.CRX_MSG,
      async (event, extensionId: string, methodName: string, ...args: unknown[]) => {
        const session = event.sender.session
        const router = this.routersBySession.get(session)

        if (!router) {
          console.warn(
            `[electron-chrome-store] no router for session — dropping ${methodName}`,
          )
          return undefined
        }

        const handler = router.getHandler(methodName)
        if (!handler) {
          console.warn(`[electron-chrome-store] unhandled method: ${methodName}`)
          return undefined
        }

        const ctx: HandlerContext = {
          sender: event.sender,
          extensionId,
          session,
        }

        try {
          return await handler(ctx, ...args)
        } catch (err) {
          console.error(`[electron-chrome-store] handler error in ${methodName}:`, err)
          throw err
        }
      },
    )

    // Event listener subscriptions
    ipcMain.on(
      IPC_CHANNELS.CRX_ADD_LISTENER,
      (event, extensionId: string, eventName: string) => {
        const router = this.routersBySession.get(event.sender.session)
        router?.addListener(extensionId, eventName, event.sender)
      },
    )

    ipcMain.on(
      IPC_CHANNELS.CRX_REMOVE_LISTENER,
      (event, extensionId: string, eventName: string) => {
        const router = this.routersBySession.get(event.sender.session)
        router?.removeListener(extensionId, eventName, event.sender)
      },
    )
  }
}

/**
 * Get or create the ExtensionRouter for a session.
 * This is the main entry point used by ElectronChromeExtensions.
 */
export function getRouter(session: Session): ExtensionRouter {
  return RoutingDelegate.getInstance().getOrCreateRouter(session)
}
