import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import ModCard from "./ModCard.svelte";
import type { ModDto } from "$lib/api";

function makeMod(overrides: Partial<ModDto> = {}): ModDto {
  return {
    id: 1,
    name: "外部外观",
    enabled: false,
    installed_at: new Date(2026, 7, 12).getTime() / 1000,
    thumb: null,
    size_bytes: 2048,
    file_count: 3,
    path: "C:/mock/external",
    category_id: 1,
    note: null,
    cover_image: null,
    storage_kind: "external",
    source_available: true,
    ...overrides,
  };
}

function setup(overrides: Partial<ModDto> = {}) {
  const props = {
    mod: makeMod(overrides),
    categories: [{ id: 1, name: "其他", ord: 1, kind: null, mod_count: 1 }],
    catLabel: "其他",
    ontoggle: vi.fn(),
    onrename: vi.fn(async () => true),
    onuninstall: vi.fn(async () => {}),
    onopen: vi.fn(),
    onmove: vi.fn(),
  };
  render(ModCard, { props });
  return props;
}

describe("ModCard", () => {
  it("外部源离线时显示离线徽标并禁用开关", async () => {
    const p = setup({ source_available: false });
    const badge = screen.getByText("离线");
    expect(badge.classList.contains("lm-badge")).toBe(true);
    expect(badge.classList.contains("lm-warning")).toBe(true);
    expect(badge.getAttribute("title")).toBe("外部源目录当前不可访问");
    expect(screen.getByText("其他")).toBeTruthy();

    const sw = screen.getByRole("switch");
    expect(sw.hasAttribute("disabled")).toBe(true);
    expect(sw.getAttribute("title")).toBe("外部源离线");
    expect(sw.getAttribute("aria-checked")).toBe("false");
    await fireEvent.click(sw);
    expect(p.ontoggle).not.toHaveBeenCalled();
  });

  it("外部源离线时卡片空格/Enter 不触发启停", async () => {
    const p = setup({ source_available: false });
    const card = screen.getByLabelText("外部外观");
    await fireEvent.keyDown(card, { key: " " });
    await fireEvent.keyDown(card, { key: "Enter" });
    expect(p.ontoggle).not.toHaveBeenCalled();
  });

  it("外部源在线时开关可用且不显示离线徽标", async () => {
    const p = setup({ source_available: true });
    expect(screen.queryByText("离线")).toBeNull();
    const sw = screen.getByRole("switch");
    expect(sw.hasAttribute("disabled")).toBe(false);
    await fireEvent.click(sw);
    expect(p.ontoggle).toHaveBeenCalledWith(true);

    const card = screen.getByLabelText("外部外观");
    await fireEvent.keyDown(card, { key: " " });
    expect(p.ontoggle).toHaveBeenCalledTimes(2);
  });

  it("仅外部 Mod 判定离线，托管 Mod 不受 source_available 影响", () => {
    setup({ storage_kind: "managed", source_available: false });
    expect(screen.queryByText("离线")).toBeNull();
    expect(screen.getByRole("switch").hasAttribute("disabled")).toBe(false);
  });
});
