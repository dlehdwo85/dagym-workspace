import Anthropic, { toFile } from '@anthropic-ai/sdk';
import { db } from '../db';
import { getObject, putObject } from '../storage';
import { costUsd } from './provider';
import { companyProfiles, profileText } from '../companyProfiles';
import { logError } from '../log';

/**
 * V22 문서 엔진 — Claude 의 Agent Skills(xlsx·docx·pptx·pdf) + 코드 실행으로 서식 있는 파일을 만들고 고친다.
 * - 대화마다 코드 실행 컨테이너를 재사용(이어서 "더 다듬기")
 * - 11/20(대표 "내 정보가 유출되는 느낌" · 조사 docs/research/AI_KOREA_REGION_2026-11-20.md): **AI 회사 파일 보관소(Files API)에 사본을 남기지 않는다.**
 *   작업이 올린 것(참고 자료·이전 버전·회사 로고)과 작업이 만든 결과 사본(결과 파일·미리보기)은 우리 저장소로 받은 뒤 작업이 끝날 때 지운다(성공·실패 모두).
 *   예전엔 한 번 올린 id 를 기억해 다시 썼다(library_files.anthropic_file_id · result_anthropic_file_id) — 이제 매번 올리고 지우며, 예전에 남은 사본은 purgeDocCopies 로 지운다(대표가 누를 때만).
 * - 결과 파일 + 첫 페이지 미리보기(preview.png)를 받아 작업 결과로 보관 — 자료실 저장은 사람이 [자료실에 저장]을 눌러야 한다
 * - 회사 정보·로고·브랜드 색은 조직 설정(company_profiles)에서 데이터로 넣는다(다른 회사 정보와 섞지 않게)
 * - 사용량: purpose 'doc_engine' 으로 따로 기록(월 한도 합산), 이어받기(pause_turn·max_tokens) 최대 8번
 * - 결과 파일 id 는 응답 전체에서 찾고(도구 종류가 달라도), 없으면 한 번 더 저장을 요청 → 그래도 없으면 Files API 목록에서 찾는다
 * - 단계별 진단은 ai_doc_jobs.debug 에 남긴다(운영 실패 원인 확인용)
 */
const SKILL: Record<string, string | null> = { xlsx: 'xlsx', docx: 'docx', pptx: 'pptx', pdf: 'pdf', chart: null, none: null };
const MIME: Record<string, string> = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', csv: 'text/csv', md: 'text/markdown', txt: 'text/plain',
};
/** 문서 엔진 모델: 기본 AI_MODEL_DOC(Haiku), 새 디자인은 AI_MODEL_DOC_DEEP(Sonnet) */
export const docModel = (deep: boolean) => (deep ? process.env.AI_MODEL_DOC_DEEP || 'claude-sonnet-5-5' : process.env.AI_MODEL_DOC || 'claude-haiku-5-5');
const extOf = (n: string) => (n.toLowerCase().split('.').pop() ?? '');
let client: Anthropic | null = null;
const api = () => (client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, baseURL: process.env.ANTHROPIC_BASE_URL || undefined, maxRetries: 1, timeout: 590_000 }));

const SYSTEM = `당신은 회사 문서·디자인 담당입니다. 코드 실행과 문서 스킬로 실제 파일을 만듭니다.
규칙:
- 결과 파일은 /mnt/user-data/outputs/ 에 저장합니다(환경 변수 OUTPUT_DIR 이 있으면 그 폴더에도 복사). 파일 이름은 한국어 제목 그대로(확장자 포함). 저장 뒤 ls -la 로 확인하세요.
- 코드는 한 번에 아주 길게 쓰지 말고 단계(데이터 준비 → 파일 만들기 → 미리보기 점검)로 나눠 실행하세요.
- 문서(xlsx·docx·pptx·pdf)를 만들면 LibreOffice 로 PDF 변환(soffice --headless --convert-to pdf) → pdfinfo 로 쪽수만 확인 → 첫 페이지를 pdftoppm -png -r 130 -f 1 -l 1 로 /mnt/user-data/outputs/preview.png 에 저장. **미리보기 이미지를 열어 보지 마세요**(비용 절감 — 사람이 화면에서 봅니다).
- 1페이지 요청인데 쪽수가 넘칠 때만 1번 고칩니다(인쇄 설정 A4·한 페이지에 맞춤, 행 높이·글자 크기). 그래도 넘치면 마지막 줄에 "1페이지 초과: 이유".
- 단계는 적게: 가능하면 파일 만들기·변환·쪽수 확인·미리보기를 한 번의 스크립트로. 스킬 문서는 필요한 부분만 읽으세요.
- 회사 정보는 아래 [회사] 데이터만 씁니다. 다른 회사(참고 양식의 회사 등)의 상호·사업자번호·주소·전화·로고를 결과에 남기지 마세요.
- 숫자는 참고 자료·지시에 있는 값만 쓰고, 계산은 코드로 합니다. 모르는 값은 칸을 비우고 "확인 필요"로 표시.
- 디자인: 회사 브랜드 색을 강조색으로, 표는 얇은 테두리·머리글 채우기, 넉넉한 여백, 숫자 오른쪽 정렬·천 단위 쉼표, 원화는 "원".
- 분석 요청이면 코드로 계산한 결과만 답하고, 차트가 도움이 되면 chart.png 로 저장.
- 마지막 답은 한국어 2~4줄 요약 + 마지막 줄 "PAGES: n"(문서가 아니면 생략).`;

