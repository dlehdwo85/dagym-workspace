import { NextResponse, type NextRequest } from 'next/server';
import { safeEqual } from '@/lib/safeEqual';
import { runMailInquiryImport } from '@/lib/mailInquiry';
import { logError } from '@/lib/log';

/** 대표 12/28 메일 문의 자동 가져오기 — 네이버가 해외 접속을 막을 수 있어 서울 지역에서만 메일함에 접속한다. CRON_SECRET 필요 */
export const preferredRegion = 'icn1';
export const maxDuration = 60;
export const dynamic = 'force-dynamic';
export async function POST(req: NextRequest) {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer /, '');
  const secret = process.env.CRON_SECRET ?? '';
  if (!secret || !safeEqual(token, secret)) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  try { return NextResponse.json(await runMailInquiryImport()); } catch (e) { await logError('mailInquiry:run', e); return NextResponse.json({ error: (e as Error).message }, { status: 500 }); }
}
