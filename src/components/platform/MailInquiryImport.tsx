'use client';
import { useState } from 'react';
import { api, useApi } from '@/components/client';
import { Button, cx, fmtDateTime, toast } from '@/components/ui';

type Row = { created_at: string; received_at: string | null; decision: string; reason: string | null; subject: string | null; task_id: string | null; task_title: string | null };
type D = { enabled: boolean; enabledAt: string | null; lastCheckedAt: string | null; lastOkAt: string | null; lastError: string | null; importedCount: number; aiReady: boolean; lookbackDays: number;
  account: { fromEmail: string; providerLabel: string; supported: boolean } | null; week: Record<string, number>; recent: Row[]; pending: Row[] };

const LABEL: Record<string, { t: string; c: string }> = {
  inquiry: { t: '문의 등록', c: 'bg-emerald-50 text-emerald-700' }, unsure: { t: '확인 필요', c: 'bg-amber-50 text-amber-800' }, held: { t: 'AI 판단 못 함', c: 'bg-amber-50 text-amber-800' },
  duplicate: { t: '이미 등록됨', c: 'bg-slate-100 text-ink-2' }, not_inquiry: { t: '문의 아님', c: 'bg-slate-100 text-ink-2' }, skipped: { t: '규칙으로 거름', c: 'bg-slate-100 text-ink-2' },
};

