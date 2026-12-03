# Discord thread activity 0.1.0

`app/` is the unpacked MV3 extension for Chrome 116 or newer. Open its extension options to set the WebSocket endpoint and token. Save replaces both; Clear settings disconnects and erases them. The token is stored in extension-origin IndexedDB in the local profile, not synced, and is never prefilled. Enter it only for a service you trust. Use `wss://` except for local development on `localhost`, IPv4 loopback or `[::1]`.

The service worker opens one socket while at least one Discord tab is subscribed. It authenticates on every connection, pings every 20 seconds and answers server pings. A failed connection, 40 seconds without a first snapshot, or 40 seconds without a valid heartbeat or new snapshot causes a retry at the next heartbeat check. Backoff starts at one second and caps at 15 seconds. A reconnect waits for a complete v1 snapshot; omitted rows disappear. Sequence numbers must advance within an epoch on the same socket.

Only `https://discord.com` receives the content script. It appends its own indicators to navigation/tree links with a `/channels/<guild>/<thread>` path. It does not patch Discord's code, touch typing or mention nodes, or handle input events. Main is green, process counts blue and needs-input amber. Purple `W` counts are individual running workers from the Hermes activity reader. Without that reader the plugin sends `null` (`W ?`); child lifecycle hooks also include queue and cleanup time. A gray `?` means unknown; `0` is a reported zero. Previously tracked rows show `Unavailable` when disconnected. Before the first snapshot no rows are known. No goals, tool names or other server fields are passed to the content script.

## Local checks

Run from this directory:

```sh
node --test tests/wire.test.mjs
node tests/browser.cjs
python3 package.py && python3 tests/artifact.py
```

The browser fixture was tested with Node 22, `playwright-core` 1.65.1 and its matching Chromium binary. To prepare a local test checkout, run `npm install --no-save --package-lock=false playwright-core@1.65.1` here and then `npx playwright-core install chromium`. If it is not on Node's module path, set `PLAYWRIGHT_CORE` to the absolute path of that package. The fixture runs the unpacked extension in a disposable profile, intercepts the Discord page, and connects only to a synthetic loopback WebSocket server. It advances the worker heartbeat clock without waiting on wall time. No live profile, credentials or service are needed. No Playwright files or dependencies go in the ZIP.

`dist/discord-thread-activity-0.1.0.zip` contains only the runtime files, with `manifest.json` at its root. The artifact check compares every archived file to the source used by the fixture.
