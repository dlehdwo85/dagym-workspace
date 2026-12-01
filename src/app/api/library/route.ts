import { handler, body } from '@/lib/api';
import { createLibraryFile, libraryInput, listLibrary } from '@/lib/library';
import { isUuid, parseFilterQuery } from '@/lib/libraryKinds';

export const GET = handler(async ({ req, user }) => {
  const p = req.nextUrl.searchParams;
  return listLibrary(user, { q: p.get('q') ?? undefined, folder: p.get('folder') ?? undefined, limit: Number(p.get('limit')) || undefined, review: p.get('review') === '1', space: p.get('space') ?? undefined,
    scope: p.get('scope') ?? undefined, teamId: p.get('teamId') ?? undefined, // 292차 #804·#814 회사 전체·우리 팀·내 파일(비우면 볼 수 있는 것 전부)
    // 12/01 '500개 넘어도': 자료실 목록 화면(sort 를 넘김)은 서버가 폴더·필터·정렬을 하고 limit 개만 보냄(total·facets 함께)
    list: p.get('sort') ? { ...parseFilterQuery(p), dir: p.has('dir') ? p.get('dir') : null, extra: (p.get('extra') ?? '').split(',').filter(isUuid).slice(0, 50) } : undefined });
});
export const POST = handler(async ({ req, user }) => createLibraryFile(user, await body(req, libraryInput)), { idempotent: true });
