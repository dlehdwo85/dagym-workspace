-- #184 대표 12/04: 회사 설정 '직원은 자기 부서·팀 업무만 봄(본사·상위는 아래를 봄)'.
-- 켜면 본사 사람이 아닌 직원에게 ① 본사 조직에 놓인 '팀 없는 업무'의 조직 단위 길 ② 회사 전체 공유 길이 닫힌다(src/lib/access.ts ownOnlySql).
-- 자기 부서·팀 업무, 자기가 맡거나 요청한 업무, 팀장 길, 권한으로 준 보기는 그대로.
-- 기본 꺼짐 = 이미 있는 회사는 지금 동작 그대로. 새로 가입하는 회사만 가입할 때 켠다(src/lib/signup.ts).
alter table tenants add column if not exists staff_own_only boolean not null default false;
