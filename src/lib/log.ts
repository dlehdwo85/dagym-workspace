import { db, type Sql } from './db';

/** opt.dedupeKey: 부르는 쪽이 이미 하루 한 번 등으로 거른 알림 — 30분 묶음 대신 이 열쇠로(대표 12/31 끝내 못 받은 공공데이터) */
export async function logError(source: string, err: unknown, context: Record<string, unknown> = {}, opt: { dedupeKey?: string } = {}) {
  const e = err as Error;
  console.error(`[${source}]`, e?.message ?? err, context);
  try {
    await db()`insert into error_logs (source, message, stack, context)
      values (${source}, ${String(e?.message ?? err).slice(0, 2000)}, ${e?.stack?.slice(0, 8000) ?? null}, ${db().json(context as never)})`;
  } catch {
    // DB 장애 시에도 원래 오류 처리를 막지 않는다
  }
  // V15 오류 알림: 플랫폼 운영자에게만(#104 ③ — 고객사 관리자에게는 가지 않음) 같은 출처는 30분에 1번(앱 푸시·알림함)
  try {
    const sql = db();
    const admins = await (await import('./superAdmin')).platformAdminIds(sql); // 142차 후속: 슈퍼관리자만(설정이 비면 플랫폼 운영자 모두)
    if (admins.length) {
      const { notify } = await import('./notifications');
      await notify(sql, { userIds: admins, type: 'server_error', title: `서버 오류 (${source})`, body: String(e?.message ?? err).slice(0, 140), link: '/admin/ops',
        entityType: null as never, entityId: null as never, actorId: null, dedupeKey: opt.dedupeKey ?? `err:${source}:${Math.floor(Date.now() / 1800000)}` });
    }
  } catch {}
}

export async function activity(
  sql: Sql,
  entityType: 'task' | 'event' | 'attachment' | 'project' | 'contact',
  entityId: string,
  actorId: string | null,
  action: string,
  changes: Record<string, unknown> = {},
) {
  await sql`insert into activities (entity_type, entity_id, actor_id, action, changes)
    values (${entityType}, ${entityId}, ${actorId}, ${action}, ${sql.json(changes as never)})`;
}

export async function audit(
  sql: Sql,
  actorId: string | null,
  action: string,
  targetType: string | null,
  targetId: string | null,
  detail: Record<string, unknown> = {},
  ip: string | null = null,
) {
  await sql`insert into audit_logs (actor_id, action, target_type, target_id, detail, ip)
    values (${actorId}, ${action}, ${targetType}, ${targetId}, ${sql.json(detail as never)}, ${ip})`;
}
