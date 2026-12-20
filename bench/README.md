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
