import type { AiProviderInfo, AiReviewConfig } from "./types.ts";

export const providerIds = ["codex", "claude", "openai", "anthropic"] as const;
export type AiProvider = (typeof providerIds)[number];
export const providerLabels = {
  codex: "Codex",
  claude: "Claude Code",
  openai: "OpenAI API",
  anthropic: "Anthropic API",
};

export const directProviders = {
  openai: { env: "OPENAI_API_KEY", model: "gpt-5-mini" },
  anthropic: { env: "ANTHROPIC_API_KEY", model: "claude-sonnet-5-5" },
};
export type DirectProvider = keyof typeof directProviders;
export const isDirectProvider = (id: unknown): id is DirectProvider =>
  id === "openai" || id === "anthropic";

export const providerOptions: AiProviderInfo[] = providerIds.map((id) => ({
  id,
  label: providerLabels[id],
  available: true,
  loggedIn: null,
  version: null,
}));

export const providerOptionLabel = (provider: AiProviderInfo) => {
  if (isDirectProvider(provider.id)) {
    return provider.loggedIn === false ? provider.label + " — key required" : provider.label;
  }
  if (!provider.available) return provider.label + " — not installed";
  return provider.loggedIn === false ? provider.label + " — not logged in" : provider.label;
};

// Older settings have a single model override for the selected provider.
export const modelsFor = (config: AiReviewConfig) =>
  config.models ?? { [config.provider]: config.model ?? "" };
