# OpenCode Away

[npm](https://www.npmjs.com/package/opencode-away) ·
[GitHub](https://github.com/mgatelabs/opencode-away) ·
[Issues](https://github.com/mgatelabs/opencode-away/issues)

A plugin for [OpenCode](https://opencode.ai) that sends a Pushover notification
when a coding session finishes — so you can walk away and get pinged when your
AI task is done, failed, or interrupted.

Instead of pinging on *every* idle session (and spamming you for short prompts),
you **opt in per session** with a single command:

```
/away
```

## Features

- **Opt-in per session** — arm with `/away`, cancel with `/away-off`
- **Threshold** — only notify when the task actually runs longer than you were away from
- **Per-event sounds** — different Pushover sound for success, failure, and interruption
- **Customizable messages** — templates with placeholders (`{seconds}`, `{error}`, `{session}`, `{project}`, `{action}`)
- **Permission pings** — optionally get pinged when OpenCode is *waiting for you* (blocked on a permission prompt)
- **Target a device** — send the ping to one of your Pushover devices (per-command, or a default via `PUSHOVER_DEVICE_ID`)
- **Link in the notification** — optional URL (e.g. a deep link or your editor)
- **Test command** — `/away-test` verifies your credentials before you need it
- **Config scaffolding** — `/away-init` writes a sample config file (per-project or global)
- **Per-project config** — a local `away-notify.json` overrides your global one
- **Credentials stay in env vars** — your Pushover token and user key are never written to config files

## Installation

The recommended way uses the OpenCode CLI (installs from npm and registers the plugin in your global config):

```bash
opencode plugin add opencode-away
```

That's it. To remove it later:

```bash
opencode plugin remove opencode-away
```

<details>
<summary>Manual installation</summary>

1. Install the package:

   ```bash
   npm install -g opencode-away
   ```

2. Register the plugin in your OpenCode configuration
   (`~/.config/opencode/opencode.json`, or a project `opencode.json`):

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": ["opencode-away"]
   }
   ```

</details>

## Configuration

### 1. Credentials (required)

Set your Pushover credentials as environment variables, where OpenCode starts.

Get them from <https://pushover.net/apps> (app token) and your Pushover user
profile (user key).

**On Windows**, add them to your user environment (visible to all new terminals):

```powershell
[Environment]::SetEnvironmentVariable("PUSHOVER_APP_TOKEN", "your-app-token", "User")
[Environment]::SetEnvironmentVariable("PUSHOVER_USER_KEY", "your-user-key", "User")
```

**On macOS / Linux**, add them to your shell profile
(`~/.zshrc` / `~/.bashrc`), or to a `.env` file that your OpenCode setup loads:

```bash
export PUSHOVER_APP_TOKEN="your-app-token"
export PUSHOVER_USER_KEY="your-user-key"
```

Then restart your terminal (or OpenCode) so the variables are picked up, and run
`/away-test` to confirm.

### 2. Default device (optional)

To send every notification to one of your Pushover devices by default, set a
third environment variable:

```powershell
[Environment]::SetEnvironmentVariable("PUSHOVER_DEVICE_ID", "your-device", "User")
```

```bash
export PUSHOVER_DEVICE_ID="your-device"
```

The value is Pushover's [`device` parameter](https://pushover.net/api#receive).
A device given on the command line (`/away phone`) overrides this default.

### 3. Options (optional)

Options can be provided in several places. Precedence, highest wins:

1. **Local (per-project) config** at `<project>/.opencode/away-notify.json`
2. **Global user config** at `~/.config/opencode/away-notify.json`
3. **Plugin options** in `opencode.json` (per project or global):

   ```jsonc
   {
     "$schema": "https://opencode.ai/config.json",
     "plugins": [
       {
         "package": "opencode-away",
         "options": {
           "title": "OpenCode",
           "minThresholdSeconds": 30,
           "sounds": { "failed": "siren" }
         }
       }
     ]
   }
   ```

4. **Built-in defaults**

The fastest way to get started is the in-TUI command:

```
/away-init            writes .opencode/away-notify.json for this project
/away-init global     writes ~/.config/opencode/away-notify.json
```

Then edit the generated file:

   ```json
   {
     "title": "OpenCode",
     "message": "Your AI task finished after {seconds} seconds.",
     "minThresholdSeconds": 30,
     "maxDurationSeconds": 0,
     "url": "",
     "urlTitle": "",
     "sounds": {
       "succeeded": "pushover",
       "failed": "siren",
       "interrupted": "cosmic",
       "permission": "climb"
     },
     "messages": {
       "succeeded": "Your AI task finished after {seconds} seconds.",
       "failed": "Your AI task failed after {seconds} seconds: {error}",
       "interrupted": "Your AI task was interrupted after {seconds} seconds.",
       "permission": "OpenCode is waiting for your permission: {action}"
     }
   }
   ```

### Option reference

| Option | Default | Description |
| --- | --- | --- |
| `title` | `"OpenCode"` | Prefix for notification titles |
| `message` | `"Your AI task finished after {seconds} seconds."` | Success message template (also the fallback for any kind) |
| `minThresholdSeconds` | `0` | Don't notify if the task finishes faster than this (e.g. `30` for short prompts) |
| `maxDurationSeconds` | `0` | Don't notify if the task runs *longer* than this (e.g. `3600`); `0` disables |
| `url` | `""` | URL attached to the notification (e.g. an editor deep link) |
| `urlTitle` | `""` | Label for the attached URL |
| `sounds.succeeded` | `"pushover"` | Pushover sound for a finished task |
| `sounds.failed` | `"siren"` | Pushover sound for a failed task |
| `sounds.interrupted` | `"cosmic"` | Pushover sound for an interrupted task |
| `sounds.permission` | `"climb"` | Pushover sound when the session is waiting on a permission prompt |
| `messages.*` | see sample | Per-event message templates (see placeholders below) |

Valid Pushover sounds include `pushover`, `siren`, `cosmic`, `climb`,
`magical`, `persistent`, `echo`, `updown`, `tugboat`, `alien`, `garage`,
`planet`, and `pushover` — see the
[Pushover docs](https://pushover.net/api#receive).

**Message placeholders:** `{seconds}`, `{error}`, `{session}` (session title),
`{project}` (directory name), `{action}` (permission action).

> **Security note:** never put `PUSHOVER_APP_TOKEN` / `PUSHOVER_USER_KEY` in
> config files or source control. They are read from the environment only.

## Usage

### `/away` — arm a session

```
/away              notify when this session finishes
/away 60           ...but only if it takes longer than 60 seconds
/away phone        target the device named "phone"
/away 60 phone     both
```

You'll get a confirmation message. When the session finishes (and the threshold
was met), you receive a Pushover notification. Running `/away` again re-arms
with the new settings.

### `/away-off` — cancel

```
/away-off
```

Removes the pending notification for this session.

### `/away-test` — verify setup

```
/away-test
```

Sends a test push immediately. If you see it, your credentials and (optionally)
device targeting work.

### `/away-init` — scaffold a config file

```
/away-init             writes .opencode/away-notify.json in this project
/away-init global      writes ~/.config/opencode/away-notify.json
```

The config content is generated by the plugin (same sample as
`away-notify.sample.json` in this repo), so nothing needs to be copied by hand.
If a file already exists at the target it is left untouched. After editing the
generated file, restart OpenCode (or run `/reload`) so the new settings apply.

## Troubleshooting

- **`Missing Pushover credentials...`** — the env vars aren't visible to
  OpenCode. Set them (see above) and restart the terminal or OpenCode.
- **`Pushover failed: [...]`** — the Pushover API rejected the message. Common
  causes: bad user key, app in maintenance mode, or a device name that doesn't
  exist. Check the errors in the OpenCode logs.
- **No notification, task clearly ran long** — the session may have finished
  before the threshold, or `maxDurationSeconds` was exceeded. Check the
  `[opencode-away]` lines in the OpenCode log
  (`~/.local/share/opencode/log/opencode.log` on macOS/Linux).
- **Permission pings** only fire for sessions you armed with `/away`, so a
  blocked session you forgot to arm stays silent.

If something is broken, please
[open an issue](https://github.com/mgatelabs/opencode-away/issues) with the
relevant `[opencode-away]` log lines (redact your keys).

## License

MIT — see [LICENSE](./LICENSE).
