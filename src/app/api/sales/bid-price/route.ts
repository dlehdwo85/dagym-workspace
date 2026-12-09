import { handler } from '@/lib/api';
import { bidPriceLines, bidPriceOne } from '@/lib/sales/bidPrice';

// B3(D-57): ?id= 공고 상세 '비슷한 과거 공고' 상자 · ?ids=a,b,… 카드 한 줄(최대 100건)
export const GET = handler(async ({ req, user }) => {
  const p = req.nextUrl.searchParams; const id = p.get('id');
  if (id) return bidPriceOne(user, id.slice(0, 200));
  return bidPriceLines(user, (p.get('ids') ?? '').split(',').map((x) => x.trim()).filter(Boolean).slice(0, 100));
});
