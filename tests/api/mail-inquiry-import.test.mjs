// 대표 12/28 "대부분 회사 네이버메일 계정으로 들어옴" → 회사 메일함에서 새 문의 메일을 자동으로 문의 업무로
import { test, before, after, describe } from 'node:test';
import assert from 'node:assert/strict';
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { bootstrap, resetDb, startServer, testDb, tick, FAKE } from '../helpers.mjs';
import { startFakeGoogle } from '../fake-google.mjs';
import { startFakeImap } from '../fake-imap.mjs';

const APP_SECRET = 'test-secret-test-secret-test-secret-123'; // helpers.mjs 와 같은 값
const enc = (plain) => { const key = createHash('sha256').update('enc:' + APP_SECRET).digest(); const iv = randomBytes(12); const c = createCipheriv('aes-256-gcm', key, iv);
  const e = Buffer.concat([c.update(plain, 'utf8'), c.final()]); return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), e.toString('base64url')].join('.'); };
const ctl = (b) => fetch(`${FAKE}/__ctl`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
const fakeState = () => fetch(`${FAKE}/__state`).then((r) => r.json());
const ai = (o) => ({ content: [{ type: 'text', text: JSON.stringify({ inquiry: true, sure: true, category: '새 문의', type: '위탁운영', brand: 'dagym', organization: null, region: null, ...o }) }], stop_reason: 'end_turn' });
const b64 = (s) => `=?UTF-8?B?${Buffer.from(s).toString('base64')}?=`;
const mail = ({ from, subject, body, id, extra = '' }) => `From: ${from}\nTo: dagym-in@naver.test\nSubject: ${b64(subject)}\nMessage-ID: <${id}>\nDate: Sun, 27 Dec 2026 09:30:00 +0900\n${extra}Content-Type: text/plain; charset=utf-8\n\n${body}`;

let srv, fake, imap, sql, ctx;
before(async () => {
  await resetDb();
  fake = await startFakeGoogle();
  imap = await startFakeImap();
  srv = await startServer();
  sql = testDb();
  ctx = await bootstrap();
  await sql`update users set platform_admin = true where id = ${ctx.ownerId}`;
  await sql`insert into mail_accounts (tenant, provider, host, port, secure, username, from_email, password_enc)
    values ('default', 'custom', '127.0.0.1', 2525, false, 'dagym-in@naver.test', 'dagym-in@naver.test', ${enc('app-pass-1234')})`;
  await sql`insert into mail_inquiry_import (tenant, imap_host, imap_port, imap_secure) values ('default', '127.0.0.1', ${imap.port}, false)`;
});
after(async () => { srv?.proc.kill(); fake?.server.close(); await imap?.close(); await sql?.end(); });

const run = () => ctx.owner.ok('POST', '/api/platform/inquiries/mail-import/run');

describe('회사 메일함 문의 자동 가져오기', () => {
  test('다짐 슈퍼관리자만 보이고, 켜기 전에는 아무것도 안 읽는다', async () => {
    assert.equal((await ctx.staffA.client.req('GET', '/api/platform/inquiries/mail-import')).status, 404);
    assert.equal((await ctx.staffA.client.req('PUT', '/api/platform/inquiries/mail-import', { enabled: true })).status, 404);
    const s = await ctx.owner.ok('GET', '/api/platform/inquiries/mail-import');
    assert.equal(s.enabled, false); assert.equal(s.account.fromEmail, 'dagym-in@naver.test'); assert.equal(s.account.supported, true);
    assert.ok(!JSON.stringify(s).includes('app-pass'), '비밀번호를 내보내지 않는다');
    await tick();
    assert.equal(imap.state.logins, 0);
  });

  test('규칙으로 거르고 AI 가 확실하다고 한 문의만 업무로 — 읽기 전용, 연락처는 AI 에 안 보냄', async () => {
    imap.add(mail({ from: '"김소장" <manager@raemian.test>', subject: '커뮤니티 헬스장 위탁운영 문의드립니다', id: 'q1@raemian.test',
      body: '안녕하세요 래미안 관리사무소입니다.\n헬스장 위탁운영 견적을 받고 싶습니다.\n연락처 010-1234-5678' }));
    imap.add(mail({ from: 'news@shop.test', subject: '연말 특가', id: 'n1@shop.test', body: '할인', extra: 'List-Unsubscribe: <mailto:u@shop.test>\n' }));
    imap.add(mail({ from: 'no-reply@bank.test', subject: '입금 안내', id: 'n2@bank.test', body: '입금' }));
    imap.add(mail({ from: 'client@old.test', subject: 'Re: 계약서 회신', id: 'r1@old.test', body: '확인했습니다', extra: 'In-Reply-To: <x@dagym>\n' }));
    imap.add(mail({ from: 'sales@vendor.test', subject: '운동기구 납품 제안', id: 'v1@vendor.test', body: '저희 제품을 소개합니다' }));
    imap.add(mail({ from: 'someone@corp.test', subject: '안녕하세요', id: 'u1@corp.test', body: '혹시 담당자분 연락 가능할까요' }));
    await ctl({ anthropicReset: true, anthropicQueue: [
      ai({ organization: '래미안아파트', region: '용인시' }),
      ai({ inquiry: false, category: '공급업체 영업' }),
      ai({ sure: false, type: '기타' }),
    ] });
    const on = await ctx.owner.ok('PUT', '/api/platform/inquiries/mail-import', { enabled: true });
    assert.equal(on.enabled, true);
    const r = await run();
    assert.deepEqual({ checked: r.result.checked, created: r.result.created }, { checked: 6, created: 1 }, JSON.stringify(r.result));

    const tasks = await sql`select t.title, t.description from tasks t join inquiries q on q.task_id = t.id where q.payload->>'mail_source' = 'mailbox' order by t.created_at`;
    assert.equal(tasks.length, 1, '애매한 메일은 업무를 만들지 않는다');
    assert.equal(tasks[0].title, '[다짐 메일 문의] 래미안아파트 · 위탁운영 (용인시)');
    assert.match(tasks[0].description, /010-1234-5678/); // 업무 안(내부)에는 연락처
    assert.match(tasks[0].description, /메일 받은 시각 \| \d{4}-\d{2}-\d{2} \d{2}:\d{2}/); // 메일함 도착 시각(보낸 쪽 Date 아님)

    const rows = await sql`select uid, decision, reason, subject from mail_inquiry_messages order by uid`;
    assert.deepEqual(rows.map((x) => x.decision), ['inquiry', 'skipped', 'skipped', 'skipped', 'not_inquiry', 'unsure']);
    assert.equal(rows[4].subject, null, '문의가 아닌 메일은 제목을 남기지 않는다'); assert.equal(rows[4].reason, '공급업체 영업');
    assert.equal(rows[1].subject, null);
    assert.equal(rows[5].subject, '안녕하세요', '확인 필요는 제목만(관리 화면)');
    const [nt] = await sql`select title, link from notifications where user_id = ${ctx.ownerId} and title like '%확인할 메일%'`;
    assert.match(nt.title, /1통/); assert.equal(nt.link, '/platform?tab=support');

    const sent = (await fakeState()).anthropic.filter((x) => JSON.stringify(x.body).includes('WORKIN_MAIL_INQUIRY'));
    assert.equal(sent.length, 3, '규칙으로 거른 메일은 AI 에 보내지 않는다');
    const body0 = JSON.stringify(sent[0].body);
    assert.ok(!body0.includes('010-1234-5678') && !body0.includes('manager@raemian.test'), '전화번호·메일 주소는 가려서 보낸다');
    assert.equal((await sql`select count(*)::int n from ai_usage where purpose = 'inquiry_mail_classify'`)[0].n, 3);

    assert.ok(imap.state.commands.some((c) => /EXAMINE INBOX/i.test(c)));
    assert.ok(!imap.state.commands.some((c) => /\b(SELECT|STORE|EXPUNGE|COPY|MOVE)\b/i.test(c)), '읽기 전용');
    assert.ok(imap.state.commands.filter((c) => /UID FETCH/i.test(c)).every((c) => /BODY\.PEEK/i.test(c)), '읽음 표시 안 함');

    const s = await ctx.owner.ok('GET', '/api/platform/inquiries/mail-import');
    assert.equal(s.importedCount, 1); assert.equal(s.lastError, null); assert.equal(s.recent.length, 6);
  });

  test('다시 돌려도 같은 메일은 두 번 등록하지 않는다(같은 Message-ID 가 새 번호로 와도)', async () => {
    let r = await run();
    assert.equal(r.result.checked, 0);
    imap.add(mail({ from: '"김소장" <manager@raemian.test>', subject: '커뮤니티 헬스장 위탁운영 문의드립니다', id: 'q1@raemian.test', body: '같은 메일' }));
    r = await run();
    assert.deepEqual({ checked: r.result.checked, created: r.result.created }, { checked: 1, created: 0 });
    assert.equal((await sql`select count(*)::int n from inquiries where payload->>'mail_source' = 'mailbox'`)[0].n, 1);
  });

  test('직원이 이미 [메일로 받음]으로 넣은 사람의 메일은 새로 만들지 않는다', async () => {
    const body1 = '자이아파트 골프연습장 위탁운영 견적을 받고 싶습니다. 연락 부탁드립니다.';
    imap.add(mail({ from: 'office@xi.test', subject: '골프연습장 운영 문의', id: 'x1@xi.test', body: body1 })); // 메일이 먼저 오고 → 직원이 보고 본문을 붙여 등록
    await new Promise((r) => setTimeout(r, 20));
    await ctx.owner.ok('POST', '/api/inquiries/phone', { channel: 'email', site: 'dagym', inquiryType: '위탁운영', organization: '자이아파트', email: 'office@xi.test', message: `메일 문의\n${body1}` });
    await ctl({ anthropicReset: true, anthropicQueue: [ai({ organization: '자이아파트' })] });
    const r = await run();
    assert.equal(r.result.created, 0);
    const [row] = await sql`select decision, task_id from mail_inquiry_messages where message_id = '<x1@xi.test>'`;
    assert.equal(row.decision, 'duplicate'); assert.ok(row.task_id);

    // 같은 사람이 다른 단지로 보낸 새 메일은 중복이 아니다(GPT 2차 P1-5)
    imap.add(mail({ from: 'office@xi.test', subject: '다른 단지 문의', id: 'x2@xi.test', body: '푸르지오 헬스장 위탁 견적 부탁드립니다' }));
    await ctl({ anthropicReset: true, anthropicQueue: [ai({ organization: '푸르지오' })] });
    assert.equal((await run()).result.created, 1);

    // 같은 단지 이름이지만 본문이 다른 메일 → 업무 없이 '확인 필요'(새 문의를 삼키지도, 중복 업무를 만들지도 않음)
    imap.add(mail({ from: 'office@xi.test', subject: '헬스장도 문의', id: 'x3@xi.test', body: '자이아파트 헬스장 운영도 같이 견적 가능할까요? 회신 부탁드립니다.' }));
    await new Promise((r) => setTimeout(r, 20));
    await ctx.owner.ok('POST', '/api/inquiries/phone', { channel: 'email', site: 'dagym', inquiryType: '위탁운영', organization: '자이아파트', email: 'office@xi.test', message: '전화로 추가 요청 — 사우나 관리' });
    await ctl({ anthropicReset: true, anthropicQueue: [ai({ organization: '자이아파트' })] });
    const r3 = await run();
    assert.equal(r3.result.created, 0); assert.equal(r3.result.unsure, 1);
    const [x3] = await sql`select decision, task_id from mail_inquiry_messages where message_id = '<x3@xi.test>'`;
    assert.deepEqual([x3.decision, x3.task_id], ['unsure', null]);
  });

  test('메일함 로그인 실패·AI 실패 → 멈춤 표시, 그 메일부터 다음에 다시', async () => {
    imap.state.failLogin = true;
    imap.add(mail({ from: 'boss@hill.test', subject: '수영장 위탁 견적 요청', id: 'h1@hill.test', body: '견적 부탁드립니다' }));
    let r = await run();
    assert.match(r.result.error, /로그인 실패/);
    let s = await ctx.owner.ok('GET', '/api/platform/inquiries/mail-import');
    assert.match(s.lastError, /로그인 실패/);

    imap.state.failLogin = false;
    await ctl({ anthropicReset: true, anthropicQueue: [{ httpError: 400, errorType: 'invalid_request_error', message: 'bad' }] });
    r = await run();
    assert.match(r.result.stop, /AI 판단 실패/);
    assert.equal((await sql`select count(*)::int n from mail_inquiry_messages where message_id = '<h1@hill.test>'`)[0].n, 0, '처리 못 한 메일은 기록하지 않고 다음에 다시');

    await ctl({ anthropicReset: true, anthropicQueue: [ai({ organization: '힐스테이트' })] });
    r = await run();
    assert.equal(r.result.created, 1);
    s = await ctx.owner.ok('GET', '/api/platform/inquiries/mail-import');
    assert.equal(s.lastError, null);

    // AI 답을 계속 못 읽으면 3번째에 업무 없이 'AI 판단 못 함'으로 넘기고 다음 메일로
    imap.add(mail({ from: 'odd@weird.test', subject: '이상한 메일', id: 'w1@weird.test', body: '???' }));
    const bad = { content: [{ type: 'text', text: '모르겠습니다' }], stop_reason: 'end_turn' };
    await ctl({ anthropicReset: true, anthropicQueue: [bad, bad] });
    assert.match((await run()).result.stop, /AI 답을 읽지/);
    assert.match((await run()).result.stop, /AI 답을 읽지/);
    r = await run();
    assert.equal(r.result.created, 0); assert.equal(r.result.unsure, 1);
    const [held] = await sql`select decision, task_id, subject from mail_inquiry_messages where message_id = '<w1@weird.test>'`;
    assert.deepEqual([held.decision, held.task_id, held.subject], ['held', null, '이상한 메일']);
  });

  test('정기 실행에서도 돈다 · 끄면 읽지 않는다', async () => {
    imap.add(mail({ from: 'pm@build.test', subject: '신축 단지 커뮤니티 운영 제안 요청', id: 'b1@build.test', body: '제안서 부탁드립니다' }));
    await ctl({ anthropicReset: true, anthropicQueue: [ai({ organization: '빌드건설' })] });
    const t = await tick();
    assert.equal(t.detail?.mailInquiry?.created, 1, JSON.stringify(t.detail?.mailInquiry));
    await ctx.owner.ok('PUT', '/api/platform/inquiries/mail-import', { enabled: false });
    const before = imap.state.logins;
    await tick();
    assert.equal(imap.state.logins, before);
  });

  test('너무 커서 앞부분만 받은 메일은 판단하지 않고 확인 필요로', async () => {
    await ctx.owner.ok('PUT', '/api/platform/inquiries/mail-import', { enabled: true }); // 앞 시험에서 꺼 둠
    imap.add(mail({ from: 'big@corp.test', subject: '첨부 큰 메일', id: 'big1@corp.test', body: 'x'.repeat(450_000) }));
    await ctl({ anthropicReset: true, anthropicQueue: [] });
    const r = await run();
    assert.equal(r.result.created, 0); assert.equal(r.result.unsure, 1);
    const [b] = await sql`select decision, task_id from mail_inquiry_messages where message_id = '<big1@corp.test>'`;
    assert.deepEqual([b.decision, b.task_id], ['held', null]);
  });

  test('회사 메일 계정이 바뀌면 새 메일함을 읽지 않고 꺼진다', async () => {
    await ctx.owner.ok('PUT', '/api/platform/inquiries/mail-import', { enabled: true });
    await sql`update mail_accounts set username = 'other@naver.test' where tenant = 'default'`;
    const before = imap.state.logins;
    const r = await run();
    assert.match(r.result.error, /계정이 바뀌어/);
    assert.equal(imap.state.logins, before, '새 계정으로 접속하지 않는다');
    const s = await ctx.owner.ok('GET', '/api/platform/inquiries/mail-import');
    assert.equal(s.enabled, false);
  });
});
