import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import TitleBar from "./TitleBar.svelte";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

describe("TitleBar", () => {
  it("呈现标志、历史、搜索、主题与窗口按钮", () => {
    const { container } = render(TitleBar, { props: { query: "" } });
    expect(screen.getByRole("button", { name: "关于 LiquiMod" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "收起侧栏" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "后退" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "前进" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "切换明暗主题" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "最小化" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "最大化" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
    expect(container.querySelector(".lm-bar")).toHaveAttribute("data-tauri-drag-region", "deep");
    expect(container.querySelector(".lm-right")).toHaveAttribute("data-tauri-drag-region", "false");
    expect(container.querySelector(".lm-search")).toHaveAttribute("data-tauri-drag-region", "false");
    expect(container.querySelector(".lm-search kbd")).toHaveTextContent("Ctrl F");
  });

  it("搜索沿用 input[type=search] 并可清空", async () => {
    const { container } = render(TitleBar, { props: { query: "流萤" } });
    const input = container.querySelector('input[type="search"]') as HTMLInputElement;
    expect(input).toBeTruthy();
    expect(input.value).toBe("流萤");
    await fireEvent.click(screen.getByRole("button", { name: "清空搜索" }));
    expect(input.value).toBe("");
  });

  it("无历史时后退前进按钮禁用", () => {
    render(TitleBar, { props: { query: "" } });
    expect((screen.getByRole("button", { name: "后退" }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "前进" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("有历史时触发后退与前进", async () => {
    const onback = vi.fn();
    const onforward = vi.fn();
    render(TitleBar, { props: { query: "", canBack: true, canForward: true, onback, onforward } });
    await fireEvent.click(screen.getByRole("button", { name: "后退" }));
    await fireEvent.click(screen.getByRole("button", { name: "前进" }));
    expect(onback).toHaveBeenCalledTimes(1);
    expect(onforward).toHaveBeenCalledTimes(1);
  });

  it("游戏运行中显示手动热重载按钮", async () => {
    const onreload = vi.fn();
    render(TitleBar, { props: { query: "", gameRunning: true, onreload } });
    await fireEvent.click(screen.getByRole("button", { name: "手动热重载 F10" }));
    expect(onreload).toHaveBeenCalledTimes(1);
  });

  it("点击标志触发关于", async () => {
    const onabout = vi.fn();
    render(TitleBar, { props: { query: "", onabout } });
    await fireEvent.click(screen.getByRole("button", { name: "关于 LiquiMod" }));
    expect(onabout).toHaveBeenCalledTimes(1);
  });

  it("浅色与深色主题使用不同的组合标", () => {
    const dark = render(TitleBar, { props: { query: "", theme: "dark" } });
    const darkSrc = dark.container.querySelector(".lm-brandButton img")!.getAttribute("src");
    dark.unmount();
    const light = render(TitleBar, { props: { query: "", theme: "light" } });
    const lightSrc = light.container.querySelector(".lm-brandButton img")!.getAttribute("src");
    expect(darkSrc).toBeTruthy();
    expect(lightSrc).toBeTruthy();
    expect(lightSrc).not.toBe(darkSrc);
  });
});
