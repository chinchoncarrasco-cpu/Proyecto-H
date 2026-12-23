-- Memoria informativa por cuenta. No modifica reservas ni autoriza transiciones.
-- Solo las dos últimas emisiones del día de Chile. Una clave opaca por reserva
-- y una huella para buscar al titular en la copia local. Nunca se recibe el PDF.
create table private.haiku_libro_novedades_pdf_v1 (
  cuenta uuid primary key references auth.users(id) on delete cascade,
  dia date not null,
  desde bigint,
  hasta bigint not null check (desde is null or desde < hasta),
  previas jsonb not null check (jsonb_typeof(previas) = 'array'),
  actuales jsonb not null check (jsonb_typeof(actuales) = 'array')
);

alter table private.haiku_libro_novedades_pdf_v1 enable row level security;
revoke all on table private.haiku_libro_novedades_pdf_v1 from public, anon, authenticated, service_role;

create function private.haiku_libro_novedades_pdf_impl_v1(p_cuenta uuid, p_ediciones jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_instante timestamptz := clock_timestamp();
  v_hoy date := (v_instante at time zone 'America/Santiago')::date;
  v_inicio bigint := extract(epoch from (v_hoy::timestamp at time zone 'America/Santiago')) * 1000;
  v_ahora bigint := floor(extract(epoch from v_instante) * 1000);
  v_pagos boolean;
  v_desde bigint;
  v_hasta bigint;
  v_previas jsonb;
  v_actuales jsonb := '[]'::jsonb;
  v_cambios jsonb;
  ed jsonb;
  ms bigint;
begin
  if v_uid is null or p_cuenta is distinct from v_uid
     or private.haiku_libro_es_admin_v1() is not true
     or private.haiku_tiene_permiso('reservas.ver') is not true then
    raise insufficient_privilege using message = 'No se puede consultar esta memoria.';
  end if;
  v_pagos := private.haiku_tiene_permiso('pagos.ver') is true;
  if jsonb_typeof(p_ediciones) is distinct from 'array' or octet_length(p_ediciones::text) > 524288 then
    raise invalid_parameter_value using message = 'Ediciones de informe no válidas.';
  end if;
  if jsonb_array_length(p_ediciones) > 2 then
    raise invalid_parameter_value using message = 'Se admiten hasta dos ediciones.';
  end if;

  for ed in select doc from jsonb_array_elements(p_ediciones) d(doc) order by doc->>'emitido' loop
    if jsonb_typeof(ed) is distinct from 'object' then
      raise invalid_parameter_value using message = 'Edición no válida.';
    end if;
    if ed - array['emitido','filas']::text[] <> '{}'::jsonb
       or (ed->'emitido')::text !~ '^[1-9][0-9]{12}$' or not (ed ? 'emitido')
       or jsonb_typeof(ed->'filas') is distinct from 'array' then
      raise invalid_parameter_value using message = 'Formato de informe no válido.';
    end if;
    ms := (ed->>'emitido')::bigint;
    if ms not between v_inicio and v_ahora or ms = v_hasta
       or jsonb_array_length(ed->'filas') not between 1 and 500 then
      raise invalid_parameter_value using message = 'Emisión o tamaño de informe no válido.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(ed->'filas') as filas(f)
      where case when jsonb_typeof(f) <> 'object' then true else
        f - array['clave','huella','entrada','cabanas','estado','total','pagado']::text[] <> '{}'::jsonb
        or jsonb_typeof(f->'clave') is distinct from 'string' or (f->>'clave') !~ '^[0-9a-f]{64}$'
        or jsonb_typeof(f->'huella') is distinct from 'string' or (f->>'huella') !~ '^[0-9a-f]{64}$'
        or (f->>'entrada' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$') is not true
        or jsonb_typeof(f->'cabanas') is distinct from 'array'
        or (f->>'estado' in ('confirmada','pendiente','hospedada','checked_out','cancelada','no_show')) is not true
        or (f ? 'total') <> (f ? 'pagado')
        or (f ? 'total' and ((f->'total')::text !~ '^[0-9]{1,12}$' or (f->'pagado')::text !~ '^[0-9]{1,12}$'))
      end
    ) then
      raise invalid_parameter_value using message = 'Referencia de informe no válida.';
    end if;
    if exists (
      select 1 from jsonb_array_elements(ed->'filas') as filas(f)
      where (f->>'entrada')::date is null or (f->>'pagado')::bigint > (f->>'total')::bigint
        or jsonb_array_length(f->'cabanas') not between 1 and 11
        or exists (select 1 from jsonb_array_elements(f->'cabanas') as cab(n) where n::text !~ '^([1-9]|10|11)$')
        or f->'cabanas' <> (select jsonb_agg(distinct n order by n) from jsonb_array_elements(f->'cabanas') as cab(n))
    ) or exists (
      select 1 from jsonb_array_elements(ed->'filas') as filas(f) group by f->>'clave' having count(*) > 1
    ) then
      raise invalid_parameter_value using message = 'Reserva repetida o valores de informe no válidos.';
    end if;
    v_desde := v_hasta;
    v_previas := v_actuales;
    v_hasta := ms;
    select jsonb_agg(case when v_pagos then f else f - array['total','pagado']::text[] end order by f->>'clave')
      into v_actuales from jsonb_array_elements(ed->'filas') as filas(f);
  end loop;

  -- Una sola fila por cuenta serializa lecturas concurrentes de distintos PC.
  -- Una copia antigua no sustituye la última. Se puede completar el par al
  -- adjuntar ambas juntas si la más reciente ya existía y coincide exactamente.
  delete from private.haiku_libro_novedades_pdf_v1 where cuenta = v_uid and dia < v_hoy;
  if v_hasta is not null then
    insert into private.haiku_libro_novedades_pdf_v1 as m (cuenta,dia,desde,hasta,previas,actuales)
      values (v_uid,v_hoy,v_desde,v_hasta,v_previas,v_actuales)
    on conflict (cuenta) do update set
      dia = excluded.dia,
      desde = case when m.dia <> excluded.dia or excluded.desde > m.hasta or m.hasta = excluded.hasta
                   then excluded.desde else m.hasta end,
      previas = case when m.dia <> excluded.dia or excluded.desde > m.hasta or m.hasta = excluded.hasta
                     then excluded.previas else m.actuales end,
      hasta = excluded.hasta,
      actuales = excluded.actuales
    where m.hasta < excluded.hasta or
      (m.hasta = excluded.hasta and m.desde is null and excluded.desde is not null and m.actuales = excluded.actuales);
  end if;
  select m.desde,m.hasta,m.previas,m.actuales into v_desde,v_hasta,v_previas,v_actuales
    from private.haiku_libro_novedades_pdf_v1 m where m.cuenta = v_uid and m.dia = v_hoy;

  -- Se devuelven solo las novedades. Un grupo cuenta una sola vez. La pérdida
  -- del permiso oculta el monto y también las filas exclusivamente financieras.
  with pares as (
    select b.clave,b.huella,b.entrada,b.cabanas,a.estado as anterior,b.estado,
           case when v_pagos and a.total = b.total and b.pagado > a.pagado
                then b.pagado - a.pagado end as pago,
           b.total - b.pagado as saldo
    from jsonb_to_recordset(v_previas) as a(clave text,huella text,entrada text,cabanas jsonb,estado text,total bigint,pagado bigint)
    join jsonb_to_recordset(v_actuales) as b(clave text,huella text,entrada text,cabanas jsonb,estado text,total bigint,pagado bigint)
      using (clave,huella,entrada,cabanas)
  )
  select jsonb_agg(jsonb_build_object('clave',clave,'huella',huella,'entrada',entrada,'cabanas',cabanas,
               'estadoAnterior',anterior,'estado',estado) ||
             case when pago is not null then jsonb_build_object('pago',pago,'saldo',saldo) else '{}'::jsonb end
             order by entrada,cabanas,clave)
    into v_cambios from pares where anterior <> estado or pago is not null;
  return jsonb_build_object('desde',v_desde,'hasta',v_hasta,'cambios',coalesce(v_cambios,'[]'::jsonb));
exception when invalid_datetime_format or datetime_field_overflow then
  raise invalid_parameter_value using message = 'Fecha de informe no válida.';
end;
$$;

create function public.haiku_libro_novedades_pdf_v1(p_cuenta uuid, p_ediciones jsonb default '[]'::jsonb)
returns jsonb language sql volatile security invoker set search_path = ''
as $$
  select private.haiku_libro_novedades_pdf_impl_v1(p_cuenta,p_ediciones);
$$;

revoke all on function private.haiku_libro_novedades_pdf_impl_v1(uuid,jsonb) from public, anon, authenticated, service_role;
revoke all on function public.haiku_libro_novedades_pdf_v1(uuid,jsonb) from public, anon, authenticated, service_role;
grant execute on function private.haiku_libro_novedades_pdf_impl_v1(uuid,jsonb) to authenticated;
grant execute on function public.haiku_libro_novedades_pdf_v1(uuid,jsonb) to authenticated;
