'use client';
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ImagePlus, Images, Loader2, OctagonX, Trash2 } from 'lucide-react';
import { ApiError, api, useApi } from '@/components/client';
import { shrinkImage } from '@/components/Attachments';
import { AiMark, Button, Card, Empty, ErrorBox, Field, Modal, PageHeader, Skeleton, cx, inputCls, toast } from '@/components/ui';

type Style = {
  summary: string; layouts: string[]; textAmount: 'low' | 'mid' | 'high'; titleScale: 'small' | 'medium' | 'large'; mood: 'dark' | 'light' | 'vivid' | 'pastel';
  photoUse: 'full' | 'partial' | 'none'; photoSubject: string; decoration: string[]; tone: string; brandNames: string[]; logo: boolean; faces: boolean;
};
type Item = { id: string; brandId: string | null; sourceNote: string | null; status: 'new' | 'analyzed' | 'failed'; error: string | null; style: Style | null;
  analyzedAt: string | null; createdBy: string; createdAt: string; expiresAt: string; purged: boolean; images: string[]; costKrw: number | null };
type Board = { items: Item[]; month: { used: number; cap: number; plan: string | null }; brands: { id: string; name: string }[]; canOverride: boolean; templates: Record<string, string> };
type Check = { kind: 'image' | 'text' | 'name' | 'color'; level: 'block' | 'warn' | 'ok'; text: string };
type Made = { image: string; template: string; wanted: string | null; label: string; tone: 'dark' | 'light' | null; brandId: string; photos: number; checks: { blocked: boolean; warned: boolean; items: Check[] } };

const TEXT_AMOUNT = { low: '적음', mid: '보통', high: '많음' } as const;
const TITLE = { small: '작게', medium: '보통', large: '크게' } as const;
const MOOD = { dark: '어두운 바탕·고대비', light: '밝은 바탕', vivid: '강한 원색', pastel: '밝은 파스텔' } as const;
const PHOTO = { full: '꽉 채움', partial: '일부', none: '없음' } as const;
/** 조절 칩 — 틀 설정값만 바꿔 다시 그림(AI 안 씀) */
const CHIPS: { key: string; label: string; set: { template?: string | null; tone?: 'dark' | 'light' | null } }[] = [
  { key: 'dark', label: '바탕 진하게', set: { tone: 'dark' } },
  { key: 'light', label: '바탕 밝게', set: { tone: 'light' } },
  { key: 'photo', label: '사진 크게', set: { template: 'photo_fade' } },
  { key: 'title', label: '글자 크게', set: { template: 'statement' } },
  { key: 'list', label: '목록형', set: { template: 'list' } },
  { key: 'plain', label: '제목형', set: { template: 'title' } },
];
const daysLeft = (iso: string) => Math.max(0, Math.ceil((Date.parse(iso) - Date.now()) / 864e5));
const toDataUrl = (f: File) => new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(f); });

/**
 * 레퍼런스 보드(대표 11/29 1단계 · 설계 docs/research/REFERENCE_BOARD_DESIGN_2026-11-27.md):
 * 올리기 → [분석](표준 모델 1회, 구조·분위기만) → [이 스타일로 만들기](우리 틀·색·사진, 서버가 그림) → 나란히 다듬기(칩) → 베끼기 검사 → 승인함.
 * 레퍼런스 그림은 비공개(게시 안 함)·90일 뒤 삭제 · 얼굴이 보이면 흐리게.
 */
