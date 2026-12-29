# Contributing to BugZero

Thanks for taking an interest. BugZero is a small project, and small, focused changes are the easiest to review and
to ship.

## Before you start

- For a bug, open an issue with the version, the command and what you saw. A failing test is the best report.
- For a larger change or a new option, open an issue first so the design can be agreed before you write it.
- To report a **security** problem, do not open an issue: see [SECURITY.md](SECURITY.md).

## Setting up

You need Node.js 22.12 or later and [pnpm](https://pnpm.io). This is a pnpm monorepo built with Turborepo.

```bash
pnpm install
pnpm build   # the tests that run the real CLI use the built files, so build before testing
pnpm test
pnpm lint
pnpm coverage   # what the Coverage job in CI runs
```

The layout is in the README under *Development Setup*. `apps/bugzero` is the package that is published to npm.
`apps/github-action/dist/index.js` is committed, because GitHub runs it directly: `pnpm build` rebuilds it, and if it
changes, commit the new file with your change.

CI runs the tests on Linux, Windows and macOS with Node 22 and 24 (and 22.12.0 on Linux), plus the lint, the replay benchmark and coverage. A change
that works only on your system will show up there, so mind paths, line endings and the shell.

## What a good change looks like

- **One change at a time**, with tests that fail without it. Write the test first when you can.
- **No real model calls and no secrets in tests.** Use the fake providers and fixtures in the repository. The test suite
  must pass with no API key and no network.
- **Don't break users.** Don't rename or remove a CLI flag, a command or a `.bugzerorc` key without a deprecation note
  and a CHANGELOG entry. Adding is fine.
- **Add a line to `CHANGELOG.md`** under `## [Unreleased]`, saying what changed for a person who uses BugZero.
- **Keep commit messages short:** a subject of about 50 characters and, if needed, a couple of short lines. The detail
  belongs in the CHANGELOG and the pull request.
- **Don't bump the version.** Publishing to npm happens automatically when the version in `apps/bugzero/package.json`
  changes on `main`, so the maintainer does that when releasing.
- Keep what is sent to a model small and described. If your change sends more, say so in the pull request and update
  [docs/PRIVACY.md](docs/PRIVACY.md).

## Coverage

The Coverage job fails if coverage drops below the thresholds in `vitest.config.mts`. The tests that run the real CLI
start it as a separate process, so lines only they reach are not counted: test new logic directly as well.

## The replay benchmark

`bench/` holds small broken projects with recorded model replies, so the repair loop can be checked offline. Run
`pnpm build && pnpm bench`. To add a sample, see [bench/README.md](bench/README.md).

## Lint

`pnpm lint` runs ESLint. Errors fail CI. Uses of `any` are warnings for now; please don't add more, and replace one
when you are nearby.

## Pull requests

Describe what changed and why, and how you tested it. Mention anything you could not run, such as a language or a
platform you don't have. A pull request is ready to merge when CI is green and the checklist in its template is done.
