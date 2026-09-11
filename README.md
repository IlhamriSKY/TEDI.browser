# TEDI Browser

A real browser pane inside [TEDI](https://tedi.ilhamriski.com/), on the engine
TEDI itself runs on. The page is a Tauri child webview the app creates and puts
on the pane that owns it, so there is no second browser to find or download, no
foreign window to adopt, and nothing to keep alive: a pane's page lives exactly
as long as the pane. **Windows only in this version**, for the reason under
[Why Windows only](#why-windows-only).

TEDI draws the chrome, so a pane looks the same in a split and on the canvas:
one toolbar, one page, no second browser UI inside your editor. Back, forward,
reload and stop, an address bar that searches and says whether the connection is
encrypted, find-on-page, zoom, bookmarks, and the page's own right-click menu. The AI agent
drives the same page you do, reading its accessibility tree rather than scraping
the DOM.

<p align="center">
  <img src="logo.png" alt="Browser" width="128" />
</p>

## Install

1. Open **Settings → Extensions** in TEDI.
2. Switch to the **From GitHub** tab.
3. Paste `IlhamriSKY/TEDI.browser` and click **Review → Install**.

Then open a pane with `Mod+Alt+P`, the `+` menu, or `Browser: open a pane` in the
command palette. Requires TEDI 0.4.54 or newer, on Windows.

## What it costs

|                            |                                                                      |
| -------------------------- | -------------------------------------------------------------------- |
| Added to the TEDI download | **0 MB**                                                             |
| Extension bundle           | ~58 KB (plus a 1.2 MB icon, like every TEDI extension)               |
| A browser engine           | **0 MB**: the webview runtime the app already runs on is the browser |
| While no pane is open      | nothing at all: there is no process                                  |
| While a pane is hidden     | its webview is hidden by the host; nothing is drawn                  |

## How it works

- **Engine**: a Tauri child webview, which is `wry` on WebView2: the same surface
  the TEDI shell itself is drawn with.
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
| Find on page     | The engine's own find, so it matches across markup and paints the real selection highlight. Enter for the next hit, Shift+Enter for the previous, Escape to close.       |
| Zoom             | In the overflow menu, 50% to 300%. On Windows the page is re-laid-out at the new size rather than scaled, so text stays sharp.                                           |
| Copy address     | In the overflow menu.                                                                                                                                                    |
| Bookmarks        | Star the page from the overflow menu; the starred list is right below it, shared by every browser pane and kept across restarts. A list, not a bar: no folders, no sync. |
| New browser pane | In the overflow menu, or `Mod+Alt+P`, or the `+` menu.                                                                                                                   |

**The page keeps its own right-click menu**, which is where the rest of a
browser lives: Save as, Print, Open image in new tab, and **Inspect**, which
opens real DevTools for the page. Keyboard shortcuts, though, are not the pane's
to offer. While the page has focus its keystrokes go to the webview and TEDI
never sees them, and the pane switches WebView2's own browser accelerators off
because `Ctrl+W` in one closed the whole app. So the controls above are buttons,
and the shortcuts that do work are the ones you press while the toolbar or the
find bar has focus.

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

## Chrome extensions (an ad blocker, for instance)

It needs WebView2 runtime 120.0.2210.55 or newer, which any current install is
well past.

Drop an extension's unpacked folder (the one with `manifest.json` at its top
level) into the browser's own extensions directory, one folder per extension.
TEDI creates the directory the first time you open a browser pane, so it is
there to be found rather than typed:

```
Windows   %APPDATA%\id.ilhamrisky.tedi\browser\extensions\
            ublock-origin-lite\
              manifest.json
              ...
```

Then **restart TEDI**. Whether extensions are on is decided once per run, when
the first browser pane opens: it is a WebView2 environment option that every pane
shares, and WebView2 refuses to create a pane asking for a different one than the
panes already running.

Prefer a **Manifest V3** build: uBlock Origin Lite ships one, and MV2 is being
retired across the whole Chromium line. Nothing else in the folder, either -
every direct child of that directory is offered to WebView2 as an extension, so
a leftover `.zip` or a stray file is handed over too.

Two things to know before you rely on it:

- **A broken extension fails silently.** The load result is discarded, so an
  extension that will not parse looks exactly like one that is working. If ads
  are still there, that is the first thing to suspect.
- **There is no extensions page and no dashboard.** A pane refuses every scheme
  but `http(s)`, which includes `chrome-extension://`, so an extension's own
  options page cannot be opened in one. What ships in its default configuration
  is what you get: fine for uBlock Origin Lite, which blocks out of the box, and
  a real limit if you wanted to manage filter lists or allowlist a site.

The profile lives beside them at `browser/profile`, separate from TEDI's own
webview on purpose: enabling extensions is an environment-level switch in
WebView2, and the app's own webview is the one holding Tauri IPC.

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
the page since it loaded, which is the fastest way to find out why a dev-server
page is blank. `screenshot` comes back as a real image part on either route.

A page addresses a **pane** (`paneId`), not a tab: a webview has no tab strip, so
`b1` is a pane and closing it is closing the pane.

The host refuses `file://`, any non-http(s) scheme, and every one of TEDI's own
origins before a navigation reaches the webview, so neither you nor an agent can
point a pane at the app itself.

## Why Windows only

A page in a pane is a web page one layer away from TEDI, so the host keeps it off
TEDI's internals three ways: every TEDI command refuses a browser pane by name,
permissions are granted per webview so a pane holds none, and the pane's own
routes into the app are cut inside the engine before it loads anything. The last
one is what keeps a page away from data the app streams to itself, such as
terminal output, and only WebView2 offers it. WKWebView and WebKitGTK do not, so
on macOS and Linux the pane says so instead of opening, and so does the agent's
`browser` tool.

## Permissions

| Permission                                                    | Why                                                               |
| ------------------------------------------------------------- | ----------------------------------------------------------------- |
| `panels:register`, `tabs:open`                                | Own the browser pane, open it, and put the page's title on it.    |
| `settings:read` / `settings:write`                            | The search engine, and the per-pane id counter.                   |
| `invoke:browser_place` / `browser_close` / `browser_navigate` | Create, place, clip, navigate and close the pane's webview.       |
| `invoke:browser_list` / `browser_zoom`                        | The fallbacks for a platform with no DevTools Protocol, kept for when macOS and Linux can open a pane. |
| `invoke:browser_cdp`                                          | The DevTools Protocol call the whole agent surface rides on.      |

Nothing is sent anywhere. The only network traffic is what the page you open
makes.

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
