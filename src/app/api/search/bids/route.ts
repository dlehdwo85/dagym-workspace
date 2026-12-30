import { handler } from '@/lib/api';
import { HttpError } from '@/lib/errors';
import { salesView } from '@/lib/sales/srcViews';

// 대표 12/30(아침 입찰 메일에 온 공고 이름을 위쪽 검색창에 넣으니 0건 → 누락처럼 보임): 검색 창이 따로 부르는 입찰 공고 찾기.
// 기존 /api/search(업무·프로젝트·사람·일정)는 그대로 둠 — 입찰 목록 읽기가 무거워 그 결과까지 늦어지지 않게 주소를 나눴다.
// 권한(영업 공간)·회사 구분·[취소]로 넘긴 공고 숨김·같은 공고 한 장은 영업 › 입찰 '전체' 목록(salesView)을 그대로 따른다 — 여기서 공고 표를 따로 읽지 않음.
const flat = (v: unknown) => String(v ?? '').toLowerCase().replace(/\s+/g, '');

/** GET /api/search/bids?q= → 최대 5건 [{ id, title, agency, deadline, status }]. 검색어 2자 미만·영업 공간 밖·입찰을 쓰지 않는 회사는 빈 목록(200) */
export const GET = handler(async ({ req, user }) => {
  const q = (req.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q.length < 2) return [];
  let view: { items?: unknown };
  try { view = (await salesView(user, 'bids', { tab: 'all', q })) as { items?: unknown }; }
  catch (e) {
    // 영업 공간 밖(404)·입찰을 쓰지 않는 회사(404)·권한 없음(403)은 오류가 아니라 '찾은 것 없음' — 검색 창이 조용히 묶음을 안 보이게
    if (e instanceof HttpError && (e.status === 403 || e.status === 404)) return [];
    throw e;
  }
  const term = flat(q);
  const items = (Array.isArray(view.items) ? view.items : []) as Record<string, unknown>[];
  // 입찰 목록의 검색은 카드의 모든 칸에서 찾음(메모·원본 칸 포함) — 검색 창에는 제목·기관·공고번호에 검색어가 든 것만
  return items.filter((n) => [n.title, n.agency, n.noticeNo].some((v) => flat(v).includes(term))).slice(0, 5)
    .map((n) => ({ id: String(n.id), title: String(n.title ?? ''), agency: n.agency == null ? null : String(n.agency), deadline: n.close == null ? null : String(n.close), status: n.status == null ? null : String(n.status) }));
});
