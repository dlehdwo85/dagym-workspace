import { z } from 'zod';
import { handler, body } from '@/lib/api';
import { db } from '@/lib/db';
import { HttpError, notFound } from '@/lib/errors';
import { audit } from '@/lib/log';
import { enabledProviders } from '@/lib/oauth';
import { iosProviders, iosSocialSetting, setIosSocial } from '@/lib/iosLogin';

/** #268(대표 12/09) 플랫폼 운영 — 아이폰 앱 로그인 화면의 간편 로그인 단추 스위치(#280 안드로이드와 같은 목록)(기본 꺼짐). Apple 키가 없으면 켤 수 없음(심사 지침 4.8) */
const guard = (u: any) => { if (!u.platformAdmin || u.support) throw notFound(); };
async function view() {
  const s = await iosSocialSetting();
  const en = enabledProviders();
  const [f] = await db()<{ n: number; last: Date | null; reason: string | null }[]>`
    select count(*)::int as n, max(created_at) as last,
      (array_agg(detail->>'reason' order by created_at desc))[1] as reason
    from audit_logs where action = 'auth.oauth_failed' and detail->>'provider' = 'apple' and created_at > now() - interval '30 days'`;
  return { on: s.on, at: s.at, kakao: en.includes('kakao'), apple: en.includes('apple'), enabled: en, shown: iosProviders(s.on, en),
    appleFails30d: f?.n ?? 0, appleLastFail: f?.last ?? null, appleLastReason: f?.reason ?? null };
}
export const GET = handler(async ({ user }) => { guard(user); return view(); });
export const PUT = handler(async ({ req, user }) => {
  guard(user);
  const i = await body(req, z.object({ on: z.boolean() }));
  if (i.on && !enabledProviders().includes('apple')) throw new HttpError(400, 'apple_missing', 'Apple 로그인 키가 없어 켤 수 없습니다 — 아이폰 앱에 간편 로그인을 보이려면 Apple 로그인도 함께 있어야 합니다(애플 심사 지침 4.8)');
  await setIosSocial(i.on, user.id);
  await audit(db(), user.id, 'platform.ios_social_login', 'app_settings', null, { on: i.on }).catch(() => {});
  return view();
});
