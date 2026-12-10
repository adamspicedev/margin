# Contributing to Margin

## Set up your environment

Follow the [README](README.md) to install dependencies and sign in to GitHub CLI. Use `pnpm electron:dev` for desktop work and `pnpm dev` to check the browser workflow. For AI review changes, sign in to the relevant CLI locally.

Before using ui-sdk, follow the [project instructions](AGENTS.md) for locating its documentation.

## Make and check your change

1. Create a branch from `main` once the repository has an initial commit.
2. Keep the change focused. Update the documentation when commands, settings or user-facing behaviour change.
3. Run `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm test:visual`. Install the browser once with `pnpm exec playwright install chromium`.
4. Test the affected workflow. Check Electron for native integrations and browser mode for shared UI or API changes. Use a disposable pull request when testing review submission to GitHub.
5. Open a pull request describing the problem, the change and how you verified it. Include screenshots for visible UI changes when they help reviewers.

## Report a bug

Include the Margin version or commit, your operating system, whether you used Electron or browser mode, and the steps to reproduce the problem. Describe what you expected and what happened. Redact tokens, private repository details and confidential diff contents from logs and screenshots.

Follow the [code of conduct](CODE_OF_CONDUCT.md). Use the [security policy](SECURITY.md) for potential vulnerabilities.

## CI and releases

CI runs type checks, unit tests, the production build and Playwright on pull requests and pushes to `main`. The browser tests use fixture data and check layout and workflows without GitHub credentials or an AI CLI. Download the `margin-visual-report` artifact for screenshots and traces. Locally, the HTML report is under `playwright-report/`.

Unit tests cover PR classification, diff positions, AI findings, GitHub review submission, dashboard refresh and notification behaviour. Browser checks exercise the queue at desktop and narrow widths, mute and draft preferences, GitHub sign-in recovery and staging an AI review. Keep changes to assertions tied to behaviour someone relies on.

For a release, update `package.json` to the intended version, merge it into `main`, then push the matching tag, such as `v0.1.0` for version `0.1.0`. After CI passes, GitHub Actions creates a draft release containing an Apple Silicon ZIP and its SHA-256 checksum. Check the notes and smoke-test the packaged app before publishing the draft. The current build uses ad-hoc signing and has no Apple notarisation.
