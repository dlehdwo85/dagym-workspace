import { NextResponse, type NextRequest } from 'next/server';
import { unsubscribeIntroMail } from '@/lib/introMail';

export const runtime = 'nodejs';
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** 소개 메일 수신 거부 — 메일 아래 링크 한 번(로그인·추가 입력 없음). 결과는 짧은 화면 한 장 */
export async function GET(req: NextRequest) {
  const { ok, sender, day } = await unsubscribeIntroMail(req.nextUrl.searchParams.get('t') ?? '').catch(() => null).then((r) => r ?? { ok: null, sender: null, day: null }); // null = 저장 실패(다시 누르면 됨)
  const title = ok ? '수신 거부되었습니다' : '확인해 주세요';
  const msg = ok ? `${esc(sender ?? '워크인')}에서 ${day} 요청하신 워크인 소개 메일 수신 거부를 처리했습니다. 이 주소로는 소개 메일을 더 보내지 않습니다. 이메일 주소는 바로 지웠고, 다시 보내지 않으려고 알아볼 수 없게 바꾼 값과 처리 시각만 남깁니다.` : (ok === null ? '지금은 처리하지 못했습니다. 잠시 후 메일의 주소를 다시 눌러 주세요.' : '링크가 맞지 않습니다. 메일 맨 아래 주소를 끝까지 그대로 눌러 주세요.');
  const html = `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>수신 거부 — 워크인</title></head>
<body style="margin:0;background:#F3F6F5;font-family:Pretendard,'Apple SD Gothic Neo','Malgun Gothic',sans-serif;color:#0F172A"><div style="max-width:480px;margin:48px auto;padding:28px;background:#fff;border:1px solid #E5E7EB;border-radius:12px">
<h1 style="margin:0;font-size:20px">${title}</h1><p style="margin:10px 0 0;font-size:15px;line-height:24px;color:#475569" data-intro-unsub="${ok ? 'ok' : 'no'}">${msg}</p></div></body></html>`;
  return new NextResponse(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}
