// 소개 사이트 그림(대표 10/20 16:45 · 306차 #877 '보편적인 회사 툴로 보이게'): 일반 B2B 샘플 회사(실제 데이터 아님)로 찍어 public/landing/ 에 만든다.
// 대표 12/29 '소개 페이지에 화면이 그대로 노출되고 잘려 있음': 2배 해상도 WebP 로, 알림 띠·안내 카드·떠 있는 단추를 가리고 찍는다.
//   shot-{home,tasks,calendar,sales,marketing}.webp = PC 창(폭 960, 높이는 줄·카드 경계에 맞춤) · shot-{library,approvals,messages,check}.webp = 본문만(760×510), 같은 이름-m = 휴대폰 폭 본문(390×480) · phone-*.webp = 휴대폰 폭(390×800)
//   크기를 바꾸면 src/lib/landingShots.ts 의 w·h 도 같이 맞춘다(끝에 크기를 찍어 준다). 예전 *.png 는 더 만들지 않는다(바깥에서 주소를 쓰고 있을 수 있어 파일은 그대로 둠).
// 실행: npm run build && node tests/e2e/landing-shots.mjs  (PostgreSQL 필요 · 저장 폴더를 바꾸려면 LANDING_OUT)
import { chromium } from 'playwright';
import { bootstrap, resetDb, startServer, BASE, seoulToday, testDb } from '../helpers.mjs';
import { seedSample } from './sample-seed.mjs';

