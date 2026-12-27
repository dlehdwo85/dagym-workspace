-- 대표 12/27: '움직여야 하는 현장설명회 같은 일정은 캘린더에 빨간색으로(지금은 초록색)'
-- 새로 만드는 현장설명회 일정은 코드(bidTasks.bidEventColor)가 #d50000 을 넣는다. 이미 만들어진 현장설명회 일정 중 색을 따로 고르지 않은 것(color 비어 있음)만 같은 빨간색으로.
-- 사람이 직접 고른 색은 건드리지 않는다. 제목 모양: '[입찰] 현장설명회 · …', '[입찰] 현장설명회(필수) · …', 예전 '[영업] 현장설명회 · …'
update events set color = '#d50000'
where color is null and deleted_at is null
  and (title like '[입찰] 현장설명회%' or title like '[영업] 현장설명회%')
  and calendar_id in (select id from calendars where type = 'company'); -- 입찰 넘기기가 만드는 회사 공용 캘린더 일정만(같은 제목의 개인 일정은 그대로)
