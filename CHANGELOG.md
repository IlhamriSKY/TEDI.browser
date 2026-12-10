# Changelog

## 0.5.1

- **A browser tab in the background no longer redraws on every key press.** Each key or wheel event
  anywhere in the app woke every open browser pane for 700 ms of frames, hidden ones included. A pane
  nobody can see now drops straight back to its idle check.
- **The ad blocker's lists load when a page is first shown**, not when a restored tab is merely
  mounted, so a browser tab left in the background costs nothing at launch.
- **A download keeps updating after its tab closes.** A popup that turned into a file and was closed
  left its row at "running" for the rest of the session.

## 0.5.0

Requires TEDI 0.4.80, which is where the host side of the page context lives.

- **Point at part of a page and hand it to the AI.** It reaches the composer as a chip with a
  picture, naming the component, source file and CSS rules a dev build exposes.
- **A local page reloads when its source is saved**, and the `browser` tool gains `inspect` and
  `style`.
- **A download list, pinned extensions with live badges, and a compact find.**
- **Bookmarks moved**: a star in the address field and a button on the toolbar, and a bookmark keeps
  its page's favicon when it is small.
- **A closed pane leaves the screen at once**, and a webview orphaned by an app reload is cleaned up.
- **The placement loop stops asking for frames when nothing can move**, which was keeping every CSS
  animation on the main thread.
- **The start view is a night sky with the search in the middle**, filling the pane at any size. The
  picture is built in, so it needs no request. The field shows the real logo of the engine chosen in
  Settings and follows a change at once.
- **Yahoo is a search engine option.**

## 0.4.0

Requires TEDI 0.4.78, which is where the host side of all of this lives.

- **`target="_blank"` links open.** Clicking one, or a page's `window.open` from a
  click, did nothing at all. It opens in a new pane now. A page cannot open panes on
  its own, without a click.
- **The keyboard works while the page has focus.** `Ctrl+L`, `Ctrl+F`, `F3`,
  `Ctrl+R`, `F5`, `Alt+Left`, `Alt+Right`, the zoom chords and `F12`. These were
  documented as impossible and are not.
- **Install Chrome extensions from the Web Store.** An **Add to TEDI** button on a store
  page, or paste a link in the new puzzle-button panel. You see what one asks for
  first. No restart. Their popups open under the toolbar, and settings, on/off, remove
  and a check for updates sit beside them.
- **A built-in ad and tracker blocker**, on by default, over EasyList and
  EasyPrivacy. Off on the Settings card. Pages on this machine are never blocked. It
  hides the empty slots too, can be paused per site, and shows its count in the
  overflow menu.
- **Hide anything on a page.** Pick it with the mouse, and it stays hidden on that site.
- **Find-on-page is the engine's own.** Its count is exact and every match is
  highlighted, across frames, where it used to count text in the top document.
- **An idle pane costs nothing.** The address, title, loading state and favicon
  arrive as events, replacing a poll into the page every second, per pane.
- **Hidden panes give memory back.** A hidden page drops its tiles at once and is
  suspended after five minutes, and a pane in a tab you never open has no webview at
  all, so a restored workspace no longer loads every page at launch.
- **A crashed page recovers.** It reloads once by itself, and a pane whose browser
  process died comes back on its page instead of staying white.
- **`console` sees failed requests and CSP violations**, which only DevTools hears.
- **Back no longer lands on a blank page** from the first page a pane opened.
- **A page cannot launch another application without a click.**
- **Developer tools** in the overflow menu.

## 0.3.1

- **Windows only, for now.** A page in a pane is kept off TEDI's internals three
  ways, and the last of them, cutting the pane's routes into the app inside the
  engine before it loads anything, exists only in WebView2. On macOS and Linux the
  pane says so instead of opening, and the agent's `browser` tool answers the
  same. Requires TEDI 0.4.54, which is where those protections live.

