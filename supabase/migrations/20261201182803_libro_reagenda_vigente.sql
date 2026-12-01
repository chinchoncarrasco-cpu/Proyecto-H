begin;

alter table private.haiku_libro_resoluciones
  drop constraint haiku_libro_resoluciones_campo_check,
  add constraint haiku_libro_resoluciones_campo_check check (campo in ('ocupacion','reagenda'));

create unique index if not exists haiku_libro_reagenda_por_usuario
  on private.haiku_libro_resoluciones(usuario_id,clave) where campo = 'reagenda';

create or replace function public.haiku_libro_confirmar_reagenda_v1(p_identidad jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $fn$
declare
  usuario uuid := auth.uid();
  clave_reagenda text;
  resultado jsonb;
begin
  if usuario is null or private.haiku_tiene_permiso('reservas.crear') is not true then
    raise exception 'Sin permiso para guardar la vigencia del Libro' using errcode = '42501';
  end if;
  if jsonb_typeof(p_identidad) is distinct from 'object'
    or (p_identidad - array['tipo','estadia_id','reserva_id','cabana','ingreso','salida','huella']) <> '{}'::jsonb
    or p_identidad ->> 'tipo' is distinct from 'reagenda'
    or coalesce(p_identidad ->> 'huella','') !~ '^[a-f0-9]{64}$'
    or jsonb_typeof(p_identidad -> 'cabana') is distinct from 'number'
    or coalesce(p_identidad ->> 'cabana','') !~ '^[1-9][0-9]{0,3}$'
    or coalesce(p_identidad ->> 'estadia_id','') !~ '^[a-f0-9-]{36}$'
    or coalesce(p_identidad ->> 'reserva_id','') !~ '^[a-f0-9-]{36}$'
    or coalesce(p_identidad ->> 'ingreso','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
    or coalesce(p_identidad ->> 'salida','') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
    raise exception 'Evidencia de vigencia inválida' using errcode = '22023';
  end if;

  if not exists (
    select 1 from public.reserva_estadias e
    join public.reservas r on r.id = e.reserva_id
    join public.cabanas c on c.id = e.cabana_id
    where e.id = (p_identidad ->> 'estadia_id')::uuid
      and r.id = (p_identidad ->> 'reserva_id')::uuid
      and c.numero::integer = (p_identidad ->> 'cabana')::integer
      and e.fecha_ingreso = (p_identidad ->> 'ingreso')::date
      and e.fecha_salida = (p_identidad ->> 'salida')::date
      and r.estado_reserva::text in ('pendiente','confirmada','hospedada','checked_out')
      and e.estado_estadia::text not in ('cancelada','no_show')
  ) then
    raise exception 'Cambió la reserva de Proyecto H. Vuelve a comparar' using errcode = 'HLC01';
  end if;

  -- Una confirmación sólo registra la vigencia del par de evidencias para este usuario.
  clave_reagenda := md5(p_identidad::text);
  insert into private.haiku_libro_resoluciones(id,usuario_id,clave,identidad,campo,valor_original,valor_confirmado)
    values (gen_random_uuid(),usuario,clave_reagenda,p_identidad,'reagenda','{"vigente":null}','{"vigente":true}')
    on conflict (usuario_id,clave) where campo = 'reagenda' do nothing;
  select to_jsonb(r) into resultado from private.haiku_libro_resoluciones r
    where r.usuario_id = usuario and r.clave = clave_reagenda and r.campo = 'reagenda' and r.identidad = p_identidad;
  return resultado;
end;
$fn$;

revoke all on function public.haiku_libro_confirmar_reagenda_v1(jsonb) from public, anon, authenticated;
grant execute on function public.haiku_libro_confirmar_reagenda_v1(jsonb) to authenticated;

commit;
