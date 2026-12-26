# Benchmark fixtures

Small broken projects, each with the replies a model gave when asked to fix it. They let BugZero's repair loop be
checked offline, the same way every time: no model is contacted and no key is needed. This folder is for development
and is not part of the npm package.

## Running it

```
pnpm build
pnpm bench                        # repair every fixture from its replies
pnpm bench --only py-name-error   # some of them (repeat --only, or separate ids with commas)
pnpm bench --json result.json     # also write the result as JSON; its shape is in result.schema.json
pnpm bench --strict               # a fixture that cannot run here counts as a failure
pnpm bench --list                 # the fixtures, and what each needs installed
```

Each fixture is copied to a temp folder, checked to fail the way its `fixture.json` says, repaired by BugZero's real
repair loop with the recorded replies in place of a model, and checked to pass. The run ends with a line such as
`Fixed 8 of 8 fixtures in replay mode, 4 skipped.` and exits 0 when everything that ran was fixed.

A fixture whose language is not installed is skipped, and the skip is counted. CI runs `pnpm bench --strict` on Ubuntu,
where Python, Go, Rust and Java are installed, so there a skip is a failure.

| Fixture | Language | Failure |
|---|---|---|
| js-reference-error, js-wrong-import-path, js-bad-config-json, js-two-bugs | JavaScript | build |
| js-failing-test, js-missing-await | JavaScript | test |
| py-name-error | Python | build |
| py-failing-test | Python | test |
| go-undefined-name | Go | build |
| go-failing-test | Go | test |
| rust-mismatched-types | Rust | build |
| java-cannot-find-symbol | Java | build |

## Comparing real models

```
pnpm build
pnpm bench:live --model claude-haiku-5-5 --model gpt-4o-mini
pnpm bench:live --model ollama/qwen2.5-coder:7b --only py-name-error --runs 3
pnpm bench:live --model deepseek/deepseek-chat --json live.json --markdown live.md
```

**This calls real models.** Each repair is up to `--max-attempts` paid requests (3, as for `rescue`), plus one for the
report BugZero writes. The code a model writes is then built and tested on your machine, with your environment, as
`rescue` does on your own projects. There is no default model: name each one with `--model`. A model on your own
Ollama costs nothing and needs no key; for the others, set the service's key in your environment (a `.env` file is
not read), and the run stops before it starts if one is missing.

| Option | Meaning |
|---|---|
| `--model <name>` | A model to compare, named as for BugZero. Repeat it, or separate names with commas |
| `--only <ids>` | Only these fixtures |
| `--runs <n>` | Repeat each fixture, since a model does not answer the same way twice. Default 1 |
| `--max-attempts <n>` | Fix attempts per repair. Default 3 |
| `--max-tokens <n>` | A token budget for each repair, as for `rescue` |
| `--timeout <seconds>` | For each build, lint or test command. Default 120 |
| `--json <file>`, `--markdown <file>` | Write the results, after every repair, so stopping part way keeps what you paid for |

The Markdown has a table per model and per fixture, with the BugZero version, date and settings, ready to paste into
the README.

A repair counts as **fixed** when build, lint and test pass and only the files in the fixture's `fixes` were changed.
One that passes after changing another file, such as a test or `package.json`, is counted apart: read what it did
before calling it a fix. A request that failed is an **error**, not a model failing. The fixtures are small projects
with one or two mistakes each, so they separate models that cannot do the job from ones that can, and no more.

## A fixture

```
fixtures/<id>/
  fixture.json   what it is, and what its failure looks like
  project/       the broken project (copied before each run, never run in place)
  replies.json   the recorded replies, in the order they are asked for
```

`fixture.json`:

| Field | Meaning |
|---|---|
| `id` | The folder's name |
| `title`, `language`, `description` | What the fixture is |
| `needs` | What must be installed: any of `node` (the default), `python`, `go`, `cargo`, `javac` |
| `config` | Optional. Written to the copy's `.bugzerorc`, for a project BugZero has no commands for. `{python}` in a command stands for the Python found on the machine |
| `fails.step` | The first step that fails: `build`, `lint` or `test` |
| `fails.contains` | Text that step's output contains |
| `fixes` | The files the recorded fixes change |

`replies.json` is a tape: `{ "version": 1, "replies": [ ... ] }`. Each reply is `{ "content": ... }`, where `content`
is the model's text, or an object that is replayed as its JSON text, which is what a fix reply is
(`rootCause`, `explanation`, `patches`). A reply may also give `model`, `usage` and `truncated`.
The replies are answered one per request, in order: one for each fix attempt, then one for the report that BugZero
writes after a repair. A request after the last reply fails, like a service that was down.

The replies in these fixtures were written by hand to be what a correct fix looks like. They were not recorded from
a live model, so they show that the loop applies a fix and the checks pass. They say nothing about how well any model
fixes these projects.

## Adding one

1. Make `fixtures/<id>/project/`. It must fail the same way on every machine and need no downloads: a Node.js project
   uses only what Node has, and one in another language uses only that language's standard library (no dependencies,
   so no package registry is reached). Where BugZero has no commands for the project, set them in `config`.
2. Write `fixture.json` and `replies.json`. Patches match exact text, so keep each `search` on one line.
3. Run `pnpm bench --only <id>`, and `npx vitest run bench`. They check that the project fails at the step you named
   with the error you named, that the replies repair it, and that running the replay twice gives the same result.

`fixtures/.gitattributes` keeps every file on LF line endings so the patches match on every machine.
