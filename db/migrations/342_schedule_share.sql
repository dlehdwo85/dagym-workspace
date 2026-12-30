-- 대표 12/30 '내 일정 공개 범위': 계정마다 내 캘린더 일정을 회사 전체에 열지 고른다.
-- 비어 있음 = 회사 규칙대로(지금과 같음 — 본사 사람끼리 · '자기 부서·팀만'이면 자기 부서·팀 사람). 'company' = 같은 회사 사람 누구나(비공개 일정은 '바쁨'으로만, 격리 팀은 그대로 막힘).
alter table user_settings add column if not exists schedule_share text check (schedule_share in ('company'));
