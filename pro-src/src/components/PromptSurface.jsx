// Notification / reminder shell:
// - Rail (default for auto-notices): fixed left dock — no dimmer, no scroll lock
// - Phone legacy: bottom sheet (only when forceSheet)
// - Tablet/desktop floating card when forceFloat
import React, { useCallback, useEffect, useState } from "react";
import Sheet from "./Sheet.jsx";
import FloatingPanel from "./FloatingPanel.jsx";
import DismissSnoozePanel from "./DismissSnoozePanel.jsx";

const TABLET_MQ = "(min-width: 768px)";

function useTabletLayout() {
  const [wide, setWide] = useState(() => {
    if (typeof window === "undefined" || !window.matchMedia) return false;
    try {
      return window.matchMedia(TABLET_MQ).matches;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (typeof window === "undefined" || !window.matchMedia) return undefined;
    const mq = window.matchMedia(TABLET_MQ);
    const onChange = () => setWide(!!mq.matches);
    onChange();
    if (mq.addEventListener) mq.addEventListener("change", onChange);
    else mq.addListener(onChange);
    return () => {
      if (mq.removeEventListener) mq.removeEventListener("change", onChange);
      else mq.removeListener(onChange);
    };
  }, []);
  return wide;
}

/**
 * Non-blocking left dock — page stays usable underneath.
 * Does NOT register as a covering sheet and does NOT lock body scroll.
 */
function RailDock({ title, onClose, children, testId, urgent = false, wide = false }) {
  useEffect(() => {
    const h = (e) => e.key === "Escape" && onClose && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);

  const widthClass = wide
    ? "w-[min(100vw-1rem,28rem)]"
    : "w-[min(100vw-1rem,22rem)]";
  const shellClass = urgent
    ? "border-red-300/50 bg-red-50/95 shadow-red-200/40"
    : "border-slate-200 bg-white";
  const pulseClass = urgent ? " animate-insp-heartbeat" : "";

  return (
    <div
      className={
        "fixed z-[65] left-2 right-2 lg:right-auto lg:left-[calc(16rem+0.75rem)] top-[4.5rem] lg:top-20 " +
        "max-h-[min(78vh,36rem)] rounded-2xl shadow-2xl border flex flex-col pointer-events-auto " +
        widthClass +
        " " +
        shellClass +
        pulseClass
      }
      role="dialog"
      aria-modal="false"
      data-testid={testId || "prompt-rail-dock"}
      data-prompt-dock="rail"
    >
      <div
        className={
          "flex items-center gap-2 px-3 py-2.5 border-b shrink-0 " +
          (urgent ? "border-red-200/60 bg-red-500/10" : "border-slate-100")
        }
      >
        <h3 className="font-extrabold text-slate-900 text-sm flex-1 truncate">{title}</h3>
        <button
          type="button"
          aria-label="Close"
          className="w-7 h-7 rounded-full bg-slate-100/90 text-slate-500 font-bold text-xs shrink-0"
          onClick={onClose}
          data-testid={testId ? testId + "-close" : "prompt-rail-close"}
        >
          ✕
        </button>
      </div>
      <div className="overflow-y-auto lg-scroll-hidden px-4 py-3 pb-4" data-testid="sheet-body">
        {children}
      </div>
    </div>
  );
}

/**
 * @param {object} props
 * @param {string} props.title
 * @param {() => void} props.onClose
 * @param {React.ReactNode} props.children
 * @param {string} [props.testId]
 * @param {boolean} [props.urgent] — light translucent red + heartbeat (inspection)
 * @param {boolean} [props.wide] — force wider floating card
 * @param {"rail"|"auto"|"sheet"|"float"} [props.dock] — rail = non-blocking left dock (default)
 * @param {(minutes: number) => void} [props.onSnooze] — board-wide rule: when a
 *   prompt can come back later, ✕ opens the 5-min–5-hour picker instead of
 *   silently closing. Omit only for prompts that have nothing to return to.
 * @param {() => void} [props.onNeverRemind] — optional "don't remind me" escape
 * @param {string} [props.snoozeLead]
 */
export default function PromptSurface({
  title,
  onClose,
  children,
  testId,
  urgent = false,
  wide = false,
  dock = "rail",
  onSnooze,
  onNeverRemind,
  snoozeLead,
}) {
  const tablet = useTabletLayout();
  const [snoozing, setSnoozing] = useState(false);

  // ✕ (and Escape) asks "when should this come back?" rather than throwing away.
  const handleClose = useCallback(() => {
    if (!onSnooze) return onClose && onClose();
    setSnoozing((s) => {
      if (s) {
        // Already picking — force-close now (Levi 2026-09-08 lockout).
        Promise.resolve().then(() => onClose && onClose());
        return false;
      }
      return true;
    });
  }, [onSnooze, onClose]);

  const body =
    snoozing && onSnooze ? (
      <DismissSnoozePanel
        lead={snoozeLead}
        onSnooze={(minutes) => {
          setSnoozing(false);
          onSnooze(minutes);
        }}
        onCancel={() => setSnoozing(false)}
        onDismiss={
          onNeverRemind
            ? () => {
                setSnoozing(false);
                onNeverRemind();
              }
            : undefined
        }
      />
    ) : (
      children
    );

  const displayTitle = snoozing ? "Remind me later" : title;
  const displayUrgent = urgent && !snoozing;

  if (dock === "rail" || dock === "auto") {
    return (
      <RailDock
        title={displayTitle}
        onClose={handleClose}
        testId={testId}
        urgent={displayUrgent}
        wide={wide}
      >
        {body}
      </RailDock>
    );
  }

  if (dock === "float" || (dock === "legacy" && tablet)) {
    return (
      <FloatingPanel
        title={displayTitle}
        onClose={handleClose}
        testId={testId}
        minimizable
        urgent={displayUrgent}
        wide={wide}
      >
        {body}
      </FloatingPanel>
    );
  }

  if (tablet && dock !== "sheet") {
    return (
      <FloatingPanel
        title={displayTitle}
        onClose={handleClose}
        testId={testId}
        minimizable
        urgent={displayUrgent}
        wide={wide}
      >
        {body}
      </FloatingPanel>
    );
  }

  return (
    <Sheet
      title={displayTitle}
      onClose={handleClose}
      testId={testId}
      urgent={displayUrgent}
    >
      {body}
    </Sheet>
  );
}
