import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Plugin } from "@opencode/plugin";

// ---------------------------------------------------------------------------
// Pushover
// ---------------------------------------------------------------------------

const PUSHOVER_API = "https://api.pushover.net/1/messages.json";
const DEVICE_PATTERN = /^[A-Za-z0-9_-]{1,25}$/;

type Kind = "succeeded" | "failed" | "interrupted" | "permission";

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

// Layer 1: code defaults.
interface Defaults {
  title: string;
  message: string;
  minThresholdSeconds: number;
  maxDurationSeconds: number;
  url: string;
  urlTitle: string;
  sounds: Record<Kind, string>;
  messages: Record<Kind, string>;
}

const DEFAULTS: Defaults = {
  title: "OpenCode",
  message: "Your AI task finished after {seconds} seconds.",
  minThresholdSeconds: 0,
  maxDurationSeconds: 0,
  url: "",
  urlTitle: "",
  sounds: {
    succeeded: "pushover",
    failed: "siren",
    interrupted: "cosmic",
    permission: "climb",
  },
  messages: {
    succeeded: "Your AI task finished after {seconds} seconds.",
    failed: "Your AI task failed after {seconds} seconds: {error}",
    interrupted: "Your AI task was interrupted after {seconds} seconds.",
    permission: "OpenCode is waiting for your permission: {action}",
  },
};

// ---------------------------------------------------------------------------
// Config file locations
// ---------------------------------------------------------------------------

// Per-project config lives in <project>/.opencode/; the global user config in
// ~/.config/opencode/.
function localConfigPath(projectDirectory?: string): string | undefined {
  return projectDirectory
    ? path.join(projectDirectory, ".opencode", "away-notify.json")
    : undefined;
}

const globalConfigPath = path.join(
  os.homedir(),
  ".config",
  "opencode",
  "away-notify.json",
);

function readConfigFile(filePath: string): Record<string, unknown> | undefined {
  try {
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Missing or invalid config: treated as absent.
  }
  return undefined;
}

// Sample config written by /away-init.
const SAMPLE_CONFIG = {
  title: "OpenCode",
  message: "Your AI task finished after {seconds} seconds.",
  minThresholdSeconds: 30,
  maxDurationSeconds: 0,
  url: "",
  urlTitle: "",
  sounds: {
    succeeded: "pushover",
    failed: "siren",
    interrupted: "cosmic",
    permission: "climb",
  },
  messages: {
    succeeded: "Your AI task finished after {seconds} seconds.",
    failed: "Your AI task failed after {seconds} seconds: {error}",
    interrupted: "Your AI task was interrupted after {seconds} seconds.",
    permission: "OpenCode is waiting for your permission: {action}",
  },
};

