import { useEffect, useState } from "react";
import { checkUsernameAvailability } from "@/features/auth/api/username.api";

export interface UsernameCheckState {
  key: string;
  state: "checking" | "available" | "unavailable" | "failed";
  reason?: string;
  suggestions?: string[];
}

const DEBOUNCE_MS = 180;

export function useUsernameAvailability(
  username: string,
  isValid: boolean,
  pattern: RegExp,
): {
  check: UsernameCheckState | undefined;
  setCheck: (next: UsernameCheckState | undefined) => void;
} {
  const [check, setCheck] = useState<UsernameCheckState>();

  useEffect(() => {
    if (!isValid) return;
    const controller = new AbortController();
    const debounce = window.setTimeout(() => {
      setCheck({ key: username, state: "checking" });
      void checkUsernameAvailability(username, controller.signal)
        .then((result) => {
          if (controller.signal.aborted) return;
          if (typeof result.available !== "boolean") {
            throw new Error("Availability response incomplete");
          }
          const suggestions = Array.isArray(result.suggestions)
            ? result.suggestions.filter((item): item is string => typeof item === "string" && pattern.test(item))
            : [];
          const reason =
            result.reason === "That username is reserved."
              ? "This username is reserved. Try another."
              : result.reason === "Username is already taken." || suggestions.length
                ? "This username is already taken. Try another."
                : undefined;
          setCheck({
            key: username,
            state: result.available ? "available" : "unavailable",
            reason,
            suggestions,
          });
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setCheck({ key: username, state: "failed" });
          }
        });
    }, DEBOUNCE_MS);

    return () => {
      window.clearTimeout(debounce);
      controller.abort();
    };
  }, [username, isValid, pattern]);

  return { check: check?.key === username ? check : undefined, setCheck };
}
