import { api, type ImportContext } from "$lib/api";
import { destinationKey, newImportRow, type ImportRow, type ReviewedRow } from "./importReview";
import type { ReviewedInstall } from "./install.svelte";

/** 一个窗口对应一次核对。没有确认时，只发分析请求。 */
export class ImportBatch {
  readonly rows = $state<ImportRow[]>([]);
  occupied = $state.raw(new Set<string>());
  checking = $state(true);
  checkError = $state("");
  notice = $state("");
  private passwords = new Map<string, string>();
  private readonly seen = new Set<string>();
  private revision = 0;
  private paused = true;
  private reading = false;
  private closed = false;

  constructor(readonly context: ImportContext, readonly current: string | null) {}

  append(paths: string[]) {
    if (this.closed) return;
    let repeats = 0;
    for (const path of paths) {
      const key = path.replaceAll("\\", "/").replace(/\/+$/, "").toLowerCase();
      if (this.seen.has(key)) {
        repeats++;
        continue;
      }
      this.seen.add(key);
      this.rows.push(newImportRow(path));
    }
    this.notice = repeats ? "已忽略 " + repeats + " 个重复来源" : "";
    void this.analyse();
  }

  retry(row: ImportRow, password = "") {
    if (this.closed || this.paused || row.stage === "reading") return;
    if (password) this.passwords.set(row.path, password);
    row.stage = "waiting";
    row.selected = true;
    row.error = "";
    void this.analyse();
  }

  async refresh(running: boolean) {
    const revision = ++this.revision;
    this.paused = running;
    if (running || this.closed) return;
    this.checking = true;
    this.checkError = "";
    try {
      const existing = await api.listImportDestinations(this.context);
      if (revision !== this.revision) return;
      this.occupied = new Set(existing.map(([target, name]) => destinationKey(target, name)));
      this.checking = false;
      void this.analyse();
    } catch (err) {
      if (revision !== this.revision) return;
      this.checkError = String(err) || "无法核对安装目录";
      this.checking = false;
    }
  }

  private async analyse() {
    if (this.reading || this.closed || this.paused || this.checking || this.checkError) return;
    this.reading = true;
    try {
      while (!this.closed && !this.paused && !this.checking && !this.checkError) {
        const row = this.rows.find((item) => item.stage === "waiting");
        if (!row) break;
        row.stage = "reading";
        const password = this.passwords.get(row.path) ?? null;
        try {
          const preview = await api.previewInstall(this.context, row.path, password);
          if (this.closed) break;
          row.preview = preview;
          row.stage = preview ? "ready" : "locked";
          if (!preview) {
            this.passwords.delete(row.path);
            row.error = password ? "密码不正确，请重新输入" : "";
          }
        } catch (error) {
          if (this.closed) break;
          this.passwords.delete(row.path);
          row.stage = this.paused ? "waiting" : "error";
          row.error = String(error);
        }
      }
    } finally {
      this.reading = false;
    }
  }

  take(items: ReviewedRow[]): ReviewedInstall[] {
    if (this.closed || this.paused || this.checking || this.checkError) return [];
    const selected = items.filter((item) => item.row.selected);
    if (selected.some((item) => !item.ready)) return [];
    return selected.map(({ row, target }) => ({
      path: row.path,
      target: target!.id,
      stamp: row.preview!.stamp,
      password: this.passwords.get(row.path) ?? null,
    }));
  }

  dispose() {
    this.closed = true;
    this.revision++;
    this.passwords.clear();
  }
}
