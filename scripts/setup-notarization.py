"""Validate Apple notarisation credentials before saving GitHub Actions secrets."""

import getpass
import shutil
import subprocess
import sys

REPOSITORY = "adamspicedev/margin"


def main():
    if not sys.stdin.isatty():
        raise SystemExit("Run pnpm setup:notarization in an interactive Terminal.")
    if not shutil.which("gh") or not shutil.which("xcrun"):
        raise SystemExit("This setup requires macOS, Xcode Command Line Tools and GitHub CLI.")

    print(f"Configure Apple notarisation for {REPOSITORY}.")
    print("The signing certificate and its export password will not be changed.")
    print("Create an app-specific password at https://account.apple.com under")
    print("Sign-In and Security → App-Specific Passwords, using the same Apple account below.")
    print("Enter the generated password, not its label or your normal Apple password.\n")

    apple_id = input("Apple account email: ").strip()
    team_id = input("Developer Team ID [3MJ5T9TGR4]: ").strip() or "3MJ5T9TGR4"
    password = getpass.getpass("Apple app-specific password (hidden): ").strip()
    if not apple_id or not password or not team_id:
        raise SystemExit("All three values are required. No GitHub secrets were changed.")

    print("Validating with Apple; no app will be submitted...")
    try:
        check = subprocess.run(
            [
                "xcrun", "notarytool", "history",
                "--apple-id", apple_id,
                "--team-id", team_id,
                "--password", password,
                "--output-format", "json",
            ],
            capture_output=True, text=True, timeout=90,
        )
    except subprocess.TimeoutExpired:
        raise SystemExit("Apple validation timed out. No GitHub secrets were changed.") from None

    if check.returncode:
        # Do not display submission history or echo credentials in diagnostics.
        message = check.stderr.strip()
        for value in (password, apple_id, team_id):
            message = message.replace(value, "[redacted]")
        print(message[:2000], file=sys.stderr)
        raise SystemExit("Apple rejected the credentials. No GitHub secrets were changed.")

    print("Apple authentication succeeded. Saving repository secrets...")
    for name, value in {
        "APPLE_ID": apple_id,
        "APPLE_TEAM_ID": team_id,
        "APPLE_APP_SPECIFIC_PASSWORD": password,
    }.items():
        try:
            result = subprocess.run(
                ["gh", "secret", "set", name, "--repo", REPOSITORY],
                input=value, capture_output=True, text=True, timeout=60,
            )
        except subprocess.TimeoutExpired:
            raise SystemExit(f"Updating {name} timed out. Rerun setup to finish saving all three secrets.") from None
        if result.returncode:
            raise SystemExit(f"Could not update {name}. Check gh auth status, then rerun setup.")
        print(f"Saved {name}")
    print("Done. Apple credentials were validated and all three GitHub secrets updated.")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        raise SystemExit("\nSetup cancelled. Rerun it to finish configuring all three secrets.") from None
