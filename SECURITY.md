# Security Policy

## Supported versions

Only the latest published version of [`bugzero`](https://www.npmjs.com/package/bugzero) gets security fixes. BugZero
is still before 1.0, so a fix ships as a new patch release, not as a backport.

## Reporting a vulnerability

Please report a vulnerability **privately**, not in a public issue.

1. Open the repository's [Security tab](https://github.com/Saksham1800t/Bugzero/security).
2. Choose **Report a vulnerability**.
3. Describe what you found, how to reproduce it, and which version of BugZero you used.

Only you and the maintainer can see the report. If **Report a vulnerability** is not offered, private reporting has
not been switched on yet; open an issue that says only that you have a security report, without the details, and it
will be followed up in private.

BugZero is maintained by one person, so there is no fixed response time. Reports are read and answered as soon as
possible, and a confirmed problem is fixed in a new release and mentioned in the [CHANGELOG](CHANGELOG.md), with credit
if you want it.

## What counts

BugZero runs your project's own build, lint and test commands, edits files in your project, and sends error output and
source files to an AI model you choose. Things worth reporting include:

- a way to make BugZero read or change a file **outside** the project folder (path containment),
- a way to get a file BugZero promises never to send (secrets such as `.env`, keys, `.npmrc`, `node_modules`, build
  output, `.git`) into a prompt, a log or a report,
- an API key or token showing up in output, a report, an error message or a file,
- a project's `.env` or `.bugzerorc` redirecting where requests or keys go,
- running something the project did not ask for, for example through a crafted `.bugzerorc`, file name or model reply.

What is sent, and when, is described in [docs/PRIVACY.md](docs/PRIVACY.md).

## Not security issues

- A model suggesting a wrong or unwanted fix. Use `--approve`, `--dry-run` or `bugzero undo`, and open a normal issue
  if BugZero should have behaved differently.
- The commands in your own project doing something harmful. BugZero runs them as you would.
- Problems in a model provider's service, or in your own API key handling outside BugZero.

## Keeping your own keys safe

Keep API keys in the environment or in a `.env` file that is not committed. BugZero never sends `.env` files, and does
not honour network settings (such as a base URL) from a project's `.env`, only from your own environment.
