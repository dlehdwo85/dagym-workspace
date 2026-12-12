/**
 * #212 담당 현장(데스크톱 12/05 · 대표 확정) — 서버 쪽.
 *  - 현장 목록 = 지점 보고의 현장 목록(branch_sites, 숨김 빼고) — 한 곳에서 관리. 줄임 이름(short_name)은 비우면 자동 제안.
 *  - 사람마다 담당 현장 여러 곳(user_sites). 표시·담당 후보 정렬용이고 **보는 권한과는 상관없음**(업무·자료 보기 조건은 그대로 부서·팀).
 *  - 현장 목록이 없는 회사는 모두 빈 값 — 화면에 아무것도 안 생긴다.
 */
import { z } from 'zod';
import { db, type Sql } from './db';
import { badRequest } from './errors';
import { audit } from './log';
import { shortOf, type SiteRef } from './siteLabel';
import { tenantOf, type SessionUser } from './types';

export async function tenantSites(tenant: string, sql: Sql): Promise<SiteRef[]> {
  const rows = await sql<{ id: string; name: string; short_name: string | null }[]>`
    select id, name, short_name from branch_sites where tenant = ${tenant} and not hidden order by sort, name`;
  return rows.map((r) => ({ id: r.id, name: r.name, short: shortOf({ name: r.name, short: r.short_name }) }));
}

/** 사람 id → 담당 현장 id(현장 목록 순서) — 숨긴 현장은 빼고 */
export async function userSiteIds(tenant: string, sql: Sql): Promise<Map<string, string[]>> {
  const rows = await sql<{ user_id: string; site_id: string }[]>`
    select us.user_id, us.site_id from user_sites us join branch_sites s on s.id = us.site_id and not s.hidden
    where us.tenant = ${tenant} order by s.sort, s.name`;
  const m = new Map<string, string[]>();
  for (const r of rows) m.set(r.user_id, [...(m.get(r.user_id) ?? []), r.site_id]);
  return m;
}

/** 담당 현장 바꾸기(숨긴 현장 배정은 그대로 둠) — 이 회사의 숨기지 않은 현장만 */
export async function setUserSites(tx: Sql, tenant: string, userId: string, siteIds: string[]) {
  const ids = [...new Set(siteIds)];
  if (ids.length && (await tx`select id from branch_sites where id = any(${ids}::uuid[]) and tenant = ${tenant} and not hidden`).length !== ids.length) throw badRequest('없는 현장이 들어 있습니다');
  await tx`delete from user_sites where user_id = ${userId} and site_id in (select id from branch_sites where tenant = ${tenant} and not hidden)`;
  for (const s of ids) await tx`insert into user_sites (user_id, site_id, tenant) values (${userId}, ${s}, ${tenant}) on conflict do nothing`;
}

// ---------------- #219(대표 12/05 '담당자별 운영 현장은 보고가 아니라 사용자 관리에서'): 사용자 관리 › 부서·팀 › 현장 ----------------
// 현장 추가·이름·줄임 이름·숨김·순서·지우기 + 현장마다 담당 직원.
// #297(대표 12/12 승인 '옮겨 주세요', 로컬 31da8e6): 지점 보고 작성 담당(자기 지점만)·검토 담당(모든 지점)도 여기서 — 보고 화면 [보고 지점]은 읽기만.
// 권한·다짐 전용 스위치·이름 겹침·보고서 있는 현장 지우기 막기는 지점 보고 목록 저장과 같은 규칙(같은 함수)
export async function adminSites(u: SessionUser) {
  const { branchSetup } = await import('./branchReport'); // 꺼진 회사·체험 404 · 관리자만
  const s = await branchSetup(u);
  const sql = db();
  const people = new Set(s.users.map((x: { id: string }) => x.id));
  const rows = await sql<{ user_id: string; site_id: string }[]>`select user_id, site_id from user_sites where tenant = ${tenantOf(u)}`;
  return {
    sites: s.sites.map((x: { id: string; name: string; short_name: string | null; hidden: boolean; reports: number; writer_user_id: string | null; reviewer_user_id: string | null }) => ({ id: x.id, name: x.name, short_name: x.short_name, short: shortOf({ name: x.name, short: x.short_name }),
      hidden: x.hidden, reports: x.reports, userIds: rows.filter((r) => r.site_id === x.id && people.has(r.user_id)).map((r) => r.user_id),
      writerUserId: x.writer_user_id, reviewerUserId: x.reviewer_user_id })),
    users: s.users.map((x: { id: string; name: string; title: string | null }) => ({ id: x.id, name: x.name, title: x.title })),
  };
}
export const adminSitesInput = z.object({ sites: z.array(z.object({ id: z.string().uuid().optional(), name: z.string().trim().min(1).max(60),
  shortName: z.string().trim().max(12).nullable().optional(), hidden: z.boolean().default(false),
  /** 이 현장 담당 직원(재직·초대 중) — 보내지 않으면 그대로. 퇴사자 배정 기록은 남김(복직 대비) */
  userIds: z.array(z.string().uuid()).max(500).optional(),
  /** #297 지점 보고 작성·검토 담당(각 1명, null = 비움) — 보내지 않으면 그대로 */
  writerUserId: z.string().uuid().nullable().optional(), reviewerUserId: z.string().uuid().nullable().optional() })).max(100) });
