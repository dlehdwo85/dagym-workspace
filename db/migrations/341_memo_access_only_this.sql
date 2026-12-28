-- 대표 12/28 "메모관리에서 본사만 보게 하는게 불가": 부서·팀에 공유하면 늘 아래 부서·팀까지 함께 봤다(본사 = 전 직원).
-- only_this = 그 부서·팀에 직접 속한 사람만(아래 제외). 기본 false — 기존 공유는 지금처럼 아래까지. 추가형.
alter table memo_access add column if not exists only_this boolean not null default false;
