begin;
create schema dolbal_internal;
revoke all on schema dolbal_internal from public, anon, authenticated;
grant usage on schema dolbal_internal to authenticated;
create type public.dolbal_field as enum ('기획·PM','디자인','개발·데이터','기계·로봇','취업·진로','기타','기계설계·해석','전자회로·전력','임베디드·제어','자소서','면접','대회','포트폴리오');
create table public.dolbat_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (length(btrim(nickname)) between 1 and 20),
  member_name text not null check (length(btrim(member_name)) between 1 and 32),
  department text check (department ~ '[^[:space:]]'),
  role text not null check (role in ('재학생','졸업생')),
  field public.dolbal_field,
  bio text not null default '' check (length(bio)<=160),
  listed boolean not null default false,
  approved boolean not null default false,
  name_searchable boolean not null default false constraint dolbat_no_name_search check (not name_searchable),
  directory_name text generated always as (case when approved and listed and name_searchable then member_name end) stored
);
create function dolbal_internal.member_ok() returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.dolbat_profiles where id=(select auth.uid()) and approved)
$$;
revoke all on function dolbal_internal.member_ok() from public, anon, authenticated;
grant execute on function dolbal_internal.member_ok() to authenticated;
create domain public.dolbal_photo as text check (
  value is null or (octet_length(value) between 35 and 650000 and value ~ '^data:image/jpeg;base64,/9j/[A-Za-z0-9+/]*={0,2}$')
);
create table public.dolbat_questions (
  id uuid primary key default gen_random_uuid(),
  author uuid not null references public.dolbat_profiles(id) on delete cascade,
  target uuid references public.dolbat_profiles(id) on delete set null,
  field public.dolbal_field,
  title text not null check (length(btrim(title)) between 2 and 120),
  body text not null check (length(btrim(body)) between 1 and 5000),
  photo public.dolbal_photo,
  author_name text,
  author_department text,
  author_class text,
  constraint dolbal_questions_author_signature check (
      author_name is not null and length(btrim(author_name)) between 1 and 32 and author_name ~ '[^[:space:]]' and
      author_department is not null and author_department ~ '[^[:space:]]' and
      author_class is not null and author_class ~ '^[0-9]{2}$'
  ),
  created_at timestamptz not null default now()
);
create table public.dolbat_answers (
  id uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.dolbat_questions(id) on delete cascade,
  author uuid not null references public.dolbat_profiles(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 5000),
  photo public.dolbal_photo,
  author_name text,
  author_department text,
  author_class text,
  constraint dolbal_answers_author_signature check (
      author_name is not null and length(btrim(author_name)) between 1 and 32 and author_name ~ '[^[:space:]]' and
      author_department is not null and author_department ~ '[^[:space:]]' and
      author_class is not null and author_class ~ '^[0-9]{2}$'
  ),
  created_at timestamptz not null default now()
);
create index dolbal_questions_author on public.dolbat_questions(author);
create index dolbal_questions_target on public.dolbat_questions(target);
create index dolbal_answers_question on public.dolbat_answers(question_id,id);
create index dolbal_answers_author on public.dolbat_answers(author);
alter table public.dolbat_profiles enable row level security;
alter table public.dolbat_questions enable row level security;
alter table public.dolbat_answers enable row level security;
revoke all on public.dolbat_profiles, public.dolbat_questions, public.dolbat_answers from public, anon, authenticated;
grant select (id,nickname,role,department,field,bio,listed,approved), insert (id,nickname,member_name,role,department,field,bio,listed) on public.dolbat_profiles to authenticated;
grant select, insert (id,author,target,author_name,author_department,author_class,field,title,body,photo) on public.dolbat_questions to authenticated;
grant select, insert (id,author,question_id,author_name,author_department,author_class,body,photo) on public.dolbat_answers to authenticated;
create policy dolbal_profiles_read on public.dolbat_profiles for select to authenticated
using (id=(select auth.uid()) or (approved and (select dolbal_internal.member_ok())));
create policy dolbal_profiles_request on public.dolbat_profiles for insert to authenticated
with check (id=(select auth.uid()) and not approved);
create policy dolbal_questions_read on public.dolbat_questions for select to authenticated
using ((select dolbal_internal.member_ok()));
create policy dolbal_questions_write on public.dolbat_questions for insert to authenticated
with check (author=(select auth.uid()) and (select dolbal_internal.member_ok()) and
  (target is null or exists(select 1 from public.dolbat_profiles p where p.id=target and p.approved and p.listed)));
