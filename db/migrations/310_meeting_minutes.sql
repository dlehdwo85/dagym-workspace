-- #208 (대표 12/05 "화상회의에서 진행한 회의내용을 정리하는 AI 기능"): 회의 화면에서 바로 AI 회의록.
-- 회의록은 회의(meetings)에도 붙는다 — 일정이 없는 즉석 회의·내 회의실·대화방 통화도 회의록을 남길 수 있게(일정 회의는 그 일정에도 함께 보임).
-- 녹음 중 표시: 누가 언제 녹음을 켰는지(참가자 모두에게 '녹음 중' — 켠 사람이 끝내거나 65분이 지나면 풀림). 할 일 후보 → 업무로 만든 것(번호 → 업무 id).
alter table event_minutes add column if not exists meeting_id uuid references meetings(id) on delete cascade;
alter table event_minutes alter column event_id drop not null;
alter table event_minutes add column if not exists todo_tasks jsonb not null default '{}'::jsonb;
create index if not exists event_minutes_meeting_idx on event_minutes (meeting_id, created_at desc) where meeting_id is not null;
alter table meetings add column if not exists minutes_by uuid references users(id) on delete set null;
alter table meetings add column if not exists minutes_at timestamptz;
