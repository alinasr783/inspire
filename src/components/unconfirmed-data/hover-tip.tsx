"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * تلميح واحد مشترك للجدول بالكامل عبر event delegation على العناصر ذات data-tip.
 * بديل خفيف لوضع مكوّن Tooltip (Root + Trigger + Positioner) داخل كل خلية —
 * مع آلاف الخلايا كان ذلك يضاعف وقت الرسم والذاكرة بشكل كبير.
 */
export function HoverTip({ containerRef, delay = 350 }: { containerRef: React.RefObject<HTMLElement | null>; delay?: number }) {
  const [tip, setTip] = useState<{ text: string; x: number; y: number; below: boolean } | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const currentRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;

    const clear = () => {
      if (timerRef.current) { clearTimeout(timerRef.current); timerRef.current = null; }
    };

    const onOver = (e: MouseEvent) => {
      const el = (e.target as HTMLElement | null)?.closest?.("[data-tip]") as HTMLElement | null;
      if (el === currentRef.current) return;
      currentRef.current = el;
      clear();
      setTip(null);
      if (!el || !root.contains(el)) return;
      timerRef.current = setTimeout(() => {
        const text = el.getAttribute("data-tip");
        if (!text || !el.isConnected) return;
        const r = el.getBoundingClientRect();
        const below = r.top < 80;
        setTip({ text, x: r.left, y: below ? r.bottom + 6 : r.top - 6, below });
      }, delay);
    };

    const onLeave = () => {
      currentRef.current = null;
      clear();
      setTip(null);
    };

    const onScroll = () => { if (currentRef.current) onLeave(); };

    root.addEventListener("mouseover", onOver);
    root.addEventListener("mouseleave", onLeave);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      clear();
      root.removeEventListener("mouseover", onOver);
      root.removeEventListener("mouseleave", onLeave);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [containerRef, delay]);

  if (!tip || typeof document === "undefined") return null;
  return createPortal(
    <div
      role="tooltip"
      className="pointer-events-none fixed z-[9999] max-w-sm whitespace-pre-wrap break-words rounded-md bg-foreground px-3 py-1.5 text-xs text-background shadow-md"
      style={{
        left: Math.max(8, Math.min(tip.x, (typeof window !== "undefined" ? window.innerWidth : 1000) - 392)),
        top: tip.y,
        transform: tip.below ? undefined : "translateY(-100%)",
      }}
    >
      {tip.text}
    </div>,
    document.body
  );
}
