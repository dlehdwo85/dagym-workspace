import { z } from 'zod';
import { handler, body, clientIp } from '@/lib/api';
import { requestPasswordMail } from '@/lib/passwordMail';

/** #266 스스로 비밀번호 만들기·재설정 메일 — 계정이 있든 없든 같은 답 */
export const POST = handler(async ({ req }) => {
  const i = await body(req, z.object({ email: z.string().trim().toLowerCase().email(), client: z.enum(['web', 'android', 'ios']).default('web') }));
  return requestPasswordMail(i.email, clientIp(req), i.client);
}, { public: true });
