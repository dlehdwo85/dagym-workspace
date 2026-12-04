import { handler } from '@/lib/api';
import { db } from '@/lib/db';
import { tenantOf } from '@/lib/types';
import { siteLabel } from '@/lib/siteLabel';
import { tenantSites, userSiteIds } from '@/lib/sites';

/** V14 24번: 아바타 옆 직책 표시용 — 같은 회사 사람의 이름·직책 약칭(없으면 직책)만.
 *  #212 담당 현장: sites = 표시 글(1곳 줄임 이름(#219) · 2곳 'A·B' · 3곳 이상 'A·B 외 n'), siteNames = 전체 이름(눌러서·마우스 올려 전체) */
export const GET = handler(async ({ user }) => {
  const sql = db(); const t = tenantOf(user);
  const rows = await sql<{ id: string; name: string; label: string | null }[]>`select id, name, coalesce(nullif(title_short, ''), nullif(title, '')) as label
    from users where tenant = ${t} and status in ('active', 'invited')`;
  const list = user.isDemo ? [] : await tenantSites(t, sql);
  const byId = new Map(list.map((x) => [x.id, x]));
  const ids = new Set(rows.map((r) => r.id));
  const sm = list.length ? [...(await userSiteIds(t, sql))].filter(([uid]) => ids.has(uid)) : [];
  const sites: Record<string, string> = {}; const siteNames: Record<string, string> = {};
  for (const [uid, sids] of sm) {
    const own = sids.map((x) => byId.get(x)).filter((x): x is NonNullable<typeof x> => !!x);
    const l = siteLabel(own); if (!l) continue;
    sites[uid] = l; siteNames[uid] = own.map((x) => x.name).join(', ');
  }
  return { people: Object.fromEntries(rows.filter((r) => r.label).map((r) => [r.id, r.label])), sites, siteNames };
});
