// 시험용(합치지 않음): codex-gate 판정 장치 동작 확인 — 2026-12-16
export function clampPercent(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return 0;
  return Math.min(100, Math.max(0, Math.round(x)));
}
