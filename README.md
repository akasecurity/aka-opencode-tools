<picture>
  <source media="(prefers-color-scheme: dark)" srcset="media/cover-dark.svg">
  <img src="media/cover-light.svg" alt="aka-opencode-tools by AKA Security, guards for OpenCode. Illustration: five lanes, one for each coding agent, run under one gate labeled guards. In the OpenCode lane a van labeled curl | bash is stopped at a lowered barrier, and a vehicle labeled opencode drives on." width="100%">
</picture>

<p align="center">
  <a href="#install"><b>Install</b></a> &nbsp;·&nbsp;
  <a href="#what-it-does"><b>What it does</b></a> &nbsp;·&nbsp;
  <a href="#what-this-does-not-stop"><b>What this does not stop</b></a> &nbsp;·&nbsp;
  <a href="SECURITY.md"><b>Security</b></a>
</p>

<h3 align="center">Guards for OpenCode.</h3>

<p align="center">
  <img alt="version" src="https://img.shields.io/github/v/tag/akasecurity/aka-opencode-tools?label=version&color=blue">
  <img alt="license" src="https://img.shields.io/github/license/akasecurity/aka-opencode-tools?color=green">
</p>

The AKA tool kits are siblings of each other, one for each coding agent. The others are for
[Claude Code](https://github.com/akasecurity/aka-claude-tools),
[Codex](https://github.com/akasecurity/aka-codex-tools),
[Antigravity](https://github.com/akasecurity/aka-agy-tools) and
[Pi](https://github.com/akasecurity/aka-pi-tools).

## What it does

Runs on [OpenCode](https://opencode.ai).

| Before a call runs | After a call ran |
|---|---|
| Stops a download piped into a shell | Removes tokens and keys from what any tool returns, such as command output, MCP tools, files and searches, and tells the model that the marker in their place is no reason to rotate anything |
| Stops a shell command that writes to a startup file of bash or zsh | |
| Stops a command that deletes your home folder, a system folder or what others have in the shared temp folder | |
| On macOS, stops `pkill` with an option after the pattern: it would match almost every process | |
| Stops a known key or token in a command with `curl`, `wget`, `nc`, `ncat`, `socat` or `fetch`, or in MCP input | |
| Copies work that git has not saved before a git command throws it away, such as `git reset --hard` | Says in the output how to get that work back |

On OpenCode 2.x it also covers the calls that a script makes through the `execute` tool. If the guard cannot check a call,
the call is blocked. With [trufflehog](https://github.com/trufflesecurity/trufflehog) installed it recognizes more kinds
of secrets before a call. When trufflehog fails on a command, the other checks still decide. OpenCode 1.x shows a warning then; 2.x has
no way for a plugin to show one.

## Install

Clone this repository, then name the folder in `~/.config/opencode/opencode.json`. OpenCode 2.x:

```json
{ "plugins": ["/path/to/aka-opencode-tools"] }
```

OpenCode 1.x uses `"plugin"` instead of `"plugins"`.

Then start OpenCode and ask it to run `echo "echo hello" | bash`. The answer must say "aka-opencode-tools blocked this
call". OpenCode goes on without a plugin that it cannot find or load, so do this once after the install.

Tried on OpenCode 1.18.0, 1.19.6, 2.5.1 and 2.6.7. It does not work on 1.1.4.

## A message of your own is blocked?

A longer text that you pass to a command (`mytool send <<'EOF' …`) is checked like a command, unless the command is
known to only write, keep or print it. So a message that mentions `curl … | bash` is stopped. Name your tool in the
environment of OpenCode: `export CT_TEXT_COMMANDS="mytool send, notes add"`. OpenCode 2.x runs plugins in a background
service that keeps the environment it started with, so run `opencode service restart` after that.

The text for a named command is no longer checked, so name only commands that never run what they read. Common shells
and interpreters are ignored on the list. It counts for the command on its own, not in a loop, with its output in a
pipe, or with a variable set in front of it.

## Work that git has not saved

Before `git reset --hard`, `git checkout -- <file>`, `git restore`, `git clean -f` or a forced switch, the guard copies the
files that would be lost into a small repo of their own, `aka-saved` in the git folder of the repo. The command then runs as
usual. No push, clone or `git gc` of your repo takes the copies along. A copy stays for a week, the newest 50 stay longer.

The agent is told the exact command to get a file back. To see or remove the copies yourself:

```bash
git --git-dir="$(git rev-parse --git-common-dir)/aka-saved" for-each-ref refs/saved   # the copies, the newest last
rm -r "$(git rev-parse --git-common-dir)/aka-saved"                                   # remove all of them
```

Not copied:

- files that git ignores, such as `.env`
- a file that git does not know yet and that `git reset --hard` overwrites
- more than 200 MB or 2,000 files at once, or a copy that would take more than 4 seconds
- what `git stash drop` or `git worktree remove` takes away
- work lost by a command inside `bash -c "…"` or a script, or in a folder named through a variable set elsewhere
- a staged version of a file whose content on disk is back at the last commit, or that is gone from disk

A copy keeps the content of a file byte for byte, not exact permissions such as `600`.

## What this does not stop

- A delete of a folder that the command names through a variable, or inside a script it starts.
- A download that is run in another way than through a pipe into a shell: `bash -c "$(curl …)"`, `bash <(curl …)`,
  `curl … | python3`, or a file that is saved first and run then.
- A key or token in a command with another program, such as `ssh`, `gh`, `git push` or `http`.
- In output, secrets of other kinds than these: keys and tokens of Anthropic, AWS, GitHub, GitLab, Google (API
  keys), npm, OpenAI (project keys), Slack and Stripe, webhook secrets, and private keys.
- What OpenCode writes with its own file tools, a shell startup file included.
- Secrets in what you type or attach, in instruction files such as `AGENTS.md`, or in files that OpenCode writes.
- On OpenCode 1.x: a secret in the error message of an MCP tool. On 2.x it is removed.
- Output that is too deeply nested to check. It is passed on as it is.
- What the model sends to tools that other plugins add, unless they come from an MCP server. Their results are cleaned.
- Secrets of a kind it does not know, and commands that hide what they do. It is a guardrail, not a sandbox. OpenCode's
  own permission rules can ask before a command runs.

## Development

`npm test`. The rules come from guard-core, copied to `lib`; don't edit that copy.
To change a rule, open an issue here.
