import { afterEach, describe, expect, it, vi } from "vitest";
import { api, type ModTag } from "./api";
import { TagStore } from "./tagStore.svelte";

const hsr = { game: "hsr", library_root: "C:/test/Library" } as const;
const other = { game: "genshin", library_root: "D:/test/Library" } as const;
const oldTag = { id: 1, name: "旧标签", mod_ids: [1] };
const newTag = { ...oldTag, name: "新标签" };
const target = { id: 1, name: "测试", installed_at: 150 };

function pending() {
  let resolve!: (tags: ModTag[]) => void;
  const promise = new Promise<ModTag[]>((accept) => { resolve = accept; });
  return { promise, resolve };
}

afterEach(() => vi.restoreAllMocks());

describe("标签的仓库范围与异步更新", () => {
  it("跨游戏或仓库切换时立即清空选择并丢弃旧响应", async () => {
    const store = new TagStore();
    const read = pending();
    vi.spyOn(api, "listTags").mockReturnValueOnce(read.promise).mockResolvedValueOnce([newTag]).mockResolvedValueOnce([]);
    const first = store.sync(hsr);
    store.openEdit([target]);
    await store.sync(other);
    expect(store.dialog).toBeNull();
    read.resolve([oldTag]);
    await first;
    expect(store.byMod.get(1)).toEqual([newTag]);
    const next = store.sync({ ...other, library_root: hsr.library_root });
    expect(store.tags).toEqual([]);
    expect(store.ready).toBe(false);
    await next;
    expect(store.ready).toBe(true);
  });

  it("保存覆盖旧读取，保存期间多次刷新只补读一次", async () => {
    const store = new TagStore();
    const read = pending();
    const write = pending();
    const list = vi.spyOn(api, "listTags").mockResolvedValueOnce([oldTag]).mockReturnValueOnce(read.promise)
      .mockResolvedValueOnce([newTag, { id: 3, name: "补读", mod_ids: [] }]);
    const edit = vi.spyOn(api, "editTags").mockReturnValueOnce(write.promise);
    await store.sync(hsr);
    const second = store.reload();
    const saving = store.save({ kind: "rename", before: oldTag.name, name: newTag.name, id: 1 });
    await store.reload();
    await store.sync({ ...hsr });
    expect(await store.save({ kind: "create", name: "重复提交" })).toBe(false);
    expect(edit).toHaveBeenCalledTimes(1);
    expect(list).toHaveBeenCalledTimes(2);
    write.resolve([newTag]);
    expect(await saving).toBe(true);
    read.resolve([oldTag]);
    await second;
    expect(store.tags.map((tag) => tag.name)).toEqual(["新标签", "补读"]);
    expect(list).toHaveBeenCalledTimes(3);
    expect(store.saving).toBe(false);
  });

  it("切换后旧保存的返回值不能覆盖新标签或关闭新窗口", async () => {
    const store = new TagStore();
    const write = pending();
    vi.spyOn(api, "listTags").mockResolvedValueOnce([]).mockResolvedValueOnce([newTag]);
    vi.spyOn(api, "editTags").mockReturnValueOnce(write.promise);
    await store.sync(hsr);
    const saving = store.save({ kind: "create", name: oldTag.name });
    await store.sync(other);
    store.openEdit([target]);
    write.resolve([oldTag]);
    expect(await saving).toBe(false);
    expect(store.dialog?.mode).toBe("edit");
    expect(store.tags).toEqual([newTag]);
  });

  it("刷新失败保留快照并停止编辑，恢复后再提交", async () => {
    const store = new TagStore();
    vi.spyOn(api, "listTags").mockResolvedValueOnce([oldTag]).mockRejectedValueOnce("读取失败").mockResolvedValueOnce([newTag]);
    const edit = vi.spyOn(api, "editTags").mockResolvedValueOnce([newTag]);
    await store.sync(hsr);
    await store.reload();
    expect(store.error).toBe("读取失败");
    expect(store.tags).toEqual([oldTag]);
    expect(await store.save({ kind: "create", name: "不会执行" })).toBe(false);
    expect(edit).not.toHaveBeenCalled();
    await store.reload();
    expect(store.ready).toBe(true);
    expect(store.error).toBe("");
    expect(store.tags).toEqual([newTag]);
  });
});
