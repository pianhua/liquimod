import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import InstallOverlay from "./InstallOverlay.svelte";
import type { InstallJob } from "$lib/install.svelte";
import type { CategoryDto, CharacterSummary, WeaponSummary } from "$lib/api";
import { api } from "$lib/api";

const characters: CharacterSummary[] = [
  { internal_name: "Firefly", display_name: "Firefly", image: "firefly.png", total: 1, enabled: 0 },
];

const genshinCategories: CategoryDto[] = [
  { id: 1, name: "武器", ord: 1, kind: "weapon", mod_count: 0 },
  { id: 2, name: "风之翼", ord: 2, kind: "glider", mod_count: 0 },
  { id: 3, name: "场景", ord: 3, kind: "scene", mod_count: 0 },
  { id: 4, name: "NPC", ord: 4, kind: "npc", mod_count: 0 },
  { id: 5, name: "其他", ord: 5, kind: "other", mod_count: 0 },
];

const weapons: WeaponSummary[] = [
  { internal_name: "The Catch", display_name: "「渔获」", image: "The_Catch.png", total: 0, enabled: 0, weapon_type: "Polearm", rarity: 4 },
  { internal_name: "Staff of Homa", display_name: "护摩之杖", image: "Staff_of_Homa.png", total: 0, enabled: 0, weapon_type: "Polearm", rarity: 5 },
  { internal_name: "Verdict", display_name: "裁断", image: "Verdict.webp", total: 0, enabled: 0, weapon_type: "Claymore", rarity: 5 },
];

const categories: CategoryDto[] = [
  { id: 1, name: "光锥", ord: 1, kind: "lightcone", mod_count: 0 },
  { id: 2, name: "立绘", ord: 2, kind: "portrait", mod_count: 0 },
  { id: 3, name: "场景", ord: 3, kind: "scene", mod_count: 0 },
  { id: 4, name: "NPC", ord: 4, kind: "npc", mod_count: 0 },
  { id: 5, name: "其他", ord: 5, kind: "other", mod_count: 0 },
];

function job(partial: Partial<InstallJob>): InstallJob {
  return {
    id: 1,
    fileName: "Cool.zip",
    path: "C:/dl/Cool.zip",
    stage: "installing",
    character: null,
    modId: null,
    message: null,
    warnings: [],
    busy: false,
    ...partial,
  };
}

const baseProps = (over: Record<string, unknown> = {}) => ({
  jobs: [job({})],
  characters,
  categories,
  onInstalled: vi.fn(),
  ...over,
});

describe("InstallOverlay", () => {
  it("shows installing stage", () => {
    render(InstallOverlay, { props: baseProps() });
    expect(screen.getByText("Cool.zip")).toBeTruthy();
    expect(screen.getByText(/正在安装/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "关闭" })).toBeTruthy();
  });

  it("shows done stage with character display name and undo", () => {
    render(
      InstallOverlay,
      { props: baseProps({ jobs: [job({ stage: "done", character: "Firefly", modId: 5 })] }) },
    );
    expect(screen.getByText(/已安装到 Firefly/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "撤销" })).toBeTruthy();
  });

  it("shows password input when needed and submits", async () => {
    render(
      InstallOverlay,
      { props: baseProps({ jobs: [job({ stage: "needs-password" })] }) },
    );
    const input = screen.getByPlaceholderText("压缩包密码");
    await fireEvent.input(input, { target: { value: "pw" } });
    await fireEvent.click(screen.getByRole("button", { name: "确认" }));
    expect(input).toBeTruthy();
  });

  it("shows error message with retry", () => {
    render(
      InstallOverlay,
      { props: baseProps({ jobs: [job({ stage: "error", message: "已存在同名 Mod：Cool" })] }) },
    );
    expect(screen.getByText("已存在同名 Mod：Cool")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试" })).toBeTruthy();
  });

  it("shows retry undo button when undo failed", () => {
    render(InstallOverlay, {
      props: baseProps({
        jobs: [job({ stage: "error", message: "撤销安装失败：deploy busy", undoFailed: true })],
      }),
    });
    expect(screen.getByText("撤销安装失败：deploy busy")).toBeTruthy();
    expect(screen.getByRole("button", { name: "重试撤销" })).toBeTruthy();
  });

  it("pick-category stage shows the five fixed types", () => {
    render(
      InstallOverlay,
      { props: baseProps({ jobs: [job({ stage: "pick-category" })] }) },
    );
    expect(screen.getByText("角色")).toBeTruthy();
    expect(screen.getByText("光锥")).toBeTruthy();
    expect(screen.getByText("立绘")).toBeTruthy();
    expect(screen.getByText("场景")).toBeTruthy();
    expect(screen.getByText("NPC")).toBeTruthy();
    expect(screen.getByText("其他")).toBeTruthy();
    expect(screen.getByRole("button", { name: "安装" })).toBeTruthy();
  });

  it("weapon scope lists searchable weapons and installs to picked weapon", async () => {
    const installSpy = vi.spyOn(api, "installMod").mockResolvedValue({
      status: "installed",
      mod_id: 42,
      name: "Homa",
      character: "Staff of Homa",
      warnings: [],
    });
    const j = job({ stage: "pick-category" });
    render(InstallOverlay, {
      props: baseProps({ jobs: [j], characters, categories: genshinCategories, weapons }),
    });
    await fireEvent.click(screen.getByRole("button", { name: "武器" }));
    expect(screen.getByRole("button", { name: "未归属武器 / 通用" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "护摩之杖" })).toBeTruthy();
    const search = screen.getByPlaceholderText("搜索武器…");
    await fireEvent.input(search, { target: { value: "护摩" } });
    expect(screen.queryByRole("button", { name: "「渔获」" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "护摩之杖" }));
    await fireEvent.click(screen.getByRole("button", { name: "安装" }));
    await vi.waitFor(() => expect(installSpy).toHaveBeenCalledWith("C:/dl/Cool.zip", "Staff of Homa", null));
    expect(j.character).toBe("Staff of Homa");
    installSpy.mockRestore();
  });

  it("weapon scope without picked weapon installs to unassigned weapon category", async () => {
    const installSpy = vi.spyOn(api, "installMod").mockResolvedValue({
      status: "installed",
      mod_id: 43,
      name: "Unknown",
      character: "weapon",
      warnings: [],
    });
    const j = job({ stage: "pick-category" });
    render(InstallOverlay, {
      props: baseProps({ jobs: [j], characters, categories: genshinCategories, weapons }),
    });
    await fireEvent.click(screen.getByRole("button", { name: "武器" }));
    expect(screen.getByRole("button", { name: "未归属武器 / 通用" }).getAttribute("aria-pressed")).toBe("true");
    await fireEvent.click(screen.getByRole("button", { name: "安装" }));
    await vi.waitFor(() => expect(installSpy).toHaveBeenCalledWith("C:/dl/Cool.zip", "weapon", null));
    expect(j.character).toBe("weapon");
    installSpy.mockRestore();
  });

  it("renders nothing when no jobs", () => {
    const { container } = render(
      InstallOverlay,
      { props: baseProps({ jobs: [] }) },
    );
    expect(container.querySelector(".install-overlay")).toBeNull();
  });
});
