// #232(데스크톱 12/05 — 대표 "사전규격이라는 게 AI가 아직 판단하기 전이라는 건가요? 긁어올 때 애초에 바로 판단하면 되잖아요"):
// 사전규격을 모을 때 규격서(제안요청서·과업지시서·사전규격서)를 바로 받아 글을 뽑고, 규칙으로 판단 재료를 공고 줄에 저장한다(pre_spec).
// 카드·아침 메일은 이 재료 + 제목·분류 판정으로 한 줄 판단을 만든다 — 어느 관심 사업인지 · 우리가 할 수 있는 일인지 · 걸릴 자격·면허 · 배정예산.
// 비용: 첨부 받기·글 뽑기·판단 모두 규칙(AI 를 부르지 않음) — 건당 0원. 사진(스캔)으로만 된 규격서도 AI 로 읽지 않고 '원문 확인'으로 둔다.
// DB 를 쓰지 않는 규칙 모듈(eligibilityText·procurement 규칙만 불러옴)
import { DIRECT_OPS, matchFit, type FitBusiness } from './collectors/procurement';
import { eligibilityItems, eligibilitySection, qualGaps, type CompanyQuals } from './eligibilityText';
export { PRE_DUE_NOTE } from './eligibilityText'; // 화면(브라우저)은 eligibilityText 에서 바로 — 이 모듈의 판정 규칙을 화면 묶음에 싣지 않게

/** 공고 줄에 저장하는 규격서 판단 재료 */
export type PreSpec = {
  at: string; sig: string; files: string[];
  /** 규격서 본문으로 본 관심 사업·맞은 낱말·운영 위탁 말이 있는지 */ fit: FitBusiness | null; words: string[]; direct: boolean;
  /** 걸릴 자격·면허(규칙으로 뽑은 항목) · 자격 문장 원문(회사 자격 표와 대조할 때) */ quals: string[]; qualText: string | null; qualFrom: 'section' | 'sentences' | null;
  /** 규격서에서 읽은 예산(원) — 원천 배정예산 칸이 비었을 때 · 계약(사업) 기간 */ budget: number | null; period: string | null;
  /** 글을 못 뽑은 까닭(첨부 없음·사진으로만·받기 실패) */ error: string | null;
};

const one = (s: string) => s.replace(/\s+/g, ' ').trim();
/** 규격서에는 '참가자격' 절이 없는 것이 보통 — 자격·면허·인력·실적 말이 든 문장만 모아 항목을 뽑음(주소·과업 설명 속 낱말을 덜 잡게) */
export function qualSentences(text: string): string | null {
  const t = String(text ?? '').replace(/\r/g, '');
  const parts = t.split(/\n|(?<=[.。])\s+/).map(one).filter((x) => x.length >= 6 && x.length <= 300);
  const hit = parts.filter((x) => /자격|면허|등록\s*(?:업체|된|한|증)|보유|배치|인력|지도사|지도자|기술자|실적|자본금|신용\s*등급/.test(x) && !/청렴|서약|유의\s*사항|개인\s*정보/.test(x));
  const out = [...new Set(hit)].join('\n').slice(0, 2500);
  return out || null;
}
/** 규격서 글에서 예산(원) — '배정예산 120,000,000원' · '사업예산: 1.2억원' · '추정가격 5천만원' */
export function budgetOf(text: string): number | null {
  const t = one(String(text ?? ''));
  const m = t.match(/(?:배정\s*예산|사업\s*(?:예산|비|금액)|소요\s*예산|추정\s*(?:가격|금액)|기초\s*금액|총\s*사업비|용역\s*비)\s*(?:액)?\s*(?:\([^)]{0,20}\))?\s*[:：]?\s*(?:금\s*)?(?:일금\s*)?([\d,]+(?:\.\d+)?)\s*(억|천만|백만|만)?\s*원/);
  if (!m) return null;
  const n = Number(m[1].replace(/,/g, '')); if (!Number.isFinite(n) || n <= 0) return null;
  const won = n * (m[2] === '억' ? 1e8 : m[2] === '천만' ? 1e7 : m[2] === '백만' ? 1e6 : m[2] === '만' ? 1e4 : 1);
  return won >= 1e5 && won <= 1e12 ? Math.round(won) : null; // 10만 원 ~ 1조 원 밖은 잘못 읽은 숫자
}
/** 계약(용역·사업·위탁·운영) 기간 — '계약기간: 계약일로부터 24개월' → '계약 24개월' */
export function periodOf(text: string): string | null {
  const m = one(String(text ?? '')).match(/(?:계약|용역|사업|위탁|운영|수행)\s*기간\s*[:：]?\s*(?:은|는)?\s*(?:계약\s*(?:체결)?\s*일?\s*(?:로부터|부터)\s*)?(\d{1,2})\s*(년|개월)/);
  if (!m) return null; const n = Number(m[1]); if (!n || (m[2] === '개월' && n > 120) || (m[2] === '년' && n > 10)) return null;
  return `계약 ${n}${m[2]}`;
}
/** 규격서 글 → 판단 재료(순수 함수) */
export function specOf(text: string, row: { title?: unknown; bid_category?: unknown; task_scope?: unknown }): Omit<PreSpec, 'at' | 'sig' | 'files' | 'error'> {
  const t = String(text ?? '');
  const head = t.replace(/\s+/g, ' ').slice(0, 6000); // 목적·과업 개요는 앞쪽 — 뒤쪽 서식·평가표 낱말을 덜 잡게
  const f = matchFit(String(row.title ?? ''), row.bid_category as string | null, `${row.task_scope ?? ''} ${head}`); // 인자 = 제목·분류·본문
  const sec = eligibilitySection(t); const sent = sec ? null : qualSentences(t);
  const items = eligibilityItems(sec ?? sent).filter((x) => sec || !['region', 'briefing', 'joint'].includes(x.k)); // 문장만 모은 것은 주소·현장설명 말을 자격으로 보지 않음
  return { fit: f.fit, words: f.matched.slice(0, 6), direct: f.direct || DIRECT_OPS.test(head), quals: items.map((x) => x.label).slice(0, 5), qualText: (sec ?? sent)?.slice(0, 1500) ?? null, qualFrom: sec ? 'section' : sent ? 'sentences' : null,
    budget: budgetOf(t), period: periodOf(t) };
}