- **The address bar searches.** Anything that is not an address goes to a search
  engine you pick on the Settings card: Google (the default), DuckDuckGo, Bing,
  Brave, Startpage, Ecosia, Yandex, or a custom URL template with `%s` where the
  query goes. Before this, typing words produced `https://what is rust`, which is
  not a url and not a search.

  The address-versus-search decision is its own pure module with a runnable
  table (`node src/search.test.mjs`), because the line between the two is where
  an address bar is most often wrong: `localhost:3000` and `127.0.0.1:8080` are
  addresses even with no dot, `3.14` is not an address even with one, a space
  anywhere means words (as in Chrome and Firefox), and a leading `?` forces a
  search. A bare host is upgraded to `https://`, and a loopback one (`localhost`,
  `127.0.0.1`, `[::1]`, `*.localhost`) to `http://`, since that is where
  plain-http dev servers live.

### Fixed in the release audit

- **A pane in the tabs view no longer goes blank when a tab comes after it.** An
  inactive pane tab stays mounted, stacked full size over the active one and
  hidden with `visibility`, which keeps its box, and the code that cuts holes for
  whatever is drawn over the page never asked whether a pane was visible. Every
  pane tab after the browser's own therefore read as a window on top of it, and
  the whole page was cut out. Overlays get the same visibility test.
- **`localhost:3000` in the address bar opens your dev server.** It matched the
  pattern for a url scheme, so it came back untouched as a "url" whose scheme was
  `localhost`, the host refused it, and Enter did nothing. A colon followed by a
  digit is a port now, and a loopback address gets `http://` rather than
  `https://`, which is a TLS error on every plain-http dev server.
- **A dev server that was down once no longer breaks its pane for good.** A page
  that fails to load reports its address as `chrome-error://chromewebdata/`, the
  pane remembered that, and after a restart the host refused to create a webview
  on it: no page, nothing to navigate, and a refused placement retried on every
  frame. Only http(s) addresses are remembered or used to create a pane, a failed
  placement waits a second before trying again, and the agent's `open` refuses a
  non-http(s) url up front instead of answering "Opened" over an empty pane.
- **Updating or reloading the extension no longer blanks every open pane.** The
  host loads a fresh copy of the extension, and the copy being replaced still had
  its close timers running against its own, now empty, count of mounted panes, so
  each one closed the webview the new copy had just mounted again. The count is
  shared between copies now, and the stylesheet is replaced rather than kept from
  the version before.
- **A page showing `alert()` can no longer hang the agent.** The engine never
  answers a DevTools call sent to a page blocked in a dialog, so an `eval` or a
  `click` never returned and took the turn with it. Every call has a 30 second
  deadline, and the favicon read inside the page gives up after five.
- Smaller: the agent's `list` keeps a pane's title current instead of reading
  "(untitled)" for a page that set its title after loading; two panes opened at
  the same moment get two ids; and `viewport` with no size hands the page size
  back to the pane instead of leaving a canvas-scaled pane at the engine default.

### Fixed after review

- **A pane no longer wedges when its page navigates somewhere the host refuses.**
  Every placement carries the page's current address so the caller has something
  to pass, but the host only uses it to CREATE the webview. It was validating it
  on every call, so the moment a page reached `blob:` or an engine error page,
  every later placement failed and the pane froze at its last rectangle while
  still compositing over the app.
- **Ctrl+W in a browser pane no longer closes TEDI.** WebView2 treats Ctrl+W,
  Ctrl+N, Ctrl+P, Ctrl+R and F5 as browser shortcuts and acts on them before the
  page can. TEDI already turned that off for its own webview; the setting is
  per-webview, so a pane never inherited it, and a pane is where a user is most
  likely to press Ctrl+W.
- **Every navigation is checked, not just the two commands.** A link click, a
  `location.href =` or a redirect never passed through `browser_navigate`, so the
  origin guard had a hole exactly where it matters. It is a navigation handler
  now, and it also covers the Vite dev-server origin, which a dev build serves
  the real app from.
