export type ToastKind = "info" | "warn";

export interface ToastItem {
  id: number;
  message: string;
  kind: ToastKind;
}

let nextId = 1;
export const toasts = $state<ToastItem[]>([]);
const timers = new Map<number, ReturnType<typeof setTimeout>>();

/** 展示一条 Toast；第三参数可选，默认为 info，传入 "warn" 时使用警告样式。 */
export function toast(message: string, durationMs = 4000, kind: ToastKind = "info"): void {
  const existing = toasts.find((item) => item.message === message);
  if (existing) {
    existing.kind = kind;
    const oldTimer = timers.get(existing.id);
    if (oldTimer) clearTimeout(oldTimer);
    const timer = setTimeout(() => {
      const i = toasts.findIndex((t) => t.id === existing.id);
      if (i >= 0) toasts.splice(i, 1);
      timers.delete(existing.id);
    }, durationMs);
    timers.set(existing.id, timer);
    return;
  }
  const id = nextId++;
  toasts.push({ id, message, kind });
  const timer = setTimeout(() => {
    const i = toasts.findIndex((t) => t.id === id);
    if (i >= 0) toasts.splice(i, 1);
    timers.delete(id);
  }, durationMs);
  timers.set(id, timer);
}

/** 展示一条警告或错误 Toast。 */
export function toastError(message: string, durationMs = 4000): void {
  toast(message, durationMs, "warn");
}
