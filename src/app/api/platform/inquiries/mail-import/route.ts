import { body, handler } from '@/lib/api';
import { mailImportInput, mailImportStatus, setMailImport } from '@/lib/mailInquiry';

/** 대표 12/28: 회사 메일함 문의 자동 가져오기 — 상태·켜기/끄기(다짐 슈퍼관리자만, 그 밖 404) */
export const GET = handler(async ({ user }) => mailImportStatus(user));
export const PUT = handler(async ({ req, user }) => setMailImport(user, await body(req, mailImportInput)));
