// M3(데스크톱 12/09 라4): 글의 핵심(card.points)이 카드뉴스 어느 장에도 없으면 핵심 장을 넣음 · 긴 글은 장을 하나 더 — 규칙만(그림은 운영에서 데스크톱 확인)
import { test } from 'node:test';
import assert from 'node:assert/strict';
const T = await import('../../src/lib/mktCardText.ts');
const make = (title, body) => ({ role: 'solution', title, body });

test('holds: 핵심 낱말 절반 이상이 장 글에 있으면 담김(조사 붙은 꼴 포함)', () => {
  assert.equal(T.holds('여러 프로그램을 한 화면에', '여러 프로그램 대신 한 화면에서 봅니다'), true);
  assert.equal(T.holds('여러 프로그램을 한 화면에', '출근 기록을 바로 남깁니다'), false);
});

test('핵심이 하나도 없으면 행동 장 앞에 핵심 장을 넣음(자리가 있을 때)', () => {
  const pages = [{ role: 'problem', title: '아침마다 창이 열 개', body: '' }, { role: 'cta', title: '체험해 보세요', body: '' }];
  const r = T.planCore(pages, { core: ['여러 프로그램을 한 화면에', '업무·일정·자료를 한곳에서', '팀 일정이 바로 보임'], bodyLines: 6, max: 4, make });
  assert.equal(r.added, 'insert');
  assert.deepEqual(r.pages.map((p) => p.role), ['problem', 'solution', 'cta']);
  assert.equal(r.pages[1].title, '여러 프로그램을 한 화면에');
  assert.equal(r.pages[1].body, '업무·일정·자료를 한곳에서\n팀 일정이 바로 보임');
});

test('자리가 없으면 문제 장은 두고 마지막 해결·근거 장을 핵심 장으로 바꿈', () => {
  const pages = [{ role: 'problem', title: '아침마다 창이 열 개', body: '' }, { role: 'solution', title: '출근 기록', body: '' }, { role: 'proof', title: '지점 세 곳 사례', body: '' }, { role: 'cta', title: '문의', body: '' }];
  const r = T.planCore(pages, { core: ['여러 프로그램을 한 화면에', '업무 일정 자료 한곳'], bodyLines: 14, max: 4, make });
  assert.equal(r.added, 'replace');
  assert.deepEqual(r.pages.map((p) => p.title), ['아침마다 창이 열 개', '출근 기록', '여러 프로그램을 한 화면에', '문의']);
});

test('핵심이 이미 담겼고 글이 짧으면 그대로 · 긴 글(10줄 이상)에 안쪽 장 2장이면 남은 핵심으로 한 장 더', () => {
  const pages = [{ role: 'problem', title: '여러 프로그램 대신 한 화면', body: '' }, { role: 'cta', title: '문의', body: '' }];
  const core = ['여러 프로그램을 한 화면에', '팀 일정이 바로 보임'];
  assert.equal(T.planCore(pages, { core, bodyLines: 5, max: 4, make }).added, null);
  const long = T.planCore(pages, { core, bodyLines: 14, max: 4, make });
  assert.equal(long.added, 'insert'); assert.equal(long.pages[1].title, '팀 일정이 바로 보임');
  assert.equal(T.planCore(pages, { core: ['하나뿐'], bodyLines: 14, max: 4, make }).added, null, '핵심이 2개 안 되면 손대지 않음');
});
