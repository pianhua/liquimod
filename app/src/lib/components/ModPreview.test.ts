import { fireEvent, render, screen } from "@testing-library/svelte";
import { expect, it, vi } from "vitest";
import ModPreview from "./ModPreview.svelte";

it("封面损坏后不提供无效的放大操作，更新封面可恢复", async () => {
  const onzoom = vi.fn();
  const { rerender } = render(ModPreview, {
    props: { thumb: "broken.png", external: false, name: "春日外观", onzoom },
  });
  await fireEvent.error(screen.getByAltText("春日外观"));
  expect(screen.getByText("暂无预览图")).toBeInTheDocument();
  expect(screen.queryByRole("button", { name: "放大预览" })).toBeNull();
  await rerender({ thumb: "updated.png" });
  expect(screen.getByAltText("春日外观")).toHaveAttribute("src", "updated.png");
  await fireEvent.click(screen.getByRole("button", { name: "放大预览" }));
  expect(onzoom).toHaveBeenCalledOnce();
});
