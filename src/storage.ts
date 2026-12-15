import { providerIds } from "../shared/providers.ts";
import { useEffect, useState } from "react";
import type { AiReviewConfig, SkillChoice } from "../shared/types.ts";

// Small typed wrapper so settings, mutes and seen alerts survive reloads.
export const readStored = <T>(
  key: string,
  fallback: T,
  isValid: (value: unknown) => value is T,
): T => {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return fallback;
    const parsed: unknown = JSON.parse(raw);
    return isValid(parsed) ? parsed : fallback;
  } catch {
    return fallback;
  }
};

export const writeStored = (key: string, value: unknown) =>
  localStorage.setItem(key, JSON.stringify(value));

export const useStored = <T>(key: string, fallback: T, isValid: (value: unknown) => value is T) => {
  const [value, setValue] = useState(() => readStored(key, fallback, isValid));
  useEffect(() => writeStored(key, value), [key, value]);
  return [value, setValue] as const;
};

export const isBoolean = (value: unknown): value is boolean => typeof value === "boolean";
export const isNumber = (value: unknown): value is number => typeof value === "number";
export const isStringRecord = (value: unknown): value is Record<string, string> =>
  typeof value === "object" &&
  value !== null &&
  Object.values(value).every((v) => typeof v === "string");
export const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((v) => typeof v === "string");

export const isSkillChoice = (value: unknown): value is SkillChoice => {
  if (typeof value !== "object" || value === null || !("kind" in value)) return false;
  if (value.kind === "builtin") return true;
  return (
    value.kind === "file" &&
    "path" in value &&
    typeof value.path === "string" &&
    "name" in value &&
    typeof value.name === "string"
  );
};

export const isAiReviewConfig = (value: unknown): value is AiReviewConfig =>
  typeof value === "object" &&
  value !== null &&
  "provider" in value &&
  providerIds.some((id) => id === value.provider) &&
  ("models" in value
    ? isStringRecord(value.models)
    : "model" in value && typeof value.model === "string") &&
  "skill" in value &&
  isSkillChoice(value.skill) &&
  "reposRoot" in value &&
  typeof value.reposRoot === "string";
