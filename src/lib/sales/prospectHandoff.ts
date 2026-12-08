import { z } from 'zod';
import { db, type Sql } from '../db';
import { zUuid } from '../api';
import { HttpError, badRequest, notFound } from '../errors';
import { notify } from '../notifications';
import { assertSpace } from '../spaces';
import { tenantOf, type SessionUser } from '../types';
import { writesOpen } from './cutover';
import { HANDOFF_STATUS, handoffPeople } from './handoff';
import { BASE_ONLY_TBLS, ownsMoved } from './hubTabs';

/**
 * #252(데스크톱 12/08, 대표 "어떤 DB는 넘기기가 가능하고 어떤건 노출되지 않고"): 영업 기회 허브 '공공데이터'(청약홈 분양정보 등) 카드에도 [넘기기].
 * 흐름은 건설 예정/계획과 같음 — 담당 고르기 → 리드(출처·기준일·시행·시공·세대수·입주 예정·분양 문의·공고 주소) · 카드 '영업 중' · '검토·첫 연락' 업무 · 알림.
 * 진행 기록은 다른 탭과 같은 sales_work_records(src_tbl = 'prospects', src_id = 공공데이터 id) — 되돌리기(revertHandoff)도 같은 길. 표 추가 없음.
 * 같은 단지(이름에서 띄어쓰기·괄호·'아파트'를 뺀 것이 같음)가 준공·입주 시설·건설 예정/계획·리드에 있으면 먼저 알려 줌(중복 리드 방지).
 */
export const PROSPECT_TBL = 'prospects';
export const prospectHandoffInput = z.object({ assigneeIds: z.array(zUuid).min(1).max(10), note: z.string().trim().max(500).optional(), force: z.boolean().optional() });

/** 같은 단지 열쇠 — 띄어쓰기·괄호·가운뎃점·'아파트' 빼고 소문자 */
export const complexKey = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/아파트/g, '').replace(/[\s()（）·\-_,.]/g, '');
const keySql = (sql: Sql, col: any) => sql`regexp_replace(replace(lower(${col}), '아파트', ''), '[[:space:]()（）·,._-]', '', 'g')`;

export type SameHit = { kind: 'lead' | 'facility' | 'building' | 'prospect'; id: string; name: string; status?: string | null; href: string };
/** 이름 열쇠 → 같은 단지 목록(리드·준공·입주 시설·건설 예정/계획) — 한 번에(카드 100장도 쿼리 3번) */
export async function sameComplexes(sql: Sql, tenant: string, names: string[]): Promise<Map<string, SameHit[]>> {
  const keys = [...new Set(names.map(complexKey).filter((k) => k.length >= 4))];
  const out = new Map<string, SameHit[]>();
  if (!keys.length) return out;
  const add = (k: string, h: SameHit) => { const a = out.get(k) ?? []; if (!a.some((x) => x.kind === h.kind && x.id === h.id)) a.push(h); out.set(k, a); };
  const leads = await sql<{ id: string; name: string; status: string | null; k: string }[]>`select id, name, status, ${keySql(sql, sql`name`)} as k from sales_leads
    where tenant = ${tenant} and deleted_at is null and coalesce(status, '') <> '되돌림' and ${keySql(sql, sql`name`)} = any(${keys})`;
  for (const l of leads) add(l.k, { kind: 'lead', id: l.id, name: l.name, status: l.status, href: `/s/sales/leads?id=${l.id}` });
  const nameCol = sql`coalesce(row->>'name', row->>'complex_name', row->>'facility_name', row->>'company')`;
  const tbls = [['operating_facility_prospects', 'facility', 'facilities'], ['building_sales_pipeline', 'building', 'buildings']] as const;
  for (const [tbl, kind, tab] of tbls) {
    if (BASE_ONLY_TBLS.has(tbl) && !ownsMoved(tenant)) continue; // 413차: 옮겨 온 신규 현장은 기본 회사만
    const rows = await sql<{ id: string; name: string; k: string }[]>`select src_id as id, ${nameCol} as name, ${keySql(sql, nameCol)} as k from sales_src_rows
      where scope = 'global' and tbl = ${tbl} and not gone and ${keySql(sql, nameCol)} = any(${keys}) limit 200`;
    for (const r of rows) add(r.k, { kind, id: r.id, name: r.name, href: `/s/sales/hub?tab=${tab}&id=${encodeURIComponent(r.id)}` });
  }
  return out;
}

