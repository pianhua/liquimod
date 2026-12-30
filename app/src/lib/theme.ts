import { readonly, writable } from "svelte/store";

export type ThemeChoice = "auto" | "light" | "dark";
export type Appearance = "classic" | "glass";

export const reducedMotion = "(prefers-reduced-motion: reduce), (forced-colors: active)";

export function motionEnabled() {
  return document.documentElement.dataset.appearance === "glass" && !document.hidden
    && typeof matchMedia === "function" && !matchMedia(reducedMotion).matches;
}

export interface ThemePreferences {
  theme: string;
  appearance?: Appearance;
}

const currentAppearance = writable<Appearance>("classic");
export const appearance = readonly(currentAppearance);

export function resolveAppearance(value: unknown): Appearance {
  return value === "glass" ? "glass" : "classic";
}

// 仅用于浏览器预览和首帧。桌面端以 config.json 的偏好为准。
export function cachedTheme(): { theme: ThemeChoice; appearance: Appearance } {
  try {
    const theme = localStorage.getItem("liquimod_theme");
    return {
      theme: theme === "dark" || theme === "light" ? theme : "auto",
      appearance: resolveAppearance(localStorage.getItem("liquimod_appearance")),
    };
  } catch {
    return { theme: "auto", appearance: "classic" };
  }
}

export function rememberTheme(choice: string, style?: Appearance) {
  try {
    localStorage.setItem("liquimod_theme", choice);
    localStorage.setItem("liquimod_appearance", resolveAppearance(style));
  } catch {
    // 禁用本地缓存时仍正常使用已保存的桌面配置。
  }
}

export function resolveTheme(choice: string, systemDark: boolean): "light" | "dark" {
  if (choice === "dark") return "dark";
  if (choice === "light") return "light";
  return systemDark ? "dark" : "light";
}

let mediaHooked = false;

/// 按配置应用主题；auto 时跟随系统并监听系统切换（监听只挂一次）。
export function applyTheme(choice: string, style?: Appearance) {
  const active = resolveAppearance(style);
  document.documentElement.dataset.appearance = active;
  currentAppearance.set(active);
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  document.documentElement.dataset.theme = resolveTheme(choice, mq.matches);
  if (!mediaHooked) {
    mediaHooked = true;
    mq.addEventListener("change", () => {
      // 仅 auto 模式跟随；锁定亮/暗时忽略系统变化——读当前已解析值无法区分，
      // 因此在 +page 里保存当前 choice。此处重新读 dataset 上的 choice 标记。
      const c = document.documentElement.dataset.themeChoice ?? "auto";
      if (c === "auto") {
        document.documentElement.dataset.theme = mq.matches ? "dark" : "light";
      }
    });
  }
  document.documentElement.dataset.themeChoice =
    choice === "light" || choice === "dark" ? choice : "auto";
}
