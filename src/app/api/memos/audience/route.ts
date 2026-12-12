import { handler, body } from '@/lib/api';
import { audienceInput, memoAudience } from '@/lib/memos';

/** #196 볼 사람을 고르는 동안 '저장하면 n명이 볼 수 있음'(숫자만) */
export const POST = handler(async ({ req, user }) => memoAudience(user, await body(req, audienceInput)));