- **`data:` URLs are refused.** A blank pane is `about:blank`; a page the caller
  authors in full is a phishing surface an address bar should not accept.
- **A browser pane says it cannot be floated instead of fighting itself.** The
  host keeps the main-window copy mounted when an extension panel is floated and
  the float activates the extension again, so two placement loops were driving
  ONE webview with coordinates measured in two different windows, and either
  teardown could close it under the other.
- **`browser open` with `read` waits for the pane it just asked for.** It
  answered with an id before the panel had mounted, so the caller's next call
  could not resolve it. The polling helper also treated a thrown check as a
  failure rather than a "not yet", which defeated the deadline it was running
  under.
- Mount tracking is a count rather than a set, so two mounts sharing an id cannot
  make the first teardown close a live webview. The identity poll no longer
  overlaps itself, which matters because the favicon read is an unbounded fetch
  inside the page. Minting a pane id awaits its counter write, so two panes
  opened together cannot collide.
- Dropped the dead pane-listener mechanism (nothing ever subscribed), the unused
  `ui:toast` permission, and `hideHostHeader` from the panel entry, which only
  ever applied to `surface: "right"` panels.
- Removed `tedi.browser.shutdown`, which stopped a browser process that no longer
  exists.
- **`open` on a pane that already exists brings it up.** Only a NEW pane arrived
  focused. Reusing one navigated it wherever it was sitting, so a caller could
  ask to open a page and the user would never see it, and TEDI's own preview
  pill opened a second, blank pane on top to compensate.
- **Closing a pane while its webview was still being created could leave the
  webview behind.** The close is deferred 750ms so a view switch does not take
  the page with it, and the placement that CREATES the webview blocks on the main
  thread, so a pane closed in that window ran the close against a webview that
  did not exist yet. The create then landed and left a full-size native surface
  with no pane driving it, composited over the app until a restart. The
  placement loop hands its in-flight call back from `stop()` and the close is
  ordered after it.
- Dropped `invalidate()` from the placement handle. Nothing called it, and the
  case its comment named cannot arise: a DPI change moves `devicePixelRatio`,
  which the loop re-reads every frame, and the key is built from physical pixels,
  so it re-places on its own.

### The toolbar became a browser's

- **Reload turns into Stop while a page loads**, and a line under the bar says
  the load is still running. There was no way to stop a page at all, and the
  reload glyph could not be the indicator once it had a second job.
- **Find on page**, which the pane had none of. It is the engine's own
  `window.find`, so it matches across markup and paints the real selection
  highlight rather than rewriting the page to draw one. Enter steps forward,
  Shift+Enter back, Escape closes, and the count beside the field is counted
  over the rendered text with whitespace flattened, which is how the search
  matches too.
- **Zoom, 50% to 300%**, in a new overflow menu. On Windows it re-lays-out the
  page at the new size instead of scaling a picture of it, because the pane
  already owns `Emulation.setDeviceMetricsOverride` for the canvas: the canvas
  scale and the reader's zoom are opposite requests and are now combined in one
  place rather than fighting.
- **The address bar says whether the connection is encrypted.** A quiet padlock
  on https, an amber warning on plain http. It also selects on focus and puts
  the real address back on Escape.
- **Back and Forward grey out when there is nothing that way.** They were always
  lit, so a dead button and a click that silently failed looked identical.
- **Bookmarks**, in the same menu: a star toggle whose label is its state, and
  the starred list under it, newest first, each row removable on hover. They
  live in extension storage rather than per pane, so a page starred in one pane
  is there in the next and survives a restart. Deliberately the small version:
  a list, not a bar, with no folders and no sync, because a browser pane is
  opened at a dev server or a docs page and closed again. Clicking one goes
  through the host's navigation guard like any other address, since a saved
  bookmark is only a string somebody stored.
