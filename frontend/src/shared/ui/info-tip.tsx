// The tip holds moved explanations so the page stays short.
import { useEffect, useId, useLayoutEffect, useRef, useState, type JSX } from "react";
import type * as React from "react";
import "./info-tip.css";

const VIEWPORT_MARGIN = 12;

export function InfoTip({ label, content }: { label: string; content: React.ReactNode }): JSX.Element {
  const panelId = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<"below" | "above">("below");
  const [shift, setShift] = useState(0);
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    if (open) return;
    setPlace("below");
    setShift(0);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const button = buttonRef.current;
    if (!panel || !button) return;

    const buttonBox = button.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    const spaceBelow = window.innerHeight - buttonBox.bottom;
    const spaceAbove = buttonBox.top;
    let nextPlace = place;
    if (place === "below" && spaceBelow < panelBox.height + VIEWPORT_MARGIN && spaceAbove > spaceBelow) {
      nextPlace = "above";
    } else if (place === "above" && spaceAbove < panelBox.height + VIEWPORT_MARGIN && spaceBelow > spaceAbove) {
      nextPlace = "below";
    }

    const unshiftedLeft = panelBox.left - shift;
    let nextShift = 0;
    if (unshiftedLeft < VIEWPORT_MARGIN) nextShift = VIEWPORT_MARGIN - unshiftedLeft;
    if (unshiftedLeft + nextShift + panelBox.width > window.innerWidth - VIEWPORT_MARGIN) {
      nextShift = window.innerWidth - VIEWPORT_MARGIN - panelBox.width - unshiftedLeft;
    }
    const rounded = Math.round(nextShift);
    if (nextPlace !== place) setPlace(nextPlace);
    if (rounded !== shift) setShift(rounded);
  }, [open, place, shift, content, frame]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      setOpen(false);
      buttonRef.current?.focus();
    };
    const onReflow = () => setFrame((value) => value + 1);
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    window.addEventListener("resize", onReflow);
    window.addEventListener("scroll", onReflow, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("resize", onReflow);
      window.removeEventListener("scroll", onReflow, true);
    };
  }, [open]);

  return (
    <span className="info-tip" ref={rootRef}>
      <button
        ref={buttonRef}
        type="button"
        className="info-tip__button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="info-tip__glyph" aria-hidden="true">
          ?
        </span>
      </button>
      <div
        ref={panelRef}
        id={panelId}
        className="info-tip__panel"
        role="dialog"
        aria-modal={false}
        aria-live="polite"
        aria-label={label}
        hidden={!open}
        data-place={place}
        style={shift === 0 ? undefined : { transform: `translateX(${shift}px)` }}
      >
        {typeof content === "string" ? <p>{content}</p> : content}
      </div>
    </span>
  );
}
