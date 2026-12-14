import { z } from "zod";
import { directProviders, providerLabels, type DirectProvider } from "../shared/providers.ts";

export interface SavedKeys {
  has: (provider: DirectProvider) => boolean;
  read: (provider: DirectProvider) => Promise<string>;
}

export const keySource = (provider: DirectProvider, saved?: SavedKeys) => {
  if (saved?.has(provider)) return "saved";
  return process.env[directProviders[provider].env]?.trim() ? "environment" : null;
};

export const getReviewKey = async (provider: DirectProvider, saved?: SavedKeys) => {
  const env = directProviders[provider].env;
  const key = saved?.has(provider) ? await saved.read(provider) : process.env[env]?.trim();
  if (!key)
    throw new Error(
      `Configure your ${providerLabels[provider]} key ${saved ? "in Settings → AI review or " : ""}with ${env}.`,
    );
  if (!/^[!-~]+$/.test(key))
    throw new Error(`Check your ${providerLabels[provider]} key for invalid characters.`);
  return key;
};

const block = z.object({ type: z.string(), text: z.string().optional() });
const openaiResponse = z.object({
  status: z.string(),
  output: z.array(z.object({ type: z.string(), content: z.array(block).optional() })),
});
const anthropicResponse = z.object({ stop_reason: z.string(), content: z.array(block) });

const reviewText = (provider: DirectProvider, data: unknown) => {
  if (provider === "openai") {
    const response = openaiResponse.safeParse(data);
    if (!response.success || response.data.status !== "completed") return;
    return response.data.output
      .find((item) => item.type === "message")
      ?.content?.find((part) => part.type === "output_text")?.text;
  }
  const response = anthropicResponse.safeParse(data);
  if (!response.success || response.data.stop_reason !== "end_turn") return;
  return response.data.content.find((part) => part.type === "text")?.text;
};

export const runDirectReview = async (args: {
  provider: DirectProvider;
  key: string;
  model: string;
  prompt: string;
  schema: object;
  timeoutMs: number;
}): Promise<unknown> => {
  const { provider, prompt, key, schema } = args;
  const label = providerLabels[provider];
  const model = args.model.trim() || directProviders[provider].model;
  const format = { type: "json_schema", schema };
  const headers = new Headers({ "Content-Type": "application/json" });
  const openai = provider === "openai";
  if (openai) headers.set("Authorization", `Bearer ${key}`);
  else {
    headers.set("x-api-key", key);
    headers.set("anthropic-version", "2023-06-01");
  }
  const body = openai
    ? {
        model,
        store: false,
        input: prompt,
        text: { format: { ...format, name: "pr_review", strict: true } },
      }
    : {
        model,
        max_tokens: 8192,
        messages: [{ role: "user", content: prompt }],
        output_config: { format },
      };
  const signal = AbortSignal.timeout(args.timeoutMs);
  let response: Response;
  let data: unknown;
  try {
    response = await fetch(
      openai ? "https://api.openai.com/v1/responses" : "https://api.anthropic.com/v1/messages",
      {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal,
        redirect: "error",
      },
    );
    if (response.ok) data = await response.json();
  } catch {
    throw new Error(
      signal.aborted
        ? `${label} review timed out.`
        : `Could not read a response from the ${label}. Check your connection.`,
    );
  }
  if (!response.ok) {
    // Provider errors may echo credentials or private request content.
    const hint =
      response.status === 401 || response.status === 403
        ? "Check your API key and model access."
        : response.status === 429
          ? "Check your API quota or try again later."
          : "Check the model and request size.";
    throw new Error(`${label} rejected the review (HTTP ${response.status}). ${hint}`);
  }
  const text = reviewText(provider, data);
  if (!text) throw new Error(`${label} did not return a complete review.`);
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`${label} returned invalid review JSON.`);
  }
};
