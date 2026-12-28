/** 列表、画廊、详情使用同一套体积单位，离线时保留未知状态。 */
export function fmtSize(bytes: number): string {
  if (bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(2)} GB`;
}

export function fmtShortDate(timestamp: number): string {
  const d = new Date(timestamp * 1000);
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}