create policy dolbal_answers_read on public.dolbat_answers for select to authenticated
using ((select dolbal_internal.member_ok()));
create policy dolbal_answers_write on public.dolbat_answers for insert to authenticated
with check (author=(select auth.uid()) and (select dolbal_internal.member_ok()));
create table dolbal_internal.signup_window (
  bucket timestamptz primary key,
  attempts int not null
);
revoke all on dolbal_internal.signup_window from public, anon, authenticated;
alter table dolbal_internal.signup_window enable row level security;
grant usage on schema dolbal_internal to service_role;
grant select,insert,update,delete on dolbal_internal.signup_window to service_role;
create function public.dolbal_allow_signup() returns boolean
language plpgsql security invoker set search_path='' as $$
declare current_hour timestamptz := date_trunc('hour',now()); accepted integer;
begin
  delete from dolbal_internal.signup_window where bucket < current_hour;
  insert into dolbal_internal.signup_window as s (bucket,attempts) values(current_hour,1)
    on conflict(bucket) do update set attempts=s.attempts+1 where s.attempts<40 returning attempts into accepted;
  return accepted is not null;
end;
$$;
revoke all on function public.dolbal_allow_signup() from public, anon, authenticated;
grant execute on function public.dolbal_allow_signup() to service_role;
create table public.dolbat_employment (
  profile_id uuid primary key references public.dolbat_profiles(id) on delete cascade,
  company text not null default '' check (length(company) <= 160),
  industry text not null default '' check (length(industry) <= 160)
);
alter table public.dolbat_employment enable row level security;
revoke all on public.dolbat_employment from public, anon, authenticated;
grant select, insert (profile_id, company, industry), update (company, industry)
  on public.dolbat_employment to authenticated;

create policy dolbal_employment_read on public.dolbat_employment for select to authenticated
using (profile_id = (select auth.uid()) or (
  (select dolbal_internal.member_ok()) and exists (
    select 1 from public.dolbat_profiles p where p.id = profile_id
      and p.role = '졸업생' and p.approved and p.listed
  )
));
create policy dolbal_employment_insert on public.dolbat_employment for insert to authenticated
with check (profile_id = (select auth.uid()) and exists (
  select 1 from public.dolbat_profiles p where p.id = profile_id and p.role = '졸업생'
));
create policy dolbal_employment_update on public.dolbat_employment for update to authenticated
using (profile_id = (select auth.uid()))
with check (profile_id = (select auth.uid()) and exists (
  select 1 from public.dolbat_profiles p where p.id = profile_id and p.role = '졸업생'
));

grant select (name_searchable,directory_name) on public.dolbat_profiles to authenticated;
grant update (listed) on public.dolbat_profiles to authenticated;
create policy dolbal_grad_visibility on public.dolbat_profiles for update to authenticated
using (id = (select auth.uid()) and role = '졸업생')
with check (id = (select auth.uid()) and role = '졸업생');

create function public.dolbal_save_employment(p_company text, p_industry text, p_listed boolean)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  update public.dolbat_profiles set listed = p_listed where id = auth.uid() and role = '졸업생';
  if not found then raise exception 'Graduate profile required' using errcode = '42501'; end if;
  insert into public.dolbat_employment(profile_id, company, industry)
  values (auth.uid(), btrim(coalesce(p_company,'')), btrim(coalesce(p_industry,'')))
  on conflict (profile_id) do update set company = excluded.company, industry = excluded.industry;
end;
$$;
CREATE OR REPLACE FUNCTION public.dolbal_join_member(p_nickname text, p_member_name text, p_role text, p_department text, p_bio text, p_company text, p_industry text, p_listed boolean, p_name_searchable boolean DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if p_role = '졸업생' and (
    coalesce(p_company,'') !~ '[^[:space:]]' or coalesce(p_industry,'') !~ '[^[:space:]]'
  ) then
    raise exception 'Company and industry are required for graduate registration' using errcode = '23514';
  end if;
  insert into public.dolbat_profiles(id,nickname,member_name,role,department,bio,listed)
  values (auth.uid(),p_nickname,p_member_name,p_role,p_department,p_bio,coalesce(p_listed,false));
  if p_role = '졸업생' then
    perform public.dolbal_save_employment(p_company,p_industry,p_listed);
  end if;
end;
$function$
;
revoke all on function public.dolbal_save_employment(text,text,boolean),
  public.dolbal_join_member(text,text,text,text,text,text,text,boolean,boolean) from public, anon, authenticated;
grant execute on function public.dolbal_save_employment(text,text,boolean),
  public.dolbal_join_member(text,text,text,text,text,text,text,boolean,boolean) to authenticated;

-- Joining members receive only distinct industry labels from approved graduates.
create function dolbal_internal.industry_options() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(labels.label order by labels.label), array[]::text[])
  from (
    select min(btrim(e.industry)) as label
    from public.dolbat_employment e join public.dolbat_profiles p on p.id = e.profile_id
    where (select auth.uid()) is not null and p.approved and p.role = '졸업생'
      and e.industry ~ '[^[:space:]]'
    group by lower(regexp_replace(btrim(e.industry), '[[:space:]]+', ' ', 'g'))
  ) labels;