type Job = { id: string; tenant: string; user_id: string; thread_id: string | null; mode: string; kind: string; title: string; instructions: string; company_key: string | null;
  ref_file_ids: string[]; base_job_id: string | null; version: number; started_at: Date };

/** 응답 블록 어디에 있든 file_id 를 모은다(bash·text_editor 결과, 그 밖의 도구 결과 포함) */
export function collectFileIds(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) { for (const x of node) collectFileIds(x, out); return out; }
  if (node && typeof node === 'object') {
    const o = node as Record<string, unknown>;
    if (typeof o.file_id === 'string' && o.type !== 'container_upload') out.push(o.file_id);
    for (const [k, v] of Object.entries(o)) if (k !== 'file_id' && v && typeof v === 'object') collectFileIds(v, out);
  }
  return out;
}
const countTypes = (content: any[]) => content.reduce<Record<string, number>>((m, b) => ((m[b.type] = (m[b.type] ?? 0) + 1), m), {});
/** 잘린 응답을 이어 보낼 때: 결과가 없는 마지막 서버 도구 호출은 뺀다 */
function trimDangling(content: any[]) {
  const done = new Set(content.filter((b) => b.tool_use_id).map((b) => b.tool_use_id));
  return content.filter((b, i) => !(b.type === 'server_tool_use' && !done.has(b.id) && i === content.length - 1) && !(b.type === 'text' && !b.text));
}

/** 참고 자료·로고를 이번 작업용으로 올린다(작업이 끝나면 지움). 예전에 올려 둔 사본 id 가 남아 있으면 그것도 함께 지울 목록에 넣는다 */
async function anthropicFileFor(libId: string, temp: Set<string>): Promise<{ id: string; name: string } | null> {
  const sql = db();
  const [f] = await sql<{ id: string; file_name: string; mime_type: string; storage_key: string; anthropic_file_id: string | null }[]>`
    select id, file_name, mime_type, storage_key, anthropic_file_id from library_files where id = ${libId} and deleted_at is null`;
  if (!f) return null;
  if (f.anthropic_file_id) { temp.add(f.anthropic_file_id); await sql`update library_files set anthropic_file_id = null where id = ${f.id}`; }
  const buf = await getObject(f.storage_key);
  const up = await api().files.upload({ file: await toFile(buf, f.file_name, { type: f.mime_type || 'application/octet-stream' }) });
  temp.add(up.id);
  return { id: up.id, name: f.file_name };
}
/** AI 회사 파일 보관소의 사본 지우기 — 이미 없으면(404) 지운 것으로 본다. 돌려주는 값 = 지운 수 */
async function dropCopies(ids: Iterable<string>) {
  let n = 0;
  for (const id of new Set(ids)) { try { await api().files.delete(id); n++; } catch (e: any) { if (e?.status === 404) n++; } }
  return n;
}
/**
 * 예전 방식으로 남아 있는 사본(기억해 둔 id) 지우기 — 회사별, 한 번에 limit 개. 지우는 일이라 자동으로 돌리지 않고 대표(AI 사용 내역 편집 권한)가 누를 때만.
 * 우리 저장소의 원본(자료실 파일·결과 파일)은 그대로다.
 */
