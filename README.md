<p align="center">
  <img src="build/icon.png" alt="Margin app logo" width="96" height="96">
</p>
<h1 align="center">Margin</h1>
<p align="center"><strong>A desktop dashboard for the GitHub pull requests that need your attention.</strong></p>
<p align="center">
  See what needs a first review or another look, catch replies to your comments,<br>
  and track what’s blocking your own pull requests.
</p>
<p align="center">
  <a href="#prerequisites">Get started</a> ·
  <a href="#ai-pr-reviews">AI reviews</a> ·
  <a href="CONTRIBUTING.md">Contribute</a> ·
  <a href="LICENSE">AGPL-3.0 licence</a>
</p>

## Prerequisites

- macOS for the desktop packaging workflow. The current package command targets Apple Silicon.
- Node.js and pnpm. The development commands were verified with Node.js 22 and pnpm 12.
- GitHub CLI (`gh`), signed in with an account that can access the pull requests you want to follow.
- For AI reviews, an OpenAI or Anthropic API key, or a signed-in Codex or Claude Code CLI.

## Run it

From the repository root:

```sh
pnpm install
gh auth login     # if you are not already signed in
pnpm electron:dev    # desktop app with live reload
pnpm electron:start  # builds and opens the Electron desktop app
pnpm package         # builds a signed Apple Silicon DMG and .app under release/
```

Packaging requires a Developer ID Application certificate and its private key. The branded DMG installs Margin by dragging it into Applications. Releases include `Margin-<version>-mac-arm64.dmg`, an app ZIP and SHA-256 checksums. See [signing and release setup](CONTRIBUTING.md#signing-credentials) for local notarisation and GitHub Actions secrets.

Web mode is still available too:

```sh
pnpm dev     # http://localhost:5173, reloads as you edit
pnpm start   # builds once, serves on http://localhost:4317 and opens it on macOS
```

Margin obtains its GitHub token from your GitHub CLI session. Keep web mode on a trusted machine and network. The web API uses that session and has no separate sign-in.

## What goes where

| Section                    | Means                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Waiting on you             | You've been asked to review (directly or through a team), asked to re-review, or someone replied in a thread you're part of |
| Changed since you reviewed | New commits after your last review, but nobody has asked you back yet                                                       |
| Your pull requests         | Changes requested, unanswered comments, failing checks, merge conflicts, ready to merge, and who you're still waiting on    |
| Reviewed, nothing new      | You reviewed it and nothing has changed since                                                                               |
| Muted                      | PRs you muted. Any new activity on a PR unmutes it                                                                          |

For PRs you’ve reviewed, the commit strip has one tick per recent commit. Blue ticks show commits made after your last review, and the caret marks the last commit you reviewed.

## Desktop alerts & Settings

Open **Settings** (`⌘,` or the Settings button) to check your `gh` CLI login, turn on desktop notifications, choose a polling interval, and configure AI reviews.

## AI PR reviews

Choose a provider under **Settings → AI review**. Margin uses your GitHub login to load pull requests and submit reviews. The AI provider authenticates separately.

- **OpenAI API** and **Anthropic API** send PR metadata, the description, annotated diff and selected review instructions directly to the selected provider. API usage is billed to that provider account. These reviews have no tools or local checkout access.
- On desktop, enter the provider's API key and click **Save key**. Margin encrypts the key on this device. A saved key takes priority over the environment variable. Use **Remove key** to delete it.
- In web mode, set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` in the server environment before starting Margin. The server keeps the key out of the browser.
- **Codex** and **Claude Code** use your local CLI login. These reviewers can inspect a matching checkout under **Local repositories folder** (default `~/Projects`). When ChatGPT rejects the inherited Codex model, Margin retries once with `--ignore-user-config`. An explicit model override is always respected.
- Margin remembers model overrides separately for each provider. On a pull request, open **AI review → Review options** to switch providers for that review.
- Pick **Built-in (model default)** or choose any `SKILL.md` discovered in `~/.agents/skills`, `~/.claude/skills`, `~/.codex/skills`, or browse for any `.md` skill file.
- Click **Add to review** on the comments you want to keep (edit wording inline if needed), pick **Comment**, **Approve**, or **Request changes**, and click **Submit review to GitHub**.

## Limits

- Dashboard searches page through up to 1,000 results each, pausing after ten seconds or at 100 remaining API points. Refresh to retry incomplete searches. History combines up to 50 closed PRs you reviewed and 50 you were involved in per search. The dashboard shows how many PRs were loaded if more matched.
- Threads read the last 20 comments and the first 50 threads per PR.
- Dashboard refreshes count towards your GitHub GraphQL rate limit. Margin caches dashboard results for 15 seconds.

## Development

```sh
pnpm typecheck
pnpm test
pnpm build
```

| Path                 | What lives there                                                                |
| -------------------- | ------------------------------------------------------------------------------- |
| `src/`               | React dashboard, review interface, notifications and settings                   |
| `electron/`          | Desktop window, preload bridge and native integrations                          |
| `server/`            | GitHub queries, dashboard classification, AI reviews and the local web API      |
| `shared/`            | Types used by the renderer and backend                                          |
| `scripts/inspect.ts` | Terminal view of PR classification, run with `pnpm exec tsx scripts/inspect.ts` |

See the [contribution guide](CONTRIBUTING.md), [code of conduct](CODE_OF_CONDUCT.md) and [security policy](SECURITY.md).

## Licence

Copyright © 2026 Adam Spice.

Margin is licensed under the [GNU Affero General Public Licence, version 3 only](LICENSE) (`AGPL-3.0-only`).
