/**
 * #214(데스크톱 12/05 · 실제 사례: 합류 신청 메일 주소 gamil.com 오타 → 확인 메일이 못 가 '승인 대기'에 남음)
 * 흔한 메일 주소 오타를 '혹시 gmail.com 인가요?'로 제안한다(고치지는 않음 — 사람이 [고치기]를 누름). 합류 신청·가입·직원 초대 화면에서 씀.
 * 회사 메일(예: 회사도메인.co.kr)은 건드리지 않게: 알려진 공용 메일과 '이름 부분'이 1~2글자만 다르고 끝(.com·.net)이 같을 때,
 * 또는 이름이 같고 끝만 1글자(뒤바뀜 포함) 다를 때만 제안한다.
 */
const KNOWN = ['gmail.com', 'naver.com', 'daum.net', 'hanmail.net', 'kakao.com', 'nate.com', 'outlook.com', 'hotmail.com', 'icloud.com', 'yahoo.com', 'yahoo.co.kr', 'live.com'];
/** 실제로 있는 비슷한 도메인 — 제안하지 않음 */
const REAL = new Set(['note.com', 'mail.com', 'gmx.com', 'kt.com', 'lge.com']);
const FIX: Record<string, string> = { 'gmail.co': 'gmail.com', 'gmail.con': 'gmail.com', 'naver.co': 'naver.com', 'naver.con': 'naver.com', 'hanmail.nte': 'hanmail.net', 'hanmail.ne': 'hanmail.net', 'daum.nte': 'daum.net' };

/** 글자 바꿈·넣기·빼기·이웃 두 글자 뒤바뀜을 1번으로 세는 거리 */
function dist(a: string, b: string): number {
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => Array.from({ length: b.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)));
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    const c = a[i - 1] === b[j - 1] ? 0 : 1;
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length];
}
const split = (dom: string) => { const k = dom.indexOf('.'); return k < 0 ? [dom, ''] : [dom.slice(0, k), dom.slice(k + 1)]; };

/** 오타로 보이면 고친 전체 주소, 아니면 null */
export function emailTypo(email: string): string | null {
  const m = /^([^@\s]+)@([^@\s]+)$/.exec(email.trim().toLowerCase());
  if (!m) return null;
  const [, local, dom] = m;
  if (KNOWN.includes(dom) || REAL.has(dom)) return null;
  if (FIX[dom]) return `${local}@${FIX[dom]}`;
  const [name, rest] = split(dom);
  let best: string | null = null; let bestD = 99;
  for (const k of KNOWN) {
    const [kn, kr] = split(k);
    const d = name === kn ? (rest && dist(rest, kr) <= 1 ? 1 : 99)
      : rest === kr && name.length >= 4 ? (dist(name, kn) <= (name.length >= 5 ? 2 : 1) ? dist(name, kn) : 99) : 99;
    if (d < bestD) { bestD = d; best = k; }
  }
  return best ? `${local}@${best}` : null;
}
