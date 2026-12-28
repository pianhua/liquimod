import { getContext, setContext } from "svelte";

/** 供跨角色、分类和武器视图的浮层识别仓库切换及后台索引更新。 */
interface LibraryContext {
  readonly identity: string;
  readonly revision: number;
  readonly resourceOnly?: boolean;
}

const key = Symbol("library");

export function provideLibrary(context: LibraryContext) {
  setContext(key, context);
}

export function currentLibrary() {
  return getContext<LibraryContext | undefined>(key);
}
