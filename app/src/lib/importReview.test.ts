import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type ImportPreview } from "$lib/api";
import { ImportBatch } from "./importBatch.svelte";
import { destinationKey, importTargets, newImportRow, reviewRows } from "./importReview";

const context = { game: "hsr", library_root: "C:/Library" } as const;
const targets = importTargets(
  [
    { internal_name: "Kafka", display_name: "卡芙卡", total: 1, enabled: 0, image: null },
    { internal_name: "Firefly", display_name: "流萤", total: 0, enabled: 0, image: null, keys: ["liuying"] },
  ],
  [
    { internal_name: "Staff of Homa", display_name: "护摩之杖", total: 0, enabled: 0, image: null, weapon_type: "Polearm", rarity: 5 },
    { internal_name: "others", display_name: "通用", total: 0, enabled: 0, image: null, weapon_type: null, rarity: null },
  ],
  [
    { id: 1, name: "武器", ord: 1, kind: "weapon", mod_count: 0 },
    { id: 2, name: "自定义", ord: 2, kind: null, mod_count: 0 },
    { id: 3, name: "其他", ord: 3, kind: "other", mod_count: 0 },
  ],
);

function sample(name: string, ...candidates: string[]): ImportPreview {
  return {
    name, folder: false, stamp: "sample", warnings: [],
    candidates: candidates.map((target) => ({ target, keyword: target, source: "ini" })),
  };
}

function ready(preview: ImportPreview) {
  return { ...newImportRow(preview.name), stage: "ready" as const, preview };
}

afterEach(() => vi.restoreAllMocks());

