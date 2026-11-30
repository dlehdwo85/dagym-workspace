import { AsyncLocalStorage } from 'node:async_hooks';

/**
 * 대표 11/30 A: 사람이 직접 누른 제작(다시 만들기·시안 세트·지금 만들기·수정본·다시 그리기)은 자동 제작 일시정지와 상관없이
 * 회사 설정 '사진이 모자라면 실사 참고로 생성'(photo_gen)을 따른다. 정기·밤사이 자동 제작은 일시정지면 그대로 멈춤.
 * 깊은 곳(사진 후보·빈 장 처리)까지 인자를 넘기지 않으려고 실행 맥락에 '사람이 누름' 표시를 둔다.
 */
const als = new AsyncLocalStorage<boolean>();
export const manualRun = <T>(fn: () => Promise<T>): Promise<T> => als.run(true, fn);
export const isManual = () => als.getStore() === true;
/** 생성으로 빈 칸을 채워도 되나 — photo_gen 켜짐 + (일시정지 아님 또는 사람이 누른 제작) */
export const genAllowed = (s: { photo_gen?: boolean | null; auto_pause?: boolean | null } | null | undefined) => !!s?.photo_gen && (!s?.auto_pause || isManual());
