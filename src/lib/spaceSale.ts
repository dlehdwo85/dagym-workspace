// #264(대표 12/09 '마케팅은 수준이 너무 불안정해서 수준이 올라올 때까지 고객한테 판매를 준비중으로만 표기하고 실제 구매가 가능하도록 하는 건 수준이 올라왔을 때'):
// 공간별 판매 상태 — 'sale' = 상담·결제로 열 수 있음, 'preparing' = 고객 화면에 '판매 준비 중'만(상담 신청·요금 붙이기·결제 견적 안 됨, [열리면 알려 주세요]만).
// 다시 팔 때는 이 값만 'sale' 로. 서버(spaceConsult·billing)와 화면(사이드바·공간 탭·잠긴 공간 안내·소개 화면)이 모두 이 값을 봄 — DB·비밀값 없음(화면에서도 가져다 씀)
export const SPACE_SALE = { sales: 'sale', marketing: 'preparing' } as const satisfies Record<'sales' | 'marketing', 'sale' | 'preparing'>;
export type SaleSpace = keyof typeof SPACE_SALE;
export const preparing = (s: string): boolean => (SPACE_SALE as Record<string, string>)[s] === 'preparing';
export const SALE_LABEL = { sale: '상담 후 사용', preparing: '판매 준비 중' } as const;
export const saleLabel = (s: string) => (preparing(s) ? SALE_LABEL.preparing : SALE_LABEL.sale);
