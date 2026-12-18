-- 대표 12/18 "캘린더에 업무를 앱에서 꾹 누르면 위아래로 시간을 늘릴 수 있도록": 캘린더 업무 블록 길이(분)
-- 블록 끝 = 마감 시각, 블록 시작 = 마감 − cal_minutes. 비어 있으면 예전처럼 1시간(60분).
-- 예상 소요 시간(estimate_minutes)과는 따로 둠 — 그쪽은 업무량·일할 시간 잡기에 쓰임
alter table tasks add column if not exists cal_minutes smallint;
do $$ begin
  alter table tasks add constraint tasks_cal_minutes_range check (cal_minutes is null or cal_minutes between 15 and 1440);
exception when duplicate_object then null; end $$;
