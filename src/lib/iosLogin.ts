// #268(대표 12/09, 11/19 결정 뒤집음): 아이폰·아이패드 앱 로그인 화면에 카카오 — 애플 심사 지침 4.8 때문에 Apple 로그인을 반드시 함께 둔다.
// 앱은 운영 사이트를 불러오는 껍데기라 이 목록이 바뀌면 이미 설치된 앱·심사 중인 앱에 곧바로 보임 → 플랫폼 운영자 스위치(기본 꺼짐)로 켠다.
// 켜는 순서: Apple 자가 점검 통과 → 실기기에서 Apple·카카오 로그인 확인 → 스위치 켜기 → (새 빌드가 필요하면) 대표 승인 뒤 제출
import { db } from './db';

const KEY = 'ios_social_login';
// #280(대표 12/09 "카카오로그인 뿐 아니라 안드로이드와 동일한 방식으로"): 켜면 안드로이드 앱과 같은 목록(키가 있는 것 모두 — 카카오·네이버·Apple·구글).
//   구글·네이버도 앱 안 화면(WebView)이 아니라 기기 브라우저 창(Capacitor Browser = SFSafariViewController)으로 열림 → 구글의 앱 안 로그인 금지에 걸리지 않음

export async function iosSocialOn(): Promise<boolean> {
  try {
    const [r] = await db()<{ value: any }[]>`select value from app_settings where key = ${KEY}`;
    return r?.value?.on === true;
  } catch { return false; }
}

export async function setIosSocial(on: boolean, by: string) {
  const v = { on, by, at: new Date().toISOString() };
  await db()`insert into app_settings (key, value) values (${KEY}, ${db().json(v)}) on conflict (key) do update set value = excluded.value`;
  return v;
}

export async function iosSocialSetting(): Promise<{ on: boolean; by: string | null; at: string | null }> {
  try {
    const [r] = await db()<{ value: any }[]>`select value from app_settings where key = ${KEY}`;
    return { on: r?.value?.on === true, by: r?.value?.by ?? null, at: r?.value?.at ?? null };
  } catch { return { on: false, by: null, at: null }; }
}

/** 아이폰 앱에 보일 단추 — 스위치가 켜졌고 Apple 키가 있을 때만, 안드로이드와 같은 목록(키가 있는 것 모두). Apple 이 없으면 아무것도 안 보임(4.8) */
export function iosProviders(on: boolean, enabled: string[]): string[] {
  if (!on || !enabled.includes('apple')) return [];
  return [...enabled];
}
const NAME: Record<string, string> = { kakao: '카카오', naver: '네이버', google: '구글', apple: 'Apple' };
/** 화면·메일에 쓰는 이름 목록(카카오·네이버·Apple 처럼) */
export const providerNames = (ps: string[]) => ps.map((p) => NAME[p] ?? p).join('·');

/** #280 아이폰 앱에 소셜 단추가 보이는지 — 보이면 소셜 가입자에게 [비밀번호 만들기] 링크를 만들지 않음 */
export async function iosSocialShown(): Promise<boolean> {
  return iosProviders(await iosSocialOn(), (await import('./oauth')).enabledProviders()).length > 0;
}

/** #266 메일의 아이폰 안내 한 줄 — 스위치에 따라(#280 켜지면 안드로이드와 같은 목록이므로 비밀번호 안내 대신 같은 방법으로 로그인) */
export async function iosPasswordLine(kind: 'join' | 'signup'): Promise<string> {
  const shown = iosProviders(await iosSocialOn(), (await import('./oauth')).enabledProviders());
  if (shown.length) return `아이폰 앱에서도 이메일·${providerNames(shown)} 로그인이 됩니다 — ${kind === 'join' ? '신청' : '가입'}한 방법 그대로 로그인하세요.`;
  return kind === 'join'
    ? '아이폰 앱은 이메일 로그인만 됩니다 — 카카오·네이버·구글로 신청하셨다면 아래 [비밀번호 만들기]로 비밀번호를 정한 뒤 이 이메일과 비밀번호로 로그인하세요(링크 7일 유효).'
    : '아이폰 앱은 이메일 로그인만 됩니다 — 카카오·네이버·구글로 가입하셨다면 아래 [비밀번호 만들기]로 비밀번호를 정해 두세요(7일 유효).';
}
