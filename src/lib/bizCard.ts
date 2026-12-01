import { timingSafeEqual } from 'node:crypto';
import { db } from './db';
import { hmac } from './crypto';
import { appUrl } from './mail';
import { companyProfiles } from './companyProfiles';
import { krPhone } from './phone';
import { notFound } from './errors';
import { tenantOf, type SessionUser } from './types';

/**
 * 12/01 대표 "문자에 명함 첨부": 휴대폰 문자앱(sms: 주소)은 그림을 붙일 수 없어서 문자 끝에 '명함 주소'를 넣는다.
 *  · 받는 사람 문자앱(아이폰 iMessage·갤럭시 메시지 등)은 주소의 미리보기 그림(og:image)으로 명함 그림을 보여 줌
 *  · 주소를 열면 명함 화면(전화·문자·메일·연락처 저장 .vcf)
 *  · 안드로이드 앱(파일 첨부가 되는 판)은 명함 그림을 문자에 바로 붙임(화면 쪽)
 * 주소 = 보내는 사람 id + 회사 정보 id(짧게) + 서명 16자(위조 불가). 내용은 열 때마다 지금 프로필 — 퇴사·비활성·회사 정지면 404.
 * 이메일 명함(서명)과 같은 정보만 보여 줌(이름·직급·회사·휴대폰·업무 이메일·대표번호·홈페이지·주소) — 새로 드러나는 개인정보 없음.
 */
const ID = /^[0-9a-f]{32}$/;
const short = (uuid: string) => Buffer.from(uuid.replace(/-/g, ''), 'hex').toString('base64url'); // 22자
const long = (s: string) => {
  const h = Buffer.from(s, 'base64url').toString('hex');
  return ID.test(h) ? `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}` : null;
};
const sig = (userId: string, profileId: string) => hmac(`biz-card:${userId}:${profileId}`).slice(0, 16);
export const cardToken = (userId: string, profileId: string) => `${short(userId)}${short(profileId)}${sig(userId, profileId)}`;
export const cardUrl = (token: string) => `${appUrl()}/c/${token}`;
export const cardImageUrl = (token: string) => `${appUrl()}/api/public/card/${token}/image`;

function parse(token: string) {
  if (!/^[A-Za-z0-9_-]{60}$/.test(token)) return null;
  const userId = long(token.slice(0, 22)); const profileId = long(token.slice(22, 44));
  if (!userId || !profileId) return null;
  const want = sig(userId, profileId); const got = token.slice(44);
  return want.length === got.length && timingSafeEqual(Buffer.from(want), Buffer.from(got)) ? { userId, profileId } : null;
}

export type BizCard = {
  name: string; title: string | null; mobile: string | null; email: string | null;
  company: string; companyPhone: string | null; fax: string | null; website: string | null; address: string | null; intro: string | null;
  color: string | null; logoFileId: string | null; tenant: string;
};

/** 공개 명함 읽기 — 서명이 맞고 보내는 사람이 지금 활성이고 회사가 정지되지 않았을 때만 */
export async function loadCard(token: string): Promise<BizCard> {
  const p = parse(token);
  if (!p) throw notFound();
  const sql = db();
  const [u] = await sql<{ name: string; title: string | null; phone: string | null; work_email: string | null; tenant: string; status: string }[]>`
    select u.name, u.title, u.phone, u.work_email, u.tenant, u.status from users u join tenants t on t.id = u.tenant
    where u.id = ${p.userId} and coalesce(t.status, 'active') = 'active'`;
  if (!u || u.status !== 'active') throw notFound(); // 초대 중·비활성·퇴사면 명함도 닫힘
  const [c] = await sql<{ name: string; phone: string | null; fax: string | null; website: string | null; address: string | null; sig_intro: string | null; brand_color: string | null; logo_file_id: string | null }[]>`
    select name, phone, fax, website, address, sig_intro, brand_color, logo_file_id from company_profiles where id = ${p.profileId} and tenant = ${u.tenant}`;
  if (!c) throw notFound();
  // 업무 이메일이 없으면 회사 메일 계정 주소(이메일 명함과 같은 규칙 — 로그인 이메일은 쓰지 않음)
  const email = u.work_email || (await sql<{ from_email: string }[]>`select from_email from mail_accounts where tenant = ${u.tenant}`.catch(() => []))[0]?.from_email || null;
  return {
    name: u.name, title: u.title || null, mobile: krPhone(u.phone) || null, email,
    company: c.name, companyPhone: krPhone(c.phone) || null, fax: krPhone(c.fax) || null, website: c.website || null, address: c.address || null, intro: c.sig_intro || null,
    color: c.brand_color && /^#[0-9a-f]{6}$/i.test(c.brand_color) ? c.brand_color : null, logoFileId: c.logo_file_id, tenant: u.tenant,
  };
}

