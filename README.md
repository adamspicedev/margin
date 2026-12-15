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

## Work through the queue

Press **J** and **K** to move between pull requests, **Enter** to inspect one, **/** to search, or **⌘K** (**Ctrl+K** on other platforms) to find a PR or command. Click a title to open GitHub. Click the action next to it to read the description, conversations, checks and file patches in Margin.

Filter by repository or action, then use **Save view** to keep the filters and search terms in the sidebar. Small PRs have up to 100 added and deleted lines combined. **History** searches closed and merged PRs.

Use **•••** to copy a link, mark a PR read, mute it or snooze it. **S** snoozes the focused PR until 9 am tomorrow. The menu also offers one hour or until checks pass. Snoozed PRs return with a reminder while Margin runs or when it next opens. **New** stays until you open or dismiss the activity.

On macOS, **Open in Visual Studio Code**, **Cursor** and **Terminal** create a separate shallow checkout of the selected commit. Margin preserves local edits and warns when reopening a changed checkout. Use **View → Show Local Checkouts** to manage these directories. Treat code from unfamiliar contributors as untrusted.

## What goes where

| Section                    | Means                                                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Waiting on you             | You've been asked to review (directly or through a team), asked to re-review, or someone replied in a thread you're part of |
| Changed since you reviewed | New commits after your last review, but nobody has asked you back yet                                                       |
| Your pull requests         | Changes requested, unanswered comments, failing checks, merge conflicts, ready to merge, and who you're still waiting on    |
| Reviewed, nothing new      | You reviewed it and nothing has changed since                                                                               |
| Muted                      | PRs you muted. Any new activity on a PR unmutes it                                                                          |

**Compare** and **Review again** start with the changes since your last reviewed commit when available. Uncheck the comparison option to see the full PR. If GitHub cannot compare the commits after a rebase, use the full diff.

For PRs you’ve reviewed, the commit strip has one tick per recent commit. Blue ticks show commits made after your last review, and the caret marks the last commit you reviewed.

## Desktop alerts & Settings

Open **Settings** (`⌘,` or the Settings button) to check your `gh` CLI login, turn on desktop notifications, choose a polling interval, and configure AI reviews.

Choose System, Light or Dark under **General**. Expand **Events, schedule and repositories** to choose alert categories, working days, local quiet hours and repository overrides. Related alerts for each PR are grouped on refresh. The macOS menu bar shows the waiting count and links to up to eight urgent PRs. Closing the window keeps Margin running.

Signed macOS builds check for updates at startup and every four hours through the Electron update service. You can also choose **Margin → Check for Updates**. Finish running reviews before restarting.

## AI PR reviews

Choose a provider under **Settings → AI review**. Margin uses your GitHub login to load pull requests and submit reviews. The AI provider authenticates separately.

- **OpenAI API** and **Anthropic API** send PR metadata, the description, annotated diff and selected review instructions directly to the selected provider. API usage is billed to that provider account. These reviews have no tools or local checkout access.
- On desktop, enter the provider's API key and click **Save key**. Margin encrypts the key on this device. A saved key takes priority over the environment variable. Use **Remove key** to delete it.
- In web mode, set `OPENAI_API_KEY` or `ANTHROPIC_API_KEY` in the server environment before starting Margin. The server keeps the key out of the browser.
- **Codex** and **Claude Code** use your local CLI login. These reviewers can inspect a matching checkout under **Local repositories folder** (default `~/Projects`). When ChatGPT rejects the inherited Codex model, Margin retries once with `--ignore-user-config`. An explicit model override is always respected.
- Margin remembers model overrides separately for each provider. On a pull request, open **AI review → Review options** to switch providers for that review.
- Pick **Built-in (model default)** or choose any `SKILL.md` discovered in `~/.agents/skills`, `~/.claude/skills`, `~/.codex/skills`, or browse for any `.md` skill file.
- Use **Review options** to save a skill for this repository or limit a review to changes since your last GitHub review. You can close the panel and work on other PRs while a review runs. Quitting the app interrupts running reviews.
- Completed reviews, code snippets and edits are saved locally per GitHub account in IndexedDB. Use **Discard local review** to remove a saved review. Treat the local app profile as sensitive. **Show code** displays context when a matching line is available. Use **Copy** or **Copy all** for manual feedback.
- Click **Add to review** on the comments you want to keep (edit wording inline if needed), pick **Comment**, **Approve**, or **Request changes**, and click **Submit review to GitHub**.

**Comment** is the default verdict. Check **Preview GitHub review** for the exact Markdown and inline comments. Margin checks the PR commit again before posting. If a submission is unconfirmed, check GitHub before retrying.

## Limits

- Dashboard searches page through up to 1,000 results each, pausing after ten seconds or at 100 remaining API points. Refresh to retry incomplete searches. History combines up to 50 closed PRs you reviewed and 50 you were involved in per search. The dashboard shows how many PRs were loaded if more matched.
- The dashboard reads the first 50 threads and last 20 comments per thread. The inspector loads up to 50 recent threads, 50 comments, 50 reviews, 100 checks and 100 changed files. Comparisons show up to 300 files.
- Full AI reviews load up to 200 files with a 120,000-character patch budget. Check the coverage summary for omitted files. Incremental reviews require a direct comparison below the 300-file limit. Findings outside the full PR diff go in the summary.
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