- **Copy address** and **New browser pane** in the overflow menu. The menu
  carries `role="menu"` so the placement loop cuts it a hole in the webview, the
  same way the app's own menus stay above a native surface.

### Fixed in the chrome, found by rendering it

- **The find bar shipped permanently open.** `el.hidden` is one weak UA rule and
  any `display` in a stylesheet outranks it, so a `display:flex` on the row
  turned the attribute into a no-op. Both it and the menu now say `display:none`
  themselves.
- **A two-pixel stub of the accent colour sat at the left edge of every pane.**
  The progress line was hidden with `opacity:0` and `scaleX(0)` while idle, and a
  transparent zero-width element is still an element the compositor rounds up.
  It is `display:none` now.
- Escape that closes the overflow menu is eaten rather than passed on: TEDI's
  own shortcuts are capture-phase on `document` too, so one keystroke would
  otherwise close the menu and dismiss whatever else Escape is bound to.

### Documentation

- **A browser pane cannot be floated, and now nothing claims it can.** The
  refusal has been in the code since the review above; the manifest description
  and the README were still promising a split, the canvas and a float alike.
- **The permission table matches the manifest.** It listed `ui:toast`, which was
  dropped, and omitted `invoke:browser_list`. A stray row carrying a control
  character went with it.
- CI runs the address-bar table (`src/search.test.mjs`) and typechecks `src/`
  against `tedi.d.ts`. Both existed and neither was gated, so a call to a host
  method that no longer exists would have built cleanly and failed once, in the
  user's app.

## 0.3.0

The browser stops being a second application and becomes a pane.

- **The page is a webview TEDI creates, not a Chromium it finds.** The extension
  used to look for an installed Chrome, Edge, Brave or Chromium and download
  Chrome for Testing when there was none, start it as a child process, read its
  debugging port out of `DevToolsActivePort`, open a WebSocket to it, adopt one
  of its windows into TEDI's as a `WS_CHILD`, measure and cut away the title bar
  that window insisted on drawing inside its own client area, and stop the whole
  process again on an idle timer. It now asks the host for a Tauri child webview
  - the same `wry` surface the TEDI shell itself is drawn with - and the host
    puts it on the pane. Nothing is downloaded, nothing is spawned, and nothing has
    to be kept alive: a pane's page lives exactly as long as the pane.
- **One surface everywhere, instead of two.** There was a real window in the tabs
  view and a `Page.startScreencast` stream painted into a `<canvas>` on the
  canvas and in a float, because a window from another process cannot be scaled
  by a CSS transform, stacked between two DOM elements, or given the keyboard in
  a window whose proc nobody hooked. A webview the app owns has none of those
  problems, so the screencast is gone along with its frame pacing, its blur, its
  cursor polling and the handover between the two.
- **The canvas scales the PAGE, not a picture of it.** A pane on the canvas pins
  `Emulation.setDeviceMetricsOverride` to its own logical size at the on-screen
  scale, so a desktop page shrinks the way every other pane does instead of
  reflowing into a phone layout at 40% zoom. The window surface could not do this
  at all and the stream did it by upscaling a bitmap.
- **Several browser panes, at last.** Every pane was opened with no `reuseKey`,
  and that is what `openExtensionPane` dedupes on - so every call matched the
  first browser pane and the host focused it instead of opening a second. There
  could only ever be one browser in the whole app while the code around it was
  written for many. Each pane now mints its own key.
- **A pane comes back on the page you left it on.** The key is persisted on the
  leaf by the host, and the url is stored against it, so reopening a workspace
  restores the page rather than a blank one wearing the previous site's name.
- **The DevTools Protocol is reached in-process.** `CallDevToolsProtocolMethod`
  on the webview replaces the socket, so there is no port to open, no
  `--remote-allow-origins` to satisfy - Chrome answers 403 to any DevTools
  WebSocket carrying an `Origin` header, which is what made the socket version
  read as a hang - and nothing listening on loopback for another local program to
  drive. The agent surface is unchanged in shape: the same accessibility-tree
  snapshot, the same `[N]` refs, the same trusted input.
