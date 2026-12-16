import type { OnReviewProgress } from "./reviewProgress.ts";
import type { DirectProvider } from "./providers.ts";
import type {
  AiCapabilities,
  AiReviewRequest,
  AiReviewResult,
  ApiError,
  AuthStatus,
  Dashboard,
  SubmitReviewRequest,
  SubmitReviewResult,
} from "./types.ts";

export type DashboardResult = { ok: true; data: Dashboard } | { ok: false; error: ApiError };

export interface NotifyPayload {
  title: string;
  body: string;
  url: string | null;
}

export type NotifyResult = { ok: true } | { ok: false; error: string };

export interface DesktopBridge {
  readonly isDesktop: true;
  readonly platform: string;
  fetchDashboard: (force: boolean) => Promise<DashboardResult>;
  details(input: import("./types.ts").DetailsInput): Promise<import("./types.ts").Details>;
  history(query: string): Promise<import("./types.ts").PastPr[]>;
  getAuthStatus: () => Promise<AuthStatus>;
  launchGhLogin: () => Promise<void>;
  resetAuthCache: () => Promise<void>;
  getAiCapabilities: () => Promise<AiCapabilities>;
  setReviewKey: (provider: DirectProvider, key: string | null) => Promise<void>;
  runAiReview: (req: AiReviewRequest, onProgress: OnReviewProgress) => Promise<AiReviewResult>;
  submitReview: (req: SubmitReviewRequest) => Promise<SubmitReviewResult>;
  pickFile: (args?: { title?: string; extensions?: string[] }) => Promise<string | null>;
  pickDirectory: (args?: { title?: string }) => Promise<string | null>;
  notify: (payload: NotifyPayload) => Promise<NotifyResult>;
  openNotificationSettings: () => Promise<void>;
  openCheckout: (input: import("./types.ts").Checkout) => Promise<boolean>;
  setTray: (items: { title: string; url: string }[], count: number) => void;
  setBadge: (count: number) => void;
  onOpenSettings: (handler: () => void) => () => void;
  onRefresh: (handler: () => void) => () => void;
}
