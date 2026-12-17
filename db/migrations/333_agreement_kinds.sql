-- 대표 12/17 "계약 종류 칸을 사용자가 만들고 이름을 바꾸며 정리할 수 있도록": 회사별 계약 종류 목록
--  · 기본 종류(고객 계약·임대차·용역·구매·근로·비밀유지·기타)는 행이 없으면 기본 이름·순서 그대로 — 행이 있으면 이름·순서·숨김을 덮어씀
--  · 새 종류는 key 가 'c' 로 시작. 근로(employment)·기타(other)는 지울 수 없음(근로 = 인사 보호, 기타 = 지운 종류의 계약이 가는 곳)
-- 되돌릴 때: update agreements set kind = 'other' where kind like 'c%'; drop table agreement_kinds;
create table if not exists agreement_kinds (
  tenant text not null,
  key text not null,
  label text not null,
  sort int not null default 0,
  hidden boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  primary key (tenant, key)
);