const pick = (o: any, ...keys: string[]) => { for (const k of keys) { const v = o?.[k]; if (v !== undefined && v !== null && String(v).trim() !== '') return v; } return null; };
const ymd = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d);

/** 회사가 켠 원천의 공공데이터 한 건(없으면 404) */
async function prospect(sql: Sql, tenant: string, id: number) {
  const [p] = await sql<any[]>`select p.id, p.name, p.address, p.sido, p.category, p.detail, to_char(coalesce(p.base_date, p.fetched_at::date), 'YYYY-MM-DD') as base_date,
      s.code as source_code, s.name as source_name, coalesce(tp.status, 'new') as status
    from prospects p join data_sources s on s.code = p.source_code join tenant_data_sources ts on ts.source_code = p.source_code and ts.tenant = ${tenant} and ts.enabled
    left join tenant_prospects tp on tp.prospect_id = p.id and tp.tenant = ${tenant} where p.id = ${id}`;
  if (!p) throw notFound('영업기회를 찾을 수 없습니다');
  return p;
}
export async function prospectWork(sql: Sql, tenant: string, id: number) {
  const [w] = await sql<{ status: string | null; lead_id: string | null; data: any }[]>`select status, lead_id, data from sales_work_records where tenant = ${tenant} and src_tbl = ${PROSPECT_TBL} and src_id = ${String(id)}`;
  return w ?? null;
}

