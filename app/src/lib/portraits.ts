export interface PortraitSpec {
  tone: string;
  zoom: number;
  yPercent: number;
}

/** 未命中时的中性底色，保持 zoom=1、yPercent=0。 */
const NEUTRAL: PortraitSpec = { tone: "#7b8486", zoom: 1, yPercent: 0 };

/** 立绘色调与取景参数（交接包 03-Engineering/portraits.json，31 组样例）。 */
const PORTRAITS: Record<string, PortraitSpec> = {
  firefly: { tone: "#76b5a8", zoom: 1, yPercent: 0 },
  castorice: { tone: "#ae8fcc", zoom: 1.27, yPercent: -13 },
  robin: { tone: "#8e9ed1", zoom: 1.04, yPercent: -1 },
  kafka: { tone: "#bb6986", zoom: 1.06, yPercent: -2 },
  jingliu: { tone: "#77add5", zoom: 1.04, yPercent: -2 },
  march7: { tone: "#e09bbb", zoom: 1.02, yPercent: -1 },
  anaxa: { tone: "#6eaeb2", zoom: 1.1, yPercent: -4 },
  aglaea: { tone: "#d0ac65", zoom: 1, yPercent: 0 },
  cipher: { tone: "#8a98bc", zoom: 1.2, yPercent: -10 },
  feixiao: { tone: "#73b8b9", zoom: 1, yPercent: 0 },
  aventurine: { tone: "#c8ac70", zoom: 1.16, yPercent: -8 },
  acheron: { tone: "#957ac2", zoom: 1.16, yPercent: -8 },
  silverwolf: { tone: "#848eca", zoom: 1, yPercent: 0 },
  blade: { tone: "#7a8eaa", zoom: 1.08, yPercent: -4 },
  himeko: { tone: "#ad654c", zoom: 1, yPercent: 0 },
  sunday: { tone: "#9eacd2", zoom: 1, yPercent: 0 },
  sparkle: { tone: "#c97379", zoom: 1, yPercent: 0 },
  bronya: { tone: "#98b4ca", zoom: 1, yPercent: 0 },
  ruanmei: { tone: "#82bcba", zoom: 1, yPercent: 0 },
  argenti: { tone: "#cf727b", zoom: 1.33, yPercent: -10 },
  asta: { tone: "#c9869f", zoom: 1, yPercent: 0 },
  archer: { tone: "#b58d80", zoom: 1, yPercent: 0 },
  bailu: { tone: "#ae9ad2", zoom: 1, yPercent: 0 },
  blackswan: { tone: "#8d81b5", zoom: 1, yPercent: 0 },
  welt: { tone: "#a88572", zoom: 1, yPercent: 0 },
  tingyun: { tone: "#c99a83", zoom: 1, yPercent: 0 },
  topaz: { tone: "#d69aa6", zoom: 1, yPercent: 0 },
  luocha: { tone: "#c1b99a", zoom: 1, yPercent: 0 },
  clara: { tone: "#b3adb1", zoom: 1, yPercent: 0 },
  arlan: { tone: "#9a89ad", zoom: 1, yPercent: 0 },
  danheng: { tone: "#859fa9", zoom: 1, yPercent: 0 },
};

/** 按 character.image 的文件名去扩展名并转小写查找；未命中返回中性参数。 */
export function portraitSpec(image: string | null | undefined): PortraitSpec {
  if (!image) return NEUTRAL;
  const file = image.split(/[\\/]/).pop() ?? image;
  const key = file.replace(/\.[^.]+$/, "").toLowerCase();
  return PORTRAITS[key] ?? NEUTRAL;
}

/** 生成内联样式变量：--lm-tone / --lm-zoom / --lm-y。 */
export function portraitVars(image: string | null | undefined): string {
  const s = portraitSpec(image);
  return `--lm-tone:${s.tone};--lm-zoom:${s.zoom};--lm-y:${s.yPercent}%`;
}
