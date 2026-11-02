# TEDI Browser

A real browser pane inside [TEDI](https://tedi.ilhamriski.com/), on the engine
TEDI itself runs on. The page is a child webview the app creates and puts on the
pane that owns it, with no bridge back into TEDI, so there is no second browser to
find or download, no
foreign window to adopt, and nothing to keep alive: a pane's page lives exactly
as long as the pane. **Windows only in this version**, for the reason under
[Why Windows only](#why-windows-only).

TEDI draws the chrome, so a pane looks the same in a split and on the canvas:
one toolbar, one page, no second browser UI inside your editor. Back, forward,
reload and stop, an address bar that searches and says whether the connection is
encrypted, find-on-page, zoom, bookmarks, a built-in ad and tracker blocker, the
usual keyboard shortcuts, and the page's own right-click menu. The AI agent drives
the same page you do, reading its accessibility tree rather than scraping the DOM.

<p align="center">
  <img src="logo.png" alt="Browser" width="128" />
</p>

## Install

1. Open **Settings → Extensions** in TEDI.
2. Switch to the **From GitHub** tab.
3. Paste `IlhamriSKY/TEDI.browser` and click **Review → Install**.

Then open a pane with `Mod+Alt+P`, the `+` menu, or `Browser: open a pane` in the
command palette. Requires the TEDI release this version ships with, on Windows.

## What it costs

|                            |                                                                      |
| -------------------------- | -------------------------------------------------------------------- |
| Added to the TEDI download | only the ad blocker's code; no engine and no filter list             |
| Extension bundle           | ~83 KB (plus a 1.2 MB icon, like every TEDI extension)               |
| A browser engine           | **0 MB**: the webview runtime the app already runs on is the browser |
| While no pane is open      | nothing at all: there is no process                                  |
| A pane never looked at     | no webview: one is made when it first comes on screen                |
| While a pane is hidden     | hidden and asked to drop its tiles; suspended after 5 minutes        |
| While a pane sits idle     | nothing: its state arrives as events, and nothing polls the page     |

## How it works

- **Engine**: a raw `wry` child webview on WebView2, the runtime the TEDI shell is
  drawn with. Raw means not a Tauri webview: no IPC bootstrap, no invoke key and no
  custom protocol is ever given to the page, so there is nothing for it to call.
- **Events**: the address, title, loading state, history and favicon come from
  WebView2's own events, so a pane nobody is touching does nothing.
- **Placement**: the pane is an empty rectangle and the host puts the webview on
  it, re-measured every frame. Three things move a pane with no event to listen
  for (a splitter drag, a canvas pan, the window itself moving), so it is a
  polling loop; an unchanged frame sends nothing.
- **Clipping**: a native child surface composites _above_ everything the app
  paints. So a menu, a dialog or a canvas window stacked over the pane is cut
  **out** of the webview with a window region, and the app's own pixels show
  through the hole and stay clickable while the page underneath stays live.
- **The canvas**: the canvas view scales every pane with one CSS transform, and
  a transform does not touch layout. A webview placed at the on-screen box would
  lay the page out for a 360px viewport and hand back a phone layout. So the pane
  pins `Emulation.setDeviceMetricsOverride` to its own logical size at the
  on-screen scale, and a desktop page shrinks rather than reflowing: no
  responsive breakpoint moves.
- **Control**: the DevTools Protocol, reached in-process through
  `ICoreWebView2::CallDevToolsProtocolMethod`. No debugging port, no WebSocket,
  no origin allow-list, and nothing listening on loopback for another local
  program to drive.
- **One pane, one page.** Splitting TEDI is how you open a second, and each pane
  remembers its own address, so reopening a workspace comes back on the page you
  left. Floating one is the single thing a browser pane will not do: a float is a
  second window that would have to own the same webview, so the float says so
  instead of fighting the pane it came from.

## The toolbar

| Control          | What it does                                                                                                                                                             |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Back / Forward   | Steps the page's own history, and greys out when there is nothing that way.                                                                                              |
| Reload / Stop    | One button: it becomes Stop while a page is loading, and a line under the bar says the load is still running.                                                            |
| Security mark    | A quiet padlock on `https`. An amber warning on plain `http`, because anything between you and that server can rewrite the page.                                         |
| Address bar      | An address goes there, anything else goes to your search engine. Escape puts back the address the page is actually on.                                                   |
| Find on page     | The engine's own find: it counts and highlights every match, across frames. Enter for the next hit, Shift+Enter for the previous, Escape to close.                       |
| Zoom             | In the overflow menu, 50% to 300%. On Windows the page is re-laid-out at the new size rather than scaled, so text stays sharp.                                           |
| Copy address     | In the overflow menu.                                                                                                                                                    |
| Bookmarks        | Star the page from the overflow menu; the starred list is right below it, shared by every browser pane and kept across restarts. A list, not a bar: no folders, no sync. |
| New browser pane | In the overflow menu, or `Mod+Alt+P`, or the `+` menu. A `target="_blank"` link you click also opens in a new pane.                                                       |
| Developer tools  | In the overflow menu, or `F12`.                                                                                                                                          |

**The page keeps its own right-click menu**, which is where the rest of a
browser lives: Save as, Print, Open image in new tab, and **Inspect**, which
opens real DevTools for the page.

## Keyboard

These work while the page has focus:

| Keys                          | Does                     |
| ----------------------------- | ------------------------ |
| `Ctrl+L`, `F6`                | Address bar              |
| `Ctrl+F`, `F3`                | Find, next match         |
| `Ctrl+R`, `F5`                | Reload                   |
| `Ctrl+Shift+R`, `Ctrl+F5`     | Reload, ignoring cache   |
| `Alt+Left`, `Alt+Right`       | Back, forward            |
| `Ctrl+=`, `Ctrl+-`, `Ctrl+0`  | Zoom in, out, reset      |
| `F12`, `Ctrl+Shift+I`         | Developer tools          |

Everything else goes to the page, including every editing chord. TEDI's own
shortcuts do not fire while a page has focus yet: click outside the page first.

## Ads and trackers

On by default, and off on the extension's Settings card. Requests matching EasyList
and EasyPrivacy are refused before they leave, in the engine's own request event,
with no proxy and no certificate, and the same lists hide the empty slots they
leave behind. The lists are downloaded from `easylist.to` when a pane first opens
and refreshed every four days. Pages on this machine (`localhost`, `127.0.0.1`) are
never blocked, because that is where your own code lives.

In the overflow menu, per site:

- **Blocked on this page** says how many requests were refused.
- **Pause blocking here** turns it off for that host, and is remembered.
- **Hide something on this page** lets you click anything to hide it, on every visit.
  **Show what I hid here** undoes it.

It does not run scriptlets or procedural filters, does not see requests made by
service workers, and looks for ad containers around the page load, not forever after.
So a site that serves ads from its own domain, YouTube among them, keeps them. uBlock
Origin Lite below covers more of that.

## Search engine

Anything you type that is not an address goes to a search engine. Pick it on the
extension's Settings card: Google (default), DuckDuckGo, Bing, Brave, Startpage,
Ecosia, Yandex, or **Custom** with a URL template where `%s` is the query, for
example `https://searx.example/?q=%s`.

What counts as an address, so the bar does not argue with you:

| You type                              | It does                                                    |
| ------------------------------------- | ---------------------------------------------------------- |
| `example.com`, `sub.domain.co.uk`     | navigates, upgraded to `https://`                          |
| `localhost:3000`, `127.0.0.1:8080`    | navigates over `http://` (no dot needed, loopback)         |
| `http://…`, `https://…`               | navigates exactly as typed                                 |
| `what is rust`, anything with a space | searches                                                   |
| `3.14`                                | searches: a dot is not enough, the tail must be alphabetic |
| `?example.com`                        | searches, the leading `?` forces it                        |

## Chrome extensions

Open an extension's page on the [Chrome Web Store](https://chromewebstore.google.com/)
in a pane and press **Add to TEDI** in the toolbar, or open the puzzle button and paste
a store link or id. The package comes straight from Google, and you see what it asks
for before anything is installed. It runs from then on, with no restart: reload a page
for it to take effect there.

The puzzle button is where they live, since the engine draws no extension toolbar:
click one for its popup, and its settings, on/off and remove sit beside it. **Check for
updates** is at the bottom. An update shows what it asks for the same way.

Verified live with uBlock Origin Lite and Dark Reader. Manifest V3 only, since that is
all this engine runs.

What does not work, because the engine has no surface for it:

- **Badges and a popup set at runtime.** The list shows what the manifest declares, so
  uBlock's count does not appear on its icon.
- **Native messaging**, so a password manager cannot talk to its desktop app.
- Anything needing a real browser's account, such as Chrome Sync.

An unpacked extension still works: drop its folder (the one with `manifest.json` at its
top level) into the browser's own extensions directory and restart TEDI.

```
Windows   %APPDATA%\id.ilhamrisky.tedi\browser\extensions\
```

The profile lives beside them at `browser/profile`, separate from TEDI's own webview on
purpose. An extension can read what a page in a pane holds, and it gets nothing of
TEDI's: panes have no bridge into the app.

## For agents

One `browser` tool, published to TEDI's own agent and re-advertised to outside
CLIs over MCP with the same schema.

|      |                                                                                                            |
| ---- | ---------------------------------------------------------------------------------------------------------- |
| Read | `list`, `url`, `read`, `snapshot`, `console`, `screenshot`, `scroll`, `hover`, `back`, `forward`, `reload` |
| Act  | `open`, `navigate`, `click`, `fill`, `type`, `key`, `activate`, `eval`, `wait`, `viewport`                 |

Not split into a read tool and a write tool: TEDI forces an approval card on
every extension tool regardless of what the manifest asks for, so a second schema
would cost a second standing tool bill on every request and change nothing.

`snapshot` returns the page's accessibility tree as numbered controls, and
`click` / `fill` / `hover` take those `[N]` refs. There are no CSS selectors, so
a target either came from a snapshot or does not exist, and the indices reset on
every navigation. Input is dispatched as **trusted** events, so a handler gated
on `event.isTrusted` accepts it. `console` drains JavaScript errors buffered in
the page since it loaded, plus what only DevTools hears (a failed request, a CSP
violation), which is the fastest way to find out why a dev-server page is blank.
`screenshot` comes back as a real image part on either route.

A page addresses a **pane** (`paneId`), not a tab: a webview has no tab strip, so
`b1` is a pane and closing it is closing the pane.

The host refuses `file://`, any non-http(s) scheme, and every one of TEDI's own
origins before a navigation reaches the webview, so neither you nor an agent can
point a pane at the app itself.

## Why Windows only

The events, the blocker, the suspend and the DevTools Protocol the agent rides on
are all WebView2 APIs, and macOS and Linux panes have not been built on the WebKit
equivalents. So there the pane says so instead of opening, and so does the agent's
`browser` tool.

## Permissions

| Permission                                                    | Why                                                               |
| ------------------------------------------------------------- | ----------------------------------------------------------------- |
| `panels:register`, `tabs:open`                                | Own the browser pane, open it, and put the page's title on it.    |
| `settings:read` / `settings:write`                            | The search engine, and the per-pane id counter.                   |
| `invoke:browser_place` / `browser_close` / `browser_navigate` | Create, place, clip, navigate and close the pane's webview.       |
| `invoke:browser_list` / `browser_zoom`                        | The fallbacks for a platform with no DevTools Protocol, kept for when macOS and Linux can open a pane. |
| `invoke:browser_cdp`                                          | The DevTools Protocol call the whole agent surface rides on.      |
| `invoke:browser_watch`                                        | The pane's address, title, history, favicon and key events.       |
| `invoke:browser_find` / `browser_focus` / `browser_devtools`  | Find-on-page, handing the page the keyboard, opening DevTools.    |
| `invoke:browser_blocker` / `browser_blocked_count`            | The blocker: on or off, per-site rules, and its count.            |
| `invoke:browser_ext_prepare` / `browser_ext_install`          | Fetching a Chrome extension for review, and installing it.        |
| `invoke:browser_ext_list` / `browser_ext_set_enabled` / `browser_ext_remove` | Managing what is installed.                     |
| `invoke:browser_ext_popup` / `browser_ext_popup_close` / `browser_ext_click`              | An extension's popup, and its toolbar button.                     |

Nothing is sent anywhere. The only network traffic is what the page you open
makes, plus the two filter lists from `easylist.to` while the blocker is on, and the
Chrome Web Store when you install or update an extension.

## Development

```bash
# Build extension.js from src/ (generated by esbuild, not committed).
npm install
npm run build

# Package, then install via Settings → Extensions → From file:
zip -r dev.zip manifest.json extension.js logo.png README.md CHANGELOG.md LICENSE
```

To cut a release, tag `vX.Y.Z` and push. CI in
[`.github/workflows/release.yml`](.github/workflows/release.yml) builds
`extension.js` from `src/` and uploads the zip to the GitHub release.

## License

[Apache-2.0](LICENSE) © IlhamRiski, [tedi.ilhamriski.com](https://tedi.ilhamriski.com/)
