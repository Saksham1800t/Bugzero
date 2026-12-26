# What BugZero sends, and where

BugZero runs your build, lint and tests on your own machine. It only contacts a service when it asks an AI
model for help, and that is the one place your code can leave your computer. This page lists exactly what is
sent, what never is, and how to check or avoid it. It was written against BugZero 0.0.55; if you read it in a
newer version, the code is the final word.

## The short version

- BugZero sends your **error logs** and the **contents of source files those logs mention** to an AI model
  through [OpenRouter](https://openrouter.ai), using your own API key. If your project's model is a Claude
  model written without a slash (such as `claude-opus-5-5`), they go straight to Anthropic instead, and likewise
  to OpenAI for a GPT or o-series model written without a slash (such as `gpt-4o`), and to Google for a Gemini model
  written without a slash (such as `gemini-2.5-flash`). If it is an `ollama/` model (such as
  `ollama/qwen2.5-coder:7b`), they go to your own Ollama instead, and to no one else.
- It never sends files outside your project, secret files (such as `.env`, `*.pem`, `*.key` and `.npmrc`),
  `node_modules`, build output or `.git`.
- If you turn on `--tools` (off by default), the model can also ask for **other files and search results**
  from your project. See [With --tools](#with---tools).
- If you set a `triageModel` (off by default), your error output and the **names** of the files it mentions also go to that
  model first, which may belong to another service than your main model. See
  [With --triage-model](#with---triage-model).
- Nothing is sent when your project already passes.
- You can see the exact text first with `bugzero rescue --print-prompt`. `hunt` contacts no model unless you ask
  it to with `--ai-report`.
- There is no telemetry, analytics or update check.

## When something is sent

| Command | What is sent | When |
|---|---|---|
| `bugzero hunt` | The output of the failed checks (build, lint, test), shortened to about 20,000 characters in total | Only if you ask, with `--ai-report` or `"aiReport": true` in `.bugzerorc`, and a check fails. `--no-ai-report` overrides the setting |
| `hunt()` and `rescue()` from code | The same as the commands of those names: they are the same code, and nothing else is sent | As for the command |
| `bugzero hook` | **Nothing.** It writes a git hook into your repository; the hook runs `hunt --no-ai-report` on each push, which contacts no model | Never sends |
| `bugzero watch` | **Nothing.** It runs your build, lint and tests again on each change, and contacts no model | Never sends |
| `bugzero rescue` | The repair prompt described below, once per attempt, then one more call to write the report | Only if the project fails. Nothing is sent when it already passes |
| `bugzero rescue --dry-run` | The failing logs (about 20,000 characters) to write the report | Only if the project fails |
| `bugzero rescue --print-prompt` | **Nothing.** It prints the first repair prompt and stops | Never sends |
| `bugzero vibe` | A request for the public list of models. It carries none of your project data | When you run it |
| `bugzero init` | The same request for the public list of models, and nothing else. `bugzero init --yes` sends nothing | When you run it without `--yes` |

## What is in a `rescue` repair prompt

Each attempt sends one prompt containing:

1. **The error output** of the failing command, shortened to about 20,000 characters (the start and the end are
   kept, the middle is dropped). Whatever your build prints is in it, so anything it prints is sent.
2. **The absolute path of your project folder** (for example `C:\Users\you\work\app`).
3. **The contents of files the error output mentions**, when they are inside your project. Each file is
   shortened to about 20,000 characters, and the files together to about 60,000 characters. A file of any
   language can be included, but one that is not JavaScript, TypeScript, JSON, CSS or HTML is left out when it is a
   lockfile, CI configuration, build output, a backup, a file you list in `protect`, or not text.
4. **The names of the files in the folder** of each mentioned file, and, when a mentioned folder holds 15 files
   or fewer, the contents of its `.js`, `.jsx`, `.ts`, `.tsx`, `.json` and `.css` files.
5. **Notes from earlier failed attempts** in the same run, such as "that patch did not apply", or, with `--approve`, that you declined a fix and any note you typed with it.

After the run, one more call writes `bugzero-report.md`. It contains the root cause, the explanation, the
search and replace text of the patches (when the fix worked), or the unresolved error output, shortened to about
20,000 characters (when it did not).

## In a monorepo

`bugzero hunt` and `rescue` with `--workspace <package>` work on one package of a monorepo. Everything above applies to
that package's folder: the error output and the files sent come from inside it, and a file an error names in another
package, or at the monorepo's root, is never read or sent. The one thing taken from outside the package is its
settings: the monorepo root's `.bugzerorc`, when the package has none of its own.

## With --triage-model

`bugzero rescue --triage-model <model>`, or `"triageModel"` in `.bugzerorc`, adds one small request before each
attempt. It is **off unless you turn it on**. The cheaper model is sent the error output (shortened to about 8,000
characters) and the **names** of the files the errors mention, up to 60 of them, and answers with the ones the main
model should be shown. It never sees the contents of any file, and secret files and the files BugZero keeps from
the model are not named to it. The main prompt then holds only the files it chose.

- **It can be a different service.** The model is routed like your main model, so `gemini-2.5-flash` goes to Google,
  `gpt-4o-mini` to OpenAI, `claude-haiku-5-5` to Anthropic, `ollama/...` to your own Ollama and any other name
  through OpenRouter. Your error output goes to whichever service you name, with that service's key.
- It is asked only when there are 3 or more files to choose among, and not by `--print-prompt`, which sends nothing.
- If the request fails or its answer is unusable, every file is shown as usual.
- The log says which model was asked and which files it chose.

## With --tools

`bugzero rescue --tools`, or `"tools": true` in `.bugzerorc`, lets the model look further before it proposes a
fix. It is **off unless you turn it on**. While it is on, one attempt can make several calls: the model asks,
BugZero answers in the next prompt, and so on, up to 3 requests per attempt (1 to 20 with
`--max-tool-requests`). Each prompt repeats the one before it with the answer added.

- **Reading files:** up to 5 files per request, about 20,000 characters of each and 60,000 in total. The model
  can ask for any line range, so over several requests it can see all of a long file.
- **Searching:** the lines that contain a piece of text, up to 50 per search and 10 per file, each shortened to
  about 200 characters. Files over 1 MB are not searched, a search stops after 5,000 files, and the generated
  folders `.next`, `.turbo` and `coverage` are searched only when named.
- **Never read or searched:** anything outside your project, secret files, files listed in `protect`, `.git`,
  `node_modules`, folders named `build` or `dist`, and BugZero's backups. `allow` lifts a built-in rule, but
  not one of your `protect` patterns.
- Everything else in the project can be asked for, whether or not an error mentions it.
- The log names each file and line range sent, and counts the lines a search sends.

A file listed in `protect` is still included when your **error output** mentions it, as before; `protect` hides
it only from these requests. The GitHub Action follows the same `.bugzerorc` settings.

## What is never sent

- Files **outside your project folder**, even if an error log names them. Links (symlinks and junctions) that
  point out of the project are not followed.
- **Secret files**: `.env`, `.env.*`, `*.pem`, `*.key`, `.npmrc`, `.netrc` and `.pypirc`, wherever they are in
  the project. You can lift this for a file such as `.env.example` with `allow` in `.bugzerorc`.
- Anything in a `node_modules`, `build`, `dist` or `.git` folder, however deep. If a source folder of yours is
  called `build` or `dist` and is not at the top of the project, `allow` it (for example `src/build/`). Only those
  exact names count: `builder/`, `dist-esm/` or `build.ts` are ordinary and can be sent.
- Your **API key**, except as the login header on the request to OpenRouter, Anthropic, OpenAI or Google itself. (Ollama needs no key, and none is sent to it.)
- Anything at all when the project already passes.

## See it before it is sent

```bash
bugzero rescue --print-prompt
```

This runs your build, lint and tests locally to get the error output, then prints the exact first prompt on
standard output and exits. It sends nothing, edits nothing and writes no report. Progress messages go to
standard error, so you can save the prompt with `bugzero rescue --print-prompt > prompt.txt`, or read it from
`--json` output in the `prompt` field.

It shows the first repair prompt, which is the one that carries your code. Later attempts add the notes from
failed attempts, and the report call at the end is a separate, smaller prompt. With `--tools`, the preview shows
the offer made to the model, but not what it will go on to ask for.

## Keep it local

- `bugzero hunt` contacts no model. The report lists each check and its raw output. If a project's `.bugzerorc`
  sets `"aiReport": true`, `--no-ai-report` overrides it.
- Add file patterns to `protect` in `.bugzerorc` to stop BugZero from editing them, or from reading and searching
  them with `--tools`. Keep secrets out of your logs and out of any file an error would mention.
- `rescue` cannot fix anything without a model, so it has no offline mode yet. Use `--print-prompt` to review
  what it would send, or `hunt` to check without one.

## Limits you should know about

- **The protected-file rules limit what a patch can change, not what your code can do.** BugZero runs your build
  and tests after changing your source, so code the model wrote runs on your machine with your permissions. A fix
  can never edit `.bugzerorc`, where those rules live, but this is not a sandbox. Use `--approve` to read each
  change before it is written, and run BugZero in a container or CI runner for code you do not trust.
- **BugZero cannot recognise a secret by its content.** A password printed by your build, or a token written
  inside a source file that an error mentions, is sent like any other text. Only the secret *file names* above
  are held back. Review the output of `--print-prompt` if that matters to you.
- **OpenRouter and the model's provider receive the prompt.** Which provider handles it, and how long it keeps
  it, depends on the model you choose with `bugzero vibe` and on your OpenRouter account settings. Read their
  policies; BugZero does not control them.
- **Anthropic receives the prompt** when you call Claude directly. What it keeps, and for how long, depends on
  your Anthropic account and its policies. For the newest models, a request Claude declines for safety reasons
  may be answered by a substitute Claude model on Anthropic's side, within the same call.
- **OpenAI receives the prompt** when you call an OpenAI model directly. What it keeps, and for how long, depends on
  your OpenAI account and its policies.
- **Google receives the prompt** when you call a Gemini model directly. What it keeps, and whether it may use it to
  improve its products, depends on whether your key is on a free or a paid plan, and on Google's policies.
- **With an `ollama/` model, the prompt goes to the Ollama you run, and BugZero sends it nowhere else.** It goes to
  `http://127.0.0.1:11434` (this machine) unless `OLLAMA_HOST` in your shell points elsewhere; if you point it at
  another machine, that machine receives the prompt. The only other request BugZero itself makes is `bugzero vibe`
  (or `bugzero init` without `--yes`) fetching OpenRouter's model list, which sends no project data. Your build, lint and test commands, and any
  packages your project downloads, are your project's own and are not changed by this. The GitHub Action runs on
  GitHub's machines, which cannot reach an Ollama on yours.
- **The GitHub Action** sends the same prompts. It also uses the workflow's `GITHUB_TOKEN` to commit the changed
  files and open a pull request in your repository.

## Where your key can go

BugZero reads the project's `.env` so that it can find your API key, but it ignores the settings in it that
decide where requests go or whose certificate is trusted (proxy variables, `NODE_TLS_REJECT_UNAUTHORIZED`,
`NODE_EXTRA_CA_CERTS`, `ANTHROPIC_BASE_URL`, `OPENAI_BASE_URL`, `GEMINI_BASE_URL`, `OLLAMA_HOST`). Those work only from your shell or CI. This does not make an untrusted project safe:
its build and test scripts run on your machine with your environment, your key included.

## Other network traffic

- `bugzero vibe`, and `bugzero init` without `--yes`, ask OpenRouter for its public model list.
- Installing or updating the package goes through npm, as for any package.
- BugZero does not check for updates, collect analytics, or report errors anywhere.
