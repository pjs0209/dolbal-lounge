create extension if not exists pg_cron;
create extension if not exists pg_net;
create schema dolbat_kakao;
revoke all on schema dolbat_kakao from public, anon, authenticated, service_role;
create table dolbat_kakao.connection (
  singleton boolean primary key default true check(singleton),
  setup_hash text, setup_until timestamptz, state_hash text, state_until timestamptz,
  refresh_secret uuid references vault.secrets(id)
);
insert into dolbat_kakao.connection(singleton) values(true);
create table dolbat_kakao.delivery (
  day date primary key, status text not null, queued_at timestamptz not null default now()
);
-- The exchange is restricted to the server role. User-facing clients have no grants.
create function public.dolbat_kakao_bridge(op text, proof text default '', val text default '')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  c dolbat_kakao.connection%rowtype; today date := (now() at time zone 'Asia/Seoul')::date;
  secret_value text; n integer;
begin
  select * into strict c from dolbat_kakao.connection where singleton for update;
  if op='begin' then
    if c.setup_until is null or c.setup_until<now() or c.setup_hash is distinct from encode(extensions.digest(proof,'sha256'),'hex') or length(val)<>64 then return null; end if;
    update dolbat_kakao.connection set state_hash=val,state_until=now()+interval '20 minutes' where singleton;
    return 'true'::jsonb;
  elsif op='check_state' or op='connect' then
    if c.state_until is null or c.state_until<now() or c.state_hash is distinct from encode(extensions.digest(proof,'sha256'),'hex') then return null; end if;
    if op='connect' then
      if nullif(val,'') is null then return null; end if;
      if c.refresh_secret is null then
        c.refresh_secret:=vault.create_secret(val,'dolbat_kakao_refresh');
      else
        perform vault.update_secret(c.refresh_secret,val);
      end if;
      update dolbat_kakao.connection set refresh_secret=c.refresh_secret,state_hash=null,state_until=null,setup_hash=null,setup_until=null where singleton;
    end if;
    return 'true'::jsonb;
  end if;
  select decrypted_secret into secret_value from vault.decrypted_secrets where name='dolbat_kakao_dispatch';
  if secret_value is null or proof is distinct from secret_value or c.refresh_secret is null then return null; end if;
  if op='claim' then
    insert into dolbat_kakao.delivery(day,status) values(today,'sending') on conflict do nothing;
    if not found then return null; end if;
    select count(*) into n from public.dolbat_profiles where approved is false;
    select decrypted_secret into secret_value from vault.decrypted_secrets where id=c.refresh_secret;
    return jsonb_build_object('count',n,'refresh',secret_value,'day',today);
  elsif op='rotate' and nullif(val,'') is not null then
    perform vault.update_secret(c.refresh_secret,val);
  elsif op='finish' and val in ('sent','token_error','send_error','delivery_unknown') then
    update dolbat_kakao.delivery set status=val where day=today and status='sending';
  else return null;
  end if;
  return 'true'::jsonb;
end $$;
revoke all on function public.dolbat_kakao_bridge(text,text,text) from public,anon,authenticated;
grant execute on function public.dolbat_kakao_bridge(text,text,text) to service_role;
do $$begin perform vault.create_secret(encode(extensions.gen_random_bytes(32),'hex'),'dolbat_kakao_dispatch');end$$;
create function dolbat_kakao.dispatch() returns void language plpgsql security invoker set search_path='' as $$
declare bearer text;
begin
  if not exists(select 1 from dolbat_kakao.connection where refresh_secret is not null) then return;end if;
  select decrypted_secret into strict bearer from vault.decrypted_secrets where name='dolbat_kakao_dispatch';
  perform net.http_post(url:='https://wpguhpvljckqoammlyvj.supabase.co/functions/v1/dolbat-kakao/send',
    headers:=jsonb_build_object('Content-Type','application/json','X-Dolbat-Dispatch',bearer),body:='{}'::jsonb,timeout_milliseconds:=30000);
end $$;
revoke all on function dolbat_kakao.dispatch() from public,anon,authenticated,service_role;
select cron.schedule('dolbat-kakao-pending-kst','0 23 * * *','select dolbat_kakao.dispatch()');
