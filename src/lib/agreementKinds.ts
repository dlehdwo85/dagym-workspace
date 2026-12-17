import { z } from 'zod';
import { db, type Sql } from './db';
import { badRequest } from './errors';
import { audit } from './log';
import { requireMenu } from './menuPerms';
import { AGREEMENT_KINDS } from './agreementLabel';
import { tenantOf, type SessionUser } from './types';

/**
 * 대표 12/17 "계약 종류 칸을 사용자가 만들고 이름을 바꾸며 정리": 회사별 계약 종류(기본 6종 + 새로 만든 것).
 * 근로(employment) = 인사 보호(이름만 바꿀 수 있음, 지울 수 없음) · 기타(other) = 지운 종류의 계약이 옮겨 가는 곳(지울 수 없음)
 */
export type KindDef = { key: string; label: string; hint: string; builtin: boolean; locked: boolean };
const BUILTIN = AGREEMENT_KINDS.map(([key, label, hint], i) => ({ key: key as string, label: label as string, hint: hint as string, sort: (i + 1) * 10 }));
const LOCKED = new Set(['employment', 'other']);

export async function kindsOf(tenant: string, sql: Sql = db(), withHidden = false) {
  const rows = await sql<{ key: string; label: string; sort: number; hidden: boolean }[]>`select key, label, sort, hidden from agreement_kinds where tenant = ${tenant}`;
  const by = new Map(rows.map((r) => [r.key, r]));
  const out = [
    ...BUILTIN.map((b) => { const r = by.get(b.key); return { key: b.key, label: r?.label ?? b.label, hint: b.hint, builtin: true, locked: LOCKED.has(b.key), sort: r?.sort ?? b.sort, hidden: !LOCKED.has(b.key) && !!r?.hidden }; }),
    ...rows.filter((r) => !BUILTIN.some((b) => b.key === r.key)).map((r) => ({ key: r.key, label: r.label, hint: '', builtin: false, locked: false, sort: r.sort, hidden: r.hidden })),
  ].sort((a, b) => a.sort - b.sort);
  return withHidden ? out : out.filter((k) => !k.hidden);
}
export const kindLabelMap = async (tenant: string, sql: Sql = db()) => new Map((await kindsOf(tenant, sql, true)).map((k) => [k.key, k.label]));
/** 계약 저장 때 종류 확인 — 숨긴(지운) 종류는 새로 고를 수 없음(지금 그 종류인 계약을 그대로 두는 것은 됨) */
export async function assertKindKey(tenant: string, kind: string, cur: string | null, sql: Sql = db()) {
  if (kind === cur) return;
  if (!(await kindsOf(tenant, sql)).some((k) => k.key === kind)) throw badRequest('없는 계약 종류입니다 — 종류 정리에서 확인하세요');
}

export const kindsInput = z.object({
  kinds: z.array(z.object({ key: z.string().max(20).nullable().optional(), label: z.string().trim().min(1, '종류 이름을 적어 주세요').max(20) })).min(1).max(30),
});
/** 종류 목록 통째로 저장(보이는 순서 = 저장 순서). 목록에서 빠진 기본 종류는 숨김, 빠진 새 종류는 지움 — 그 종류의 계약은 '기타'로 옮김 */
export async function saveKinds(u: SessionUser, i: z.infer<typeof kindsInput>, ip: string | null = null) {
  await requireMenu(u, 'agreements', 'edit');
  const t = tenantOf(u);
  const labels = i.kinds.map((k) => k.label.trim());
  if (new Set(labels).size !== labels.length) throw badRequest('같은 이름의 종류가 두 개 있습니다');
  return db().begin(async (tx) => {
    const sql = tx as unknown as Sql;
    const before = await kindsOf(t, sql, true);
    const known = new Set(before.map((k) => k.key));
    for (const k of i.kinds) if (k.key && !known.has(k.key)) throw badRequest('없는 계약 종류입니다 — 새로고침한 뒤 다시 저장하세요');
    for (const key of LOCKED) if (!i.kinds.some((k) => k.key === key)) throw badRequest(`'${before.find((b) => b.key === key)?.label}'은 지울 수 없습니다`);
    const kept = new Set(i.kinds.map((k) => k.key).filter(Boolean) as string[]);
    let moved = 0;
    for (const b of before) {
      if (kept.has(b.key) || b.hidden) continue; // 이미 숨긴 종류는 그대로(전자계약이 그 종류로 새로 넣은 계약을 저장할 때마다 옮기지 않게)
      // 지운 종류의 계약(보관함 포함) → 기타
      const r = await sql`update agreements set kind = 'other', updated_at = now() where tenant = ${t} and kind = ${b.key}`;
      moved += r.count;
      if (b.builtin) await sql`insert into agreement_kinds (tenant, key, label, sort, hidden, updated_by) values (${t}, ${b.key}, ${b.label}, 999, true, ${u.id})
        on conflict (tenant, key) do update set hidden = true, updated_by = excluded.updated_by, updated_at = now()`;
      else await sql`delete from agreement_kinds where tenant = ${t} and key = ${b.key}`;
    }
    let n = 0;
    for (const k of i.kinds) {
      n += 10;
      const key = k.key || `c${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`;
      await sql`insert into agreement_kinds (tenant, key, label, sort, hidden, updated_by) values (${t}, ${key}, ${k.label.trim()}, ${n}, false, ${u.id})
        on conflict (tenant, key) do update set label = excluded.label, sort = excluded.sort, hidden = false, updated_by = excluded.updated_by, updated_at = now()`;
    }
    await audit(sql, u.id, 'agreement.kinds_set', 'tenant', null, { kinds: labels, moved }, ip);
    return { kinds: await kindsOf(t, sql), moved };
  });
}
