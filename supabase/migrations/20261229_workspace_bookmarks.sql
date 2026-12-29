-- Guarda espacios compartidos por usuario sin exponer los favoritos de otros usuarios.
create table public.workspace_bookmarks (
  user_id uuid not null references auth.users(id) on delete cascade,
  workspace_id uuid not null references public.workspaces(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, workspace_id)
);

alter table public.workspace_bookmarks enable row level security;

grant select, insert, update, delete on public.workspace_bookmarks to authenticated;

create policy "Users can view their own workspace bookmarks"
  on public.workspace_bookmarks
  for select
  to authenticated
  using (user_id = (select auth.uid()));

create policy "Users can bookmark workspaces they belong to"
  on public.workspace_bookmarks
  for insert
  to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.workspace_members as member
      where member.workspace_id = workspace_bookmarks.workspace_id
        and member.user_id = (select auth.uid())
    )
  );

create policy "Users can update their own workspace bookmarks"
  on public.workspace_bookmarks
  for update
  to authenticated
  using (user_id = (select auth.uid()))
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1
      from public.workspace_members as member
      where member.workspace_id = workspace_bookmarks.workspace_id
        and member.user_id = (select auth.uid())
    )
  );

create policy "Users can delete their own workspace bookmarks"
  on public.workspace_bookmarks
  for delete
  to authenticated
  using (user_id = (select auth.uid()));
