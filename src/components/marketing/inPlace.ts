/**
 * 대표 12/27: 마케팅 화면에서 누르면 다른 화면으로 넘어가지 않고 그 자리 창으로 연다.
 * 링크(href)는 남겨 두고, Ctrl/⌘/Shift/Alt·가운데 클릭(새 탭·새 창)만 브라우저 기본 동작으로 통과시킨다.
 */
export const newTabClick = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; button: number }) => e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0;
