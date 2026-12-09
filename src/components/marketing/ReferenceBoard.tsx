'use client';
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, ImagePlus, Images, Loader2, OctagonX, Pencil, Trash2, X } from 'lucide-react';
import { ApiError, api, useApi } from '@/components/client';
import { shrinkImage } from '@/components/Attachments';
import { AiMark, Button, Card, Empty, ErrorBox, Field, Modal, PageHeader, Skeleton, btnCls, cx, inputCls, toast } from '@/components/ui';
import { useUrlState } from '@/components/urlState';

type Style = {
  summary: string; layouts: string[]; textAmount: 'low' | 'mid' | 'high'; titleScale: 'small' | 'medium' | 'large'; mood: 'dark' | 'light' | 'vivid' | 'pastel';
  photoUse: 'full' | 'partial' | 'none'; photoSubject: string; decoration: string[]; tone: string; brandNames: string[]; logo: boolean; faces: boolean;
  /** #271 (라) 제목 글씨(12/09 이후 분석부터) */
  type?: { weight: 'heavy' | 'medium'; ratio: 'big' | 'mid' | 'small'; tracking: 'tight' | 'normal' | 'wide'; align: 'left' | 'center'; accent: boolean };
};
const typeLine = (t: NonNullable<Style['type']>) => [t.weight === 'heavy' ? '아주 굵게' : '보통 굵기', { big: '본문보다 아주 크게', mid: '본문의 2~3배', small: '본문보다 조금 크게' }[t.ratio],
  { tight: '자간 좁게', normal: '자간 보통', wide: '자간 넓게' }[t.tracking], t.align === 'center' ? '가운데 정렬' : '왼쪽 정렬', t.accent ? '낱말 하나 강조색' : '강조색 없음'].join(' · ');
type Item = { id: string; brandId: string | null; company: string | null; sourceUrl: string | null; canEdit: boolean; sourceNote: string | null; status: 'new' | 'analyzed' | 'failed'; error: string | null; style: Style | null;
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

/** #236 출처 주소 — http·https 만 링크로(서버도 같은 검사) */
const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\/[^\s]+$/i.test(u) ? u : null);
const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };
const NONE = 'none';
const collator = new Intl.Collator('ko');
/** 브랜드 안에서는 업체 이름 순(업체 미입력은 뒤) → 최근 올린 순 */
const byCompany = (a: Item, b: Item) => (a.company ? 0 : 1) - (b.company ? 0 : 1) || collator.compare(a.company ?? '', b.company ?? '') || Date.parse(b.createdAt) - Date.parse(a.createdAt);

function SourceLink({ url, className, testId = 'ref-source' }: { url: string | null; className?: string; testId?: string }) {
  const u = safeUrl(url);
  if (!u) return null;
  return (
    <a href={u} target="_blank" rel="noopener noreferrer nofollow" data-testid={testId} title={u}
      className={cx('inline-flex min-w-0 items-center gap-1 text-brand-700 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent', className)}>
      <ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="min-w-0 truncate">출처 열기 · {hostOf(u)}</span>
    </a>
  );
}

/**
 * 레퍼런스 보드(대표 11/29 1단계 · 설계 docs/research/REFERENCE_BOARD_DESIGN_2026-11-27.md):
 * 올리기 → [분석](표준 모델 1회, 구조·분위기만) → [이 스타일로 만들기](우리 틀·색·사진, 서버가 그림) → 나란히 다듬기(칩) → 베끼기 검사 → 승인함.
 * 레퍼런스 그림은 비공개(게시 안 함)·90일 뒤 삭제 · 얼굴이 보이면 흐리게.
 * #236(대표 12/05 밤 '뒤죽박죽처럼 보임'): 브랜드 칩·브랜드별 묶음(안에서는 업체 이름 순) · 업체 거르기 · 그림 누르면 크게 · [출처 열기] · 업체 이름·출처 주소 고치기.
 */
