import { expect, it, vi } from "vitest";
import { DownloadQueue, OnlineStore } from "./store.svelte";
import type { Catalog, Download, Offer, OnlineClient } from "./client";

const scope = { game: "zzz" as const, library_root: "C:/one" };
const other = { ...scope, library_root: "C:/two" };
const file = (id: string): Offer => ({ id, bytes: 500, name: id + ".zip", sha256: "00".repeat(32), host: "example.org" });

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: string) => void;
  const promise = new Promise<T>((ok, fail) => { resolve = ok; reject = fail; });
  return { promise, resolve, reject };
}

function fake() {
  return {
    update: vi.fn<OnlineClient["update"]>(),
    catalog: vi.fn<OnlineClient["catalog"]>(),
    download: vi.fn<OnlineClient["download"]>(),
    verify: vi.fn<OnlineClient["verify"]>(),
    cancel: vi.fn<OnlineClient["cancel"]>().mockResolvedValue(),
  };
}

it("未明确读取目录前不联网，拒绝明文和含凭据的链接，切库使旧响应失效", async () => {
  const api = fake();
  const store = new OnlineStore(api);
  store.setScope(scope);
  for (const address of ["http://abc.example", "https://a:b@abc.example", "https://x.example:8080/"]) {
    store.address = address;
    await store.load();
    expect(store.catalogError).toContain("HTTPS");
  }
  expect(api.update).not.toHaveBeenCalled();
  expect(api.catalog).not.toHaveBeenCalled();
  const old = deferred<Catalog>();
  api.catalog.mockReturnValueOnce(old.promise);
  store.address = "https://abc.example/a.json";
  const request = store.load();
  store.setScope(other);
  old.resolve({ game: "zzz", host: "abc.example", title: "旧目录", items: [] });
  await request;
  expect(store.address).toBe("");
  expect(store.catalog).toBeUndefined();
  expect(store.reading).toBe(false);
});

it("下载串行且去重，取消排队项，失败时可重试且不会回退进度", async () => {
  const api = fake();
  const queue = new DownloadQueue(api, scope);
  const first = deferred<Download>();
  const result = { path: "verified.zip", cached: false };
  api.download.mockReturnValueOnce(first.promise).mockResolvedValue(result);
  for (const id of ["1", "1", "2", "3"]) queue.enqueue(file(id));
  expect(queue.count).toBe(3);
  const [one, two, three] = queue.jobs;
  const progress = api.download.mock.calls[0][2];
  progress(10);
  progress(7);
  expect(one.bytes).toBe(10);
  await queue.cancel(two);
  expect(api.cancel).not.toHaveBeenCalled();
  expect(api.download).toHaveBeenCalledTimes(1);
  first.reject("连接中断");
  await vi.waitFor(() => expect(three.phase).toBe("ready"));
  expect(one.phase).toBe("failed");
  expect(two.phase).toBe("cancelled");
  expect(api.download).toHaveBeenCalledTimes(2);
  queue.enqueue(file("1"));
  await vi.waitFor(() => expect(queue.find(file("1"))?.phase).toBe("ready"));
  progress(200);
  expect(one.bytes).toBe(10);
  expect(queue.count).toBe(0);
});

it("游戏切换取消未完成项，阻止过期的预览回调，更新包只能定位", async () => {
  const api = fake();
  const store = new OnlineStore(api);
  store.setScope(scope);
  const result = { path: "a.zip", cached: true };
  const delayed = deferred<Download>();
  api.download.mockResolvedValueOnce(result).mockResolvedValueOnce(result).mockReturnValueOnce(delayed.promise);
  store.updates.enqueue(file("app"));
  store.resources.enqueue(file("1"));
  await vi.waitFor(() => expect(store.resources.jobs[0].phase).toBe("ready"));
  expect(await store.updates.verify(store.updates.jobs[0], false)).toBeUndefined();
  expect(api.verify).not.toHaveBeenCalled();
  const filePath = deferred<string>();
  api.verify.mockReturnValue(filePath.promise);
  const pending = store.resources.verify(store.resources.jobs[0], false);
  store.resources.enqueue(file("2"));
  store.resources.enqueue(file("3"));
  store.setScope(other);
  filePath.resolve("stale.zip");
  delayed.resolve(result);
  expect(await pending).toBeUndefined();
  expect(store.resources.jobs).toEqual([]);
  expect(api.cancel).toHaveBeenCalledOnce();
  expect(api.cancel).toHaveBeenCalledWith("2");
  expect(api.download).toHaveBeenCalledTimes(3);
  expect(store.updates.jobs[0].phase).toBe("ready");
});
