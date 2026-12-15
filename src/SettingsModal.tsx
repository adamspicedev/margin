import {
  directProviders,
  isDirectProvider,
  modelsFor,
  providerOptions,
  providerOptionLabel,
} from "../shared/providers.ts";
import { AlertControls, type AlertSettings } from "./AlertControls.tsx";
import { ReviewKeyField } from "./ReviewKeyField.tsx";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
  DialogDescription,
} from "@ui-sdk/react/dialog";
import { Tabs, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { Switch, SwitchThumb } from "@ui-sdk/react/switch";
import { Icon } from "./Icon.tsx";
import { useCallback, useEffect, useState } from "react";
import type { AiCapabilities, AiProvider, AiReviewConfig, AuthStatus } from "../shared/types.ts";
import { basenameFromPath, pickReposDirectory, pickSkillFile } from "./aiClient.ts";
import {
  notificationsDenied,
  requestNotificationPermission,
  sendTestNotification,
} from "./notify.ts";
import { SkillCombobox } from "./SkillCombobox.tsx";
import { btnPrimaryClass, btnQuietClass, closeBtnClass, linkBtnClass } from "./ui.ts";

const intervals = [
  { ms: 60_000, label: "Every minute" },
  { ms: 120_000, label: "Every 2 minutes" },
  { ms: 300_000, label: "Every 5 minutes" },
];

const fetchAuthStatus = async (): Promise<AuthStatus> => {
  if (window.prMonitor) return window.prMonitor.getAuthStatus();
  const res = await fetch("/api/auth/status");
  return (await res.json()) as AuthStatus;
};

const runGhLogin = async () => {
  if (window.prMonitor) return window.prMonitor.launchGhLogin();
  await fetch("/api/auth/login", { method: "POST" });
};

const resetAuth = async () => {
  if (window.prMonitor) return window.prMonitor.resetAuthCache();
  await fetch("/api/auth/reset", { method: "POST" });
};

interface SettingsModalProps {
  alertSettings: AlertSettings;
  theme: string;
  onTheme: (v: string) => void;
  rateLimit?: number;
  open: boolean;
  trigger: HTMLButtonElement | null;
  onClose: () => void;
  notify: boolean;
  onChangeNotify: (enabled: boolean) => void;
  hideDrafts: boolean;
  onChangeHideDrafts: (hide: boolean) => void;
  intervalMs: number;
  onChangeIntervalMs: (ms: number) => void;
  aiConfig: AiReviewConfig;
  onChangeAiConfig: (next: AiReviewConfig) => void;
  capabilities: AiCapabilities | null;
  onRefreshCapabilities: () => void;
  onRefresh: () => void;
}

export const SettingsModal = (props: SettingsModalProps) => {
  const { open, onClose } = props;
  const [auth, setAuth] = useState<AuthStatus | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [checkingAuth, setCheckingAuth] = useState(false);
  const [loginLaunched, setLoginLaunched] = useState(false);
  const [testSent, setTestSent] = useState<string | null>(null);

  const checkAuth = useCallback(async () => {
    setCheckingAuth(true);
    setAuthError(null);
    try {
      setAuth(await fetchAuthStatus());
    } catch {
      setAuthError("Could not check your GitHub connection. Try again.");
    } finally {
      setCheckingAuth(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    setLoginLaunched(false);
    setTestSent(null);
    void checkAuth();
    props.onRefreshCapabilities();
  }, [open, checkAuth]);

  const permissionDenied = notificationsDenied();

  const handleToggleNotify = async (checked: boolean) => {
    if (!checked) {
      props.onChangeNotify(false);
      return;
    }
    const granted = await requestNotificationPermission();
    props.onChangeNotify(granted);
  };

  const handleLogin = async () => {
    await runGhLogin();
    setLoginLaunched(true);
  };

  const handleRecheck = async () => {
    await resetAuth();
    await checkAuth();
    props.onRefresh();
  };

  const handleTestNotify = async () => {
    setTestSent("Sending…");
    const res = await sendTestNotification();
    setTestSent(
      res.ok
        ? "Test alert sent. If you didn't see it, check macOS Notification Settings or Focus mode."
        : res.error,
    );
  };

  const { aiConfig, onChangeAiConfig, capabilities } = props;

  const handlePickSkillFile = async () => {
    const picked = await pickSkillFile();
    if (picked) {
      onChangeAiConfig({
        ...aiConfig,
        skill: { kind: "file", path: picked, name: basenameFromPath(picked) },
      });
    }
  };

  const handlePickReposDir = async () => {
    const picked = await pickReposDirectory();
    if (picked) onChangeAiConfig({ ...aiConfig, reposRoot: picked });
  };

  const providers = capabilities?.providers ?? providerOptions;
  const direct = isDirectProvider(aiConfig.provider) ? aiConfig.provider : null;
  const models = modelsFor(aiConfig);
  const selectedProvider = providers.find((provider) => provider.id === aiConfig.provider);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogBackdrop className="bg-ink/36 backdrop-blur-[4px]" />
      <DialogContent
        className="settings-panel"
        initialFocus="content"
        finalFocus={props.trigger ?? undefined}
      >
        <header className="settings-header">
          <span className="settings-header-icon">
            <Icon name="settings" size={22} />
          </span>
          <div>
            <DialogTitle className="settings-title">Settings</DialogTitle>
            <DialogDescription className="settings-subtitle">
              Make Margin work the way you do.
            </DialogDescription>
          </div>
          <DialogClose type="button" className={closeBtnClass} aria-label="Close settings">
            <Icon name="close" size={18} />
          </DialogClose>
        </header>

        <Tabs defaultValue="general" className="settings-tabs">
          <TabsList aria-label="Settings sections" className="settings-tab-list">
            <TabsTab value="general" className="settings-tab">
              <Icon name="settings" size={16} />
              General
            </TabsTab>
            <TabsTab value="ai" className="settings-tab">
              <Icon name="sparkle" size={16} />
              AI review
            </TabsTab>
            <TabsTab value="account" className="settings-tab">
              <Icon name="account" size={16} />
              Account
            </TabsTab>
          </TabsList>

          <TabsPanel value="general" className="settings-page">
            <div className="settings-page-heading">
              <h2>Your daily workflow</h2>
              <p>Choose what shows up in your queue and when you hear about it.</p>
            </div>
            <section className="settings-section" aria-labelledby="queue-preferences-title">
              <h3 id="queue-preferences-title">
                <Icon name="inbox" size={16} />
                Review queue
              </h3>
              <div className="preference-group">
                <div className="preference-row">
                  <div>
                    <label id="hide-drafts-label" htmlFor="settings-hide-drafts">
                      Hide others’ drafts
                    </label>
                    <p id="hide-drafts-help">Your own draft pull requests always stay visible.</p>
                  </div>
                  <Switch
                    id="settings-hide-drafts"
                    className="settings-switch"
                    aria-labelledby="hide-drafts-label"
                    aria-describedby="hide-drafts-help"
                    checked={props.hideDrafts}
                    onCheckedChange={props.onChangeHideDrafts}
                  >
                    <SwitchThumb className="settings-switch-thumb" />
                  </Switch>
                </div>
                <div className="preference-row">
                  <div>
                    <label htmlFor="appearance">Appearance</label>
                  </div>
                  <select
                    id="appearance"
                    className="settings-input settings-interval"
                    value={props.theme}
                    onChange={(e) => props.onTheme(e.target.value)}
                  >
                    <option value="system">System</option>
                    <option value="dark">Dark</option>
                    <option value="light">Light</option>
                  </select>
                </div>
                <div className="preference-row">
                  <div>
                    <label htmlFor="settings-interval">Refresh automatically</label>
                    <p id="settings-interval-help">Keep your queue up to date with GitHub.</p>
                  </div>
                  <select
                    id="settings-interval"
                    className="settings-input settings-interval"
                    aria-describedby="settings-interval-help"
                    value={props.intervalMs}
                    onChange={(event) => props.onChangeIntervalMs(Number(event.target.value))}
                  >
                    {intervals.map((interval) => (
                      <option key={interval.ms} value={interval.ms}>
                        {interval.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </section>
            <section className="settings-section" aria-labelledby="notification-preferences-title">
              <h3 id="notification-preferences-title">
                <Icon name="bell" size={16} />
                Notifications
              </h3>
              <div className="preference-group">
                <div className="preference-row">
                  <div>
                    <label id="desktop-alerts-label" htmlFor="settings-notifications">
                      Desktop alerts
                    </label>
                    <p id="desktop-alerts-help">
                      Get notified about review requests, replies, and changes that need you.
                    </p>
                  </div>
                  <Switch
                    id="settings-notifications"
                    className="settings-switch"
                    aria-labelledby="desktop-alerts-label"
                    aria-describedby="desktop-alerts-help"
                    checked={props.notify}
                    onCheckedChange={(checked) => void handleToggleNotify(checked)}
                    disabled={permissionDenied}
                  >
                    <SwitchThumb className="settings-switch-thumb" />
                  </Switch>
                </div>
                <div className="preference-actions">
                  <button
                    type="button"
                    className={btnQuietClass}
                    onClick={handleTestNotify}
                    disabled={permissionDenied}
                  >
                    Send test alert
                  </button>
                  {window.prMonitor?.platform === "darwin" && (
                    <button
                      type="button"
                      className={linkBtnClass}
                      onClick={() => void window.prMonitor?.openNotificationSettings()}
                    >
                      macOS notification settings ↗
                    </button>
                  )}
                </div>
              </div>
              <AlertControls {...props.alertSettings} />
              {permissionDenied && (
                <p className="settings-feedback">
                  Notifications are blocked in your browser settings.
                </p>
              )}
              {testSent && (
                <p className="settings-feedback" role="status">
                  {testSent}
                </p>
              )}
            </section>
          </TabsPanel>

          <TabsPanel value="ai" className="settings-page">
            <div className="settings-page-heading">
              <h2>A reviewer that fits your workflow</h2>
              <p>Set the defaults for AI reviews. You can change them for each pull request.</p>
            </div>
            <div className="settings-form-grid">
              <div className="settings-field">
                <label htmlFor="settings-provider">Review provider</label>
                <select
                  id="settings-provider"
                  className="settings-input"
                  value={aiConfig.provider}
                  onChange={(event) =>
                    onChangeAiConfig({
                      ...aiConfig,
                      provider: event.target.value as AiProvider,
                      models,
                      model: undefined,
                    })
                  }
                >
                  {providers.map((provider) => (
                    <option key={provider.id} value={provider.id} disabled={!provider.available}>
                      {providerOptionLabel(provider)}
                    </option>
                  ))}
                </select>
                <p className="settings-field-hint">
                  {direct
                    ? "Uses your provider’s API billing."
                    : selectedProvider?.version
                      ? `Installed: ${selectedProvider.version}`
                      : "Uses the CLI installed on your computer."}
                </p>
              </div>
              <div className="settings-field">
                <label htmlFor="settings-model">
                  Model override <span>Optional</span>
                </label>
                <input
                  id="settings-model"
                  className="settings-input"
                  placeholder="Use provider default"
                  value={models[aiConfig.provider] ?? ""}
                  onChange={(event) =>
                    onChangeAiConfig({
                      ...aiConfig,
                      model: undefined,
                      models: { ...models, [aiConfig.provider]: event.target.value },
                    })
                  }
                />
                <p className="settings-field-hint">
                  {direct
                    ? `Default model is ${directProviders[direct].model}.`
                    : "Leave blank to use your CLI’s default model."}
                </p>
              </div>
              {direct && (
                <ReviewKeyField
                  key={direct}
                  provider={direct}
                  source={selectedProvider?.keySource}
                  onChange={props.onRefreshCapabilities}
                />
              )}
              <div className="settings-field settings-field-wide">
                <div className="settings-field-label">
                  <label htmlFor="settings-default-skill">Review instructions</label>
                  {aiConfig.skill.kind === "file" && (
                    <button
                      type="button"
                      className={linkBtnClass}
                      onClick={() =>
                        onChangeAiConfig({
                          ...aiConfig,
                          skill: { kind: "builtin" },
                        })
                      }
                    >
                      Reset to built-in
                    </button>
                  )}
                </div>
                <SkillCombobox
                  id="settings-default-skill"
                  value={aiConfig.skill}
                  skills={capabilities?.skills ?? []}
                  onChange={(skill) => onChangeAiConfig({ ...aiConfig, skill })}
                  onPickCustomFile={window.prMonitor ? handlePickSkillFile : undefined}
                />
                <p className="settings-field-hint">
                  Choose a skill to guide what your reviewer looks for.
                </p>
                {aiConfig.skill.kind === "file" && (
                  <p className="settings-file-path" title={aiConfig.skill.path}>
                    {aiConfig.skill.path}
                  </p>
                )}
              </div>
              {!direct && (
                <div className="settings-field settings-field-wide">
                  <label htmlFor="settings-repositories">Local repositories folder</label>
                  <div className="settings-folder-field">
                    <Icon name="folder" size={17} />
                    <input
                      id="settings-repositories"
                      className="settings-input"
                      placeholder="~/Projects"
                      value={aiConfig.reposRoot}
                      onChange={(event) =>
                        onChangeAiConfig({
                          ...aiConfig,
                          reposRoot: event.target.value,
                        })
                      }
                    />
                    {window.prMonitor && (
                      <button type="button" className={btnQuietClass} onClick={handlePickReposDir}>
                        Browse…
                      </button>
                    )}
                  </div>
                  <p className="settings-field-hint">
                    Matching checkouts give the reviewer more context about your code.
                  </p>
                </div>
              )}
            </div>
            <div className="settings-info">
              <Icon name="review" size={18} />
              <p>
                {direct
                  ? "Margin sends the PR details, diff and review instructions directly to the provider. Your local checkout stays private."
                  : "Reviews use your CLI login and can read a matching local checkout."}{" "}
                GitHub is used to load PRs and post reviews you submit.
              </p>
            </div>
          </TabsPanel>

          <TabsPanel value="account" className="settings-page">
            {props.rateLimit !== undefined && (
              <p className="text-muted text-xs">
                {props.rateLimit.toLocaleString()} GitHub API points remaining
              </p>
            )}
            <div className="settings-page-heading">
              <h2>Your GitHub connection</h2>
              <p>Margin connects through the GitHub CLI account on this computer.</p>
            </div>
            <div className="settings-account-card" aria-busy={checkingAuth}>
              {auth?.kind === "signed-in" ? (
                <>
                  <div className="settings-account-identity">
                    <span className="settings-avatar" aria-hidden="true">
                      {auth.login.slice(0, 2).toUpperCase()}
                    </span>
                    <div>
                      <strong>{auth.login}</strong>
                      <span>{auth.host}</span>
                    </div>
                    <span className="settings-status">
                      <span />
                      Connected
                    </span>
                  </div>
                  {auth.scopes.length > 0 && (
                    <details className="settings-permissions">
                      <summary>Account permissions</summary>
                      <div>
                        {auth.scopes.map((scope) => (
                          <code key={scope}>{scope}</code>
                        ))}
                      </div>
                    </details>
                  )}
                </>
              ) : (
                <div className="settings-account-pending">
                  <Icon name="account" size={24} />
                  <div>
                    <strong>
                      {checkingAuth
                        ? "Checking connection…"
                        : auth?.kind === "missing-cli"
                          ? "Install the GitHub CLI"
                          : "Connect your GitHub account"}
                    </strong>
                    <p>
                      {auth
                        ? auth.message
                        : "Sign in through the GitHub CLI to load your pull requests."}
                    </p>
                  </div>
                </div>
              )}
            </div>
            {authError && (
              <p className="settings-feedback settings-feedback-error" role="alert">
                {authError}
              </p>
            )}
            <div className="settings-account-actions">
              <button
                type="button"
                className={btnQuietClass}
                onClick={handleLogin}
                disabled={auth?.kind === "missing-cli"}
              >
                {auth?.kind === "signed-in" ? "Switch account…" : "Sign in with GitHub CLI…"}
              </button>
              <button
                type="button"
                className={btnQuietClass}
                onClick={handleRecheck}
                disabled={checkingAuth}
              >
                <Icon name="changed" size={14} />
                {checkingAuth ? "Checking…" : "Re-check connection"}
              </button>
            </div>
            {loginLaunched && (
              <p className="settings-feedback" role="status">
                Finish signing in in Terminal, then select <strong>Re-check connection</strong>.
              </p>
            )}
            <div className="settings-info">
              <Icon name="account" size={18} />
              <p>
                Your existing CLI login handles authentication. Margin doesn’t store a personal
                access token.
              </p>
            </div>
          </TabsPanel>
        </Tabs>

        <footer className="settings-footer">
          <span>
            <Icon name="check" size={14} />
            Preferences apply automatically
          </span>
          <DialogClose type="button" className={btnPrimaryClass}>
            Done
          </DialogClose>
        </footer>
      </DialogContent>
    </Dialog>
  );
};
