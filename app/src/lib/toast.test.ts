import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast, toastError, toasts } from "./toast.svelte";

describe("toast store", () => {
  beforeEach(() => {
    toasts.length = 0;
    vi.useFakeTimers();
    return () => vi.useRealTimers();
  });

  it("push 后到时自动移除", () => {
    toast("hello");
    expect(toasts).toHaveLength(1);
    vi.advanceTimersByTime(4000);
    expect(toasts).toHaveLength(0);
  });

  it("多条独立计时", () => {
    toast("a", 1000);
    toast("b", 5000);
    vi.advanceTimersByTime(1000);
    expect(toasts.map((t) => t.message)).toEqual(["b"]);
  });

  it("可选第三参数记录 warning 类型且旧签名保持 info", () => {
    toast("warn", 1000, "warn");
    toast("normal", 1000);
    expect(toasts[0].kind).toBe("warn");
    expect(toasts[1].kind).toBe("info");
  });

  it("toastError 显式记录 warning 类型", () => {
    toastError("失败", 1000);
    expect(toasts[0].kind).toBe("warn");
  });
});