export function ReferenceBoard() {
  const { data, error, loading, reload } = useApi<Board>('/api/marketing/references');
  const [adding, setAdding] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const [zoom, setZoom] = useState<{ id: string; n: number } | null>(null);
  const [brand, setBrand] = useUrlState('rb', ''); // '' 전체 · 'none' 브랜드 미지정 · 그 밖 브랜드 id (#242 주소에 둠 — 다녀와도 그대로)
  const [company, setCompany] = useUrlState('rc', ''); // '' 전체 · 'none' 업체 미입력 · 그 밖 업체 이름
  const open = data?.items.find((x) => x.id === openId) ?? null;
  const zoomed = zoom ? data?.items.find((x) => x.id === zoom.id) ?? null : null;

  const view = useMemo(() => {
    const items = data?.items ?? []; const brands = data?.brands ?? [];
    const known = new Set(brands.map((b) => b.id));
    const brandOf = (r: Item) => (r.brandId && known.has(r.brandId) ? r.brandId : NONE);
    const count = new Map<string, number>(); for (const r of items) count.set(brandOf(r), (count.get(brandOf(r)) ?? 0) + 1);
    const all = [...brands.map((b) => ({ id: b.id, name: b.name, n: count.get(b.id) ?? 0 })), ...(count.get(NONE) ? [{ id: NONE, name: '브랜드 미지정', n: count.get(NONE) ?? 0 }] : [])];
    const cur = brand && all.some((c) => c.id === brand) ? brand : '';
    // #238(데스크톱 12/05 '칩에 [시험] 워크인 0'): 레퍼런스가 없는 브랜드 칩은 숨김 — 주소(rb)로 고른 브랜드만 0이어도 보여 줌(아래 빈 안내와 함께)
    const chips = all.filter((c) => c.n > 0 || c.id === cur);
    const inBrand = cur ? items.filter((r) => brandOf(r) === cur) : items;
    const cm = new Map<string, number>(); for (const r of inBrand) { const k = r.company || NONE; cm.set(k, (cm.get(k) ?? 0) + 1); }
    const companies = [...cm.entries()].filter(([k]) => k !== NONE).sort((a, b) => collator.compare(a[0], b[0]));
    const curCo = company && cm.has(company) ? company : '';
    const shown = curCo ? inBrand.filter((r) => (r.company || NONE) === curCo) : inBrand;
    const groups = chips.map((c) => ({ ...c, rows: shown.filter((r) => brandOf(r) === c.id).sort(byCompany) })).filter((g) => g.rows.length && (!cur || g.id === cur));
    return { chips, cur, companies, noCompany: cm.get(NONE) ?? 0, curCo, groups, total: items.length };
  }, [data, brand, company]);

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
        <>
          <div className="mb-4 space-y-2">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="브랜드" data-testid="ref-brand-chips">
              {[{ id: '', name: '전체', n: view.total }, ...view.chips].map((c) => (
                <button key={c.id || 'all'} type="button" aria-pressed={view.cur === c.id} onClick={() => { setBrand(c.id); setCompany(''); }} data-testid="ref-brand-chip" data-brand={c.id || 'all'}
                  className={cx('rounded-full border px-3 py-1 text-sm', view.cur === c.id ? 'border-brand-600 bg-brand-50 font-semibold text-brand-700' : 'border-line text-ink-2 hover:bg-canvas')}>
                  {c.name} <span className="tabular-nums text-ink-3">{c.n}</span>
                </button>
              ))}
            </div>
            {view.companies.length > 0 && (
              <label className="flex flex-wrap items-center gap-2 text-sm text-ink-2">
                <span className="shrink-0">업체</span>
                <span className="block min-w-0 flex-1 sm:max-w-xs">{/* PC 에서 한 줄 다 차지하지 않게 */}
                <select className={cx(inputCls, 'py-1.5')} value={view.curCo} onChange={(e) => setCompany(e.target.value)} data-testid="ref-company-filter">
                  <option value="">전체</option>
                  {view.companies.map(([k, n]) => <option key={k} value={k}>{k} ({n})</option>)}
                  {view.noCompany > 0 && <option value={NONE}>업체 미입력 ({view.noCompany})</option>}
                </select>
                </span>
              </label>
            )}
          </div>
          {!view.groups.length && ( /* #238: 고른 브랜드에 레퍼런스가 없으면 빈 자리 대신 안내 */
            <div className="rounded-card border border-dashed border-line bg-surface px-4 py-8 text-center" data-testid="ref-empty-brand">
              <p className="break-words text-sm font-medium text-ink">{view.cur ? '이 브랜드에는 아직 레퍼런스가 없습니다' : '조건에 맞는 레퍼런스가 없습니다'}</p>
              <p className="mt-1 text-sm text-ink-2">레퍼런스를 올리거나 전체 목록에서 브랜드를 옮겨 주세요.</p>
              <div className="mt-3 flex flex-wrap justify-center gap-2">
                <Button size="sm" onClick={() => setAdding(true)}>레퍼런스 올리기</Button>
                <Button size="sm" variant="secondary" onClick={() => { setBrand(''); setCompany(''); }} data-testid="ref-empty-all">전체 보기</Button>
              </div>
            </div>
          )}
          <div className="space-y-6">
            {view.groups.map((g) => (
              <section key={g.id} data-testid="ref-group" data-brand={g.id} aria-labelledby={`ref-g-${g.id}`}>
                <h2 id={`ref-g-${g.id}`} className="mb-2 flex flex-wrap items-baseline gap-x-2 text-base font-semibold text-ink">{g.name}<span className="text-sm font-normal text-ink-3">{g.rows.length}개</span></h2>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" data-testid="ref-list">
                  {g.rows.map((r) => (
                    <li key={r.id} className="min-w-0">
                      <article className="flex h-full flex-col overflow-hidden rounded-card border border-line bg-surface shadow-card">
                        <button type="button" onClick={() => (r.images.length ? setZoom({ id: r.id, n: 0 }) : setOpenId(r.id))} data-testid="ref-zoom" aria-label="그림 크게 보기"
                          className="relative block aspect-[4/5] w-full bg-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                          {r.images[0] ? <img src={r.images[0]} alt="" className={cx('size-full object-cover', r.style?.faces && 'blur-sm')} loading="lazy" />
                            : <span className="flex size-full items-center justify-center px-2 text-center text-xs text-ink-3">90일이 지나 그림을 지웠습니다</span>}
                          {r.images.length > 1 && <span className="absolute right-1.5 top-1.5 rounded-full bg-black/60 px-1.5 py-0.5 text-[11px] text-white">{r.images.length}장</span>}
                        </button>
                        <button type="button" onClick={() => setOpenId(r.id)} data-testid="ref-card" data-ref={r.id}
                          className="block min-w-0 flex-1 space-y-1 p-2.5 text-left hover:bg-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                          {r.company && <p className="break-words text-xs font-semibold text-ink-2" data-testid="ref-company">{r.company}</p>}
                          <p className="line-clamp-2 break-words text-sm font-medium text-ink">{r.style?.summary || r.sourceNote || '분석 전 레퍼런스'}</p>
                          <p className="flex flex-wrap items-center gap-x-2 text-xs text-ink-3">
                            <span className={cx(r.status === 'analyzed' ? 'text-emerald-700' : r.status === 'failed' ? 'text-red-700' : 'text-ink-2')}>{r.status === 'analyzed' ? '분석됨' : r.status === 'failed' ? '분석 실패' : '분석 전'}</span>
                            {!r.purged && <span>그림 {daysLeft(r.expiresAt)}일 뒤 삭제</span>}
                          </p>
                        </button>
                        {safeUrl(r.sourceUrl) && <div className="flex min-w-0 border-t border-line px-2.5 py-1.5 text-xs"><SourceLink url={r.sourceUrl} /></div>}
                      </article>
                    </li>
                  ))}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}
      {adding && data && <AddModal brands={data.brands} defBrand={view.cur && view.cur !== NONE ? view.cur : undefined} onClose={() => setAdding(false)} onDone={(id) => { setAdding(false); reload(); setOpenId(id); }} />}
      {zoomed && zoom && <Zoom item={zoomed} n={zoom.n} onN={(n) => setZoom({ id: zoomed.id, n })} onClose={() => setZoom(null)} onDetail={() => { setZoom(null); setOpenId(zoomed.id); }} />}
      {open && data && <Detail key={open.id} item={open} board={data} onClose={() => setOpenId(null)} onChanged={reload} />}
    </div>
  );
}

