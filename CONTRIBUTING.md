# Contributing to Margin

## Set up your environment

Follow the [README](README.md) to install dependencies and sign in to GitHub CLI. Use `pnpm electron:dev` for desktop work and `pnpm dev` to check the browser workflow. For live AI reviews, configure a provider API key or sign in to the relevant CLI locally. Unit and browser tests use simulated provider responses.

Before using ui-sdk, follow the [project instructions](AGENTS.md) for locating its documentation.

## Make and check your change

1. Create a branch from `main` once the repository has an initial commit.
2. Keep the change focused. Update the documentation when commands, settings or user-facing behaviour change.
3. Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build` and `pnpm test:visual`. Install the browser once with `pnpm exec playwright install chromium`. Use `pnpm format` to format files and `pnpm lint:fix` for safe lint fixes.
4. Test the affected workflow. Check Electron for native integrations and browser mode for shared UI or API changes. Use a disposable pull request when testing review submission to GitHub.
5. Open a pull request describing the problem, the change and how you verified it. Include screenshots for visible UI changes when they help reviewers.

## Report a bug

Include the Margin version or commit, your operating system, whether you used Electron or browser mode, and the steps to reproduce the problem. Describe what you expected and what happened. Redact tokens, private repository details and confidential diff contents from logs and screenshots.

Follow the [code of conduct](CODE_OF_CONDUCT.md). Use the [security policy](SECURITY.md) for potential vulnerabilities.

## CI and releases

CI runs Oxlint, Oxfmt's formatting check, type checks, unit tests, the production build and Playwright on pull requests and pushes to `main`. Oxlint runs type-aware rules and reports TypeScript errors through `oxlint-tsgolint`; both `pnpm lint` and `pnpm lint:fix` use these settings. The separate `pnpm typecheck` command retains `tsc --noEmit` to check the complete TypeScript project, including files outside Oxlint's scope. Lint warnings and type errors fail the check; formatting is checked without modifying files. The configurations exclude generated output and vendored agent skills, and the formatter leaves the generated pnpm lockfile alone. The browser tests use fixture data and check layout and workflows without GitHub credentials or an AI CLI. Download the `margin-visual-report` artifact for screenshots and traces. Locally, the HTML report is under `playwright-report/`.

Unit tests cover PR classification, diff positions, AI findings, GitHub review submission, dashboard refresh and notification behaviour. Browser checks exercise the queue at desktop and narrow widths, mute and draft preferences, GitHub sign-in recovery and staging an AI review. Keep changes to assertions tied to behaviour someone relies on.

For a release, update `package.json` to the intended version, merge it into `main`, then push the matching tag, such as `v0.1.1` for version `0.1.1`. After CI passes, GitHub Actions signs and notarises the app, builds the branded Apple Silicon DMG, then separately notarises and staples the finished DMG. The workflow mounts the installer and verifies its app, Applications shortcut, branding, signatures, stapled tickets and Gatekeeper acceptance before uploading any assets. The draft release includes `Margin-<version>-mac-arm64.dmg`, `Margin-mac-arm64.zip` and `SHA256SUMS.txt`. Checksums are generated after stapling and checked again before creating or updating the draft. Check the notes and smoke-test the packaged app before publishing. Missing credentials, a missing installer or failed verification stop the release before upload.

### DMG layout and local verification

`pnpm package` generates the installer background at standard and Retina resolutions using `scripts/create-dmg-background.swift`, then packages and signs the app and DMG. It uses the existing Margin icon, app colours and wordmark with a drag-to-Applications layout. Packaging regenerates the PNG files; edit the Swift source and the `build.dmg` layout in `package.json` together. Generating the assets requires macOS and Xcode Command Line Tools.

Verify a local installer with:

```sh
pnpm verify:dmg release/Margin-0.1.1-mac-arm64.dmg
```

Use the current package version in the filename. This checks the image integrity, Developer ID signatures and mounted contents, and detaches the image when finished. Add `--notarized` to also require stapled tickets and Gatekeeper acceptance for both the DMG and its app; the release workflow always uses this flag. Open the DMG in Finder to inspect the branding and test installation into Applications.

### Signing credentials

Configure these repository Actions secrets before pushing a release tag:

| Secret                        | Value                                                                                                                 |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `CSC_LINK`                    | Base64-encoded, password-protected `.p12` export of the **Developer ID Application** certificate and its private key. |
| `CSC_KEY_PASSWORD`            | Password protecting that `.p12` file.                                                                                 |
| `APPLE_ID`                    | Apple Developer account email used for notarisation.                                                                  |
| `APPLE_APP_SPECIFIC_PASSWORD` | App-specific password created for that account at account.apple.com.                                                  |
| `APPLE_TEAM_ID`               | Developer team ID matching the signing certificate.                                                                   |

Export the Developer ID Application identity from Keychain Access as a password-protected `.p12`. Upload it without printing it in terminal output:

```sh
base64 < /path/to/developer-id.p12 | gh secret set CSC_LINK --repo adamspicedev/margin
gh secret set CSC_KEY_PASSWORD --repo adamspicedev/margin
gh secret set APPLE_ID --repo adamspicedev/margin
gh secret set APPLE_APP_SPECIFIC_PASSWORD --repo adamspicedev/margin
gh secret set APPLE_TEAM_ID --repo adamspicedev/margin
```

The remaining commands prompt for values. Keep certificate exports and credentials outside the repository. Pull-request CI never receives these secrets.

If notarisation returns HTTP 401, check the Apple account email and generate a fresh app-specific password for that same account at account.apple.com. Use the generated password, not the password's label, your normal Apple password or the `.p12` export password. The Developer Team ID must be one that account can access; Margin's current Developer ID certificate uses `3MJ5T9TGR4`.

Run `pnpm setup:notarization` in Terminal to repair the three `APPLE_*` secrets. The helper hides password input, validates access with a read-only `notarytool history` request, and only saves the values to GitHub after Apple accepts them. It does not change `CSC_LINK` or `CSC_KEY_PASSWORD`, and does not submit an app. Release jobs perform the same authentication check before dependency installation or packaging. After correcting the secrets, rerun the failed release job; GitHub reruns use the updated secrets but the original workflow revision.

`pnpm package` builds an Apple Silicon app and DMG using a local Developer ID Application identity or `CSC_LINK`; it fails if app signing is unavailable. For local app notarisation, provide the Apple environment variables above, or set `APPLE_KEYCHAIN_PROFILE` and `APPLE_KEYCHAIN` to an existing notarytool profile and its Keychain path. The finished DMG also needs its own notarytool submission and stapled ticket; the release workflow performs that step explicitly. Without notarisation credentials, a local package is signed only; it is not a release-qualified artifact. The release workflow requires credentials and independently checks notarisation before archiving.

Signing uses electron-builder's [macOS signing and notarisation support](https://www.electron.build/v26/docs/mac/). The CI commands follow the [Oxlint](https://oxc.rs/docs/guide/usage/linter/ci.html) and [Oxfmt](https://oxc.rs/docs/guide/usage/formatter.html) tooling.
