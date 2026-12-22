import { AnimatePresence, motion, useReducedMotion } from "motion/react";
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
          transition={{ duration: reduced ? 0 : 0.22, ease: [0.22, 1, 0.36, 1] }}
        >
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label={label}
            className={`cc-modal-card overscroll-contain ${className}`}
            initial={reduced ? false : { opacity: 0, scale: 0.96, y: 14 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: 10 }}
            transition={reduced ? { duration: 0 } : { type: "spring", stiffness: 360, damping: 30, mass: 0.85 }}
          >
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}
