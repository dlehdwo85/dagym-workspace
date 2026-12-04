'use client';
import { useTerms } from '@/components/session';
import { useState } from 'react';
import { Building2, ImagePlus, Plus, Trash2 } from 'lucide-react';
import { api, useApi } from '@/components/client';
import { Button, Empty, ErrorBox, Field, PageHeader, Skeleton, cx, inputCls, toast } from '@/components/ui';
import { uploadToLibrary } from '@/components/libraryUpload';
import { DropZone } from '@/components/upload';
import { CompanyAiProfile } from '@/components/CompanyAiProfile';
import { AiAutoSetting } from '@/components/AiConsent';

type P = { id?: string; key: string; name: string; ceo: string | null; biz_no: string | null; address: string | null; phone: string | null; fax: string | null; email: string | null;
  website: string | null; bank: string | null; logo_file_id: string | null; brand_color: string | null; font: string | null; note: string | null; is_default: boolean };
const EMPTY: P = { key: '', name: '', ceo: null, biz_no: null, address: null, phone: null, fax: null, email: null, website: null, bank: null, logo_file_id: null, brand_color: '#0F766E', font: null, note: null, is_default: false };
const FIELDS: [keyof P, string, string?][] = [['name', '상호'], ['ceo', '대표자'], ['biz_no', '사업자등록번호'], ['address', '주소'], ['phone', '전화'], ['fax', '팩스'], ['email', '이메일'], ['website', '홈페이지'], ['bank', '입금 계좌'], ['font', '글꼴', '예: Pretendard']];

