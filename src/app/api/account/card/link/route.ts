import { handler } from '@/lib/api';
import { myCardLink } from '@/lib/bizCard';

/** 12/01 문자 명함: 내 명함 주소(?company=회사 정보 key, 없으면 기본 회사) */
export const GET = handler(async ({ req, user }) => myCardLink(user, new URL(req.url).searchParams.get('company')));
