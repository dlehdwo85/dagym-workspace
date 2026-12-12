/**
 * P2 조직 개편(대표 확정 10/26 · #679~#681): 본사 › 사업부 › 부서 › 팀 — 종류·장 이름·상위 규칙.
 * 화면과 서버가 같이 쓰므로 서버 모듈을 가져오지 않는다.
 */
export const ORG_KINDS = ['hq', 'division', 'dept', 'team'] as const;
export type OrgKind = (typeof ORG_KINDS)[number];

export const KIND_LABEL: Record<OrgKind, string> = { hq: '본사', division: '사업부', dept: '부서', team: '팀' };
/** 장 이름 자동(#680) */
export const LEAD_TITLE: Record<OrgKind, string> = { hq: '대표', division: '사업부장', dept: '부서장', team: '팀장' };
/** 종류마다 한 줄 설명(#679 — '부서(상위 없음)' 같은 모순 문구 대신) */
export const KIND_HINT: Record<OrgKind, string> = {
  hq: '회사 맨 위 1곳. 본사 구성원은 아래 모든 사업부·부서·팀 업무를 봅니다',
  division: '본사 아래 사업 단위. 그 아래 부서·팀 업무를 봅니다',
  dept: '본사·사업부(또는 다른 부서) 아래. 그 아래 하위 부서·팀 업무를 봅니다',
  team: '부서(또는 본사·사업부) 아래 실무 단위. 팀 아래에는 조직을 둘 수 없습니다',
};
/** 바로 위에 올 수 있는 종류 */
export const PARENT_KINDS: Record<OrgKind, OrgKind[]> = { hq: [], division: ['hq'], dept: ['hq', 'division', 'dept'], team: ['hq', 'division', 'dept'] };
export const canParent = (parentKind: OrgKind, child: OrgKind) => PARENT_KINDS[child].includes(parentKind);
/** 맨 위(상위 없음): 본사는 늘 · 사업부·부서는 본사가 없는 회사에서만 · 팀은 안 됨 */
export const topAllowed = (kind: OrgKind, hasHq: boolean) => kind === 'hq' || (!hasHq && (kind === 'division' || kind === 'dept'));
export const isOrgKind = (k: unknown): k is OrgKind => typeof k === 'string' && (ORG_KINDS as readonly string[]).includes(k);
export const kindLabel = (k: string | null | undefined) => (isOrgKind(k) ? KIND_LABEL[k] : '부서');
export const leadTitle = (k: string | null | undefined) => (isOrgKind(k) ? LEAD_TITLE[k] : '장');

/** #680 이름-종류 검사: 이름 끝말로 짐작한 종류(모르면 null) — '영업1팀'인데 종류가 부서인 경우 등 */
export function kindFromName(name: string): OrgKind | null {
  const n = name.trim().replace(/\s+/g, '');
  if (/본사$/.test(n)) return 'hq';
  if (/(사업부|본부)$/.test(n)) return 'division';
  if (/팀$/.test(n)) return 'team';
  if (/부$/.test(n)) return 'dept';
  return null;
}
export function nameKindWarn(name: string, kind: OrgKind): string | null {
  const g = kindFromName(name);
  return g && g !== kind ? `이름은 '${KIND_LABEL[g]}' 같은데 종류는 '${KIND_LABEL[kind]}'입니다 — 맞는지 확인하세요` : null;
}
/** 받침에 따라 을/를 · 이/가 */
const batchim = (w: string) => { const c = w.charCodeAt(w.length - 1); return c >= 0xac00 && c <= 0xd7a3 && (c - 0xac00) % 28 !== 0; };
export const eulReul = (w: string) => (batchim(w) ? '을' : '를');
export const iGa = (w: string) => (batchim(w) ? '이' : '가');

/** [일반 기업 조직도로 시작] — 업종과 상관없는 기본 틀(이름·구성은 만든 뒤 바로 고침) */
export const GENERIC_ORG: { name: string; kind: OrgKind; children?: { name: string; kind: OrgKind; children?: { name: string; kind: OrgKind }[] }[] } = {
  name: '본사', kind: 'hq', children: [
    { name: '경영지원부', kind: 'dept', children: [{ name: '회계팀', kind: 'team' }, { name: '총무팀', kind: 'team' }] },
    { name: '영업부', kind: 'dept', children: [{ name: '영업1팀', kind: 'team' }, { name: '영업2팀', kind: 'team' }] },
    { name: '마케팅부', kind: 'dept' },
  ],
};

/**
 * #190 조직 틀 3가지(승인 순서 8): 가입 직후·빈 조직도에서 고른다. 조직도 + 쓰지 않는 역할 단계 + 역할 이름을 함께 정한다.
 * 기본 회사는 이 틀을 거치지 않는다(이미 조직도가 있고, 첫 로그인 안내에도 이 단계가 없다).
 *  · 현장 운영형 — 본사가 여러 현장(지점)을 돌린다: 현장 관리자 단계를 쓴다
 *  · 사무직형 — 부서·팀으로 일한다(지금의 '일반 기업 조직도'): 현장 관리자 단계는 숨김
 *  · 소규모 — 부서 없이 한 곳: 부서 책임자·현장 관리자 단계 숨김
 */
type OrgNode = { name: string; kind: OrgKind; children?: OrgNode[] };
export type OrgShapeKey = 'field' | 'office' | 'small';
export const ORG_SHAPES: Record<OrgShapeKey, { label: string; hint: string; org: OrgNode; hide: ('dept_lead' | 'site_manager')[]; role?: { site_manager?: string } }> = {
  field: { label: '현장 운영형', hint: '본사가 여러 현장·지점을 운영 — 현장마다 관리자를 둡니다',
    org: { name: '본사', kind: 'hq', children: [{ name: '경영지원팀', kind: 'team' }, { name: '운영부', kind: 'dept', children: [{ name: '1현장', kind: 'team' }, { name: '2현장', kind: 'team' }] }] },
    hide: [], role: { site_manager: '현장 관리자' } },
  office: { label: '사무직형', hint: '본사 아래 부서·팀으로 나눠 일하는 회사', org: GENERIC_ORG, hide: ['site_manager'] },
  small: { label: '소규모', hint: '부서 없이 한 곳에서 함께 일하는 회사', org: { name: '본사', kind: 'hq' }, hide: ['dept_lead', 'site_manager'] },
};
export const ORG_SHAPE_KEYS = Object.keys(ORG_SHAPES) as OrgShapeKey[];
export const isOrgShape = (k: unknown): k is OrgShapeKey => typeof k === 'string' && k in ORG_SHAPES;
/** 미리 보기 한 줄: '본사 › 경영지원팀 · 운영부(1현장·2현장)' */
export function shapeLine(k: OrgShapeKey): string {
  const n = ORG_SHAPES[k].org;
  const kid = (c: OrgNode): string => (c.children?.length ? `${c.name}(${c.children.map((x) => x.name).join('·')})` : c.name);
  return n.children?.length ? `${n.name} › ${n.children.map(kid).join(' · ')}` : `${n.name} 한 곳`;
}
