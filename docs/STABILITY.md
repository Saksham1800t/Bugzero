# Stability promise

This takes effect with **BugZero 1.0.0**. Releases before it (0.0.x) may still change anything, although in practice
flags, commands and settings have been kept.

From 1.0.0, BugZero follows [Semantic Versioning](https://semver.org/): a change that breaks something listed under
"What is promised" needs a new major version.

## What is promised

- **Commands and their flags:** `hunt`, `rescue`, `watch`, `undo`, `init`, `vibe`, `hook install` and
  `hook uninstall`, with the flags `--help` lists. A pre-push hook installed by one 1.x release keeps working with
  later ones.
- **Exit codes:** `0` when everything passes or was fixed, `1` otherwise.
- **Settings:** the keys of `.bugzerorc` (`model`, `protect`, `allow`, `patience`, `focusTests`, `maxTokens`, `tools`,
  `maxToolRequests`, `triageModel`, `commands`) and what they mean.
- **Environment variables:** `OPENROUTER_API_KEY`, `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY` and
  `OLLAMA_HOST`.
- **`--json` output:** as [its schemas](json-schema) describe it. New fields may appear, so read the fields you need and
  ignore the rest. A field is not removed or given another meaning without a new `schemaVersion`.
- **Library:** `hunt()` and `rescue()`, their options, their results and the exported types.
- **GitHub Action:** its inputs (`path`, `max-attempts`, `timeout`, `base-branch`, `github-token`) and outputs
  (`fixed`, `pull-request-url`).
- **Safety defaults:** the files BugZero never edits or sends to a model do not get fewer without a major version.
  Protecting more files is not a breaking change.
- **Backups:** `undo` restores the backups any 1.x release made, and the older `.opspilot.bak` ones.

## What may change in any release

- The wording of logs, messages and reports. Scripts should use `--json` and exit codes, not the text.
- The prompts, and how files are picked for them. Sending **more kinds** of a project's data than
  [PRIVACY.md](PRIVACY.md) describes is different: it is only ever added as something you switch on.
- What a model answers, and so whether a particular failure gets fixed. No release can promise a fix.
- The default model, and which models `vibe` and `init` suggest, since providers add and retire them. A model you named
  stays the one that is used.
- The internal packages under `packages/`, which are not published.

## Deprecation

Something promised here is removed only in a new major version. Before that it keeps working in at least one release
that says it is deprecated, in the [CHANGELOG](../CHANGELOG.md) and, for a command or flag, in `--help`.

`bugzero protect` is deprecated already: use `hunt`. It stays through 1.x.

## Node.js

BugZero 1.x runs on **Node.js 22.12 or later**. Requiring a newer Node.js is a major change.

## Security fixes

A security fix may narrow something promised here, for example by refusing a file that used to be edited. The CHANGELOG
says so when it does. See [SECURITY.md](../SECURITY.md).
