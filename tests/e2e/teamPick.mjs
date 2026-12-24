// 대표 12/24 업무 '팀별' 줄 새 모양: PC 는 칩(팀이 많으면 [모든 팀 보기 ▾] 안에), 휴대폰은 [팀: ○○ ▾] → 아래 목록
// label: '모든 팀' 또는 '팀 <이름>' — 칩이 보이면 칩을, 아니면 목록을 열어 고른다
export async function pickTeam(pg, label) {
  const row = pg.getByTestId('team-chips');
  const phone = pg.getByTestId('team-picker');
  await pg.locator('[data-testid="team-chips"]:visible, [data-testid="team-picker"]:visible').first().waitFor();
  if (await row.isVisible()) {
    const chip = row.locator('.chip-row').getByRole('button', { name: label, exact: true });
    if (await chip.count()) return chip.click();
    await row.getByTestId('team-more').click();
  } else await phone.click();
  const list = pg.getByTestId('team-pick-list');
  await list.getByRole('button', { name: label, exact: true }).click();
  await list.waitFor({ state: 'detached' });
}
