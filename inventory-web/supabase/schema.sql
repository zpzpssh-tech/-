-- 올투게더나우 재고관리 — 데이터베이스(Supabase) 표 만들기
-- Vercel에서 Supabase를 연결해 두면 배포할 때 자동으로 실행됩니다 (직접 붙여넣을 필요 없음).
-- 지금 구글 시트의 탭 하나 = 여기 표(table) 하나입니다.

-- 1) 들어올 수 있는 사람 (대표님·직원 이메일). owner = 모든 권한, staff = 기록 가능, viewer = 보기만
create table if not exists allowed_users (
  email text primary key,
  role  text not null default 'staff' check (role in ('owner', 'staff', 'viewer')),
  added_at timestamptz not null default now()
);

-- 2) 상품(SKU)  ← 시트 'SKU' 탭
create table if not exists skus (
  code       text primary key check (code ~ '^[A-Z0-9][A-Z0-9_.-]{0,39}$'),
  name       text not null,
  part       text not null default '',
  option     text not null default '',
  safety     integer not null default 100,
  lead       integer not null default 50,
  active     boolean not null default true,
  retail     numeric not null default 0,
  wholesale  numeric not null default 0,
  cost       numeric not null default 0,      -- 화면에서는 숨김 (보관만)
  cost_usd   numeric not null default 0,
  updated_at timestamptz not null default now()
);

-- 3) 거래처  ← '거래처' 탭
create table if not exists partners (
  name  text primary key,
  basis text not null default '직접입력',
  memo  text not null default '',
  updated_at timestamptz not null default now()
);

-- 4) 입출고 기록  ← '기록' 탭 (재고 숫자는 모두 이 기록을 더해서 계산)
create table if not exists moves (
  id          text primary key default substr(md5(random()::text || clock_timestamp()::text), 1, 13),
  date        date not null,
  type        text not null,          -- inbound, order, ship, nsale, rocket, b2b, return, loss, adjust, fassto_out, fassto_in
  loc         text not null,          -- hq(본사창고), fassto(파스토), pending(입고예정)
  sku         text not null,
  qty         numeric not null,
  memo        text not null default '',
  batch       text not null default '',
  batch_label text not null default '',
  partner     text not null default '',
  price       numeric not null default 0,
  usd         numeric not null default 0,
  fx          numeric not null default 0,
  at          timestamptz not null default now(),
  by          text not null default ''
);
create index if not exists moves_sku_idx on moves (sku);
create index if not exists moves_date_idx on moves (date);
create index if not exists moves_batch_idx on moves (batch);

-- 5) 주문서 연결표 · 매칭 규칙  ← '연결표', '매칭규칙' 탭
create table if not exists maps (
  id   text primary key,
  key  text not null,
  sku  text not null,
  mult numeric not null default 1,
  updated_at timestamptz not null default now()
);
create table if not exists rules (
  id   text primary key,
  name text not null default '',
  opt  text not null default '',
  sku  text not null,
  mult numeric not null default 1,
  memo text not null default '',
  updated_at timestamptz not null default now()
);

-- 6) 상품 사진 (같은 상품 묶음마다 한 장)  ← '상품사진' 탭
create table if not exists photos (
  key  text primary key,
  name text not null default '',
  data text not null,
  updated_at timestamptz not null default now()
);

-- 7) 설정 (공급자 정보, 네이버 시트 주소, 자동 출고 기록 등)  ← '설정' 탭
create table if not exists conf (
  key   text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);

-- 8) 견적서  ← '견적서' 탭
create table if not exists quotes (
  no      text primary key,
  date    date,
  to_name text not null default '',
  total   numeric not null default 0,
  supply  numeric not null default 0,
  vat     numeric not null default 0,
  body    jsonb not null default '{}'::jsonb,
  by      text not null default '',
  at      timestamptz not null default now()
);

