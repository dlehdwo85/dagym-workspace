import { handler, body } from '@/lib/api';
import { brandKitInput, saveBrandKit } from '@/lib/mktAuto';
import { deleteTestBrand } from '@/lib/mktBrandMerge';

export const PATCH = handler<{ id: string }>(async ({ req, user, params }) => saveBrandKit(user, params.id, await body(req, brandKitInput)));
/** 대표 12/18: 시험 브랜드 지우기(관리자·시험 브랜드만) */
export const DELETE = handler<{ id: string }>(async ({ req, user, params }) => deleteTestBrand(user, params.id, { removeBudgetLines: new URL(req.url).searchParams.get('budgets') === 'remove' }));
