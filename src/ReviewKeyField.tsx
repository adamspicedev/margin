import { Button } from "@ui-sdk/react/button";
import { Field, FieldLabel } from "@ui-sdk/react/field";
import { PasswordInput, PasswordInputControl } from "@ui-sdk/react/password-input";
import { useState } from "react";
import { directProviders, providerLabels, type DirectProvider } from "../shared/providers.ts";
import type { AiProviderInfo } from "../shared/types.ts";
import { btnQuietClass, linkBtnClass } from "./ui.ts";

export const ReviewKeyField = ({
  provider,
  source,
  onChange,
}: {
  provider: DirectProvider;
  source: AiProviderInfo["keySource"];
  onChange: () => void;
}) => {
  const [key, setKey] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(false);
  const save = async (value: string | null) => {
    if (!window.prMonitor) return;
    setSaving(true);
    setError(false);
    try {
      await window.prMonitor.setReviewKey(provider, value);
      setKey("");
      onChange();
    } catch {
      setError(true);
    } finally {
      setSaving(false);
    }
  };
  const label = providerLabels[provider] + " key";
  const env = directProviders[provider].env;
  if (!window.prMonitor) {
    return (
      <p className="settings-field-wide settings-field-hint">
        {source
          ? `Using ${env} on the server.`
          : `Set ${env} on the server and restart Margin to enable reviews.`}
      </p>
    );
  }
  return (
    <Field className="settings-field settings-field-wide">
      <div className="settings-field-label">
        <FieldLabel>{label}</FieldLabel>
        {source === "saved" && (
          <Button
            className={linkBtnClass}
            disabled={saving}
            data-agent-confirm="Removes this provider’s saved API key"
            onClick={() => save(null)}
          >
            Remove key
          </Button>
        )}
      </div>
      <div className="flex gap-2">
        <PasswordInput
          className="settings-input flex-1"
          autoComplete="off"
          disabled={saving}
          value={key}
          onValueChange={setKey}
        >
          <PasswordInputControl
            placeholder={source ? "Enter a replacement key" : "Paste API key"}
          />
        </PasswordInput>
        <Button
          className={btnQuietClass}
          disabled={saving || !key.trim()}
          data-agent-confirm="Saves the API key on this device"
          onClick={() => save(key.trim())}
        >
          Save key
        </Button>
      </div>
      <p role="status" className={error ? "settings-feedback-error" : "settings-field-hint"}>
        {error
          ? "Could not update the key. Check the key and secure storage on this device."
          : source === "saved"
            ? "Key saved and encrypted on this device."
            : source === "environment"
              ? `Using ${env}. A saved key takes priority.`
              : "Margin encrypts your key on this device."}
      </p>
    </Field>
  );
};
