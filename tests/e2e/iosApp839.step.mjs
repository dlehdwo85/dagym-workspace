// 294차 #839 App Store 심사 거절(10/28) — 아이폰 앱은 로그인만: 카카오·네이버·구글 로그인·가입 링크·무료 체험 문구 없음,
// 가입·소개 주소는 로그인으로 · 안드로이드 앱은 가입 주소 그대로
import assert from 'node:assert/strict';

export async function iosApp839({ browser, BASE, devices }) {
  const ios = await browser.newContext({ ...devices['iPhone 13'], userAgent: `${devices['iPhone 13'].userAgent} WorkInApp`, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
  const p = await ios.newPage();
  await p.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await p.getByTestId('invite-only').getByText('계정은 회사 관리자의 초대로 만들어집니다.').waitFor();
  await p.getByTestId('ios-password-hint').waitFor();
  assert.equal(await p.getByTestId('to-signup').count(), 0, '가입(무료 체험) 링크 없음');
  assert.equal(await p.getByTestId('login-app-get').count(), 0, '로컬 37번: 앱 안 로그인에는 앱 받기 줄 없음');
  assert.equal(await p.getByTestId('social-buttons').count(), 0, '카카오·네이버·구글·Apple 로그인 없음(대표 11/19: 이메일 로그인만)');
  assert.deepEqual(await p.evaluate(() => fetch('/api/auth/oauth/providers').then((r) => r.json()).then((j) => j.providers)), [], '아이폰 앱: 소셜 단추 목록이 빔');
  // #266(데스크톱 12/09): 로그인 실패 뒤 '소셜로 가입했다면 비밀번호 없음 → [비밀번호 만들기 메일 받기]' · 계정이 없어도 같은 답
  await p.locator('input[type=email]').fill('nobody266@none.test');
  await p.locator('input[type=password]').fill('wrong-pass-266');
  await p.locator('button[type=submit]').click();
  await p.getByTestId('pw-mail-hint').getByText('카카오·네이버·구글로 가입하셨다면 비밀번호가 없습니다', { exact: false }).waitFor();
  await p.getByTestId('pw-mail-err').click();
  await p.getByTestId('pw-mail-msg').getByText(/메일을 보냈습니다|메일을 보낼 수 없습니다/).waitFor();
  assert.equal(await p.getByText(/무료|체험|요금/).count(), 0, '무료·체험·요금 글자 없음');
  for (const path of ['/signup', '/welcome']) {
    await p.goto(`${BASE}${path}`);
    await p.waitForURL((u) => u.pathname === '/login');
  }
  await ios.close();
  // 아이패드 가로(왼쪽 소개 판이 보이는 폭): 무료 체험 문구 없음
  const ipad = await browser.newContext({ viewport: { width: 1180, height: 820 }, userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) WorkInApp', locale: 'ko-KR' });
  const q = await ipad.newPage();
  await q.goto(`${BASE}/login`, { waitUntil: 'networkidle' });
  await q.getByText('회사 관리자가 초대한 계정으로 로그인').waitFor();
  assert.equal(await q.getByText(/무료|체험/).count(), 0, '아이패드 앱도 무료 체험 문구 없음');
  await ipad.close();
  // 352차 #942(대표 11/04): 안드로이드 앱도 앱 안 가입(/signup)은 로그인으로 — 가입·결제는 웹에서
  const and = await browser.newContext({ ...devices['Pixel 7'], userAgent: `${devices['Pixel 7'].userAgent} WorkInApp`, locale: 'ko-KR' });
  const a = await and.newPage();
  await a.goto(`${BASE}/signup`);
  assert.equal(new URL(a.url()).pathname, '/login', '안드로이드 앱도 가입 주소는 로그인으로(352차 #942)');
  // 298차 #861: 안드로이드 앱 가입 화면에도 카드·요금제 말 없음 · 요금 안내가 있는 소개 화면은 로그인으로
  await a.locator('h1').first().waitFor(); await a.waitForLoadState('networkidle').catch(() => {});
  assert.equal(await a.getByText(/카드|요금제|결제/).count(), 0, '안드로이드 앱 가입 화면: 카드·요금제·결제 말 없음');
  await a.goto(`${BASE}/welcome`);
  assert.equal(new URL(a.url()).pathname, '/login', '안드로이드 앱: 소개(요금) 화면은 로그인으로');
  await and.close();
}
