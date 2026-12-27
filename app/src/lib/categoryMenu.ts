import type { CategoryDto } from "$lib/api";
import type { View } from "$lib/view";
import type { MenuItem } from "$lib/components/ContextMenu.svelte";

/** 运行态禁用原因：与导入菜单和新建分类入口的文案保持一致。 */
export const LOCKED_REASON = "游戏运行中，退出后可操作";

/**
 * 后端 move_category 是与「全部分类按 ord 排序」中的相邻项交换 ord。
 * 固定分类（kind != null）不应被自定义分类挤动，所以只在相邻项同为自定义分类时允许移动。
 */
export function canMoveCategory(
  categories: CategoryDto[],
  id: number,
  delta: -1 | 1,
): boolean {
  const ordered = [...categories].sort((a, b) => a.ord - b.ord);
  const i = ordered.findIndex((c) => c.id === id);
  if (i < 0) return false;
  const self = ordered[i];
  const neighbor = ordered[i + delta];
  return self.kind == null && !!neighbor && neighbor.kind == null;
}

export function buildCategoryMenuItems(opts: {
  category: CategoryDto;
  categories: CategoryDto[];
  locked: boolean;
  onRename: () => void;
  onMove: (delta: -1 | 1) => void;
  onDelete: () => void;
}): MenuItem[] {
  const { category, categories, locked, onRename, onMove, onDelete } = opts;
  const up = canMoveCategory(categories, category.id, -1);
  const down = canMoveCategory(categories, category.id, 1);
  const reason = locked ? LOCKED_REASON : undefined;
  return [
    {
      id: "rename",
      label: "重命名…",
      icon: "rename",
      disabled: locked,
      reason,
      action: onRename,
    },
    {
      id: "up",
      label: "上移",
      icon: "up",
      disabled: locked || !up,
      reason,
      action: () => onMove(-1),
    },
    {
      id: "down",
      label: "下移",
      icon: "down",
      disabled: locked || !down,
      reason,
      action: () => onMove(1),
    },
    { id: "d0", label: "", divider: true },
    {
      id: "delete",
      label: "删除分类…",
      icon: "uninstall",
      danger: true,
      disabled: locked,
      reason,
      action: onDelete,
    },
  ];
}

export function viewUsesCategory(view: View, id: number): boolean {
  if (view.kind === "type") return view.id === id;
  if (view.kind === "character" || view.kind === "weapon") {
    return (view.categoryId ?? null) === id;
  }
  return false;
}

/** 分类改名后同步视图里的显示名；不涉及该分类的视图原样返回。 */
export function renameCategoryInView(view: View, id: number, name: string): View {
  if (view.kind === "type" && view.id === id) return { ...view, name };
  if ((view.kind === "character" || view.kind === "weapon") && (view.categoryId ?? null) === id) {
    return { ...view, categoryName: name };
  }
  return view;
}

/** 分类被删除后，指向它的视图回退到角色库首页。 */
export function dropCategoryFromView(view: View, id: number): View {
  return viewUsesCategory(view, id) ? { kind: "home" } : view;
}
