import { useMemo, useState } from "react";
import { Cpu, X } from "lucide-react";
import { isReviewSession } from "../scene/reviewState";
import { classifyGpu, GPU_TIP_KEY, readGpuName, tipApplies, type GpuKind } from "./gpuDetect";

function dismissed(): boolean {
  try {
    return localStorage.getItem(GPU_TIP_KEY) === "dismissed";
  } catch {
    return false;
  }
}

/**
 * A small card on the main menu, shown once per browser until closed, when the
 * game is running on a built-in graphics chip (or with no GPU at all) on Windows.
 */
export function GpuTip({ active }: { active: boolean }) {
  const [closed, setClosed] = useState(dismissed);
  const kind = useMemo<GpuKind>(() => {
    if (typeof window === "undefined" || isReviewSession()) return "unknown";
    const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    const found = classifyGpu(readGpuName());
    return tipApplies(found, navigator.userAgent, coarse) ? found : "unknown";
  }, []);

  if (!active || closed || kind === "unknown" || kind === "dedicated") return null;

  const close = () => {
    setClosed(true);
    try {
      localStorage.setItem(GPU_TIP_KEY, "dismissed");
    } catch {
      /* private mode: the tip simply returns next visit */
    }
  };

  return (
    <aside
      role="note"
      className="mc-slate mc-rise pointer-events-auto absolute bottom-3 left-3 right-3 z-10 max-w-sm p-4 text-sm text-[#d9c9a6] sm:right-auto"
    >
      <button
        type="button"
        aria-label="Close the graphics tip"
        className="absolute right-2 top-2 rounded p-1 text-[#9c8b6c] hover:text-[#f4e3bd]"
        onClick={close}
      >
        <X size={14} />
      </button>
      <p className="mc-display mb-1 flex items-center gap-2 pr-6 text-xs tracking-[0.2em] text-[#e6cf9a]">
        <Cpu size={14} /> {kind === "software" ? "Graphics acceleration is off" : "Running on built-in graphics"}
      </p>
      {kind === "software" ? (
        <p className="leading-snug">
          Your browser is drawing the game without the graphics card, so it will be slow. Turn on
          {" "}<em>Use graphics acceleration when available</em> in the browser&apos;s settings and restart it.
        </p>
      ) : (
        <p className="leading-snug">
          If this computer also has an NVIDIA or AMD graphics card, the game runs far smoother on it:
          open Windows <em>Settings → System → Display → Graphics</em>, choose your browser, set it to
          {" "}<em>High performance</em>, then fully close and reopen the browser.
        </p>
      )}
    </aside>
  );
}
