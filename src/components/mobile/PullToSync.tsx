import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";

const TOUCH_SLOP = 8;
const SYNC_DISTANCE = 48;
const MAX_PULL = 72;

export function PullToSync({ scrollRef, enabled, busy, onSync, lastError, children }: {
  scrollRef: RefObject<HTMLElement | null>;
  enabled: boolean;
  busy: boolean;
  onSync: () => Promise<void>;
  lastError: string;
  children: ReactNode;
}) {
  const regionRef = useRef<HTMLDivElement>(null);
  const syncing = useRef(false);
  const [distance, setDistance] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [requested, setRequested] = useState(false);

  useEffect(() => {
    const region = regionRef.current;
    const scroll = scrollRef.current;
    if (!region || !scroll || !enabled || busy) return;

    let finger: { id: number; x: number; y: number; pulling: boolean; distance: number } | null = null;
    const reset = () => {
      finger = null;
      setDistance(0);
    };

    const start = (event: TouchEvent) => {
      reset();
      if (syncing.current || event.touches.length !== 1 || scroll.scrollTop > 1
        || (event.target instanceof Element && event.target.closest(".ln-mobile-handle, input, select, textarea"))) return;

      const touch = event.touches[0];
      finger = { id: touch.identifier, x: touch.clientX, y: touch.clientY, pulling: false, distance: 0 };
    };

    const move = (event: TouchEvent) => {
      if (!finger) return;
      const touch = event.touches[0];
      if (event.touches.length !== 1 || touch.identifier !== finger.id || !event.cancelable || scroll.scrollTop > 1) {
        reset();
        return;
      }

      const dx = Math.abs(touch.clientX - finger.x);
      const dy = touch.clientY - finger.y;
      if (!finger.pulling) {
        if (Math.max(dx, Math.abs(dy)) < TOUCH_SLOP) return;
        // A gesture that starts by scrolling or swiping sideways stays native.
        if (dy <= dx) {
          reset();
          return;
        }
        finger.pulling = true;
      }

      event.preventDefault();
      finger.distance = Math.min(MAX_PULL, Math.max(0, dy / 2));
      setDistance(finger.distance);
    };

    const end = (event: TouchEvent) => {
      const shouldSync = finger !== null && event.touches.length === 0 && finger.distance >= SYNC_DISTANCE;
      reset();
      if (!shouldSync || syncing.current) return;

      syncing.current = true;
      setRequested(true);
      setRefreshing(true);
      void onSync().finally(() => {
        syncing.current = false;
        setRefreshing(false);
      });
    };

    region.addEventListener("touchstart", start, { passive: true });
    region.addEventListener("touchmove", move, { passive: false });
    region.addEventListener("touchend", end);
    region.addEventListener("touchcancel", reset);
    return () => {
      region.removeEventListener("touchstart", start);
      region.removeEventListener("touchmove", move);
      region.removeEventListener("touchend", end);
      region.removeEventListener("touchcancel", reset);
      reset();
    };
  }, [busy, enabled, onSync, scrollRef]);

  return <div ref={regionRef} className="ln-mobile-task-region">
    <div className={distance > 0 ? "ln-mobile-pull" : "ln-mobile-pull ln-mobile-pull-settled"}
      style={{ height: refreshing ? SYNC_DISTANCE : distance }} role="status">
      {(refreshing || distance > 0) && <>
        <span aria-hidden="true" className={refreshing ? "ln-mobile-pull-spinner" : undefined}>
          {refreshing ? "" : distance >= SYNC_DISTANCE ? "↑" : "↓"}
        </span>
        {refreshing ? "同步中…" : distance >= SYNC_DISTANCE ? "松开同步" : "下拉同步"}
      </>}
    </div>
    {enabled && requested && !refreshing && !busy && lastError && <p className="ln-mobile-danger" role="alert">同步失败：{lastError}</p>}
    {children}
  </div>;
}