/** [넘기기] — force 없이 같은 단지가 있으면 { same } 만 돌려줌(화면이 '그래도 넘기기'를 물음) */
export async function handoffProspect(u: SessionUser, id: number, i: z.infer<typeof prospectHandoffInput>) {
  await assertSpace(u, 'sales'); await (await import('../menuPerms')).requireUse(u, 'sales_handoff');
  const t = tenantOf(u); const sql = db();
  const p = await prospect(sql, t, id);
  if (!(await writesOpen(t))) throw new HttpError(409, 'sales_read_only', '영업관리 전환 전이라 워크인에서는 넘길 수 없습니다');
  const cur = await prospectWork(sql, t, id);
  if (cur?.lead_id) throw new HttpError(409, 'already', '이미 영업 진행으로 넘긴 건입니다 — 리드에서 이어서 진행하세요');
  if (!i.force) { const same = (await sameComplexes(sql, t, [p.name])).get(complexKey(p.name)) ?? []; if (same.length) return { same }; }
  const ids = [...new Set(i.assigneeIds)];
  const people = (await handoffPeople(u)).people.filter((x) => ids.includes(x.id));
  if (people.length !== ids.length) throw badRequest('담당자는 영업 공간 구성원·관리자 중에서 골라야 합니다');
  const d = p.detail ?? {};
  const name = String(p.name ?? '').trim() || '공공데이터';
  const hh = Number(String(d.households ?? '').replace(/[^0-9]/g, '')) || null;
  // 리드 메모 — 출처·기준일·시행·시공·세대수·입주 예정·분양 문의·공고 주소(값 있는 줄만)
  const facts = [`${p.source_name}(데이터 기준일 ${p.base_date})에서 넘김`, d.developer && `시행: ${d.developer}`, d.builder && `시공: ${d.builder}`, hh && `규모: ${hh.toLocaleString('ko-KR')}세대`,
    d.moveIn && `입주 예정: ${String(d.moveIn).slice(0, 7)}`, d.inquiry && `분양 문의: ${d.inquiry}`, p.address && `주소: ${p.address}`, d.url && `공고: ${d.url}`, i.note && `메모: ${i.note}`].filter(Boolean) as string[];
  const due = ymd(new Date(Date.now() + 3 * 864e5)); // 업무 마감 = 3일 뒤(다른 탭과 같음)
  const prev = cur?.data?.handoff_prev_status ?? p.status ?? 'new';
  const leadId = await sql.begin(async (tx) => {
    const [l] = await tx<{ id: string }[]>`insert into sales_leads (tenant, name, status, facility_type, region, owner_id, phone, memo, src, next_contact_date, scale)
      values (${t}, ${name}, '신규리드', ${p.category ?? null}, ${p.sido ?? null}, ${ids[0]}, ${pick(d, 'inquiry') ?? null}, ${facts.join('\n')},
        ${tx.json({ from: 'prospect', id: String(id), source: p.source_code, handoff: true, assignees: ids, by: u.id })}, ${due}, ${hh ? `${hh}세대` : null}) returning id`;
    await tx`insert into sales_status_log (tenant, lead_id, from_status, to_status, reason, changed_by) values (${t}, ${l.id}, null, '신규리드', ${`영업 진행으로 넘김(공공데이터 · 담당 ${people.map((x) => x.name).join('·')})`}, ${u.id})`;
    const data = { ...(cur?.data ?? {}), status: HANDOFF_STATUS, lead_id: l.id, handoff_by: u.id, handoff_at: new Date().toISOString(), assignees: ids, handoff_prev_status: prev === 'lead' ? 'new' : prev };
    await tx`insert into sales_work_records (tenant, src_tbl, src_id, ref_id, status, lead_id, data) values (${t}, ${PROSPECT_TBL}, ${String(id)}, ${String(id)}, ${HANDOFF_STATUS}, ${l.id}, ${tx.json(data)})
      on conflict (tenant, src_tbl, src_id) do update set status = excluded.status, lead_id = excluded.lead_id, data = excluded.data, updated_at = now()`;
    await tx`insert into tenant_prospects (tenant, prospect_id, status, updated_by) values (${t}, ${id}, 'lead', ${u.id})
      on conflict (tenant, prospect_id) do update set status = 'lead', updated_by = excluded.updated_by, updated_at = now()`;
    return l.id;
  });
  const { createTask } = await import('../tasks');
  const link = `/s/sales/hub?tab=prospects&pq=${encodeURIComponent(name)}`;
  const task = await createTask(u, { title: `[영업] ${name} — 검토·첫 연락`, description: `공공데이터(${p.source_name})에서 영업 진행으로 넘어온 건입니다. 내용을 검토하고 첫 연락을 하세요.\n${facts.join('\n')}\n원천: ${link}\n리드: /s/sales/leads?id=${leadId}`,
    space: 'sales', assigneeId: ids[0], coAssigneeIds: ids.slice(1), requestedById: u.id, dueDate: due, approvalRequired: false, tags: ['영업', '공공데이터'] } as never, { quiet: ids.length === 1 && ids[0] === u.id, skipQuota: true });
  await sql`update tasks set sales_ref = ${sql.json({ kind: 'prospect', id: String(id), name, leadId, handoff: true })}, lead_id = ${leadId} where id = ${task.id}`;
  await sql`update sales_leads set src = coalesce(src, '{}'::jsonb) || ${sql.json({ taskIds: [task.id], eventIds: [] })} where id = ${leadId}`;
  await (await import('../log')).audit(sql, u.id, 'sales.prospect_handoff', 'prospect', String(id), { leadId, assignees: ids, force: !!i.force }).catch(() => {});
  await notify(sql, { userIds: ids.filter((x) => x !== u.id), type: 'assigned', space: 'sales', title: `영업 배정: ${name.slice(0, 60)}`, body: `${u.name}님이 공공데이터를 영업 진행으로 넘겼습니다. ${Number(due.slice(5, 7))}/${Number(due.slice(8, 10))}까지 검토하고 첫 연락을 해 주세요`, link: `/s/sales/leads?id=${leadId}`, entityType: 'sales_lead', entityId: leadId, actorId: u.id, push: true, dedupeKey: `sales:handoff:${leadId}` } as never).catch(() => {});
  return { leadId, status: HANDOFF_STATUS, taskIds: [task.id], eventIds: [] as string[], eventErrors: [] as string[], due, dates: [] as { label: string; day: string }[], files: 0 };
}