/** #236 그림 크게 보기 — 얼굴이 보인 레퍼런스는 크게 봐도 흐리게 · 여러 장이면 옆 그림 · [출처 열기] */
function Zoom({ item, n, onN, onClose, onDetail }: { item: Item; n: number; onN: (n: number) => void; onClose: () => void; onDetail: () => void }) {
  const k = Math.min(Math.max(0, n), Math.max(0, item.images.length - 1));
  const many = item.images.length > 1;
  useEffect(() => {
    if (!many) return;
    const h = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') onN((k + 1) % item.images.length); if (e.key === 'ArrowLeft') onN((k - 1 + item.images.length) % item.images.length); };
    window.addEventListener('keydown', h); return () => window.removeEventListener('keydown', h);
  }, [k, many, item.images.length, onN]);
  return (
    <Modal open onClose={onClose} title={item.company || item.style?.summary || '레퍼런스'} xl>
      <div className="space-y-3" data-testid="ref-zoom-view">
        <div className="relative flex items-center justify-center overflow-hidden rounded-card bg-canvas">
          {item.images[k] ? <img src={item.images[k]} alt={`레퍼런스 그림 ${k + 1}`} className={cx('max-h-[68vh] w-auto max-w-full object-contain', item.style?.faces && 'blur-md')} data-testid="ref-zoom-img" />
            : <p className="p-6 text-sm text-ink-3">90일이 지나 그림을 지웠습니다</p>}
          {many && <>
            <button type="button" onClick={() => onN((k - 1 + item.images.length) % item.images.length)} aria-label="앞 그림" className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-black/55 p-1.5 text-white hover:bg-black/70"><ChevronLeft className="size-5" aria-hidden /></button>
            <button type="button" onClick={() => onN((k + 1) % item.images.length)} aria-label="다음 그림" className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-black/55 p-1.5 text-white hover:bg-black/70"><ChevronRight className="size-5" aria-hidden /></button>
          </>}
        </div>
        {many && <p className="text-center text-xs text-ink-3">{k + 1} / {item.images.length}</p>}
        {item.style?.faces && <p className="text-xs text-ink-3">얼굴이 보여 크게 봐도 흐리게 표시합니다.</p>}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3">
          <div className="min-w-0 space-y-0.5 text-sm">{/* 업체 이름은 창 제목에 있음 */}
            {item.company && item.style?.summary && <p className="break-words text-ink-2">{item.style.summary}</p>}
            {item.sourceNote && <p className="break-words text-ink-3">{item.sourceNote}</p>}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {safeUrl(item.sourceUrl) && <a href={safeUrl(item.sourceUrl)!} target="_blank" rel="noopener noreferrer nofollow" className={btnCls('secondary', 'sm')} data-testid="ref-zoom-source"><ExternalLink className="size-4" aria-hidden />출처 열기</a>}
            <Button size="sm" onClick={onDetail} data-testid="ref-zoom-detail">분석·만들기</Button>
          </div>
        </div>
      </div>
    </Modal>
  );
}

