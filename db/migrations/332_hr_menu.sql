-- 대표 12/17 "인사에 접근 가능한 권한을 부여할 수 있는 체계": 메뉴 권한에 '인사'(hr) 줄을 새로 둠(추가형만)
--  · 보기 = 근로계약·인사 전용 계약·전자계약(보낸 계약서·직원 입사 서류)·자료실 '인사' 폴더와 전자계약 완료본 열람
--  · 쓰기 = 전자계약 작성·보내기, 근로 계약 등록, '인사 권한자만 보기' 켜고 끄기
--  · 지금까지는 '사용자 관리' 권한이 이 일을 겸했으므로, 바뀌는 사람이 없게 그 설정(사람별·역할별·권한 묶음)을 그대로 복사해 시작
--  · 대표는 늘 전부(코드). 권한 화면(사용자 관리 → 권한)에서 사람·역할·팀 묶음별로 따로 줄 수 있음
-- 되돌릴 때: delete from menu_user_perms where menu = 'hr'; delete from menu_role_perms_t where menu = 'hr'; update perm_bundles set levels = levels - 'hr';
insert into menu_user_perms (menu, user_id, level, updated_by, updated_at)
  select 'hr', user_id, level, updated_by, now() from menu_user_perms where menu = 'admin_users' and level in ('none', 'view', 'edit')
  on conflict (menu, user_id) do nothing;
insert into menu_role_perms_t (tenant, menu, role, level, updated_by, updated_at)
  select tenant, 'hr', role, level, updated_by, now() from menu_role_perms_t where menu = 'admin_users' and level in ('none', 'view', 'edit')
  on conflict (tenant, menu, role) do nothing;
update perm_bundles set levels = levels || jsonb_build_object('hr', levels->'admin_users')
  where levels ? 'admin_users' and not levels ? 'hr' and levels->>'admin_users' in ('none', 'view', 'edit');

-- 전자계약에서 옮겨 온 계약 중 PDF 로 올린 것(기타)은 제목으로 다시 분류(운영 12/17: '근로계약서_…' 2건이 기타로 들어옴 — 인사 전용이라 노출은 없었음)
update agreements set kind = 'employment' where contract_id is not null and kind = 'other' and title ~ '근로|고용';
update agreements set kind = 'nda' where contract_id is not null and kind = 'other' and title ~ '비밀유지';
