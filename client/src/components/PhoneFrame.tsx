import { ReactNode, useEffect, useRef, useState } from "react";

// Logical screen size of the emulated device (a common Android phone).
const SCREEN_WIDTH = 360;
const SCREEN_HEIGHT = 780;
const BEZEL = 10;
const FRAME_WIDTH = SCREEN_WIDTH + BEZEL * 2;
const FRAME_HEIGHT = SCREEN_HEIGHT + BEZEL * 2;

/**
 * Android phone mockup that wraps the app preview iframe for mobile
 * (Expo) projects. Renders a fixed 360×780 logical screen and scales
 * the whole device down (never up) to fit its container.
 */
export function PhoneFrame({ children }: { children: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(1);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateScale = () => {
      const { width, height } = el.getBoundingClientRect();
      const next = Math.min(width / FRAME_WIDTH, height / FRAME_HEIGHT, 1);
      setScale(next > 0 ? next : 1);
    };

    updateScale();
    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={containerRef}
      className="flex h-full w-full items-center justify-center overflow-hidden"
      data-testid="phone-frame-container"
    >
      <div
        style={{
          width: FRAME_WIDTH,
          height: FRAME_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: "center center",
          flexShrink: 0,
        }}
      >
        {/* Device body */}
        <div
          className="relative h-full w-full rounded-[2.5rem] bg-zinc-900 shadow-2xl ring-1 ring-black/40"
          style={{ padding: BEZEL }}
        >
          {/* Side buttons */}
          <div className="absolute -right-[3px] top-28 h-16 w-[3px] rounded-r bg-zinc-700" />
          <div className="absolute -right-[3px] top-48 h-10 w-[3px] rounded-r bg-zinc-700" />

          {/* Screen */}
          <div className="relative h-full w-full overflow-hidden rounded-[2rem] bg-black">
            {/* Status bar */}
            <div className="absolute inset-x-0 top-0 z-10 flex h-7 items-center justify-between bg-black/90 px-5 text-[10px] font-medium text-white">
              <span>
                {new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })}
              </span>
              {/* Punch-hole camera */}
              <span className="absolute left-1/2 top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-zinc-800 ring-1 ring-zinc-700" />
              <span className="flex items-center gap-1">
                {/* signal */}
                <svg width="12" height="10" viewBox="0 0 12 10" fill="currentColor" aria-hidden>
                  <rect x="0" y="6" width="2" height="4" rx="0.5" />
                  <rect x="3.3" y="4" width="2" height="6" rx="0.5" />
                  <rect x="6.6" y="2" width="2" height="8" rx="0.5" />
                  <rect x="9.9" y="0" width="2" height="10" rx="0.5" />
                </svg>
                {/* battery */}
                <svg width="16" height="10" viewBox="0 0 16 10" fill="none" aria-hidden>
                  <rect x="0.5" y="0.5" width="13" height="9" rx="2" stroke="currentColor" />
                  <rect x="2" y="2" width="9" height="6" rx="1" fill="currentColor" />
                  <rect x="14.5" y="3" width="1.5" height="4" rx="0.75" fill="currentColor" />
                </svg>
              </span>
            </div>

            {/* App content (iframe) */}
            <div className="absolute inset-x-0 bottom-0 top-7">{children}</div>

            {/* Gesture bar */}
            <div className="pointer-events-none absolute inset-x-0 bottom-1 z-10 flex justify-center">
              <div className="h-1 w-24 rounded-full bg-white/60" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