function writeSampleConfig(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${JSON.stringify(SAMPLE_CONFIG, null, 2)}\n`, "utf8");
}

interface ResolvedConfig {
  title: string;
  message: string;
  minThresholdSeconds: number;
  maxDurationSeconds: number;
  url: string;
  urlTitle: string;
  sounds: Record<Kind, string>;
  messages: Record<Kind, string>;
}

// Precedence (highest wins):
//   1. local project config  <project>/.opencode/away-notify.json
//   2. global user config    ~/.config/opencode/away-notify.json
//   3. ctx.options (opencode.json "plugins" entry)
//   4. code defaults
function loadConfig(options: unknown, projectDirectory?: string): ResolvedConfig {
  const opts = (options && typeof options === "object" ? options : {}) as Record<
    string,
    unknown
  >;
  const localPath = localConfigPath(projectDirectory);
  const local = localPath ? readConfigFile(localPath) : undefined;
  const global = readConfigFile(globalConfigPath);

  const pick = (key: string, fallback: string | number): string | number => {
    const value: unknown = local?.[key] ?? global?.[key] ?? opts[key];
    if (value === undefined || value === null || value === "") return fallback;
    if (typeof value === "string" || typeof value === "number") return value;
    return fallback;
  };

  const mergeMaps = (key: "sounds" | "messages"): Record<Kind, string> => ({
    ...DEFAULTS[key],
    ...((opts[key] as Record<string, string> | undefined) ?? {}),
    ...((global?.[key] as Record<string, string> | undefined) ?? {}),
    ...((local?.[key] as Record<string, string> | undefined) ?? {}),
  });

  return {
    title: String(pick("title", DEFAULTS.title)),
    message: String(pick("message", DEFAULTS.message)),
    minThresholdSeconds: Number(pick("minThresholdSeconds", DEFAULTS.minThresholdSeconds)),
    maxDurationSeconds: Number(pick("maxDurationSeconds", DEFAULTS.maxDurationSeconds)),
    url: String(pick("url", DEFAULTS.url)),
    urlTitle: String(pick("urlTitle", DEFAULTS.urlTitle)),
    sounds: mergeMaps("sounds"),
    messages: mergeMaps("messages"),
  };
}

// ---------------------------------------------------------------------------
// Pushover client
// ---------------------------------------------------------------------------

async function sendPushover(
  cfg: ResolvedConfig,
  args: {
    message: string;
    title?: string;
    sound?: string;
    device?: string;
  },
): Promise<void> {
  const token = process.env.PUSHOVER_APP_TOKEN;
  const user = process.env.PUSHOVER_USER_KEY;

  if (!token || !user) {
    throw new Error(
      "Missing Pushover credentials. Set PUSHOVER_APP_TOKEN and PUSHOVER_USER_KEY.",
    );
  }

  // Device precedence: command-specified > PUSHOVER_DEVICE_ID env > all devices.
  const device = args.device || process.env.PUSHOVER_DEVICE_ID;

  const payload = new URLSearchParams({
    token,
    user,
    title: args.title ?? cfg.title,
    message: args.message,
    sound: args.sound ?? "pushover",
  });

  if (device) {
    payload.set("device", device);
  }
  if (cfg.url) {
    payload.set("url", cfg.url);
  }
  if (cfg.urlTitle) {
    payload.set("url_title", cfg.urlTitle);
  }

  const response = await fetch(PUSHOVER_API, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: payload,
  });

  const result = (await response.json()) as {
    status?: number;
    errors?: string[];
  };

  if (!response.ok || result.status !== 1) {
    throw new Error(
      `Pushover failed: ${JSON.stringify(result.errors ?? result)}`,
    );
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function parseArguments(input: string) {
  const args = input.trim().split(/\s+/).filter(Boolean);

  let seconds = 0;
  let device: string | undefined;

  if (args.length > 2) {
    throw new Error("Usage: /away [seconds] [device]");
  }

  if (args.length > 0) {
    if (/^\d+$/.test(args[0])) {
      seconds = Number(args[0]);
      device = args[1];
    } else {
      device = args[0];
    }
  }

  if (device && !DEVICE_PATTERN.test(device)) {
    throw new Error("Invalid Pushover device name.");
  }

  return { seconds, device };
}

function fillTemplate(template: string, vars: Record<string, string>): string {
  let out = template;
  for (const [key, value] of Object.entries(vars)) {
    out = out.split(`{${key}}`).join(value);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Plugin
// ---------------------------------------------------------------------------

interface ArmedState {
  armedAt: number;
  thresholdMs: number;
  device?: string;
}

export default Plugin.define({
  id: "opencode-away",

  async setup(ctx) {
    const cfg = loadConfig(ctx.options, ctx.location?.directory);

    console.log("[opencode-away] Plugin loaded.");

    const armedSessions = new Map<string, ArmedState>();

    const project = (() => {
      try {
        const directory = ctx.location?.directory;
        if (!directory) return "";
        return path.basename(path.resolve(directory));
      } catch {
        return "";
      }
    })();

    // Best-effort session title, for the notification body.
    async function sessionTitle(sessionID: string): Promise<string> {
      try {
        const res = await ctx.session.get({ sessionID });
        const title = res?.data?.title;
        return title ? title.slice(0, 60) : "(no title)";
      } catch {
        return "(no title)";
      }
    }

    function notificationFor(
      kind: Kind,
      vars: Record<string, string>,
    ): { title: string; message: string; sound: string } {
      const titles: Record<Kind, string> = {
        succeeded: `${cfg.title} - Task Complete`,
        failed: `${cfg.title} - Task Failed`,
        interrupted: `${cfg.title} - Task Interrupted`,
        permission: `${cfg.title} - Permission Required`,
      };
      return {
        title: titles[kind],
        message: fillTemplate(cfg.messages[kind], vars),
        sound: cfg.sounds[kind] ?? "pushover",
      };
    }

    // Sends a push and returns a human-readable status line.
    async function push(args: {
      kind: Kind;
      vars: Record<string, string>;
      device?: string;
    }): Promise<string> {
      const { title, message, sound } = notificationFor(args.kind, args.vars);
      try {
        await sendPushover(cfg, { title, message, sound, device: args.device });
        return "notification sent";
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        console.error("[opencode-away] Notification failed:", msg);
        return `notification failed: ${msg}`;
      }
    }

    // -----------------------------------------------------------------
    // Commands
    // -----------------------------------------------------------------

    async function commandStatus(status: { sessionID: string; text: string }): Promise<void> {
      // Synthetic messages resume the agent by default in OpenCode v2.
      await ctx.session.synthetic({ ...status, resume: false });
    }

    await ctx.command.transform((editor) => {
      editor.add({
        name: "away",
        description:
          "Notify through Pushover when this session finishes. Usage: /away [seconds] [device]",

        execute: async ({ sessionID, prompt }) => {
          let seconds: number;
          let device: string | undefined;

          try {
            ({ seconds, device } = parseArguments(prompt.text ?? ""));
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            await commandStatus({
              sessionID,
              text: `**/away** ${msg}`,
            });
            return;
          }

          const thresholdSeconds = Math.max(cfg.minThresholdSeconds, seconds);

          armedSessions.set(sessionID, {
            armedAt: Date.now(),
            thresholdMs: thresholdSeconds * 1000,
            device,
          });

          await commandStatus({
            sessionID,
            text:
              `**/away armed.** I'll send a Pushover notification when this ` +
              `session finishes (after at least ${thresholdSeconds}s). ` +
              `Device: ${device ?? "all devices"}. Use /away-off to cancel.`,
          });

          console.log(
            `[opencode-away] Armed session ${sessionID}. ` +
              `Threshold: ${thresholdSeconds}s. Device: ${device ?? "all devices"}.`,
          );
        },
      });

      editor.add({
        name: "away-off",
        description: "Cancel a pending Pushover notification for this session.",

        execute: async ({ sessionID }) => {
          const removed = armedSessions.delete(sessionID);
          await commandStatus({
            sessionID,
            text: removed
              ? "**/away-off** Pending Pushover notification cancelled."
              : "**/away-off** No pending notification for this session.",
          });
          if (removed) {
            console.log(`[opencode-away] Disarmed session ${sessionID}.`);
          }
        },
      });

      editor.add({
        name: "away-test",
        description: "Send a test Pushover notification to verify your setup.",

        execute: async ({ sessionID }) => {
          try {
            await sendPushover(cfg, {
              title: `${cfg.title} - Test`,
              message:
                "This is a test notification from opencode-away. " +
                "If you can read this, your Pushover setup works.",
              sound: "pushover",
            });
            await commandStatus({
              sessionID,
              text:
                "**/away-test** Test notification sent — check your device.",
            });
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            console.error("[opencode-away] Test failed:", msg);
            await commandStatus({
              sessionID,
              text: `**/away-test** ${msg}`,
            });
          }
        },
      });

      editor.add({
        name: "away-init",
        description:
          "Write a sample away-notify.json config file. Usage: /away-init [local|global]",

        execute: async ({ sessionID, prompt }) => {
          const arg = (prompt.text ?? "").trim().toLowerCase();

          if (arg !== "" && arg !== "local" && arg !== "global") {
            await commandStatus({
              sessionID,
              text:
                "**/away-init** Usage: `/away-init [local|global]` — " +
                "`local` writes `.opencode/away-notify.json` in this project " +
                "(the default), `global` writes `~/.config/opencode/away-notify.json`.",
            });
            return;
          }

          const localPath = localConfigPath(ctx.location?.directory);
          const target =
            arg === "global"
              ? globalConfigPath
              : arg === "local"
                ? localPath
                : localPath ?? globalConfigPath;

          if (!target) {
            await commandStatus({
              sessionID,
              text:
                "**/away-init** No project directory is available for a local " +
                "config. Use `/away-init global` instead.",
            });
            return;
          }

          if (fs.existsSync(target)) {
            await commandStatus({
              sessionID,
              text:
                `**/away-init** A config file already exists at \`${target}\` — ` +
                `I left it untouched. Edit it to your liking, then restart ` +
                `OpenCode (or run /reload) to apply your settings.`,
            });
            return;
          }

          try {
            writeSampleConfig(target);
            console.log(`[opencode-away] Wrote sample config to ${target}`);
            await commandStatus({
              sessionID,
              text:
                `**/away-init** Wrote a sample config file to \`${target}\`. ` +
                `Edit it (your Pushover credentials stay in env vars), then ` +
                `restart OpenCode (or run /reload) to apply your settings.`,
            });
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            console.error("[opencode-away] Failed to write config:", msg);
            await commandStatus({
              sessionID,
              text: `**/away-init** Could not write the config file: ${msg}`,
            });
          }
        },
      });
    });

    // -----------------------------------------------------------------
    // Event listener
    // -----------------------------------------------------------------

    const controller = new AbortController();

    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: [
            "session.execution.succeeded",
            "session.execution.failed",
            "session.execution.interrupted",
            "permission.asked",
          ],
          signal: controller.signal,
        })) {
          const data = (event as { data?: { sessionID?: string } }).data;
          const sessionID = data?.sessionID;
          if (!sessionID) continue;

          // Permission requests ping for armed sessions (they need the
          // user back at the keyboard to answer).
          if (event.type === "permission.asked") {
            const armed = armedSessions.get(sessionID);
            if (!armed) continue;
            const action = (
              event as unknown as { data?: { action?: string } }
            ).data?.action;
            const status = await push({
              kind: "permission",
              vars: {
                action: action ?? "an action",
                session: await sessionTitle(sessionID),
                project,
              },
              device: armed.device,
            });
            console.log(
              `[opencode-away] Permission ping for ${sessionID}: ${status}`,
            );
            continue;
          }

          // Execution completion: only notify if armed.
          const armed = armedSessions.get(sessionID);
          if (!armed) continue;

          // Disarm before sending to prevent duplicate notifications.
          armedSessions.delete(sessionID);

          const elapsed = Date.now() - armed.armedAt;

          if (elapsed < armed.thresholdMs) {
            console.log(
              `[opencode-away] Session ${sessionID} finished too quickly.`,
            );
            continue;
          }

          if (
            cfg.maxDurationSeconds > 0 &&
            elapsed > cfg.maxDurationSeconds * 1000
          ) {
            console.log(
              `[opencode-away] Session ${sessionID} exceeded max duration.`,
            );
            continue;
          }

          const kind: Kind =
            event.type === "session.execution.failed"
              ? "failed"
              : event.type === "session.execution.interrupted"
                ? "interrupted"
                : "succeeded";

          const detail =
            kind === "failed"
              ? ((event as unknown as {
                  data?: { error?: { message?: string } };
                }).data?.error?.message ?? "unknown error")
              : "";

          const status = await push({
            kind,
            vars: {
              seconds: String(Math.round(elapsed / 1000)),
              error: detail,
              action: "",
              session: await sessionTitle(sessionID),
              project,
            },
            device: armed.device,
          });
          console.log(
            `[opencode-away] ${event.type} for ${sessionID}: ${status}`,
          );
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          console.error("[opencode-away] Event listener error:", error);
        }
      }
    })();

    // Clean up event listener when plugin unloads.
    return () => {
      controller.abort();
      armedSessions.clear();
    };
  },
});
