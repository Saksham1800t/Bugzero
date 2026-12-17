# Benchmark fixtures

Small broken projects, each with the replies a model gave when asked to fix it. They let BugZero's repair loop be
checked offline, the same way every time: no model is contacted and no key is needed. This folder is for development
and is not part of the npm package.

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
| `fails.step` | The step that fails first: `build`, `lint` or `test` |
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

1. Make `fixtures/<id>/project/` with a `package.json` whose scripts fail in a way that is the same on every
   machine, using only what Node itself has (no installs).
2. Write `fixture.json` and `replies.json`. Patches match exact text, so keep each `search` on one line.
3. Run `npx vitest run bench`. It checks that the project fails at the step you named with the error you named,
   that the replies repair it, and that running the replay twice gives the same result.

`fixtures/.gitattributes` keeps every file on LF line endings so the patches match on every machine.