/** V22 회사 정보·디자인 기준 — AI 비서가 견적서·문서를 만들 때 공급자 칸·로고·브랜드 색을 여기서 읽는다(회사마다, 코드에 쓰지 않음) */
export default function CompanyPage() {
  const T = useTerms(); // 410차 G-36: 구분 키 예시는 회사별(다짐은 지금 그대로)
  const { data, error, loading, reload } = useApi<{ profiles: P[] }>('/api/org/company-profiles');
  const [edit, setEdit] = useState<P | null>(null);
  const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); if (!edit) return;
    setBusy(true);
    try {
      await api('/api/org/company-profiles', { method: 'PUT', body: { key: edit.key.trim(), name: edit.name, ceo: edit.ceo || null, bizNo: edit.biz_no || null, address: edit.address || null, phone: edit.phone || null,
        fax: edit.fax || null, email: edit.email || null, website: edit.website || null, bank: edit.bank || null, logoFileId: edit.logo_file_id, brandColor: edit.brand_color || null,
        font: edit.font || null, note: edit.note || null, isDefault: edit.is_default } });
      setEdit(null); reload(); toast.ok('저장했습니다');
    } catch (er: any) { toast.error(er.message); } finally { setBusy(false); }
  }
  async function remove(p: P) {
    if (!confirm(`"${p.name}" 회사 정보를 지울까요?`)) return;
    try { await api('/api/org/company-profiles', { method: 'DELETE', body: { key: p.key } }); reload(); } catch (er: any) { toast.error(er.message); }
  }
  async function logo(file: File | undefined) {
    if (!file || !edit) return;
    try { const r = await uploadToLibrary(file, '회사 로고', undefined, ['로고']); setEdit({ ...edit, logo_file_id: r.id }); toast.ok('로고를 올렸습니다 — 저장을 눌러 반영'); } catch (er: any) { toast.error(er.message); }
  }
  if (error) return <ErrorBox error={error} retry={reload} />;
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader title="회사 정보·디자인" icon={Building2} sub="AI 비서가 견적서·문서를 만들 때 공급자 칸·로고·브랜드 색을 여기서 가져옵니다. 회사마다 따로 두고, 다른 회사 정보와 섞지 않습니다."
        actions={<Button onClick={() => setEdit({ ...EMPTY })} data-testid="company-new"><Plus />회사 추가</Button>} />
      <AiProfile />
      <AttachToLibrary />
      <AiAutoSetting />
      <FileMaxSetting />
      <RoleBadgeSetting />
      <RoleNamesSetting />
      <OrgModelSetting />
      <SmsSignSetting />
      {loading && !data ? <Skeleton rows={3} /> : !data?.profiles.length ? <Empty title="아직 회사 정보가 없습니다" icon={Building2}>회사 추가를 눌러 상호·사업자번호·주소·로고·브랜드 색을 넣어 주세요.</Empty> : (
        <ul className="grid gap-3 sm:grid-cols-2" data-testid="company-list">
          {data.profiles.map((p) => (
            <li key={p.key} className="rounded-card border border-line bg-white p-4 shadow-card" data-company={p.key}>
              <div className="flex items-center gap-2">
                {p.logo_file_id ? <img src={`/api/library/${p.logo_file_id}/download?inline=1`} alt="" className="h-8 max-w-[96px] object-contain" /> : <span className="size-8 rounded" style={{ background: p.brand_color ?? '#e2e8f0' }} />}
                <b className="min-w-0 flex-1 truncate">{p.name}</b>
                {p.is_default && <span className="rounded-full bg-brand-50 px-2 text-xs font-medium text-brand-700">기본</span>}
                <span className="text-xs text-ink-3">{p.key}</span>
              </div>
              <p className="mt-2 text-xs text-ink-2">{[p.ceo && `대표 ${p.ceo}`, p.biz_no, p.phone, p.address].filter(Boolean).join(' · ') || '정보 없음'}</p>
              <div className="mt-3 flex gap-1.5">
                <Button size="sm" variant="secondary" onClick={() => setEdit({ ...p })}>고치기</Button>
                <Button size="sm" variant="ghost" className="text-red-600" onClick={() => remove(p)} aria-label={`${p.name} 지우기`}><Trash2 /></Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {edit && (
        <form onSubmit={save} className="space-y-3 rounded-card border border-line bg-white p-4 shadow-card" data-testid="company-form">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={`구분 키 (영문, 예: ${T.example.profileKey})`}><input className={inputCls} value={edit.key} onChange={(e) => setEdit({ ...edit, key: e.target.value })} disabled={!!edit.id} required pattern="[a-z0-9_-]{2,30}" /></Field>
            {FIELDS.map(([k, label, ph]) => (
              <Field key={k} label={label}><input className={inputCls} value={(edit[k] as string | null) ?? ''} placeholder={ph} onChange={(e) => setEdit({ ...edit, [k]: e.target.value })} required={k === 'name'} /></Field>
            ))}
            <Field label="브랜드 색"><span className="flex items-center gap-2"><input type="color" value={edit.brand_color ?? '#0F766E'} onChange={(e) => setEdit({ ...edit, brand_color: e.target.value.toUpperCase() })} className="h-9 w-12 rounded border border-line" />
              <input className={cx(inputCls, 'flex-1')} value={edit.brand_color ?? ''} onChange={(e) => setEdit({ ...edit, brand_color: e.target.value })} placeholder="#0F766E" /></span></Field>
            <Field label="로고"><DropZone onFile={(f) => void logo(f)} accept="image/*" acceptLabel="사진(PNG·JPG·SVG)" label="여기에 놓으면 로고로 올립니다" testid="company-logo-drop"><label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-input border border-dashed border-line px-3 text-sm text-ink-2 hover:bg-slate-50">
              <ImagePlus className="size-4" />{edit.logo_file_id ? '로고 바꾸기' : '로고 올리기 (PNG·JPG·SVG)'}<input type="file" accept="image/*" className="hidden" onChange={(e) => logo(e.target.files?.[0])} /></label></DropZone></Field>
          </div>
          <Field label="디자인 메모 (예: 표는 얇은 회색 테두리, 제목은 브랜드 색)"><textarea className={inputCls} rows={2} value={edit.note ?? ''} onChange={(e) => setEdit({ ...edit, note: e.target.value })} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={edit.is_default} onChange={(e) => setEdit({ ...edit, is_default: e.target.checked })} />기본 회사 (회사를 말하지 않으면 이 정보로)</label>
          <div className="flex justify-end gap-2"><Button type="button" variant="secondary" onClick={() => setEdit(null)}>취소</Button><Button type="submit" disabled={busy}>저장</Button></div>
        </form>
      )}
    </div>
  );
}

/** V38 4 회사 설정: 업무 첨부를 자료실에 자동 등록(같은 파일·업무를 볼 수 있는 사람만) */
/** 상용화: AI 비서가 알아야 할 우리 회사 — 메일·문자 초안·AI 비서 답이 이 회사의 업종·방향·말투를 따른다 */
const AiProfile = () => <CompanyAiProfile />; // 로컬 10/19: 오른쪽 'AI 로 정리' 도우미 포함(마케팅 브랜드 키트와 같은 칸)

/** 대표 10/20 15:05 (#101) 권한 배지: 이름 옆 영어 직책(CEO·Admin·Lead·Ops·Member·Guest) / 한글 / 끄기 — 사용자 관리·담당자 칩·메신저·댓글·프로필·명함에 같이 적용 */
function RoleBadgeSetting() {
  const st = useApi<{ mode: 'en' | 'ko' | 'off'; modeLabels: Record<string, string> }>('/api/org/role-badge');
  const [busy, setBusy] = useState(false);
  if (!st.data) return null;
  const set = async (mode: string) => {
    setBusy(true);
    try { await api('/api/org/role-badge', { method: 'PUT', body: { mode } }); st.reload(); toast.ok('권한 배지 표시를 바꿨습니다 — 화면을 새로 고치면 적용됩니다'); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="role-badge-setting">
      <h2 className="text-sm font-semibold">권한 배지</h2>
      <p className="mb-2 text-xs text-ink-3">이름 옆에 붙는 권한 표시. 사용자 관리·담당자 칩·메신저 참여자·방 정보·댓글·프로필·명함에 같이 적용됩니다. 심사용·체험 계정은 Guest.</p>
      <div className="flex flex-col gap-1.5 text-sm" role="radiogroup" aria-label="권한 배지 표시">
        {(['en', 'ko', 'off'] as const).map((m) => <label key={m} className="flex items-center gap-2"><input type="radio" name="role-badge" checked={st.data!.mode === m} disabled={busy} onChange={() => set(m)} data-testid={`role-badge-${m}`} />{st.data!.modeLabels[m]}</label>)}
      </div>
    </section>
  );
}

/** #1128(대표 11/23): 파일 한 개 최대 크기 — 회사 관리자가 50MB·200MB·1GB·2GB 중에서(기본 2GB). 회사 전체 저장 한도는 요금제 그대로 */
function FileMaxSetting() {
  const st = useApi<{ mb: number; text: string; choices: { mb: number; text: string }[]; contentReadMb: number }>('/api/org/file-max');
  const [busy, setBusy] = useState(false);
  if (!st.data) return null;
  const set = async (mb: number) => {
    setBusy(true);
    try { await api('/api/org/file-max', { method: 'PUT', body: { mb } }); st.reload(); toast.ok('파일 한 개 최대 크기를 바꿨습니다'); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="file-max-setting">
      <h2 className="text-sm font-semibold">파일 한 개 최대 크기</h2>
      <p className="mb-2 text-xs text-ink-3">업무 첨부·자료실·메신저·계약서 파일에 함께 적용됩니다. 회사 전체 저장 공간은 요금제 한도를 따릅니다. {st.data.contentReadMb}MB 넘는 파일은 보관·내려받기만 되고 AI 정리·글 뽑기·미리보기·브라우저에서 고치기는 하지 않습니다.</p>
      <div className="flex flex-wrap gap-3 text-sm" role="radiogroup" aria-label="파일 한 개 최대 크기">
        {st.data.choices.map((c) => <label key={c.mb} className="flex items-center gap-1.5"><input type="radio" name="file-max" checked={st.data!.mb === c.mb} disabled={busy} onChange={() => set(c.mb)} data-testid={`file-max-${c.mb}`} />{c.text}</label>)}
      </div>
    </section>
  );
}

/**
 * 범용화 2단계(대표 11/13 "역할 이름은 사용자가 정할 수 있도록"): 역할 5개의 표시 이름 — 권한(역할 키)은 그대로, 화면·안내 문구에 나오는 이름만 바꾼다.
 * 비우면 기본값(다른 회사: 대표·관리자·팀 책임자·지점 관리자·직원 / 기본 회사: 지금 이름). #206(대표 12/05) 기본 회사도 바꿀 수 있다.
 */
const ROLE_KEYS = ['owner', 'admin', 'dept_lead', 'site_manager', 'staff'] as const;
function RoleNamesSetting() {
  const st = useApi<{ terms: { role: Record<string, string> }; custom: { role?: Record<string, string> }; defaults: Record<string, string>; fixed: boolean; max: number }>('/api/org/terms');
  const [f, setF] = useState<Record<string, string> | null>(null); const [busy, setBusy] = useState(false);
  if (!st.data || st.data.fixed) return null;
  const d = st.data; const cur = f ?? Object.fromEntries(ROLE_KEYS.map((r) => [r, d.custom.role?.[r] ?? '']));
  const save = async () => {
    setBusy(true);
    try { await api('/api/org/terms', { method: 'PUT', body: { role: Object.fromEntries(ROLE_KEYS.map((r) => [r, cur[r].trim() || null])) } }); setF(null); st.reload(); toast.ok('역할 이름을 저장했습니다 — 화면을 새로 고치면 적용됩니다'); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="role-names-setting">
      <h2 className="text-sm font-semibold">역할 이름</h2>
      <p className="mb-2 text-xs text-ink-3">우리 회사에서 부르는 이름으로 바꿉니다. 권한은 그대로이고 화면·안내 문구의 이름만 바뀝니다. 비우면 기본 이름을 씁니다.</p>
      <div className="grid gap-2 sm:grid-cols-5">
        {ROLE_KEYS.map((r) => <label key={r} className="text-xs text-ink-2">기본 이름 · {d.defaults[r]}
          <input className={cx(inputCls, 'mt-0.5')} value={cur[r]} maxLength={d.max} placeholder={d.defaults[r]} onChange={(e) => setF({ ...cur, [r]: e.target.value })} aria-label={`${d.defaults[r]} 역할 이름`} data-testid={`role-name-${r}`} /></label>)}
      </div>
      <div className="mt-2 flex justify-end"><Button size="sm" onClick={save} disabled={busy || !f} data-testid="role-names-save">저장</Button></div>
    </section>
  );
}

/**
 * 405차 범용화 조직 모델(대표 11/13 밤 확정): 다른 회사는 '부서·팀'만 쓰고, 지점이 여러 곳인 회사만 이 스위치를 켜 조직 구성·조직 고르기를 쓴다.
 * 기본 회사는 지금처럼 본사·지점·현장을 그대로 쓰므로 이 칸이 나오지 않는다.
 */
function OrgModelSetting() {
  const st = useApi<{ multiSite: boolean; fixed: boolean; units: number }>('/api/org/model');
  const [busy, setBusy] = useState(false);
  if (!st.data || st.data.fixed) return null;
  const d = st.data;
  const set = async (on: boolean) => {
    setBusy(true);
    try { await api('/api/org/model', { method: 'PUT', body: { multiSite: on } }); st.reload(); toast.ok(on ? '지점이 여러 곳으로 바꿨습니다 — 화면을 새로 고치면 조직 고르기가 보입니다' : '지점을 한 곳만 쓰도록 바꿨습니다 — 화면을 새로 고치면 적용됩니다'); }
    catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="org-model-setting">
      <h2 className="text-sm font-semibold">지점</h2>
      <label className="mt-1 flex items-start gap-2 text-sm"><input type="checkbox" className="mt-0.5" checked={d.multiSite} disabled={busy} onChange={(e) => set(e.target.checked)} data-testid="org-multi-site" />
        <span><b>지점이 여러 곳</b><span className="block text-xs text-ink-3">끄면 모든 사람이 한 조직에 속하고 부서·팀으로만 나눕니다. 켜면 지점마다 조직을 만들어, 직원이 자기 지점과 그 아래 업무만 보게 할 수 있습니다.</span></span></label>
      {d.multiSite && <a href="/admin/org" className="mt-2 inline-block text-xs font-medium text-brand-700 underline" data-testid="org-model-open">조직 구성 열기</a>}
    </section>
  );
}

/** V32 7-2 문자 서명(명함형): 이름 직급 · 회사 / 휴대폰 / 메일 — 회사 대표번호는 여기서 켤 때만 */
function SmsSignSetting() {
  const st = useApi<{ companyPhone: boolean }>('/api/org/sms-sign');
  const [busy, setBusy] = useState(false);
  if (!st.data) return null;
  const set = async (companyPhone: boolean) => {
    setBusy(true);
    try { await api('/api/org/sms-sign', { method: 'PUT', body: { companyPhone } }); st.reload(); toast.ok(companyPhone ? '문자 서명에 대표번호를 넣습니다' : '문자 서명에서 대표번호를 뺍니다'); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <section className="rounded-card border border-line bg-white p-4 shadow-card" data-testid="sms-sign-setting">
      <h2 className="text-sm font-semibold">문자 서명(명함형)</h2>
      <p className="mb-2 text-xs text-ink-3">업무에서 보내는 문자 끝에 <b>이름 직급 · 회사</b> / <b>휴대폰</b> / <b>메일</b> 3줄이 붙습니다(보내는 직원 프로필에서, 없는 칸은 생략).</p>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 rounded" checked={st.data.companyPhone} disabled={busy} onChange={(e) => set(e.target.checked)} data-testid="sms-sign-phone" />서명에 회사 대표번호도 넣기</label>
    </section>
  );
}

function AttachToLibrary() {
  const st = useApi<{ on: boolean; confWords: string[]; confWordsDefault: boolean; defaults: string[] }>('/api/org/attach-library');
  const [busy, setBusy] = useState(false);
  const [words, setWords] = useState<string | null>(null);
  if (!st.data) return null;
  const saveWords = async (list: string[] | null) => {
    setBusy(true);
    try { await api('/api/org/attach-library', { method: 'PUT', body: { confWords: list } }); setWords(null); st.reload(); toast.ok(list ? '기밀 단어를 저장했습니다' : '기본 단어로 되돌렸습니다'); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  const toggle = async (on: boolean) => {
    setBusy(true);
    try { await api('/api/org/attach-library', { method: 'PUT', body: { on } }); st.reload(); toast.ok(on ? '업무 첨부를 자료실에도 저장합니다' : '업무 첨부를 자료실에 저장하지 않습니다'); } catch (e: any) { toast.error(e.message); } finally { setBusy(false); }
  };
  return (
    <div className="space-y-3 rounded-card border border-line bg-white p-4 text-sm shadow-card">
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" className="mt-0.5 size-4" checked={st.data.on} disabled={busy} onChange={(e) => toggle(e.target.checked)} data-testid="attach-to-library" />
      <span><b>업무 첨부를 자료실에 자동 저장</b>
        <span className="mt-0.5 block text-xs text-ink-2">업무에 올린 파일이 자료실 &ldquo;업무 첨부/프로젝트&rdquo; 폴더에도 보입니다(같은 파일 하나, 복사 없음). 그 업무를 볼 수 있는 사람만 자료실에서도 보이고, 자료실에서 지워도 업무 첨부는 남습니다.</span></span>
    </label>
    {/* V38 4: 기밀 이름 규칙 — 내부 민감 단어만. 견적서·제안서처럼 고객에게 보내는 문서는 넣지 않는다(보낼 때마다 경고가 뜸) */}
    <div className="border-t border-line pt-3" data-testid="conf-words">
      <p className="font-semibold">기밀로 분류할 파일 이름 단어 {st.data.confWordsDefault && <span className="text-xs font-normal text-ink-3">(기본값)</span>}</p>
      <p className="mt-0.5 text-xs text-ink-2">이 단어가 이름에 있으면 자료실에서 기밀로 분류되고, 밖으로 보낼 때 한 번 확인합니다. 견적서·제안서·회사소개처럼 고객에게 보내는 문서 단어를 넣으면 보낼 때마다 한 번 확인하게 되니 꼭 필요할 때만 넣으세요. AI 비서에게 &ldquo;기밀 단어에 ○○ 추가해줘&rdquo;라고 해도 됩니다(확인 뒤 반영).</p>
      <textarea className={cx(inputCls, 'mt-2 min-h-20')} value={words ?? st.data.confWords.join(', ')} onChange={(e) => setWords(e.target.value)} aria-label="기밀 단어" />
      <div className="mt-2 flex gap-2">
        <Button size="sm" disabled={busy || words === null} onClick={() => saveWords((words ?? '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean))} data-testid="conf-words-save">저장</Button>
        {!st.data.confWordsDefault && <Button size="sm" variant="ghost" disabled={busy} onClick={() => saveWords(null)}>기본값으로</Button>}
      </div>
    </div>
    </div>
  );
}
