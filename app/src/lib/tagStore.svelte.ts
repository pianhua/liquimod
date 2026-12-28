import { getContext, setContext } from "svelte";
import { api, type LibraryIdentity, type ModTag, type TagEdit, type TagTarget } from "./api";
import { indexTags } from "./tags";

export type TagDialogRequest =
  | { mode: "manage" }
  | { mode: "edit"; targets: TagTarget[]; hidden: number };

/** 每个主窗口共享一份当前仓库的标签快照。范围切换和写入都会作废在途读取。 */
export class TagStore {
  private context: LibraryIdentity | null = null;
  private request = 0;
  private refreshAfterSave = false;
  private snapshot = $state.raw<ModTag[] | null>(null);
  tags = $derived(this.snapshot ?? []);
  byMod = $derived(indexTags(this.tags));
  error = $state("");
  ready = $derived(this.snapshot !== null && !this.error);
  loading = $state(false);
  saving = $state(false);
  dialog = $state.raw<TagDialogRequest | null>(null);

  sync(context: LibraryIdentity | null) {
    if (this.context?.game !== context?.game || this.context?.library_root !== context?.library_root) {
      this.request++;
      this.context = context;
      this.snapshot = null;
      this.loading = this.saving = this.refreshAfterSave = false;
      this.error = "";
      this.dialog = null;
    }
    return this.reload();
  }

  async reload() {
    if (!this.context) return;
    if (this.saving) {
      this.refreshAfterSave = true;
      return;
    }
    const request = ++this.request;
    this.loading = true;
    try {
      const result = await api.listTags(this.context);
      if (request !== this.request) return;
      this.snapshot = result;
      this.error = "";
    } catch (err) {
      if (request === this.request) this.error = String(err);
    } finally {
      if (request === this.request) this.loading = false;
    }
  }

  openEdit(mods: readonly TagTarget[], hidden = 0) {
    if (!mods.length || this.saving) return;
    const targets = mods.map(({ id, name, installed_at }) => ({ id, name, installed_at }));
    this.dialog = { mode: "edit", targets, hidden };
  }

  async save(edit: TagEdit): Promise<boolean> {
    if (!this.context || this.saving || !this.ready) return false;
    const request = ++this.request;
    this.saving = true;
    this.loading = false;
    try {
      const result = await api.editTags(this.context, edit);
      if (request !== this.request) return false;
      this.snapshot = result;
      return true;
    } catch (err) {
      if (request !== this.request) return false;
      this.refreshAfterSave = true;
      throw err;
    } finally {
      if (request === this.request) {
        this.saving = false;
        if (this.refreshAfterSave) {
          this.refreshAfterSave = false;
          void this.reload();
        }
      }
    }
  }
}

const key = Symbol("tags");

export function provideTags() {
  return setContext(key, new TagStore());
}

export function currentTags() {
  return getContext<TagStore | undefined>(key);
}
