import { createContext, useContext } from "react";
import type { MascotEmotion } from "@/components/mascot/CopilotElephant";

export interface MascotContextValue {
  emotion: MascotEmotion;
  message?: string;
  react: (emotion: MascotEmotion, message?: string, resetAfterMs?: number) => void;
  reset: () => void;
}

export const MascotContext = createContext<MascotContextValue | null>(null);

export function useMascot(): MascotContextValue {
  const ctx = useContext(MascotContext);
  if (!ctx) {
    throw new Error("useMascot must be used inside <MascotProvider>");
  }
  return ctx;
}