$$;
revoke all on function dolbal_internal.industry_options() from public, anon, authenticated;
grant execute on function dolbal_internal.industry_options() to authenticated;
create function public.dolbal_industry_options() returns text[]
language sql stable security invoker set search_path = '' as $$
  select dolbal_internal.industry_options();
$$;
revoke all on function public.dolbal_industry_options() from public, anon, authenticated;
grant execute on function public.dolbal_industry_options() to authenticated;

alter table public.dolbat_questions
  add column attachment_path text,
  add column attachment_name text,
  add constraint dolbal_question_attachment check (
    (attachment_path is null and attachment_name is null) or
    (attachment_path is not null and attachment_name is not null
      and length(attachment_name) between 1 and 255
      and attachment_path ~ ('^' || author::text || '/questions/' || id::text || '/[0-9a-f-]{36}$'))
  );
alter table public.dolbat_answers
  add column attachment_path text,
  add column attachment_name text,
  add constraint dolbal_answer_attachment check (
    (attachment_path is null and attachment_name is null) or
    (attachment_path is not null and attachment_name is not null
      and length(attachment_name) between 1 and 255
      and attachment_path ~ ('^' || author::text || '/answers/' || id::text || '/[0-9a-f-]{36}$'))
  );
grant insert (attachment_path, attachment_name) on public.dolbat_questions, public.dolbat_answers to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('dolbat-attachments', 'dolbat-attachments', false, 12582912);

create policy dolbat_attachment_upload on storage.objects for insert to authenticated
with check (
  bucket_id = 'dolbat-attachments'
  and (select dolbal_internal.member_ok())
  and name ~ ('^' || (select auth.uid())::text || '/(questions|answers)/[0-9a-f-]{36}/[0-9a-f-]{36}$')
);
create policy dolbat_attachment_read on storage.objects for select to authenticated
using (
  bucket_id = 'dolbat-attachments' and (select dolbal_internal.member_ok()) and (
    (storage.foldername(name))[1] = (select auth.uid())::text
    or exists (select 1 from public.dolbat_questions q where q.attachment_path = objects.name)
    or exists (select 1 from public.dolbat_answers a where a.attachment_path = objects.name)
  )
);
create policy dolbat_attachment_discard on storage.objects for delete to authenticated
using (
  bucket_id = 'dolbat-attachments' and (select dolbal_internal.member_ok())
  and (storage.foldername(name))[1] = (select auth.uid())::text
  and not exists (select 1 from public.dolbat_questions q where q.attachment_path = objects.name)
  and not exists (select 1 from public.dolbat_answers a where a.attachment_path = objects.name)
);

create index dolbal_questions_attachment_path on public.dolbat_questions(attachment_path) where attachment_path is not null;
create index dolbal_answers_attachment_path on public.dolbat_answers(attachment_path) where attachment_path is not null;

alter table public.dolbat_questions add column deleted_at timestamptz;

create policy dolbal_questions_visible on public.dolbat_questions as restrictive for select to authenticated
using (deleted_at is null);
create policy dolbal_answers_parent_visible on public.dolbat_answers as restrictive for select to authenticated
using (exists (select 1 from public.dolbat_questions q where q.id = question_id));
create policy dolbal_answers_parent_open on public.dolbat_answers as restrictive for insert to authenticated
with check (exists (select 1 from public.dolbat_questions q where q.id = question_id));

