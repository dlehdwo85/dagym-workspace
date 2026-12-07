-- #244(데스크톱 12/08) 자료실 부서별 나누기 C 8번: 아래 부서·팀이 위 부서 자료를 '보기만' 하는 설정. 추가형(지우거나 바꾸는 칸 없음).
-- library_down_view = 이 부서·팀 뿌리의 자료를 아래 부서·팀 구성원도 봄(기본 꺼짐 — 지금 동작 그대로). 대표·관리자만 바꾸고 감사 기록에 남김.
-- 켜도: 기밀 자료·격리 팀 구성원·내 파일·주요 자료 보관함은 그대로 막힘, 옆 부서는 안 보임, 보기만(올리기·정리 권한은 그대로).
alter table teams add column if not exists library_down_view boolean not null default false;
