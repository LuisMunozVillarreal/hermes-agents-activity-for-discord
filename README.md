# Hermes Agents Activity for Discord

A Hermes gateway plugin and an unpacked Chrome extension show activity beside Discord web thread links. They leave Discord's mention badges and typing indicators alone.

| Badge | What it tells you |
| --- | --- |
| Main | The plugin observed a root turn reach its first model call and has not observed it end. |
| W ? | Running workers are **unknown**. Child start/stop hooks include queued and finishing children. They establish ownership, not execution state. |
| P | Number of `running` entries in the last successful background-process list for the thread's observed session keys. It is not an OS-wide process count. |
| Input | An observed human-input request is still pending. |

`?` is not zero. A missing row means no activity to display from this profile's observations, not proof that the thread is idle. The plugin cannot reconstruct missed hooks after startup. A disconnected extension marks previously known rows `Unavailable` until it receives a replacement snapshot.

## Install

Use Chrome 116+ and a Hermes gateway profile with Discord and the API Server adapter in the **same process**. The API Server needs its own strong `API_SERVER_KEY`; never enter that key or a Discord bot token into Chrome.

1. Clone this repository. In `chrome://extensions`, turn on **Developer mode**, choose **Load unpacked**, and select `extension/app` in the checkout. Copy the extension ID shown on its card.
2. Install the plugin into the intended Hermes profile. It lives at the repository root:

   ```sh
   hermes plugins install LuisMunozVillarreal/hermes-agents-activity-for-discord --enable
   ```

   This installs the default branch. Until the implementation lands there, use the draft PR's fork and `--ref` with its full head SHA; load `extension/app` from that same revision.
3. Generate a separate random read token and set it as `DISCORD_ACTIVITY_TOKEN` in the gateway profile's secret environment. Add `chrome-extension://EXTENSION_ID` to the API Server's `API_SERVER_CORS_ORIGINS` (comma-separated). In the profile's `config.yaml`, also add it to the plugin's allowlist, preserving existing settings:

   ```yaml
   plugins:
     entries:
       hermes-agents-activity-for-discord:
         settings:
           allowed_origins:
             - "chrome-extension://EXTENSION_ID"
   ```

   Replace `EXTENSION_ID` in **both** places. Use the exact origin, without a wildcard or trailing slash. The API Server can reject the handshake before the plugin sees it. The route is mounted at gateway startup; configuration changes need a new gateway start to take effect.
4. In the extension's **Options**, save the endpoint and the same read token. On the same machine at the default port, use `ws://127.0.0.1:8642/plugins/hermes-agents-activity-for-discord/v1/ws`. For remote access, use `wss://` through a trusted TLS endpoint that forwards WebSocket upgrades. Then open or reload Discord web. The extension sends the token in the first socket message, never in the URL. It stores the token locally in the extension profile; **Clear settings** removes it.

## Compatibility and tests

The native fixture ran on Hermes `v0.23.1+6456.g5cecb84` (Python 3.14.9, aiohttp 3.14.5). Other releases are not certified. Registration requires `agent.secret_scope.get_secret`, `gateway.session_context.get_session_env`, `hermes_constants.hermes_home_key`, `hermes_cli.plugins.VALID_HOOKS`, and the plugin context's hook, unload, config and `api_server` handler APIs. Missing optional hook pairs produce unknown flags.

Production code uses `gateway.session_context.scoped_session_key` and `ctx.dispatch_tool('process_manage', {'action': 'list'})`, not a direct registry import. Missing, malformed, wrong-session or stale samples yield `P ?`. The native **test** imports `tools.process_registry` to adopt a real child process. On [inspected upstream main](https://github.com/NousResearch/hermes-agent/tree/a789234d31af86de37fed4466cbcc6774ba0415b), that import forwards to `terminal_backends.process_registry`; `tools.process_manage_tool` registers the tool. Source inspection is not a runtime compatibility test. Exact running counts need a separate upstream plugin-readable activity snapshot; this repository does not change Hermes core.

From the repository root, using the Hermes Python environment for the native fixture:

```sh
python -m unittest discover -s tests -v
node --test extension/tests/wire.test.mjs
python extension/package.py && python extension/tests/artifact.py
node extension/tests/browser.cjs
```

Without Hermes, the Python suite needs aiohttp and skips the native fixture. The browser fixture uses `playwright-core` and its matching Chromium, not a signed-in Discord profile. See [extension setup and test details](extension/README.md).

[GPL-3.0-only](LICENSE).
