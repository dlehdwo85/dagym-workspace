-- #215 퇴사자 관리(데스크톱 12/05 · 대표 확정): 퇴사 처리 때 그 사람이 있던 부서·팀을 적어 둔다.
-- 퇴사하면 팀 소속(team_members)이 지워지므로, 퇴사자 표의 '퇴사 당시 소속 팀'은 이 칸에서 읽는다([{id, name, path}]).
-- 이 칸이 생기기 전에 퇴사한 사람은 비어 있음(화면에 '기록 없음'). 복직·다시 들이기 하면 비운다. 추가형만.
-- 되돌릴 때: alter table users drop column left_teams;
alter table users add column if not exists left_teams jsonb;
