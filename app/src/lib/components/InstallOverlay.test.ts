import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import InstallOverlay from "./InstallOverlay.svelte";
import { importProgress, type InstallJob } from "$lib/install.svelte";
import type { CategoryDto, CharacterSummary } from "$lib/api";

const characters: CharacterSummary[] = [
  { internal_name: "Firefly", display_name: "Firefly", image: "firefly.png", total: 1, enabled: 0 },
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

  it("汇总区区分已安装提醒和失败项，可展开重新核对", async () => {
    const saved = { ...importProgress };
    try {
      Object.assign(importProgress, { id: 3, total: 2, completed: 2, installed: 1, active: false });
      const onreview = vi.fn();
      const error = job({
        stage: "error", message: "来源已变更", batchId: 3,
        review: { context: { game: "hsr", library_root: "C:/Test" }, stamp: "test" },
      });
      const warning = job({ id: 2, stage: "done", batchId: 3, warnings: ["未解压嵌套文件"] });
      render(InstallOverlay, { props: baseProps({ jobs: [error, warning], onreview }) });
      expect(screen.getByText(/已导入 1 项 · 1 项需处理 · 1 项有提醒/)).toBeVisible();
      expect(screen.queryByText("来源已变更")).toBeNull();
      await fireEvent.click(screen.getByRole("button", { name: "查看明细" }));
      expect(screen.getByText("未解压嵌套文件")).toBeVisible();
      await fireEvent.click(screen.getByRole("button", { name: "重新核对" }));
      expect(onreview).toHaveBeenCalledWith(error);
    } finally {
      Object.assign(importProgress, saved);
    }
  });

  it("renders nothing when no jobs", () => {
    const { container } = render(
      InstallOverlay,
      { props: baseProps({ jobs: [] }) },
    );
    expect(container.querySelector(".install-overlay")).toBeNull();
  });
});
