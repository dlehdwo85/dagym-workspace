-- 대표 12/28 "대부분 회사 네이버메일 계정으로 들어옴" → "네, 자동으로 만들어줘": 회사 메일함(받은편지함)에서 새 문의 메일을 자동으로 가져와 문의 업무로.
-- 추가형. 회사 메일 계정(mail_accounts)의 같은 앱 비밀번호로 IMAP 읽기 전용 접속 — 읽음 표시·삭제·이동 안 함.
-- 상태(어디까지 봤는지)는 메일 발송 상태(mail_accounts.last_ok_at/last_error)와 섞지 않고 여기에 따로 둔다.
create table if not exists mail_inquiry_import (
  tenant text primary key,
  enabled boolean not null default false,
  imap_host text,                            -- 비우면 메일 종류(네이버 등) 기본 주소
  imap_port int check (imap_port between 1 and 65535),
  imap_secure boolean not null default true,
  uid_validity bigint,                       -- 메일함이 바뀌면(번호 체계 초기화) 처음부터(최근 3일) 다시
  last_uid bigint,                           -- 여기까지 처리한 메일 번호
  fail_uid bigint,                           -- 같은 메일에서 AI 판단이 계속 실패하면 3번째에 업무 없이 'AI 판단 못 함'으로 넘긴다
  fail_count int not null default 0,
  account_key text,                          -- 켤 때의 회사 메일 계정(메일 종류|받는 서버|로그인) — 바뀌면 자동으로 끄고 다시 확인받는다
  last_checked_at timestamptz,
  last_ok_at timestamptz,
  last_error text,
  imported_count int not null default 0,
  enabled_at timestamptz,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- 처리한 메일 기록(같은 메일 두 번 등록 방지·관리 화면 최근 목록). 문의가 아닌 메일은 제목·보낸 사람·내용을 남기지 않고 분류만.
-- 확실한 문의만 업무(inquiry). 애매함(unsure)·AI 판단 못 함(held)은 업무를 만들지 않고 제목만 — 관리 화면(다짐 슈퍼관리자)에서 확인.
create table if not exists mail_inquiry_messages (
  id uuid primary key default gen_random_uuid(),
  tenant text not null,
  uid_validity bigint not null,
  uid bigint not null,
  message_id text,
  received_at timestamptz,
  decision text not null check (decision in ('inquiry', 'unsure', 'held', 'not_inquiry', 'skipped', 'duplicate')),
  reason text,
  subject text,
  inquiry_id uuid references inquiries(id) on delete set null,
  task_id uuid references tasks(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (tenant, uid_validity, uid)
);
create unique index if not exists mail_inquiry_messages_msgid on mail_inquiry_messages (tenant, message_id) where message_id is not null;
create index if not exists mail_inquiry_messages_recent on mail_inquiry_messages (tenant, created_at desc);
