'use client';
import { forwardRef, startTransition, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

/**
 * #293(대표 12/12 '글자를 치면 한참 뒤에 써진다'): 검색칸 글자 입력과 큰 목록 다시 그리기를 떼어 놓는 입력칸.
 * 글자는 이 칸 안에서만 바로 바뀌고(가벼움), 목록 쪽(onValue)에는 치기를 멈춘 뒤 delay(기본 0.2초) 한 번만 알린다. Enter 는 바로.
 * 밖에서 value 가 바뀌면(주소·초기화 등) 칸도 따라간다 — 내가 보낸 값이 돌아온 것은 무시(치는 중 글자가 되돌아가지 않게).
 */
type Props = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'defaultValue'> & { value: string; onValue: (v: string) => void; delay?: number };

export function DebouncedInput({ value, onValue, delay = 200, onKeyDown, onBlur, ...rest }: Props) {
  const [local, setLocal] = useState(value);
  const sent = useRef(value);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cb = useRef(onValue); cb.current = onValue;
  useEffect(() => { if (value !== sent.current) { sent.current = value; setLocal(value); } }, [value]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const send = (v: string) => { if (timer.current) { clearTimeout(timer.current); timer.current = null; } if (v !== sent.current) { sent.current = v; cb.current(v); } };
  return (
    <input
      {...rest}
      value={local}
      onChange={(e) => { const v = e.target.value; setLocal(v); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => send(v), v ? delay : 0); }}
      onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(local); onKeyDown?.(e); }}
      onBlur={(e) => { send(local); onBlur?.(e); }}
    />
  );
}

type LagProps = Omit<React.InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange' | 'defaultValue'> & { value: string; onValue: (v: string) => void };
/**
 * #293 2차(데스크톱 재측정 12/12 — 업무 등록 창 제목 CPU 1/4 평균 101ms): 글자는 이 칸만 바로 다시 그리고,
 * 창 전체(자동 인식·담당 고르기·템플릿 등)는 뒤따라(startTransition — 다음 글자가 오면 멈췄다가 다시) 그린다.
 * Enter·Esc·칸 벗어남 때는 바로 맞춰서(flushSync) 저장·닫기가 마지막 글자까지 본다. 부모가 값을 바꾸면(템플릿·AI 채우기·계속 추가) 그 값으로.
 */
export const LagInput = forwardRef<HTMLInputElement, LagProps>(function LagInput({ value, onValue, onKeyDown, onBlur, ...rest }, ref) {
    const [local, setLocal] = useState(value);
    const pending = useRef<string[]>([]);
    const latest = useRef(value);
    const cb = useRef(onValue); cb.current = onValue;
    useEffect(() => {
      const i = pending.current.lastIndexOf(value);
      if (i >= 0) { pending.current = pending.current.slice(i + 1); return; } // 내가 보낸 값이 돌아옴
      pending.current = []; latest.current = value; setLocal(value); // 부모가 바꾼 값
    }, [value]);
    const flush = () => { if (pending.current.length) { const v = latest.current; flushSync(() => cb.current(v)); } };
    return (
      <input {...rest} ref={ref} value={local}
        onChange={(e) => { const v = e.target.value; latest.current = v; setLocal(v); pending.current.push(v); startTransition(() => cb.current(v)); }}
        onKeyDown={(e) => { if ((e.key === 'Enter' && !e.nativeEvent.isComposing) || e.key === 'Escape') flush(); onKeyDown?.(e); }}
        onBlur={(e) => { flush(); onBlur?.(e); }} />
    );
});
