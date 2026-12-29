import { api, type ImportContext, type InstallReview, type RemoveTarget } from "$lib/api";
import { toastError } from "$lib/toast.svelte";

export type InstallStage = "installing" | "needs-password" | "done" | "error";

export interface InstallJob {
  id: number;
  fileName: string;
  path: string;
  stage: InstallStage;
  /** 安装目标：角色内部名 或 固定分类 kind；安装后为后端返回的 character。 */
  character: string | null;
  modId: number | null;
  target?: RemoveTarget;
  message: string | null;
  warnings: string[];
  busy: boolean;
  /** 撤销安装失败：保留任务条目并允许重试撤销 */
  undoFailed?: boolean;
  review?: InstallReview;
  batchId?: number;
}

let nextId = 1;

export const installJobs = $state<InstallJob[]>([]);

export interface ReviewedInstall {
  path: string;
  target: string;
  stamp: string;
  password: string | null;
}

export const importProgress = $state({ id: 0, active: false, total: 0, completed: 0, installed: 0, stop: false });

/** 只让一个压缩包在途，避免大量临时文件和重复刷新。密码不进全局任务列表。 */
export async function installReviewed(
  entries: ReviewedInstall[],
  context: ImportContext,
  isCurrent: () => boolean,
  onInstalled: () => void,
): Promise<void> {
  if (!entries.length || importProgress.active) return;
  // 下一批启动时收起上一批普通成功提示，保留未解决项和警告。
  for (let i = installJobs.length - 1; i >= 0; i--) {
    const job = installJobs[i];
    if (job.batchId && job.stage === "done" && !job.busy && !job.warnings.length) installJobs.splice(i, 1);
  }
  const batchId = ++importProgress.id;
  Object.assign(importProgress, { active: true, total: entries.length, completed: 0, installed: 0, stop: false });
  try {
    for (const entry of entries) {
      if (importProgress.stop || !isCurrent()) break;
      const job = addInstall(entry.path, entry.target);
      job.batchId = batchId;
      job.review = { context, stamp: entry.stamp };
      const password = entry.password;
      entry.password = null;
      await runInstall(job, password, () => { importProgress.installed++; });
      importProgress.completed++;
    }
  } finally {
    for (const item of entries) item.password = null;
    importProgress.active = false;
    if (isCurrent() && importProgress.installed) onInstalled();
  }
}

function addInstall(path: string, target: string): InstallJob {
  installJobs.unshift({
    id: nextId++, fileName: path.split(/[\\/]/).pop() ?? path, path,
    stage: "installing", character: target, modId: null, message: null, warnings: [], busy: false,
  });
  return installJobs[0];
}

/** 已指定目标的单个来源保留快捷安装。多选和未指定目标的来源均由清单核对。 */
export function installSingle(path: string, target: string, onInstalled: () => void): void {
  void runInstall(addInstall(path, target), null, onInstalled);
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
    const result = job.review
      ? await api.installMod(job.path, job.character, password, job.review)
      : await api.installMod(job.path, job.character, password);
    if (result.status === "needs_password") {
      if (job.review) {
        job.stage = "error";
        job.message = "压缩包需要密码，请重新核对";
      } else {
        job.stage = "needs-password";
      }
      return;
    }
    job.stage = "done";
    job.character = result.character;
    job.modId = result.mod_id;
    job.target = result.target;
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
    await api.uninstallMod(job.modId, job.target);
    if (job.batchId === importProgress.id) importProgress.installed = Math.max(0, importProgress.installed - 1);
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
