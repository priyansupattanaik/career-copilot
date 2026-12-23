import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { SPRING_EXIT, SPRING_PANEL } from "@/components/ui/motion-system";
import type { ReactNode } from "react";
import { createPortal } from "react-dom";

interface ProfileModalProps {
  open: boolean;
  label: string;
  className: string;
  children: ReactNode;
}

export function ProfileModal({ open, label, className, children }: ProfileModalProps) {
  const reduced = useReducedMotion();
  if (typeof document === "undefined") return null;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="cc-modal-backdrop"
          style={{ paddingBottom: "calc(16px + env(safe-area-inset-bottom, 0px))" }}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={reduced ? { duration: 0 } : { duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={label}
            className={`cc-modal-card overscroll-contain ${className}`}
            initial={reduced ? false : { opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.98, transition: SPRING_EXIT }}
            transition={reduced ? { duration: 0 } : SPRING_PANEL}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
