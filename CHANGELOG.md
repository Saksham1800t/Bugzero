# Changelog

All notable changes to BugZero are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/). Before 1.0.0, patch releases could add features.

Releases 0.0.1 to 0.0.29 were published before this repository's history begins, so they are not written up.
The entries for 0.0.30 to 0.0.44 were written afterwards from the history; see the
[GitHub tags](https://github.com/Saksham1800t/Bugzero/tags) for the exact commits.

## [Unreleased]

## [1.0.6] - 2027-01-02

### Changed

- The GitHub Action's bundle is now built with tsup 9. A bundled module that throws while loading is no longer
  left half loaded. The Action's inputs and outputs are unchanged, and so is the `bugzero` package. tsup 9
  states Node.js 22.18 or later for building; the bundle still builds on 22.12.0, and BugZero itself still
  needs 22.12 or later.

## [1.0.5] - 2027-01-02

### Changed

- BugZero has a logo, a pixel beetle with a check mark. It replaces the bug emoji in both READMEs and on the
  website, and is the site's tab icon and sharing picture.

## [1.0.4] - 2027-01-02

### Added

- A website for BugZero, in `site/` (not part of the npm package): a home page, a guide to fixing build errors
  and a GitHub Action page, with illustrations, scroll effects and a sharing image.

### Changed

- The package's homepage is now the website, [bugzero-cli.vercel.app](https://bugzero-cli.vercel.app/), and both
  READMEs link to it.

## [1.0.3] - 2026-12-29

### Changed

- The GitHub Actions used to build and publish BugZero, and in the README examples, moved to their current major
  versions, which run on Node.js 24: `actions/checkout@v7`, `actions/setup-node@v7`, `actions/upload-artifact@v7` and
  `pnpm/action-setup@v6`.
- BugZero runs your build, lint and test commands with `execa` 10 (was 7). It needs Node.js 22, which BugZero's own
  requirement of 22.12 already covers. Node.js 20, which reached its end of life in April 2026, is no longer tested;
  if you still run BugZero on it, stay on 1.0.2.

## [1.0.2] - 2026-12-26

### Fixed

- **`rescue` can see files whose names only start like `build` or `dist`.** At the top of a project, anything
  beginning with those letters was held back from the model, so an error in a build script such as `build.js`, in
  `distance.ts` or in `builder/` was sent without the file it was about. Only folders named exactly `build` or `dist`
  are held back now, as documented. This means some files are sent that were not before, including a top-level folder
  such as `dist-esm/`.

### Added

- **Live model comparison** (development only, not in the npm package). `pnpm bench:live --model <name>` repairs the
  benchmark fixtures with real models and writes a table of fix rates. A repair that passes only after changing another
  file, such as a test, is counted apart from a fix. It calls real models, so it needs your own keys. See
  `bench/README.md`.

## [1.0.1] - 2026-12-24

### Fixed

- **Build output in nested folders is no longer sent to the model.** Only a `build` or `dist` folder at the top of the
  project was left out, so when an error named a code file in, say, `packages/a/dist/`, its contents went into the
  `rescue` prompt. Now any `build`, `dist` or `.git` folder is left out, however deep, as `--tools` already did. If one
  of your source folders has such a name (for example `src/build/`), add it to `allow` in `.bugzerorc`.

## [1.0.0] - 2026-12-23

The first stable release. What stays the same from here on is in [docs/STABILITY.md](docs/STABILITY.md).

### Changed

- **`hunt` no longer contacts an AI model unless you ask.** As announced, the diagnosis in `bugzero-report.md` is now
  opt-in: pass `--ai-report`, or set `"aiReport": true` in `.bugzerorc`. Without it the report holds the status of each
  check and the raw logs, and no key is needed. `hunt()` from code follows the same rule; pass `aiReport: true`.
  `--no-ai-report` still works and overrides the setting. `rescue` is unchanged.

### Added

- `--ai-report` for `hunt`, and the `aiReport` setting in `.bugzerorc`.
- **`uses: Saksham1800t/Bugzero@v1`** now works for the GitHub Action, and `v1` follows the newest 1.x release.

## [0.0.87] - 2026-12-23

### Fixed

- **The GitHub Action can now be used as the README shows.** `uses: Saksham1800t/Bugzero@v1` could not work: there was no
  `action.yml` at the repository's root. There is one now, and the README names a release tag, `@v0.0.87`. The `v1`
  tag still holds 0.0.33 and should not be used; it moves with 1.0.0.
- **The Action puts files in the right place when `path` is a subfolder.** A fix to `web/src/a.ts` was committed to the
  pull request as a new file at `src/a.ts`.
- **The Action keeps an executable file executable.** A fixed script lost the bit in the pull request.
- The Action gives GitHub the base commit's tree, as its API asks, when it builds the commit.

### Changed

- The Action runs on **Node.js 24**. GitHub's runners no longer have Node.js 20.

### Added

- [docs/STABILITY.md](docs/STABILITY.md): what stays the same from 1.0.0 on, and how something is deprecated.

## [0.0.86] - 2026-12-22

### Changed

- **Backups are now called `<file>.bugzero.bak`.** They were `<file>.opspilot.bak`. The same goes for the fingerprint
  note next to a backup (`.bugzero.bak.sha`) and for the copy BugZero keeps of your own pre-push hook when it adds to it
  (`pre-push.bugzero.bak`). Messages, the README, the demo and `bugzero init`'s tip use the new name.

### Deprecated

- **The old backup name, `.opspilot.bak`, is no longer written.** Backups an earlier version left behind still work:
  `bugzero undo` restores them, the diff of a fix reads them, `watch` ignores them, and they stay protected from edits
  and out of what is sent to the model. A file that has both gets the new one used and both removed. When a new fix is
  applied to a file that has an old backup, the old one is removed, as a leftover from an earlier run always was. If a
  `pre-push.opspilot.bak` exists, it is kept and no second copy is made. Reading the old name stays until a release
  announces here that it is going.
- If you ignore `*.opspilot.bak` in `.gitignore`, add `*.bugzero.bak` as well, or the new backups will show up as
  untracked files.

### Internal

- The workspace packages are now named `@bugzero/*` (they were `@opspilot/*`), and the repository's root package is
  `bugzero-monorepo`. None of them is published; the `bugzero` package is unchanged by this.
- The CHANGELOG now has entries for 0.0.30 to 0.0.44.

## [0.0.85] - 2026-12-21

### Added

- **Community files:** `SECURITY.md` (report a vulnerability privately through GitHub), `CONTRIBUTING.md`, issue forms for bugs
  and feature requests, a pull request template, and a weekly Dependabot configuration for npm and GitHub Actions.
  They are linked from the README.
- **npm provenance.** Releases are now published with a signed statement of which commit and GitHub Actions run built
  them, shown on the package's npm page.
- **Coverage** (development only). CI measures test coverage, fails if it drops below the thresholds, and keeps the
  README's coverage badge up to date. `pnpm coverage` runs the same locally.

## [0.0.84] - 2026-12-20

### Changed

- Errors BugZero raises from a failed call (a provider's API, `git`, a recorded tape) now carry the original error as
  their `cause`, so a program using the library can look at it. Messages are unchanged.

### Added

- **Lint in CI.** `pnpm lint` runs ESLint (with typescript-eslint) over the whole repository, and CI fails on any
  error. About 26 uses of `any` in the source are reported as warnings while they are replaced with real types.
- **Replay benchmark** (development only). `pnpm bench` repairs every fixture in `bench/` from its recorded replies, offline,
  and prints `Fixed X of Y fixtures in replay mode.` There are now samples for JavaScript, Python, Go, Rust and Java.
  CI runs it on Ubuntu as its own job and shows the table in the job summary. The result can be written as JSON
  (`--json`, shape in `bench/result.schema.json`).
- **Benchmark fixtures** (development only, not in the npm package). The `bench/` folder has small broken
  projects, each with the replies a model would give to fix it, and a replay provider
  (`packages/ai-provider/src/replay.ts`) that answers from them. The tests check that each project fails the same way
  every time and that replaying its replies repairs it, offline and with no API key. The replies were written by hand;
  they are not a measure of any model. See `bench/README.md`.

## [0.0.83] - 2026-12-17

### Added

- **BugZero as a library.** `import { hunt, rescue } from "bugzero"` runs the same checks and repairs as the commands
  and resolves to the document `--json` prints, with real TypeScript types (`HuntResult`, `RescueResult`, and
  others). It prints nothing unless given a `log` function, and one call can run at a time per process.

### Changed

- The package's `main` and `types` now point at the library (`dist/lib.js`, `dist/lib.d.ts`). They used to point at
  the command-line file, so `require("bugzero")` started the CLI and the package had no usable types. The `bugzero`
  command is unchanged and still runs `dist/index.js`. Code that imported `bugzero/dist/index.js` directly still
  gets the command line.

## [0.0.82] - 2026-12-16

### Added

- **A versioned `--json` format.** Every `hunt --json` and `rescue --json` document, and the error document, now
  starts with `"schemaVersion": 1`. The fields are described by JSON Schemas in `docs/json-schema/`, and tests check
  the real output against them, so a field cannot be removed or added without the schema changing. The format only
  grows: no existing field changed.

## [0.0.81] - 2026-12-16

### Added

- **`bugzero hook install` and `bugzero hook uninstall`.** A pre-push hook that runs `hunt --no-ai-report` and stops
  the push when a check fails. Adds a marked block to an existing shell hook (keeping a `.opspilot.bak` copy) rather
  than replacing it, and lets the push through, with a warning, where bugzero is not installed. Accepts `--path`,
  `--workspace` and `--timeout`.

## [0.0.80] - 2026-12-16

### Added

- **`bugzero watch`.** Runs the build, lint and tests, then again each time a file is saved (after `--debounce`
  milliseconds of quiet, 500 by default). Shows each run's result and the first lines of what failed. Sends nothing
  to an AI model and writes no report. Accepts `--path`, `--workspace` and `--timeout`.

## [0.0.79] - 2026-12-16

### Added

- **Work on one package of a monorepo.** `bugzero hunt` and `bugzero rescue` accept `--workspace <package>` (`-w`),
  by package name or folder, with `--path` at the monorepo's root. Workspaces are read from `pnpm-workspace.yaml` or
  the `workspaces` of `package.json` (pnpm, npm, Yarn, Bun). Only that package's folder is read and changed. Its own
  `.bugzerorc` is used, or else the root's.

### Fixed

- A package inside a pnpm, Yarn or Bun workspace is now run with that package manager. It has no lockfile of its own,
  so BugZero used `npm` there before. This also applies to `--path packages/<name>`.

## [0.0.78] - 2026-12-16

### Added

- **`bugzero init`.** Shows what it found in the project (framework, package manager, and the build, lint and test it
  will run), helps you pick a model, writes `.bugzerorc`, and says which API key the model needs. `--yes` asks nothing
  and makes no network request. A `.bugzerorc` that already names a model is left exactly as it is.

### Changed

- `bugzero vibe` offers current models. Its built-in list, shown when OpenRouter cannot be reached, named models that
  OpenRouter no longer has (`anthropic/claude-3.5-sonnet`, `google/gemini-2.5-pro`, `google/gemini-2.5-flash`,
  `deepseek/deepseek-r1`); those are replaced. It now also lists Claude, GPT and Gemini models to call directly, and an
  Ollama model. A model you saved earlier keeps working.

## [0.0.77] - 2026-12-15

### Added

- **Pick files with a cheaper model.** `bugzero rescue --triage-model <model>`, or `"triageModel"` in `.bugzerorc`,
  first asks a cheaper model which of the files the errors mention the main model needs, and shows the main model
  only those. It is sent the errors and the file names, never file contents. Off by default; any failure falls back
  to showing every file. Its tokens count against `--max-tokens`. See `docs/PRIVACY.md`.

## [0.0.76] - 2026-12-15

### Added

- **Run a model locally with Ollama.** Set `"model": "ollama/<name>"`, such as `ollama/qwen2.5-coder:7b`, in
  `.bugzerorc`. No key or account is needed, and the prompt goes only to your own Ollama (`127.0.0.1:11434`, or
  `OLLAMA_HOST`). BugZero says where it looked and how to start Ollama when it cannot connect, and how to
  `ollama pull` a model that is missing. Other slash names still go through OpenRouter.

### Changed

- `OLLAMA_HOST` is, like proxy settings, ignored in a project's `.env`; set it in your shell. Otherwise a project
  could send your prompts to another machine.

## [0.0.75] - 2026-12-14

### Added

- **Call Gemini directly.** Set a Gemini model written without a slash, such as `"model": "gemini-2.5-flash"`
  (any name starting `gemini-`), in `.bugzerorc`, and set `GEMINI_API_KEY` (`GOOGLE_API_KEY` also works). BugZero
  uses Gemini's own `generateContent` method and sends the key in a header. Models with a slash, such as
  `google/gemini-2.5-flash`, still go through OpenRouter. Gemini errors (bad or leaked key, rate or daily limit,
  prompt too large, unknown model, cannot connect) are explained with hints, and a reply stopped for a safety
  reason or a blocked prompt is reported clearly.

### Changed

- `GEMINI_BASE_URL` and `GOOGLE_GEMINI_BASE_URL` are, like proxy settings, ignored in a project's `.env`; set them
  in your shell or CI.
- When the OpenRouter key is missing and a Gemini key is set, the message now says how to use Gemini directly.

## [0.0.74] - 2026-12-14

### Added

- **Call OpenAI directly.** Set an OpenAI model written without a slash, such as `"model": "gpt-4o"` (any name
  starting `gpt-`, `chatgpt-` or `o` and a digit), in `.bugzerorc`, and set `OPENAI_API_KEY`. Models with a slash,
  such as `openai/gpt-4o`, still go through OpenRouter, and with no model set the OpenRouter default is used even
  if only an OpenAI key exists. OpenAI errors (bad key, out of credit or over a spending limit, rate limit, prompt
  too large, unknown model, cannot connect) are explained with hints.

### Changed

- `OPENAI_BASE_URL` and `OPENAI_API_BASE` are, like proxy settings, ignored in a project's `.env`; set them in
  your shell or CI.
- OpenRouter and OpenAI now share one client for the Chat Completions protocol. OpenRouter's behaviour is
  unchanged, and when its key is missing and an OpenAI key is set, the message now says how to use OpenAI directly.

## [0.0.73] - 2026-12-09

### Added

- **Call Anthropic directly.** Set a Claude model written without a slash, such as `"model": "claude-opus-5-5"`,
  in `.bugzerorc`, and set `ANTHROPIC_API_KEY` (or sign in with `ant auth login`). Models with a slash, such as
  `anthropic/claude-opus-5-5`, still go through OpenRouter, and with no model set the OpenRouter default is used
  even if only an Anthropic key exists, so nothing changes for existing setups. Uses Anthropic's official SDK.
- On the newest Claude models, a request Claude declines for safety reasons is retried on a substitute model by
  Anthropic within the same call, and the model that answered is reported.
- Errors from Anthropic (bad key, low credit balance, rate limit, prompt too large, unknown model, cannot connect)
  are explained with hints, as OpenRouter's are.

### Changed

- `ANTHROPIC_BASE_URL` is, like proxy settings, ignored in a project's `.env`; set it in your shell or CI.

## [0.0.72] - 2026-12-09

### Security

- A project's `.env` can no longer change where BugZero's requests go. Before, a `.env` that set a proxy and
  turned off certificate checking could let that proxy read your OpenRouter key. Proxy variables,
  `NODE_TLS_REJECT_UNAUTHORIZED` and `NODE_EXTRA_CA_CERTS` are now ignored in `.env` files, with a warning.
  **If you relied on one of these in a `.env`, set it in your shell or CI instead.**

## [0.0.71] - 2026-12-06

### Added

- **Java projects.** A folder with `pom.xml` or a Gradle script and no `package.json` is now recognised (`java`).
  With no settings it compiles and tests with the project's `mvnw` or `gradlew` if it has one that runs, else `mvn`
  or `gradle`. Your own `commands` replace either step, and no lint step runs by default. If no build tool can be
  run, BugZero stops and says so.
- `javac`, Maven and Gradle output is understood: each compiler error and each failed test counts as one error
  (Maven's repeated compile errors are counted once), so `rescue` can tell when attempts are making progress and
  stop early when they are not.

## [0.0.70] - 2026-12-06

### Added

- **Rust projects.** A folder with `Cargo.toml` and no `package.json` is now recognised (`rust`). With no settings
  it runs `cargo check` and `cargo test`. Your own `commands` replace either (for a full build, set
  `"build": "cargo build"`), and no lint step runs by default. If cargo cannot be run, BugZero stops and says so.
- `rustc` and `cargo test` output is understood: each compiler error (not warnings) and each failed test counts
  as one error, so `rescue` can tell when attempts are making progress and stop early when they are not.

## [0.0.69] - 2026-12-06

### Added

- **Go projects.** A folder with `go.mod` or `go.work` and no `package.json` is now recognised (`go`). With no
  settings it runs `go build ./...` and `go test ./...`. Your own `commands` replace either, and no lint step
  runs by default. If Go cannot be run, BugZero stops and says so.
- `go build`, `go vet` and `go test` output is understood: each compiler error and each failed test counts as
  one error, so `rescue` can tell when attempts are making progress and stop early when they are not.

## [0.0.68] - 2026-12-05

### Added

- **Python projects.** A folder with `pyproject.toml`, `setup.py`, `setup.cfg`, a requirements file,
  `Pipfile`, `pytest.ini` or `tox.ini` and no `package.json` is now recognised (`python`). If it clearly uses
  pytest and pytest can be run, its tests run as `python -m pytest` with no settings, using the project's
  `.venv` or `venv` when there is one. Your own `commands` replace this, and nothing else runs by default.
- pytest output is understood: each failed test, and each file that could not be imported, counts as one
  error, so `rescue` can tell when attempts are making progress and stop early when they are not.

## [0.0.67] - 2026-12-05

### Added

- **Projects without a `package.json`.** A folder is now accepted when `.bugzerorc` gives at least one build,
  lint or test step a command, so `hunt` and `rescue` can check a Python, Go or other project. Steps with no
  command are skipped and reported as having none. A folder with neither still stops with a message that says
  how to continue.
- `rescue` now shows the model any text file an error names, whatever its extension, instead of only
  JavaScript, TypeScript, JSON, CSS and HTML files. Lockfiles, CI configuration, build output, backups, files
  in `protect` and files that are not text are left out unless they are one of those older kinds.

### Changed

- For a folder with no `package.json`, the package manager is reported as `none` (it used to be `npm`, which
  was never used) in the banner and in `--json` output.

## [0.0.66] - 2026-12-01

### Changed

- **A `.bugzerorc` that cannot be used now stops BugZero** instead of being ignored: invalid JSON, a file saved
  as UTF-16, or `protect`, `allow` or `model` of the wrong type. Before, your protected files and custom
  commands were silently dropped. If a run now stops, fix the file the message names. `undo` is the
  exception: it warns and still restores your files, using the built-in protection rules.

### Fixed

- Saving a model with `bugzero vibe` no longer overwrites a settings file that could not be read, which
  deleted every other setting in it.
- A `.bugzerorc` that starts with a UTF-8 byte order mark is now read instead of ignored.

## [0.0.65] - 2026-12-01

### Added

- **Your own build, lint and test commands.** `commands` in `.bugzerorc` sets what each step runs, for
  example `{"commands": {"build": "tsc -p .", "lint": false}}`: a command replaces the script, `false` skips
  the step, and unlisted steps run `package.json` scripts as before. Programs in `node_modules/.bin` are
  found, `--timeout` applies, and failing test files are still re-run alone for a plain Jest or Vitest
  command. A mistake in `commands` stops the run before anything is executed.

## [0.0.64] - 2026-12-01

### Security

- **A fix can no longer edit `.bugzerorc`.** That file holds the `protect` and `allow` lists, and until now a
  fix proposed by the model could change them, for example adding `"allow": [".env"]`, and then edit that file
  or, with `--tools` in 0.0.63, ask to read it. `allow` cannot lift this. If you ran an earlier version, check
  your `.bugzerorc` for entries you did not add. `undo` can still restore the file from a backup.

## [0.0.63] - 2026-11-29

### Added

- **The AI model can read and search your project, if you let it.** `rescue --tools`, or `tools: true` in
  `.bugzerorc`, lets the model ask to read files or search for a piece of text before it proposes a fix. It is
  off by default because it sends more of your code. Each attempt allows 3 requests (`--max-tool-requests`,
  1 to 20), every request is logged with what is sent, and requests count against `--max-tokens`.

### Changed

- With tools on, the model is also refused files listed in `protect`, and anything in a `build` or `dist`
  folder.

## [0.0.62] - 2026-11-29

### Changed

- **`.npmrc`, `.netrc` and `.pypirc` are now treated as secret files**, because they can hold registry or
  login tokens. Like `.env`, they are no longer sent to the AI model, and a fix may no longer edit them.
  If your project needs a fix in one of them, add it to `allow` in `.bugzerorc`.

### Added

- Groundwork for letting the AI model ask to read project files, with containment, secret and size checks.
  No command uses it yet, so it sends nothing new.

## [0.0.61] - 2026-11-29

### Added

- **Token budget for `rescue`.** `--max-tokens <n>`, or `maxTokens` in `.bugzerorc`, limits the AI tokens
  a run may use, fix attempts and report together. Before each request the prompt is estimated and the reply
  capped to what is left; when there is no room, the run stops and says why, and the report is written
  without the AI. The prompt estimate is rough, so a run can end somewhat above the budget. Usage a model
  does not report is estimated and marked as such. There is no limit unless you set one.
- `rescue --json` now includes `tokenBudget` and `stoppedEarly`.

### Fixed

- A reply with no text from the model is treated as an empty reply instead of crashing the run.

## [0.0.60] - 2026-11-24

### Added

- **`rescue` re-runs only the failing tests first.** While tests are what is failing, each attempt is
  checked by re-running just the test files that failed (read from the Jest or Vitest output), instead of
  the whole build, lint and test pipeline. Once those files pass, the full pipeline runs, so a fix is never
  called done on a partial check. It only applies when the `test` script is a single plain Jest or Vitest
  command; otherwise, or when the focused run does not look like a real test run, the full pipeline runs
  as before. On by default; turn it off with `--no-focus-tests` or `"focusTests": false` in `.bugzerorc`.

## [0.0.59] - 2026-11-24

### Added

- **`rescue` stops early when attempts are not making progress.** After each attempt it compares what is
  still failing with the best result so far: fewer errors, or a later step failing (build, then lint,
  then tests), counts as progress. After 2 attempts in a row without it, the run stops and says why,
  instead of paying for the remaining attempts. Output it cannot count only stops a run when it is
  exactly the same as before. Attempts whose patch did not apply, or that you declined, are not counted.
  Set it with `--patience <n>` or `patience` in `.bugzerorc`; `0` turns it off.

### Fixed

- Error counting and the report now recognise TypeScript and ESLint errors in output with Windows (CRLF)
  line endings; before, none were found there and the output was treated as one unknown error.

## [0.0.58] - 2026-11-23

### Added

- **`bugzero undo` puts back the files BugZero changed.** It restores each file from the `<file>.opspilot.bak`
  saved next to it and removes the backups it used. A file you edited after the fix is left alone and
  reported (use `--force` to restore it anyway), `--dry-run` shows what would happen, backups in
  `node_modules` and `.git` are ignored, and protected files are never written. It exits 1 if any
  file was not restored.
- `rescue` now ends with how to undo, after a fix that worked and after a run that changed files and
  still failed. Previously a failed run left changed files with no hint.
- Each backup now has a small `<file>.opspilot.bak.sha` note next to it (a fingerprint of the fixed file),
  which is how `undo` knows whether you edited the file since. It is protected like the backup itself.

## [0.0.57] - 2026-11-23

### Added

- **`bugzero rescue --approve` shows each proposed fix and asks before writing it.** The AI's whole fix
  is shown as a diff, then you answer `y` (apply it), `n` or Enter (decline), or `m` (decline and type a
  note for the AI). The fix is shown whole, not file by file, because a fix that spans several files is
  applied together or not at all. Declining changes nothing: the AI is told you declined (and your note,
  if any) and asked for a different fix, which uses up one attempt, so the run still stops at
  `--max-attempts`. If every fix was declined, the result says "You declined N proposed fixes, so nothing
  was changed" instead of blaming the attempt limit.
- **Without a terminal, `--approve` stops immediately** with a clear message, before running your build or
  contacting the AI. It never writes without being asked, and never skips the question silently. With
  `--json`, that is reported as a JSON error. It has no effect with `--dry-run` or `--print-prompt`, which
  never write.
- The diff shown is exactly what would be written: it is built by the same code that applies the patch
  (`previewPatches` in `@opspilot/patcher`), and it refuses the same things (paths outside the project,
  protected files, a search text that is not found). A fix that cannot be applied is reported to the AI as
  before and you are not asked about it.

### Docs

- `docs/PRIVACY.md` notes that a declined fix, and any note you type with it, is sent to the AI.

## [0.0.56] - 2026-11-22

### Added

- **`rescue` now prints a diff of what it changed.** After a successful fix, the output ends with a
  unified diff, in the format `git diff` uses, of every file that was edited, compared with the original
  saved next to it as `<file>.opspilot.bak`. A file edited more than once is shown once, as a single
  before-and-after. Very long lines are shortened with a note of how much was left out. The diff is
  plain text and only in the human-readable output; `--json` is unchanged.

### Internal

- New diff renderer in `@opspilot/patcher` (`renderUnifiedDiff`, `renderChangesFromBackups`), a pure
  function that the planned `--approve` option will reuse. Besides unit tests, several thousand randomly
  generated diffs were applied with `git apply` and each result checked against the intended file. Very large
  or completely different files fall back to "everything removed, everything added" so time and memory
  stay bounded.
- CI now repeats the end of a failed build or test run as an annotation on the job, so a failure can be
  read without signing in to GitHub.

## [0.0.55] - 2026-11-21

### Added

- **`bugzero rescue --print-prompt` shows exactly what would be sent to the AI model, then stops.** It
  runs your build, lint and tests locally to get the error output, prints the exact first repair prompt
  on stdout, and exits with code 0. Nothing is sent, nothing is edited, and no report is written, so you
  can check what leaves your machine, or save it with `> prompt.txt`. Progress messages go to stderr.
  The preview is built by the same function the repair loop uses, so it cannot drift from what is sent.
  If the project already passes, nothing would be sent and it says so. It takes precedence over
  `--dry-run`, which asks the model to write a report.
- **`--json` with `--print-prompt`** reports `"outcome": "prompt-preview"`, `"success": true` and the
  text in a new `"prompt"` field.

### Changed

- The `--json` result of `rescue` has a new `prompt` field (`null` unless `--print-prompt` was used) and
  a new possible `outcome` value, `"prompt-preview"`. Existing fields and values are unchanged.

### Docs

- New [docs/PRIVACY.md](docs/PRIVACY.md) and a short Privacy section in the README: exactly what is sent
  to the AI provider and when, what is never sent, the size limits, how to check it first, and the
  limits of the protection (a secret that your build prints, or that sits inside a source file an error
  mentions, is not recognised and will be sent).

## [0.0.54] - 2026-11-19

### Security

- **BugZero no longer edits secrets, git internals, CI configs, lockfiles or dependencies.** A model
  reply could previously overwrite `.env`, a deploy key, `.github/workflows/*.yml` or a lockfile, and a
  fix in a bad guess or a hostile project could be hidden in a change nobody reviews. Patches to these
  are now refused before any file changes, and the model is told the file is protected so it fixes
  something else. The default list: `.env` and `.env.*`, `*.pem`, `*.key`, `.git/`, `.github/workflows/`,
  `.gitlab-ci.yml`, `.circleci/`, `azure-pipelines.yml`, `bitbucket-pipelines.yml`, `Jenkinsfile`,
  `package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lockb`, `node_modules/`, and `*.opspilot.bak`.
  A protected file reached through a symlink or junction is caught too.
- **Secret files are no longer sent to the AI model.** An error log that named `.env`, a nested
  `.env.local`, or a key file (by relative or absolute path, or as part of a listed folder) used to get
  that file's contents added to the prompt. `.env`, `.env.*`, `*.pem` and `*.key` are now left out.
  Lockfiles and CI configs can still be shown as context.

### Added

- **`protect` and `allow` in `.bugzerorc`** to adjust the list per project. `protect` adds patterns
  that must never be edited (for example `"config/prod.json"` or `"migrations/**"`); `allow` lifts a
  default for a file you do want BugZero to be able to change and read (for example `".env.example"`).
  Both are optional, a `protect` pattern wins over `allow`, and values of the wrong type are ignored.

### Changed

- **Behaviour change:** edits to lockfiles and CI workflow files, which were possible before, are now
  refused by default. If a project depends on that, list the file under `allow` in `.bugzerorc`.
- `bugzero vibe` now keeps the other settings in `.bugzerorc` when it saves the model. It used to
  replace the whole file, which would have erased `protect` and `allow`.

### Internal

- `@opspilot/config` no longer loads a `.env` just by being imported; the CLI does it explicitly at
  startup, so the GitHub Action does not begin reading a repository's `.env`.

No existing CLI flag or `.bugzerorc` key was renamed or removed.

## [0.0.53] - 2026-11-19

### Added

- **`bugzero hunt --no-ai-report` runs without contacting an AI model.** When a check fails, `hunt`
  normally sends the error logs to your AI provider to write the diagnosis in `bugzero-report.md`. With
  this flag it makes no network call: the report still lists the status of each check and the raw logs,
  and says the AI report was turned off. Without the flag nothing changes.

### Deprecation notice

- **Planned for 1.0:** `hunt` will stop calling an AI model by default, and the AI diagnosis will
  become opt-in. The default does not change in this release. If you rely on the AI diagnosis, nothing
  is needed now; if you want `hunt` to be offline already, use `--no-ai-report`.

## [0.0.52] - 2026-11-17

### Fixed

- **The AI-written reports no longer send unlimited log text to the model.** `hunt`, a `rescue` that
  could not fix the project, and `rescue --dry-run` put the raw error output into the report prompt
  with no size limit, so a huge failing run (thousands of test failures, a giant stack trace) was sent
  whole, costing tokens and risking the model's context window. Logs are now capped at about 20,000
  characters per prompt, keeping the start and the end and saying how much was left out. `hunt` shares
  that budget between the failing checks, so one noisy check cannot push the others out. The full
  output is still in the fallback report written when no AI call is possible. Logs under the limit are
  sent exactly as before.

### Internal

- The three report prompts moved out of `orchestrator.ts` into `report-prompts.ts` as plain functions
  with tests. Their wording is unchanged and is pinned by snapshot tests.

## [0.0.51] - 2026-11-17

### Fixed

- **Patches no longer leave Windows files with mixed line endings.** The AI always writes `\n`, so a
  patch that added lines to a CRLF file inserted bare `\n` breaks in the middle of it (for example a
  file with 1 CRLF and 3 bare LF after patching). This broke `git diff` noise, linters that enforce one
  line ending, and sometimes the build itself. The replacement text now takes on the line ending of the
  lines it replaces, for every matching tier (exact, whitespace and similarity). LF files stay LF, and
  the rest of a file with mixed endings is left as it was.

## [0.0.50] - 2026-11-17

### Fixed

- **`--path` now loads that project's `.env`.** BugZero only looked for `.env` in the folder you ran
  the command from, so `bugzero rescue --path ../app` ignored `../app/.env` (the docs and the "missing
  key" message both said the project you are targeting). `hunt` and `rescue` now load the closest `.env`
  at or above the `--path` folder. A variable already set in your shell still wins over any file, and the
  target project's `.env` wins over one in the folder you ran the command from. Running without `--path`
  behaves as before. This also means the project's build, lint and test commands see its `.env` values.

### Internal

- **CI now tests Node 20, 22 and 24 on Linux, Windows and macOS** (it used to run only Node 20 on Linux),
  plus Node 22.12.0 on Linux, the oldest version `engines` promises. All 10 combinations pass, so the
  `>=22.12.0` requirement is confirmed and stays as it is. Node 20 also passes, but it is end-of-life and
  is not promised.
- CI installs pnpm with `pnpm/action-setup` instead of `corepack enable`. The Corepack bundled with
  Node 22.12.0 cannot verify current pnpm downloads, which made that combination fail before any
  BugZero code ran.

## [0.0.49] - 2026-11-15

### Fixed

- **`rescue` no longer calls the AI model when your project already passes.** It used to send an
  empty error log to the model to "analyze unresolved errors", which cost tokens for nothing. Without
  an API key that call failed, and `bugzero-report.md` then said "Could not repair automatically" for a
  project that was fine. The report now says nothing needed fixing, and no model is called.

## [0.0.48] - 2026-11-13

### Fixed

- **`.opspilot.bak` now always holds your original file.** The backup was rewritten every time a file
  was patched, so when a fix took more than one edit to the same file (two edits in one reply, or
  edits on separate attempts) the backup ended up holding an intermediate, already-patched version and
  your original was lost. A file is now backed up once per run, the first time it is patched, and later
  edits leave that backup alone. A leftover backup from an earlier run is still replaced. If a later
  attempt fails and is rolled back, the backups from earlier successful attempts are kept.

## [0.0.47] - 2026-11-13

### Security

- **File edits and reads are now confined to the project.** A patch whose path left the project
  (with `../`, an absolute path elsewhere, or a symlink or junction pointing out) could overwrite files
  outside it, which a manipulated model reply or a hostile project could abuse. Such patches are now
  refused before any file is changed, and the model is told why so it can correct itself. Absolute paths
  that point inside the project still work. Separately, a file outside the project that an error log
  happened to mention could be read and sent to the AI provider; that no longer happens.

## [0.0.46] - 2026-11-12

### Fixed

- **A patch that failed to apply no longer stops later attempts from being verified.** After one
  patch failed, a leftover warning in the error log made every following attempt skip validation. A
  correct patch applied on a later attempt was never checked, so the run could not succeed and used up
  every remaining attempt. Each attempt is now checked on its own.

## [0.0.45] - 2026-11-11

### Fixed

- **A fix that took several attempts now reports every file it changed.** `rescue`, the generated
  `bugzero-report.md`, `--json` output (`fix.files`), and the GitHub Action's pull request used to
  include only the *last* attempt's patches. Edits from earlier attempts stayed on disk but were left
  out, so the pull request could be missing files the fix depended on. They now include the patches from
  every attempt that was actually written to disk, in order. A file patched in more than one attempt is
  listed once, and the pull request commits its current content.

### Changed

- `fix` in `--json` output (and the internal `appliedFix`) now describes only patches that were really
  applied. Before, a failed run could report the last patch the model *suggested* even if it was never
  applied. `rootCause` and `explanation` still describe the most recent applied attempt.

### Internal

- New `uniqueFilePaths` helper in `@opspilot/shared`.
- Added an end-to-end workflow test that fakes only the model and runs the real patcher and a real
  `npm run build`, to check what ends up on disk and in the reported fix.
- Raised the per-test timeout for the real-CLI `--json` tests, which could exceed vitest's 5s default
  when the machine was busy.

No changes to CLI flags, commands, or the `.bugzerorc` format.

## [0.0.44] - 2026-11-10

### Added

- **`--json` for `hunt` and `rescue`.** Stdout then holds exactly one JSON document and every log line goes to
  stderr, so the output can be piped. Exit codes do not change. `hunt` reports each step (`build`, `lint`, `test`) as
  `passed`, `failed` or `skipped`; a failed step includes the command's output and whether it timed out. `rescue`
  reports an `outcome` of `already-passing`, `fixed`, `failed` or `dry-run`, with the model, the token usage, and the
  files and root cause of any fix.

### Fixed

- The tip that the `.env` loader (dotenv 17) printed on stdout is switched off. It polluted `bugzero --version` and the
  JSON output.

## [0.0.43] - 2026-11-06

### Fixed

- **OpenRouter errors are explained correctly.** A rate limit (429) used to be reported as "check your credit balance",
  and any message that mentioned a "token" could be taken for a low balance. Each case is now recognised by its status
  and its specific wording, and has its own hint: low credits (402), rate limit (429), a prompt larger than the model's
  context window, and an unknown model. Suggestions of free models that no longer exist were removed.

## [0.0.42] - 2026-11-04

### Added

- **`--timeout <seconds>` (`-t`)** for `hunt` and `rescue`. A build, lint or test command that runs longer than that is
  stopped, together with every process it started. A value that is not a positive number is refused before anything runs.

## [0.0.41] - 2026-10-30

### Changed

- **A dry run has its own report.** The `bugzero-report.md` that `--dry-run` writes now says that failures were found,
  that no fix was attempted and that no file was changed, instead of being worded like a repair that failed. It holds a
  diagnosis and a suggested fix when a model is available, and the error output when it is not.

## [0.0.40] - 2026-10-28

### Changed

- **`rescue --dry-run` ends as a finished analysis, not a failed repair.** It says that failures were detected, that no
  fixes were attempted and no files were modified, and to run again without `--dry-run`. The exit code is still 1,
  because failures were found.

### Internal

- The closing summary of `rescue` moved into its own tested module.

## [0.0.39] - 2026-10-23

### Fixed

- **A project that already passes is reported as such.** `rescue` says "Nothing to fix" instead of describing a fix. The
  GitHub Action ends successfully with `fixed` set to `false`, and opens no pull request, instead of failing.

## [0.0.38] - 2026-10-20

### Fixed

- **`--max-attempts` is checked.** A value that is not a whole number of 1 or more (`abc`, `0`, `1.5`) is refused with a
  message. Before, `abc` became NaN, the loop never reached its stop condition, and it kept paying for model calls.
- **More than about 8 attempts no longer crash.** The workflow engine's default limit of 25 steps ended any run that
  asked for more; the limit now grows with the number of attempts requested.

## [0.0.37] - 2026-10-18

### Fixed

- **A script the project does not define is skipped, not failed.** A project with no `lint` or `test` script no longer
  gets a false failure for that step.
- **Very long logs and very large files are shortened before they are sent to the model.** A log over about 20,000
  characters keeps its start and its end, a file is cut at 20,000 characters, and file text stops being added once about
  60,000 characters are in the prompt, so a huge run cannot exceed the model's context window or use up tokens.
- A folder with no `package.json` is refused with a message that says so, instead of a confusing build failure.

## [0.0.36] - 2026-10-17

### Changed

- `bugzero --version` prints the installed version. It printed a fixed `0.0.1`.
- The package page is complete: description, author, repository, homepage, bugs link, keywords and a `LICENSE` file.
- The package now declares the Node.js it needs, **22.12 or later** (`engines`), and the README says so. It had said 18.
  npm warns on an older Node.

## [0.0.35] - 2026-10-13

### Added

- **Package manager detection.** Build, lint and test run with whichever of npm, pnpm, yarn or bun the project uses.

## [0.0.34] - 2026-09-17

### Changed

- The README has an animated terminal demo, and decorative emoji are gone apart from the logo. Documentation only.

## [0.0.33] - 2026-09-17

### Added

- **GitHub Action.** It runs the repair loop in CI and opens a pull request with the fix, instead of changing a local
  checkout.

### Changed

- The npm README was redesigned: a quick start, a section on the Action, and the reference collapsed.

## [0.0.32] - 2026-09-17

### Added

- **Multi-file patches.** One attempt can edit several files, and they are applied as one unit: if any patch cannot be
  applied, every file that attempt touched is put back.

## [0.0.31] - 2026-09-17

### Added

- **Fuzzy patch matching.** When the model's snippet does not match the file word for word, BugZero tries a match that
  ignores whitespace differences, then the most similar block of lines, before it gives up.

### Internal

- The first unit tests and the first CI workflow.
- The CLI moved to `apps/bugzero`; an unused package and a stray script were removed.

## [0.0.30] - 2026-09-17

The first release published from this repository, whose history starts here. Nothing else is recorded for it.
