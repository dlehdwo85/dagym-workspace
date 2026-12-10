-- #289 (데스크톱 12/10: 폴더째 올리기에 프로그램 폴더의 로그 파일 등 283건이 딸려 옴 → '폴더 통째로 휴지통' 길)
-- 지운 사람 — 폴더째 지운 직후 [되돌리기]는 지운 본인이 하루 안에만
alter table library_files add column if not exists deleted_by uuid references users(id) on delete set null;