-- 9) 이미 재고에서 뺀 주문 (두 번 빠지지 않게)  ← '처리주문' 탭
create table if not exists orders_done (
  order_key text primary key,
  day       date,
  file      text not null default '',
  at        timestamptz not null default now()
);
create index if not exists orders_done_day_idx on orders_done (day);

-- 10) 올린 엑셀 파일 기록  ← '업로드' 탭
create table if not exists uploads (
  sig   text primary key,
  file  text not null default '',
  units numeric not null default 0,
  at    timestamptz not null default now(),
  by    text not null default ''
);

-- 11) 홈 메모 (한 줄짜리)
create table if not exists memo (
  id   integer primary key default 1 check (id = 1),
  text text not null default '',
  at   timestamptz not null default now(),
  by   text not null default ''
);
insert into memo (id) values (1) on conflict do nothing;

-- 예전에 만든 표에 나중에 생긴 칸 추가 (기록 묶음: 기록을 지우면 '이미 뺀 주문'·'올린 파일' 표시도 같이 지움)
alter table orders_done add column if not exists batch text not null default '';
alter table uploads add column if not exists batch text not null default '';
create index if not exists orders_done_batch_idx on orders_done (batch);

-- ===== 로그인 없이 쓰기 (대표님 요청 12/2) =====
-- app_settings 의 open = 'on' 이면 로그인 안 한 사람도 대표(owner) 권한으로 들어옴.
-- 다시 로그인을 쓰려면 SQL Editor 에서:  update app_settings set value = 'off' where key = 'open';
create table if not exists app_settings (key text primary key, value text not null default '');
insert into app_settings (key, value) values ('open', 'on') on conflict (key) do nothing;
alter table app_settings enable row level security;
drop policy if exists read_settings on app_settings;
create policy read_settings on app_settings for select using (true);

-- ===== 권한: allowed_users 에 있는 이메일만 들어올 수 있음 (로그인 없이 쓰기가 켜져 있으면 누구나 대표) =====
create or replace function my_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select role from allowed_users where lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''))),
    (select 'owner'::text from app_settings where key = 'open' and value = 'on'));
$$;

do $$
declare t text;
begin
  foreach t in array array['skus','partners','moves','maps','rules','photos','conf','quotes','orders_done','uploads','memo'] loop
    execute format('alter table %I enable row level security', t);
    execute format('drop policy if exists read_%1$s on %1$I', t);
    execute format('drop policy if exists write_%1$s on %1$I', t);
    execute format('create policy read_%1$s on %1$I for select using (my_role() is not null)', t);
    execute format('create policy write_%1$s on %1$I for all using (my_role() in (''owner'',''staff'')) with check (my_role() in (''owner'',''staff''))', t);
  end loop;
