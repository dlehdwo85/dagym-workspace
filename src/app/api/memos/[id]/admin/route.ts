import { handler } from '@/lib/api';
import { memoAdminView } from '@/lib/memos';

/** 대표 12/28 슈퍼관리자 [전체 관리]: 메모 제목·종류·만든 사람·볼 사람만(내용·아이디·비밀번호 없음). 슈퍼관리자가 아니면 404 */
export const GET = handler<{ id: string }>(async ({ user, params }) => memoAdminView(user, params.id));
