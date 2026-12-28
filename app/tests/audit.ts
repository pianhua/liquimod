import { expect, type Page } from "@playwright/test";
import type axe from "axe-core";

export async function audit(page: Page, view: string) {
  await page.mouse.move(0, 0);
  const issues = await page.evaluate(async () => {
    await document.fonts.ready;
    const runtime = (window as Window & { axe?: typeof axe }).axe;
    if (!runtime) throw new Error("未加载无障碍检查脚本");
    const result = await runtime.run(document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"],
      },
    });
    return result.violations.map(({ id, nodes }) => ({
      id,
      elements: nodes.map(({ target, failureSummary }) => ({ target, failureSummary })),
    }));
  });
  expect.soft(issues, view).toEqual([]);
}
