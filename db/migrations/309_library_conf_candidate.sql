-- #197 (대표 12/04 "회사 공통 → 본사 파일로 전환"): 회사 공통 전체를 본사(부서·팀)로 옮긴 자료에 '기밀 후보' 표시 (추가형)
-- 등급은 바꾸지 않음(대표가 따로 지정). 기밀로 정하거나 [표시 지우기]·되돌리기를 하면 지움. 옮기기 기록이 지워지면 표시도 사라짐.
alter table library_files add column if not exists conf_candidate uuid references library_folder_moves(id) on delete set null;
create index if not exists library_files_conf_cand_idx on library_files (tenant, team_id) where conf_candidate is not null;
