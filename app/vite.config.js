import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { sveltekit } from "@sveltejs/kit/vite";
import adapter from "@sveltejs/adapter-static";
import tailwindcss from "@tailwindcss/vite";
import { svelteTesting } from "@testing-library/svelte/vite";

const host = process.env.TAURI_DEV_HOST;

// https://vite.dev/config/
export default defineConfig(async () => ({
  plugins: [
    sveltekit({
      // 主窗口和置顶小窗由 Tauri 作为静态单页应用提供。
      adapter: adapter({ fallback: "index.html" }),
      files: { assets: "../assets/ui" },
    }),
    tailwindcss(),
    svelteTesting(),
  ],

  resolve: { alias: { $lib: fileURLToPath(new URL("./src/lib", import.meta.url)) } },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent Vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell Vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
  test: {
    environment: "jsdom",
    // 多个 jsdom 窗口同时冷启动会挤占交互测试的事件循环。
    maxWorkers: Math.min(2, availableParallelism()),
    setupFiles: ["./src/test-setup.ts"],
  },
}));
