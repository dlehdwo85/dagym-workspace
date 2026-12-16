import { unzip } from './textExtract';
import { zip } from './xlsx';

/**
 * 대표 12/17 "글·사진처럼 브라우저에서 바로 고친 게 저장되도록, 다른 것들도":
 * 파워포인트(.pptx)·한글(.hwpx) 글자를 브라우저에서 고쳐 같은 파일 형식으로 저장한다(외부 편집기·유료 서버 없음).
 * - 원본 파일을 그대로 복사하고 고친 문단의 글자만 바꾼다(그림·표·도형·서식·배치는 그대로).
 * - 문단 = pptx 의 <a:p>, hwpx 의 가장 안쪽 <hp:p>(표 칸 안 문단 포함). 고친 문단은 첫 글자 묶음(run)의 서식으로 쓴다.
 * - 한글: 고친 문단의 줄 배치 기록(<hp:linesegarray>)을 지워 한글이 열 때 다시 줄을 맞추게 한다.
 * - 옛 형식(.ppt·.hwp)은 이 방식으로 못 고친다(이진 파일) — 화면에서 '새 형식으로 저장해 올리기' 안내.
 */
export type OfficeKind = 'pptx' | 'hwpx';
export type Para = { part: string; idx: number; text: string };
export type ParaEdit = { part: string; idx: number; text: string };

const unxml = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const clean = (s: string) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/\r?\n/g, ' ');

const SPEC = {
  pptx: { parts: /^ppt\/slides\/slide(\d+)\.xml$/, para: /<a:p\b[^>]*>[\s\S]*?<\/a:p>|<a:p\b[^>]*\/>/g, t: /<a:t>([\s\S]*?)<\/a:t>|<a:t\/>/g, label: '슬라이드' },
  // 가장 안쪽 문단만(안에 또 <hp:p 가 없는 것) — 표 칸 안 문단도 각각 하나
  hwpx: { parts: /^Contents\/section(\d+)\.xml$/, para: /<hp:p\b[^>]*>(?:(?!<hp:p\b)[\s\S])*?<\/hp:p>/g, t: /<hp:t(?:\s[^>]*)?>([\s\S]*?)<\/hp:t>|<hp:t(?:\s[^>]*)?\/>/g, label: '구역' },
} as const;

export const officeKindOf = (name: string | null | undefined): OfficeKind | null => (/\.pptx$/i.test(name ?? '') ? 'pptx' : /\.hwpx$/i.test(name ?? '') ? 'hwpx' : null);

function open(buf: Buffer) {
  const z = unzip(buf); const f = new Map<string, Buffer>();
  for (const [k, get] of z) f.set(k, get());
  if (!f.size) throw new Error('파일을 열 수 없습니다');
  return f;
}
const partsOf = (f: Map<string, Buffer>, kind: OfficeKind) =>
  [...f.keys()].map((k) => ({ k, n: Number(SPEC[kind].parts.exec(k)?.[1] ?? NaN) })).filter((x) => Number.isFinite(x.n)).sort((a, b) => a.n - b.n);
/** 문단 글자: 글자 묶음 안의 태그(탭·줄바꿈 표시 등)는 빼고 글자만 */
const textOf = (para: string, kind: OfficeKind) => [...para.matchAll(SPEC[kind].t)].map((m) => unxml((m[1] ?? '').replace(/<[^>]+>/g, ''))).join('');

/** 고칠 수 있는 문단 목록(글자가 있는 문단만) — 슬라이드·구역 순서대로 */
export function officeParas(buf: Buffer, kind: OfficeKind, max = 3000) {
  const f = open(buf); const out: { part: string; label: string; paras: Para[] }[] = [];
  let n = 0;
  for (const { k, n: no } of partsOf(f, kind)) {
    const x = f.get(k)!.toString('utf8'); const paras: Para[] = [];
    let idx = -1;
    for (const m of x.matchAll(SPEC[kind].para)) {
      if (!new RegExp(SPEC[kind].t.source).test(m[0])) continue;
      idx++;
      const text = textOf(m[0], kind);
      if (!text.trim()) continue;
      if (n++ >= max) break;
      paras.push({ part: k, idx, text });
    }
    out.push({ part: k, label: `${SPEC[kind].label} ${kind === 'hwpx' ? no + 1 : no}`, paras });
  }
  if (!out.length) throw new Error(kind === 'pptx' ? '슬라이드를 찾지 못했습니다(.pptx 가 아님)' : '본문을 찾지 못했습니다(.hwpx 가 아님)');
  return { parts: out, truncated: n > max };
}

/** 문단 글자 바꾸기 — 첫 글자 묶음에 새 글자, 나머지 글자 묶음은 비움(서식·그림·도형은 그대로) */
export function fillOffice(buf: Buffer, kind: OfficeKind, edits: ParaEdit[]) {
  const f = open(buf); const warnings: string[] = []; let changed = 0;
  const byPart = new Map<string, Map<number, string>>();
  for (const e of edits) byPart.set(e.part, (byPart.get(e.part) ?? new Map()).set(e.idx, clean(e.text)));
  const known = new Set(partsOf(f, kind).map((p) => p.k));
  for (const [part, want] of byPart) {
    if (!known.has(part)) { warnings.push(`없는 부분: ${part}`); continue; }
    let idx = -1;
    const x = f.get(part)!.toString('utf8').replace(SPEC[kind].para, (para) => {
      if (!new RegExp(SPEC[kind].t.source).test(para)) return para;
      idx++;
      if (!want.has(idx)) return para;
      const text = want.get(idx)!; want.delete(idx);
      if (textOf(para, kind) === text) return para;
      let first = true;
      let out = para.replace(SPEC[kind].t, (m) => {
        const open = kind === 'pptx' ? '<a:t>' : (/^<hp:t(?:\s[^>]*)?/.exec(m)?.[0] ?? '<hp:t').replace(/\/$/, '') + '>';
        const close = kind === 'pptx' ? '</a:t>' : '</hp:t>';
        const body = first ? esc(text) : '';
        first = false;
        return `${open}${body}${close}`;
      });
      if (kind === 'hwpx') out = out.replace(/<hp:linesegarray\b[^>]*>[\s\S]*?<\/hp:linesegarray>|<hp:linesegarray\b[^>]*\/>/g, '');
      changed++;
      return out;
    });
    for (const i of want.keys()) warnings.push(`${part} 의 ${i + 1}번째 문단을 찾지 못함`);
    f.set(part, Buffer.from(x, 'utf8'));
  }
  // 한글 미리보기 글(Preview/PrvText.txt)은 옛 글이 남으므로 지움(한글이 열 때 다시 만듦)
  if (kind === 'hwpx' && changed && f.has('Preview/PrvText.txt')) f.set('Preview/PrvText.txt', Buffer.from('', 'utf8'));
  // 한글(hwpx)은 'mimetype' 이 맨 앞·압축 없음이어야 열림
  const files = [...f].map(([name, data]) => ({ name, data, store: kind === 'hwpx' && name === 'mimetype' }));
  files.sort((a, b) => Number(b.name === 'mimetype') - Number(a.name === 'mimetype'));
  return { data: zip(files), changed, warnings };
}
