-- 대표 12/30 일정 권한 구멍 ①: 비공개 반복 일정에서 '이후 일정'으로 나뉜 새 묶음과 '이번 일정만' 고친 회차가 비공개를 물려받지 않던 것 바로잡기.
-- 가리기만 한다(false → true). 칸 하나 추가(private_own, 기본값 false).
-- ⓪ '그 회차만 따로' 비공개로 한 것과 원본에서 물려받은 비공개를 구분하는 칸 — 아래 ②가 물려주기 전에 먼저 표시한다.
--    지금까지 회차 줄의 비공개는 누군가 그 회차를 직접 열어 켠 것뿐이다(예전 '이번 일정만' 저장은 비공개 값을 넣지 않았음) → 지금 비공개인 회차 줄 전부가 '따로 비공개'.
--    원본을 만든 사람이 '전체 일정'으로 비공개를 켰다 끄는 것으로 남의 비공개 회차가 열리거나 풀리지 않게 한다.
alter table events add column if not exists private_own boolean not null default false;
update events x set private_own = true where x.recurring_event_id is not null and x.is_private and not x.private_own;
-- ① 나뉜 새 묶음: 나눌 때 같은 트랜잭션에서 원본에 남긴 활동 기록(scope = following)과 만든 시각·만든 사람이 같은 행. 나눈 것을 또 나눈 경우까지.
--    나눌 때 화면에서 비공개를 끈 묶음(기록에 isPrivate = false)은 그대로 둔다. 나눌 때 값이 기록에 없으면(끌어서 옮긴 경우 등) 지금의 원본을 따른다 —
--    원본이 나눈 뒤에 비공개로 바뀐 경우에도 가려질 수 있지만(그때 값을 알 길이 없음), 새는 쪽보다 가리는 쪽을 택한다. 주인은 일정에서 비공개를 다시 끌 수 있다.
with recursive fixed(id) as (
  select e.id from events e where e.is_private and e.recurring_event_id is null
  union
  select n.id from activities a
    join events n on n.created_at = a.created_at and n.created_by = a.actor_id and n.recurring_event_id is null and n.id <> a.entity_id
   where a.entity_type = 'event' and a.action = 'updated' and a.changes->>'scope' = 'following' and a.changes->'fields'->>'isPrivate' = 'true'
  union
  select n.id from fixed f
    join activities a on a.entity_type = 'event' and a.entity_id = f.id and a.action = 'updated' and a.changes->>'scope' = 'following'
      and coalesce(a.changes->'fields'->>'isPrivate', 'true') <> 'false'
    join events n on n.created_at = a.created_at and n.created_by = a.actor_id and n.recurring_event_id is null and n.id <> f.id
)
update events e set is_private = true from fixed where e.id = fixed.id and not e.is_private;
-- ② '이번 일정만' 고친 회차(예외 줄): 원본이 비공개면 비공개(①에서 고쳐진 새 묶음의 회차 포함)
update events x set is_private = true from events m where x.recurring_event_id = m.id and m.is_private and not x.is_private;
