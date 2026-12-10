// 12/01 대표 "자료실 문서 정리할 때 필터도 — 컴퓨터에서 정리하듯 이름·수정한 날짜·유형 등등" + "500개 넘어도 되게":
// 유형·수정한 날짜·크기·올린 사람 필터와 열 정렬 규칙. 화면(libraryFilters.tsx)과 서버(library.ts listLibrary)가 같은 함수를 써서
// 서버가 자료 전체에서 거르고 정렬한 뒤 한 쪽(200개)씩 보내도 화면에서 거르던 때와 결과가 같다.
// 수정한 날짜 = 자료의 마지막 수정 시각(updated_at), 날짜 구간은 서울 시간·월요일 시작.

export type LibFile = { id: string; title: string; file_name: string; mime_type: string; size_bytes: number | string; updated_at: string; created_by: string; created_by_name: string; folder: string };

// ---------- 유형 ----------
export const KINDS = [
  { key: 'doc', label: '워크인 문서' }, { key: 'pdf', label: 'PDF' }, { key: 'hwp', label: '한글' }, { key: 'word', label: '워드' },
  { key: 'sheet', label: '엑셀·CSV' }, { key: 'slide', label: '파워포인트' }, { key: 'image', label: '사진·그림' }, { key: 'video', label: '영상' },
  { key: 'audio', label: '소리' }, { key: 'zip', label: '압축' }, { key: 'text', label: '텍스트' }, { key: 'etc', label: '기타' },
] as const;
export type KindKey = (typeof KINDS)[number]['key'];
const KIND_KEYS = KINDS.map((k) => k.key) as readonly string[];
const extOf = (name: string) => (/\.([a-z0-9]{1,8})$/i.exec(name ?? '')?.[1] ?? '').toLowerCase();
export function kindOf(f: Pick<LibFile, 'mime_type' | 'file_name' | 'title'>): KindKey {
  const m = f.mime_type ?? ''; const e = extOf(f.file_name || f.title);
  if (m === 'application/x-workin-doc') return 'doc';
  if (m === 'application/pdf' || e === 'pdf') return 'pdf';
  if (/hwp|haansoft/.test(m) || ['hwp', 'hwpx', 'hwt'].includes(e)) return 'hwp';
  if (/msword|wordprocessing|opendocument\.text|rtf/.test(m) || ['doc', 'docx', 'rtf', 'odt'].includes(e)) return 'word';
  if (/sheet|excel|csv/.test(m) || ['xls', 'xlsx', 'xlsm', 'csv', 'ods', 'tsv'].includes(e)) return 'sheet';
  if (/presentation|powerpoint/.test(m) || ['ppt', 'pptx', 'key', 'odp'].includes(e)) return 'slide';
  if (/^image\//.test(m)) return 'image';
  if (/^video\//.test(m)) return 'video';
  if (/^audio\//.test(m)) return 'audio';
  if (/zip|compressed|x-7z|x-rar|x-tar|gzip/.test(m) || ['zip', '7z', 'rar', 'tar', 'gz', 'alz', 'egg'].includes(e)) return 'zip';
  if (/^text\//.test(m) || ['txt', 'md'].includes(e)) return 'text';
  return 'etc';
}
/** 유형 칸 글 — 기타는 확장자를 대문자로(탐색기처럼 'DWG 파일') */
export function kindLabel(f: Pick<LibFile, 'mime_type' | 'file_name' | 'title'>) {
  const k = kindOf(f);
  if (k !== 'etc') return KINDS.find((x) => x.key === k)!.label;
  const e = extOf(f.file_name || f.title);
  return e ? `${e.toUpperCase()} 파일` : '파일';
}

// ---------- 수정한 날짜(서울 시간) ----------
export const DATES = [
  { key: '', label: '전체' }, { key: 'today', label: '오늘' }, { key: 'yesterday', label: '어제' }, { key: 'week', label: '이번 주' }, { key: 'lastweek', label: '지난주' },
  { key: 'month', label: '이번 달' }, { key: 'lastmonth', label: '지난달' }, { key: 'year', label: '올해' }, { key: 'lastyear', label: '작년' }, { key: 'older', label: '그 이전' },
  { key: 'custom', label: '날짜 직접 고르기' },
] as const;
const kst = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul' }).format(d); // YYYY-MM-DD
const addDays = (ymd: string, n: number) => { const d = new Date(`${ymd}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
/** 그 날짜 구간 [from, to] (YYYY-MM-DD, 양쪽 포함) — 없으면 null */
export function dateRange(key: string, now = new Date(), custom?: { from: string; to: string }): [string, string] | null {
  const t = kst(now); const dow = (new Date(`${t}T00:00:00Z`).getUTCDay() + 6) % 7; // 월=0
  const mon = addDays(t, -dow); const y = t.slice(0, 4); const m1 = `${t.slice(0, 7)}-01`;
  const lm1 = (() => { const d = new Date(`${m1}T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10); })();
  switch (key) {
    case 'today': return [t, t];
    case 'yesterday': return [addDays(t, -1), addDays(t, -1)];
    case 'week': return [mon, t];
    case 'lastweek': return [addDays(mon, -7), addDays(mon, -1)];
    case 'month': return [m1, t];
    case 'lastmonth': return [lm1, addDays(m1, -1)];
    case 'year': return [`${y}-01-01`, t];
    case 'lastyear': return [`${Number(y) - 1}-01-01`, `${Number(y) - 1}-12-31`];
    case 'older': return ['0000-01-01', `${Number(y) - 2}-12-31`];
    case 'custom': return custom && (custom.from || custom.to) ? [custom.from || '0000-01-01', custom.to || '9999-12-31'] : null;
    default: return null;
  }
}

// ---------- 크기 ----------
const MB = 1048576;
export const SIZES = [
  { key: '', label: '전체', min: 0, max: Infinity }, { key: 's', label: '작음 (1MB 미만)', min: 0, max: MB }, { key: 'm', label: '보통 (1~10MB)', min: MB, max: 10 * MB },
  { key: 'l', label: '큼 (10~100MB)', min: 10 * MB, max: 100 * MB }, { key: 'xl', label: '아주 큼 (100MB 이상)', min: 100 * MB, max: Infinity },
] as const;

// ---------- 필터 · 정렬 ----------
export type LibFilter = { kinds: KindKey[]; date: string; from: string; to: string; owners: string[]; size: string; sub: boolean };
export const NO_FILTER: LibFilter = { kinds: [], date: '', from: '', to: '', owners: [], size: '', sub: false };
export const filterOn = (f: LibFilter) => f.kinds.length > 0 || !!dateRange(f.date, new Date(), f) || f.owners.length > 0 || !!f.size;
export function applyFilter<T extends LibFile>(list: T[], f: LibFilter, now = new Date()): T[] {
  const r = dateRange(f.date, now, f); const sz = SIZES.find((s) => s.key === f.size);
  return list.filter((x) => (!f.kinds.length || f.kinds.includes(kindOf(x)))
    && (!r || (() => { const d = kst(new Date(x.updated_at)); return d >= r[0] && d <= r[1]; })())
    && (!f.owners.length || f.owners.includes(x.created_by))
    && (!sz || !sz.key || (Number(x.size_bytes) >= sz.min && Number(x.size_bytes) < sz.max)));
}

export type SortKey = 'name' | 'updated' | 'type' | 'size' | 'owner';
export type Sort = { key: SortKey; dir: 'asc' | 'desc' };
export const SORT_FIRST: Record<SortKey, 'asc' | 'desc'> = { name: 'asc', updated: 'desc', type: 'asc', size: 'desc', owner: 'asc' };
/** 저장된 정렬 — 예전 값(name·updated·size)도 읽음 */
export function parseSort(v: string | null | undefined): Sort {
  const [k, d] = String(v ?? '').split(':');
  const key = (['name', 'updated', 'type', 'size', 'owner'].includes(k) ? k : 'name') as SortKey;
  return { key, dir: d === 'asc' || d === 'desc' ? d : SORT_FIRST[key] };
}
const coll = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' }); // 탐색기처럼 숫자는 크기대로(파일2 < 파일10)
export const nameCompare = (a: string, b: string) => coll.compare(a, b);
const time = (v: string | Date) => (v instanceof Date ? v.getTime() : Date.parse(v));
export function sortFiles<T extends LibFile>(list: T[], s: Sort): T[] {
  const name = (a: T, b: T) => coll.compare(a.title, b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0); // 같은 이름이면 id 로 — 쪽을 나눠 받아도 순서가 흔들리지 않게
  const cmp: Record<SortKey, (a: T, b: T) => number> = {
    name, updated: (a, b) => time(a.updated_at) - time(b.updated_at) || name(a, b),
    type: (a, b) => coll.compare(kindLabel(a), kindLabel(b)) || name(a, b), size: (a, b) => Number(a.size_bytes) - Number(b.size_bytes) || name(a, b),
    owner: (a, b) => coll.compare(a.created_by_name ?? '', b.created_by_name ?? '') || name(a, b),
  };
  const sign = s.dir === 'asc' ? 1 : -1;
  return [...list].sort((a, b) => sign * cmp[s.key](a, b));
}
export const SORT_OPTIONS: { v: string; label: string }[] = [
  { v: 'name:asc', label: '이름 (가→하)' }, { v: 'name:desc', label: '이름 (하→가)' }, { v: 'updated:desc', label: '수정한 날짜 (최근 순)' }, { v: 'updated:asc', label: '수정한 날짜 (오래된 순)' },
  { v: 'type:asc', label: '유형' }, { v: 'size:desc', label: '크기 (큰 순)' }, { v: 'size:asc', label: '크기 (작은 순)' }, { v: 'owner:asc', label: '올린 사람' },
];

// ---------- 화면 ↔ 서버 주소 값 ----------
/** 필터·정렬 → 목록 주소 값(화면 → GET /api/library) */
export function filterQuery(f: LibFilter, s: Sort): Record<string, string> {
  return {
    sort: `${s.key}:${s.dir}`,
    ...(f.kinds.length ? { kinds: f.kinds.join(',') } : {}),
    ...(f.date ? { date: f.date } : {}),
    ...(f.date === 'custom' && f.from ? { from: f.from } : {}),
    ...(f.date === 'custom' && f.to ? { to: f.to } : {}),
    ...(f.owners.length ? { owners: f.owners.join(',') } : {}),
    ...(f.size ? { size: f.size } : {}),
    ...(f.sub ? { sub: '1' } : {}),
  };
}
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 주소 값 → 필터·정렬(서버). 모르는 값은 버림 */
export function parseFilterQuery(p: { get(k: string): string | null }): { f: LibFilter; s: Sort } {
  const list = (k: string) => (p.get(k) ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 50);
  const date = DATES.some((d) => d.key === p.get('date')) ? p.get('date')! : '';
  return {
    s: parseSort(p.get('sort')),
    f: {
      kinds: list('kinds').filter((k) => KIND_KEYS.includes(k)) as KindKey[],
      date, from: date === 'custom' && YMD.test(p.get('from') ?? '') ? p.get('from')! : '', to: date === 'custom' && YMD.test(p.get('to') ?? '') ? p.get('to')! : '',
      owners: list('owners').filter((x) => UUID.test(x)),
      size: SIZES.some((s) => s.key === p.get('size')) ? p.get('size')! : '',
      sub: p.get('sub') === '1',
    },
  };
}
export const isUuid = (v: string) => UUID.test(v);

/** 유형별 개수·올린 사람 목록(필터 칸에 보이는 수) — 지금 폴더(하위 포함 여부 반영) 전체 기준, 필터 적용 전 */
export type LibFacets = { kinds: Partial<Record<KindKey, number>>; owners: { id: string; name: string; n: number }[] };
export function facetsOf(files: LibFile[]): LibFacets {
  const kinds: Partial<Record<KindKey, number>> = {}; const own = new Map<string, { name: string; n: number }>();
  for (const x of files) {
    const k = kindOf(x); kinds[k] = (kinds[k] ?? 0) + 1;
    const o = own.get(x.created_by) ?? { name: x.created_by_name || '알 수 없음', n: 0 }; o.n++; own.set(x.created_by, o);
  }
  return { kinds, owners: [...own.entries()].map(([id, o]) => ({ id, ...o })).sort((a, b) => coll.compare(a.name, b.name)) };
}

/** 수정한 날짜 칸(탐색기처럼 연도까지) — 2026-12-01 14:25 (서울 시간) */
export function fmtModified(iso: string) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(iso)).map((x) => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
}

/** #244(데스크톱 12/08) A 1번: 회사 사람 모두가 보는 뿌리(저장 값은 scope 'company' 그대로)의 화면 이름 — 이름은 대표 결정 D-43 대기, 추천 '회사 전체' */
export const COMPANY_ROOT_NAME = '회사 전체';

/**
 * #289(데스크톱 12/10): 폴더째 올리기에 딸려 오는 프로그램·시스템 파일 — 문서·사진·영상이 아님.
 * 화면은 올리기 전에 "빼고 올릴까요?"(기본 = 빼기), 서버는 올라온 뒤 AI 정리·글 읽기를 건너뜀(비용·시간).
 * 압축 파일(zip·rar·7z)·json·xml·csv 는 문서를 담을 수 있어 넣지 않음. 'app.log.1' 처럼 뒤에 숫자가 붙은 것도 앞 확장자로 봄.
 */
const PROGRAM_EXT = new Set([
  'log', 'pdb', 'db', 'sqlite', 'sqlite3', 'ldb', 'dmg', 'iso', 'img', 'exe', 'msi', 'msix', 'appx', 'dll', 'sys', 'drv', 'ocx', 'so', 'dylib',
  'bin', 'dat', 'tmp', 'temp', 'bak', 'old', 'cache', 'lock', 'config', 'ini', 'cfg', 'conf', 'manifest', 'plist', 'reg', 'inf', 'cat', 'mui', 'pak',
  'obj', 'o', 'a', 'lib', 'class', 'pyc', 'pyo', 'jar', 'gz', 'tgz', 'bz2', 'xz', 'etl', 'dmp', 'mdmp', 'crash', 'apk', 'ipa', 'deb', 'rpm', 'pkg', 'cab', 'nupkg', 'vsix', 'ds_store',
  'rdlc', 'rdl', 'installlog', 'installstate', 'msp', 'mst', 'evtx', 'blf', 'trc', 'mdf', 'ldf', 'sdf', // #289-2 데스크톱 12/10 실제로 딸려 온 것
]);
/** #289-2 프로그램 폴더 안에 있을 때만 프로그램 파일로 보는 확장자 — 따로 있으면 문서·녹음일 수 있음 */
const PROGRAM_CTX_EXT = new Set(['xml', 'wav', 'xsd', 'xsl', 'xslt', 'resx', 'json']);
/** 프로그램·시스템 파일이면 그 확장자('log' 등), 아니면 null. inProgramFolder 면 .xml·.wav 등도 프로그램 파일로 봄 */
export function programFile(name: string, inProgramFolder = false): string | null {
  const parts = name.toLowerCase().split('.');
  if (parts.length < 2) return null;
  parts.shift(); // 파일 이름 앞부분
  while (parts.length > 1 && /^\d+$/.test(parts[parts.length - 1])) parts.pop(); // app.log.1 → log
  const ext = parts[parts.length - 1];
  if (PROGRAM_EXT.has(ext) || /^[a-z0-9]{1,4}_$/.test(ext)) return ext; // .dll_ .ex_ = 설치용 압축 파일
  return inProgramFolder && PROGRAM_CTX_EXT.has(ext) ? ext : null;
}
/** #289-2 폴더째 올리기에서 뺄 파일 — 확실한 프로그램 파일 + 프로그램 파일이 3개 이상·절반 이상인 같은 폴더 안의 .xml·.wav 등. 같은 순서의 확장자('' = 문서) */
export function programPicks(items: { name: string; dir: string }[]): string[] {
  const by = new Map<string, { hard: number; total: number }>();
  for (const x of items) { const s = by.get(x.dir) ?? { hard: 0, total: 0 }; s.total++; if (programFile(x.name)) s.hard++; by.set(x.dir, s); }
  return items.map((x) => {
    const s = by.get(x.dir)!;
    return programFile(x.name, s.hard >= 3 && s.hard * 2 >= s.total) ?? '';
  });
}
/** 확장자별 개수 한 줄 — '.log 258 · .pdb 3 · 그 밖 4' (확장자 목록을 받음) */
export function programSummary(exts: string[], top = 4) {
  const m = new Map<string, number>();
  for (const e of exts) if (e) m.set(e, (m.get(e) ?? 0) + 1);
  const s = [...m.entries()].sort((a, b) => b[1] - a[1]);
  const rest = s.slice(top).reduce((a, [, n]) => a + n, 0);
  return [...s.slice(0, top).map(([e, n]) => `.${e} ${n}`), rest ? `그 밖 ${rest}` : ''].filter(Boolean).join(' · ');
}
