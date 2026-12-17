-- 대표 12/17 인사 권한(Codex PR 리뷰 반복 지적): 첨부·자료실 사본이 인사 자료에서 왔는지 한 곳에서 판정
-- 사본이 생기는 길(고친 판·PDF 로 바꾸기·같은 파일을 다른 업무에 다시 붙이기·자료실 등록·편집 문서)을 모두 따라감.
-- 원본 인사 자료를 지워도(휴지통) 사본은 계속 인사 자료로 봄.
create index if not exists attachments_storage_key on attachments (storage_key) where storage_key is not null;
create index if not exists attachments_doc_id on attachments (doc_id) where doc_id is not null;
create index if not exists attachment_versions_storage_key on attachment_versions (storage_key);
create index if not exists library_files_tenant_storage_key on library_files (tenant, storage_key);

-- 첨부 p_id 와 이어진 첨부들(PDF 원본·같은 파일·지난 판과 같은 파일, 6단계까지)의 파일 중 하나라도 인사 자료면 true
create or replace function attach_from_hr(p_tenant text, p_id uuid) returns boolean language sql stable as $$
  with recursive g(id, depth) as (
    select p_id, 0
    union
    select n.id, g.depth + 1
    from g join attachments c on c.id = g.id
      join attachments n on n.id = c.pdf_of
        or (c.storage_key is not null and n.storage_key = c.storage_key)
        or n.storage_key in (select v.storage_key from attachment_versions v where v.attachment_id = c.id)
    where g.depth < 6
  ),
  k as (select storage_key from attachments where id in (select id from g) and storage_key is not null
    union select storage_key from attachment_versions where attachment_id in (select id from g))
  select exists (select 1 from library_files hf where hf.tenant = p_tenant and hf.source <> 'task_attach'
    and (hf.source = 'contract' or hf.folder = '인사' or hf.folder like '인사/%')
    and hf.storage_key in (select storage_key from k))
$$;

-- 자료실 행이 인사 첨부에서 만든 것인가: 편집 문서(attachments.doc_id) · 자료실에 등록한 첨부 사본(같은 파일)
create or replace function lib_from_hr_attach(p_tenant text, p_lib uuid, p_source text, p_key text) returns boolean language sql stable as $$
  select coalesce(p_source in ('doc', 'task_attach'), false) and exists (select 1 from attachments xa
    where (xa.doc_id = p_lib or (p_source = 'task_attach' and p_key is not null and xa.storage_key = p_key))
      and attach_from_hr(p_tenant, xa.id))
$$;