export async function docCopiesLeft(tenant: string) {
  const sql = db();
  const [r] = await sql<{ refs: number; results: number }[]>`select (select count(*)::int from library_files where tenant = ${tenant} and anthropic_file_id is not null) as refs,
    (select count(*)::int from ai_doc_jobs where tenant = ${tenant} and result_anthropic_file_id is not null) as results`;
  return { refs: r.refs, results: r.results, total: r.refs + r.results };
}
export async function purgeDocCopies(tenant: string, limit = 100) {
  const sql = db();
  const refs = await sql<{ id: string; fid: string }[]>`select id, anthropic_file_id as fid from library_files where tenant = ${tenant} and anthropic_file_id is not null limit ${limit}`;
  const results = await sql<{ id: string; fid: string }[]>`select id, result_anthropic_file_id as fid from ai_doc_jobs where tenant = ${tenant} and result_anthropic_file_id is not null and status <> 'running' limit ${Math.max(0, limit - refs.length)}`;
  let removed = 0, failed = 0;
  for (const [rows, clear] of [[refs, (id: string) => sql`update library_files set anthropic_file_id = null where id = ${id}`], [results, (id: string) => sql`update ai_doc_jobs set result_anthropic_file_id = null where id = ${id}`]] as const) {
    for (const r of rows) {
      try { await api().files.delete(r.fid); } catch (e: any) { if (e?.status !== 404) { failed++; continue; } }
      await clear(r.id); removed++;
    }
  }
  return { removed, failed, left: (await docCopiesLeft(tenant)).total };
}

