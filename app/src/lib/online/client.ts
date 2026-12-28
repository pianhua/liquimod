import { Channel, invoke } from "@tauri-apps/api/core";
import { isTauri, type LibraryIdentity } from "$lib/api";

export interface Offer {
  id: string;
  name: string;
  host: string;
  bytes: number;
  sha256: string;
}

export interface Release {
  current: string;
  latest: string;
  available: boolean;
  include_preview: boolean;
  published: string;
  notes: string;
  files: Offer[];
}

export interface Item {
  title: string;
  author: string;
  description: string;
  file: Offer;
}
export interface Catalog {
  title: string;
  host: string;
  game: string;
  items: Item[];
}

export interface Download {
  path: string;
  cached: boolean;
}
export type Scope = LibraryIdentity | null;

function desktop<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri()) return Promise.reject(new Error("此功能需要使用 LiquiMod 桌面版"));
  return invoke<T>(command, args);
}

export const client = {
  update: () => desktop<Release>("check_app_update"),
  catalog: (context: LibraryIdentity, address: string) =>
    desktop<Catalog>("load_online_catalog", { context, address }),
  download: (context: Scope, id: string, onProgress: (bytes: number) => void) => {
    const progress = new Channel<number>(onProgress);
    return desktop<Download>("download_online_file", { context, id, progress });
  },
  cancel: (id: string) => desktop<void>("cancel_online_download", { id }),
  verify: (context: Scope, id: string, reveal: boolean) =>
    desktop<string>("verify_online_file", { context, id, reveal }),
};

export type OnlineClient = typeof client;