- **`targetId` became `paneId`, and `close` is gone.** A page is a pane now, not
  a tab inside a browser window, and a pane is closed by closing the pane.
- **Console capture moved into the page.** A request/response bridge carries no
  events, so the buffer is installed with
  `Page.addScriptToEvaluateOnNewDocument` and drained on demand. Known ceiling:
  it sees what the page's own JavaScript can see, so a CSP violation or a blocked
  request no longer shows up there.
- **Requires TEDI 0.4.54**, which adds the five `browser_*` commands this uses.

## 0.2.1

- **The address bar wears the host's input chrome.** It was filled with
  `--muted`, which is the token behind a hovered menu row rather than a field, so
  the one input in the toolbar read a shade off every other field in the app. On
  focus it swapped its background to `--background` - the PANE behind it - so a
  focused field dissolved into the pane instead of staying a field with a ring.
  And its 4px radius was dead on arrival, since the host squares every corner
  with an `!important` rule this stylesheet shares a document with. It now uses
  the same filled `--input` at 50%, transparent-border-to-`--ring` treatment the
  API Client's fields already mirror, with a lift in the fill on hover. Only the
  SIZE stays local: the toolbar is the densest chrome in the app, and density is
  a call site's call.

## 0.2.0

The pane stops being a picture of a browser and becomes a hole with one in it.

- **The Chromium window is placed on the pane that owns it.** A screencast is a
  video of a page: it costs an encode per frame, it upscales when the surface is
  scaled, the pointer is a synthesised one and the user agent is not Chrome's,
  which is enough for a Google sign-in to refuse. The window is adopted as a
  child of TEDI's own and held on the pane's rectangle instead, so the page is
  composited by the GPU at full resolution with the real pointer, native
  selection, native popups and an ordinary Chrome user agent. Windows only, and
  it is not a mode to handle: everywhere else, and whenever adoption fails, the
  pane falls back to the frame stream and behaves exactly as it did.
- **On the canvas it is a frame stream, deliberately.** That view puts every pane
  on one transformed layer where panes overlap, the whole surface zooms and
  anything off screen is culled - an OS window can do none of those, so a
  browser there sat at the right rectangle showing a 1:1 crop of a page you had
  asked to see at 40%, on top of every window stacked above it. The stream is an
  ordinary element, so the transform scales it, DOM order stacks it and
  `display:none` culls it. Same Chrome, same profile, same tab; only the painter
  changes, so a signed-in session survives switching views.
- **A floated pane gets the stream too.** An adopted window is sent clicks by
  position but never takes the keyboard on its own, and the host forwards focus
  to it from a window proc installed on the main window only - so a floated pane
  drew, scrolled, clicked and swallowed every keystroke.
- **Chromium runs `--app=`, so TEDI draws the only chrome.** No tab strip, no
  omnibox, no menu of its own; back, forward, reload and the address bar are the
  pane's. That is what lets the two surfaces match at all, since a screencast
  captures the page viewport and can never capture Chrome's own toolbar. It also
  deletes the omnibox caret bug outright and stops Chrome's Ctrl+T and Ctrl+W
  reaching into a pane. The price: no extensions button, no profile menu and no
  route to the Web Store from inside a pane, so unpacked extensions in
  `~/.tedi/browser/extensions/` are the way in. A Google sign-in is unaffected.
- **Chrome's title bar is cut out of the pane, because no window style removes
  it.** An `--app` window still paints a bar with the page title and three window
  buttons, inside its client area rather than as the OS caption: stripping
  `WS_CAPTION`, `WS_THICKFRAME`, `WS_SYSMENU` and both size boxes moves
  `outerHeight - innerHeight` from 39px to 37px. Two pixels. So the window is
  made larger than the pane by exactly the frame and shifted up and left, which
  puts the PAGE on the pane, and the frame is cut away with the same window
  region the occlusion clip already uses. The inset is measured, not guessed.
