// 워크인 마케팅용 화면 캡처(가짜 회사) — 처음 182차 ②(10/26), 12/08 데스크톱 요청(#241)으로 지금 화면 · 16개 기능 × 휴대폰·PC 로 다시 만듦.
// 운영 화면은 실제 고객 이름·연락처가 보여 소재로 못 씀 → 시험 서버에 만든 가짜 회사(이름·직원·전화·거래처 모두 지어낸 값, 전화 010-0000-xxxx, 메일 example.com).
// 사진·문서 그림도 이 스크립트가 도형·글자로 그린 것(남의 사진·로고 없음). 자동 시험 아님(CI 에서 안 돎).
// 파일 이름 = 자료실 제목 그대로: 'docs/screens/marketing/워크인 업무 목록 휴대폰.png' · '… PC.png'
// 실행: npm run build && node tests/e2e/marketing-shots.mjs  (PostgreSQL 필요 — 시험 DB 를 초기화함)
//   ONLY=업무,점검 처럼 주면 이름에 그 낱말이 든 화면만 찍음(자료는 매번 새로 만듦)
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { chromium } from 'playwright';
import { bootstrap, resetDb, startServer, BASE, Client, addDays, seoulToday, testDb } from '../helpers.mjs';
import { findOverlaps, overlapText } from './overlap.mjs';

const OUT = 'docs/screens/marketing'; mkdirSync(OUT, { recursive: true });
const PW = 'sample-pass-1234';
const ONLY = (process.env.ONLY ?? '').split(',').map((x) => x.trim()).filter(Boolean);
const today = seoulToday();
const month0 = today.slice(0, 8) + '01';
const at = (d, hm) => `${d}T${hm}:00+09:00`;
const kst = (d, hm) => new Date(at(d, hm));
const dow = (d) => new Date(d + 'T00:00:00Z').getUTCDay();
// 대화는 직전 평일 오후(실제로 지난 시각 — 안 읽은 수·읽음 표시가 서버 시각과 어긋나지 않게), 화면 시계는 오늘 10:20(캡처 시각과 무관하게 같은 그림)
let chatDay = addDays(today, -1); while ([0, 6].includes(dow(chatDay))) chatDay = addDays(chatDay, -1);
const SCENE = kst(today, '10:20');
const monday = addDays(today, -((dow(today) + 6) % 7));

