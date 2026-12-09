/** #265·#270 업무·캘린더는 처음에 내 주 소속 팀으로 시작한다.
 *  이 기기 설정 wos_team_default=all 이면 처음부터 전체(공용 PC·화면 시험용 브라우저). */
export const allFirst = () => {
  try { return typeof window !== 'undefined' && localStorage.getItem('wos_team_default') === 'all'; } catch { return false; }
};
