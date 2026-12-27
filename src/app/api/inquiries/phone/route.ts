import { after } from 'next/server';
import { handler, body } from '@/lib/api';
import { phoneInquiryInput, registerPhoneInquiry, summarizeInquiry } from '@/lib/inquiries';
import { dispatchPending } from '@/lib/push';

/** V21 대표번호 전화 문의 등록 → 업무(문의 단계·담당·알림 웹사이트 문의와 같게) */
export const POST = handler(async ({ req, user }) => {
  const out = await registerPhoneInquiry(user, await body(req, phoneInquiryInput));
  // 메일 문의는 본문(서명 속 이름·연락처)을 가리기 어려워 자동 AI 요약을 하지 않는다(GPT MAIL-01) — 필요하면 담당자가 업무 AI 비서로 직접
  if (out.channel !== 'email') after(() => summarizeInquiry(out.taskIds, user.id).catch(() => {}));
  after(() => dispatchPending().catch(() => {}));
  return out;
}, { idempotent: true });
