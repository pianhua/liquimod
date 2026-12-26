import { render, screen } from "@testing-library/svelte";
import { describe, expect, it } from "vitest";
import InlineNotice from "./InlineNotice.svelte";

describe("InlineNotice", () => {
  it("渲染标题、说明与警告色调", () => {
    const { container } = render(InlineNotice, {
      props: { tone: "warn", title: "已同时启用 2 个 Mod", detail: "可能修改相同外观或材质" },
    });
    const notice = screen.getByRole("status");
    expect(notice).toHaveTextContent("已同时启用 2 个 Mod");
    expect(screen.getByText("可能修改相同外观或材质")).toBeTruthy();
    expect(container.querySelector(".lm-notice")).toHaveClass("lm-notice-warn");
  });

  it("危险信息使用 alert 角色", () => {
    render(InlineNotice, { props: { tone: "danger", title: "读取失败" } });
    expect(screen.getByRole("alert")).toHaveTextContent("读取失败");
  });
});
