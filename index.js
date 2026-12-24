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
function check(kind, tool, input, { id, cwd, warn }) {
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
  // Work that git has not saved is copied before the command throws it away. The agent is told in the output.
  let copies = [];
  try { if (kind === "shell") copies = core.keepUnsavedWork(input.command, input.workdir ?? cwd); } catch {} // no copy is no reason to block
  if (kept.size > 100) kept.clear(); // of calls that never came back
  if (copies.length) kept.set(id, copies.map((n) => `${NAME}: ${n.message}`));
}

const kept = new Map(); // by the id of a call: the copies made before it
function notesOn(id) {
  const notes = kept.get(id) ?? [];
  kept.delete(id);
  return notes;
}

// `input`: what the model wrote for the call. A value that is in it is no news to the model.
const redact = (value, input) => broken ? value : core.redactValue(value, undefined, { note: true, input, maxChars: Infinity }).value;
const hasText = (part) => part?.type === "text" || part?.type === "resource_link" || typeof part?.resource?.text === "string";

// The cleaned fields of a result. No marker may say that the value was removed from it when a part was not checked:
// an image, another file, or a value that is nested too deeply.
function cleanResult(result, keys, input) {
  if (broken) return {};
  const pass = (note) => {
    let found = false, unchecked = !!result.attachments?.length;
    const one = (value) => {
      const r = core.redactValue(value, undefined, { note, input, maxChars: Infinity });
      if (r.count) found = true;
      if (r.truncatedScan) unchecked = true;
      return r.value;
    };
    // A resource with binary data only: its address is text, the data is not checked.
    const part = (p) => {
      if (hasText(p)) return one(p);
      unchecked = true;
      return typeof p?.resource?.uri === "string" ? { ...p, resource: { ...p.resource, uri: one(p.resource.uri) } } : p;
    };
    const fields = {};
    for (const key of keys) if (result[key] !== undefined) fields[key] = key === "content" && Array.isArray(result.content) ? result.content.map(part) : one(result[key]);
    return { fields, again: note && found && unchecked };
  };
  const first = pass(true);
  return (first.again ? pass(false) : first).fields;
}

export default {
  id: NAME,

  async server({ client, directory }) {
    let servers = [];
    // Not waited for, and a failure is ignored: `opencode run` has no screen to show it on.
    const warn = async (message) => { try { await client.tui.showToast({ body: { message, variant: "warning" } }); } catch {} };
    const kindOf = (tool) => tool === "bash" ? "shell" : servers.some((s) => tool.startsWith(`${s}_`)) ? "mcp" : null;
    return {
      config: async (config) => { servers = Object.keys(config.mcp ?? {}).map(clean); },
      "tool.execute.before": async ({ tool, callID }, { args }) => {
        const kind = kindOf(tool);
        if (kind) check(kind, tool, args, { id: callID, cwd: directory, warn });
      },
      // A shell call gives { output, metadata }, an MCP call the result of the server: { content, structuredContent }.
      // Every tool: a secret met by accident is as likely in a file or a search as in the output of a command.
      "tool.execute.after": async ({ callID, args }, out) => {
        if (!out) return; // a subtask that failed
        Object.assign(out, cleanResult(out, ["output", "metadata", "structuredContent", "content"], args));
        for (const note of notesOn(callID)) out.output = `${out.output ?? ""}\n${note}`;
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
      if (kind) check(kind, event.tool, event.input, { id: event.id, cwd: ctx.location?.directory });
    });
    await ctx.tool.hook("execute.after", async (event) => {
      const notes = notesOn(event.id);
      if (event.status === "error") event.error.message = [redact(event.error.message, event.input), ...notes].join("\n");
      else event.result = { ...event.result, ...cleanResult(event.result, ["output", "content"], event.input) };
      if (notes.length && event.status !== "error") event.result.content = [...(event.result.content ?? []), ...notes.map((text) => ({ type: "text", text }))];
    });
    // The output of a command in the background comes as a message of its own, past the hook above.
    for (const request of ["context", "compaction"]) await ctx.session?.hook?.(request, async (event) => {
      if (broken) return;
      const cleanText = (text) => text.includes("<background-result") ? core.redactText(text).text : text;
      for (const m of event.messages) m.content = typeof m.content === "string" ? cleanText(m.content) : m.content.map((p) => p.type === "text" ? { ...p, text: cleanText(p.text) } : p);
    });
  },
};
