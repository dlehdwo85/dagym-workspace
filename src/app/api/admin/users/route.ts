import { handler, body, clientIp } from '@/lib/api';
import { db } from '@/lib/db';
import { menuLevelOfMany, requireMenu } from '@/lib/menuPerms';
import type { Role } from '@/lib/types';
import { homeTenants, inviteInput, inviteUser } from '@/lib/admin';
import { leftItemCounts } from '@/lib/offboard';

export const GET = handler(async ({ user }) => {
  await requireMenu(user, 'admin_users', 'view');
  const sql = db();
  const users = await sql`
    select u.id, u.tenant, u.email, u.name, u.title, u.title_short, u.role, u.status, u.last_login_at, u.created_at, u.is_demo, u.left_at::text as left_at, u.rejoin_until::text as rejoin_until, u.handover_to,
      -- #211 ② 퇴사자 탭: 인수인계 받은 사람 · 퇴사 처리한 사람
      (select x.name from users x where x.id = u.handover_to) as handover_name, (select x.name from users x where x.id = u.left_by) as left_by_name,
      u.left_teams, -- #215 퇴사 당시 소속 팀(퇴사 처리 때 적어 둠, 그 전 퇴사자는 null)
      -- #216 쓰는 공간(팀 기본 + 개인 예외) · 개인 예외 · 메뉴 권한 개인 예외 수
      (select e.spaces from space_members_eff e where e.user_id = u.id) as spaces,
      (select coalesce(jsonb_object_agg(x.space, x.enabled), '{}') from space_exceptions x where x.user_id = u.id) as space_ex,
      (select count(*)::int from menu_user_perms p where p.user_id = u.id) as menu_ex,
      -- #212 담당 현장(숨긴 현장 빼고, 현장 목록 순서)
      (select coalesce(array_agg(us.site_id order by s.sort, s.name), '{}') from user_sites us join branch_sites s on s.id = us.site_id and not s.hidden where us.user_id = u.id) as site_ids,
      coalesce(array_agg(m.org_unit_id) filter (where m.org_unit_id is not null), '{}') as org_unit_ids,
      (select count(*)::int from sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > now()) as active_sessions,
      (select max(i.expires_at) from invitations i where i.user_id = u.id and i.accepted_at is null and i.revoked_at is null) as invite_expires_at,
      -- 대표 11/20 #1083: 마지막 초대 메일 결과(보냄·못 보냄·시각). to_jsonb 로 읽어 267 마이그레이션 전에도 오류 없이 null
      (select jsonb_build_object('status', to_jsonb(i)->>'mail_status', 'at', to_jsonb(i)->>'mail_at') from invitations i where i.user_id = u.id and i.accepted_at is null and i.revoked_at is null order by i.created_at desc limit 1) as invite_mail,
      -- 295차 #839: 아이폰 앱은 이메일·비밀번호 로그인만 — 카카오·네이버로만 가입해 비밀번호가 없는 사람은 관리자가 재설정 링크를 보내야 함(값은 안 보냄, 있다/없다만)
      (select coalesce(array_agg(distinct ui.provider order by ui.provider), '{}') from user_identities ui where ui.user_id = u.id) as social, u.password_hash is not null as has_password,
      (select coalesce(json_agg(json_build_object('id', t.id, 'name', t.name, 'kind', t.kind, 'path', tp.path, 'primary', tm.is_primary, 'lead', tm.is_lead, 'bundle', (select b.name from perm_bundles b where b.id = t.bundle_id and not b.archived)) order by tm.is_primary desc, tp.path), '[]')
        from team_members tm join teams t on t.id = tm.team_id and not t.archived
        join lateral (with recursive up as (select t.id, t.parent_id, t.name::text as path union all select p.id, p.parent_id, p.name || ' › ' || up.path from teams p join up on p.id = up.parent_id)
          select path from up where parent_id is null limit 1) tp on true
        where tm.user_id = u.id) as teams
    from users u left join memberships m on m.user_id = u.id
    where u.tenant = any(${homeTenants(user)}) and u.deleted_at is null -- #211 ① 지운 계정은 목록에서 뺌
    group by u.id order by u.status = 'active' desc, u.name`;
  // #215 퇴사자 표: 아직 넘기지 않은 자료(사람별 항목·개수)
  const leftIds = users.filter((u) => u.status === 'left').map((u) => u.id as string);
  const left = leftIds.length ? await leftItemCounts(leftIds) : {};
  // #216 공간을 어느 부서·팀에서 받는지(사람 설정 ④ · 목록 공간 칸)
  const from = await (await import('@/lib/spaces')).teamSpaceSources(sql, users.map((u) => u.id as string));
  // #221(대표 12/05): 사람 목록에 '기밀 열람 가능/불가' — 기밀 자료 열람 단계(개인 지정 > 묶음 > 역할 기본)
  const conf = await menuLevelOfMany(sql, users.filter((u) => u.status !== 'left').map((u) => ({ id: u.id as string, role: u.role as Role, tenant: u.tenant as string, is_demo: u.is_demo as boolean })), 'confidential');
  return { users: users.map((u) => ({ ...u, space_from: from[u.id as string] ?? { sales: [], marketing: [] }, ...(conf[u.id as string] ? { confidential: conf[u.id as string] } : {}), ...(u.status === 'left' ? { left_items: left[u.id as string] ?? [] } : {}) })) };
});

export const POST = handler(async ({ req, user }) => {
  const i = await body(req, inviteInput);
  return inviteUser(user, i, clientIp(req));
});
