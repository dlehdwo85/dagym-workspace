-- #236(대표 12/05 밤 '레퍼런스 보드 정리를 이미지를 클릭할 수 있게 하거나 url 등을 통해서 들어가 볼 수 있도록 하고 브랜드별로 정리'):
-- 레퍼런스마다 업체 이름(company)·출처 주소(source_url) 칸 추가(추가형 — 지우거나 바꾸는 칸 없음).
-- 출처 주소는 이 회사 마케팅 공간 사람만 봄 — 게시물·분석 AI 로 보내지 않음.
-- 예전에 '출처 메모'에 주소를 적어 둔 것은 그 주소를 출처 주소 칸에 옮겨 적음(메모는 그대로 둠).
alter table mkt_references add column if not exists company text;
alter table mkt_references add column if not exists source_url text;
update mkt_references
   set source_url = regexp_replace(substring(source_note from 'https?://[^[:space:]<>"'']+'), '[]).,]+$', '')
 where source_url is null and source_note ~ 'https?://';
create index if not exists mkt_references_brand on mkt_references (tenant, brand_id, company);