const LAST_BRAND_KEY = 'wos_ref_brand';
function lastRefBrand(brands: { id: string }[]): string | null {
  try { const v = localStorage.getItem(LAST_BRAND_KEY); return v && brands.some((b) => b.id === v) ? v : null; } catch { return null; }
}

function AddModal({ brands, defBrand, onClose, onDone }: { brands: Board['brands']; defBrand?: string; onClose: () => void; onDone: (id: string) => void }) {
  const [files, setFiles] = useState<File[]>([]);
  // #262 C(채팅 세션 12/05): 브랜드 기본값 = 보던 브랜드 칩 → 이 기기에서 마지막에 올린 브랜드 → 첫 브랜드(예전엔 늘 첫 브랜드라 시험 브랜드가 먼저 골라짐)
  const [brandId, setBrandId] = useState(() => defBrand ?? lastRefBrand(brands) ?? brands[0]?.id ?? '');
  const [company, setCompany] = useState('');
  const [url, setUrl] = useState('');
  const [note, setNote] = useState('');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const previews = useMemo(() => files.map((f) => URL.createObjectURL(f)), [files]);
  useEffect(() => () => previews.forEach((u) => URL.revokeObjectURL(u)), [previews]);
  const submit = async () => {
    if (!files.length) return toast.error('그림을 1장 이상 골라 주세요');
    if (url.trim() && !safeUrl(url.trim())) return toast.error('출처 주소는 http:// 또는 https:// 로 시작하는 주소만 넣을 수 있습니다');
    if (!confirm) return toast.error("'참고용 · 게시하지 않음'에 체크해 주세요");
    setBusy(true);
    try {
      const images = await Promise.all(files.map(async (f) => toDataUrl(await shrinkImage(f))));
      if (brandId) try { localStorage.setItem(LAST_BRAND_KEY, brandId); } catch { /* 저장 못 해도 올리기는 그대로 */ }
      const r = await api<{ id: string }>('/api/marketing/references', { body: { brandId: brandId || null, company: company.trim() || undefined, sourceUrl: url.trim() || undefined, sourceNote: note.trim() || undefined, confirm: true, images } });
      toast.ok('올렸습니다 — [분석]을 누르면 스타일 카드를 만듭니다');
      onDone(r.id);
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open onClose={onClose} title="레퍼런스 올리기">
      <div className="space-y-3">
        <Field label="그림(최대 3장)" hint="마음에 드는 게시물 화면을 캡처해 올리세요. JPG·PNG·WEBP.">
          <input type="file" accept="image/jpeg,image/png,image/webp" multiple data-testid="ref-files" className="block w-full text-sm"
            onChange={(e) => {
              // #262 C: 다시 고르면 앞 그림 뒤에 더함(예전엔 바꿔 버림) — 한 회사 화면 여러 장을 나눠 골라도 한 레퍼런스로, 3장까지
              const picked = Array.from(e.target.files ?? []); e.target.value = '';
              setFiles((prev) => { const all = [...prev, ...picked]; if (all.length > 3) toast.error('3장까지만 올립니다 — 앞에서부터 3장만 남겼습니다'); return all.slice(0, 3); });
            }} />
        </Field>
        {previews.length > 0 && <div className="flex gap-2" data-testid="ref-previews">{previews.map((u, n) => (
          <div key={u} className="relative"><img src={u} alt="" className="h-24 w-20 rounded-input border border-line object-cover" />
            <button type="button" aria-label={`${n + 1}번째 그림 빼기`} data-testid="ref-preview-remove" className="absolute right-0.5 top-0.5 grid size-5 place-items-center rounded-full bg-surface/90 text-ink-2 ring-1 ring-line hover:text-ink"
              onClick={() => setFiles((prev) => prev.filter((_, i) => i !== n))}><X className="size-3" aria-hidden /></button></div>))}
          <span className="self-end text-[11px] text-ink-3">{files.length}/3장 · 더 고르면 뒤에 붙습니다</span></div>}
        {brands.length > 1 && (
          <Field label="어느 브랜드용인가요">
            <select className={inputCls} value={brandId} onChange={(e) => setBrandId(e.target.value)} data-testid="ref-brand">
              {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="업체 이름(선택)" hint="참고한 게시물의 업체 — 보드에서 업체별로 모아 봅니다.">
          <input className={inputCls} value={company} maxLength={80} onChange={(e) => setCompany(e.target.value)} data-testid="ref-company-input" />
        </Field>
        <Field label="출처 주소(선택)" hint="게시물 주소를 붙여 넣으면 보드에서 [출처 열기]로 바로 갑니다. 우리 회사 사람만 봅니다.">
          <input className={inputCls} type="url" inputMode="url" value={url} maxLength={500} placeholder="https://" onChange={(e) => setUrl(e.target.value)} data-testid="ref-url-input" />
        </Field>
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

/** #236 업체 이름·출처 주소·브랜드·출처 메모 고치기(올린 사람·관리자) */
function EditSource({ item, brands, onDone, onCancel }: { item: Item; brands: Board['brands']; onDone: () => void; onCancel: () => void }) {
  const [brandId, setBrandId] = useState(item.brandId ?? '');
  const [company, setCompany] = useState(item.company ?? '');
  const [url, setUrl] = useState(item.sourceUrl ?? '');
  const [note, setNote] = useState(item.sourceNote ?? '');
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (url.trim() && !safeUrl(url.trim())) return toast.error('출처 주소는 http:// 또는 https:// 로 시작하는 주소만 넣을 수 있습니다');
    setBusy(true);
    try {
      await api(`/api/marketing/references/${item.id}`, { method: 'PATCH', body: { brandId: brandId || null, company: company.trim(), sourceUrl: url.trim(), sourceNote: note.trim() } });
      toast.ok('고쳤습니다'); onDone();
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-2 rounded-card border border-line bg-canvas p-3" data-testid="ref-edit">
      <div className="grid gap-2 sm:grid-cols-2">
        {brands.length > 0 && (
          <Field label="브랜드">
            <select className={inputCls} value={brandId} onChange={(e) => setBrandId(e.target.value)} data-testid="ref-edit-brand">
              <option value="">브랜드 미지정</option>
              {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </Field>
        )}
        <Field label="업체 이름"><input className={inputCls} value={company} maxLength={80} onChange={(e) => setCompany(e.target.value)} data-testid="ref-edit-company" /></Field>
      </div>
      <Field label="출처 주소"><input className={inputCls} type="url" inputMode="url" value={url} maxLength={500} placeholder="https://" onChange={(e) => setUrl(e.target.value)} data-testid="ref-edit-url" /></Field>
      <Field label="출처 메모"><input className={inputCls} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} data-testid="ref-edit-note" /></Field>
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={onCancel}>그만두기</Button>
        <Button size="sm" onClick={save} disabled={busy} data-testid="ref-edit-save">{busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}저장</Button>
      </div>
    </div>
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
  const [editing, setEditing] = useState(false); // #236 업체·출처 고치기
  const [big, setBig] = useState<number | null>(null); // #236 그림 누르면 크게(창 안에서)
  useEffect(() => { if (item.brandId) setBrandId(item.brandId); }, [item.brandId]); // 고치기로 브랜드를 바꾸면 만들기 브랜드도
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
            {item.images.length ? (big != null && item.images[big] ? (
              <div className="space-y-1.5">
                <button type="button" onClick={() => setBig(null)} aria-label="작게 보기" data-testid="ref-detail-big"
                  className="block w-full overflow-hidden rounded-input border border-line bg-canvas focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                  <img src={item.images[big]} alt={`레퍼런스 그림 ${big + 1}`} className={cx('mx-auto max-h-[60vh] w-auto max-w-full object-contain', s?.faces && 'blur-md')} />
                </button>
                {item.images.length > 1 && <div className="flex flex-wrap gap-1.5">{item.images.map((u, k) => (
                  <button key={u} type="button" onClick={() => setBig(k)} aria-pressed={k === big} aria-label={`그림 ${k + 1}`}
                    className={cx('block h-14 w-11 overflow-hidden rounded-input border', k === big ? 'border-brand-600' : 'border-line')}>
                    <img src={u} alt="" className={cx('size-full object-cover', s?.faces && 'blur-sm')} />
                  </button>))}</div>}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2">{item.images.map((u, k) => (
                <button key={u} type="button" onClick={() => setBig(k)} aria-label={`그림 ${k + 1} 크게 보기`} data-testid="ref-detail-img"
                  className="block overflow-hidden rounded-input border border-line focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent">
                  <img src={u} alt="레퍼런스 그림" className={cx('aspect-[4/5] w-full object-cover', s?.faces && 'blur-sm')} />
                </button>))}</div>
            )) : <p className="rounded-input border border-dashed border-line p-4 text-sm text-ink-3">90일이 지나 그림을 지웠습니다. 스타일 카드는 그대로 씁니다.</p>}
            {(item.company || safeUrl(item.sourceUrl) || item.sourceNote) && (
              <div className="min-w-0 space-y-0.5 text-xs" data-testid="ref-source-box">
                {item.company && <p className="break-words font-semibold text-ink-2">업체: {item.company}</p>}
                <SourceLink url={item.sourceUrl} testId="ref-detail-source" className="max-w-full" />
                {item.sourceNote && <p className="break-words text-ink-3">출처 메모: {item.sourceNote}</p>}
              </div>
            )}
            {item.canEdit && !editing && <Button variant="ghost" size="sm" onClick={() => setEditing(true)} data-testid="ref-edit-open"><Pencil className="size-4" aria-hidden />업체·출처 고치기</Button>}
            {editing && <EditSource item={item} brands={board.brands} onCancel={() => setEditing(false)} onDone={() => { setEditing(false); onChanged(); }} />}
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
              {s.type && <><dt className="text-ink-3">제목 글씨</dt><dd className="min-w-0 text-ink" data-testid="ref-style-type">{typeLine(s.type)} — 이 브랜드의 가장 최근 분석이 카드에 반영됨</dd></>}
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
          {item.canEdit ? <Button variant="ghost" size="sm" onClick={remove} data-testid="ref-delete"><Trash2 className="size-4" aria-hidden />지우기</Button> : <span />}
          <Button variant="secondary" size="sm" onClick={onClose}>닫기</Button>
        </div>
      </div>
    </Modal>
  );
}
