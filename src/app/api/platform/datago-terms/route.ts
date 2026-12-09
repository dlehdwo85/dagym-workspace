import { z } from 'zod';
import { handler, body } from '@/lib/api';
import { db } from '@/lib/db';
import { notFound } from '@/lib/errors';
import { audit } from '@/lib/log';
import { dataGoTerms, setDataGoTermEnd } from '@/lib/sales/dataGoTerms';

/** #269(대표 12/09) 플랫폼 운영 — 공공데이터 활용기간 표(끝나는 날 고치기). 플랫폼 운영자만, 아니면 404 */
const guard = (u: any) => { if (!u.platformAdmin || u.support) throw notFound(); };
export const GET = handler(async ({ user }) => { guard(user); return dataGoTerms(); });
export const PUT = handler(async ({ req, user }) => {
  guard(user);
  const i = await body(req, z.object({ id: z.string().min(1).max(40), end: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }));
  if (!(await setDataGoTermEnd(i.id, i.end, user.id))) throw notFound('없는 항목입니다');
  await audit(db(), user.id, 'platform.datago_term', 'app_settings', null, { id: i.id, end: i.end }).catch(() => {});
  return dataGoTerms();
});