/** 작업 하나 실행 (중복 실행 방지: queued → running 으로 바꾼 쪽만). 가벼운 모델이 실패하면 깊은 모델로 1번 더 */
export async function processDocJob(id: string) {
  const r = await runDocJob(id);
  return 'retry' in r ? runDocJob(id) : r;
}
async function runDocJob(id: string): Promise<Record<string, unknown>> {
  const sql = db();
  const [job] = await sql<(Job & { design: boolean })[]>`update ai_doc_jobs set status = 'running', started_at = now()
    where id = ${id} and (status = 'queued' or (status = 'running' and started_at < now() - interval '10 minutes')) returning *`;
  if (!job) return { skipped: true };
  let inTok = 0, outTok = 0, cost = 0, cacheR = 0, cacheW = 0, retry = false;
  const debug: { steps: any[]; container?: string | null; found?: number; fallback?: string; lastText?: string; skipped?: string[]; error?: string; copiesDropped?: number } = { steps: [] };
  const temp = new Set<string>(); // 이 작업이 AI 회사 파일 보관소에 올리거나 만든 사본 — 끝나면 지운다
  const saveDebug = () => sql`update ai_doc_jobs set debug = ${sql.json(debug as never)} where id = ${job.id}`.catch(() => {});
  // V22 부록 2: 기본은 가벼운 모델(Haiku), "새로 디자인"·가벼운 모델 실패 뒤 다시 할 때만 깊은 모델(Sonnet)
  let model = docModel(job.design);
  try {
    await (await import('./guard')).assertAiCredit(); // 크레딧 부족으로 막혀 있으면 호출하지 않음
    // 대표 12/31 'AI 대화 기본 꺼짐': 새 문서는 AI 대화에서만 맡길 수 있음 — 켜져 있을 때 이미 맡긴 문서는 회사 스위치가 꺼져도 끝까지 만듦(일부러 막지 않음)
    if (job.user_id) await (await import('./consent')).assertAiConsent({ id: job.user_id }, sql); // AI 동의(대표 11/19): 문서를 시킨 사람이 그사이 동의를 거뒀으면 바깥으로 보내지 않는다(밤으로 미룬 작업·다시 하기)
    // 참고 파일 + (고치기면) 직전 버전 결과 + 회사 로고 → 컨테이너에 올림
    const uploads: { id: string; name: string; role: string }[] = [];
    for (const r of job.ref_file_ids) { const f = await anthropicFileFor(r, temp); if (f) uploads.push({ ...f, role: '참고 자료' }); }
    if (job.base_job_id) {
      const [b] = await sql<{ result_anthropic_file_id: string | null; result_name: string | null; result_key: string | null; result_mime: string | null }[]>`
        select result_anthropic_file_id, result_name, result_key, result_mime from ai_doc_jobs where id = ${job.base_job_id}`;
      // 이전 버전은 우리 저장소의 결과 파일을 다시 올려 쓴다(예전에 남겨 둔 사본 id 가 있으면 이번에 함께 지움)
      if (b?.result_anthropic_file_id) { temp.add(b.result_anthropic_file_id); await sql`update ai_doc_jobs set result_anthropic_file_id = null where id = ${job.base_job_id}`; }
      if (b?.result_key) {
        const up = await api().files.upload({ file: await toFile(await getObject(b.result_key), b.result_name ?? 'base', { type: b.result_mime ?? 'application/octet-stream' }) });
        temp.add(up.id);
        uploads.push({ id: up.id, name: b.result_name ?? '이전 버전', role: '고칠 이전 버전' });
      }
    }
    const profiles = await companyProfiles(job.tenant, sql);
    const company = profiles.find((p) => p.key === job.company_key) ?? profiles.find((p) => p.is_default) ?? null;
    if (company?.logo_file_id) { const f = await anthropicFileFor(company.logo_file_id, temp); if (f) uploads.push({ ...f, role: '회사 로고' }); }
    const companyBlock = company ? profileText(company) : '[회사] 조직 설정에 회사 정보가 없습니다 — 공급자 칸은 비워 두고 "회사 정보 설정 필요"로 표시';
    const brief = `${companyBlock}\n\n작업: ${job.mode === 'edit' ? `이전 버전(v${job.version - 1})을 고쳐 v${job.version} 만들기` : job.mode === 'analyze' ? '자료 분석' : '새로 만들기'}\n` +
      `파일 종류: ${job.kind}\n제목: ${job.title}\n` + (uploads.length ? `올린 파일:\n${uploads.map((u) => `- ${u.name} (${u.role})`).join('\n')}\n` : '') + `\n요청:\n${job.instructions}`;
    const skill = SKILL[job.kind];
    const [th] = job.thread_id ? await sql<{ container_id: string | null }[]>`select container_id from ai_threads where id = ${job.thread_id}` : [];
    let container: string | null = th?.container_id ?? null;
    const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: [...uploads.map((u) => ({ type: 'container_upload' as const, file_id: u.id })), { type: 'text', text: brief }] }];
    const outputs: string[] = [];
    const uploadedIds = new Set(uploads.map((u) => u.id));
    let text = '', nudged = false;
    for (let step = 0; step < 8; step++) {
      const params = {
        model, max_tokens: 20000, system: SYSTEM, messages,
        container: { ...(container ? { id: container } : {}), ...(skill ? { skills: [{ type: 'anthropic' as const, skill_id: skill, version: 'latest' }] } : {}) },
        tools: [{ type: 'code_execution_20260521' as const, name: 'code_execution' as const }],
        betas: ['code-execution-2025-08-25'], ...(/haiku/.test(model) ? {} : { output_config: { effort: 'low' as const } }),
        cache_control: { type: 'ephemeral' as const }, // 이어 받기(pause_turn·잘림)·같은 대화 연속 작업에서 지시문·회사 정보·이전 단계를 캐시로
      };
      const r = await api().beta.messages.create(params as never).catch(async (e: any) => {
        // 지난 컨테이너가 만료됐으면 새 컨테이너로 한 번 더
        if (container && (e?.status === 400 || e?.status === 404)) { container = null; return api().beta.messages.create({ ...params, container: skill ? { skills: params.container.skills } : undefined } as never); }
        throw e;
      }) as Anthropic.Beta.BetaMessage;
      inTok += r.usage.input_tokens; outTok += r.usage.output_tokens; cacheR += r.usage.cache_read_input_tokens ?? 0; cacheW += r.usage.cache_creation_input_tokens ?? 0; cost += costUsd(r.model ?? model, r.usage);
      container = r.container?.id ?? container;
      const ids = collectFileIds(r.content).filter((x) => !uploadedIds.has(x));
      outputs.push(...ids); for (const x of ids) temp.add(x);
      const stepText = (r.content as any[]).filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
      if (stepText) text = stepText; // 마지막 단계의 글이 요약
      debug.steps.push({ stop: r.stop_reason, types: countTypes(r.content as any[]), files: ids.length, in: r.usage.input_tokens, out: r.usage.output_tokens, cacheR: r.usage.cache_read_input_tokens ?? 0, model: r.model ?? model });
      debug.container = container;
      if (r.stop_reason === 'refusal') throw new Error('이 요청은 처리할 수 없습니다');
      if (r.stop_reason === 'pause_turn') { messages.push({ role: 'assistant', content: r.content as never }); continue; }
      if (r.stop_reason === 'max_tokens') {
        messages.push({ role: 'assistant', content: trimDangling(r.content as any[]) as never }, { role: 'user', content: '답이 길이 제한으로 잘렸습니다. 코드를 짧게 나눠 남은 단계를 이어서 진행하고, 결과 파일을 /mnt/user-data/outputs/ 에 저장한 뒤 요약과 PAGES: n 을 쓰세요.' });
        continue;
      }
      // 끝났는데 결과 파일이 없으면 한 번만 저장을 다시 요청
      if (!outputs.length && job.mode !== 'analyze' && !nudged) {
        nudged = true;
        messages.push({ role: 'assistant', content: trimDangling(r.content as any[]) as never }, { role: 'user', content: '결과 파일이 전달되지 않았습니다. 만든 파일을 /mnt/user-data/outputs/ 에 다시 저장(cp)하고 ls -la 로 확인한 뒤, 요약과 PAGES: n 을 쓰세요.' });
        continue;
      }
      break;
    }
    // 그래도 없으면 Files API 목록에서 이 작업 이후에 생긴 내려받을 수 있는 파일
    if (!outputs.length && job.mode !== 'analyze') {
      try {
        const since = new Date(job.started_at).getTime() - 5_000;
        const norm = (x: string) => x.replace(/\s+/g, '').toLowerCase();
        const seen: string[] = [];
        const page = container ? await api().beta.files.list({ scope_id: container, limit: 50 } as never).catch(() => null) : null;
        for (const f of (page?.data ?? []) as any[]) if (f.downloadable && !uploadedIds.has(f.id)) seen.push(f.id);
        if (!seen.length) {
          const all = await api().files.list({ limit: 50 } as never);
          // 범위 없는 목록은 같은 키의 다른 회사 파일이 섞일 수 있어 → 이 작업 시작 뒤 + 제목이 같은 파일만
          for (const f of all.data as any[]) if (f.downloadable && !uploadedIds.has(f.id) && Date.parse(f.created_at) >= since && norm(f.filename ?? '').includes(norm(job.title))) seen.push(f.id);
        }
        debug.fallback = `files.list ${seen.length}`;
        outputs.push(...seen.reverse()); for (const x of seen) temp.add(x);
      } catch (e: any) { debug.fallback = `files.list 실패 ${e?.status ?? ''}`; }
    }
    debug.found = new Set(outputs).size;
    debug.lastText = text.slice(0, 300);
    await saveDebug();
    if (container && job.thread_id) await sql`update ai_threads set container_id = ${container} where id = ${job.thread_id}`;
    // 결과 파일 받기 — 같은 이름이 여러 번이면 마지막 것
    const files: { fileId: string; name: string; buf: Buffer }[] = [];
    for (const fid of [...new Set(outputs)]) {
      let meta: Awaited<ReturnType<Anthropic['files']['retrieveMetadata']>>, buf: Buffer;
      try { meta = await api().files.retrieveMetadata(fid); buf = Buffer.from(await (await api().files.download(fid)).arrayBuffer()); }
      catch (e: any) { (debug.skipped ??= []).push(`${fid}:${e?.status ?? 'err'}`); continue; }
      const name = (meta.filename || 'output').split('/').pop()!;
      const i = files.findIndex((f) => f.name === name);
      if (i >= 0) files.splice(i, 1);
      files.push({ fileId: fid, name, buf });
    }
    const want = job.kind === 'chart' ? ['png'] : job.kind === 'none' ? ['xlsx', 'docx', 'pptx', 'pdf', 'png', 'csv'] : [job.kind];
    const main = [...files].reverse().find((f) => want.includes(extOf(f.name)) && !/^preview/i.test(f.name)) ?? (job.mode === 'analyze' ? [...files].reverse().find((f) => !/^preview/i.test(f.name)) : undefined);
    const preview = [...files].reverse().find((f) => /^preview.*\.png$/i.test(f.name)) ?? (main && extOf(main.name) === 'png' ? main : undefined);
    const pages = Number(/PAGES:\s*(\d+)/.exec(text)?.[1]) || null;
    const summary = text.replace(/PAGES:\s*\d+\s*$/m, '').trim().slice(0, 2000);
    if (!main && job.mode !== 'analyze') throw new Error(files.length ? `결과 파일 형식이 다릅니다(${files.map((f) => f.name).join(', ').slice(0, 120)})` : '결과 파일을 받지 못했습니다');
    const base = `ai-doc/${job.tenant}/${job.id}`;
    if (main) await putObject(`${base}/${main.name}`, main.buf, MIME[extOf(main.name)] ?? 'application/octet-stream');
    if (preview && preview !== main) await putObject(`${base}/preview.png`, preview.buf, 'image/png');
    await sql`update ai_doc_jobs set status = 'done', finished_at = now(), summary = ${summary || null}, pages = ${pages},
      result_key = ${main ? `${base}/${main.name}` : null}, result_name = ${main?.name ?? null}, result_mime = ${main ? MIME[extOf(main.name)] ?? 'application/octet-stream' : null},
      result_size = ${main?.buf.length ?? null}, result_anthropic_file_id = null,
      preview_key = ${preview ? (preview === main ? `${base}/${main!.name}` : `${base}/preview.png`) : null},
      input_tokens = input_tokens + ${inTok}, output_tokens = output_tokens + ${outTok}, cache_read_tokens = cache_read_tokens + ${cacheR}, cache_write_tokens = cache_write_tokens + ${cacheW}, cost_usd = cost_usd + ${cost}, model = ${model} where id = ${job.id}`;
    return { done: true };
  } catch (e: any) {
    // 가벼운 모델이 파일을 못 만들었으면 깊은 모델로 1번 다시(실패 비용은 그대로 기록)
    if (!job.design && !e?.status && /결과 파일/.test(String(e?.message))) {
      debug.error = `가벼운 모델 실패 → 깊은 모델로 다시: ${String(e?.message).slice(0, 200)}`; await saveDebug();
      await sql`update ai_doc_jobs set status = 'queued', design = true, started_at = null, input_tokens = input_tokens + ${inTok}, output_tokens = output_tokens + ${outTok}, cache_read_tokens = cache_read_tokens + ${cacheR}, cache_write_tokens = cache_write_tokens + ${cacheW}, cost_usd = cost_usd + ${cost} where id = ${job.id}`;
      retry = true;
      return { retry: true };
    }
    await logError('ai.doc_engine', e, { jobId: job.id });
    debug.error = String(e?.message ?? e).slice(0, 300); await saveDebug();
    // V23-1: 크레딧 부족(1시간 차단·알림)·요청 한도·일시 장애를 사람이 알 수 있는 문구로
    const G = await import('./guard');
    const msg = e?.code === 'ai_credit' ? G.CREDIT_MSG : e?.status ? (await G.onAiError(e)).message : String(e?.message ?? '문서 작업 실패').slice(0, 300);
    await sql`update ai_doc_jobs set status = 'failed', finished_at = now(), error = ${msg}, input_tokens = input_tokens + ${inTok}, output_tokens = output_tokens + ${outTok}, cache_read_tokens = cache_read_tokens + ${cacheR}, cache_write_tokens = cache_write_tokens + ${cacheW}, cost_usd = cost_usd + ${cost}, model = ${model} where id = ${job.id}`;
    return { failed: msg };
  } finally {
    // 작업이 끝나면(성공·실패·다시 하기 모두) 이 작업이 AI 회사에 올리거나 만든 사본을 지운다 — 결과는 이미 우리 저장소에 받아 둠
    if (temp.size) { debug.copiesDropped = await dropCopies(temp).catch(() => 0); await saveDebug(); }
    if (inTok || outTok) await sql`insert into ai_usage (tenant, user_id, request_id, provider, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd, purpose)
      values (${job.tenant}, ${job.user_id}, ${crypto.randomUUID()}, 'anthropic', ${model}, ${inTok}, ${outTok}, ${cacheR}, ${cacheW}, ${cost}, 'doc_engine')`.catch(() => {});
  }
}

/** 정기 실행 안전망: 응답 뒤 처리가 끊겼던 작업을 다시 */
export async function docJobsJob() {
  const rows = await db()<{ id: string }[]>`select id from ai_doc_jobs where ((status = 'queued' and created_at < now() - interval '1 minute')
    or (status = 'running' and started_at < now() - interval '10 minutes')) and (run_after is null or run_after <= now()) order by created_at limit 3`; // ⑥ [밤에] 미룬 작업은 run_after 뒤에
  for (const r of rows) await processDocJob(r.id);
  return { processed: rows.length };
}
