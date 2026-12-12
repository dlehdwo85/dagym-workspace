-- 대표 12/13 '게시 채널 켜고 끄기 + 상용화 때 고객이 직접 입력해 연동': 게시 도우미 채널(네이버 블로그·카카오톡 채널·네이버 플레이스)의
-- 브랜드별 주소. [채널 열기]와 [게시 확인] 주소 검사(그 채널 주소인지)에 씀. 회사(tenant) 단위 — 다른 회사에는 보이지 않음. 추가형.
create table if not exists mkt_channel_links (
  brand_id uuid not null references mkt_brands(id) on delete cascade,
  channel text not null,                 -- naver_blog · kakao_channel · naver_place
  tenant text not null references tenants(id) on delete cascade,
  url text not null,
  updated_by uuid references users(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (brand_id, channel)
);
create index if not exists mkt_channel_links_tenant on mkt_channel_links (tenant);
-- 매체 쪽 계정 상태(구글 광고 정지·메타 광고 계정 비활성 등) — 읽기 성공과 따로. null = 정상이거나 모름
alter table mkt_ad_accounts add column if not exists platform_status text;
alter table mkt_ad_accounts add column if not exists platform_status_at timestamptz;
