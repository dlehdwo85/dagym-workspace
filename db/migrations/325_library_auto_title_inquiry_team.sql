-- #288 (대표 12/10 "기존 파일명 그대로 정리되길 희망합니다" · "영업에서 넘어온 업무 문의 사항들은 본사로 배정할 수 있는 방법")
-- ① 자료실 AI 정리가 제목을 새로 짓는지 — 회사 설정, 기본 꺼짐(제목 = 올린 파일 이름 그대로)
alter table tenants add column if not exists library_auto_title boolean not null default false;
-- ② 문의 유형별 배정 부서·팀(비우면 본사 → 주 담당자의 주 소속 팀)
alter table inquiry_settings add column if not exists team_id uuid references teams(id) on delete set null;
