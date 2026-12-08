/**
 * #543 공고 [원문] 주소(로컬 10/24): 차세대 나라장터는 옛 주소(…/ep/invitation/publish/bidInfoDtl.do · …/ep/preparation/prestd/preStdDtl.do)가
 * '요청하신 페이지를 찾을수 없습니다'(클라우드에서도 10/24 확인). 입찰공고는 새 형식으로 바꿈(로컬 확인 — 나라장터 로그인을 거쳐 그 공고로).
 * 바로 가는 상세 주소를 모르는 곳(온비드·국방전자조달·LH·누리장터 첫 화면 주소, 옛 사전규격 주소)은 [원문] 대신 '○○에서 공고번호 검색' 안내 + 번호 복사.
 * 서버(수집기·화면 데이터·당일 메일)와 화면이 같이 씀 — 서버 전용 모듈을 가져오지 않음
 */
export const g2bBidUrl = (no: string, ord: string) => `https://www.g2b.go.kr/link/PNPE027_01/single/?bidPbancNo=${encodeURIComponent(no)}&bidPbancOrd=${encodeURIComponent(ord)}`;
const OLD_BID = /^https?:\/\/(?:www\.)?g2b\.go\.kr(?::\d+)?\/ep\/invitation\/publish\/bidInfoDtl\.do\?/i;
const OLD_PRESPEC = /^https?:\/\/(?:www\.)?g2b\.go\.kr(?::\d+)?\/ep\/preparation\/prestd\/preStdDtl\.do/i;
/** 옛 나라장터 입찰공고 주소 → 새 형식(그 밖의 주소는 그대로) */
export function fixG2bUrl(u: unknown): string | null {
  const s = typeof u === 'string' ? u.trim() : '';
  if (!s) return null;
  if (!OLD_BID.test(s)) return s;
  try { const q = new URL(s).searchParams; const no = q.get('bidno'); return no ? g2bBidUrl(no, q.get('bidseq') || '000') : s; } catch { return s; }
}
/** how 가 있으면 '사이트 → how 「no」'(공고명 칸·통합상세처럼 칸을 골라야 하는 곳), 없으면 '사이트에서 label no 검색' */
export type SearchHint = { site: string; home: string; label: string; no: string; how?: string };
/** #261(로컬 12/09): 차세대 온비드 공고 상세 바로가기 — 쿠키 없는 새 브라우저에서도 열림(로컬·클라우드 확인).
 *  onbidPbancNo = 온비드 내부 번호(숫자, 화면 공고번호 '202612-44147-00' 와 다름) · pbctNo = 공매번호 */
export const onbidDetailUrl = (pbancNo: string, pbctNo: string) =>
  `https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancdtlinf/PbancDtlInqController/mvmnPbancDtl.do?onbidPbancNo=${encodeURIComponent(pbancNo)}&pbctNo=${encodeURIComponent(pbctNo)}`;
