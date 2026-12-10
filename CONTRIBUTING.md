# Contributing to Margin

## Set up your environment

Follow the [README](README.md) to install dependencies and sign in to GitHub CLI. Use `pnpm electron:dev` for desktop work and `pnpm dev` to check the browser workflow. For AI review changes, sign in to the relevant CLI locally.

Before using ui-sdk, follow the [project instructions](AGENTS.md) for locating its documentation.

## Make and check your change

1. Create a branch from `main` once the repository has an initial commit.
2. Keep the change focused. Update the documentation when commands, settings or user-facing behaviour change.
3. Run `pnpm typecheck`, `pnpm test` and `pnpm build`.
4. Test the affected workflow. Check Electron for native integrations and browser mode for shared UI or API changes. Use a disposable pull request when testing review submission to GitHub.
5. When the repository is hosted, open a pull request describing the problem, the change and how you verified it. Include screenshots for visible UI changes when they help reviewers.

## Report a bug

Include the Margin version or commit, your operating system, whether you used Electron or browser mode, and the steps to reproduce the problem. Describe what you expected and what happened. Redact tokens, private repository details and confidential diff contents from logs and screenshots.

Follow the [code of conduct](CODE_OF_CONDUCT.md). Use the [security policy](SECURITY.md) for potential vulnerabilities.
