import { useEffect, useRef, useState, type PointerEvent } from "react";

export function useDialogDrag<T extends HTMLElement>(enabled = true) {
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const drag = useRef<{ id: number; x: number; y: number; left: number; top: number; right: number; bottom: number; offset: typeof offset } | null>(null);

  useEffect(() => {
    const reset = () => {
      drag.current = null;
      setOffset({ x: 0, y: 0 });
    };
    window.addEventListener("resize", reset);
    return () => window.removeEventListener("resize", reset);
  }, []);

  function onPointerDown(event: PointerEvent<T>) {
    const target = event.target;
    if (!enabled || event.button !== 0 || !event.isPrimary || !(target instanceof Element)) return;
    if (!event.currentTarget.contains(target)) return;
    if (!target.closest("[data-dialog-drag-handle]") || target.closest("button,input,textarea,select,a,[role=button]")) return;
    const { left, top, right, bottom } = event.currentTarget.getBoundingClientRect();
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left, top, right, bottom, offset };
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  }

  function onPointerMove(event: PointerEvent<T>) {
    const start = drag.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = Math.max(12 - start.left, Math.min(window.innerWidth - 12 - start.right, event.clientX - start.x));
    const dy = Math.max(12 - start.top, Math.min(window.innerHeight - 12 - start.bottom, event.clientY - start.y));
    setOffset({ x: start.offset.x + dx, y: start.offset.y + dy });
  }

  function finishDrag(event: PointerEvent<T>) {
    if (drag.current?.id === event.pointerId) drag.current = null;
  }

  return {
    translate: enabled && (offset.x || offset.y) ? `${offset.x}px ${offset.y}px` : undefined,
    onPointerDown,
    onPointerMove,
    onPointerUp: finishDrag,
    onPointerCancel: finishDrag,
    onLostPointerCapture: finishDrag,
  };
}
