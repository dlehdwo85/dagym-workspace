import { handler, body } from '@/lib/api';
import { officeEditInput, officeLayout, saveOffice } from '@/lib/attachmentEdit';

/** 대표 12/17: 파워포인트(.pptx)·한글(.hwpx) 글자 바로 고치기 — 문단 읽기 · 고친 문단만 바꿔 새 버전(그림·표·서식 그대로) */
export const GET = handler<{ id: string }>(async ({ user, params }) => officeLayout(user, params.id));
export const POST = handler<{ id: string }>(async ({ req, user, params }) => saveOffice(user, params.id, await body(req, officeEditInput)));
