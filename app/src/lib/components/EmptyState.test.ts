import { render, screen } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import EmptyState from "./EmptyState.svelte";

describe("EmptyState", () => {
  it("默认使用小涟并显示标题与说明", () => {
    const { container } = render(EmptyState, {
      props: { title: "还没有 Mod", description: "拖入压缩包，或选择导入方式。" },
    });
    expect(screen.getByText("还没有 Mod")).toBeTruthy();
    expect(screen.getByText("拖入压缩包，或选择导入方式。")).toBeTruthy();
    const img = container.querySelector("img.lm-lian") as HTMLImageElement;
    expect(img.getAttribute("alt")).toBe("");
  });

  it("无匹配时使用 lookup 姿势", () => {
    const { container } = render(EmptyState, {
      props: { title: "没有匹配的角色", variant: "lookup" },
    });
    const img = container.querySelector("img.lm-lian") as HTMLImageElement;
    expect(img.getAttribute("src")).toContain("lookup");
  });
});