create function dolbal_internal.delete_own_question(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not dolbal_internal.member_ok() then return false; end if;
  update public.dolbat_questions
  set deleted_at = now()
  where id = p_id and author = (select auth.uid()) and deleted_at is null;
  if found then return true; end if;
  return exists (select 1 from public.dolbat_questions
    where id = p_id and author = (select auth.uid()) and deleted_at is not null);
end;
$$;
revoke all on function dolbal_internal.delete_own_question(uuid) from public, anon, authenticated;
grant execute on function dolbal_internal.delete_own_question(uuid) to authenticated;

create function public.dolbal_delete_own_question(p_id uuid) returns boolean
language sql security invoker set search_path = '' as $$
  select dolbal_internal.delete_own_question(p_id);
$$;
revoke all on function public.dolbal_delete_own_question(uuid) from public, anon, authenticated;
grant execute on function public.dolbal_delete_own_question(uuid) to authenticated;

-- Uploads may be read and cleaned up by their owner before a post is saved.
-- Consult links without RLS here so a deleted question's files are never treated as staged uploads.
create function dolbal_internal.owns_staged_attachment(p_path text) returns boolean
language sql stable security definer set search_path = '' as $$
  select split_part(p_path, '/', 1) = (select auth.uid())::text
    and dolbal_internal.member_ok()
    and not exists (select 1 from public.dolbat_questions q where q.attachment_path = p_path)
    and not exists (select 1 from public.dolbat_answers a where a.attachment_path = p_path);
$$;
revoke all on function dolbal_internal.owns_staged_attachment(text) from public, anon, authenticated;
grant execute on function dolbal_internal.owns_staged_attachment(text) to authenticated;

alter policy dolbat_attachment_read on storage.objects using (
  bucket_id = 'dolbat-attachments' and (select dolbal_internal.member_ok()) and (
    exists (select 1 from public.dolbat_questions q where q.attachment_path = objects.name)
    or exists (select 1 from public.dolbat_answers a where a.attachment_path = objects.name)
    or dolbal_internal.owns_staged_attachment(name)
  )
);
alter policy dolbat_attachment_discard on storage.objects using (
  bucket_id = 'dolbat-attachments' and dolbal_internal.owns_staged_attachment(name)
);

create table public.dolbat_projects (
  id uuid primary key,
  author uuid references public.dolbat_profiles(id) on delete set null default auth.uid(),
  title text not null check (char_length(title) between 1 and 100 and title ~ '[^[:space:]]'),
  repository_url text not null check (repository_url ~ '^https://github[.]com/[A-Za-z0-9-]{1,39}/[A-Za-z0-9_.-]{1,100}$'),
  description text not null check (char_length(description) between 1 and 700 and description ~ '[^[:space:]]'),
  image public.dolbal_photo,
  created_at timestamptz not null default now()
);
create unique index dolbat_projects_repo_unique on public.dolbat_projects (lower(repository_url));
create index dolbat_projects_recent on public.dolbat_projects (created_at desc, id desc);
alter table public.dolbat_projects enable row level security;
revoke all on public.dolbat_projects from public, anon, authenticated;
grant select (id,title,repository_url,description,image,created_at) on public.dolbat_projects to anon, authenticated;
grant insert (id,title,repository_url,description,image) on public.dolbat_projects to authenticated;
create policy dolbat_projects_public on public.dolbat_projects for select to anon, authenticated using (true);
create policy dolbat_projects_register on public.dolbat_projects for insert to authenticated
with check (author = (select auth.uid()) and (select dolbal_internal.member_ok()));

create table public.dolbat_trends (
  id uuid primary key,
  author uuid references public.dolbat_profiles(id) on delete set null default auth.uid(),
  title text not null check (char_length(title) between 1 and 120 and title ~ '[^[:space:]]'),
  category text not null check (category in ('논문·연구','기술 트렌드','개발 도구','기타')),
  source_url text not null check (char_length(source_url) <= 2048 and source_url ~ '^https://[^[:space:]]+$'),
  article_body text check (char_length(article_body) <= 12000),
  summary text not null check (char_length(summary) between 1 and 1500 and summary ~ '[^[:space:]]'),
  created_at timestamptz not null default now()
);
create index dolbat_trends_recent on public.dolbat_trends (created_at desc, id desc);
alter table public.dolbat_trends enable row level security;
revoke all on public.dolbat_trends from public, anon, authenticated;
grant select (id,title,category,source_url,summary,created_at,article_body) on public.dolbat_trends to anon, authenticated;
grant insert (id,title,category,source_url,summary,article_body) on public.dolbat_trends to authenticated;
create policy dolbat_trends_public on public.dolbat_trends for select to anon, authenticated using (true);
create policy dolbat_trends_publish on public.dolbat_trends for insert to authenticated
with check (author = (select auth.uid()) and (select dolbal_internal.member_ok()));

-- Keep the verification name out of directory queries, including for approved members.
create function dolbal_internal.own_member_name() returns text
language sql stable security definer set search_path = '' as $$
  select member_name from public.dolbat_profiles where id = (select auth.uid())
$$;
create function public.dolbal_own_member_name() returns text
language sql stable security invoker set search_path = '' as $$
  select dolbal_internal.own_member_name()
$$;
revoke all on function dolbal_internal.own_member_name(), public.dolbal_own_member_name() from public, anon, authenticated;
grant execute on function dolbal_internal.own_member_name(), public.dolbal_own_member_name() to authenticated;

grant update (nickname, member_name, role, department, bio) on public.dolbat_profiles to authenticated;
drop policy dolbal_grad_visibility on public.dolbat_profiles;
create policy dolbal_profile_edit_own on public.dolbat_profiles for update to authenticated
using (id = (select auth.uid())) with check (id = (select auth.uid()));

grant delete on public.dolbat_employment to authenticated;
create policy dolbal_employment_delete_own on public.dolbat_employment for delete to authenticated
using (profile_id = (select auth.uid()));

CREATE OR REPLACE FUNCTION public.dolbal_update_profile(p_nickname text, p_member_name text, p_role text, p_department text, p_bio text, p_company text, p_industry text, p_listed boolean, p_name_searchable boolean DEFAULT NULL)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  member_id uuid := auth.uid();
begin
  if coalesce(p_department, '') !~ '[^[:space:]]' then
    raise exception 'Department required' using errcode = '23514';
  end if;
  update public.dolbat_profiles
    set nickname = btrim(p_nickname), member_name = btrim(p_member_name), role = p_role,
        department = btrim(p_department), bio = btrim(coalesce(p_bio, '')),
        listed = coalesce(p_listed, false)
    where id = member_id;
  if not found then raise exception 'Profile required' using errcode = '42501'; end if;
  if p_role = '졸업생' then
    insert into public.dolbat_employment(profile_id, company, industry)
      values (member_id, btrim(coalesce(p_company, '')), btrim(coalesce(p_industry, '')))
      on conflict (profile_id) do update set company = excluded.company, industry = excluded.industry;
  else
    delete from public.dolbat_employment where profile_id = member_id;
  end if;
end;
$function$
;
revoke all on function public.dolbal_update_profile(text,text,text,text,text,text,text,boolean,boolean) from public, anon, authenticated;
grant execute on function public.dolbal_update_profile(text,text,text,text,text,text,text,boolean,boolean) to authenticated;

alter table public.dolbat_employment
  add column job_title text not null default '' check (length(job_title) <= 160);
grant select (job_title), update (job_title) on public.dolbat_employment to authenticated;

create function public.dolbal_join_member_with_job(
  p_nickname text, p_member_name text, p_role text, p_department text, p_bio text,
  p_company text, p_industry text, p_listed boolean, p_job_title text
) returns void language plpgsql security invoker set search_path = '' as $
begin
  perform public.dolbal_join_member(p_nickname, p_member_name, p_role, p_department,
    p_bio, p_company, p_industry, p_listed);
  if p_role = '졸업생' then
    update public.dolbat_employment set job_title = btrim(coalesce(p_job_title, ''))
      where profile_id = auth.uid();
    if not found then raise exception 'Graduate employment record required'; end if;
  end if;
end;
$;
revoke all on function public.dolbal_join_member_with_job(text,text,text,text,text,text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.dolbal_join_member_with_job(text,text,text,text,text,text,text,boolean,text) to authenticated;

create function public.dolbal_update_profile_with_job(
  p_nickname text, p_member_name text, p_role text, p_department text, p_bio text,
  p_company text, p_industry text, p_listed boolean, p_job_title text
) returns void language plpgsql security invoker set search_path = '' as $
begin
  perform public.dolbal_update_profile(p_nickname, p_member_name, p_role, p_department,
    p_bio, p_company, p_industry, p_listed);
  if p_role = '졸업생' then
    update public.dolbat_employment set job_title = btrim(coalesce(p_job_title, ''))
      where profile_id = auth.uid();
    if not found then raise exception 'Graduate employment record required'; end if;
  end if;
end;
$;
revoke all on function public.dolbal_update_profile_with_job(text,text,text,text,text,text,text,boolean,text) from public, anon, authenticated;
grant execute on function public.dolbal_update_profile_with_job(text,text,text,text,text,text,text,boolean,text) to authenticated;

commit;
