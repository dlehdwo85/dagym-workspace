import { handler, body } from '@/lib/api';
import { screenChoices, slideshowInput, slideshowStart } from '@/lib/mktSlideshow';

/** 271차 #811 실제 사진으로 영상(관리자): { contentId, photoIds?, screenIds? } — 자료실 실사 3~8장·화면 캡처를 천천히 움직여 자막·끝 화면·배경음으로, 생성 비용 0
 *  #253 screenIds = 영상 상세 [장면 화면 고르기]에서 고른 화면 캡처 */
export const POST = handler(async ({ req, user }) => slideshowStart(user, await body(req, slideshowInput)));
/** #253 고를 화면 캡처 목록: ?contentId= */
export const GET = handler(async ({ req, user }) => screenChoices(user, new URL(req.url).searchParams.get('contentId') ?? ''));
