// Guard for OpenCode: a thin adapter around guard-core (lib/guard-core.js). It decides nothing itself.
// One plugin for both versions: OpenCode 1.x calls `server`, 2.x calls `setup`.
// A throw in the hook before a call blocks the call, so every error there fails closed.
const NAME = "aka-opencode-tools";

// Kept, not thrown: OpenCode goes on without a plugin that fails to load.
let core, broken;
try {
  core = await import("./lib/guard-core.js");
  if (typeof core.evaluateBash !== "function" || typeof core.evaluateMcpInput !== "function") throw new Error("it is incomplete");
} catch (e) {
  broken = e;
}

const stop = (why) => { throw new Error(`${NAME} ${why}`); };
// OpenCode replaces other characters in the names it builds from a server name.
const clean = (name) => name.replace(/[^a-zA-Z0-9_-]/g, "_");

// `warn` shows a text to the user; OpenCode 2.x gives a plugin no way to do that.
function check(kind, tool, input, warn) {
  if (broken) stop(`could not load its rules (${broken.message}), so this call is blocked`);
  if (kind === "shell" && typeof input?.command !== "string") stop("found no command to check in this shell call, so it is blocked");
  // Commands of the user's own that only take a text, such as "mytool send, notes add".
  const textCommands = (process.env.CT_TEXT_COMMANDS ?? "").split(",");
  const decision = kind === "shell" ? core.evaluateBash(input.command, { textCommands }) : core.evaluateMcpInput(tool, input);
  if (decision.kind === "block") stop(`blocked this call: ${decision.reason}`);
  if (decision.kind !== "allow") stop(`got an unknown answer from guard-core (${decision.kind}), so this call is blocked`);
  // No trufflehog is a normal install, not news on every command.
  const failed = decision.notices.find((n) => n.reason === "failed");
  if (failed) warn?.(`${NAME}: ${failed.message}`);
}

const redact = (value) => broken ? value : core.redactValue(value).value;
const redactContent = (content) => Array.isArray(content) ? content.map((part) => part.type === "text" ? redact(part) : part) : redact(content);

export default {
  id: NAME,

  async server({ client }) {
    let servers = [];
    // Not waited for, and a failure is ignored: `opencode run` has no screen to show it on.
    const warn = async (message) => { try { await client.tui.showToast({ body: { message, variant: "warning" } }); } catch {} };
    const kindOf = (tool) => tool === "bash" ? "shell" : servers.some((s) => tool.startsWith(`${s}_`)) ? "mcp" : null;
    return {
      config: async (config) => { servers = Object.keys(config.mcp ?? {}).map(clean); },
      "tool.execute.before": async ({ tool }, { args }) => {
        const kind = kindOf(tool);
        if (kind) check(kind, tool, args, warn);
      },
      // A shell call gives { output, metadata }, an MCP call the result of the server: { content, structuredContent }.
      "tool.execute.after": async ({ tool }, out) => {
        if (!kindOf(tool)) return;
        for (const key of ["output", "metadata", "structuredContent"]) if (out[key] !== undefined) out[key] = redact(out[key]);
        if (out.content !== undefined) out.content = redactContent(out.content);
      },
    };
  },

  async setup(ctx) {
    // Other tools have a namespace too, so the name has to be the one of an MCP server.
    const kindOf = async ({ tool, info }) => {
      if (tool === "shell") return "shell";
      const namespace = info?.options?.namespace;
      if (!namespace) return null;
      return (await ctx.mcp.list()).data.some((s) => clean(s.name) === clean(namespace)) ? "mcp" : null;
    };
    await ctx.tool.hook("execute.before", async (event) => {
      const kind = await kindOf(event);
      if (kind) check(kind, event.tool, event.input);
    });
    await ctx.tool.hook("execute.after", async (event) => {
      if (!await kindOf(event)) return;
      if (event.status === "error") event.error.message = redact(event.error.message);
      else event.result = { ...event.result, output: redact(event.result.output), content: redactContent(event.result.content) };
    });
  },
};
