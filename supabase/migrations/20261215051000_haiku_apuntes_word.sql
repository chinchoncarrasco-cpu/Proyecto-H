create table public.haiku_apuntes_word (
    id uuid primary key,
    propietario uuid not null default auth.uid() references auth.users(id) on delete cascade,
    titulo text not null check(char_length(titulo) between 1 and 140),
    contenido text not null default '' check(octet_length(contenido)<=1048576),
    revision uuid not null default gen_random_uuid(),
    actualizado timestamptz not null default now()
);
create index haiku_apuntes_word_cuenta on public.haiku_apuntes_word(propietario, actualizado desc);
alter table public.haiku_apuntes_word enable row level security;
revoke all on public.haiku_apuntes_word from public, anon, authenticated;
grant select, insert, delete, update(titulo, contenido, revision, actualizado) on public.haiku_apuntes_word to authenticated;
create policy apuntes_propios on public.haiku_apuntes_word for all to authenticated
using ((select auth.uid()) = propietario) with check ((select auth.uid()) = propietario);
notify pgrst, 'reload schema';
