# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

## [0.3.0] - 2026-12-12

### Added

- `AGENTS.md` with conventions for contributors and coding agents.
- Settings for every session at once: `/balance <mode> all` and `/codex [model] [effort] all` change mode, model and effort in all sessions, including open ones. `/balance all` and `/codex all` copy this session's values; `follow` makes a session use the shared values again; `reset all` goes back to the plugin config.
- The band shows where mode and Codex settings come from (`balance·all`, `codex·session`) and offers `set all` and `use all` buttons.
- "Change model or effort" in the Codex job confirmation: pick the model and reasoning effort for that one job, without sending the prompt again. The band and session settings don't change.

### Changed

This is a 0.x minor release, so it may break existing setups. Read these first:

- The newest pick now wins: a change for all sessions overrides older picks you made in a single session, and a later pick in a session overrides the shared value there. Only the person at the prompt or a band press can change the shared values; the Codex tier stays per session and is never saved.
- A bare `/codex` no longer saves a fitted effort for the session; it only reports it, and jobs still fit the effort when they start.
- CI and releases now test on Claude Code 2.1.322 instead of 2.1.300; the README names it as the tested version.

### Fixed

- The band's effort picker no longer offers levels the plugin doesn't know.
  - These include `persistent`, GPT-6.3 Astra's long-running Codex mode, which is not a reasoning level.
  - Picking `persistent` made every job that used the band's effort fail. It also let a job that asked for its own effort skip the band's ceiling.
  - A session effort already set to `persistent` is now ignored. The session uses the shared effort instead, or your configured default when there is none.
  - `/codex persistent` now explains the mode instead of saving `persistent` as the model.

### Security

- Typing "Run, don't ask again this session" under "Other" in a `full` job's confirmation no longer starts the job and stops the confirmation for later `safe` jobs; it refuses the job.

## [0.2.0] - 2026-11-10

### Added

- Config options `exploreAgent`, `codeAgent`, `planAgent`, `reviewAgent`, `gateAgent` and `codexInstructions`, so the routing policy uses your own agents.
- Plugin metadata: author, homepage, repository, license and keywords.
- MIT license, security policy, contributing guide, code of conduct, issue and PR templates, and CI.
- The band hints "is the Codex CLI installed and logged in?" when Codex has no reading and no model list.

### Changed

- The routing policy no longer names the author's personal agents (`scout`, `coder`, `designer`, `critic`, `gate-critic`) or the "Apply Ponytail (full)" line; those are now config.
- `codexModel` defaults to empty: the first model your Codex account lists in `~/.codex/models_cache.json`, else Codex's own default.
- When the configured effort is not supported by the model, a job uses the highest supported level below it instead of failing.
- The confirmation dialog lists extra writable dirs only for `full` jobs.
- The transcript pane also strips C1 control and bidi-override characters.
- The routing system prompt stays fixed, so changing mode never busts the prompt cache.
- A Codex job's effort is capped at the band's effort; the tool result says so when it caps a request.
- `safe` jobs say so when they ignore `writable_dirs` or `network`, which apply only in `full`.

### Fixed

- `safe` jobs must stay inside the session folder even after `full` is unlocked.
- `full` `writable_dirs` refuse your home, its ancestors, hidden folders directly in it (like `~/.ssh`) and plain files; so does `dir` when a `full` job runs outside the session folder.
- The prompt note and `codex_run` hooks fail safe on errors.

## [0.1.1] - 2026-10-18

### Added

- An `off` mode in the balance chips and `/balance off`.

## [0.1.0] - 2026-10-17

### Added

- Quota pace, mode decision (`auto`, `light`, `medium`, `full`) and routing policy text.
- Band above the prompt with mode chips, Codex model and effort pickers, quota bars and the current decision.
- `mcp__balancer__codex_run`, which runs Codex as a native background task through `safe` and `full` tiers, and a Bash guard that refuses direct Codex launches.
- Codex transcript pane and `/codex-log`; the pane strips control characters.
- Confirmation dialog before each Codex job.
- Watchdog that warns when a Codex job stalls (`stallMinutes`).
- Commands `/balance`, `/codex` and `/codex-trust`.
- Marketplace manifest and README.