end $$;
-- 로그인한 사람(authenticated)이 표를 쓸 수 있게 권한을 줌 (실제로 누가 볼 수 있는지는 위의 RLS 규칙이 정함).
-- Supabase 새 프로젝트에서 '새 표에 API 권한 자동 부여'를 끄고 만들었어도 동작하도록 직접 줌
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to anon, authenticated;   -- anon = 로그인 안 한 사람 (로그인 없이 쓰기용, 실제 허용은 RLS 규칙이 my_role() 로 정함)
alter table allowed_users enable row level security;
drop policy if exists read_allowed on allowed_users;
create policy read_allowed on allowed_users for select using (my_role() = 'owner' or lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')));
drop policy if exists write_allowed on allowed_users;
create policy write_allowed on allowed_users for all using (my_role() = 'owner') with check (my_role() = 'owner');

-- ===== 처음 로그인한 사람을 대표(owner)로: 아직 아무도 등록돼 있지 않을 때만 =====
create or replace function claim_owner() returns text
language plpgsql security definer set search_path = public as $$
declare e text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if e = '' then return null; end if;
  if not exists (select 1 from allowed_users) then insert into allowed_users (email, role) values (e, 'owner'); end if;
  return (select role from allowed_users where lower(email) = e);
end $$;

-- ===== 상품 코드 바꾸기: 기록·연결표·규칙의 코드도 한 번에 (중간에 실패하면 전부 취소) =====
create or replace function rename_sku(old_code text, new_code text) returns void
language plpgsql as $$
begin
  if my_role() not in ('owner', 'staff') then raise exception '권한이 없습니다'; end if;
  if exists (select 1 from skus where code = new_code) then raise exception '% 코드는 이미 다른 상품이 쓰고 있습니다', new_code; end if;
  update skus  set code = new_code, updated_at = now() where code = old_code;
  update moves set sku = new_code where sku = old_code;
  update maps  set sku = new_code where sku = old_code;
  update rules set sku = new_code where sku = old_code;
end $$;

-- ===== 주문서 출고/엑셀 입고: 기록·처리주문·연결표·파일 서명을 한 번에 (중간에 실패하면 전부 취소) =====
create or replace function apply_upload(p_moves jsonb, p_maps jsonb, p_orders jsonb, p_upload jsonb) returns void
language plpgsql as $$
begin
  if my_role() not in ('owner', 'staff') then raise exception '권한이 없습니다'; end if;
  insert into orders_done (order_key, day, file, batch)
    select x ->> 'no', nullif(x ->> 'day', '')::date, coalesce(x ->> 'file', ''), coalesce(x ->> 'batch', '')
    from jsonb_array_elements(coalesce(p_orders, '[]'::jsonb)) x
    where coalesce(x ->> 'no', '') <> ''
    on conflict (order_key) do update set day = excluded.day, file = excluded.file, batch = excluded.batch, at = now();
  insert into moves select * from jsonb_populate_recordset(null::moves, coalesce(p_moves, '[]'::jsonb));
  insert into maps (id, key, sku, mult)
    select x ->> 'id', x ->> 'key', x ->> 'sku', coalesce((x ->> 'mult')::numeric, 1)
    from jsonb_array_elements(coalesce(p_maps, '[]'::jsonb)) x
    on conflict (id) do update set key = excluded.key, sku = excluded.sku, mult = excluded.mult, updated_at = now();
  if p_upload is not null then
    insert into uploads (sig, file, units, by, batch)
      values (p_upload ->> 'sig', coalesce(p_upload ->> 'file', ''), coalesce((p_upload ->> 'units')::numeric, 0), coalesce(p_upload ->> 'by', ''), coalesce(p_upload ->> 'batch', ''))
      on conflict (sig) do update set units = excluded.units, at = now(), by = excluded.by, batch = excluded.batch;
  end if;
end $$;

-- ===== 기록 묶음 지우기: 기록 + 그 묶음의 '이미 뺀 주문'·'올린 파일' 표시를 한 번에 =====
create or replace function delete_batch(p_batch text) returns void
language plpgsql as $$
begin
  if my_role() not in ('owner', 'staff') then raise exception '권한이 없습니다'; end if;
  delete from moves where batch = p_batch or (batch = '' and id = p_batch);
  delete from orders_done where batch = p_batch;
  delete from uploads where batch = p_batch;
end $$;

-- 처음 설치할 때 넣어 두는 판매 채널 (나중에 화면에서 고칠 수 있음)
insert into partners (name, basis, memo) values
  ('쿠팡 로켓배송', '도매가', '쿠팡 매입(RKT)'), ('네이버 스마트스토어', '소매가', ''), ('쿠팡 올투게더나우', '소매가', 'CPG')
on conflict do nothing;

-- 대표님 등록: 따로 할 필요 없음. 프로그램에 처음 로그인한 이메일이 자동으로 대표(owner)가 됩니다.
-- (Vercel 환경 변수 OWNER_EMAIL 을 넣어 두면 그 이메일만 대표가 됩니다)

-- 함수 실행 권한 (로그인한 사람만)
grant execute on function my_role(), claim_owner(), rename_sku(text, text), apply_upload(jsonb, jsonb, jsonb, jsonb), delete_batch(text) to anon, authenticated;
