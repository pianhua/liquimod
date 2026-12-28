import { client, type Catalog, type Offer, type OnlineClient, type Release, type Scope } from "./client";

export type Phase = "queued" | "downloading" | "cancelling" | "cancelled" | "checking" | "failed" | "ready";

function message(error: unknown) {
  return error instanceof Error ? error.message : String(error);
}

export class Transfer {
  phase = $state<Phase>("queued");
  bytes = $state(0);
  cached = $state(false);
  error = $state("");
  path = $state("");
  readonly file: Offer;
  constructor(file: Offer) { this.file = file; }
  get active() {
    return this.phase === "queued" || this.phase === "downloading" || this.phase === "cancelling";
  }
}

export class DownloadQueue {
  jobs = $state.raw<Transfer[]>([]);
  private disposed = false;
  private running = false;
  private readonly api: OnlineClient;
  private readonly scope: Scope;

  constructor(api: OnlineClient, scope: Scope) {
    this.api = api;
    this.scope = scope;
  }

  get count() { return this.jobs.filter((j) => j.active).length; }
  get busy() { return this.jobs.some((j) => j.active || j.phase === "checking"); }

  find(file: Offer) { return this.jobs.find((j) => j.file.id === file.id); }

  enqueue(file: Offer) {
    if (this.disposed) return;
    const previous = this.find(file);
    if (previous && previous.phase !== "cancelled" && previous.phase !== "failed") return;
    this.jobs = [...this.jobs.filter((j) => j !== previous), new Transfer(file)];
    void this.pump();
  }

  private async pump() {
    if (this.running) return;
    this.running = true;
    try {
      while (!this.disposed) {
        const job = this.jobs.find((j) => j.phase === "queued");
        if (!job) return;
        job.phase = "downloading";
        try {
          const result = await this.api.download(this.scope, job.file.id, (value) => {
            if (!this.disposed && job.phase === "downloading") {
              job.bytes = Math.min(job.file.bytes, Math.max(value, job.bytes));
            }
          });
          if (this.disposed) return;
          job.path = result.path;
          job.cached = result.cached;
          job.bytes = job.file.bytes;
          job.phase = "ready";
          job.error = "";
        } catch (e) {
          if (this.disposed) return;
          const reason = message(e);
          if (reason === "下载已取消") {
            job.phase = "cancelled";
          } else {
            job.error = reason;
            job.phase = "failed";
          }
        }
      }
    } finally { this.running = false; }
  }

  async cancel(job: Transfer) {
    if (job.phase === "queued") {
      job.phase = "cancelled";
      return;
    }
    if (job.phase !== "downloading") return;
    job.phase = "cancelling";
    try { await this.api.cancel(job.file.id); }
    catch (e) {
      if (job.phase === "cancelling") {
        job.error = message(e);
        job.phase = "downloading";
      }
    }
  }

  async verify(job: Transfer, reveal: boolean) {
    if (this.disposed || job.phase !== "ready" || (!reveal && !this.scope)) return;
    job.phase = "checking";
    job.error = "";
    try {
      const path = await this.api.verify(this.scope, job.file.id, reveal);
      if (this.disposed) return;
      job.phase = "ready";
      return path;
    } catch (e) {
      job.phase = "failed";
      job.error = message(e);
    }
  }

  dispose() {
    this.disposed = true;
    for (const job of this.jobs) void this.cancel(job);
    this.jobs = [];
  }
}

export class OnlineStore {
  private readonly api: OnlineClient;
  private scope: Scope = null;
  release = $state.raw<Release>();
  checking = $state(false);
  updateError = $state("");
  updates: DownloadQueue;

  catalog = $state.raw<Catalog>();
  reading = $state(false);
  catalogError = $state("");
  address = $state("");
  loadedAddress = $state("");
  query = $state("");
  resources = $state.raw(new DownloadQueue(client, null));

  constructor(api: OnlineClient = client) {
    this.api = api;
    this.updates = new DownloadQueue(api, null);
  }

  setScope(scope: Scope) {
    if (scope?.game === this.scope?.game && scope?.library_root === this.scope?.library_root) return;
    this.resources.dispose();
    this.resources = new DownloadQueue(this.api, scope);
    this.scope = scope;
    this.address = this.loadedAddress = this.query = this.catalogError = "";
    this.catalog = undefined;
    this.reading = false;
  }

  async check() {
    if (this.checking || this.updates.busy) return;
    this.checking = true;
    this.updateError = "";
    try {
      this.release = await this.api.update();
      this.updates.jobs = [];
    } catch (e) { this.updateError = message(e); }
    finally { this.checking = false; }
  }

  async load() {
    const scope = this.scope;
    const address = this.address.trim();
    if (!scope || this.reading || this.resources.busy) return;
    try {
      const url = new URL(address);
      if (url.protocol !== "https:" || url.username || url.password || url.port || url.hash || address.length > 4096) throw new Error();
    } catch {
      this.catalogError = "请输入完整的 HTTPS 地址，不能包含登录信息、片段或自定义端口";
      return;
    }
    this.reading = true;
    this.catalogError = "";
    try {
      const result = await this.api.catalog(scope, address);
      if (this.scope !== scope) return;
      if (result.game !== scope.game) throw new Error("资源与当前游戏不匹配");
      this.catalog = result;
      this.loadedAddress = address;
      this.query = "";
      this.resources.jobs = [];
    } catch (e) {
      if (this.scope === scope) this.catalogError = message(e);
    } finally {
      if (this.scope === scope) this.reading = false;
    }
  }
}
