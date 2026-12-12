import { handler, body } from '@/lib/api';
import { linkInput, listChannelLinks, setChannelLink } from '@/lib/mktChannels';

/** 대표 12/13: 게시 도우미 채널(네이버 블로그·카카오톡 채널·네이버 플레이스)의 브랜드별 주소 — 목록(마케팅 공간) / 저장·지우기(관리자, url null = 지움) */
export const GET = handler(async ({ user }) => listChannelLinks(user));
export const PUT = handler(async ({ req, user }) => setChannelLink(user, await body(req, linkInput)));