await resetDb();
const srv = await startServer({ PUBLIC_SIGNUP: '1', MAIL_DEV: '1', SIGNUP_IP_PER_DAY: '50', CAPTURE_BLOCK: '0', FEATURE_MEETINGS: '1', MEETING_ENGINE: 'fake' });
await bootstrap();
const sql = testDb();
// 날짜 칸(input type=date) 모양은 --lang 이 아니라 브라우저 프로세스의 LANG 을 따름 → 없으면 12/01/2026 처럼 미국식으로 찍힘
const KO = { args: ['--lang=ko-KR'], env: { ...process.env, LANG: 'ko_KR.UTF-8', LANGUAGE: 'ko', LC_ALL: 'ko_KR.UTF-8' } };
const browser = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium', ...KO }).catch(() => chromium.launch(KO));
const missing = []; // 찍지 못한 화면·빠진 것(마지막에 출력)
const soft = (what) => (e) => { console.log('건너뜀', what, e.message); missing.push(`${what}: ${e.message}`); };
try {
  // ── 가짜 회사 '윤슬공간'(인테리어·공간 디자인, 쇼룸 2곳) + 직원 5명 ─────────────────
  const owner = new Client('owner');
  const sg = await owner.ok('POST', '/api/auth/signup', { email: 'seoyeon@example.com', password: PW, name: '박서연', mode: 'team', company: '윤슬공간', agree: { terms: true, age14: true, privacy: true, ai: true } });
  await owner.ok('POST', '/api/auth/verify', { token: sg.devLink.split('/').pop() });
  await owner.ok('POST', '/api/onboarding', { title: '대표', done: true });
  const me = await owner.ok('GET', '/api/auth/me'); const unit = me.orgUnits[0].id; const ownerId = me.user.id;
  const tenant = (await sql`select tenant from users where id = ${ownerId}`)[0].tenant;
  // 마케팅 소재에 '무료 체험 D-14' 띠가 찍히지 않게 유료 회사처럼(시험 DB 안에서만)
  await sql`update tenant_subscriptions set status = 'active', plan_code = 'w_standard', trial_ends_at = null where tenant = ${tenant}`;
  const P = {};
  for (const [key, name, title, n] of [['woojin', '정우진', '실장', 1101], ['serin', '오세린', '디자이너', 1102], ['haneul', '장하늘', '현장 매니저', 1103], ['junho', '서준호', '영업 매니저', 1104], ['dain', '류다인', '마케팅 매니저', 1105]]) {
    const inv = await owner.ok('POST', '/api/admin/users', { email: `${key}@example.com`, name, role: 'staff', orgUnitIds: [unit], title });
    const c = new Client(key); await c.ok('POST', `/api/invitations/${inv.path.split('/').pop()}/accept`, { password: PW, ai: true });
    P[key] = { id: (await c.ok('GET', '/api/auth/me')).user.id, c, name };
    await sql`update users set phone = ${`010-0000-${n}`} where id = ${P[key].id}`.catch(() => {});
  }
  P.owner = { id: ownerId, c: owner, name: '박서연' };
  const shopA = (await owner.ok('POST', '/api/admin/org-units', { name: '성수 쇼룸', type: 'branch', parentId: unit })).id;
  const shopB = (await owner.ok('POST', '/api/admin/org-units', { name: '판교 쇼룸', type: 'branch', parentId: unit })).id;

  // ── 그림 도구(사진·문서) — 글꼴은 저장소의 Pretendard ─────────────────────────
  const font = (f) => readFileSync(`node_modules/pretendard/dist/web/static/woff2/Pretendard-${f}.woff2`).toString('base64');
  const FONTS = ['Regular', 'Bold', 'ExtraBold'].map((f, i) => `@font-face{font-family:P;font-weight:${[400, 700, 800][i]};src:url(data:font/woff2;base64,${font(f)}) format('woff2')}`).join('');
  const art = await browser.newPage();
  const draw = async (html, w = 1200, h = 900) => {
    await art.setViewportSize({ width: w, height: h });
    await art.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${FONTS}*{box-sizing:border-box;margin:0}body{position:relative;width:${w}px;height:${h}px;font-family:P,sans-serif;overflow:hidden}.a{position:absolute}</style></head><body>${html}</body></html>`);
    await art.evaluate(() => document.fonts.ready);
    return art.screenshot({ type: 'jpeg', quality: 86 });
  };
  const A = { bg: '#12504C', sand: '#EFE6D8', acc: '#E39B5B' };
  const room = (label, dim = false) => draw(`<div class="a" style="inset:0;background:${dim ? '#D9D6D0' : A.sand}"></div>
    <div class="a" style="left:0;right:0;bottom:0;height:300px;background:repeating-linear-gradient(90deg,${dim ? '#B9B2A6' : '#C99E74'} 0 118px,${dim ? '#A9A296' : '#B98C62'} 118px 120px)"></div>
    <div class="a" style="left:120px;top:140px;width:380px;height:420px;border:16px solid #fff;background:linear-gradient(180deg,#CFE6F2,#EAF4F8)"></div>
    <div class="a" style="left:560px;top:430px;width:520px;height:220px;border-radius:40px 40px 18px 18px;background:${dim ? '#8E8A84' : A.bg}"></div>
    <div class="a" style="left:600px;top:380px;width:200px;height:120px;border-radius:30px;background:${dim ? '#A5A19B' : A.bg};filter:brightness(1.15)"></div>
    <div class="a" style="left:840px;top:380px;width:200px;height:120px;border-radius:30px;background:${dim ? '#A5A19B' : A.bg};filter:brightness(1.15)"></div>
    <div class="a" style="left:960px;top:60px;width:4px;height:200px;background:#333"></div><div class="a" style="left:900px;top:250px;width:124px;height:62px;border-radius:62px 62px 0 0;background:${dim ? '#999' : A.acc}"></div>
    <div class="a" style="left:40px;top:470px;width:120px;height:200px;border-radius:60px 60px 20px 20px;background:${dim ? '#7C8A80' : '#4E7D5B'}"></div>
    <div class="a" style="left:40px;bottom:40px;padding:12px 26px;border-radius:12px;background:rgba(0,0,0,.55);font-size:34px;font-weight:700;color:#fff">${label}</div>`);
  const tiles = (label, tint = '#E8EEF0') => draw(`<div class="a" style="inset:0;background:repeating-linear-gradient(0deg,#CBD3D6 0 2px,transparent 2px 150px),repeating-linear-gradient(90deg,#CBD3D6 0 2px,${tint} 2px 150px)"></div>
    <div class="a" style="left:360px;top:300px;width:480px;height:150px;border-radius:24px 24px 70px 70px;background:#FBFBFA;box-shadow:0 10px 0 #D5DADC"></div>
    <div class="a" style="left:585px;top:240px;width:30px;height:80px;border-radius:10px;background:#9AA3A8"></div>
    <div class="a" style="left:520px;top:450px;width:160px;height:300px;background:linear-gradient(90deg,#DDE2E4,#F3F5F6)"></div>
    <div class="a" style="left:40px;bottom:40px;padding:12px 26px;border-radius:12px;background:rgba(0,0,0,.55);font-size:34px;font-weight:700;color:#fff">${label}</div>`);
  const pdf = async (title, rows) => {
    await art.setContent(`<!doctype html><html><head><meta charset="utf-8"><style>${FONTS}body{font-family:P,sans-serif;margin:60px 70px;color:#222;font-size:14px;line-height:1.75}h1{font-size:26px;text-align:center;margin:10px 0 36px;letter-spacing:.2em}
      h2{font-size:15px;margin:22px 0 6px}table{width:100%;border-collapse:collapse;margin:8px 0}td{border:1px solid #999;padding:7px 10px}td.k{width:28%;background:#F2F2F2;font-weight:700}.sig{margin-top:60px;display:flex;justify-content:space-between}</style></head>
      <body><h1>${title}</h1>${rows}<div class="sig"><div>발주인(갑)<br>주소: ____________________<br>성명: ____________________ (인)</div><div>수급인(을) 윤슬공간<br>대표 박서연 (인)</div></div></body></html>`);
    await art.evaluate(() => document.fonts.ready);
    return art.pdf({ format: 'A4', printBackground: true });
  };
  const CONTRACT = await pdf('인테리어 공사 계약서', `<table><tr><td class="k">공사명</td><td>송도 32평 아파트 인테리어 공사</td></tr><tr><td class="k">공사 기간</td><td>${addDays(today, 14)} ~ ${addDays(today, 49)}</td></tr>
    <tr><td class="k">계약 금액</td><td>금 사천이백만 원정 (₩42,000,000, 부가세 포함)</td></tr><tr><td class="k">지급 방법</td><td>계약금 30% · 중도금 40% · 잔금 30%(준공 확인 뒤)</td></tr></table>
    <h2>제1조 (목적)</h2><p>이 계약은 갑이 을에게 맡기는 인테리어 공사의 범위·기간·금액과 두 당사자의 권리·의무를 정하는 것을 목적으로 한다.</p>
    <h2>제2조 (공사 범위)</h2><p>거실·주방·욕실 2곳·침실 3곳의 바닥, 벽, 조명, 수납 가구 공사. 자세한 내용은 붙임 견적서와 도면을 따른다.</p>
    <h2>제3조 (하자 보수)</h2><p>을은 준공일부터 1년 동안 시공상 하자를 무상으로 보수한다.</p>`);

  // ── 업무 16건(보드 4칸에 고르게) ─────────────────────────────────────────
  const T = [
    ['송도 32평 아파트 실측·현장 사진 정리', 'haneul', 0, 'high', 'in_progress'],
    ['판교 카페 3D 시안 2차 수정', 'serin', 1, 'urgent', 'in_progress'],
    ['마포 사무실 견적서 발송', 'junho', 0, 'high', 'todo'],
    ['자재 발주 — 원목 마루·타일 샘플', 'woojin', 2, 'normal', 'in_progress'],
    ['분당 주택 욕실 공정표 공유', 'haneul', 3, 'normal', 'todo'],
    ['12월 인스타 카드뉴스 4편 기획', 'dain', 4, 'normal', 'in_progress'],
    ['블로그 시공 후기 — 성수 오피스', 'dain', 1, 'normal', 'review'],
    ['공공도서관 리모델링 입찰 서류 준비', 'junho', 5, 'high', 'in_progress'],
    ['협력 시공팀 12월 일정 확정', 'woojin', 2, 'normal', 'review'],
    ['포트폴리오 사진 보정', 'serin', 3, 'normal', 'todo'],
    ['쇼룸 조명 교체 업체 섭외', 'woojin', 6, 'low', 'on_hold'],
    ['월간 매출 보고서 정리', 'owner', 0, 'normal', 'todo'],
    ['마포 사무실 견적 최종 확인', 'owner', 1, 'high', 'todo'],
    ['연말 고객 감사 문자 문구 확정', 'owner', -2, 'normal', 'todo'],
    ['11월 고객 상담 기록 정리', 'junho', -1, 'low', 'done'],
    ['현장 안전 점검표 작성', 'haneul', -2, 'normal', 'done'],
    ['판교 카페 자재 샘플 수령', 'serin', -1, 'normal', 'done'],
  ];
  const TK = {};
  for (const [title, who, d, priority, status] of T) {
    const t = await owner.ok('POST', '/api/tasks', { title, orgUnitId: unit, assigneeId: P[who].id, dueDate: addDays(today, d), priority });
    TK[title] = t.id;
    if (status === 'done') await sql`update tasks set status = 'done', completed_at = ${kst(addDays(today, d), '17:30')}, assignee_done_at = ${kst(addDays(today, d), '17:30')}, approved_at = ${kst(addDays(today, d), '18:00')}, approved_by = ${ownerId} where id = ${t.id}`;
    else if (status !== 'todo') await P[who].c.ok('PATCH', `/api/tasks/${t.id}`, { status }).catch((e) => console.log('status', title, e.message));
  }
  // 업무 상세: 댓글(언급·답글)·첨부(사진·문서·링크)
  const main = TK['송도 32평 아파트 실측·현장 사진 정리'];
  await owner.ok('PATCH', `/api/tasks/${main}`, { description: '거실·주방·욕실 2곳 실측과 현장 사진 정리.\n- 바닥 단차·벽 상태는 사진으로 남기기\n- 실측표는 견적서 수정본에 반영\n- 금요일까지 고객 미팅 자료로 정리' }).catch(soft('업무 설명'));
  const attach = async (c, taskId, name, mime, buf) => {
    const i = await c.ok('POST', '/api/attachments', { taskId, kind: 'file', fileName: name, mimeType: mime, size: buf.length });
    await fetch(BASE + i.upload.url, { method: 'PUT', headers: i.upload.headers, body: buf });
    await c.ok('POST', `/api/attachments/${i.id}/complete`, {}); return i.id;
  };
  await attach(P.haneul.c, main, '거실 창 쪽 바닥 단차.jpg', 'image/jpeg', await room('거실 창 쪽'));
  await attach(P.haneul.c, main, '주방 실측.jpg', 'image/jpeg', await room('주방 벽', true));
  await attach(P.junho.c, main, '송도 32평 견적서 수정본.pdf', 'application/pdf', await pdf('견적서', '<table><tr><td class="k">현장</td><td>송도 32평 아파트</td></tr><tr><td class="k">합계</td><td>₩42,000,000</td></tr></table>'));
  for (const [who, body, reply] of [
    ['haneul', `실측 끝났습니다. 거실 창 쪽 바닥 단차가 생각보다 커서 사진 올렸어요. @[박서연](${ownerId}) 확인 부탁드립니다.`],
    ['woojin', '마루 깔기 전에 수평 작업으로 잡으면 됩니다. 자재 수량 다시 계산해서 내일 오전에 올릴게요.'],
    ['junho', '견적 차이는 5% 안쪽입니다. 수정본 첨부했어요.'],
    ['owner', '좋아요. 고객님께는 제가 오늘 오후에 안내드릴게요.', true]]) {
    const c = await P[who].c.ok('POST', `/api/tasks/${main}/comments`, { body });
    if (reply) await owner.ok('POST', `/api/comments/${c.id}/reactions`, { emoji: '👍' }).catch(() => {});
  }
  { let t = kst(today, '08:40').getTime(); for (const r of await sql`select id from comments where task_id = ${main} order by created_at, id`) { await sql`update comments set created_at = ${new Date(t)} where id = ${r.id}`; t += 17 * 60000; } }
  await sql`update attachments set created_at = ${kst(today, '08:35')} where task_id = ${main}`.catch(() => {});

  // ── 일정(이번 달 전체에 흩어서 — 월 보기·휴대폰 3일 보기) ───────────────────────────
  const cals = (await owner.ok('GET', '/api/calendars')).calendars; const cal = (cals.find((x) => x.type === 'company') ?? cals[0]).id;
  const ev = (title, d, s, e, attendeeIds) => owner.ok('POST', '/api/events', { calendarId: cal, title, start: at(d, s), end: at(d, e), ...(attendeeIds ? { attendeeIds } : {}) }).catch((x) => console.log('event', title, x.message));
  for (let i = 0; i < 42; i++) { const d = addDays(month0, i); if (dow(d) === 1) await ev('주간 회의', d, '09:30', '10:00'); }
  for (const [title, off, s, e] of [['고객 상담 — 송도 32평', 2, '14:00', '15:00'], ['자재 업체 미팅', 6, '11:00', '12:00'], ['쇼룸 촬영', 9, '10:00', '12:00'],
    ['분당 주택 현장 점검', 13, '13:00', '14:30'], ['마포 사무실 착공 미팅', 15, '10:00', '11:00'], ['협력 시공팀 회의', 17, '16:00', '17:00'], ['고객 상담 — 성수 오피스', 20, '11:00', '12:00'],
    ['인스타 촬영 — 시공 사례', 22, '14:00', '16:00'], ['월말 결산', 29, '16:00', '17:30'], ['공공도서관 현장 설명회', 34, '10:00', '11:30'],
    ['지난달 실적 회의', -2, '10:00', '11:00'], ['자재 견적 비교', 1, '14:00', '15:00'], ['판교 카페 착공', 12, '09:00', '10:00'],
    ['송도 고객 미팅', 14, '16:00', '17:00'], ['디자인 리뷰', 21, '15:00', '16:00'], ['견적 검토 회의', 27, '11:00', '12:00'], ['분당 주택 준공 점검', 35, '10:00', '11:30'], ['성수 오피스 사후 점검', 36, '14:00', '15:00']]) await ev(title, addDays(month0, off), s, e);
  await ev('송도 32평 현장 미팅', addDays(today, 2), '14:00', '15:00');
  await ev('마포 사무실 견적 상담', addDays(today, 1), '10:30', '11:30');

  // ── 화상회의 + AI 회의록(회의록은 지어낸 글 — AI 를 부르지 않음) ───────────────────────
  const meetTeam = [P.serin.id, P.woojin.id, P.junho.id];
  let pastMeeting = null;
  try {
    const nowEv = (await ev('판교 카페 시안 공유', today, '15:00', '16:00', meetTeam)).id;
    await owner.ok('PUT', `/api/events/${nowEv}/meeting`, { on: true });
    const tmr = (await ev('송도 32평 고객 화상 상담', addDays(today, 1), '16:00', '16:40', [P.haneul.id, P.junho.id])).id;
    await owner.ok('PUT', `/api/events/${tmr}/meeting`, { on: true });
    const prevDay = chatDay;
    const pastEv = (await ev('판교 카페 3D 시안 리뷰', prevDay, '14:00', '14:45', meetTeam)).id;
    const m = (await owner.ok('PUT', `/api/events/${pastEv}/meeting`, { on: true })).meeting;
    for (const c of [owner, P.serin.c, P.woojin.c, P.junho.c]) { await c.ok('POST', `/api/meetings/${m.id}/join`); await c.ok('POST', `/api/meetings/${m.id}/seen`, {}); await c.ok('POST', `/api/meetings/${m.id}/seen`, { leave: true }); }
    await owner.ok('POST', `/api/meetings/${m.id}/end`);
    const t0 = kst(prevDay, '14:02'), t1 = kst(prevDay, '14:43');
    await sql`update meetings set started_at = ${t0}, ended_at = ${t1} where id = ${m.id}`;
    await sql`update meeting_participants set first_joined_at = ${t0}, last_joined_at = ${t0}, left_at = ${t1}, last_seen_at = ${t1}, seconds = 2460, state = 'left' where meeting_id = ${m.id}`;
    await sql`insert into event_minutes (tenant, event_id, meeting_id, occ, created_by, duration_sec, source, summary, decisions, todos, transcript, created_at)
      values (${tenant}, ${pastEv}, ${m.id}, '', ${ownerId}, 2460, 'device',
        ${'판교 카페 3D 시안 2차를 함께 보고 바닥재와 조명을 정했습니다.\n바닥은 밝은 오크 톤 원목 마루로 정하고, 카운터 뒤 벽은 타일 대신 도장으로 바꿔 비용을 줄이기로 했습니다.\n조명은 천장 간접 조명 3줄과 카운터 펜던트 2개로 정리하고, 다음 주 수요일까지 고객에게 최종 시안을 보냅니다.'},
        ${sql.json(['바닥재는 밝은 오크 톤 원목 마루로 확정', '카운터 뒤 벽은 도장으로 변경(타일 대비 약 120만 원 절감)', '최종 시안은 다음 주 수요일까지 고객에게 전달'])},
        ${sql.json([{ title: '3D 시안에 바닥재·조명 변경 반영', assignee: '오세린', due: addDays(today, 2), detail: '' }, { title: '원목 마루 수량·단가 다시 받기', assignee: '정우진', due: addDays(today, 1), detail: '' }, { title: '변경 견적서 고객 발송', assignee: '서준호', due: addDays(today, 3), detail: '' }])},
        ${'박서연: 오늘은 판교 카페 시안 2차 보겠습니다.\n오세린: 바닥재 두 가지 톤으로 준비했어요.\n정우진: 밝은 오크 쪽이 조명과 잘 맞습니다.'}, ${kst(prevDay, '14:50')})`;
    pastMeeting = m.id;
  } catch (e) { soft('화상회의 자료')(e); }

  // ── 점검: 쇼룸 2곳 · 이번 달 끝낸 점검 6회(지난달 2회) + 오늘 하는 중 1회 ─────────────────
  const course = (await owner.ok('GET', '/api/check/courses')).courses[0].id;
  const photo = (label, i) => (i % 2 ? tiles(label) : room(label, true));
  const runRound = async ({ unitId, day, fixAt = [], memo = [], finish = true, photos = false, upto }) => {
    const rid = (await owner.ok('POST', '/api/check/rounds', { orgUnitId: unitId, courseId: course })).id;
    const r = await owner.ok('GET', `/api/check/rounds/${rid}`);
    const items = r.steps.flatMap((s) => s.items.map((i) => ({ itemId: i.id, placeTypeId: s.placeTypeId, title: i.title })));
    const fixes = [];
    for (const [n, it] of items.entries()) {
      if (upto != null && n >= upto) break;
      const k = fixAt.indexOf(n);
      const res = await owner.ok('PUT', `/api/check/rounds/${rid}/results`, { itemId: it.itemId, placeTypeId: it.placeTypeId, verdict: k >= 0 ? 'fix' : 'ok', ...(k >= 0 ? { memo: memo[k] ?? '보완 필요' } : {}) });
      if (k >= 0) {
        fixes.push(res.id);
        if (photos) for (let j = 0; j < 2; j++) await owner.ok('POST', `/api/check/rounds/${rid}/results/${res.id}/photos`, { fileName: `${it.title} ${j + 1}.jpg`, mimeType: 'image/jpeg', data: (await photo(it.title, j)).toString('base64') }).catch(soft('점검 사진'));
      }
    }
    if (finish) {
      const fin = await owner.ok('POST', `/api/check/rounds/${rid}/finish`, { followups: fixes.map((id, i) => ({ resultId: id, assigneeId: [P.haneul.id, P.woojin.id][i % 2], dueDate: addDays(day, 2) })) });
      await sql`update chk_rounds set started_at = ${kst(day, '09:10')}, ended_at = ${kst(day, '09:40')} where id = ${rid}`.catch(soft('점검 날짜'));
      return { rid, fin };
    }
    return { rid };
  };
  const doneDays = [-27, -24, -20, -16, -12, -8, -5, -3, -1].map((d) => addDays(today, d)).filter((d) => d.slice(0, 7) === today.slice(0, 7) || d < month0);
  for (const [i, d] of doneDays.entries()) {
    const { fin } = await runRound({ unitId: i % 2 ? shopB : shopA, day: d, fixAt: i % 3 === 0 ? [1, 7] : i % 3 === 1 ? [4] : [], memo: ['세면대 아래 물기', '스탠드 조명 1개 꺼짐'] });
    // 보완 처리: 담당자 완료 → 대표 양호 확인(마지막 한 건은 진행 중으로 둠)
    if (i < doneDays.length - 1) for (const [j, f] of (fin.followups ?? []).entries()) {
      const who = [P.haneul, P.woojin][j % 2];
      await attach(who.c, f.taskId, '보완 완료.jpg', 'image/jpeg', await tiles('보완 완료', '#EEF3EE')).catch(() => {});
      await who.c.ok('PATCH', `/api/tasks/${f.taskId}`, { status: 'done' }).catch(soft('보완 완료'));
      await owner.ok('POST', `/api/check/followups/${f.followupId}`, { ok: true }).catch(soft('보완 확인'));
    }
  }
  const openRound = (await runRound({ unitId: shopA, day: today, fixAt: [1, 5], memo: ['세면대 아래 물기, 휴지 보충 필요', '진열장 유리 손자국'], finish: false, photos: true, upto: 9 })).rid;
  await sql`update chk_rounds set started_at = ${kst(today, '09:05')} where id = ${openRound}`.catch(() => {});

  // ── 계약 관리(만료·자동 갱신 알림) ─────────────────────────────────────────
  for (const [title, counterparty, amount, tags, s, e, extra] of [
    ['성수 쇼룸 임대차 계약', '한빛빌딩', 3300000, ['임대차'], -340, 25, { memo: '보증금 별도, 만료 30일 전 연장 협의', noticeDays: 30 }],
    ['판교 쇼룸 임대차 계약', '가온타워', 2800000, ['임대차'], -200, 165, {}],
    ['복합기 렌탈', '맑은사무', 89000, ['렌탈'], -150, 215, { ownerId: P.woojin.id }],
    ['사무실 보안 용역', '든든보안', 180000, ['용역'], -310, 55, { autoRenew: true, noticeDays: 30 }],
    ['협력 시공팀 연간 계약', '바른시공', null, ['시공'], -60, 305, { ownerId: P.woojin.id }],
    ['자재 공급 계약 — 원목 마루', '숲결목재', null, ['자재'], -90, 12, { ownerId: P.woojin.id, noticeDays: 14 }],
  ]) {
    const a = (await owner.ok('POST', '/api/agreements', { title, counterparty, ...(amount ? { amount } : {}), tags, startDate: addDays(today, s), endDate: addDays(today, e), ...extra }).catch(soft(`계약 ${title}`)))?.id;
    if (a && title.startsWith('성수')) {
      const f = await owner.ok('POST', `/api/agreements/${a}/files`, { fileName: '성수 쇼룸 임대차 계약서.pdf', mimeType: 'application/pdf', size: CONTRACT.length });
      await fetch(BASE + f.upload.url, { method: 'PUT', headers: f.upload.headers, body: CONTRACT }); await owner.ok('POST', `/api/agreements/files/${f.id}`, {}).catch(() => {});
    }
  }

  // ── 전자계약: 고객 서명 화면(서명 칸까지만 — 서명 완료는 누르지 않음) ───────────────────────
  let sign = null;
  try {
    const up0 = await owner.ok('POST', '/api/contracts/upload', { fileName: '인테리어 공사 계약서.pdf', mime: 'application/pdf', size: CONTRACT.length });
    await fetch(BASE + up0.upload.url, { method: 'PUT', headers: up0.upload.headers, body: CONTRACT });
    const src = await owner.ok('POST', '/api/contracts/source', { key: up0.key });
    const r = await owner.ok('POST', '/api/contracts/pdf', { title: '송도 32평 인테리어 공사 계약서', sourceKey: src.key, sourceName: '인테리어 공사 계약서.pdf', message: '계약 내용 확인 후 서명 부탁드립니다.',
      signers: [{ name: '김하늘', email: 'client@example.com', role: 'party' }, { name: '박서연', email: 'seoyeon@example.com', role: 'company', userId: ownerId }],
      fields: [{ signer: 0, type: 'text', page: 1, x: 0.17, y: 0.775, w: 0.3, h: 0.025, label: '주소', required: true }, { signer: 0, type: 'sign', page: 1, x: 0.17, y: 0.81, w: 0.22, h: 0.05 },
        { signer: 0, type: 'date', page: 1, x: 0.17, y: 0.87, w: 0.2, h: 0.025 }, { signer: 1, type: 'stamp', page: 1, x: 0.8, y: 0.79, w: 0.09, h: 0.065 }] });
    sign = { token: r.delivery[0].link.split('/sign/')[1], code: r.delivery[0].code };
    // 목록이 비지 않게: 지난 계약 2건(작성 중 1 · 보낸 것 1)
    await owner.ok('POST', '/api/contracts/pdf', { title: '마포 사무실 인테리어 공사 계약서', sourceKey: src.key, sourceName: '인테리어 공사 계약서.pdf', send: false,
      signers: [{ name: '이도윤', email: 'client2@example.com', role: 'party' }], fields: [{ signer: 0, type: 'sign', page: 1, x: 0.17, y: 0.81, w: 0.22, h: 0.05 }] }).catch(() => {});
  } catch (e) { soft('전자계약')(e); }

  // ── 결재(휴가·지출·출장·구매·일반) ─────────────────────────────────────────
  try {
    await owner.ok('POST', '/api/approval-lines', { name: '실장 → 대표', steps: [{ label: '검토', type: 'user', userId: P.woojin.id }, { label: '승인', type: 'role', role: 'owner' }] });
    const reqs = [
      [P.serin.c, { kind: 'leave', data: { leave_type: '연차', period: { from: addDays(today, 8), to: addDays(today, 9) }, reason: '가족 행사' } }, true],
      [P.junho.c, { kind: 'expense', data: { used_on: addDays(today, -1), item: '현장 자재 샘플 구입', amount: '45,000', method: '법인카드' } }, true],
      [P.haneul.c, { kind: 'trip', data: { destination: '송도 현장', period: { from: addDays(today, 2), to: addDays(today, 2) }, purpose: '고객 현장 미팅·추가 실측', amount: '60000' } }, false],
      [P.dain.c, { kind: 'purchase', data: { item: '쇼룸 촬영용 조명 2개', qty: '2', amount: '240000', reason: '시공 사례 촬영' } }, false],
      [P.junho.c, { kind: 'general', data: { subject: '공공도서관 입찰 참가 승인 요청', body: '입찰 서류 준비를 시작하려 합니다. 참가 여부 결정 부탁드립니다.' } }, false],
    ];
    const made = [];
    for (const [c, body, step1] of reqs) { const a = await c.ok('POST', '/api/approvals/requests', body); made.push(a); if (step1) await P.woojin.c.ok('POST', `/api/tasks/${a.taskId}/approval`, { decision: 'approve' }); }
    // 지난주 끝난 것 2건(승인·반려)
    const old1 = await P.serin.c.ok('POST', '/api/approvals/requests', { kind: 'expense', data: { used_on: addDays(today, -6), item: '디자인 소프트웨어 구독', amount: '33,000', method: '법인카드' } });
    await P.woojin.c.ok('POST', `/api/tasks/${old1.taskId}/approval`, { decision: 'approve' }); await owner.ok('POST', `/api/tasks/${old1.taskId}/approval`, { decision: 'approve' });
    let t = kst(addDays(today, -1), '16:10').getTime();
    for (const r of await sql`select id from approval_requests where tenant = ${tenant} order by created_at desc`) { await sql`update approval_requests set created_at = ${new Date(t)} where id = ${r.id}`; t -= 47 * 60000; }
  } catch (e) { soft('결재')(e); }

  // ── 보고: 직원 주간 보고 제출 + 회사 주간 요약 + 월별 기록 ─────────────────────────────
  try {
    for (const [k, body] of [['haneul', '■ 이번 주 한 일\n- 송도 32평 실측·현장 사진 정리\n- 현장 안전 점검표 작성\n■ 다음 주 할 일\n- 분당 주택 욕실 공정표 공유\n- 송도 고객 현장 미팅'],
      ['serin', '■ 이번 주 한 일\n- 판교 카페 3D 시안 2차 수정\n- 자재 샘플 수령\n■ 다음 주 할 일\n- 최종 시안 고객 전달'],
      ['junho', '■ 이번 주 한 일\n- 11월 고객 상담 기록 정리\n- 마포 사무실 견적서 작성\n■ 다음 주 할 일\n- 공공도서관 입찰 서류 준비'],
      ['woojin', '■ 이번 주 한 일\n- 원목 마루·타일 샘플 발주\n- 협력 시공팀 12월 일정 조율\n■ 다음 주 할 일\n- 쇼룸 조명 교체 업체 섭외']]) {
      await P[k].c.ok('POST', '/api/reports/mine', {}); await P[k].c.ok('PUT', '/api/reports/mine', { body, submit: true });
    }
    for (const [w, tot] of [[-14, { done: 10, created: 11, overdue: 1 }], [-7, { done: 12, created: 9, overdue: 2 }]]) {
      await owner.ok('POST', '/api/reports', { weekStart: addDays(monday, w) });
      await sql`update weekly_reports set created_at = ${kst(addDays(monday, w + 7), '08:00')}, data = jsonb_set(data, '{totals}', coalesce(data->'totals', '{}'::jsonb) || ${sql.json(tot)}) where tenant = ${tenant} and week_start = ${addDays(monday, w)}`;
    }
    const ym = (n) => { const d = new Date(month0 + 'T00:00:00Z'); d.setUTCMonth(d.getUTCMonth() - n); return d.toISOString().slice(0, 7); };
    for (const [n, done, carried, overdue, created] of [[1, 46, 6, 2, 49], [2, 41, 8, 3, 44], [3, 38, 5, 4, 40]]) {
      await sql`insert into task_month_close (tenant, month, user_id, done_count, carried_count, overdue_count, created_count, estimated) values (${tenant}, ${ym(n)}, null, ${done}, ${carried}, ${overdue}, ${created}, false) on conflict do nothing`;
      for (const [i, k] of ['haneul', 'serin', 'junho', 'woojin', 'dain'].entries()) await sql`insert into task_month_close (tenant, month, user_id, done_count, carried_count, overdue_count, created_count, estimated) values (${tenant}, ${ym(n)}, ${P[k].id}, ${Math.max(3, Math.round(done / 5) + 2 - i)}, ${i % 3}, ${i === 2 ? 1 : 0}, ${Math.round(created / 5)}, false) on conflict do nothing`;
    }
  } catch (e) { soft('보고')(e); }

  // ── 메신저: 방 4개(맨 위가 현장 방) ─────────────────────────────────────────
  const say = async (room, who, body) => P[who].c.ok('POST', `/api/chat/rooms/${room}/messages`, { body });
  const r1 = (await owner.ok('POST', '/api/chat/rooms', { kind: 'group', name: '디자인팀', userIds: [P.serin.id, P.woojin.id] })).id;
  await say(r1, 'serin', '판교 카페 무드보드 공유드려요. 원목 톤 두 가지 중에 골라 주세요.'); await say(r1, 'woojin', '저는 밝은 오크 쪽이 좋아 보여요.');
  const r2 = (await owner.ok('POST', '/api/chat/rooms', { kind: 'group', name: '영업·마케팅', userIds: [P.junho.id, P.dain.id] })).id;
  await say(r2, 'junho', '공공도서관 리모델링 입찰 공고 올라왔습니다. 서류 준비 시작할게요.'); await say(r2, 'dain', '시공 사례 카드뉴스 초안은 자료실에 올려 두었습니다.');
  const r3 = (await owner.ok('POST', '/api/chat/rooms', { kind: 'dm', userId: P.dain.id })).id;
  await say(r3, 'dain', '대표님, 12월 광고 예산안 내일 오전에 보고드릴게요.');
  const r4 = (await owner.ok('POST', '/api/chat/rooms', { kind: 'group', name: '송도 32평 현장', userIds: [P.haneul.id, P.woojin.id, P.junho.id, P.serin.id] })).id;
  for (const [who, body] of [['haneul', '송도 32평 실측 끝났습니다. 거실 창 쪽 바닥 단차가 생각보다 커서 사진 올려 둘게요.'], ['woojin', '확인했어요. 마루 깔기 전에 수평 작업으로 잡으면 됩니다. 자재 수량 다시 계산할게요.'],
    ['owner', '고객님께는 내일 오전에 일정 안내드릴게요. 견적이 바뀌면 오늘 중으로 알려 주세요.'], ['junho', '견적 차이는 5% 안쪽입니다. 수정본은 업무에 첨부했습니다.'], ['serin', '3D 시안도 단차 반영해서 금요일까지 다시 올리겠습니다.'],
    ['haneul', '현장 미팅은 목요일 오후 2시로 잡았어요. 캘린더에 넣어 두었습니다.'], ['owner', '좋아요. 다들 수고 많았어요!']]) await say(r4, who, body);
  await owner.ok('GET', '/api/chat/rooms'); // 회사 전체 방은 메신저를 처음 열 때 생김
  const all = (await sql`select id from chat_rooms where tenant = ${tenant} and kind = 'company' limit 1`)[0]?.id;
  if (!all) throw new Error('회사 전체 방 없음');
  await say(all, 'owner', '이번 주 금요일 오후 5시에 사무실 정리 시간이 있습니다. 개인 자리 정리 부탁드려요.'); await say(all, 'woojin', '네, 확인했습니다.');
  const backdate = async (room, hm, step) => {
    let t = kst(chatDay, hm).getTime();
    for (const m of await sql`select id from chat_messages where room_id = ${room} order by created_at, id`) { await sql`update chat_messages set created_at = ${new Date(t)} where id = ${m.id}`; t += step * 60000; }
    await sql`update chat_members set joined_at = ${new Date(kst(chatDay, hm).getTime() - 60000)} where room_id = ${room}`;
    await sql`update chat_rooms set created_at = ${new Date(kst(chatDay, hm).getTime() - 60000)}, last_message_at = (select max(created_at) from chat_messages where room_id = ${room}) where id = ${room}`;
  };
  for (const [room, hm, step] of [[all, '09:05', 6], [r1, '11:10', 6], [r2, '14:20', 12], [r3, '15:40', 1], [r4, '16:05', 4]]) await backdate(room, hm, step);

  // ── 자료실: 폴더 4개 + 사진·문서 ─────────────────────────────────────────
  const up = async (buf, name, folder, mimeType = 'image/jpeg') => {
    const lf = await owner.ok('POST', '/api/library', { fileName: name, mimeType, size: buf.length, folder });
    await fetch(BASE + lf.upload.url, { method: 'PUT', headers: { ...lf.upload.headers, 'content-length': String(buf.length) }, body: buf });
    await owner.ok('POST', `/api/library/${lf.id}/complete`); return lf.id;
  };
  try {
    for (const [name, folder, make] of [
      ['송도 32평 거실.jpg', '현장 사진', () => room('송도 32평 거실')], ['송도 32평 주방.jpg', '현장 사진', () => room('송도 32평 주방', true)], ['분당 주택 욕실.jpg', '현장 사진', () => tiles('분당 주택 욕실')],
      ['성수 오피스 회의실.jpg', '현장 사진', () => room('성수 오피스 회의실')], ['판교 카페 카운터.jpg', '현장 사진', () => room('판교 카페 카운터')], ['마포 사무실 입구.jpg', '현장 사진', () => tiles('마포 사무실 입구', '#F1ECE4')],
      ['송도 32평 견적서.pdf', '견적서', () => pdf('견적서', '<table><tr><td class="k">현장</td><td>송도 32평 아파트</td></tr><tr><td class="k">합계</td><td>₩42,000,000</td></tr></table>')],
      ['마포 사무실 견적서.pdf', '견적서', () => pdf('견적서', '<table><tr><td class="k">현장</td><td>마포 사무실</td></tr><tr><td class="k">합계</td><td>₩26,500,000</td></tr></table>')],
      ['인테리어 공사 계약서 양식.pdf', '계약서', async () => CONTRACT], ['판교 카페 시안 2차.jpg', '디자인 시안', () => room('판교 카페 시안 2차')], ['판교 카페 무드보드.jpg', '디자인 시안', () => tiles('무드보드', '#EDE3D6')]]) {
      const buf = await make();
      await up(buf, name, folder, name.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
    }
    await sql`update library_files set organize_status = null, organize_error = null, needs_review = false, organize_preview = null, organized_by = null, ai_confidence = null where tenant = ${tenant}`.catch(soft('자료실 정리 표시'));
    let t = kst(today, '09:40').getTime(); // 업무 첨부까지 모두 — 가장 최근 것이 오늘 09:40, 앞의 것은 5시간씩 이르게
    for (const r of await sql`select id from library_files where tenant = ${tenant} order by created_at desc`) { await sql`update library_files set created_at = ${new Date(t)}, updated_at = ${new Date(t)} where id = ${r.id}`.catch(soft('자료실 날짜')); t -= 5 * 3600000; }
  } catch (e) { soft('자료실')(e); }

  // ── 공지(홈) · 대표 출근 ─────────────────────────────────────────────────
  await owner.ok('POST', '/api/notices', { title: '12월 전체 회의 안내', body: '12월 셋째 주 금요일 오후 4시, 쇼룸에서 연말 전체 회의가 있습니다.', important: true, pinned: true }).catch(soft('공지'));
  await sql`update notices set created_at = ${kst(addDays(today, -1), '09:00')} where tenant = ${tenant}`.catch(() => {});
  await sql`insert into attendance (tenant, user_id, day, in_at) values (${tenant}, ${ownerId}, ${today}, ${kst(today, '08:52')}) on conflict do nothing`;

  // ── 알림: 위에서 생긴 대표 알림을 오늘 아침·어제 오후로 흩고 오래된 것은 읽음 ───────────────────
  {
    const rows = await sql`select id from notifications where user_id = ${ownerId} order by created_at, id`;
    let t = kst(today, '10:12').getTime();
    for (const [i, r] of [...rows].reverse().entries()) { await sql`update notifications set created_at = ${new Date(t)}, read_at = ${i >= 6 ? new Date(t + 60000) : null} where id = ${r.id}`; t -= (i < 6 ? 11 : 37) * 60000; }
    console.log('대표 알림', rows.length, '건');
  }

  // ── 캡처 ────────────────────────────────────────────────────────────────
  for (const f of readdirSync(OUT)) if (f.endsWith('.png') && (!ONLY.length || ONLY.some((w) => f.includes(w)))) rmSync(`${OUT}/${f}`);
  const [cn, cv] = owner.cookie.split(';')[0].split('=');
  const hideBars = () => { const s = document.createElement('style'); s.textContent = '*::-webkit-scrollbar{width:0!important;height:0!important}*{scrollbar-width:none!important}'; document.addEventListener('DOMContentLoaded', () => document.head.appendChild(s)); };
  const report = [];
  const shoot = async (device, opts, list) => {
    const ctx = await browser.newContext({ ...opts, locale: 'ko-KR', timezoneId: 'Asia/Seoul' });
    await ctx.clock.setFixedTime(SCENE);
    await ctx.addCookies([{ name: cn, value: decodeURIComponent(cv), url: BASE }]); await ctx.addInitScript(hideBars);
    await ctx.addInitScript(({ uid, day }) => { try { for (const [k, v] of [['wos_connect_card', 'off'], ['wos_status_tip', '3'], ['wos_sel_tip', '1'], ['wos_push_asked', '1'], ['notif-view', 'list'], ['wos_cal_unscheduled', '0'], [`wos_welcome_${uid}`, day]]) localStorage.setItem(k, v); } catch {} }, { uid: ownerId, day: today });
    const p = await ctx.newPage();
    await p.goto(BASE + '/'); await p.waitForTimeout(2500); // 하루 첫 진입 환영 문구가 지나가게
    for (const [name, path, wait] of list) {
      const file = `워크인 ${name} ${device}`;
      if (ONLY.length && !ONLY.some((w) => file.includes(w))) continue;
      try {
        await p.goto(BASE + path); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1500);
        if (wait) await wait(p);
        if (!opts.isMobile) await p.mouse.move(1100, 28);
        await p.waitForTimeout(400);
        const over = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        const ov = await findOverlaps(p).catch(() => ({ count: 0, issues: [] }));
        const marks = await p.evaluate(() => (document.body.innerText.match(/\[시험\]|\[검수\]|시험 연결|E2E|테스트|undefined|NaN/g) ?? []).join(','));
        await p.screenshot({ path: `${OUT}/${file}.png` });
        report.push({ file, path, over, overlaps: ov.count, marks });
        console.log(file, path, over > 0 ? `넘침 ${over}px` : '', ov.count ? `겹침 ${ov.count}\n${overlapText(ov)}` : '', marks ? `표시 ${marks}` : '');
      } catch (e) { soft(file)(e); }
    }
    await ctx.close();
  };
  const scrollTo = (sel) => async (p) => { await p.locator(sel).first().scrollIntoViewIfNeeded().catch(() => {}); };
  const openNew = async (p) => {
    const d = p.getByRole('dialog'); await d.waitFor();
    await d.getByPlaceholder('무엇을 해야 하나요?').fill('송도 32평 자재 발주서 작성');
    await d.getByLabel('담당자').selectOption(P.woojin.id).catch(soft('업무 등록 담당자'));
    await d.getByLabel('마감일').fill(addDays(today, 3)).catch(soft('업무 등록 마감일'));
    await p.evaluate(() => (document.activeElement)?.blur?.());
  };
  const signOpen = async (p) => {
    await p.getByTestId('sign-code').fill(sign.code); await p.getByTestId('sign-open').click();
    await p.getByTestId('sign-doc-page').first().locator('img').first().waitFor({ timeout: 15000 });
    await p.waitForTimeout(800);
  };
  // 업무 상세: 첨부·댓글이 보이게(휴대폰은 첨부 칸이 위에서 140px 쯤 오게, PC 넓은 화면은 그대로)
  const toAttach = (gap) => async (p) => {
    if (!gap) return;
    await p.locator('#attach-section').first().evaluate((e, g) => { e.scrollIntoView({ block: 'start' }); window.scrollBy(0, -g); }, gap).catch(soft('업무 상세 첨부 위치'));
    await p.waitForTimeout(500);
  };
  const unread = async (p) => {
    const rows = await sql`select id from notifications where user_id = ${ownerId} and type <> 'chat' and archived_at is null order by created_at desc, id desc limit 6`; // 메신저 알림은 알림 목록에 안 나옴
    for (const r of rows) await sql`update notifications set read_at = null where id = ${r.id}`;
    await p.reload(); await p.waitForLoadState('networkidle').catch(() => {}); await p.waitForTimeout(1200);
  };
  const minutes = async (p) => { await p.getByTestId('meetings-past-minutes').first().click(); await p.getByTestId('meetings-minutes-modal').waitFor(); await p.waitForTimeout(500); };
  const LIST = (phone) => [
    ['홈', '/'],
    ['업무 목록', '/tasks'],
    ['업무 상세', `/tasks/${main}?full=1`, toAttach(phone ? 140 : 0)],
    ['업무 등록', '/tasks?new=1', openNew],
    ['캘린더', phone ? '/calendar' : '/calendar?view=dayGridMonth'],
    ['점검', `/check/round/${openRound}`],
    ['점검 리포트', '/check?tab=report'],
    ['계약 관리', '/agreements'],
    ...(sign ? [['전자계약 서명', `/sign/${sign.token}`, signOpen]] : []),
    ['결재', '/approvals'],
    ['보고', '/reports'],
    ['화상회의', '/meetings'],
    ...(pastMeeting ? [['AI 회의록', '/meetings', minutes]] : []),
    ['메신저', `/messages?room=${r4}`],
    ['자료실', `/library?folder=${encodeURIComponent('현장 사진')}`],
    ['알림', '/notifications', unread],
  ];
  await shoot('PC', { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 }, LIST(false));
  await shoot('휴대폰', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }, LIST(true));
  console.log(`저장: ${OUT}/ ${report.length}장 (PC 2880×1800 · 휴대폰 780×1688 — 화면 1440×900 · 390×844 의 2배 해상도)`);
  if (missing.length) console.log('빠진 것:\n- ' + missing.join('\n- '));
} finally { await browser.close(); srv.proc.kill(); await sql.end(); }
