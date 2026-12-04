-- #217 (대표 12/05 '무료 방식이 나올 때까지 기다림' · 데스크톱 추천안 · 손님은 동의 체크하면 포함 — 대표 '추천대로') AI 회의록 기본 = 기기 받아쓰기
--  · 회의록을 켜면 참가자마다 자기 기기(브라우저 음성 인식)가 자기 마이크 말만 받아 적어 [이름·시각·문장]을 올린다 — 녹음 파일·받아쓰기 비용 없음
--  · 회의록을 만들면 줄을 시간순으로 합쳐(울림으로 두 번 들어간 줄은 하나만) 요약하고, 줄은 지운다(받아쓴 글은 회의록에 남음)
--  · 녹음 받아쓰기(#208, OpenAI)는 '고급' — 회사 기능 minutes_audio(운영사가 켬, 기본 꺼짐)일 때만
--  · 회사 월 녹음 한도(분)는 녹음 받아쓰기만 센다(event_minutes.source = 'audio')
-- 되돌릴 때: drop table meeting_lines; alter table meetings drop column minutes_mode, drop column minutes_run; alter table meeting_participants drop column minutes_ok; alter table event_minutes drop column source;
alter table meetings add column if not exists minutes_mode text check (minutes_mode in ('device', 'audio'));
alter table meetings add column if not exists minutes_run uuid;
alter table meeting_participants add column if not exists minutes_ok boolean;
alter table event_minutes add column if not exists source text not null default 'audio' check (source in ('audio', 'device'));
create table if not exists meeting_lines (
  id bigserial primary key,
  meeting_id uuid not null references meetings(id) on delete cascade,
  run_id uuid not null,
  participant_id uuid references meeting_participants(id) on delete set null,
  speaker text not null check (char_length(speaker) between 1 and 80),
  guest boolean not null default false,
  said_at timestamptz not null,
  body text not null check (char_length(body) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists meeting_lines_run_idx on meeting_lines (meeting_id, run_id, said_at);
create index if not exists meeting_lines_rate_idx on meeting_lines (participant_id, created_at);
