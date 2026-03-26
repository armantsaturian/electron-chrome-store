# electron-chrome-store

Chrome extension and Web Store support for Electron apps. MIT licensed.

Load, manage, and run Chrome extensions in your Electron app with full Chrome Web Store integration.

## Features

- **Load Chrome extensions** into any Electron session
- **Chrome Web Store integration** — users can install extensions directly from the store
- **Chrome API shims** — `chrome.tabs`, `chrome.runtime`, `chrome.browserAction/action`, `chrome.cookies`, `chrome.contextMenus`, `chrome.webNavigation`, `chrome.windows`
- **Extension popups** — browser action popups with auto-sizing
- **Browser action toolbar** — `<browser-action-list>` custom element
- **CRX3 parser** — download and unpack `.crx` files from the Chrome Web Store
- **Auto-updates** — periodic update checks via Google's Omaha protocol
- **crx:// protocol** — serve extension icons
- **MIT licensed** — no GPL, no commercial license required

## Install

```bash
npm install electron-chrome-store
```

Requires Electron >= 28.

## Quick Start

### Main Process

```typescript
import { ElectronChromeExtensions, installChromeWebStore } from 'electron-chrome-store'
import { session, app } from 'electron'

app.whenReady().then(() => {
  const ses = session.fromPartition('persist:browser')

  // 1. Set up Chrome extension API support
  const extensions = new ElectronChromeExtensions({
    session: ses,
    createTab: async (details) => {
      // Your app creates a new tab/view and returns its WebContents
      const wc = createYourBrowserView(details.url)
      return wc
    },
    removeTab: async (wc) => {
      // Your app closes the tab/view
      wc.close()
    },
    selectTab: (wc) => {
      // Your app activates this tab
    },
  })

  // 2. Set up Chrome Web Store support (optional)
  installChromeWebStore({
    session: ses,
    autoUpdate: true,
    // Optional: restrict which extensions can be installed
    // allowlist: ['extension-id-1', 'extension-id-2'],
    // denylist: ['blocked-extension-id'],
  })

  // 3. Register your tabs with the extension system
  // Call this whenever you create a new browser view/tab
  extensions.addTab(webContents, parentWindow)

  // 4. Notify when a tab becomes active
  extensions.selectTab(webContents)
})
```

### Install Extensions Programmatically

```typescript
import { installExtension, uninstallExtension } from 'electron-chrome-store'

// Install by Chrome Web Store ID
const ext = await installExtension('extension-id-here', {
  session: ses,
  extensionsPath: '/path/to/store/extensions',
})

// Uninstall
await uninstallExtension('extension-id-here', {
  session: ses,
  extensionsPath: '/path/to/store/extensions',
})
```

### Load Extensions from Disk

```typescript
import { loadAllExtensions } from 'electron-chrome-store'

// Load all previously installed extensions on startup
const loaded = await loadAllExtensions(ses, '/path/to/extensions')
```

### Browser Action Toolbar

In your renderer, use the `<browser-action-list>` custom element:

```html
<script type="module">
  import 'electron-chrome-store/browser-action'
</script>

<browser-action-list tab-id="1" partition="persist:browser"></browser-action-list>
```

### Context Menu Integration

```typescript
// In your context menu handler:
const extensionMenuItems = extensions.getContextMenuItems(webContents, contextMenuParams)
// Append these to your app's context menu
```

## Architecture

```
electron-chrome-store
  src/
    index.ts                  Main exports
    extensions.ts             ElectronChromeExtensions — primary public API
    router.ts                 IPC routing for chrome.* API calls
    store.ts                  Tab/window state tracking
    popup.ts                  Extension popup window management
    api/
      tabs.ts                 chrome.tabs
      runtime.ts              chrome.runtime
      browser-action.ts       chrome.browserAction / chrome.action
      cookies.ts              chrome.cookies
      context-menus.ts        chrome.contextMenus
      web-navigation.ts       chrome.webNavigation
      windows.ts              chrome.windows
    renderer/
      preload.ts              Preload for extension contexts
      event.ts                Event subscription system
      index.ts                Main world chrome.* injection
    web-store/
      index.ts                installChromeWebStore setup
      installer.ts            CRX download & install
      crx3.ts                 CRX3 format parser
      loader.ts               Extension discovery & loading
      updater.ts              Auto-update via Omaha protocol
      id.ts                   Extension ID generation
      api.ts                  Web store IPC handlers
      preload.ts              Chrome Web Store page preload
    browser-action/
      index.ts                <browser-action-list> custom element
      preload.ts              Browser action preload
```

## How It Works

1. **`ElectronChromeExtensions`** attaches to an Electron `Session` and sets up an IPC router that dispatches `chrome.*` API calls from extension contexts to handler implementations in the main process.

2. **Your app registers tabs** via `addTab()` / `removeTab()` / `selectTab()`. The library maps these to Chrome's tab/window model so extensions can query and manipulate them.

3. **Extensions are loaded** via Electron's native `session.loadExtension()`. The library adds the missing `chrome.*` API surface that Electron doesn't implement natively.

4. **The Web Store integration** injects `chrome.webstorePrivate` into Chrome Web Store pages, allowing users to click "Add to Chrome" and have extensions install into your app.

5. **CRX files** are downloaded from Google's public endpoint, parsed (CRX3 format), and extracted to disk. The library handles persistence, version management, and auto-updates.

## Supported Chrome APIs

| API | Status |
|-----|--------|
| `chrome.tabs` | query, get, create, update, remove, reload, sendMessage, executeScript |
| `chrome.runtime` | getManifest, getURL, sendMessage, getPlatformInfo, openOptionsPage, onMessage, onInstalled, onStartup |
| `chrome.browserAction` / `chrome.action` | setIcon, setTitle, setBadgeText, setBadgeBackgroundColor, setPopup, getPopup, enable, disable, onClicked |
| `chrome.cookies` | get, getAll, set, remove, onChanged |
| `chrome.contextMenus` | create, update, remove, removeAll, onClicked |
| `chrome.webNavigation` | getFrame, getAllFrames, onBeforeNavigate, onCommitted, onCompleted, onDOMContentLoaded, onHistoryStateUpdated |
| `chrome.windows` | get, getCurrent, getAll, create, remove, update |
| `chrome.storage.local` | Handled natively by Electron |
| `chrome.webRequest` | Handled natively by Electron |
| `chrome.scripting` | Handled natively by Electron |

## License

MIT
