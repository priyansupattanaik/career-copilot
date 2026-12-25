// The tip holds moved explanations so the page stays short.
import { useEffect, useId, useLayoutEffect, useRef, useState, type JSX } from "react";
import type * as React from "react";
import { createPortal } from "react-dom";
import "./info-tip.css";

const VIEWPORT_MARGIN = 12;
const PANEL_GAP = 6;

export function InfoTip({
  label,
  content,
  preferPlacement = "below",
}: {
  label: string;
  content: React.ReactNode;
  preferPlacement?: "above" | "below";
}): JSX.Element {
  const panelId = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [place, setPlace] = useState<"below" | "above">(preferPlacement);
  const [coords, setCoords] = useState<{ top: number; left: number } | null>(null);
  const [frame, setFrame] = useState(0);

  useEffect(() => {
    if (open) return;
    setPlace(preferPlacement);
    setCoords(null);
  }, [open, preferPlacement]);

  useLayoutEffect(() => {
    if (!open) return;
    const panel = panelRef.current;
    const button = buttonRef.current;
    if (!panel || !button) return;

    const buttonBox = button.getBoundingClientRect();
    const panelBox = panel.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const spaceBelow = vh - buttonBox.bottom - VIEWPORT_MARGIN;
    const spaceAbove = buttonBox.top - VIEWPORT_MARGIN;
    const nextPlace: "below" | "above" =
      preferPlacement === "above"
        ? spaceAbove >= panelBox.height + PANEL_GAP
          ? "above"
          : "below"
        : spaceBelow < panelBox.height + PANEL_GAP && spaceAbove > spaceBelow
          ? "above"
          : "below";

    const rawTop =
      nextPlace === "above"
        ? buttonBox.top - panelBox.height - PANEL_GAP
        : buttonBox.bottom + PANEL_GAP;
    const maxTop = Math.max(VIEWPORT_MARGIN, vh - panelBox.height - VIEWPORT_MARGIN);
    const top = Math.round(Math.min(Math.max(rawTop, VIEWPORT_MARGIN), maxTop));

    const preferRightAlign = buttonBox.left + panelBox.width > vw - VIEWPORT_MARGIN;
    const rawLeft = preferRightAlign ? buttonBox.right - panelBox.width : buttonBox.left;
    const maxLeft = Math.max(VIEWPORT_MARGIN, vw - panelBox.width - VIEWPORT_MARGIN);
    const left = Math.round(Math.min(Math.max(rawLeft, VIEWPORT_MARGIN), maxLeft));

    setPlace((prev) => (prev === nextPlace ? prev : nextPlace));
    setCoords((prev) => (prev && prev.top === top && prev.left === left ? prev : { top, left }));
  }, [open, content, frame, preferPlacement]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!rootRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        setOpen(false);
      }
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

  const panel = (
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
      style={
        coords
          ? { top: `${coords.top}px`, left: `${coords.left}px`, visibility: "visible" }
          : { top: "0px", left: "0px", visibility: "hidden" }
      }
    >
      {typeof content === "string" ? <p>{content}</p> : content}
    </div>
  );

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
      {typeof document !== "undefined" ? createPortal(panel, document.body) : panel}
    </span>
  );
}
