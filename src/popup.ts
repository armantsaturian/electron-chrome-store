import { BrowserWindow, screen } from 'electron'
import type { Session, BaseWindow } from 'electron'

interface PopupShowOptions {
  extensionId: string
  popupUrl: string
  anchorRect: { x: number; y: number; width: number; height: number }
  parentWindow: BaseWindow
}

/**
 * Manages extension popup windows (opened when clicking a browser action
 * that specifies a popup URL).
 */
export class PopupManager {
  private popup: BrowserWindow | null = null

  constructor(private readonly session: Session) {}

  /**
   * Show a popup window for an extension action.
   * If a popup is already open, it is closed first.
   */
  show(options: PopupShowOptions): BrowserWindow {
    this.close()

    const { extensionId, popupUrl, anchorRect, parentWindow } = options

    // Resolve the full popup URL
    const fullUrl = popupUrl.startsWith('chrome-extension://')
      ? popupUrl
      : `chrome-extension://${extensionId}/${popupUrl.replace(/^\//, '')}`

    // Compute initial position (centered below the anchor, clamped to screen)
    const { x, y } = this.computePosition(anchorRect, parentWindow)

    this.popup = new BrowserWindow({
      x,
      y,
      width: 400,
      height: 500,
      frame: false,
      transparent: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      show: false,
      parent: parentWindow as BrowserWindow,
      webPreferences: {
        session: this.session,
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        enablePreferredSizeMode: true,
      },
    })

    // Auto-resize to content via preferred-size-changed events
    // (enablePreferredSizeMode is set in webPreferences above)
    this.popup.webContents.on('preferred-size-changed', (_event, preferredSize) => {
      if (!this.popup) return

      const maxWidth = 800
      const maxHeight = 600
      const minWidth = 200
      const minHeight = 100

      const width = Math.max(minWidth, Math.min(preferredSize.width, maxWidth))
      const height = Math.max(minHeight, Math.min(preferredSize.height, maxHeight))

      this.popup.setSize(width, height)

      // Reposition to stay within screen bounds
      const pos = this.computePosition(anchorRect, parentWindow, { width, height })
      this.popup.setPosition(pos.x, pos.y)
    })

    // Close on blur (unless devtools is open)
    this.popup.on('blur', () => {
      if (!this.popup) return
      if (this.popup.webContents.isDevToolsOpened()) return
      // Use setImmediate to avoid closing when focus moves to DevTools
      setImmediate(() => {
        if (this.popup && !this.popup.isFocused() && !this.popup.webContents.isDevToolsOpened()) {
          this.close()
        }
      })
    })

    this.popup.on('closed', () => {
      this.popup = null
    })

    this.popup.loadURL(fullUrl)
    this.popup.once('ready-to-show', () => {
      this.popup?.show()
    })

    return this.popup
  }

  /** Close the current popup window if open. */
  close(): void {
    if (this.popup && !this.popup.isDestroyed()) {
      this.popup.close()
    }
    this.popup = null
  }

  /** Whether a popup is currently showing. */
  isOpen(): boolean {
    return this.popup !== null && !this.popup.isDestroyed()
  }

  /**
   * Compute the popup position: centered horizontally below the anchor,
   * clamped so it doesn't overflow the screen.
   */
  private computePosition(
    anchorRect: { x: number; y: number; width: number; height: number },
    parentWindow: BaseWindow,
    popupSize?: { width: number; height: number },
  ): { x: number; y: number } {
    const parentBounds = parentWindow.getBounds()
    const popupWidth = popupSize?.width ?? 400
    const popupHeight = popupSize?.height ?? 500

    // Anchor position in screen coordinates
    const anchorScreenX = parentBounds.x + anchorRect.x
    const anchorScreenY = parentBounds.y + anchorRect.y

    // Center the popup horizontally below the anchor
    let x = Math.round(anchorScreenX + anchorRect.width / 2 - popupWidth / 2)
    let y = anchorScreenY + anchorRect.height + 4 // 4px gap

    // Clamp to the display the parent is on
    const display = screen.getDisplayMatching(parentBounds)
    const workArea = display.workArea

    // Clamp horizontal
    if (x + popupWidth > workArea.x + workArea.width) {
      x = workArea.x + workArea.width - popupWidth
    }
    if (x < workArea.x) {
      x = workArea.x
    }

    // If it would overflow the bottom, show above the anchor instead
    if (y + popupHeight > workArea.y + workArea.height) {
      y = anchorScreenY - popupHeight - 4
    }

    // Final clamp
    if (y < workArea.y) {
      y = workArea.y
    }

    return { x, y }
  }
}
