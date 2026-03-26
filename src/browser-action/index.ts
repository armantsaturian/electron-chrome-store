/**
 * Browser action custom elements.
 *
 * <browser-action>       — single extension action button (icon + badge)
 * <browser-action-list>  — container that shows all active actions
 *
 * These use the `browserActionApi` bridge exposed by the browser-action preload.
 */

interface BrowserActionApi {
  getActions(partition: string): Promise<ActionInfo[]>
  getActionState(extensionId: string, tabId: number): Promise<ActionState>
  activateAction(extensionId: string, tabId: number): void
  onUpdate(callback: (extensionId: string) => void): void
}

interface ActionInfo {
  extensionId: string
  title: string
  icon: string | Record<string, string>
  popup: string
  badgeText: string
  badgeBackgroundColor: string
  enabled: boolean
}

interface ActionState {
  icon?: string | Record<string, string>
  title?: string
  badgeText?: string
  badgeBackgroundColor?: string
  popup?: string
  enabled: boolean
}

function getApi(): BrowserActionApi {
  return (window as any).browserActionApi
}

/**
 * Resolve the best icon URL for the given size.
 * Prefers the `crx://extension-icon/{id}/{size}/1` protocol.
 */
function resolveIconUrl(
  extensionId: string,
  icon: string | Record<string, string> | undefined,
  preferredSize = 19,
): string {
  if (!icon) {
    return `crx://extension-icon/${extensionId}/${preferredSize}/1`
  }
  if (typeof icon === 'string') {
    return icon
  }
  // Pick the closest size to preferredSize
  const sizes = Object.keys(icon)
    .map(Number)
    .filter((n) => !isNaN(n))
    .sort((a, b) => a - b)

  const best =
    sizes.find((s) => s >= preferredSize) ?? sizes[sizes.length - 1] ?? preferredSize

  return icon[String(best)] || `crx://extension-icon/${extensionId}/${preferredSize}/1`
}

// ---------------------------------------------------------------------------
// <browser-action>
// ---------------------------------------------------------------------------

const BROWSER_ACTION_STYLES = `
  :host {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    position: relative;
    width: 28px;
    height: 28px;
    padding: 4px;
    border: none;
    background: transparent;
    border-radius: 4px;
    cursor: pointer;
    -webkit-app-region: no-drag;
  }
  :host(:hover) {
    background: rgba(0, 0, 0, 0.08);
  }
  :host(:active) {
    background: rgba(0, 0, 0, 0.12);
  }
  :host([disabled]) {
    opacity: 0.4;
    pointer-events: none;
  }
  .icon {
    width: 16px;
    height: 16px;
    object-fit: contain;
  }
  .badge {
    position: absolute;
    top: 0;
    right: 0;
    min-width: 10px;
    height: 12px;
    padding: 0 3px;
    font-size: 8px;
    font-weight: 600;
    line-height: 12px;
    text-align: center;
    color: #fff;
    background: #4688f1;
    border-radius: 6px;
    pointer-events: none;
    display: none;
  }
  .badge[data-visible] {
    display: block;
  }
`

class BrowserActionElement extends HTMLElement {
  private shadow: ShadowRoot
  private iconEl!: HTMLImageElement
  private badgeEl!: HTMLSpanElement

  static get observedAttributes(): string[] {
    return ['extension-id', 'tab-id']
  }

  constructor() {
    super()
    this.shadow = this.attachShadow({ mode: 'open' })
  }

  connectedCallback(): void {
    const style = document.createElement('style')
    style.textContent = BROWSER_ACTION_STYLES

    this.iconEl = document.createElement('img')
    this.iconEl.className = 'icon'
    this.iconEl.draggable = false

    this.badgeEl = document.createElement('span')
    this.badgeEl.className = 'badge'

    this.shadow.appendChild(style)
    this.shadow.appendChild(this.iconEl)
    this.shadow.appendChild(this.badgeEl)

    this.addEventListener('click', this.handleClick)
    this.setAttribute('role', 'button')
    this.setAttribute('tabindex', '0')

    this.update()
  }

  disconnectedCallback(): void {
    this.removeEventListener('click', this.handleClick)
  }

  attributeChangedCallback(): void {
    this.update()
  }

