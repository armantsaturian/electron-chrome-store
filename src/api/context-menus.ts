// electron-chrome-store — chrome.contextMenus API handler
// MIT License — (c) 2026 ArcNext Labs

import { Menu, MenuItem } from 'electron'
import type { ContextMenuParams } from 'electron'
import type { ApiContext } from './api-context'
import type { HandlerContext } from '../router'

export interface MenuItemProps {
  id: string
  parentId?: string | number
  title?: string
  type?: 'normal' | 'checkbox' | 'radio' | 'separator'
  checked?: boolean
  contexts?: chrome.contextMenus.ContextType[]
  enabled?: boolean
  visible?: boolean
  documentUrlPatterns?: string[]
  targetUrlPatterns?: string[]
  onclick?: null // callback not stored — use event
}

export class ContextMenusAPI {
  private ctx: ApiContext
  /** Map<extensionId, Map<menuItemId, MenuItemProps>> */
  private menus = new Map<string, Map<string, MenuItemProps>>()

  constructor(ctx: ApiContext) {
    this.ctx = ctx

    const handle = ctx.router.handle.bind(ctx.router)

    handle('contextMenus.create', this.create.bind(this))
    handle('contextMenus.update', this.update.bind(this))
    handle('contextMenus.remove', this.remove.bind(this))
    handle('contextMenus.removeAll', this.removeAll.bind(this))
  }

  private getExtensionId(ctx: HandlerContext): string {
    return ctx.extensionId
  }

  private getExtensionMenus(extensionId: string): Map<string, MenuItemProps> {
    let items = this.menus.get(extensionId)
    if (!items) {
      items = new Map()
      this.menus.set(extensionId, items)
    }
    return items
  }

  private async create(
    ctx: HandlerContext,
    createProperties: {
      id?: string
      parentId?: string | number
      title?: string
      type?: 'normal' | 'checkbox' | 'radio' | 'separator'
      checked?: boolean
      contexts?: chrome.contextMenus.ContextType[]
      enabled?: boolean
      visible?: boolean
      documentUrlPatterns?: string[]
      targetUrlPatterns?: string[]
    },
  ): Promise<string | number> {
    const extensionId = this.getExtensionId(ctx)
    const items = this.getExtensionMenus(extensionId)

    const id = createProperties.id ?? `ecs-${Date.now()}-${Math.random().toString(36).slice(2)}`

    const props: MenuItemProps = {
      id: String(id),
      parentId: createProperties.parentId,
      title: createProperties.title,
      type: createProperties.type ?? 'normal',
      checked: createProperties.checked,
      contexts: (createProperties.contexts ?? ['page']) as chrome.contextMenus.ContextType[],
      enabled: createProperties.enabled ?? true,
      visible: createProperties.visible ?? true,
      documentUrlPatterns: createProperties.documentUrlPatterns,
      targetUrlPatterns: createProperties.targetUrlPatterns,
    }

    items.set(String(id), props)
    return id
  }

  private async update(
    ctx: HandlerContext,
    menuItemId: string | number,
    updateProperties: Partial<MenuItemProps>,
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const items = this.getExtensionMenus(extensionId)
    const existing = items.get(String(menuItemId))
    if (!existing) return

    Object.assign(existing, updateProperties)
  }

  private async remove(
    ctx: HandlerContext,
    menuItemId: string | number,
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    const items = this.getExtensionMenus(extensionId)
    items.delete(String(menuItemId))
  }

  private async removeAll(
    ctx: HandlerContext,
  ): Promise<void> {
    const extensionId = this.getExtensionId(ctx)
    this.menus.delete(extensionId)
  }

  /**
   * Build Electron MenuItems for a given extension based on context menu parameters.
   * The host app calls this when building its context menu.
   */
  buildMenuItems(
    extensionId: string,
    params: ContextMenuParams,
    tab?: chrome.tabs.Tab,
  ): MenuItem[] {
    const items = this.menus.get(extensionId)
    if (!items || items.size === 0) return []

    const context = this.determineContext(params)
    const result: MenuItem[] = []

    // Build top-level items (no parentId) that match the context
    for (const [, props] of items) {
      if (props.parentId) continue // handled as submenu items
      if (props.visible === false) continue
      if (!this.matchesContext(props, context)) continue

      const menuItem = this.buildMenuItem(extensionId, props, items, params, tab)
      if (menuItem) result.push(menuItem)
    }

    return result
  }

  private determineContext(params: ContextMenuParams): string {
    if (params.selectionText) return 'selection'
    if (params.linkURL) return 'link'
    if (params.hasImageContents) return 'image'
    if (params.mediaType === 'video') return 'video'
    if (params.mediaType === 'audio') return 'audio'
    if (params.isEditable) return 'editable'
    if ((params as any).inputFieldType !== 'none') return 'editable'
    return 'page'
  }

  private matchesContext(
    props: MenuItemProps,
    context: string,
  ): boolean {
    if (!props.contexts || props.contexts.length === 0) return true
    if ((props.contexts as string[]).includes('all')) return true
    return (props.contexts as string[]).includes(context)
  }

  private buildMenuItem(
    extensionId: string,
    props: MenuItemProps,
    allItems: Map<string, MenuItemProps>,
    params: ContextMenuParams,
    tab?: chrome.tabs.Tab,
  ): MenuItem | null {
    // Build submenu if any children exist
    const children: MenuItem[] = []
    for (const [, childProps] of allItems) {
      if (String(childProps.parentId) !== props.id) continue
      if (childProps.visible === false) continue
      const child = this.buildMenuItem(extensionId, childProps, allItems, params, tab)
      if (child) children.push(child)
    }

    const submenu = children.length > 0 ? Menu.buildFromTemplate(children.map((c) => ({
      label: c.label,
      type: c.type as any,
      enabled: c.enabled,
      checked: c.checked,
      click: c.click as any,
    }))) : undefined

    // Replace %s with selection text in title
    const label = (props.title ?? '').replace(/%s/g, params.selectionText ?? '')

    const electronType = props.type === 'radio' ? 'radio'
      : props.type === 'checkbox' ? 'checkbox'
        : props.type === 'separator' ? 'separator'
          : 'normal'

    return new MenuItem({
      label,
      type: electronType,
      enabled: props.enabled ?? true,
      checked: props.checked,
      submenu,
      click: () => {
        const info: chrome.contextMenus.OnClickData = {
          menuItemId: props.id,
          parentMenuItemId: props.parentId as string | number | undefined,
          editable: params.isEditable,
          mediaType: params.mediaType === 'none' ? undefined : params.mediaType as 'image' | 'video' | 'audio',
          pageUrl: params.pageURL,
          frameUrl: params.frameURL,
          frameId: 0,
          linkUrl: params.linkURL || undefined,
          srcUrl: params.srcURL || undefined,
          selectionText: params.selectionText || undefined,
          wasChecked: props.checked,
          checked: props.type === 'checkbox' ? !props.checked : props.checked,
        }

        // Toggle checkbox state
        if (props.type === 'checkbox') {
          props.checked = !props.checked
        }

        this.ctx.router.sendToExtension(
          extensionId,
          'contextMenus.onClicked',
          { info, tab },
        )
      },
    })
  }
}
