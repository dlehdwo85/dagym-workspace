'use client';
import { useEffect, useRef, useState } from 'react';

/**
 * #292(12/09 연결 몰림): 흰 'Application error' 화면 대신 우리 오류 화면.
 * 3초 뒤 자동으로 다시 불러온다. 같은 탭에서 1분 안에 3번까지만 자동(무한 새로고침 방지), 그 뒤에는 [다시 시도]만.
 * 입력 중이던 업무 제목은 각 입력칸이 sessionStorage 에 따로 남긴다(TaskQuick).
 */
const KEY = 'wos_err_retry';
const WINDOW_MS = 60_000;
const MAX_AUTO = 3;

function takeAutoSlot(): boolean {
  try {
    const now = Date.now();
    const list = (JSON.parse(sessionStorage.getItem(KEY) ?? '[]') as number[]).filter((t) => now - t < WINDOW_MS);
    if (list.length >= MAX_AUTO) return false;
    list.push(now);
    sessionStorage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch { return true; }
}

export function BusyErrorScreen({ onRetry, digest, full = false }: { onRetry: () => void; digest?: string; full?: boolean }) {
  const [left, setLeft] = useState<number | null>(null);
  const done = useRef(false);
  useEffect(() => {
    if (!takeAutoSlot()) return;
    setLeft(3);
    const timer = setInterval(() => setLeft((s) => (s === null ? s : s - 1)), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (left === 0 && !done.current) { done.current = true; onRetry(); }
  }, [left, onRetry]);
  const retry = () => { done.current = true; setLeft(null); onRetry(); };
  return (
    <main role="alert" data-testid="busy-error" className={`flex flex-col items-center justify-center gap-3 bg-slate-50 px-4 text-center ${full ? 'min-h-dvh' : 'min-h-[60vh]'}`}>
      <h1 className="text-lg font-semibold text-ink">잠시 연결이 몰렸습니다</h1>
      <p className="text-sm text-ink-2">
        {left !== null && left > 0 ? `자동으로 다시 불러옵니다(${left}초)` : left === 0 ? '다시 불러오는 중…' : '아래 단추를 눌러 다시 불러와 주세요.'}
      </p>
      <p className="text-xs text-ink-3">입력하던 업무 제목은 지워지지 않습니다.</p>
      <button type="button" onClick={retry} data-testid="busy-error-retry" className="mt-1 rounded-input bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700">다시 시도</button>
      {digest && <p className="mt-2 text-[11px] text-ink-3">오류 번호 {digest}</p>}
    </main>
  );
}
