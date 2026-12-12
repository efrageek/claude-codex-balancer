# Codex tiers and permissions

Every `codex_run` job runs in Codex's `workspace-write` sandbox. Nothing ever passes `danger-full-access` or `--dangerously-*`.

| Tier | What Codex gets | Who picks it |
|---|---|---|
| `safe` (default) | `--ignore-user-config`: none of your Codex plugins, MCP servers or hooks, and no network. It writes only in `dir`, which must sit inside the session's folder (a worktree works), even after `full` is unlocked. | the default; the model can also pick it for one job while `full` is on |
| `full` | your whole Codex config (plugins, MCP servers, hooks), plus optional `network: true` and `writable_dirs`, and a `dir` outside the session's folder (within the limits below) | you, for this session only, with `/codex-trust full` or the `tier:` button in the band; then it is the default for new jobs |

While `full` is off, the model asks you for it when a task needs it and tells you why; it cannot switch it on. `/codex-trust full` only works when typed at the prompt, not when it arrives as a relayed message. The unlock is not saved, so each session starts in `safe`, and it is never shared: `/balance … all` and `/codex … all` change mode, model and effort for every session, never the tier.

In `full`, `writable_dirs`, and a `dir` outside the session's folder, may not be `/`, your home folder (or anything holding it), or anything inside a hidden folder directly in your home (like `~/.ssh` or `~/.config`); a writable dir must also be a directory, not a file. In `safe`, `writable_dirs` and `network` are ignored, and the tool result says so.

"The session's folder" is the folder the session runs in when the job starts; if the session moves to another folder, the allowed area moves with it. If you start a session in your home folder itself, all of it counts as the session's folder, hidden folders included, so start sessions in a project folder.

What stays risky in `full`: Codex is then your whole agent. A prompt injected through `TASK.md` or repository content could use your Codex plugins (Slack, browser, computer use) or read files outside the repo. Unlock it only for tasks that need it.

## Permission rules

No permission rule is needed to install or use the plugin. It allows only the exact command it built itself (matched by the plugin's own origin, which nothing else can forge).

Keep these out of `permissions.allow`:

- `Bash(codex exec:*)` or any broad Bash rule: it would let the model run Codex with any flags (sandbox bypass, MCP commands) without asking.
- `mcp__balancer__codex_run`: leave it unlisted so you confirm each Codex job.
- Other shell tools (terminal tools, process runners, Monitor): the Bash guard only covers Bash.

## Bash guard

The plugin refuses Bash commands that look like a Codex launch (`codex` or `codex.js` as a word, or a path ending in `/codex`), including wrappers such as `timeout 20 codex`. This is a convenience, not the security boundary: a determined spelling can slip past it, and then your normal permission prompt is what stops it, so the rules above matter. It also refuses lowercase prose such as `-m "fix codex runs"`; capitalize or rephrase it.

Only the main session can start Codex jobs: `codex_run` refuses calls from subagents.

## Confirming jobs

Before each Codex job the plugin asks you in Claude Code's own dialog, showing the tier, model, effort, folder, and (for `full` jobs) any extra dirs or network. A `safe` job offers "Run, don't ask again this session", so in auto mode you confirm once; a `full` job asks every time. If your permission rules allow `codex_run` (or you run with permissions bypassed) it starts without asking; if they deny it, it never starts; with no one to ask (`claude -p`) it is refused.

The dialog also offers "Change model or effort" whenever there is something to change (another model in your Codex model list, or another effort level). It asks two more questions, then starts the job at once:

1. **Model**: the job's model first, then up to three others from your model list. You can type another model under "Other"; it must be a model slug and, when you have a model list, be in it, or the job is refused. With no other model listed, this question is skipped.
2. **Effort**: up to four levels the chosen model supports (all six when your model list doesn't have the model), listed as the job's effort (or the nearest supported level below it), then the levels below it, nearest first, then those above. The lowest level is always one of the four, so at `xhigh` you see `xhigh`, `high`, `medium`, `low`. A typed level must be one the model supports, or the job is refused. A model with a single level skips this question; a model with no level the plugin knows refuses the job.

Your pick applies to that job only: the band, `/codex` and the session settings stay as they were. It may go above the band's effort ceiling, which limits the model's requests, not yours. Choosing it never turns on "don't ask again", and dismissing either question refuses the job like "Cancel". The option appears only when the dialog does, so not after "don't ask again", when your permission rules allow `codex_run`, or when permissions are bypassed. Typing an option's label under "Other" counts only when that option is shown: "Change model or effort" typed when it is not offered, or "Run, don't ask again this session" typed in a `full` job's dialog, refuses the job.