describe("导入清单", () => {
  it("保留唯一命中和来源，不把未知或多个候选误当成确定目标", () => {
    const [one, multi, unknown, unavailable] = reviewRows([
      ready(sample("1", "Kafka")), ready(sample("2", "Kafka", "Firefly")),
      ready(sample("3")), ready(sample("4", "Missing")),
    ], targets, null, new Set());
    expect(one.target?.label).toBe("卡芙卡");
    expect(one.detail).toBe("INI 配置 · Kafka");
    expect(multi.detail).toBe("卡芙卡、流萤");
    expect(multi.issue).toBe("多个匹配");
    expect(unknown.issue).toBe("未匹配");
    expect(unavailable.ready).toBe(false);
    expect(targets.get("Firefly")?.search).toContain("liuying");
    expect(targets.has("others")).toBe(false);
    expect(targets.has("自定义")).toBe(false);
  });

  it("无匹配时沿用当前目标，出现矛盾时要求确认，通用武器可细分", () => {
    const [contextual, mismatch] = reviewRows([
      ready(sample("1")), ready(sample("2", "Firefly")),
    ], targets, "Kafka", new Set());
    expect(contextual.target?.id).toBe("Kafka");
    expect(mismatch.issue).toBe("目标不符");
    expect(mismatch.ready).toBe(false);
    const [weapon] = reviewRows([ready(sample("3", "Staff of Homa"))], targets, "weapon", new Set());
    expect(weapon.target?.id).toBe("Staff of Homa");
    expect(weapon.ready).toBe(true);
  });

  it("以目标与名称共同判重，更换目标或取消选择后重新计算", () => {
    const a = ready(sample("Summer", "Kafka"));
    const b = ready(sample("summer", "Kafka"));
    const occupied = new Set([destinationKey("FIREFLY", "SUMMER")]);
    const review = () => reviewRows([a, b], targets, null, occupied);
    expect(review().map((i) => i.issue)).toEqual(["批内重名", "批内重名"]);
    b.selected = false;
    expect(review()[0].ready).toBe(true);
    b.selected = true;
    b.manual = "Firefly";
    expect(review().map((i) => i.issue)).toEqual(["", "库内重名"]);
    b.manual = "other";
    expect(review().every((i) => i.ready)).toBe(true);
  });

  it("同名来源保留各自的父路径，方便区分同名但不同位置的文件", () => {
    const a = { ...ready(sample("Summer", "Kafka")), fileName: "Summer.zip", path: "C:/A/Summer.zip" };
    const b = { ...a, path: "C:\\B\\Summer.zip" };
    expect(reviewRows([a, b], targets, null, new Set()).map((row) => row.parent)).toEqual(["C:/A", "C:/B"]);
    expect(reviewRows([a], targets, null, new Set())[0].parent).toBe("");
  });

  it("合并重复路径，按顺序分析，输入密码后可重试且仅提交勾选项", async () => {
    const batch = new ImportBatch(context, null);
    vi.spyOn(api, "listImportDestinations").mockResolvedValue([]);
    const preview = vi.spyOn(api, "previewInstall")
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce("损坏")
      .mockResolvedValueOnce(sample("A", "Kafka"));
    batch.append(["C:/A.zip", "c:\\a.zip", "C:/B.7z"]);
    expect(batch.rows).toHaveLength(2);
    expect(batch.notice).toContain("重复");
    await batch.refresh(false);
    await vi.waitFor(() => expect(batch.rows[1].stage).toBe("error"));
    expect(batch.rows[0].stage).toBe("locked");
    const review = () => reviewRows(batch.rows, targets, null, batch.occupied);
    batch.retry(batch.rows[0], "test");
    await vi.waitFor(() => expect(batch.rows[0].stage).toBe("ready"));
    expect(preview).toHaveBeenLastCalledWith(context, "C:/A.zip", "test");
    expect(batch.take(review())).toEqual([]);
    batch.rows[1].selected = false;
    expect(batch.take(review())).toEqual([{ path: "C:/A.zip", target: "Kafka", stamp: "sample", password: "test" }]);
    await batch.refresh(true);
    expect(batch.take(review())).toEqual([]);
    batch.dispose();
    expect(batch.take(review())).toEqual([]);
  });

  it("过期重名响应不能覆盖更新的索引，核对失败时禁止提交", async () => {
    const batch = new ImportBatch(context, null);
    let resolve!: (value: [string, string][]) => void;
    vi.spyOn(api, "listImportDestinations")
      .mockImplementationOnce(() => new Promise((r) => (resolve = r)))
      .mockResolvedValueOnce([["Kafka", "A"]])
      .mockRejectedValueOnce("不能读取仓库");
    batch.rows.push(ready(sample("A", "Kafka")));
    const first = batch.refresh(false);
    await batch.refresh(false);
    resolve([]);
    await first;
    expect(batch.occupied.has(destinationKey("Kafka", "A"))).toBe(true);
    await batch.refresh(false);
    expect(batch.checkError).toBe("不能读取仓库");
    expect(batch.take(reviewRows(batch.rows, targets, null, new Set()))).toEqual([]);
  });

  it("分析途中仓库检查失败时暂停后续项目，重新核对成功后接着分析", async () => {
    const batch = new ImportBatch(context, null);
    let complete!: (value: ImportPreview) => void;
    vi.spyOn(api, "listImportDestinations")
      .mockResolvedValueOnce([]).mockRejectedValueOnce("仓库离线").mockResolvedValueOnce([]);
    const preview = vi.spyOn(api, "previewInstall")
      .mockImplementationOnce(() => new Promise((r) => (complete = r)))
      .mockResolvedValueOnce(sample("B", "Kafka"));
    batch.append(["A.zip", "B.zip"]);
    await batch.refresh(false);
    await batch.refresh(false);
    complete(sample("A", "Kafka"));
    await vi.waitFor(() => expect(batch.rows[0].stage).toBe("ready"));
    expect(batch.rows[1].stage).toBe("waiting");
    expect(preview).toHaveBeenCalledOnce();
    await batch.refresh(false);
    await vi.waitFor(() => expect(batch.rows[1].stage).toBe("ready"));
    expect(preview).toHaveBeenCalledTimes(2);
  });

  it("取消后忽略异步回包且不再分析剩余路径", async () => {
    const batch = new ImportBatch(context, null);
    let complete!: (value: ImportPreview) => void;
    vi.spyOn(api, "listImportDestinations").mockResolvedValue([]);
    const preview = vi.spyOn(api, "previewInstall")
      .mockImplementation(() => new Promise((r) => (complete = r)));
    batch.append(["A.zip", "B.zip"]);
    await batch.refresh(false);
    expect(preview).toHaveBeenCalledOnce();
    batch.dispose();
    complete(sample("A", "Kafka"));
    await Promise.resolve();
    expect(preview).toHaveBeenCalledOnce();
    expect(batch.rows[0].preview).toBeNull();
  });
});