await resetDb();
const srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1', SIGNUP_IP_PER_DAY: '50', CAPTURE_BLOCK: '0' }); // 316차 #886: 캡처 방지 워터마크(시연 계정 이름·날짜 사선) 없이
await bootstrap();
const sql = testDb();
const today = seoulToday();
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' }).catch(() => chromium.launch()).catch(() => chromium.launch({ channel: 'chrome' }));
try {
  const card = await browser.newPage({ viewport: { width: 640, height: 640 } }); // 316차: 샘플 회사 시안 그림(제목 카드)
  const image = async (_name, title, [r, g, b]) => {
    await card.setContent(`<html><body style="margin:0;width:640px;height:640px;display:flex;flex-direction:column;justify-content:flex-end;padding:56px;box-sizing:border-box;font-family:Pretendard,'Noto Sans KR',system-ui,sans-serif;color:#fff;background:linear-gradient(150deg,rgb(${r},${g},${b}) 0%,rgb(${Math.round(r * 0.55)},${Math.round(g * 0.55)},${Math.round(b * 0.55)}) 100%)"><div style="font-size:26px;font-weight:600;opacity:.85">하늘솔루션</div><div style="font-size:62px;font-weight:800;line-height:1.2;margin-top:12px;word-break:keep-all">${title}</div></body></html>`);
    return card.screenshot({ type: 'png' });
  };
  const seed = await seedSample(sql, today, { image }); await card.close();
  // 11/20 '자주 쓰는 기능' 구역 그림(자료실·결재·메시지·점검)용 자료: 자료실에 일반 회사 문서 몇 건(폴더별)
  for (const [folder, name, mime] of [['계약·견적', '표준 견적서 양식.xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], ['계약·견적', '거래처 기본 계약서.pdf', 'application/pdf'], ['회사 소개', '회사 소개서 2026.pdf', 'application/pdf'],
    ['회사 소개', '제품 소개 자료.pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation'], ['회의록', '11월 주간 회의록.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'], ['인사·총무', '휴가 규정.pdf', 'application/pdf']]) {
    const lf = await seed.c.ok('POST', '/api/library', { fileName: name, mimeType: mime, size: 2048, folder }).catch((e) => { console.log('library', e.message); return null; });
    if (!lf) continue;
    const buf = Buffer.alloc(2048, 32);
    await fetch(BASE + lf.upload.url, { method: 'PUT', headers: { ...lf.upload.headers, 'content-length': String(buf.length) }, body: buf });
    await seed.c.ok('POST', `/api/library/${lf.id}/complete`).catch((e) => console.log('library complete', e.message));
  }
  // 메신저 그림의 보낸 시각이 찍는 시각(밤)으로 보이지 않게 오전 업무 시간으로
  if (seed.room) { const ms = await sql`select id from chat_messages where room_id = ${seed.room} order by id`; for (const [k, m] of ms.entries()) await sql`update chat_messages set created_at = ${`${today}T09:${String(20 + k * 3).padStart(2, '0')}:00+09:00`} where id = ${m.id}`; await sql`update chat_rooms set last_message_at = ${`${today}T09:${String(20 + Math.max(0, ms.length - 1) * 3).padStart(2, '0')}:00+09:00`} where id = ${seed.room}`; }
  // 영업 단계 화면이 비어 보이지 않게 가상 거래처 몇 곳 더(소개 그림에만)
  const plus = (d) => new Date(new Date(`${today}T12:00:00+09:00`).getTime() + d * 864e5).toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' });
  const more = [['모아서점', '신규리드', '서울', 0, 1], ['나래건축사사무소', '현장방문완료', '경기', 48000000, 3], ['해담물류', '제안서발송완료', '부산', 60000000, 5], ['온새미로 카페', '견적협의', '대전', 18000000, 6], ['그린푸드', '계약검토', '광주', 30000000, 8]];
  for (const [name, status, region, rev, d] of more)
    await seed.c.ok('POST', '/api/sales/leads', { name, status, region, ...(rev ? { expectedRevenue: rev } : {}), nextContactDate: plus(d), force: true }).catch((e) => console.log('lead', e.message));
  // 더한 거래처마다 자동으로 생기는 '첫 연락' 업무는 업무 그림을 같은 줄로 채워 버려서 지움(업무 그림은 샘플 회사 업무 그대로)
  await sql`update tasks set deleted_at = now() where title = any(${more.map(([n]) => `[영업] ${n} — 첫 연락`)})`.catch((e) => console.log('lead tasks', e.message));
  // 결재 올린 시각이 찍는 시각(밤)으로 보이지 않게 오전 업무 시간으로
  await sql`update approval_requests set created_at = ${`${today}T09:05:00+09:00`}`.catch((e) => console.log('approval time', e.message));
  // 로그인 → 캡처
  const ctx0 = await browser.newContext(); const p0 = await ctx0.newPage();
  await p0.goto(BASE + '/login'); await p0.getByLabel('이메일', { exact: true }).fill('sample@workin.test'); await p0.getByLabel('비밀번호').fill('sample-pass-1234');
  await p0.getByRole('button', { name: '로그인' }).click(); await p0.waitForURL(BASE + '/');
  const st = await ctx0.storageState(); await ctx0.close();
  const OUT = process.env.LANDING_OUT || 'public/landing';
  const sharp = (await import('sharp')).default;
  // 대표 11/14 #1047 · 범용화 G-13: 소개 그림에 우리 업무·이전 문구가 찍히면 안 된다 — 있으면 알림
  const OURS = /심사|\(가상\)|영업관리|현장 미등록|피트니스|헬스|아파트|단지|관리사무소|입주|회원|운동기구|다짐|하이링크/g; const found = []; const sizes = [];
  // 소개 그림에서 빼는 것: 체험 D-n 띠(계정 상태) · 결재·업무 알림 띠 · 연결 안내 카드 · 도움말 풍선 · 업무 옆 캘린더 · 오른쪽 아래 떠 있는 단추
  const HIDE = ['trial-banner', 'daily-welcome', 'tour-overlay', 'approvals-todo-bar', 'new-assigned-bar', 'connect-card', 'page-alarms', 'status-tip', 'task-side-calendar', 'ai-dock-open', 'msg-dock-open'].map((t) => `[data-testid="${t}"]`).join(',') + ',[data-modal-root]{display:none!important}';
  // fit = [최소, 최대] 창 높이: 창 아래에서 줄·카드가 중간에 끊기지 않게 높이를 줄·카드 경계에 맞춘다
  // top = 그 글자(또는 { sel, off } 의 부품)가 있는 곳을 그림 위쪽으로 올려서 찍는다 · 잘라 찍는 그림은 위쪽 끝이 단추·글자 중간에 걸리지 않게 조금 더 내린다
  const shoot = async (p, path, file, { clip, fit, top, w } = {}) => {
    if (fit) await p.setViewportSize({ width: w ?? p.viewportSize().width, height: fit[1] });
    await p.goto(BASE + path); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1200);
    await p.addStyleTag({ content: HIDE }); await p.waitForTimeout(250);
    if (top) {
      await p.evaluate(([t, y]) => { const el = typeof t === 'string' ? [...document.querySelectorAll('main *')].find((e) => e.children.length === 0 && e.textContent.trim() === t) : document.querySelector(t.sel); if (el) window.scrollBy(0, el.getBoundingClientRect().top - y - (t.off ?? 28)); }, [top, clip?.y ?? 0]); await p.waitForTimeout(300);
      for (let i = 0; clip && i < 6; i++) {
        const d = await p.evaluate((c) => { const cut = [...document.querySelectorAll('main button, main input, main select, main a, main label, main h1, main h2, main h3, main p, main span, main b, main li')].map((e) => e.getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0 && b.height < 120 && b.right > c.x && b.left < c.x + c.width && b.top < c.y - 1 && b.bottom > c.y + 1); return cut.length ? Math.max(...cut.map((b) => b.bottom)) - c.y + 8 : 0; }, clip);
        if (!d) break;
        await p.evaluate((n) => window.scrollBy(0, n), d); await p.waitForTimeout(150);
      }
    }
    if (fit) {
      const h = await p.evaluate(([min, max]) => { const ys = [...document.querySelectorAll('main li, main tr, main article, main section, main [class*="rounded-card"], main [class*="border-b"], main [class*="border-t"]')].map((e) => Math.round(e.getBoundingClientRect().bottom)).filter((b) => b >= min && b <= max - 6); return ys.length ? Math.max(...ys) + 6 : max; }, fit);
      await p.setViewportSize({ width: p.viewportSize().width, height: h }); await p.waitForTimeout(300);
    }
    const hit = [...new Set(((await p.evaluate(() => document.body.innerText)).match(OURS) ?? []))]; if (hit.length) found.push(`${file}: ${hit.join(' · ')}`);
    const info = await sharp(await p.screenshot({ type: 'png', ...(clip ? { clip } : {}) })).webp({ quality: 88 }).toFile(`${OUT}/${file}.webp`);
    sizes.push(`${file} ${info.width}×${info.height} ${Math.round(info.size / 1024)}KB`);
  };
  // 시험 서버(http)에서는 화면의 보안 머리말(https 로 올리기) 때문에 첨부 그림이 안 뜬다 — 촬영 때만 그 머리말을 끈다(bypassCSP)
  const base = { deviceScaleFactor: 2, locale: 'ko-KR', timezoneId: 'Asia/Seoul', storageState: st, bypassCSP: true };
  const clock = async (c) => { await c.clock.setFixedTime(new Date(`${today}T09:41:00+09:00`)); return c; }; // 밤에 찍어도 캘린더·인사말이 오전 업무 시간으로(#1047)
  const room = `/messages${seed.room ? `?room=${seed.room}` : ''}`;
  // PC 창 — 316차 #886: 마케팅 그림 = 승인함(인스타그램·페이스북 시안만), 마케팅 홈은 다른 채널 단추가 보여 자동 게시처럼 읽힘
  // 왼쪽 메뉴를 접은 상태(60px)로 좁은 창에서 찍는다 — 소개 사이트의 창 틀 안에서 본문 글자가 읽히게(메뉴가 그림의 4분의 1을 차지하지 않게)
  const lc = await clock(await browser.newContext({ ...base, viewport: { width: 860, height: 600 } })); await lc.addInitScript(() => { try { localStorage.setItem('wos_nav_collapsed', '1'); } catch {} }); const p = await lc.newPage();
  const WIDE = (process.env.LANDING_W ?? '840,940,900,860,860').split(',').map(Number);
  let wi = 0;
  for (const [path, file] of [['/', 'shot-home'], ['/tasks', 'shot-tasks'], ['/calendar?view=dayGridMonth', 'shot-calendar'], ['/s/sales/leads?view=stages', 'shot-sales'], ['/s/marketing/approvals', 'shot-marketing']]) { const w = WIDE[wi++]; await shoot(p, path, file, { w, fit: [Math.round(w * 0.62), Math.round(w * 0.72)] }); }
  await lc.close();
  // '자주 쓰는 기능' 그림 — 왼쪽 메뉴·머리줄을 빼고 본문만(카드 안에서 글자가 읽히게)
  const fc = await clock(await browser.newContext({ ...base, viewport: { width: 1000, height: 680 } })); const fp = await fc.newPage();
  await fp.goto(BASE + '/'); await fp.evaluate(() => { try { localStorage.setItem('wos_space', 'work'); sessionStorage.setItem('wos_space_ctx', 'work'); } catch {} }); // 공통 화면은 업무 공간 메뉴로
  for (const [path, file, top] of [['/library', 'shot-library', '조직 폴더'], ['/approvals', 'shot-approvals'], [room, 'shot-messages'], ['/check?tab=guide', 'shot-check']]) await shoot(fp, path, file, { clip: { x: 240, y: 56, width: 760, height: 510 }, top });
  await fc.close();
  // 휴대폰 폭 — 소개 사이트의 휴대폰 틀에 넣는다(PC 화면을 줄여 보여 주지 않음)
  const mc = await clock(await browser.newContext({ ...base, viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true })); const mp = await mc.newPage();
  await mp.goto(BASE + '/'); await mp.evaluate(() => { try { localStorage.setItem('wos_space', 'work'); sessionStorage.setItem('wos_space_ctx', 'work'); } catch {} });
  for (const [path, file] of [['/', 'phone-home'], ['/tasks', 'phone-tasks'], ['/calendar', 'phone-calendar'], [room, 'phone-messages'], ['/approvals', 'phone-approvals'], ['/s/sales/leads?view=stages', 'phone-sales'], ['/s/marketing/approvals', 'phone-marketing']]) await shoot(mp, path, file);
  // '자주 쓰는 기능' 그림의 휴대폰 폭 판 — PC 본문 그림을 줄이면 글자가 안 읽혀서, 휴대폰 화면의 본문(머리줄 아래 430px)을 따로 찍는다
  await mp.evaluate(() => { try { localStorage.setItem('wos_space', 'work'); sessionStorage.setItem('wos_space_ctx', 'work'); } catch {} }); // 앞에서 마케팅 공간을 찍은 뒤라 업무 공간 색으로 되돌림
  for (const [path, file, top] of [['/library', 'shot-library-m', { sel: 'main input[placeholder="자료 검색"]', off: 34 }], ['/approvals', 'shot-approvals-m'], [room, 'shot-messages-m'], ['/check?tab=guide', 'shot-check-m']]) await shoot(mp, path, file, { clip: { x: 0, y: 57, width: 390, height: 480 }, top });
  await mc.close();
  const lcOg = await browser.newContext({ locale: 'ko-KR' });
  // OG 그림 1200×630
  const og = await lcOg.newPage(); await og.setViewportSize({ width: 1200, height: 630 });
  await og.setContent(`<html><body style="margin:0;font-family:Pretendard,system-ui,sans-serif;background:linear-gradient(135deg,#0F766E 0%,#2563EB 55%,#7C3AED 100%);color:#fff;width:1200px;height:630px;display:flex;flex-direction:column;justify-content:center;padding:0 80px;box-sizing:border-box">
    <div style="font-size:28px;font-weight:600;opacity:.9">워크인</div><div style="font-size:72px;font-weight:800;line-height:1.15;margin-top:12px">업무도, 영업도,<br>마케팅도 한 화면에서</div>
    <div style="font-size:30px;margin-top:28px;opacity:.95">14일 무료 체험 · 웹 · Android · iOS</div></body></html>`);
  await og.screenshot({ path: '/tmp/landing-og-preview.png' }).catch(() => {}); // 로고 S3 확정: public/landing/og.png 는 docs/handoff/brand/workin-s3/og-1200x630.png 고정본(덮어쓰지 않음)
  if (found.length) { console.log(`⚠ 소개 그림에 우리 업무·이전 문구:\n- ${found.join('\n- ')}`); process.exitCode = 1; }
  console.log(`랜딩 그림 저장(${OUT}):\n- ${sizes.join('\n- ')}`);
} finally { await browser.close(); srv.proc.kill(); await sql.end(); }
