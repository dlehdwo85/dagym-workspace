// #254(데스크톱 12/08 — #253 운영 확인 뒤 영상 품질 7가지, 워크인 쇼츠·릴스 두 건 기준):
//  ① 휴대폰 아래 자막이 휴대폰 끝과 겹침 → 기기는 자막(세 줄까지) 윗변 위 구간 안에만
//  ② 휴대폰이 화면 폭 40%라 글자를 못 읽음 → 세로 영상 64%, 넘치는 아래쪽은 부드럽게 사라짐(위쪽 = 핵심 화면)
//  ③ '후: 브랜드 키트에서…' 전/후 꼬리표 → 줄 앞 꼬리표(쌍점 붙은 것) 뺌
//  ④ 배경만 있는 빈 장면 → 첫 장면 글자는 첫 화면부터 · 캡처를 못 찾은 장면은 큰 글자 장면으로
//  ⑥ '한 화면에 듭니다' → '담습니다'   ⑦ 쉼표 나열 가운데·한 글자 낱말 뒤에서 줄을 나누지 않음
// (⑤ 화면 장면 늘리기는 mkt-video-screens-253 에서 — 가운데 장면 수만큼 캡처)
// 서버 없이 합성 함수만 시험(구조 시험 — 운영 영상은 데스크톱 확인 몫)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';

const C = await import('../../src/lib/video/compose.ts');
const P = await import('../../src/lib/video/slidePlan.ts');

test('⑦ 줄바꿈: 나열(시안, 승인함, 게시) 가운데·한 글자 낱말(끝 화면) 뒤에서 안 나눔 · 줄 길이 비슷하게', () => {
  const a = C.wrapKo('브랜드 키트에서 AI 시안, 승인함, 게시까지', 11);
  assert.equal(a.length, 2); assert.ok(!a.some((l) => /,$/.test(l)), JSON.stringify(a));
  assert.ok(a.some((l) => l.includes('시안, 승인함, 게시까지')), JSON.stringify(a));
  const b = C.wrapKo('14일 무료 체험, 끝 화면 번호로 문의하세요', 11);
  assert.ok(!b.some((l) => /(^|\s)끝$/.test(l)), JSON.stringify(b)); assert.ok(b.some((l) => l.includes('끝 화면')), JSON.stringify(b));
  const c = C.wrapKo('할 일 하나 놓치면 하루가 꼬입니다', 11);
  assert.ok(!c.some((l) => /(^|\s)할$/.test(l)), JSON.stringify(c));
  // 줄보다 긴 낱말은 가운뎃점 뒤에서
  assert.deepEqual(C.wrapKo('업무·결재·마케팅을 한 화면에 담습니다', 7)[0], '업무·결재·');
  // 짧으면 한 줄, 빈 글은 없음
  assert.deepEqual(C.wrapKo('지금 문의하세요', 11), ['지금 문의하세요']); assert.deepEqual(C.wrapKo('  ', 11), []);
});

test('③⑥ 대본 줄: 전/후·장면 꼬리표 빼기 · 어색한 끝말 바로잡기 · 보통 낱말은 그대로', () => {
  const s = P.slideScript({ title: '업무 앱 여러 개, 아직도 오가시나요?', body: '', phone: '',
    script: ['장면1: 전: 메신저, 엑셀, 결재 앱을 오가며 일하시나요?', '후: 브랜드 키트에서 AI 시안, 승인함, 게시까지', '업무·결재·마케팅을 한 화면에 듭니다', 'Before: 결재가 메신저에 묻힘', '전화 상담은 끝 화면 번호로 받습니다'] });
  assert.ok(s.lines.includes('브랜드 키트에서 AI 시안, 승인함, 게시까지'), JSON.stringify(s.lines));
  assert.ok(s.lines.includes('메신저, 엑셀, 결재 앱을 오가며 일하시나요?'), JSON.stringify(s.lines));
  assert.ok(s.lines.includes('업무·결재·마케팅을 한 화면에 담습니다'), JSON.stringify(s.lines));
  assert.ok(s.lines.includes('결재가 메신저에 묻힘'), JSON.stringify(s.lines));
  assert.ok(s.lines.includes('전화 상담은 끝 화면 번호로 받습니다'), '쌍점 없는 "전화…"는 그대로');
  assert.ok(!s.lines.some((l) => /^(전|후|before|after)\s*[:：]/i.test(l)));
});

test('①② 휴대폰: 세로 영상 폭 64%로 크게 · 그림 높이가 자막 위 구간 안 · 아래는 투명하게 사라짐 · 노트북도 구간 안', async () => {
  const cap = await sharp({ create: { width: 1080, height: 2340, channels: 3, background: '#f4f6f8' } }).png().toBuffer();
  for (const aspect of ['9:16', '16:9', '1:1', '4:5']) {
    const d = C.dimOf(aspect); const area = C.deviceArea(d);
    assert.ok(area.top > 0 && area.bottom > area.top, aspect);
    // 자막(세 줄, 0.85배 글자) 윗변 > 기기 아래 끝 + 움직임
    const ass = C.buildAss({ dim: d, font: 'Noto Sans KR', subs: [{ start: 1, end: 3, text: '아주 긴 자막 줄이 세 줄까지 넘어가도록 길게 길게 써 본 시험 문장입니다 정말로' }] }).ass;
    const style = ass.split('\n').find((l) => l.startsWith('Style: Sub,')).split(','); const size = +style[2], marginV = +style[21];
    assert.ok(area.bottom + area.drift <= d.h - marginV - 3 * Math.round(size * 0.85), `${aspect} 자막 자리와 겹치지 않음`);
    const ph = await sharp(await C.deviceMock(cap, 'phone', d)).metadata();
    assert.ok(ph.height <= area.height, `${aspect} 휴대폰 높이 ${ph.height} <= ${area.height}`);
    const lp = await sharp(await C.deviceMock(cap, 'laptop', d)).metadata();
    assert.ok(lp.height <= area.height, `${aspect} 노트북 높이 ${lp.height} <= ${area.height}`);
    if (aspect === '9:16') {
      assert.ok(ph.width >= Math.round(d.w * 0.64), `휴대폰 폭 ${ph.width}`);
      const { data, info } = await sharp(await C.deviceMock(cap, 'phone', d)).raw().toBuffer({ resolveWithObject: true });
      const alpha = (x, y) => data[(y * info.width + x) * info.channels + 3];
      const cx = Math.round(info.width / 2);
      assert.ok(alpha(cx, Math.round(info.height * 0.5)) > 240, '가운데는 보임'); assert.ok(alpha(cx, info.height - 1) < 20, '맨 아래는 사라짐');
    }
  }
});

test('④ 첫 장면 글자는 첫 화면부터(나타남 없이) · 다음 장면은 그대로 나타남', () => {
  const d = C.dimOf('9:16');
  const ass = C.buildAss({ dim: d, font: 'Noto Sans KR', subs: [{ start: 0, end: 2.5, text: '업무 앱 여러 개, 아직도 오가시나요?', big: true }, { start: 2.9, end: 5, text: '브랜드 키트에서 AI 시안, 승인함, 게시까지' }, { start: 5.4, end: 7, text: '끝 화면 번호로 문의하세요', big: true }] }).ass;
  const ev = ass.split('\n').filter((l) => l.startsWith('Dialogue:'));
  assert.match(ev[0], /^Dialogue: 0,0:00:00\.00,.*\\pos\(\d+,\d+\)\\fad\(0,140\)/);
  assert.match(ev[1], /\\fad\(120,120\)/); assert.match(ev[2], /\\move\(/);
});
