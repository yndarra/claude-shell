# Claude Shell

A Windows desktop app for [Claude Code](https://code.claude.com) in the style of the Code tab of the Claude desktop app. It runs the official Claude Code CLI through the [Agent SDK](https://code.claude.com/docs/en/agent-sdk/overview) (the SDK ships its own `claude.exe`). Sessions are the regular Claude Code sessions in `~/.claude/projects`, so you can continue the same conversation here, in a terminal or in the desktop app.

[Русская версия](README.ru.md)

> Unofficial project, not affiliated with or endorsed by Anthropic. "Claude" is a trademark of Anthropic.

## Features

- **Sessions sidebar like the desktop app.** Pinned, your own groups and Recents. Forks are nested under their parent. Drag and drop with a live placeholder, per-group sorting, double-click to rename. Groups and pins can be imported from the Claude desktop app.
- **Search through the text of all sessions.** The sidebar search finds sessions by title and by what was said in them, with a snippet of each match; a click opens the session right at that message with Ctrl+F already filled in. Matches only in commands, tool output or thinking are listed separately as "deeper". It uses the ripgrep that ships inside the SDK's `claude.exe`, so gigabytes of transcripts are searched in about a second, with no index and no background work.
- **Several accounts, chosen per session.** The terminal login of Claude Code itself plus any number of Anthropic API keys. Switching the account of a session restarts its process and continues the conversation with full history.
- **Usage limits.** 5-hour and weekly rings for accounts that have subscription limits, refreshed in the background.
- **Connection guard.** Before talking to Claude the app checks that its servers are reachable from a supported country. If not, messages wait in a queue and go out by themselves when the connection is back.
- **Desktop-style conversation.** Grouped tool calls ("Ran 3 commands, edited 1 file") with image thumbnails and a viewer, message actions (copy, fork, chapter, read aloud, rewind, edit), double Esc to rewind, side chat and quote for selected text, Ctrl+F search, a message queue while Claude is working.
- **Panels.** Files (changes of the session and a folder tree), a PowerShell terminal, a built-in browser that Claude can drive, local artifacts (HTML pages Claude publishes).
- **Remote Control.** Continue a session from the Claude mobile app or claude.ai/code.
- **Take over a session.** If a session is open in the Claude desktop app or in a terminal, "Take over here" closes it there (only that session's Claude Code process) so the conversation doesn't split into two branches.
- **Automation.** Auto-continue after a usage limit resets, scheduled tasks.
- **Small things.** Drafts and queued messages survive restarts, the reading position survives window resizes, statuses like the desktop app (running, waiting for you, done, limit, interrupted).
- **Interface in English or Russian** (the button in the sidebar header).

## Requirements

- Windows 10 or 11.
- Node.js 20+ and npm.
- One of:
  - Claude Code signed in on this computer (`claude` in a terminal; Claude Shell uses whatever it is signed in with);
  - an Anthropic API key from [console.anthropic.com](https://console.anthropic.com).

## Getting started

```bash
npm install
node node_modules/electron/install.js   # newer npm versions skip install scripts
npm run build
npm start
```

`ClaudeShell.bat` does the same on the first run. To get a standalone app with its own name and icon that can be pinned to the taskbar and Start, run `npm run install-app`. It creates `%LOCALAPPDATA%\Programs\Claude Shell\Claude Shell.exe` and a Start menu shortcut. The code stays in the project folder, so changes don't require reinstalling, only an update of the `electron` package does.

After changing the interface run `npm run build`. A banner in the window then offers to reload it, or to restart the app when the main process changed. For live development use `npm run dev`.

## Sign-in and Anthropic's rules

Claude Shell never asks for your claude.ai credentials. It works with:

- **Terminal login**: whatever Claude Code itself is signed in with on this computer;
- **API key accounts**: keys are stored encrypted with Windows DPAPI (Electron `safeStorage`).

There is no "Sign in with claude.ai" button on purpose. Anthropic's documentation for the Agent SDK says: *"Unless previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their products, including agents built on the Claude Agent SDK. Use the API key authentication methods described in the Quickstart instead."* ([Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)) See also [Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance).

If you need claude.ai sign-in for your own personal use, you can add it as an optional module (see below). You are responsible for making sure that your use complies with Anthropic's terms.

## Optional modules

Any `.mjs` file in `electron/extras/` (the folder is git-ignored) that exports `register(ctx)` is loaded at startup:

```js
// electron/extras/my-module.mjs
export const features = { /* e.g. claudeaiLogin: true */ };

export function register(ctx) {
  // ctx: { handle, emit, getAccount, pollAccount, home, netEvent, log, testRun }
  //   handle(channel, fn) — register an IPC handler for the window
  //   emit(event)         — send an event to the window
  //   netEvent()          — tell the connection guard that the network may have changed
  return { cancelAll() { /* called on exit */ } };
}

// Optional: buttons in the sidebar header, right of "Claude Shell"
export const headerButtons = [
  { id: 'my-app', title: { en: 'Open my app', ru: '…' }, svg: '<circle cx="12" cy="12" r="8"/>', run() { /* … */ } },
];
```

`svg` is the inside of a 24×24 `<svg>` drawn with `currentColor` strokes, like the app's own icons.

A claude.ai sign-in module declares `features = { claudeaiLogin: true }`. The Accounts window then shows a "Sign in with claude.ai" section that calls these IPC channels, which the module must handle:

| Channel | Arguments | Returns |
|---|---|---|
| `cs:login-start` | `{ accountId?, email? }` | `{ loginId }`; then emits `{ kind: 'login', loginId, url \| error \| done, accountId, email }` |
| `cs:login-code` | `loginId, code` | — |
| `cs:login-cancel` | `loginId` | — |
| `cs:account-add` | `name, token` | `{ id }` (an account with a `claude setup-token` token) |

Accounts it creates are stored with `kind: 'oauth'` (a separate `CLAUDE_CONFIG_DIR` in `~/.claude-shell/accounts/<id>`, see `electron/auth.mjs`) or `kind: 'token'`. The official CLI should do the actual sign-in, for example `claude auth login --claudeai` with `CLAUDE_CONFIG_DIR` set to the account folder.

## Slash commands

Type `/` for suggestions. Claude Code commands (`/compact`, `/context`, `/usage`, `/mcp`, skills and plugin commands) are sent to the CLI and run there. The app adds its own: `/remote-control [name | off]`, `/rename [title]`, `/clear`, `/model`, `/effort`, `/status`, `/export`, `/resume`, `/memory`, `/exit`, `/login`, `/help`.

## Testing

- `electron . --selftest=<folder>`: a live cycle on Haiku (new session, permission, reply, resume, Remote Control, rewind, browser and artifact, auto mode). The log goes to `~/.claude-shell/test.log`.
- `electron . --show --capture=<png> --eval-file=<js> --quit-after-capture`: a screenshot and a DOM check. Test runs don't write the config.
- `electron . --show --lang=en`: the English interface without changing the saved language.
- `scripts/align/`: a pixel check that icons sit exactly in the middle of the digits of the neighbouring text.

## License

[MIT](LICENSE)
