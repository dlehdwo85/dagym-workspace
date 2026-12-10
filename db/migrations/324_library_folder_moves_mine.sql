-- #287(대표 12/10 "내 파일에서 본사파일로 옮기는 방법이 보이지 않습니다"): 내 파일에서 꺼내 본사·부서·팀으로 옮긴 것도
-- 같은 옮기기 기록(되돌리기)에 남김 — 출발지 종류에 'mine'(내 파일)만 더함. 기존 기록·받는 곳 규칙은 그대로.
alter table library_folder_moves drop constraint if exists library_folder_moves_from_scope_check;
alter table library_folder_moves add constraint library_folder_moves_from_scope_check check (from_scope in ('company', 'team', 'mine'));
