-- 대표 12/04 확정 B(데스크톱 전달): 바로 완료가 기본 + 업무별 '검토 필수' — 켜면 담당자의 [완료]가 요청자 검토 요청으로 간다.
-- 예전 approval_required 는 옛 기본값(true)이 남은 업무가 많아(대표 11/18 뒤로 완료를 막지 않음) 다시 쓰지 않고 새 칸을 둔다. 기본 꺼짐 = 지금 동작 그대로.
alter table tasks add column if not exists review_required boolean not null default false;
