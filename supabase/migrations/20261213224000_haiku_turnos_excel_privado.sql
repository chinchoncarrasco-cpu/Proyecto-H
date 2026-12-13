create table public.haiku_turnos_excel (
 propietario uuid primary key references auth.users(id),
 original text not null,
 cambios jsonb not null default '{}'::jsonb check(jsonb_typeof(cambios)='object'),
 revision int not null default 0 check (revision>=0)
);
alter table public.haiku_turnos_excel enable row level security;
revoke all on public.haiku_turnos_excel from public, anon, authenticated;
grant select, update(cambios,revision) on public.haiku_turnos_excel to authenticated;
create policy copia_propia on public.haiku_turnos_excel for select to authenticated using ((select auth.uid())=propietario);
create policy guardar_propia on public.haiku_turnos_excel for update to authenticated using ((select auth.uid())=propietario) with check ((select auth.uid())=propietario);