export async function saveAdminSites(u: SessionUser, i: z.infer<typeof adminSitesInput>, ip: string | null) {
  const sql = db(); const tn = tenantOf(u);
  const all = [...new Set(i.sites.flatMap((x) => [...(x.userIds ?? []), x.writerUserId, x.reviewerUserId]).filter(Boolean) as string[])];
  const { saveBranchSetup } = await import('./branchReport');
  if (all.length && (await sql`select id from users where id = any(${all}::uuid[]) and tenant = ${tn} and status in ('active', 'invited') and not is_demo`).length !== all.length) {
    await adminSites(u); // 권한 확인이 먼저(다른 회사·직원은 404·403)
    throw badRequest('담당은 이 회사 직원만 정할 수 있습니다');
  }
  const saved = await saveBranchSetup(u, { sites: i.sites.map(({ userIds: _, writerUserId: _w, reviewerUserId: _r, ...x }) => x) }, ip, { keepPeople: true });
  const norm = (x: string) => x.replace(/\s+/g, ' ').trim();
  let changed = 0, report = 0;
  await sql.begin(async (tx) => {
    for (const x of i.sites) { // #297 지점 보고 작성·검토 담당(보낸 칸만)
      if (x.writerUserId === undefined && x.reviewerUserId === undefined) continue;
      const site = saved.sites.find((s: { name: string }) => s.name === norm(x.name)) as { id: string; writer_user_id: string | null; reviewer_user_id: string | null } | undefined;
      if (!site) continue;
      const v = { ...(x.writerUserId !== undefined ? { writer_user_id: x.writerUserId } : {}), ...(x.reviewerUserId !== undefined ? { reviewer_user_id: x.reviewerUserId } : {}) };
      if ((v.writer_user_id !== undefined && v.writer_user_id !== site.writer_user_id) || (v.reviewer_user_id !== undefined && v.reviewer_user_id !== site.reviewer_user_id)) {
        await tx`update branch_sites set ${tx(v)} where id = ${site.id} and tenant = ${tn}`; report++;
      }
    }
    for (const x of i.sites) {
      if (!x.userIds || x.hidden) continue; // 숨긴 현장 배정은 그대로
      const site = saved.sites.find((s: { name: string }) => s.name === norm(x.name)) as { id: string } | undefined;
      if (!site) continue;
      const ids = [...new Set(x.userIds)];
      changed += (await tx`delete from user_sites where site_id = ${site.id} and not (user_id = any(${ids}::uuid[]))
        and user_id in (select id from users where tenant = ${tn} and status in ('active', 'invited') and not is_demo)`).count;
      for (const uid of ids) changed += (await tx`insert into user_sites (user_id, site_id, tenant) values (${uid}, ${site.id}, ${tn}) on conflict do nothing`).count;
    }
  });
  if (changed) await audit(sql, u.id, 'sites.assign', 'tenant', null, { changed }, ip);
  if (report) await audit(sql, u.id, 'branch_report.people', 'tenant', null, { sites: report }, ip);
  return adminSites(u);
}
