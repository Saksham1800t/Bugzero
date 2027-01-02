<div align="center">

<img src="apps/bugzero/logo.svg" alt="BugZero logo: a pixel beetle with a check mark" width="96" height="96" />

# BugZero

### Your build breaks. BugZero fixes it. Automatically.

**[Website](https://bugzero-cli.vercel.app/)** · [Fix build errors with AI](https://bugzero-cli.vercel.app/fix-build-errors) · [GitHub Action](https://bugzero-cli.vercel.app/github-action)

[![npm version](https://img.shields.io/npm/v/bugzero.svg?style=flat-square)](https://www.npmjs.com/package/bugzero)
[![npm downloads](https://img.shields.io/npm/dm/bugzero.svg?style=flat-square)](https://www.npmjs.com/package/bugzero)
[![CI](https://img.shields.io/github/actions/workflow/status/Saksham1800t/Bugzero/ci.yml?branch=main&label=CI&style=flat-square)](https://github.com/Saksham1800t/Bugzero/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FSaksham1800t%2FBugzero%2Fbadges%2Fcoverage.json&style=flat-square)](https://github.com/Saksham1800t/Bugzero/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](https://opensource.org/licenses/MIT)
[![Node.js](https://img.shields.io/badge/Node.js-22.12%2B-green?style=flat-square)](https://nodejs.org)
[![pnpm](https://img.shields.io/badge/maintained%20with-pnpm-cc00ff.svg?style=flat-square)](https://pnpm.io/)

**BugZero** is an autonomous, AI-powered CLI that detects and repairs build, lint, and test failures — locally or as a GitHub Action that opens the fix as a pull request.

<img src="apps/bugzero/demo.svg" alt="Animated terminal demo of bugzero rescue detecting and fixing a TypeScript build error" width="700" />

<sub>Illustrative animation of a <code>bugzero rescue</code> run using the tool's real log output format.</sub>

</div>

---

## Quick Start

```bash
npm install -g bugzero
export OPENROUTER_API_KEY="your_openrouter_api_key_here"
bugzero rescue --path /path/to/your/project
```

Or let BugZero set the project up first: `bugzero init` shows what it found, helps you pick a model, and writes `.bugzerorc`.

That's it — BugZero runs your build, diagnoses the failure, generates a patch, applies it, and re-verifies, looping until it's green or it runs out of attempts.

---

## Why BugZero?

Modern applications fail at build and deployment time for reasons that are repetitive, predictable, and ultimately fixable by a knowledgeable agent. BugZero bridges the gap between raw compiler output and working code — automatically.

- **No more debugging the same TypeScript error twice.** The agent reads the error, finds the file, generates the fix, and verifies it.
- **Safe by design.** Every modified file gets a `.bugzero.bak` backup, and a multi-file fix is applied and rolled back as one atomic unit.
- **Forgiving, not brittle.** If the AI's suggested patch doesn't match the file byte-for-byte, BugZero falls back to whitespace-normalized and similarity-scored matching before giving up.
- **Model agnostic.** DeepSeek, Claude, Gemini, GPT-4o, Llama, or any model on OpenRouter.
- **CI-native.** Run it as a GitHub Action instead of a local CLI, and let it open the fix as a PR.

---

## How It Works

```
bugzero rescue
      │
      ▼
 Run Build + Lint + Tests
      │
      ▼
 Any failures? ── No ──▶ Build already passing. Exit cleanly.
      │
     Yes
      │
      ▼
 Capture and parse error logs
      │
      ▼
 Prompt selected LLM via LangGraph Agent
      │
      ▼
 Parse structured fix suggestion (one or more file patches)
      │
      ▼
 Apply patches atomically (exact → whitespace → similarity match, with .bak backups)
      │
      ▼
 Re-run build to verify the fix
      │
      ▼
 Build fixed? ── Yes ──▶ Print fix details. Exit success.
      │
      No
      │
      ▼
 Max attempts reached? ── Yes ──▶ Exit with failure logs.
      │
      No
      │
      └──────────────────▶ Prompt LLM again (next attempt)
```

---

## Features

### Repair engine

- **Autonomous repair loop.** `bugzero rescue` runs your build, lint, and tests. When something fails, it sends the error output — along with the relevant source files and directory listings as context — to an LLM, applies the fix the model proposes, and re-runs validation. It repeats, feeding any patch failures back to the model, until everything passes or the attempt limit is reached (3 by default; change it with `--max-attempts`, which accepts any whole number of 1 or more). The loop is a stateful LangGraph graph: analyze, patch, verify.
- **Multi-file patches.** One fix can edit several files at once — for example, a renamed export plus every file that imports it. All patches in an attempt are applied as a single atomic unit: if any one of them fails to apply, every file touched in that attempt is restored to its original content, so you never end up with a half-applied fix.
- **Fuzzy patch matching.** LLMs rarely reproduce code byte-for-byte, so BugZero locates each patch in three tiers: an exact match first, then a whitespace-normalized line match (tolerates indentation and spacing drift), then a similarity-scored match (average per-line similarity of at least 85%). If two locations look equally plausible, it refuses to guess and reports a failed patch instead of risking an edit in the wrong place.
- **Multi-model support.** Works with any model available on OpenRouter — DeepSeek, Claude, Gemini, GPT-4o, Llama, and more. Choose one interactively with `bugzero vibe`; the choice is saved per project in `.bugzerorc`. Claude, OpenAI and Gemini models can also be called directly through their makers' own APIs, and models run by Ollama on your own machine work too.

### Safety

- **Backups on every patch.** Each file BugZero modifies gets a `.bugzero.bak` copy of its original content first. The backup is written once per run, so it always restores what you had, even if the fix took several attempts. A leftover backup from an earlier run is replaced. Before 0.0.86 the backups were called `<file>.opspilot.bak`. `bugzero undo` still restores them, and a new fix replaces one it finds; if you ignored the old name in `.gitignore`, add `*.bugzero.bak` too.
- **Project boundary.** BugZero only reads and edits files inside the project you point it at. A patch whose path leaves the project (with `../`, an absolute path elsewhere, or a symlink or junction that points out) is refused before any file changes, and the model is told why. Files outside the project are never added to what is sent to the model, even if an error log mentions them.
- **Protected files.** BugZero never edits secrets (`.env`, `.env.*`, `*.pem`, `*.key`, `.npmrc`, `.netrc`, `.pypirc`), `.git/`, CI configuration (`.github/workflows/`, `.gitlab-ci.yml`, `.circleci/`, and similar), lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`), `node_modules/`, its own `.bugzero.bak` backups, or its settings file `.bugzerorc`. A patch to one of them is refused before any file changes, and the model is told to fix the problem elsewhere. Secret files are also never sent to the model, even if an error log names them. You can adjust the list in `.bugzerorc` (see Configuration), except that a fix can never edit `.bugzerorc` itself, so it cannot change these rules. Files you add with `protect` also cannot be read or searched by the model when you use `--tools`.
- **Dry-run mode.** `bugzero rescue --dry-run` runs validation and error analysis, but makes no fix attempts and never modifies your source files (it still writes a report that diagnoses the failures it found). It exits with code 1 if it found failures and 0 if everything already passes, so you can use it as a check in scripts.
- **Prompt size limits.** Very long error output and very large source files are shortened before being sent to the model (for logs, the start and end are kept), so a big failure can't exceed the model's context window or waste tokens.
- **Command timeouts.** `--timeout <seconds>` (available on both `hunt` and `rescue`) stops any build, lint, or test command that runs longer than that. It kills the whole process tree rather than just the shell, so a hung test run cannot linger in the background, and the step is reported as failed along with whatever output it produced. Without it, a command that hangs will hang BugZero too, so it is worth setting in CI.

### Project awareness

- **Framework detection.** Identifies Next.js, NestJS, Vite, Remix, Astro, SvelteKit, Nuxt, Angular, Create React App, or a plain TypeScript project from its config files and dependencies, and shows the result in the run banner.
- **Package manager detection.** Runs build, lint, and test with the tool your project actually uses — npm, pnpm, yarn, or bun. It checks the `packageManager` field in `package.json` first, then `pnpm-workspace.yaml` or a lockfile, and falls back to npm.
- **Script-aware validation.** Only runs the build, lint, and test scripts your `package.json` actually defines. A missing script is reported as skipped rather than failed, so a project without a `lint` script no longer shows a false lint failure. You can also give any step [your own command](#your-own-commands). Pointing `--path` at a directory with no `package.json` stops immediately with a clear error, unless `.bugzerorc` gives it [a command to run](#your-own-commands).
- **Error parsing.** Recognizes TypeScript compiler errors (file, line, column, message), ESLint errors, Jest failures, pytest failures and Go, Rust and Java compiler and test errors to classify what broke and how many errors were found. Output in any other format is still passed to the model as raw logs.

### Integrations and output

- **Markdown reports.** Every `hunt` and `rescue` run writes `bugzero-report.md` to the target project: a pass/fail summary of build, lint, and tests, the full error logs, the model used, token usage, and before/after diffs for every file patched. The terminal prints a clickable link straight to it.
- **JSON output.** Add `--json` to `hunt` or `rescue` to print the result as a single JSON document on stdout, with all human-readable logs moved to stderr and the exit code unchanged (0 on success, 1 otherwise), so scripts and CI can parse it. See [Scripting and CI](#scripting-and-ci).
- **GitHub Action mode.** Run the same repair loop in CI. Instead of patching a local checkout, the Action commits every changed file in one atomic commit through the GitHub API and opens a pull request — see [GitHub Action Mode](#github-action-mode) below.

---

## GitHub Action Mode

Instead of running BugZero on your machine, run it in CI: when a check fails, it opens a pull request with the fix instead of patching your local checkout.

```yaml
name: BugZero Auto-Fix

on:
  workflow_run:
    workflows: ["CI"]
    types: [completed]

jobs:
  fix:
    if: github.event.workflow_run.conclusion == 'failure'
    runs-on: ubuntu-latest
    permissions:
      contents: write
      pull-requests: write
    steps:
      - uses: actions/checkout@v7
        with:
          ref: ${{ github.event.workflow_run.head_branch }}

      - uses: pnpm/action-setup@v6 # or npm/yarn — whatever installs your project's deps
      - run: pnpm install

      - uses: Saksham1800t/Bugzero@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          base-branch: ${{ github.event.workflow_run.head_branch }}
        env:
          OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}
```

Once, in the repository's **Settings → Actions → General**, turn on **Allow GitHub Actions to create and approve pull requests**. Without it GitHub refuses to open the pull request. `@v1` follows the newest 1.x release. To stay on one release, use its own tag, such as `@v1.0.0`.

It commits every changed file as a single atomic commit via the GitHub API — no local git push needed — then opens the PR. Full input/output reference: [`apps/github-action`](apps/github-action/README.md).

---

## Installation

Install globally from the npm registry:

```bash
npm install -g bugzero
```

---

## Setup

BugZero calls AI models through [OpenRouter](https://openrouter.ai) unless you choose a Claude model to call directly (see [Using Anthropic directly](#using-anthropic-directly) and [Using OpenAI directly](#using-openai-directly) [Using Gemini directly](#using-gemini-directly) and [Running a model locally with Ollama](#running-a-model-locally-with-ollama)), so by default it needs an OpenRouter API key. Set it as an environment variable before running any command.

**Linux / macOS:**
```bash
export OPENROUTER_API_KEY="your_openrouter_api_key_here"
```

**Windows (PowerShell):**
```powershell
$env:OPENROUTER_API_KEY="your_openrouter_api_key_here"
```

**Or** create a `.env` file in the project you are targeting (the folder you pass with `--path`, or the current folder if you don't):
```env
OPENROUTER_API_KEY=your_openrouter_api_key_here
```

BugZero uses the closest `.env` at or above that folder. A variable already set in your shell always wins over the file, and the target project's `.env` wins over one in the folder you ran the command from.

Settings that decide where requests go are never taken from a `.env` file: proxy variables (`HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY` and their npm forms), `NODE_TLS_REJECT_UNAUTHORIZED`, `NODE_EXTRA_CA_CERTS`, `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL` (also `OPENAI_API_BASE`), `GEMINI_BASE_URL` (also `GOOGLE_GEMINI_BASE_URL`) and `OLLAMA_HOST`. BugZero says when it ignores one. If you need a proxy, your own certificate or an API gateway, set it in your shell or CI.

### Using Anthropic directly

To call Claude without OpenRouter, name a Claude model in `.bugzerorc` and give BugZero an Anthropic key:

```json
{ "model": "claude-opus-5-5" }
```

```bash
export ANTHROPIC_API_KEY="your_anthropic_api_key_here"
```

- **How BugZero chooses.** A model that starts with `claude-` and has no slash goes straight to Anthropic. A model with a slash, such as `anthropic/claude-opus-5-5`, still goes through OpenRouter, so no existing setting changes. Nothing is chosen for you: with no model set, BugZero still uses its OpenRouter default, even if only an Anthropic key is present.
- **The key.** `ANTHROPIC_API_KEY` from your shell or the project's `.env`, or a sign-in made with `ant auth login`. No OpenRouter key is needed. Set `ANTHROPIC_BASE_URL` in your shell if you use an API gateway.
- **If Claude declines a request** for safety reasons, on the newest models (`claude-fable-5-2`, `claude-fable-5-1`, `claude-opus-5-5`, `claude-opus-5` and `claude-sonnet-5-5`) Anthropic retries it on a substitute Claude model within the same call, and BugZero reports the model that answered. On other models, or if the substitute declines too, BugZero stops and says so.
- **Model IDs** have no date on the end (`claude-opus-5-5`, not `claude-opus-5-5-20260101`). `bugzero vibe` and `bugzero init` list a Claude model for this; you can also type any model name there, or edit `.bugzerorc` yourself.
- Replies are streamed, up to 32,000 tokens long unless `--max-tokens` or `maxTokens` leaves less. BugZero does not set thinking, effort or sampling options, so each model's own defaults apply.

### Using OpenAI directly

To call OpenAI without OpenRouter, name an OpenAI model in `.bugzerorc` and give BugZero an OpenAI key:

```json
{ "model": "gpt-4o" }
```

```bash
export OPENAI_API_KEY="your_openai_api_key_here"
```

- **How BugZero chooses.** A model that starts with `gpt-`, `chatgpt-` or `o` and a digit (`o1`, `o3-mini`, `o4-mini`) and has no slash goes straight to OpenAI. A model with a slash, such as `openai/gpt-4o`, still goes through OpenRouter. With no model set, BugZero still uses its OpenRouter default, even if only an OpenAI key is present.
- **The key.** `OPENAI_API_KEY` from your shell or the project's `.env`. No OpenRouter key is needed. Set `OPENAI_BASE_URL` (up to and including `/v1`) in your shell if you use an API gateway.
- Replies are limited with `max_completion_tokens`, which current OpenAI models accept, and which counts a reasoning model's thinking as well as its answer. A very small limit can therefore leave nothing for the answer, and BugZero treats that as a reply that was cut off. No other setting is sent, so each model's own defaults apply.

### Using Gemini directly

To call Google's Gemini API without OpenRouter, name a Gemini model in `.bugzerorc` and give BugZero a Gemini key:

```json
{ "model": "gemini-2.5-flash" }
```

```bash
export GEMINI_API_KEY="your_gemini_api_key_here"
```

- **How BugZero chooses.** A model that starts with `gemini-` and has no slash goes straight to Google. A model with a slash, such as `google/gemini-2.5-flash`, still goes through OpenRouter. With no model set, BugZero still uses its OpenRouter default, even if only a Gemini key is present.
- **The key.** `GEMINI_API_KEY` from your shell or the project's `.env`; `GOOGLE_API_KEY` is used if that is not set. If both are set, `GEMINI_API_KEY` wins. No OpenRouter key is needed. The key travels in a request header, never in the address. Set `GEMINI_BASE_URL` (no path) in your shell if you use an API gateway.
- BugZero uses Gemini's own `generateContent` method. Replies are limited with `maxOutputTokens`, which counts a model's thinking as well as its answer, so a very small limit can leave nothing for the answer; BugZero treats that as a reply that was cut off. Thinking summaries are not requested, and no thinking or sampling setting is sent, so each model's own defaults apply.

### Running a model locally with Ollama

To keep a run on your own machine, use a model served by [Ollama](https://ollama.com). Name it with an `ollama/` prefix in `.bugzerorc`; no key or account is needed:

```json
{ "model": "ollama/qwen2.5-coder:7b" }
```

```bash
ollama pull qwen2.5-coder:7b
```

- **How BugZero chooses.** A model that starts with `ollama/` goes to Ollama, with the prefix removed (`qwen2.5-coder:7b` here). Nothing else changes: models with other slash names still go through OpenRouter.
- **Where Ollama is.** `http://127.0.0.1:11434` unless `OLLAMA_HOST` is set in your shell, in the same forms Ollama accepts (`host:port`, `:port`, or a full address). A project's `.env` cannot set it. If BugZero cannot reach Ollama, it says where it looked and how to start it.
- **What to expect.** BugZero uses Ollama's OpenAI-compatible endpoint and limits replies with `max_tokens`. That endpoint cannot set the context length for a single request, so the model's own setting applies (Ollama's `OLLAMA_CONTEXT_LENGTH`, or `num_ctx` in a Modelfile), and a prompt longer than it may be cut short by Ollama without an error. Small local models also follow BugZero's instructions less reliably than hosted ones, so start with a larger coding model.

---

## Commands

### `bugzero hunt`
Run build, lint, and test checks. Reports all failures without modifying any files. Accepts `--timeout <seconds>` and `--json`, like `rescue`.

```bash
bugzero hunt --path /path/to/your/project
```

`hunt` contacts no AI model and needs no key: `bugzero-report.md` gets the status of each check and the raw logs. For a diagnosis written by a model, ask for one, which sends the error output to your AI provider:

```bash
bugzero hunt --ai-report
```

To have it every time, set `"aiReport": true` in `.bugzerorc`; `--no-ai-report` then skips it for one run. Before 1.0.0 the diagnosis was on unless you passed `--no-ai-report`.

### `bugzero watch`
Runs the build, lint and tests, then again each time you save a file, and shows the result of each run. It is `hunt` on a loop, for keeping an eye on a project while you work.

```bash
bugzero watch
bugzero watch --workspace @acme/web --path /path/to/monorepo
```

- **Nothing is sent to an AI model, and no report is written.** It only runs your own checks. When something fails, it shows the first lines of what the first failing step printed, and suggests `bugzero rescue`.
- **Saves are grouped.** It waits 500 ms after the last change (`--debounce <ms>`, 0 to 60000) so a burst of saves is one run. A change made while a run is going is not lost: one more run follows it.
- **What is watched.** The project's folders, except `node_modules`, `dist`, `build`, `out`, `coverage`, `target`, `venv`, `__pycache__` and hidden folders such as `.git`, `.next` and `.vscode`, so a build that writes its output does not set off the next run. Editors' scratch files, `.bugzero.bak` backups and `bugzero-report.md` are ignored too. Settings files such as `.env` and `.bugzerorc` are watched.
- If the checks cannot run at all (a `.bugzerorc` that is not valid JSON, for example), it says why and keeps watching, so saving the fix runs them again. Press Ctrl+C to stop. `--path`, `--workspace` and `--timeout` work as for `hunt`.

### `bugzero hook`
Checks the project before every `git push`, so a broken build does not reach the remote.

```bash
bugzero hook install
bugzero hook install --workspace @acme/web --timeout 300
bugzero hook uninstall
```

- **What it installs.** A `pre-push` hook that runs `bugzero hunt --no-ai-report`. No AI model is contacted and nothing is sent anywhere. If the build, lint or tests fail, the push is stopped; `git push --no-verify` skips the check once.
- **If you already have a pre-push hook,** BugZero adds a marked block at the end of it, after your own checks, and keeps a copy of yours as `pre-push.bugzero.bak`. `uninstall` removes only that block. If your hook is not a shell script (a Node script, say) or has an `exit` line, nothing is changed: BugZero prints the lines to add yourself.
- **If BugZero is not installed on the machine that pushes,** the hook finds it on the PATH or in the project's `node_modules`; if it is in neither, it prints a one-line warning and lets the push go ahead. A failing check still blocks.
- **Where it goes.** Git's own hooks folder, following `core.hooksPath` and worktrees. `--path`, `--workspace` and `--timeout` are written into the hook (the path relative to the repository), and are checked when you install, not at the first push. Running `install` again updates the block in place.
- Each run writes `bugzero-report.md` in the project, as `hunt` does; add it to `.gitignore` if you do not want it showing up.

### `bugzero rescue`
Run the full AI-powered repair loop. Detects build failures, generates precise code patches, applies them, and verifies the result.

When it fixes your project, `rescue` prints a diff of exactly what changed in each file, so you can review it at once. The original of every edited file is kept next to it as `<file>.bugzero.bak`, and `bugzero undo` puts everything back.

```bash
bugzero rescue --path /path/to/your/project
```

**Review each fix first with `--approve`.** BugZero shows the AI's proposed change as a diff and asks before it writes anything:

```text
Apply this change? [y] yes  [n] no  [m] no, and leave a note for the AI  (Enter = no):
```

The whole proposed fix is shown at once, because a fix that spans several files is applied together or not at all. Answer `y` to apply it. Answer `n` (or just press Enter) to decline: nothing is changed, and the AI is told you declined and asked for a different fix, which uses up one attempt. Answer `m` to decline and type a short note that is sent to the AI, such as "leave the config file alone". `--approve` needs an interactive terminal; without one (in CI, or with piped input) it stops immediately, before running anything. It has no effect with `--dry-run` or `--print-prompt`, which never write.

**Stuck runs stop early.** After each attempt BugZero compares what is still failing with the best result so far. It counts as progress when there are fewer errors, or when a later step is now the one failing (the build passes and lint fails, or lint passes and the tests fail), even if that step shows more errors. If 2 attempts in a row make no progress, it stops and says why, instead of paying for the remaining attempts. Output BugZero cannot count only stops a run when it is exactly the same as before. Attempts whose patch could not be applied, or that you declined, do not count. Change the limit with `--patience <n>` or `patience` in `.bugzerorc`; `0` turns it off.

**Failing tests are re-run on their own first.** While tests are what is failing, BugZero re-runs only the test files that failed after each attempt, which is much quicker than the whole pipeline on a big project. Once those files pass it runs the full build, lint and tests, so a fix is never called done on a partial check. This works for projects whose `test` script runs Jest or Vitest as one plain command (for example `vitest run` or `jest --ci`); for any other script, or when no failing test file can be found in the output, the full pipeline runs as before. Turn it off with `--no-focus-tests` or `"focusTests": false` in `.bugzerorc`.

**Token budget.** `--max-tokens <n>` (or `"maxTokens"` in `.bugzerorc`) limits the AI tokens one `rescue` run may use, fix attempts and the report together; there is no limit unless you set one. Before each request BugZero estimates the prompt (about 4 characters per token) and caps the reply to what is left, up to 8192 tokens. If less than 500 tokens would remain for a reply, the request is not made: the run stops and says so, and the report is written from the raw results without the AI. Because the prompt is only estimated, a run can finish somewhat above the number you give, so treat it as a guard against runaway cost rather than an exact cap. A model that does not report its token usage is counted by the same estimate, and BugZero says when the total includes estimates. `0` means no limit. `hunt` is not covered; use `--no-ai-report` there.

**Letting the model look further.** With `rescue --tools` (or `"tools": true` in `.bugzerorc`), the model may ask to read files, or to search the project for a piece of text, before it proposes a fix. **This sends more of your code to the model**, and each request is another AI call that costs tokens, so it is off by default. Each attempt allows up to 3 requests (`--max-tool-requests`, or `maxToolRequests`, from 1 to 20). One request reads at most 5 files, up to 20,000 characters of each and 60,000 in total, with line ranges for longer files. A search matches plain text, ignoring case, and returns up to 50 lines, at most 10 from one file. Secrets, files listed in `protect`, `.git`, `node_modules`, `build` and `dist` folders, BugZero's backups and anything outside the project are never read or searched. Each request is logged with what is sent for it, and counts against `--max-tokens`. `--no-tools` turns it off for one run.

**Picking files with a cheaper model.** With `rescue --triage-model <model>` (or `"triageModel"` in `.bugzerorc`), BugZero first asks that model which of the files the errors mention the main model needs, and shows the main model only those. It is off by default, and it helps most when errors mention many or large files. The cheaper model is sent the error output and the **names** of those files, never their contents, and secret files are not even named to it. Name any model BugZero already understands, such as `gemini-2.5-flash`, `gpt-4o-mini`, `claude-haiku-5-5` or `ollama/llama3.2`; it may belong to a different service than your main model, so that service gets your error output too. It is asked once per attempt, only when there are 3 or more files to choose among, for a reply of at most 500 tokens, and its tokens count against `--max-tokens`. If it cannot be reached, its reply names none of the files, or the token budget has no room for it, every file is shown as usual and BugZero says so. A file it leaves out can still be read with `--tools`. `--print-prompt` does not call it, so the prompt it prints shows every file.

<details>
<summary><strong>Options for <code>rescue</code></strong></summary>

| Flag | Short | Default | Description |
|---|---|---|---|
| `--path <dir>` | `-p` | `.` | Path to the target project |
| `--workspace <package>` | `-w` | none | In a monorepo, work on one package, by name or folder (see [Monorepos](#monorepos)) |
| `--max-attempts <n>` | `-n` | `3` | Maximum AI fix iterations before giving up |
| `--timeout <seconds>` | `-t` | none | Stop any build, lint, or test command that runs longer than this many seconds |
| `--patience <n>` | | `2` | Stop early after this many attempts in a row make no progress. `0` turns it off |
| `--max-tokens <n>` | | none | Limit the AI tokens the run may use, the report included. `0` means no limit |
| `--tools` | | off | Let the model ask to read and search project files before proposing a fix. Sends more of your code. `--no-tools` overrides `.bugzerorc` |
| `--max-tool-requests <n>` | | `3` | With tools, the most such requests per attempt, 1 to 20 |
| `--triage-model <model>` | | off | Let a cheaper model pick which files the main model is shown. It is sent the errors and file names, not file contents |
| `--no-focus-tests` | | off | Always run the full build, lint and tests, instead of re-running only the failing test files between attempts |
| `--dry-run` | | `false` | Analyze only — no files will be written |
| `--approve` | | `false` | Show each proposed fix as a diff and ask before writing it. Needs an interactive terminal |
| `--print-prompt` | | `false` | Print the exact prompt that would be sent to the AI model, then stop. Nothing is sent and no files are written |
| `--json` | | `false` | Print the result as one JSON document on stdout (logs go to stderr) |

</details>

### `bugzero undo`
Puts back every file BugZero changed, from the backups saved next to them, and removes those backups.

```bash
bugzero undo --path /path/to/your/project
```

`rescue` tells you to run it after it changes files, including when it changes files and still fails. A file you edited after BugZero fixed it is left alone and reported, with its backup kept, so your own work is not lost; add `--force` to restore it anyway. Use `--dry-run` to see what would be restored without changing anything. Backups inside `node_modules` and `.git` are ignored. `undo` exits with 1 if any file was left as it was.

| Flag | Short | Default | Description |
|---|---|---|---|
| `--path <dir>` | `-p` | `.` | Path to the target project |
| `--dry-run` | | `false` | Show what would be restored without changing anything |
| `--force` | | `false` | Also restore files edited after BugZero fixed them (those edits are lost) |

### `bugzero init`
Sets a project up in one command. It shows what it found (framework, package manager, and the build, lint and test it will run), helps you pick a model, writes `.bugzerorc`, and says which API key that model needs and whether it is set.

```bash
bugzero init              # asks which model to use
bugzero init --yes        # asks nothing: takes the suggested model
```

- **It never replaces your settings.** A `.bugzerorc` that already names a model is left exactly as it is. One without a model gets only the model added, with its other settings kept. A file that cannot be read stops it, untouched.
- **The suggested model** is BugZero's usual default through OpenRouter, unless the only key you have set belongs to another service (Anthropic, OpenAI or Google), in which case it is that service's model, so the first run works. `--yes` makes no network request at all; without it, `init` fetches OpenRouter's public model list (no key, nothing about your project), and shows a built-in list if that fails.
- Without `--yes` it needs an interactive terminal. `--path <dir>` sets up another folder.

### `bugzero vibe`
Interactively select which AI model to use. Fetches the current model list from OpenRouter, lets you pick one, and saves the selection to a local `.bugzerorc` config file. It also offers models called directly through Anthropic, OpenAI or Google, and one run locally with Ollama.

```bash
bugzero vibe
```

<details>
<summary><strong>Supported models</strong> (curated list, plus custom entry)</summary>

- Through OpenRouter: DeepSeek V3 and V4 Flash, Claude Sonnet 5.5 and Haiku 5.5, GPT-6.2 Sol, Gemini 3.8 Flash, Qwen3 Coder, Llama 3.3 70B Instruct
- Directly, with the maker's own key: Claude Sonnet 5.5, GPT-6.2 Sol, Gemini 3.8 Flash
- On your machine, through Ollama: Qwen2.5 Coder 7B

When OpenRouter's list can be fetched, a model it no longer has is left out. The names are checked against it and the makers' model pages when BugZero is released, so a newer model than these may exist; choose "another model" to type its name.

</details>

---

## Scripting and CI

`hunt` and `rescue` accept `--json`. Stdout then contains exactly one JSON document and every human-readable log line goes to stderr, so the output is safe to pipe. Exit codes don't change: `0` when everything passes or is fixed, `1` otherwise.

```bash
bugzero hunt --json | jq '.steps'
bugzero rescue --json --dry-run | jq -r '.outcome'
```

`hunt` reports each step (`build`, `lint`, `test`) as `passed`, `failed`, or `skipped`; failed steps include the command's output and whether it timed out. `rescue` reports an `outcome` of `already-passing`, `fixed`, `failed`, or `dry-run`, along with the model, token usage, and the files and root cause of any fix. `tokenBudget` (`limit`, `used`, `estimated`) is set when a budget was given, and `stoppedEarly` is `no-progress` or `token-budget` when a run stopped before using all its attempts; both are `null` otherwise. Both include the path to the generated report. If a run can't start at all (for example, because of an invalid option), stdout is `{ "schemaVersion": 1, "success": false, "error": "..." }`.

**The format is versioned and only grows.** Every document starts with `"schemaVersion": 1`. New fields may appear in later releases, so read the fields you need and ignore the rest; a field is not removed or changed in meaning without a new `schemaVersion`, and that would be announced in the changelog. The fields are described by JSON Schemas, which the tests check the real output against:

- [`hunt.schema.json`](https://github.com/Saksham1800t/Bugzero/blob/main/docs/json-schema/hunt.schema.json)
- [`rescue.schema.json`](https://github.com/Saksham1800t/Bugzero/blob/main/docs/json-schema/rescue.schema.json)
- [`error.schema.json`](https://github.com/Saksham1800t/Bugzero/blob/main/docs/json-schema/error.schema.json) (when it could not start)

```bash
bugzero hunt --json | jq -e '.schemaVersion == 1' >/dev/null || echo "this script was written for version 1"
```

### From your own code

```ts
import { hunt, rescue } from "bugzero";

const checked = await hunt({ path: "." });
if (!checked.success) {
  const repaired = await rescue({ maxAttempts: 2, maxTokens: 20000 });
  console.log(repaired.outcome, repaired.fix?.files);
}
```

`hunt()` and `rescue()` resolve to the same document `--json` prints, with the same `schemaVersion` and the same [JSON Schemas](https://github.com/Saksham1800t/Bugzero/tree/main/docs/json-schema), and the package ships matching TypeScript types (`HuntResult`, `RescueResult`, `RescueOutcome`, `StepStatus`).

- **Options** are the command's flags in camelCase: `path`, `workspace`, `timeoutSeconds`, `aiReport` (hunt), and `maxAttempts`, `patience`, `maxTokens`, `focusTests`, `tools`, `maxToolRequests`, `triageModel`, `dryRun`, `printPrompt` (rescue). Settings in `.bugzerorc` and the API key in the environment or the project's `.env` work as they do on the command line.
- **A check that fails is a result, not an error.** The promise rejects only when nothing could run: a bad option, a folder with no project, a `.bugzerorc` that is not valid JSON. The Error says why.
- **It prints nothing.** The progress lines the command shows are dropped, or passed one at a time to `log: (line) => …` if you give one.
- **One call at a time per process.** The progress output goes through the one `console`, so a second `hunt()` or `rescue()` while another is running rejects straight away. Run them one after the other.
- Importing the package does not start the command line or read its arguments. Interactive approval (`--approve`) and `--json` are command-line features and are not part of the library.

---

## Privacy

BugZero runs your build, lint and tests on your own machine. The only time your code can leave it is when BugZero asks an AI model for help, through [OpenRouter](https://openrouter.ai), or straight to Anthropic, OpenAI or Google if you choose one of their models without a slash, with your own API key. A model run by Ollama (named `ollama/...`) goes only to your own Ollama.

- **What is sent:** the error output of the failing command and the contents of the project's source files that output mentions (each shortened to a size limit), plus your project folder's path. With `--tools`, also the files and search results the model asks for. Nothing is sent when your project already passes.
- **What is never sent:** files outside your project, secret files (`.env`, `.env.*`, `*.pem`, `*.key`, `.npmrc`, `.netrc`, `.pypirc`), `node_modules`, build output and `.git`. With `--tools`, files you list in `protect` are never read or searched either. BugZero cannot recognise a secret by its content, so a password that your build prints is sent like any other text.
- **See it first:** `bugzero rescue --print-prompt` prints the exact prompt and sends nothing.
- **Stay offline:** `bugzero hunt` and `bugzero watch` contact no AI model. Only `hunt --ai-report` (or `"aiReport": true`) and `rescue` do.
- There is no telemetry, analytics or update check.

The full list, with sizes and limits, is in [docs/PRIVACY.md](https://github.com/Saksham1800t/Bugzero/blob/main/docs/PRIVACY.md).

---

## Configuration

BugZero reads a `.bugzerorc` JSON file in your target project directory to pick up model preferences, file protection and other settings:

```json
{
  "model": "deepseek/deepseek-chat",
  "protect": ["config/prod.json", "migrations/**"],
  "allow": [".env.example"],
  "patience": 2,
  "focusTests": true,
  "maxTokens": 100000,
  "tools": false,
  "maxToolRequests": 3
}
```

| Key | Meaning |
|---|---|
| `model` | The model to use. An OpenRouter model such as `deepseek/deepseek-chat` (set it with `bugzero vibe`), a Claude model without a slash, such as `claude-opus-5-5`, to call Anthropic directly, an OpenAI model without a slash, such as `gpt-4o`, to call OpenAI directly, or a Gemini model without a slash, such as `gemini-2.5-flash`, to call Google directly, or an `ollama/` model such as `ollama/qwen2.5-coder:7b` to run it on your own machine. |
| `protect` | Extra files BugZero must never edit, added to the built-in list (see Protected files above). With tools on, the model cannot read or search them either. |
| `allow` | Files from the built-in list that BugZero may edit and read after all, such as `.env.example`. A `protect` pattern still wins, and `.bugzerorc` is never editable. |
| `patience` | How many attempts in a row may make no progress before `rescue` stops early. Default 2, `0` turns it off. `--patience` overrides it. |
| `focusTests` | Set to `false` to always run the full pipeline, instead of re-running only the failing test files between attempts. Default `true`. `--no-focus-tests` overrides it. |
| `maxTokens` | The most AI tokens a `rescue` run may use, the report included. Not set or `0` means no limit. `--max-tokens` overrides it. |
| `tools` | Set to `true` to let the model ask to read and search project files during `rescue`, which sends more of your code. Default `false`. `--tools` and `--no-tools` override it. |
| `maxToolRequests` | With tools, the most requests per fix attempt, from 1 to 20. Default 3. `--max-tool-requests` overrides it. |
| `triageModel` | A cheaper model that picks which files the main model is shown during `rescue`, such as `gemini-2.5-flash`. Not set means every file is shown. `--triage-model` overrides it. |
| `commands` | Your own build, lint and test commands (see [Your own commands](#your-own-commands)). |

Patterns are relative to the project and ignore case. `*` matches within a folder, `**` matches across folders, `?` matches one character, and a trailing `/` means a folder and everything in it. A pattern with no `/` matches that name at any depth, so `.env.*` also covers `apps/web/.env.local`; a pattern with a `/` is anchored to the project root. All keys are optional.

`bugzero vibe` creates the file if it is missing and only changes `model`, so your other settings are kept.

Mistakes are not ignored. If `.bugzerorc` is not valid JSON, or a setting has the wrong type (for example `protect` written as text instead of a list), BugZero stops and says what is wrong before it runs or sends anything. `bugzero undo` is the exception: it warns you and restores your files using the built-in protection rules. Save the file as UTF-8. Keys BugZero does not recognise are ignored, so check their spelling.

### Your own commands

To run something other than your `package.json` scripts, add `commands`:

```json
{
  "commands": {
    "build": "tsc -p tsconfig.build.json",
    "lint": false,
    "test": "vitest run"
  }
}
```

- Each of `build`, `lint` and `test` takes a command to run, or `false` to skip that step. A step you do not list runs the script of the same name, as before.
- A command runs in your shell from the project folder, finds programs in `node_modules/.bin` as a script would, and is subject to `--timeout`. `hunt`, `rescue` and the GitHub Action all use it.
- Re-running only the failing test files still works when the `test` command is a single plain Jest or Vitest command such as `vitest run`. With any other command the full pipeline runs.
- The settings are read once, when a run starts. A step name or value BugZero does not understand stops the run before anything is executed.
- A folder with no `package.json`, such as a Python or Go project, is accepted once at least one step has a command (a command, not just `false`). Steps without one are skipped. `rescue` then shows the model any text file an error names, whatever its language.

These commands run on your machine exactly as written, so, as with `package.json` scripts, only run BugZero on projects you trust.

### Python projects

A folder with a `pyproject.toml`, `setup.py`, `setup.cfg`, `requirements.txt` (or `requirements-dev.txt` and the like), `Pipfile`, `pytest.ini` or `tox.ini` and no `package.json` is a Python project. BugZero shows it as `python`, and with no settings at all it runs your tests with `python -m pytest`, as long as the project clearly uses pytest (a `pytest.ini`, a `conftest.py`, a pytest section in its config, or pytest in its requirements) and pytest can really be run.

- The Python used is the project's own `.venv` or `venv` folder if it has one, otherwise `python3` (on Windows, `python`, then `py`).
- Nothing else is run by default. For a build or lint step, add `commands`, for example `{"commands": {"build": "mypy .", "lint": "ruff check ."}}`. A `test` command of your own replaces the default, and `"test": false` turns it off.
- If pytest is set up but cannot be run (it is not installed), BugZero stops and says so, rather than asking the model to fix a missing install.
- A folder that also has a `package.json` is treated as a Node.js project, as before.
- pytest output is understood: each failed test, and each file that could not be imported, counts as one error. That lets BugZero stop early when attempts are not getting anywhere. Re-running only the failing test files between attempts is still for Jest and Vitest.

### Go projects

A folder with a `go.mod` (or `go.work`) and no `package.json` is a Go project. BugZero shows it as `go`, and with no settings at all it builds it with `go build ./...` and tests it with `go test ./...`.

- There is no default lint step. To add one, set `commands`, for example `{"commands": {"lint": "go vet ./..."}}`. A command of your own replaces the default for that step, and `false` turns it off.
- If Go cannot be run (it is not installed, or not on your `PATH`), BugZero stops and says so.
- A folder that also has a `go.mod` and Python files is treated as Go. A folder that also has a `package.json` is treated as Node.js, as before.
- `go build`, `go vet` and `go test` output is understood: each compiler error counts as one error, and so does each failed test, so BugZero can tell when attempts are not getting anywhere and stop early.

### Rust projects

A folder with a `Cargo.toml` and no `package.json` is a Rust project. BugZero shows it as `rust`, and with no settings at all it checks it with `cargo check` and tests it with `cargo test`.

- `cargo check` finds the same compiler errors as a build, much more quickly, which matters when a run goes round several times. To run a full build instead, set `{"commands": {"build": "cargo build"}}`.
- There is no default lint step. To add one, set `commands`, for example `{"commands": {"lint": "cargo clippy"}}`. A command of your own replaces the default for that step, and `false` turns it off.
- If cargo cannot be run (Rust is not installed, or not on your `PATH`), BugZero stops and says so.
- A folder that also has a `Cargo.toml` and Python files is treated as Rust, and one that also has a `go.mod` as Go. A folder that also has a `package.json` is treated as Node.js, as before.
- `rustc` and `cargo test` output is understood: each compiler error counts as one error (warnings do not), and so does each failed test, so BugZero can tell when attempts are not getting anywhere and stop early.

### Java projects

A folder with a `pom.xml` (Maven) or a Gradle build script (`build.gradle`, `build.gradle.kts`, `settings.gradle`) and no `package.json` is a Java project. BugZero shows it as `java`, and with no settings at all it compiles the main and test code and then runs the tests.

- With Maven it runs `mvn -B -q test-compile` and `mvn -B -q test`. With Gradle it runs `gradle --console=plain -q compileJava compileTestJava` and `gradle --console=plain test`.
- The project's own wrapper is used when it has one that runs (`./mvnw` or `./gradlew`, `mvnw.cmd` or `gradlew.bat` on Windows), so the build uses the version the project pins. Otherwise `mvn` or `gradle` from your `PATH` is used. A wrapper that has never been run may download its Maven or Gradle first.
- There is no default lint step. To add one, set `commands`, for example `{"commands": {"lint": "mvn -B -q checkstyle:check"}}`. A command of your own replaces the default for that step, and `false` turns it off.
- If neither the wrapper nor the tool can be run (Java or the build tool is not installed, or not on your `PATH`), BugZero stops and says so.
- A folder with both a `pom.xml` and a Gradle script uses Maven, or Gradle if Maven cannot be run. A folder that also has a `Cargo.toml` is treated as Rust, one that also has a `go.mod` as Go, and one that also has a `package.json` as Node.js, as before.
- Android projects, whose Gradle tasks have other names, and Kotlin-only projects are not given defaults. Set `commands` for them.
- `javac`, Maven and Gradle output is understood: each compiler error counts as one error (Maven prints each twice; BugZero counts it once), and so does each failed test, so BugZero can tell when attempts are not getting anywhere and stop early.

### Monorepos

In a pnpm, npm, Yarn or Bun workspace, point `--path` at the monorepo's root and name the package with `--workspace` (or `-w`), by its package name or its folder:

```bash
bugzero hunt --workspace @acme/web
bugzero rescue --workspace packages/ui --path /path/to/monorepo
```

- **Packages are found** from `pnpm-workspace.yaml`, or the `workspaces` of the root `package.json` (a list, or Yarn's `{"packages": [...]}`). Patterns such as `packages/*`, `apps/**` and `!packages/legacy` work. If the name matches nothing, BugZero lists the packages it found.
- **Only that package is touched.** Its build, lint and tests run in its folder, and only files inside it are read, sent to the model, or changed. A fix that needs a change in another package is not possible, and the report says what failed. The `.bugzero.bak` backups are saved next to the changed files, and `bugzero undo --path <the package's folder>` puts them back.
- **Settings.** The package's own `.bugzerorc` is used if it has one; otherwise the one at the monorepo root, so the model, `protect` list and token limit can be set once for the whole repo. The two files are not merged. `protect`, `allow` and `commands` are read relative to the package folder.
- **Package manager.** It is taken from the root (its `packageManager` field, or its lockfile), so a package of a pnpm workspace runs `pnpm run build`, not `npm run build`. This also applies when you use `--path packages/web` without `--workspace`; that run does not read the root's `.bugzerorc`.

---

## Reports

Every time you run `bugzero hunt` or `bugzero rescue`, a detailed Markdown report is automatically generated at `bugzero-report.md` in the target project directory. This report includes:
- **Pipeline Summary:** Clear status checklist of your project's Build, Lint, and Test suites.
- **Detailed Error Outputs:** Full error logs from any failing checks.
- **AI Brain Details:** The exact OpenRouter model used.
- **Token Usage:** Accumulated prompt and completion tokens used for the run.
- **Applied Fixes (for rescue):** The root cause, explanation, and before/after diffs for every file patched.

---

## Error Handling

BugZero provides clear, actionable output for common failure modes:

| Error | Message |
|---|---|
| Invalid API key (401) | Prompts you to check your `OPENROUTER_API_KEY` |
| Insufficient credits (402) | Says your OpenRouter balance is too low, links to the credits page, and suggests switching to a cheaper or free model with `bugzero vibe` |
| Rate limit exceeded (429) | Says OpenRouter is rate limiting and suggests waiting, switching models, or adding credits |
| Prompt too large for the model | Says the prompt exceeded the model's context window and suggests a larger-context model with `bugzero vibe` |
| Model not found | Names the unavailable model ID and suggests running `bugzero vibe` |
| Anthropic errors | The same kinds of failure (bad key, low credit balance, rate limit, prompt too large, unknown model, cannot connect) are explained with hints that fit Anthropic |
| Patch not applied | Reports exact mismatch between AI suggestion and file content, after exhausting exact, whitespace, and fuzzy matching |
| Max attempts reached | Exits cleanly with the last error log for manual review |

---

## Development Setup

Clone the repository and install dependencies. This project uses a pnpm monorepo managed by Turborepo, with a Vitest test suite and GitHub Actions CI.

### Prerequisites
- Node.js 22.12 or later (CI runs the tests on Linux, Windows and macOS with Node 22.12, 22 and 24)
- pnpm

### Install & build

```bash
pnpm install
pnpm build
pnpm test
pnpm coverage   # the same tests with a coverage report; CI fails below the thresholds
```

### Run commands locally without installing globally

```bash
pnpm hunt --path ./demo-project
pnpm rescue --path ./demo-project
pnpm vibe
```

### Monorepo package structure

| Package | Role |
|---|---|
| `apps/bugzero` | CLI entrypoint (Commander) — the package published to npm |
| `apps/github-action` | GitHub Action wrapper — runs the repair loop in CI and opens a fix PR |
| `packages/core` | Orchestrates build and fix flow |
| `packages/agents` | LangGraph state machine (analyze, patch, verify) |
| `packages/ai-provider` | OpenRouter, OpenAI, Gemini, Anthropic and Ollama clients, and the choice between them |
| `packages/analyzers` | Runs build/lint/test and parses output |
| `packages/patcher` | Applies search-and-replace patches — with atomic multi-file support and fuzzy-match fallback |
| `packages/prompts` | LLM prompt templates |
| `packages/config` | Env loading and local `.bugzerorc` config store |
| `packages/shared` | Shared TypeScript types |

### Contributing and security

- Changes are welcome: see [CONTRIBUTING.md](https://github.com/Saksham1800t/Bugzero/blob/main/CONTRIBUTING.md) for how to set up, what a good change looks like, and what CI checks.
- To report a vulnerability privately, see [SECURITY.md](https://github.com/Saksham1800t/Bugzero/blob/main/SECURITY.md). Please do not open a public issue for one.
- Bugs and ideas go in [issues](https://github.com/Saksham1800t/Bugzero/issues/new/choose).
- What stays stable from 1.0.0 (commands, settings, `--json`, the library and the Action) is in [docs/STABILITY.md](https://github.com/Saksham1800t/Bugzero/blob/main/docs/STABILITY.md).
- Releases from 0.0.85 on are published by this repository's GitHub Actions workflow with [npm provenance](https://docs.npmjs.com/generating-provenance-statements), so the npm page shows which commit built them.

---

## Author

**Saksham Agarwal**

- GitHub: [@Saksham1800t](https://github.com/Saksham1800t)
- LinkedIn: [Saksham Agarwal](https://www.linkedin.com/in/saksham-agarwal-/)
- Email: [sakshamagarwal0507@gmail.com](mailto:sakshamagarwal0507@gmail.com)

---

## Support

If BugZero saved you debugging hours in production or deployment pipelines, consider buying the author a coffee.

[![Buy Me A Coffee](https://www.buymeacoffee.com/assets/img/custom_images/orange_img.png)](https://www.buymeacoffee.com/saksham_)