export type PreCan = 'yes' | 'check' | 'partner' | 'gap' | 'far';
export type PreJudge = { biz: string | null; can: PreCan; canLabel: string; quals: string[]; gaps: string[]; budget: number | null; budgetFrom: 'source' | 'spec' | null; period: string | null; basis: string; read: boolean; line: string;
  /** 카드용 — 원천 배정예산은 카드에 따로 한 줄이 있어 뺌(규격서에서 읽은 예산만 '규격서 예산') */ cardLine: string };
const won = (n: number) => (n >= 1e8 ? `${(n / 1e8).toFixed(1).replace(/\.0$/, '')}억 원` : n >= 1e4 ? `${Math.round(n / 1e4).toLocaleString('ko-KR')}만 원` : `${n.toLocaleString('ko-KR')}원`);
const numOf = (v: unknown) => { if (v == null || v === '') return null; const n = Number(String(v).replace(/[,\s원]/g, '')); return Number.isFinite(n) && n > 0 ? n : null; };
/**
 * 한 줄 판단 — rank(관련도: 2 맞음 · 1 보통 · 0 먼 일, 제목·분류 규칙) + 면허 협력(partner) + 규격서 재료(pre_spec) + 회사 자격 표.
 *  먼 일 → '먼 일(관련 낮음)' · 면허 업체 협력 → '면허 업체와 함께' · 자격 모자람 → '자격 모자람: …' · 맞음(또는 규격서에 운영·위탁 말) → '할 수 있는 일' · 그 밖 → '검토 필요'
 */
export function preJudge(row: Record<string, any>, o: { rank: 0 | 1 | 2; partner?: string | null; bizNames?: string[]; quals?: CompanyQuals | null; eligText?: string | null }): PreJudge {
  const s = (row.pre_spec ?? null) as PreSpec | null; const read = !!s && !s.error;
  const quals = read ? s!.quals : [];
  const gaps = qualGaps(read ? s!.qualText ?? o.eligText ?? null : o.eligText ?? null, o.quals ?? null);
  const src = numOf(row.budget_amount) ?? numOf(row.estimated_amount); const budget = src ?? (read ? s!.budget : null);
  const biz = (o.bizNames?.length ? o.bizNames.join('·') : null) ?? (row.fit_business ? String(row.fit_business) : null) ?? (read && s!.fit ? s!.fit : null);
  const can: PreCan = o.rank === 0 && !(read && s!.direct && s!.fit) ? 'far' : o.partner ? 'partner' : gaps.length ? 'gap' : o.rank === 2 || (read && s!.direct && !!s!.fit) ? 'yes' : 'check';
  const canLabel = can === 'far' ? '먼 일(관련 낮음)' : can === 'partner' ? '면허 업체와 함께 해야 함' : can === 'gap' ? `자격 모자람: ${gaps.join(' · ')}` : can === 'yes' ? '우리가 할 수 있는 일' : '검토 필요';
  const basis = read ? `규격서 읽음${s!.files.length ? `(${s!.files[0]}${s!.files.length > 1 ? ` 외 ${s!.files.length - 1}` : ''})` : ''}`
    : s?.error ? `규격서 ${s.error} — 제목·분류로 판단` : '규격서 읽기 전 — 제목·분류로 판단';
  const qualPart = quals.length ? `자격 ${quals.join(' · ')}` : read ? '자격·면허 말 없음(본공고 때 확인)' : null;
  const line = [biz, canLabel, can === 'gap' ? null : qualPart, budget ? `배정예산 ${won(budget)}` : null, read ? s!.period : null].filter(Boolean).join(' · ');
  const cardLine = [biz, canLabel, can === 'gap' ? null : qualPart, !src && budget ? `규격서 예산 ${won(budget)}` : null, read ? s!.period : null].filter(Boolean).join(' · ');
  return { biz, can, canLabel, quals, gaps, budget, budgetFrom: src ? 'source' : budget ? 'spec' : null, period: read ? s!.period : null, basis, read, line, cardLine };
}
