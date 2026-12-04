import { handler } from '@/lib/api';
import { photosQuery, photosView } from '@/lib/mktPhotos';

/** #235 ⓒ 자동 제작 › 사진 AI 설명: 마케팅 사진 숫자(설명·아직·바탕 가능·그래픽) + 목록
 *  #224 ③: ?q=검색어 · folder=폴더 · only=ad|notad|cover|warn|gen|scene|pending|nobrand · offset·limit(쪽 넘기기, 기본 60장) — 숫자는 상한 없이 전체 */
export const GET = handler(async ({ req, user }) => photosView(user, photosQuery.parse(Object.fromEntries(req.nextUrl.searchParams))));
