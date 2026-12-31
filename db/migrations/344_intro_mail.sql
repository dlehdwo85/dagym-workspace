-- 대표 12/31 '소개 메일 창구': 소개 화면에서 이메일을 남기고 광고성 정보 수신에 동의한 사람에게 워크인 소개 메일을 1통만 보낸다.
-- 개인정보는 이메일·접속 주소. 신청한 날부터 30일 뒤 줄을 지운다(정기 실행). 그동안은 같은 사람에게 다시 보내지 않는다.
-- 수신 거부하면 주소·접속 주소·동의 기록을 바로 지우고 addr_key 와 처리 시각만 남겨 계속 막는다.
create table if not exists intro_mail_requests (
  id uuid primary key default gen_random_uuid(),
  addr_key text not null unique,                 -- 서버 비밀값으로 바꾼 주소(별칭은 한 사람으로) — 값만 보고는 주소를 알 수 없음
  email text,                                    -- 보낸 주소(수신 거부하면 비움)
  consent text not null default '',              -- 동의할 때 화면에 보인 문구 그대로(광고성 정보 수신 동의 기록)
  created_ip text,
  tries int not null default 1,                  -- 보내 본 횟수(못 보낸 것도 한도에 셈)
  created_at timestamptz not null default now(), -- 동의한 때
  sent_at timestamptz,
  failed_at timestamptz,                         -- 발송 서비스가 거절함 → 바로 다시 신청할 수 있음
  unsubscribed_at timestamptz
);
create index if not exists intro_mail_requests_created_idx on intro_mail_requests (created_at);