/** 대표 12/28 "대부분 회사 네이버메일 계정으로 들어옴" → 회사 메일함에서 새 문의 메일을 자동으로 문의 업무로. 다짐 슈퍼관리자만(다른 회사는 API 404 → 안 보임) */
export function MailInquiryImport() {
  const { data, reload } = useApi<D>('/api/platform/inquiries/mail-import');
  const [busy, setBusy] = useState(false);
  if (!data) return null;
  const toggle = async (on: boolean) => {
    if (on && !confirm(`회사 메일함(${data.account?.fromEmail ?? ''})을 정기적으로 읽어 새 문의 메일을 업무로 등록합니다.\n처음에는 최근 ${data.lookbackDays}일 메일부터 봅니다. 켤까요?`)) return;
    setBusy(true);
    try { await api('/api/platform/inquiries/mail-import', { method: 'PUT', body: { enabled: on } }); toast.ok(on ? '켰습니다 — [지금 확인]으로 바로 볼 수 있습니다' : '껐습니다'); reload(); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const runNow = async () => {
    setBusy(true);
    try {
      const r = await api<{ result: any }>('/api/platform/inquiries/mail-import/run', { method: 'POST' });
      const x = r.result ?? {};
      if (x.error || x.stop) toast.error(x.error || x.stop);
      else if (x.busy) toast.ok('이미 확인 중입니다 — 잠시 뒤 새로고침하세요');
      else toast.ok(`메일 ${x.processed ?? 0}통 확인 · 새 문의 ${x.created ?? 0}건 등록${x.unsure ? ` · 확인 필요 ${x.unsure}통` : ''}${x.checked > (x.processed ?? 0) ? ' · 남은 메일은 다음 실행에' : ''}`);
      reload();
    } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const w = data.week;
  const canOn = !!data.account?.supported && data.aiReady;
  return (
    <section className="rounded-card border border-line bg-white shadow-card" data-testid="mail-inquiry-import">
      <h2 className="border-b border-line px-3 py-2 text-sm font-semibold">회사 메일함 문의 자동 가져오기 <span className="text-xs font-normal text-ink-3">메일로 바로 온 문의 → &lsquo;웹사이트 문의&rsquo; 프로젝트에 [다짐 메일 문의] 업무로</span></h2>
      <div className="space-y-3 p-3 text-sm">
        {data.account
          ? <p className="text-xs text-ink-2">읽는 메일함: <b className="font-medium text-ink">{data.account.fromEmail}</b> ({data.account.providerLabel}) · 받은편지함을 읽기만 합니다 — 읽음 표시·삭제·이동하지 않습니다{!data.account.supported && <span className="text-red-600"> · 이 메일 종류는 지원하지 않습니다</span>}</p>
          : <p className="text-xs text-red-600">회사 메일 계정이 연결돼 있지 않습니다 — <a className="underline" href="/admin/mail">설정 → 메일</a>에서 먼저 연결하세요</p>}
        {!data.aiReady && <p className="text-xs text-red-600">AI 가 설정돼 있지 않아 켤 수 없습니다</p>}
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-2">
            <input type="checkbox" checked={data.enabled} disabled={busy || (!data.enabled && !canOn)} onChange={(e) => toggle(e.target.checked)} data-testid="mail-import-toggle" />
            자동 가져오기 {data.enabled ? '켜짐' : '꺼짐'}
          </label>
          {data.enabled && <Button size="sm" variant="secondary" onClick={runNow} disabled={busy} data-testid="mail-import-run">{busy ? '확인 중…' : '지금 확인'}</Button>}
        </div>
        {data.enabled && (
          <p className="text-xs text-ink-2" data-testid="mail-import-status">
            마지막 확인 {data.lastCheckedAt ? fmtDateTime(data.lastCheckedAt) : '아직 없음'} · 지금까지 등록 {data.importedCount}건
            {' '}· 최근 7일: 문의 등록 {w.inquiry ?? 0}건 · 확인 필요 {(w.unsure ?? 0) + (w.held ?? 0)}통 · 문의 아님 {w.not_inquiry ?? 0} · 규칙으로 거름 {w.skipped ?? 0}
          </p>
        )}
        {data.lastError && <p className="rounded border border-red-200 bg-red-50 px-2 py-1 text-xs text-red-700" data-testid="mail-import-error">멈춤: {data.lastError}</p>}
        <p className="text-xs leading-relaxed text-ink-3">정기 실행(낮 15분·밤 30분)마다 새 메일을 봅니다. 광고·뉴스레터·자동 발송·답장 메일은 규칙으로 먼저 거르고, 남은 메일만 AI 가 새 고객 문의인지 판단합니다(전화번호·메일 주소는 가린 뒤 보냄). 확실한 문의만 업무로 만들고, 애매한 메일은 업무를 만들지 않고 아래 목록에 제목만 &lsquo;확인 필요&rsquo;로 남긴 뒤 알림을 보냅니다. 문의가 아닌 메일은 제목·보낸 사람·내용을 저장하지 않고, 급여·인사·인증번호 같은 민감한 메일은 AI 에 보내지 않습니다. 직원이 그 메일을 보고 이미 [전화·메일 문의 등록]으로 넣었으면 새로 만들지 않습니다.</p>
        {!!data.pending?.length && (
          <div className="rounded border border-amber-200 bg-amber-50/50 p-2">
            <h3 className="text-xs font-semibold text-amber-800">확인 필요 메일 (최근 14일 · 업무를 만들지 않음)</h3>
            <p className="text-xs text-ink-3">메일함에서 열어 보고 문의면 업무 화면 [전화·메일 문의 등록 → 메일로 받음]으로 넣어 주세요.</p>
            <ul className="mt-1 space-y-0.5 text-xs" data-testid="mail-import-pending">
              {data.pending.map((r, k) => (
                <li key={k} className="flex flex-wrap items-center gap-1.5">
                  <span className="text-ink-3">{fmtDateTime(r.received_at ?? r.created_at)}</span>
                  <span className="min-w-0 break-all">{r.subject || '(제목 없음)'}</span>
                  <span className="text-ink-3">{r.decision === 'held' ? 'AI 판단 못 함' : r.reason}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {!!data.recent.length && (
          <div>
            <h3 className="text-xs font-semibold text-ink-2">최근 확인한 메일</h3>
            <ul className="mt-1 space-y-0.5 text-xs" data-testid="mail-import-recent">
              {data.recent.map((r, k) => {
                const l = LABEL[r.decision] ?? { t: r.decision, c: 'bg-slate-100 text-ink-2' };
                return (
                  <li key={k} className="flex flex-wrap items-center gap-1.5">
                    <span className="text-ink-3">{fmtDateTime(r.received_at ?? r.created_at)}</span>
                    <span className={cx('rounded px-1.5 py-0.5', l.c)}>{l.t}</span>
                    {r.task_id ? <a className="min-w-0 break-all text-accent-600 underline" href={`/tasks/${r.task_id}`}>{r.task_title ?? r.subject}</a>
                      : r.subject ? <span className="min-w-0 break-all">{r.subject} <span className="text-ink-3">— 메일함에서 확인 후 문의면 [전화·메일 문의 등록]</span></span>
                      : <span className="text-ink-3">{r.reason}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
}
