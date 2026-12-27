import { api } from "$lib/api";
import { toastError } from "$lib/toast.svelte";

export type InstallStage = "installing" | "needs-password" | "done" | "error" | "pick-category";

/** 安装上下文：目标角色/武器内部名 或 固定分类 kind（npc/lightcone/portrait/scene/other/weapon/glider）。 */
export type InstallTarget = string | null;

export interface InstallJob {
  id: number;
  fileName: string;
  path: string;
  stage: InstallStage;
  /** 安装目标：角色内部名 或 固定分类 kind；安装后为后端返回的 character。 */
  character: string | null;
  modId: number | null;
  message: string | null;
  warnings: string[];
  busy: boolean;
  /** 撤销安装失败：保留任务条目并允许重试撤销 */
  undoFailed?: boolean;
}

let nextId = 1;

export const installJobs = $state<InstallJob[]>([]);

/** target 非空直接装；null 则进「选分类」阶段，选完再装。 */
export function enqueueInstalls(
  paths: string[],
  target: InstallTarget,
  onInstalled: () => void,
): void {
  for (const path of paths) {
    const job: InstallJob = {
      id: nextId++,
      fileName: path.split(/[\\/]/).pop() ?? path,
      path,
      stage: target ? "installing" : "pick-category",
      character: target,
      modId: null,
      message: null,
      warnings: [],
      busy: false,
    };
    installJobs.push(job);
    if (target) void runInstall(installJobs[installJobs.length - 1], null, onInstalled);
  }
}

/** 分类弹窗选定后开始安装：target 为角色内部名或固定分类 kind。 */
export function startInstallWithCategory(
  job: InstallJob,
  target: string,
  onInstalled: () => void,
): void {
  job.character = target;
  void runInstall(job, null, onInstalled);
}

async function runInstall(
  job: InstallJob,
  password: string | null,
  onInstalled: () => void,
): Promise<void> {
  if (job.busy) return;
  job.busy = true;
  job.stage = "installing";
  job.message = null;
  job.undoFailed = false;
  try {
    const result = await api.installMod(job.path, job.character, password);
    if (result.status === "needs_password") {
      job.stage = "needs-password";
      return;
    }
    job.stage = "done";
    job.character = result.character;
    job.modId = result.mod_id;
    job.warnings = result.warnings;
    onInstalled();
  } catch (e) {
    job.stage = "error";
    job.message = e instanceof Error ? e.message : String(e);
  } finally {
    job.busy = false;
  }
}

export async function submitInstallPassword(
  job: InstallJob,
  password: string,
  onInstalled: () => void,
): Promise<void> {
  await runInstall(job, password, onInstalled);
}

export function retryInstall(job: InstallJob, onInstalled: () => void): void {
  void runInstall(job, null, onInstalled);
}

export async function undoInstall(
  job: InstallJob,
  onInstalled: () => void,
): Promise<void> {
  if (job.busy) return;
  if (job.modId == null) {
    job.undoFailed = false;
    dismissInstall(job);
    onInstalled();
    return;
  }
  job.busy = true;
  try {
    await api.uninstallMod(job.modId);
    job.undoFailed = false;
    dismissInstall(job);
    onInstalled();
  } catch (e) {
    job.undoFailed = true;
    job.stage = "error";
    job.message = `撤销安装失败：${e instanceof Error ? e.message : String(e)}`;
    toastError(job.message);
  } finally {
    job.busy = false;
  }
}

export function dismissInstall(job: InstallJob): void {
  const i = installJobs.indexOf(job);
  if (i >= 0) installJobs.splice(i, 1);
}
