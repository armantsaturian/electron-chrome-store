// electron-chrome-store — chrome.cookies API handler
// MIT License — (c) 2026 ArcNext Labs

import type { CookiesGetFilter, CookiesSetDetails, Cookie } from 'electron'
import type { ApiContext } from './api-context'
import type { HandlerContext } from '../router'

/** Map Electron cookie to Chrome cookie shape */
function toChromeCookie(cookie: Cookie): chrome.cookies.Cookie {
  return {
    name: cookie.name ?? '',
    value: cookie.value ?? '',
    domain: cookie.domain ?? '',
    hostOnly: !(cookie.domain ?? '').startsWith('.'),
    path: cookie.path ?? '/',
    secure: cookie.secure ?? false,
    httpOnly: cookie.httpOnly ?? false,
    sameSite: (cookie.sameSite ?? 'unspecified') as chrome.cookies.SameSiteStatus,
    session: cookie.session ?? false,
    expirationDate: cookie.expirationDate ?? undefined,
    storeId: '0',
  } as chrome.cookies.Cookie
}

export class CookiesAPI {
  private ctx: ApiContext

  constructor(ctx: ApiContext) {
    this.ctx = ctx

    const handle = ctx.router.handle.bind(ctx.router)

    handle('cookies.get', this.get.bind(this))
    handle('cookies.getAll', this.getAll.bind(this))
    handle('cookies.set', this.set.bind(this))
    handle('cookies.remove', this.remove.bind(this))

    this.setupEvents()
  }

  private async get(
    _ctx: HandlerContext,
    details: { url: string; name: string; storeId?: string },
  ): Promise<chrome.cookies.Cookie | null> {
    const filter: CookiesGetFilter = {
      url: details.url,
      name: details.name,
    }

    const cookies = await this.ctx.session.cookies.get(filter)
    if (cookies.length === 0) return null

    return toChromeCookie(cookies[0])
  }

  private async getAll(
    _ctx: HandlerContext,
    details: {
      url?: string
      name?: string
      domain?: string
      path?: string
      secure?: boolean
      session?: boolean
      storeId?: string
    },
  ): Promise<chrome.cookies.Cookie[]> {
    const filter: CookiesGetFilter = {}

    if (details.url) filter.url = details.url
    if (details.name) filter.name = details.name
    if (details.domain) filter.domain = details.domain
    if (details.path) filter.path = details.path
    if (details.secure !== undefined) filter.secure = details.secure
    if (details.session !== undefined) filter.session = details.session

    const cookies = await this.ctx.session.cookies.get(filter)
    return cookies.map(toChromeCookie)
  }

  private async set(
    _ctx: HandlerContext,
    details: {
      url: string
      name?: string
      value?: string
      domain?: string
      path?: string
      secure?: boolean
      httpOnly?: boolean
      sameSite?: string
      expirationDate?: number
      storeId?: string
    },
  ): Promise<chrome.cookies.Cookie | null> {
    const setCookieDetails: CookiesSetDetails = {
      url: details.url,
    }

    if (details.name) setCookieDetails.name = details.name
    if (details.value) setCookieDetails.value = details.value
    if (details.domain) setCookieDetails.domain = details.domain
    if (details.path) setCookieDetails.path = details.path
    if (details.secure !== undefined) setCookieDetails.secure = details.secure
    if (details.httpOnly !== undefined) setCookieDetails.httpOnly = details.httpOnly
    if (details.sameSite) setCookieDetails.sameSite = details.sameSite as 'unspecified' | 'no_restriction' | 'lax' | 'strict'
    if (details.expirationDate) setCookieDetails.expirationDate = details.expirationDate

    await this.ctx.session.cookies.set(setCookieDetails)

    // Return the cookie we just set
    if (details.name) {
      return this.get(_ctx, {
        url: details.url,
        name: details.name,
      })
    }

    return null
  }

  private async remove(
    _ctx: HandlerContext,
    details: { url: string; name: string; storeId?: string },
  ): Promise<{ url: string; name: string } | null> {
    try {
      await this.ctx.session.cookies.remove(details.url, details.name)
      return { url: details.url, name: details.name }
    } catch {
      return null
    }
  }

  private setupEvents(): void {
    const { session, router } = this.ctx

    session.cookies.on('changed', (_event, cookie, cause, removed) => {
      const chromeCookie = toChromeCookie(cookie)
      router.broadcast('cookies.onChanged', {
        removed,
        cookie: chromeCookie,
        cause: mapCause(cause),
      })
    })
  }
}

function mapCause(cause: string): chrome.cookies.OnChangedCause {
  return (cause || 'explicit') as chrome.cookies.OnChangedCause
}