export const ONBID_SEARCH = 'https://www.onbid.co.kr/op/cltrpbancinf/pbanc/pbancsrch/PbancClgInqController/mvmnSrchPbancClg.do';
const isOnbid = (url: string) => { try { return /(^|\.)onbid\.co\.kr$/i.test(new URL(url).hostname); } catch { return false; } };
/** 줄에 남은 번호로 온비드 상세 주소 — 수집 때 onbid_ids(onbidPbancNo·pbctNo)를 남긴 줄, 또는 원천 번호가 숫자 내부 번호인 줄. 모르면 null */
export function onbidDetailOf(r: { source?: unknown; url?: unknown; externalId?: unknown; onbidIds?: unknown }): string | null {
  const url = typeof r.url === 'string' ? r.url.trim() : '';
  if (!/^onbid/.test(String(r.source ?? '')) && !(url && isOnbid(url))) return null;
  if (url && /PbancDtlInqController/.test(url)) return url;
  const ids = (r.onbidIds && typeof r.onbidIds === 'object' ? r.onbidIds : {}) as Record<string, unknown>;
  const ext = String(r.externalId ?? '').trim();
  const pb = String(ids.onbidPbancNo ?? '').trim() || (/^\d{3,12}$/.test(ext) ? ext : '');
  const pc = String(ids.pbctNo ?? '').trim();
  return /^\d+$/.test(pb) && /^\d+$/.test(pc) ? onbidDetailUrl(pb, pc) : null;
}
/** [원문] 주소 — 온비드는 상세 주소를 만들 수 있으면 그것, 그 밖은 옛 나라장터 주소 고침 */
export function noticeUrl(r: { source?: unknown; url?: unknown; externalId?: unknown; onbidIds?: unknown }): string | null {
  return onbidDetailOf(r) ?? fixG2bUrl(r.url);
}
/** 화면·메일에 쓰는 한 줄 */
export const hintText = (h: SearchHint) => (h.how ? `${h.site} → ${h.how} '${h.no}'` : `${h.site}에서 ${h.label} '${h.no}' 검색`);
/** 온비드 공고검색 공고명 칸에 넣을 앞부분 — 머리 괄호([공유재산] 등)를 떼고 낱말 3개·20자 안 */
const titleHead = (t: string) => {
  const s = t.replace(/^\s*(\[[^\]]*\]|\([^)]*\)|【[^】]*】)\s*/g, '').replace(/\s+/g, ' ').trim();
  const w = s.split(' ').slice(0, 3).join(' ');
  return (w.length > 20 ? w.slice(0, 20) : w).trim();
};
const HOMES: [RegExp, string, string][] = [
  [/(^|\.)onbid\.co\.kr$/i, '온비드', 'https://www.onbid.co.kr'],
  [/(^|\.)d2b\.go\.kr$/i, '국방전자조달', 'https://www.d2b.go.kr'],
  [/(^|\.)ebid\.lh\.or\.kr$/i, 'LH 전자조달', 'https://ebid.lh.or.kr'],
  [/(^|\.)nuri\.g2b\.go\.kr$/i, '누리장터', 'https://nuri.g2b.go.kr'],
  [/(^|\.)ebid\.kwater\.or\.kr$/i, '수자원공사 전자조달', 'https://ebid.kwater.or.kr'], // 384차 #1005
  [/(^|\.)ebid\.kra\.co\.kr$/i, '마사회 전자입찰', 'https://ebid.kra.co.kr'],
];
/** 내부 키 → 공고번호: 방위사업청 시설 'F-'·LH 사전규격 'lhpre-' 앞붙임과 '-차수' 뒷붙임을 뗌(수집 때 공고번호를 따로 남긴 줄은 그것을 씀) */
const bareNo = (source: string, ext: string) => {
  const n = ext.replace(/^(F-|lhpre-)/, '');
  return /^(d2b_bid|lh_bid|nuri_bid)$/.test(source) ? n.replace(/-\d{1,3}$/, '') : n;
};
/** 바로 가는 상세 주소가 없으면(사이트 첫 화면·옛 사전규격 주소) 번호 검색 안내 — 번호를 모르면 null(그냥 링크) */
export function searchHint(r: { source?: unknown; url?: unknown; externalId?: unknown; noticeNo?: unknown; title?: unknown; onbidIds?: unknown }): SearchHint | null {
  const url = typeof r.url === 'string' ? r.url.trim() : '';
  const source = String(r.source ?? '');
  // #261: 온비드는 상세 주소를 만들 수 있으면 안내 없이 [원문]. 못 만들면 '공고번호' 칸이 없는 공고검색 화면이라 공고명 앞부분으로 찾게(번호 검색 안내는 할 수 없는 안내였음)
  if (/^onbid/.test(source) || (url && isOnbid(url))) {
    if (onbidDetailOf(r)) return null;
    const head = titleHead(String(r.title ?? ''));
    return head ? { site: '온비드 공고검색', home: ONBID_SEARCH, label: '공고명', no: head, how: '공고명 칸에' } : null;
  }
  const no = String(r.noticeNo ?? '').trim() || bareNo(source, String(r.externalId ?? '').trim());
  if (!url || !no) return null;
  if (OLD_PRESPEC.test(url)) {
    let reg = no; try { reg = new URL(url).searchParams.get('preStdRegNo') || no; } catch { /* 번호는 키에서 */ }
    // #261(로컬 확인): 사전규격은 바로가기 주소가 없고 첫 화면 기본 선택이 '입찰공고'라 번호만 넣으면 안 나옴 — [통합상세]를 골라 사업번호 칸에
    return { site: '나라장터', home: 'https://www.g2b.go.kr', label: '사전규격 번호', no: reg, how: '첫 화면 검색칸에서 [통합상세] 선택 → 사업번호 칸에' };
  }
  let u: URL; try { u = new URL(url); } catch { return null; }
  if (u.pathname.replace(/\/+$/, '') !== '' || u.search) return null; // 첫 화면 주소만
  const h = HOMES.find(([re]) => re.test(u.hostname));
  return h ? { site: h[1], home: h[2], label: '공고번호', no } : null;
}
