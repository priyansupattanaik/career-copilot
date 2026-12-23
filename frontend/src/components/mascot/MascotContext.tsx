import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { MascotEmotion } from "@/components/mascot/CopilotElephant";
import { MascotContext } from "@/components/mascot/mascot-store";

export function MascotProvider({
  children,
  defaultEmotion = "idle",
}: {
  children: ReactNode;
  defaultEmotion?: MascotEmotion;
}) {
  const [emotion, setEmotion] = useState<MascotEmotion>(defaultEmotion);
  const [message, setMessage] = useState<string | undefined>(undefined);
  const timerRef = useRef<number | null>(null);

  const reset = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setEmotion(defaultEmotion);
    setMessage(undefined);
  }, [defaultEmotion]);

  const react = useCallback(
    (next: MascotEmotion, nextMessage?: string, resetAfterMs = 0) => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      setEmotion(next);
      setMessage(nextMessage);
      if (resetAfterMs > 0) {
        timerRef.current = window.setTimeout(() => {
          setEmotion(defaultEmotion);
          setMessage(undefined);
          timerRef.current = null;
        }, resetAfterMs);
      }
    },
    [defaultEmotion],
  );

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <MascotContext.Provider value={{ emotion, message, react, reset }}>
      {children}
    </MascotContext.Provider>
  );
}
