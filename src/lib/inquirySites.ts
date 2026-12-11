/**
 * #291: 문의가 들어오는 사이트(브랜드) 목록 — 한곳에서만 관리한다(서버 검사·관리 화면·전화 문의 화면 공용).
 * 새 브랜드(워크인 등)는 여기에 한 줄 더하면 된다. 웹 토큰은 integration_tokens.site 검사(040)도 함께 넓혀야 한다.
 */
export const SITES = { dagym: { label: '다짐', tag: '다짐웹' }, hilink: { label: '하이링크', tag: '하이링크웹' } } as const;
export type Site = keyof typeof SITES;
export const SITE_KEYS = Object.keys(SITES) as [Site, ...Site[]];
