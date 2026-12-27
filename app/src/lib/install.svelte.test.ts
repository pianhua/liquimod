import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("$lib/api", () => ({
  api: {
    installMod: vi.fn(),
    uninstallMod: vi.fn(),
  },
}));

import { api } from "$lib/api";
import {
  dismissInstall,
  enqueueInstalls,
  installJobs,
  submitInstallPassword,
  undoInstall,
} from "./install.svelte";

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("install queue", () => {
  beforeEach(() => {
    installJobs.length = 0;
    vi.clearAllMocks();
  });

  it("installs successfully and calls back", async () => {
    vi.mocked(api.installMod).mockResolvedValue({
      status: "installed",
      mod_id: 7,
      name: "Cool",
      character: "Firefly",
      warnings: [],
    });
    const onInstalled = vi.fn();

    enqueueInstalls(["C:/dl/Cool.zip"], "Firefly", onInstalled);
    expect(installJobs).toHaveLength(1);
    expect(installJobs[0].stage).toBe("installing");
    await flush(); await flush();

    expect(installJobs[0].stage).toBe("done");
    expect(installJobs[0].character).toBe("Firefly");
    expect(installJobs[0].modId).toBe(7);
    expect(api.installMod).toHaveBeenCalledWith("C:/dl/Cool.zip", "Firefly", null);
    expect(onInstalled).toHaveBeenCalledOnce();
  });

  it("password flow: needs-password then submit", async () => {
    vi.mocked(api.installMod)
      .mockResolvedValueOnce({ status: "needs_password" })
      .mockResolvedValueOnce({
        status: "installed",
        mod_id: 8,
        name: "Locked",
        character: "Kafka",
        warnings: [],
      });

    enqueueInstalls(["C:/dl/Locked.zip"], "Kafka", vi.fn());
    await flush(); await flush();
    expect(installJobs[0].stage).toBe("needs-password");
    expect(api.installMod).toHaveBeenCalledWith("C:/dl/Locked.zip", "Kafka", null);

    await submitInstallPassword(installJobs[0], "pw", vi.fn());
    await flush();
    expect(api.installMod).toHaveBeenLastCalledWith("C:/dl/Locked.zip", "Kafka", "pw");
    expect(installJobs[0].stage).toBe("done");
  });

  it("error stage keeps human message and retry works", async () => {
    vi.mocked(api.installMod)
      .mockRejectedValueOnce(new Error("已存在同名 Mod：Dup"))
      .mockResolvedValueOnce({
        status: "installed",
        mod_id: 9,
        name: "Dup",
        character: "Bailu",
        warnings: [],
      });

    enqueueInstalls(["C:/dl/Dup.zip"], "Bailu", vi.fn());
    await flush(); await flush();
    expect(installJobs[0].stage).toBe("error");
    expect(installJobs[0].message).toContain("已存在同名 Mod");

    const { retryInstall } = await import("./install.svelte");
    retryInstall(installJobs[0], vi.fn());
    await flush(); await flush();
    expect(installJobs[0].stage).toBe("done");
  });

  it("undo uninstalls and removes the job", async () => {
    vi.mocked(api.installMod).mockResolvedValue({
      status: "installed",
      mod_id: 11,
      name: "X",
      character: "Bailu",
      warnings: [],
    });
    vi.mocked(api.uninstallMod).mockResolvedValue(undefined);
    const onInstalled = vi.fn();

    enqueueInstalls(["C:/dl/X.zip"], "Bailu", onInstalled);
    await flush(); await flush();

    await undoInstall(installJobs[0], onInstalled);
    expect(api.uninstallMod).toHaveBeenCalledWith(11);
    expect(installJobs).toHaveLength(0);
    expect(onInstalled).toHaveBeenCalledTimes(2);
  });

  it("undo failure keeps job and allows retry", async () => {
    vi.mocked(api.installMod).mockResolvedValue({
      status: "installed",
      mod_id: 12,
      name: "Y",
      character: "Bailu",
      warnings: [],
    });
    vi.mocked(api.uninstallMod)
      .mockRejectedValueOnce(new Error("deploy busy"))
      .mockResolvedValueOnce(undefined);
    const onInstalled = vi.fn();

    enqueueInstalls(["C:/dl/Y.zip"], "Bailu", onInstalled);
    await flush(); await flush();

    await undoInstall(installJobs[0], onInstalled);
    expect(api.uninstallMod).toHaveBeenCalledWith(12);
    expect(installJobs).toHaveLength(1);
    expect(installJobs[0].stage).toBe("error");
    expect(installJobs[0].undoFailed).toBe(true);
    expect(installJobs[0].message).toContain("撤销安装失败");
    expect(onInstalled).toHaveBeenCalledTimes(1);

    await undoInstall(installJobs[0], onInstalled);
    expect(installJobs).toHaveLength(0);
    expect(onInstalled).toHaveBeenCalledTimes(2);
  });

  it("ignores concurrent submit while busy", async () => {
    let resolveSecond: ((v: any) => void) | undefined;
    vi.mocked(api.installMod)
      .mockResolvedValueOnce({ status: "needs_password" })
      .mockImplementationOnce(
        () => new Promise((r) => { resolveSecond = r; }),
      );
    enqueueInstalls(["C:/dl/L.zip"], "Bailu", vi.fn());
    await flush(); await flush();
    const job = installJobs[0];
    void submitInstallPassword(job, "a", vi.fn());
    await submitInstallPassword(job, "b", vi.fn());
    expect(api.installMod).toHaveBeenCalledTimes(2);
    resolveSecond?.({ status: "installed", mod_id: 1, name: "L", character: "Bailu", warnings: [] });
    await flush(); await flush();
    expect(installJobs[0].stage).toBe("done");
  });

  it("dismiss removes without side effects", () => {
    installJobs.push({
      id: 999,
      fileName: "a.zip",
      path: "C:/a.zip",
      stage: "done",
      character: "Bailu",
      modId: 1,
      message: null,
      warnings: [],
      busy: false,
    });
    dismissInstall(installJobs[0]);
    expect(installJobs).toHaveLength(0);
  });

  it("dismiss during installing removes the job and later resolution stays safe", async () => {
    let resolveInstall: ((v: any) => void) | undefined;
    vi.mocked(api.installMod).mockImplementationOnce(
      () => new Promise((r) => { resolveInstall = r; }),
    );
    const onInstalled = vi.fn();

    enqueueInstalls(["C:/dl/Slow.zip"], "Bailu", onInstalled);
    expect(installJobs[0].stage).toBe("installing");

    dismissInstall(installJobs[0]);
    expect(installJobs).toHaveLength(0);

    resolveInstall?.({ status: "installed", mod_id: 3, name: "Slow", character: "Bailu", warnings: [] });
    await flush(); await flush();

    expect(installJobs).toHaveLength(0);
    expect(onInstalled).toHaveBeenCalled();
  });
});
