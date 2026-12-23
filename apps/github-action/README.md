# BugZero AI Build Fixer (GitHub Action)

Runs BugZero's AI-powered repair loop against your repository and opens a pull request with the fix when your build, lint, or tests are failing — no local checkout patching, no manual triage.

Unlike the `bugzero` CLI (which patches files in your working copy), this Action never touches your checkout. It runs the same repair loop, then commits the result directly through the GitHub REST API — one atomic commit covering every file the fix touched — and opens a PR from a new branch.

## Usage

Add a workflow that runs this Action when your existing CI fails, for example on a `workflow_run` trigger:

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
      - uses: actions/checkout@v4
        with:
          ref: ${{ github.event.workflow_run.head_branch }}

      - uses: pnpm/action-setup@v4 # or npm/yarn — whatever installs your project's deps
      - run: pnpm install

      - uses: Saksham1800t/Bugzero@v1
        with:
          github-token: ${{ secrets.GITHUB_TOKEN }}
          base-branch: ${{ github.event.workflow_run.head_branch }}
        env:
          OPENROUTER_API_KEY: ${{ secrets.OPENROUTER_API_KEY }}
```

Once, in the repository's **Settings → Actions → General**, turn on **Allow GitHub Actions to create and approve pull requests**. Without it GitHub refuses to open the pull request. `@v1` follows the newest 1.x release. To stay on one release, use its own tag, such as `@v1.0.0`.

Your dependencies must already be installed before this step runs — the Action analyzes and fixes the checked-out project, it doesn't install anything for you.

## Inputs

| Input | Required | Default | Description |
|---|---|---|---|
| `path` | No | `.` | Path to the project to analyze and fix |
| `max-attempts` | No | `3` | Maximum AI fix attempts before giving up |
| `timeout` | No | no limit | Stop any build, lint, or test command that runs longer than this many seconds — recommended in CI, so a hung command can't run until the job's own limit |
| `base-branch` | No | current branch | Branch to open the fix PR against |
| `github-token` | No | `${{ github.token }}` | Token used to create the branch and PR — needs `contents: write` and `pull-requests: write` |

Also requires an `OPENROUTER_API_KEY` environment variable (see the root [README](../../README.md#setup)). To call Claude directly instead, set a Claude model without a slash, such as `claude-opus-5-5`, in `.bugzerorc`, and pass `ANTHROPIC_API_KEY: ${{ secrets.ANTHROPIC_API_KEY }}` under `env:` in place of the OpenRouter key. The same works for OpenAI: an OpenAI model without a slash, such as `gpt-4o`, and `OPENAI_API_KEY`; and for Gemini, a model such as `gemini-2.5-flash` and `GEMINI_API_KEY`.

## Outputs

| Output | Description |
|---|---|
| `fixed` | `"true"` if BugZero fixed the build and opened a PR, `"false"` otherwise. If the project already passes, the step succeeds with `"false"` and opens no PR. |
| `pull-request-url` | URL of the opened pull request, if any |

## Development

```bash
pnpm --filter @bugzero/github-action build
```

`dist/index.js` is committed to this repository (unlike every other package here) because GitHub Actions loads `action.yml` and the bundled entrypoint directly from the repo at a given ref — there's no install step. **Rebuild and commit `dist/` whenever `src/` changes.** The `action.yml` at the repository's root is what `uses: Saksham1800t/Bugzero@<tag>` reads; it is a copy of the one here with the bundle's path changed, and a test keeps them the same. (The bundle isn't byte-identical across platforms/Node versions — esbuild's output for module resolution ordering can differ between Windows and Linux — so CI doesn't diff-check it; treat a stale bundle as a review-time thing to catch, the same way you'd catch a forgotten `git add`.)
