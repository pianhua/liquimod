import { fireEvent, render, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type CategoryDto, type CharacterSummary, type WeaponSummary } from "$lib/api";
import { ImportBatch } from "$lib/importBatch.svelte";
import ImportReview from "./ImportReview.svelte";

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

afterEach(() => vi.restoreAllMocks());

async function openReview(game: "hsr" | "genshin" = "hsr", paths = ["C:/dl/Cool.zip"]) {
  vi.spyOn(api, "listImportDestinations").mockResolvedValue([]);
  vi.spyOn(api, "previewInstall").mockImplementation(async (_, path) => ({
    name: path.split("/").at(-1)!, folder: false, stamp: path, warnings: [], candidates: [],
  }));
  const batch = new ImportBatch({ game, library_root: "C:/Library" }, null);
  batch.append(paths);
  const onconfirm = vi.fn();
  const view = render(ImportReview, { props: {
    batch,
    characters: [
      { ...characters[0], display_name: "流萤", keys: ["liuying"] },
      { ...characters[0], internal_name: "Kafka", display_name: "卡芙卡" },
    ],
    weapons: game === "genshin"
      ? [...weapons, { ...weapons[0], internal_name: "others", display_name: "未归属武器 / 通用" }]
      : [],
    categories: game === "genshin" ? genshinCategories : categories,
    gameName: game, gameRunning: false, revision: 0, dragHover: false, autoEnable: false,
    onadd: vi.fn(), onclose: vi.fn(), onconfirm,
  } });
  await waitFor(() => expect(screen.getAllByText("未匹配")).toHaveLength(paths.length));
  return { ...view, onconfirm };
}

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const option = (name: RegExp) => screen.getByRole("option", { name });

describe("核对清单的安装目标", () => {
  it("星铁保留五个固定分类，选择前无法提交", async () => {
    const { onconfirm } = await openReview();
    expect(screen.getByRole("button", { name: "确认导入" })).toBeDisabled();
    await click(/Cool.zip 的安装目标/);
    for (const item of categories) expect(option(new RegExp("^" + item.name))).toBeVisible();
    await fireEvent.click(option(/^光锥/));
    await click("确认导入");
    expect(onconfirm).toHaveBeenCalledWith([expect.objectContaining({ target: "lightcone" })]);
  });

  it("支持角色名和拼音检索，空搜索结果时保留目标，Escape 清空搜索", async () => {
    const { onconfirm } = await openReview();
    await click(/Cool.zip 的安装目标/);
    await fireEvent.input(screen.getByRole("combobox"), { target: { value: "LIUY" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await fireEvent.click(option(/^流萤/));
    await click(/Cool.zip 的安装目标，流萤/);
    const search = screen.getByRole("combobox");
    await fireEvent.input(search, { target: { value: "其他名字" } });
    expect(screen.getByText("未找到匹配的目标")).toBeVisible();
    await fireEvent.keyDown(search, { key: "Escape" });
    expect(option(/^卡芙卡/)).toBeVisible();
    expect(option(/^流萤/)).toHaveAttribute("aria-selected", "true");
    await fireEvent.keyDown(search, { key: "Escape" });
    await click("确认导入");
    expect(onconfirm).toHaveBeenCalledWith([expect.objectContaining({ target: "Firefly" })]);
  });

  it("逐项选择相互独立，运行中保留两项选择并锁定提交", async () => {
    const { rerender, onconfirm } = await openReview("hsr", ["C:/A.zip", "C:/B.zip"]);
    await click(/A.zip 的安装目标/);
    await fireEvent.click(option(/^流萤/));
    const confirm = screen.getByRole("button", { name: "导入 2 项" });
    expect(confirm).toBeDisabled();
    await click(/B.zip 的安装目标/);
    await fireEvent.click(option(/^场景/));
    expect(confirm).toBeEnabled();
    await rerender({ gameRunning: true });
    expect(confirm).toBeDisabled();
    expect(screen.getByText("流萤")).toBeVisible();
    expect(screen.getByText("场景")).toBeVisible();
    await rerender({ gameRunning: false });
    await waitFor(() => expect(confirm).toBeEnabled());
    await fireEvent.click(confirm);
    expect(onconfirm).toHaveBeenCalledWith([
      expect.objectContaining({ path: "C:/A.zip", target: "Firefly" }),
      expect.objectContaining({ path: "C:/B.zip", target: "scene" }),
    ]);
  });

  it("武器可以按名称检索并指定单把武器", async () => {
    const { onconfirm } = await openReview("genshin");
    await click(/Cool.zip 的安装目标/);
    expect(option(/^「渔获」/)).toBeVisible();
    await fireEvent.input(screen.getByRole("combobox"), { target: { value: "护摩" } });
    expect(screen.getAllByRole("option")).toHaveLength(1);
    await fireEvent.click(option(/^护摩之杖/));
    await click("确认导入");
    expect(onconfirm).toHaveBeenCalledWith([expect.objectContaining({ target: "Staff of Homa" })]);
  });

  it("未归属武器只给出一个通用目标，并沿用 weapon 分类", async () => {
    const { onconfirm } = await openReview("genshin");
    await click(/Cool.zip 的安装目标/);
    await fireEvent.click(option(/^未归属武器/));
    await click("确认导入");
    expect(onconfirm).toHaveBeenCalledWith([expect.objectContaining({ target: "weapon" })]);
  });
});
