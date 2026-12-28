'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { showTask } from './TaskPanelHost';
import { Mail, PhoneIncoming } from 'lucide-react';
import { api, broadcastRefresh } from './client';
import { Button, Field, Modal, cx, inputCls, toast } from './ui';
import { SITES, SITE_KEYS, type Site } from '@/lib/inquirySites';

const TYPES = ['위탁운영', 'HILINK 플랫폼', '운영 진단·컨설팅', '기타'] as const;
type Ch = 'phone' | 'email';
const EMPTY = { channel: 'phone' as Ch, mailReceivedAt: '', site: 'dagym' as Site, inquiryType: '위탁운영' as (typeof TYPES)[number], organization: '', name: '', phone: '', email: '', region: '', message: '' };

/** V21 대표번호 전화 문의 등록 → 업무(웹사이트 문의와 같은 담당·단계·알림) · 대표 12/28: 메일로 직접 받은 문의도 같은 창에서 */
export function PhoneInquiryButton({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const [f, setF] = useState(EMPTY);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true);
    try {
      const r = await api('/api/inquiries/phone', { body: { ...f, mailReceivedAt: f.channel === 'email' && f.mailReceivedAt ? f.mailReceivedAt : undefined, organization: f.organization || undefined, name: f.name || undefined, phone: f.phone || undefined, email: f.email || undefined, region: f.region || undefined } });
      toast.ok(f.channel === 'email' ? '메일 문의를 업무로 등록했습니다' : '전화 문의를 업무로 등록했습니다'); setOpen(false); setF(EMPTY); broadcastRefresh();
      if (r.taskId) showTask(r.taskId, (h) => router.push(h)); // #1165: 만든 업무도 오른쪽 패널(이어서 적기)
    } catch (er: any) { toast.error(er.message); } finally { setBusy(false); }
  }
  const set = (p: Partial<typeof f>) => setF({ ...f, ...p });
  const mail = f.channel === 'email';
  return (
    <>
      <Button size="sm" variant="secondary" className={className} onClick={() => setOpen(true)} data-testid="phone-inquiry-open"><PhoneIncoming />전화·메일 문의 등록</Button>
      <Modal open={open} onClose={() => setOpen(false)} title={mail ? '메일 문의 등록' : '전화 문의 등록'}>
        <form onSubmit={save} className="space-y-3" data-testid="phone-inquiry-form">
          <div className="inline-flex rounded-lg border border-line p-0.5" role="group" aria-label="받은 곳">
            {([['phone', '전화로 받음', PhoneIncoming], ['email', '메일로 받음', Mail]] as const).map(([c, label, Icon]) => (
              <button key={c} type="button" onClick={() => set({ channel: c })} aria-pressed={f.channel === c} data-testid={`pi-ch-${c}`}
                className={cx('inline-flex items-center gap-1.5 rounded-md px-3 py-1 text-sm', f.channel === c ? 'bg-brand-50 font-medium text-brand-700' : 'text-ink-2 hover:bg-slate-50')}><Icon className="size-4" />{label}</button>))}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {SITE_KEYS.map((s) => <button key={s} type="button" onClick={() => set({ site: s })} aria-pressed={f.site === s}
              className={cx('rounded-full border px-3 py-1 text-sm', f.site === s ? 'border-brand-600 bg-brand-50 font-medium text-brand-700' : 'border-line hover:bg-slate-50')}>{SITES[s].label} {mail ? '메일' : '대표번호'}</button>)}
          </div>
          <Field label="문의 유형"><select className={inputCls} value={f.inquiryType} onChange={(e) => set({ inquiryType: e.target.value as never })}>{TYPES.map((t) => <option key={t}>{t}</option>)}</select></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="소속 (아파트명 등)"><input className={inputCls} value={f.organization} onChange={(e) => set({ organization: e.target.value })} data-testid="pi-org" /></Field>
            <Field label="이름"><input className={inputCls} value={f.name} onChange={(e) => set({ name: e.target.value })} /></Field>
            <Field label="연락처"><input className={inputCls} value={f.phone} onChange={(e) => set({ phone: e.target.value })} inputMode="tel" data-testid="pi-phone" /></Field>
            <Field label={mail ? '보낸 사람 메일' : '이메일 (있으면)'}><input className={inputCls} type="email" value={f.email} onChange={(e) => set({ email: e.target.value })} data-testid="pi-email" /></Field>
            <Field label="지역"><input className={inputCls} value={f.region} onChange={(e) => set({ region: e.target.value })} /></Field>
            {mail && <Field label="메일 받은 날짜·시각 (있으면)"><input className={inputCls} type="datetime-local" value={f.mailReceivedAt} onChange={(e) => set({ mailReceivedAt: e.target.value })} data-testid="pi-mail-at" /></Field>}
          </div>
          <Field label={mail ? '메일 내용 (본문을 그대로 붙여 넣기)' : '문의 내용'}><textarea className={inputCls} rows={mail ? 8 : 4} required value={f.message} onChange={(e) => set({ message: e.target.value })} data-testid="pi-message" /></Field>
          <p className="text-xs text-ink-3">{mail ? '회사 메일함으로 바로 온 문의 중 워크인에 자동으로 들어오지 않은 것은 여기서 등록합니다. ' : ''}등록하면 웹사이트 문의처럼 유형별 담당자에게 업무(1차 연락 ~ 결과 기록 단계)가 만들어집니다. 연락처는 업무 담당·요청자·관리자만 봅니다.</p>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setOpen(false)}>취소</Button><Button type="submit" disabled={busy} data-testid="pi-save">등록</Button></div>
        </form>
      </Modal>
    </>
  );
}