/** 로그인한 사람의 명함 주소(회사 정보 key, 없으면 기본 회사) */
export async function myCardLink(u: SessionUser, company?: string | null) {
  const profiles = await companyProfiles(tenantOf(u));
  const p = (company ? profiles.find((x) => x.key === company) : null) ?? profiles.find((x) => x.is_default) ?? profiles[0];
  if (!p) return { url: null, imageUrl: null, company: null, reason: '회사 정보가 없습니다 — 회사 정보·디자인에서 먼저 추가하세요' };
  const token = cardToken(u.id, p.id);
  return { url: cardUrl(token), imageUrl: cardImageUrl(token), company: p.key, reason: null };
}

const vEsc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/([,;])/g, '\\$1');
/** 연락처 저장(.vcf) — 휴대폰 연락처 앱이 바로 읽음 */
export function cardVcf(c: BizCard) {
  const web = c.website ? (/^https?:\/\//.test(c.website) ? c.website : `https://${c.website}`) : null;
  return ['BEGIN:VCARD', 'VERSION:3.0', `N:${vEsc(c.name)};;;;`, `FN:${vEsc(c.name)}`, `ORG:${vEsc(c.company)}`,
    c.title ? `TITLE:${vEsc(c.title)}` : '', c.mobile ? `TEL;TYPE=CELL:${c.mobile}` : '', c.companyPhone ? `TEL;TYPE=WORK:${c.companyPhone}` : '',
    c.fax ? `TEL;TYPE=FAX:${c.fax}` : '', c.email ? `EMAIL;TYPE=WORK:${vEsc(c.email)}` : '', web ? `URL:${vEsc(web)}` : '',
    c.address ? `ADR;TYPE=WORK:;;${vEsc(c.address)};;;;` : '', 'END:VCARD'].filter(Boolean).join('\r\n') + '\r\n';
}

/** 명함 그림(1200×630 — 문자앱·메신저 미리보기 크기, MMS 첨부도 이 그림) */
export async function cardPng(c: BizCard): Promise<Buffer> {
  const { fonts, clean, h } = await import('./mktCarouselDraw');
  const f = await fonts(); const t = (s: string | null) => clean(s ?? '', f.has);
  const color = c.color ?? '#1e3a8a';
  let logo: string | null = null;
  if (c.logoFileId) {
    try {
      const [l] = await db()<{ storage_key: string }[]>`select storage_key from library_files where id = ${c.logoFileId} and tenant = ${c.tenant} and deleted_at is null and storage_key is not null`;
      if (l) {
        const sharp = (await import('sharp')).default; const { getObject } = await import('./storage');
        const png = await sharp(await getObject(l.storage_key)).resize(360, 160, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
        logo = `data:image/png;base64,${png.toString('base64')}`;
      }
    } catch { logo = null; }
  }
  const row = (label: string, v: string | null) => (v ? h({ fontSize: 30, color: '#334155', marginTop: 10, alignItems: 'center' }, [
    h({ width: 130, color: '#94a3b8', fontSize: 24 }, label), h({ flex: 1 }, t(v)),
  ]) : null);
  const el = h({ width: 1200, height: 630, background: '#ffffff', fontFamily: 'Noto Sans KR' }, [
    h({ width: 24, height: 630, background: color }, ''),
    h({ flexDirection: 'column', flex: 1, padding: '56px 64px' }, [
      h({ justifyContent: 'space-between', alignItems: 'flex-start' }, [
        h({ flexDirection: 'column' }, [
          h({ fontSize: 64, fontWeight: 700, color: '#0f172a', alignItems: 'baseline' }, [t(c.name), c.title ? h({ fontSize: 34, fontWeight: 400, color: '#475569', marginLeft: 20 }, t(c.title)) : null].filter(Boolean)),
          h({ fontSize: 36, fontWeight: 700, color, marginTop: 8 }, t(c.company)),
        ]),
        logo ? { type: 'img', key: null, props: { src: logo, style: { maxWidth: 240, maxHeight: 110, objectFit: 'contain' } } } : null,
      ].filter(Boolean)),
      h({ height: 2, background: '#e2e8f0', marginTop: 32, marginBottom: 14 }, ''),
      ...[row('휴대폰', c.mobile), row('대표번호', c.companyPhone), row('이메일', c.email), row('홈페이지', c.website), row('주소', c.address)].filter(Boolean),
    ]),
  ]);
  const { ImageResponse } = await import('next/og');
  const res = new ImageResponse(el as any, { width: 1200, height: 630, fonts: [{ name: 'Noto Sans KR', data: f.bold, weight: 700, style: 'normal' }, { name: 'Noto Sans KR', data: f.reg, weight: 400, style: 'normal' }] });
  return Buffer.from(await res.arrayBuffer());
}