- **One pane is one page**, and the pane wears the page's title and favicon.
- **No status-bar item.** It duplicated what the pane header already says.
- **The frame stream renders at the size it is actually displayed at.** It sized
  its bitmap from the pane's layout box, which a CSS `transform` never touches,
  so the canvas rendered once at layout size and let the compositor upscale it.
  The scale now comes from `getBoundingClientRect()` over `clientWidth` times the
  display ratio, capped at 3x, with a quarter-second watcher because no observer
  fires for a transform. JPEG quality 70 to 90 in the same pass.
- **Fixed: scrolling on the canvas went the wrong way.** The wheel handler
  negated the deltas. `Input.dispatchMouseEvent` uses the DOM sign convention,
  not the legacy `WebMouseWheelEvent` one.
- **Fixed: a pane could never drop a favicon it had already shown.** `undefined`
  meant "unchanged" to the host and only a truthy icon was ever sent, so the
  previous site's mark stayed next to the new site's name, across restarts.
- **Fixed: no framed Chrome flashes on the way in.** The window stays parked
  while adoption is retried, instead of being placed on the pane meanwhile.

Requires TEDI 0.4.42, which adds the `dock_*` commands this uses.

## 0.1.1

Fixes a browser that could never connect on any machine.

- **Chromium refused every DevTools socket the extension opened.** Chrome answers
  403 to a WebSocket upgrade that carries an `Origin` header - "Rejected an
  incoming WebSocket connection from the <origin> origin" - and every socket
  opened from a web page carries one. The extension lives in TEDI's webview, so
  it was refused on every attempt while a plain CLI client (which sends no
  Origin) connected fine, which is why it read as a hang rather than a
  rejection. Chromium is now launched with `--remote-allow-origins` set to the
  webview's own origin, read at runtime so it is right in dev and in a release
  build alike. One origin, not `*`: the debugging port has no authentication of
  its own.
- **Toolbar icons were invisible.** The host returns an empty span from
  `ctx.ui.icon()` and fills it when its lazily-loaded icon chunk lands, so the
  cache cloned an empty master and every button stayed blank for the session.
  It now clones only once the master has rendered.
- **The pane could sit on a message forever.** `Cdp.connect` had no timeout, so
  a socket that neither opened nor failed stalled a loop that believed it was
  bounded; and re-binding a tab that was already streaming returned without
  clearing the note. Both fixed, and every message that leaves the pane without
  a page is now a button that retries.
- **"Manage Chrome extensions" left the pane dead.** It stops the headless
  instance to hand the profile to a visible window, and nothing brought it back.
  It now waits for that window to close, then restarts and re-attaches.
- A fresh browser opens on `about:blank` rather than Chrome's `chrome://newtab`,
  and `invoke:shell_bg_logs` - needed by the first-run engine download - is
  declared. **Reinstall rather than update in place** to grant it.

## 0.1.0

First release. A real Chromium inside TEDI, driven over the DevTools Protocol.

- Resolves an installed Chrome, Edge, Brave or Chromium before downloading
  anything; Chrome for Testing is fetched once, and only when the machine has
  none. Nothing is added to the TEDI installer.
- Renders into a pane over a CDP screencast, with trusted mouse and keyboard
  input and the emulated viewport pinned to the pane so coordinates map exactly.
- Stops encoding frames when the pane is hidden, and stops the process entirely
  after an idle timeout.
- Chrome Web Store extensions work and persist, on all three platforms, because
  the profile is a real Chromium profile.
- Gives agents the browser's own accessibility tree instead of a DOM scrape.
  One `browser` tool covering twenty-two actions, published to TEDI's own agent
  and re-advertised over MCP as `ext_browser` so an outside CLI drives the same
  tabs with the same call. `screenshot` comes back as a real image part on
  either route.
