'use client';
// #208 화상회의 AI 회의록 카드 — 요약 · 결정 사항 · 할 일 후보 [업무로](한 번만, 담당은 회의에 들어온 같은 이름의 직원 · 없으면 나) · 녹취 보기.
// 회의 끝 화면(MeetRoom)과 화상회의 › 지난 회의(MeetingsHome)에서 같이 쓴다.
import { useState } from 'react';
import Link from 'next/link';
import { Loader2 } from 'lucide-react';
import { Button, cx, toast } from '@/components/ui';
import { call } from './api';
import type { MeetMinutes } from './minutesRec';

const mmss = (s: number) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

export function MinutesCard({ meetingId, m, canTask = true }: { meetingId: string; m: MeetMinutes; canTask?: boolean }) {
  const [tasks, setTasks] = useState<Record<string, string>>(m.todoTasks ?? {});
  const [busy, setBusy] = useState<number | null>(null); const [text, setText] = useState(false);
  async function toTask(i: number) {
    setBusy(i);
    try {
      const r = await call<{ taskId: string; already: boolean; assignee?: string }>(`/api/meetings/${meetingId}/minutes/${m.id}/todos/${i}`, { body: {} });
      setTasks((t) => ({ ...t, [String(i)]: r.taskId }));
      toast.ok(r.already ? '이미 업무로 만들었습니다' : `업무로 만들었습니다${r.assignee ? ` — 담당 ${r.assignee}` : ''}`);
    } catch (e: any) { toast.error(e.message); } finally { setBusy(null); }
  }
  return (
    <div className="space-y-2 rounded-input border border-line bg-white p-3 text-sm text-ink" data-testid="meet-minutes-card">
      <p className="text-xs text-ink-3">{new Date(m.createdAt).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })} · {m.source === 'device' ? '기기 받아쓰기' : '녹음'} {mmss(m.durationSec)}{m.createdByName ? ` · ${m.createdByName}` : ''}
        {m.transcript && <> · <button type="button" className="underline" onClick={() => setText((x) => !x)} data-testid="meet-minutes-text-toggle">{m.source === 'device' ? (text ? '받아 적은 글 닫기' : '받아 적은 글 보기') : text ? '녹취 닫기' : '녹취 보기'}</button></>}</p>
      <p className="whitespace-pre-wrap" data-testid="meet-minutes-summary">{m.summary}</p>
      {m.decisions.length > 0 && <div><p className="text-xs font-semibold text-ink-2">결정 사항</p>
        <ul className="mt-0.5 list-disc space-y-0.5 pl-5" data-testid="meet-minutes-decisions">{m.decisions.map((d, i) => <li key={i}>{d}</li>)}</ul></div>}
      {m.todos.length > 0 && <div><p className="text-xs font-semibold text-ink-2">할 일 후보</p>
        <ul className="mt-0.5 space-y-1" data-testid="meet-minutes-todos">{m.todos.map((t, i) => {
          const done = tasks[String(i)];
          return (
            <li key={i} className="flex items-center gap-2 rounded-input bg-slate-50 px-2.5 py-1.5" data-testid="meet-minutes-todo">
              <span className="min-w-0 flex-1"><span className={cx(done && 'text-ink-3')}>{t.title}</span>
                <span className="ml-1 text-xs text-ink-2">{[t.assignee, t.due ? `기한 ${t.due}` : null].filter(Boolean).join(' · ')}</span>
                {t.detail && <span className="block truncate text-xs text-ink-3">{t.detail}</span>}</span>
              {done ? <Link href={`/tasks/${done}`} className="shrink-0 text-xs font-medium text-green-700 underline" data-testid="meet-minutes-todo-done">업무 열기</Link>
                : canTask && <Button type="button" size="sm" variant="ghost" className="shrink-0" disabled={busy !== null} onClick={() => void toTask(i)} data-testid="meet-minutes-todo-task">{busy === i ? <Loader2 className="animate-spin" /> : null}업무로</Button>}
            </li>
          );
        })}</ul></div>}
      {text && m.transcript && <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap rounded-input bg-slate-50 p-2 text-xs text-ink-2" data-testid="meet-minutes-transcript">{m.transcript}</pre>}
    </div>
  );
}