  get extensionId(): string {
    return this.getAttribute('extension-id') ?? ''
  }

  get tabId(): number {
    return parseInt(this.getAttribute('tab-id') ?? '-1', 10)
  }

  private handleClick = (): void => {
    if (!this.extensionId) return
    getApi().activateAction(this.extensionId, this.tabId)
  }

  /** Fetch latest state from the main process and update the UI. */
  async update(): Promise<void> {
    if (!this.extensionId) return

    const api = getApi()
    if (!api) return

    try {
      const state = await api.getActionState(this.extensionId, this.tabId)
      this.render(state)
    } catch {
      // Extension may have been unloaded
    }
  }

  private render(state: ActionState): void {
    // Icon
    const iconUrl = resolveIconUrl(this.extensionId, state.icon)
    if (this.iconEl.src !== iconUrl) {
      this.iconEl.src = iconUrl
    }

    // Title / tooltip
    this.title = state.title ?? ''

    // Badge
    const badgeText = state.badgeText ?? ''
    this.badgeEl.textContent = badgeText
    if (badgeText) {
      this.badgeEl.setAttribute('data-visible', '')
    } else {
      this.badgeEl.removeAttribute('data-visible')
    }

    if (state.badgeBackgroundColor) {
      this.badgeEl.style.background = state.badgeBackgroundColor
    }

    // Enabled / disabled
    if (state.enabled === false) {
      this.setAttribute('disabled', '')
    } else {
      this.removeAttribute('disabled')
    }
  }
}

// ---------------------------------------------------------------------------
// <browser-action-list>
// ---------------------------------------------------------------------------

const LIST_STYLES = `
  :host {
    display: flex;
    flex-direction: row;
    align-items: center;
    gap: 2px;
    -webkit-app-region: no-drag;
  }
`

class BrowserActionListElement extends HTMLElement {
  private shadow: ShadowRoot
  private updateHandler: ((extensionId: string) => void) | null = null

  static get observedAttributes(): string[] {
    return ['tab-id', 'partition']
  }

  constructor() {
    super()
    this.shadow = this.attachShadow({ mode: 'open' })
  }

  connectedCallback(): void {
    const style = document.createElement('style')
    style.textContent = LIST_STYLES
    this.shadow.appendChild(style)

    // Subscribe to updates
    const api = getApi()
    if (api) {
      this.updateHandler = (extensionId: string) => {
        this.updateAction(extensionId)
      }
      api.onUpdate(this.updateHandler)
    }

    this.refresh()
  }

  disconnectedCallback(): void {
    this.updateHandler = null
  }

  attributeChangedCallback(): void {
    this.refresh()
  }

  get tabId(): number {
    return parseInt(this.getAttribute('tab-id') ?? '-1', 10)
  }

  get partition(): string {
    return this.getAttribute('partition') ?? ''
  }

  /** Re-query all actions and rebuild the list. */
  async refresh(): Promise<void> {
    const api = getApi()
    if (!api) return

    try {
      const actions = await api.getActions(this.partition)

      // Remove existing action elements (keep the <style>)
      const existing = this.shadow.querySelectorAll('browser-action')
      existing.forEach((el) => el.remove())

      for (const action of actions) {
        const el = document.createElement('browser-action') as BrowserActionElement
        el.setAttribute('extension-id', action.extensionId)
        el.setAttribute('tab-id', String(this.tabId))
        this.shadow.appendChild(el)
      }
    } catch {
      // Session may not be ready yet
    }
  }

  /** Update a single action element after a state change. */
  private updateAction(extensionId: string): void {
    const el = this.shadow.querySelector(
      `browser-action[extension-id="${extensionId}"]`,
    ) as BrowserActionElement | null

    if (el) {
      el.update()
    } else {
      // New extension — refresh the whole list
      this.refresh()
    }
  }
}

// ---------------------------------------------------------------------------
// Register custom elements
// ---------------------------------------------------------------------------

if (typeof customElements !== 'undefined') {
  if (!customElements.get('browser-action')) {
    customElements.define('browser-action', BrowserActionElement)
  }
  if (!customElements.get('browser-action-list')) {
    customElements.define('browser-action-list', BrowserActionListElement)
  }
}

export { BrowserActionElement, BrowserActionListElement }