export function ReferenceBoard() {
  const { data, error, loading, reload } = useApi<Board>('/api/marketing/references');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const open = data?.items.find((x) => x.id === openId) ?? null;
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader icon={Images} title="레퍼런스 보드"
        sub="마음에 드는 게시물 그림을 올리면 구조와 분위기만 읽어, 우리 브랜드 색·사진·글로 새 시안을 만듭니다. 레퍼런스 그림은 게시하지 않고 90일 뒤 지웁니다."
        actions={<Button size="sm" onClick={() => setAdding(true)} data-testid="ref-new"><ImagePlus className="size-4" aria-hidden />레퍼런스 올리기</Button>} />
      {data && <p className="mb-3 text-sm text-ink-2" data-testid="ref-month">이번 달 분석 <b className="text-ink">{data.month.used}</b> / {data.month.cap}회{data.month.plan ? '' : ' (요금제 미정 — 베이직 기준)'}</p>}
      {error ? <ErrorBox error={error} retry={reload} /> : loading && !data ? <Skeleton rows={4} /> : !data?.items.length ? (
        <Empty icon={Images} title="아직 올린 레퍼런스가 없습니다" action={<Button size="sm" onClick={() => setAdding(true)}>레퍼런스 올리기</Button>}>
          다른 회사 게시물을 그대로 쓰지 않고, 배치·글자 양·분위기만 참고해 우리 것으로 만듭니다.
        </Empty>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="ref-list">
          {data.items.map((r) => (
            <li key={r.id}>
              <button type="button" onClick={() => setOpenId(r.id)} data-testid="ref-card" data-ref={r.id}
                className="block w-full overflow-hidden rounded-card border border-line bg-surface text-left shadow-card hover:border-brand-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                <div className="relative aspect-[4/5] bg-canvas">
                  {r.images[0] ? <img src={r.images[0]} alt="" className={cx('size-full object-cover', r.style?.faces && 'blur-sm')} loading="lazy" />
                    : <span className="flex size-full items-center justify-center px-2 text-center text-xs text-ink-3">90일이 지나 그림을 지웠습니다</span>}
                </div>
                <div className="min-w-0 space-y-1 p-2.5">
                  <p className="line-clamp-2 text-sm font-medium text-ink">{r.style?.summary || r.sourceNote || '분석 전 레퍼런스'}</p>
                  <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
                    <span className={cx(r.status === 'analyzed' ? 'text-emerald-700' : r.status === 'failed' ? 'text-red-700' : 'text-ink-2')}>{r.status === 'analyzed' ? '분석됨' : r.status === 'failed' ? '분석 실패' : '분석 전'}</span>
                    {!r.purged && <span>그림 {daysLeft(r.expiresAt)}일 뒤 삭제</span>}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {adding && data && <AddModal brands={data.brands} onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); reload(); setOpenId(id); }} />}
      {open && data && <Detail key={open.id} item={open} board={data} onClose={() => setOpenId(null)} onChanged={reload} />}
    </div>
  );
}

function AddModal({ brands, onClose, onDone }: { brands: Board['brands']; onClose: () => void; onDone: (id: string) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  const [brandId, setBrandId] = useState(brands[0]?.id ?? '');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  const submit = async () => {
    if (!files.length) return toast.error('그림을 1장 이상 골라 주세요');
    if (!confirm) return toast.error("'참고용 · 게시하지 않음'에 체크해 주세요");
    setBusy(true);
    try {
      const images = await Promise.all(files.map(async (f) => toDataUrl(await shrinkImage(f))));
      const r = await api<{ id: string }>('/api/marketing/references', { body: { brandId: brandId || null, sourceNote: note.trim() || undefined, confirm: true, images } });
      toast.ok('올렸습니다 — [분석]을 누르면 스타일 카드를 만듭니다');
      onDone(r.id);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="레퍼런스 올리기">
      <div className="space-y-3">
        <Field label="그림(최대 3장)" hint="마음에 드는 게시물 화면을 캡처해 올리세요. JPG·PNG·WEBP.">
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple data-testid="ref-files" className="block w-full text-sm"
            onChange={(e) => { const fs = Array.from(e.target.files ?? []).slice(0, 3); if ((e.target.files?.length ?? 0) > 3) toast.error('3장까지만 올립니다'); setFiles(fs); }} />
        </Field>
        {previews.length > 0 && <div className="flex gap-2">{previews.map((u) => <img key={u} src={u} alt="" className="h-24 w-20 rounded-input border border-line object-cover" />)}</div>}
        {brands.length > 1 && (
          <Field label="어느 브랜드용인가요">
            <select className={inputCls} value={brandId} onChange={(e) => setBrandId(e.target.value)} data-testid="ref-brand">
              {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="출처 메모(선택)" hint="어디서 봤는지 적어 두면 나중에 찾기 쉽습니다.">
          <input className={inputCls} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} data-testid="ref-note" />
        </Field>
        <label className="flex items-start gap-2 text-sm text-ink">
          <input type="checkbox" className="mt-0.5" checked={confirm} onChange={(e) => setConfirm(e.target.checked)} data-testid="ref-confirm" />
          <span>참고용 · 게시하지 않음 — 이 그림은 구조·분위기를 읽는 데만 쓰고, 로고·문구·색·그림은 그대로 쓰지 않습니다.</span>
        </label>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>닫기</Button>
          <Button onClick={submit} disabled={busy} data-testid="ref-upload">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}올리기</Button>
        </div>
      </div>
    </Modal>
  );
}

function Detail({ item, board, onClose, onChanged }: { item: Item; board: Board; onClose: () => void; onChanged: () => void }) {
  const [analyzing, setAnalyzing] = useState(false);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [brandId, setBrandId] = useState(item.brandId ?? board.brands[0]?.id ?? '');
  const [opt, setOpt] = useState<{ template?: string | null; tone?: 'dark' | 'light' | null }>({});
  const [made, setMade] = useState<Made | null>(null);
  const [making, setMaking] = useState(false);
  const [reason, setReason] = useState('');
  const [sending, setSending] = useState(false);
  const s = item.style;

  const analyze = async () => {
    setAnalyzing(true);
    try { const r = await api<{ costKrw: number }>(`/api/marketing/references/${item.id}/analyze`, { body: {} }); toast.ok(`스타일 카드를 만들었습니다(약 ${r.costKrw}원)`); onChanged(); }
    catch (e) { toast.error((e as Error).message); onChanged(); } finally { setAnalyzing(false); }
  };
  const make = async (next = opt) => {
    if (title.trim().length < 2) return toast.error('제목을 2자 이상 적어 주세요');
    setMaking(true);
    try {
      const r = await api<Made>(`/api/marketing/references/${item.id}/make`, { body: { title: title.trim(), body: body.trim(), brandId: brandId || null, ...next } });
      setMade(r); setOpt(next);
    } catch (e) { toast.error((e as Error).message); } finally { setMaking(false); }
  };
  const submit = async () => {
    if (!made) return;
    setSending(true);
    try {
      await api(`/api/marketing/references/${item.id}/submit`, { body: { title: title.trim(), body: body.trim(), brandId: brandId || null, ...opt, ...(made.checks.warned ? { reason: reason.trim() } : {}) } });
      toast.ok('승인함에 올렸습니다 — 승인되면 게시 일정에 들어갑니다');
      onClose();
    } catch (e) {
      if (e instanceof ApiError && e.detail?.items) setMade({ ...made, checks: e.detail });
      toast.error((e as Error).message);
    } finally { setSending(false); }
  };
  const remove = async () => {
    if (!window.confirm('이 레퍼런스(그림·스타일 카드)를 지울까요?')) return;
    try { await api(`/api/marketing/references/${item.id}`, { method: 'DELETE' }); toast.ok('지웠습니다'); onClose(); onChanged(); }
    catch (e) { toast.error((e as Error).message); }
  };
  const capFull = board.month.used >= board.month.cap;
  return (
    <Modal open onClose={onClose} title={s?.summary || '레퍼런스'} xl>
      <div className="space-y-4" data-testid="ref-detail">
        <div className="grid gap-4 md:grid-cols-2">
          <section className="min-w-0 space-y-2">
            <h3 className="text-sm font-semibold text-ink">레퍼런스{s?.faces ? <span className="ml-1 font-normal text-ink-3">(얼굴이 보여 흐리게 표시)</span> : null}</h3>
            {item.images.length ? (
              <div className="grid grid-cols-3 gap-2">{item.images.map((u) => <img key={u} src={u} alt="레퍼런스 그림" className={cx('aspect-[4/5] w-full rounded-input border border-line object-cover', s?.faces && 'blur-sm')} />)}</div>
            ) : <p className="rounded-input border border-dashed border-line p-4 text-sm text-ink-3">90일이 지나 그림을 지웠습니다. 스타일 카드는 그대로 씁니다.</p>}
            {item.sourceNote && <p className="text-xs text-ink-3">출처: {item.sourceNote}</p>}
          </section>
          <section className="min-w-0 space-y-2">
            <h3 className="text-sm font-semibold text-ink">우리 시안</h3>
            {made ? (
              <figure className="space-y-1">
                <img src={made.image} alt="우리 시안 미리보기" className="w-full rounded-input border border-line" data-testid="ref-made" />
                <figcaption className="text-xs text-ink-3">틀: {made.label}{made.wanted && made.wanted !== made.template ? ` (고른 틀 '${board.templates[made.wanted] ?? made.wanted}'에 필요한 사진·화면이 모자라 바꿈)` : ''} · 우리 사진 {made.photos}장</figcaption>
              </figure>
            ) : <p className="rounded-input border border-dashed border-line p-4 text-sm text-ink-3">{s ? '아래에 글을 적고 [이 스타일로 만들기]를 누르세요.' : '먼저 [분석]으로 스타일 카드를 만드세요.'}</p>}
          </section>
        </div>

        {!s ? (
          <div className="flex flex-wrap items-center gap-2 rounded-card border border-line bg-canvas p-3">
            <p className="min-w-0 flex-1 text-sm text-ink-2">{item.status === 'failed' ? `분석 실패: ${item.error ?? '알 수 없음'} — 다시 누를 수 있습니다.` : '표준 모델이 그림을 보고 배치·글자 양·분위기만 읽습니다. 1장 약 27원, 3장 약 37원(어림).'}
              <span className="ml-1 text-ink-3">이번 달 {board.month.used}/{board.month.cap}회</span></p>
            <Button size="sm" onClick={analyze} disabled={analyzing || capFull || !item.images.length} data-testid="ref-analyze">
              {analyzing ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <AiMark />}{capFull ? '이번 달 분석을 다 씀' : '분석'}
            </Button>
          </div>
        ) : (
          <Card className="p-3" data-testid="ref-style">
            <h3 className="mb-2 text-sm font-semibold text-ink">스타일 카드{item.costKrw != null ? <span className="ml-1 font-normal text-ink-3">· 분석 원가 약 {item.costKrw}원</span> : null}</h3>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
              <dt className="text-ink-3">배치</dt><dd className="min-w-0 text-ink">{s.layouts.map((l) => board.templates[l] ?? l).join(' · ') || '-'}</dd>
              <dt className="text-ink-3">글자 양</dt><dd className="text-ink">{TEXT_AMOUNT[s.textAmount]} · 제목 {TITLE[s.titleScale]}</dd>
              <dt className="text-ink-3">분위기</dt><dd className="text-ink">{MOOD[s.mood]} — 색은 우리 브랜드 키트에서</dd>
              <dt className="text-ink-3">사진</dt><dd className="min-w-0 text-ink">{PHOTO[s.photoUse]}{s.photoSubject ? ` · ${s.photoSubject}` : ''}</dd>
              {s.decoration.length > 0 && <><dt className="text-ink-3">꾸밈</dt><dd className="min-w-0 text-ink">{s.decoration.join(' · ')}</dd></>}
              {s.tone && <><dt className="text-ink-3">말투</dt><dd className="min-w-0 text-ink">{s.tone}</dd></>}
              <dt className="text-ink-3">주의</dt><dd className="min-w-0 text-ink">{[s.logo && '로고 있음', s.faces && '얼굴 있음', s.brandNames.length && `상호 ${s.brandNames.join(', ')}`].filter(Boolean).join(' · ') || '없음'}</dd>
            </dl>
          </Card>
        )}

        {s && (
          <section className="space-y-2">
            <div className="grid gap-2 md:grid-cols-[1fr_auto]">
              <Field label="제목">
                <input className={inputCls} value={title} maxLength={120} onChange={(e) => setTitle(e.target.value)} placeholder="예: 신규 회원 등록 절차가 바뀌었습니다" data-testid="ref-title" />
              </Field>
              {board.brands.length > 1 && (
                <Field label="브랜드">
                  <select className={inputCls} value={brandId} onChange={(e) => setBrandId(e.target.value)}>{board.brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
                </Field>
              )}
            </div>
            <Field label="본문(선택)" hint="사실·숫자는 우리 자료에 있는 것만 씁니다. 레퍼런스 문구는 옮기지 마세요.">
              <textarea className={cx(inputCls, 'min-h-[72px]')} value={body} maxLength={3000} onChange={(e) => setBody(e.target.value)} data-testid="ref-body" />
            </Field>
            <div className="flex flex-wrap items-center gap-2">
              <Button onClick={() => make({})} disabled={making} data-testid="ref-make">{making ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}이 스타일로 만들기</Button>
              {made && CHIPS.map((c) => {
                const on = (c.set.tone !== undefined && opt.tone === c.set.tone) || (c.set.template !== undefined && opt.template === c.set.template);
                return <button key={c.key} type="button" disabled={making} onClick={() => make({ ...opt, ...c.set })} data-testid={`ref-chip-${c.key}`}
                  className={cx('rounded-full border px-3 py-1 text-sm', on ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line text-ink-2 hover:bg-canvas')}>{c.label}</button>;
              })}
            </div>
          </section>
        )}

        {made && (
          <section className="space-y-2" data-testid="ref-checks">
            <h3 className="text-sm font-semibold text-ink">베끼기 검사</h3>
            <ul className="space-y-1 text-sm">
              {made.checks.items.map((c) => (
                <li key={c.kind} className="flex items-start gap-2" data-level={c.level}>
                  {c.level === 'block' ? <OctagonX className="mt-0.5 size-4 shrink-0 text-red-600" aria-label="막힘" /> : c.level === 'warn' ? <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600" aria-label="경고" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-label="통과" />}
                  <span className="min-w-0 text-ink">{c.text}</span>
                </li>
              ))}
            </ul>
            {made.checks.warned && !made.checks.blocked && (board.canOverride
              ? <Field label="색 경고를 넘기는 이유(관리자)"><input className={inputCls} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} placeholder="예: 우리 브랜드 기본색이 원래 이 색입니다" data-testid="ref-reason" /></Field>
              : <p className="text-sm text-amber-700">색 경고가 있어 관리자가 이유를 적고 올릴 수 있습니다.</p>)}
            <div className="flex flex-wrap justify-end gap-2">
              <Button onClick={submit} disabled={sending || made.checks.blocked || (made.checks.warned && (!board.canOverride || reason.trim().length < 2))} data-testid="ref-submit">
                {sending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}{made.checks.blocked ? '막힘 — 고친 뒤 올리기' : '승인함에 올리기'}
              </Button>
            </div>
          </section>
        )}

        <div className="flex justify-between border-t border-line pt-3">
          <Button variant="ghost" size="sm" onClick={remove} data-testid="ref-delete"><Trash2 className="size-4" aria-hidden />지우기</Button>
          <Button variant="secondary" size="sm" onClick={onClose}>닫기</Button>
        </div>
      </div>
    </Modal>
  );
}
