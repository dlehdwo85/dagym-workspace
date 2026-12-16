-- 계약 관리 2단계(대표 12/17 "전자계약은 작성·서명·기록, 계약 관리는 종류·지점·부서별로 계약들 관리"): 추가형만
--  · 계약 종류 칸(kind): customer 고객 계약 · lease 임대차 · service 용역·구매 · employment 근로 · nda 비밀유지 · other 기타
--  · 전자계약 연결(contract_id): 서명이 끝난 전자계약은 계약 관리에 한 줄로 자동 등록(코드: contracts.complete)
--  · 근로 계약과 '인사 권한자만 보기'(hr_only) 계약은 '사용자 관리' 권한이 있는 사람만 봄(코드: agreements.ts hrFrag) — 급여·개인정보
--    전자계약에서 온 계약은 모두 hr_only 로 시작(전자계약 자체가 사용자 관리 권한자만 보는 곳 — PDF 로 올린 근로계약서도 새지 않게)
-- 되돌릴 때: delete from agreements where contract_id is not null; alter table agreements drop column contract_id, drop column kind, drop column hr_only;
alter table agreements add column if not exists kind text not null default 'other';
alter table agreements add column if not exists contract_id uuid references contracts(id) on delete set null;
alter table agreements add column if not exists hr_only boolean not null default false;
create unique index if not exists agreements_contract_uq on agreements(contract_id) where contract_id is not null;
create index if not exists agreements_kind on agreements(tenant, kind) where deleted_at is null;

-- 기존 계약: 꼬리표로 첫 분류(화면에서 고칠 수 있음)
update agreements set kind = case
    when exists (select 1 from unnest(tags) x where x ~ '근로|고용') then 'employment'
    when exists (select 1 from unnest(tags) x where x ~ '임대|임차|부동산') then 'lease'
    when exists (select 1 from unnest(tags) x where x ~ '위탁|운영|고객|매출') then 'customer'
    when exists (select 1 from unnest(tags) x where x ~ '용역|구매|렌탈|보험|유지보수|공급') then 'service'
    when exists (select 1 from unnest(tags) x where x ~ '비밀') then 'nda'
    else 'other' end
  where kind = 'other';

-- 이미 서명이 끝난 전자계약을 계약 관리에 한 줄씩 옮김. 알림 폭탄 없게: 검토 업무 끔 · 기간이 지난 것은 종료로 ·
--  notified._seed = 옮긴 날 — 그날 이미 닿아 있던 알림 단계는 보내지 않고 다음 단계부터(코드: agreementTick)
do $$
declare c record; d1 date; d2 date; aid uuid; unit uuid;
begin
  for c in select * from contracts where status = 'completed' and not exists (select 1 from agreements a where a.contract_id = contracts.id) loop
    begin d1 := (c.data->>'start_date')::date; exception when others then d1 := null; end;
    begin d2 := (c.data->>'end_date')::date; exception when others then d2 := null; end;
    if d1 is not null and d2 is not null and d2 < d1 then d2 := null; end if;
    unit := null;
    select m.org_unit_id into unit from memberships m join org_units o on o.id = m.org_unit_id where m.user_id = c.user_id and o.tenant = c.tenant limit 1;
    insert into agreements (tenant, title, counterparty, kind, contract_id, hr_only, notified, owner_id, org_unit_id, tags, start_date, end_date, notify_user_ids, review_task, status, ended_at, ended_reason, created_by, created_at)
    values (c.tenant, c.title,
      coalesce((select s.name from contract_signers s where s.contract_id = c.id and s.role <> 'company' order by s.ord limit 1), ''),
      case c.kind when 'employment' then 'employment' when 'nda' then 'nda' else 'other' end,
      c.id, true, jsonb_build_object('_seed', to_char(current_date, 'YYYY-MM-DD')), c.created_by, unit, array['전자계약'], d1, d2,
      case when c.created_by is null then '{}'::uuid[] else array[c.created_by] end, false,
      case when d2 is not null and d2 < current_date then 'ended' else 'active' end,
      case when d2 is not null and d2 < current_date then now() end,
      case when d2 is not null and d2 < current_date then '기간 끝남(전자계약에서 옮김)' end,
      c.created_by, coalesce(c.completed_at, now()))
    returning id into aid;
    -- 완료본 PDF: 자료실 완료본과 같은 저장 위치를 가리킴(계약 관리에서 파일을 빼도 저장본은 지우지 않음)
    insert into agreement_files (tenant, agreement_id, storage_key, file_name, mime_type, size_bytes, upload_status, by_user, created_at)
    select c.tenant, aid, f.storage_key, f.file_name, 'application/pdf', coalesce(f.size_bytes, 0), 'ready', c.created_by, coalesce(c.completed_at, now())
      from library_files f where f.id = c.file_id and f.tenant = c.tenant and f.storage_key is not null;
  end loop;
end $$;
