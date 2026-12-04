-- 12/04 대표 승인(화상회의 메뉴·사용량 표시): 회사별 화상회의 사용(사람·분)을 날짜별로 쌓아 둠 (추가형)
-- 참가 기록(meeting_participants.seconds)은 한 회의 주소를 여러 달 다시 쓰면(반복 일정·내 고정 회의실) 달을 나눌 수 없고, 끝난 회의는 90일 뒤 지워지므로
-- 나갈 때마다 머문 초를 '나간 날(서울 날짜)'에 더해 둔다. 영상 서버 요금제(포함량) 대비 %·80% 알림에 씀.
create table if not exists meeting_usage_daily (
  tenant text not null references tenants(id) on delete cascade,
  day date not null,                 -- 서울 날짜
  seconds bigint not null default 0, -- 그날 나간 참가자들이 머문 초의 합(사람·초)
  sessions int not null default 0,   -- 그날 끝난 참가 횟수
  primary key (tenant, day)
);
-- 지금까지의 참가 기록을 한 번 옮김(마지막으로 나간 날에) — 이미 줄이 있으면 건드리지 않음
insert into meeting_usage_daily (tenant, day, seconds, sessions)
select m.tenant, (coalesce(p.left_at, p.last_joined_at, p.first_joined_at, p.created_at) at time zone 'Asia/Seoul')::date, sum(p.seconds), count(*)
from meeting_participants p join meetings m on m.id = p.meeting_id
where p.seconds > 0
group by 1, 2
on conflict (tenant, day) do nothing;
