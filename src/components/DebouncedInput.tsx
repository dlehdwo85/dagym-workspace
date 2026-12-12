'use client';
import { useEffect, useRef, useState } from 'react';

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
