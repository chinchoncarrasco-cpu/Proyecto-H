-- Solo se guardan las diferencias del informe que se cargó en Haku.
-- No se almacenan archivos, nombres, comentarios ni localizadores de reservas.
-- Las referencias históricas quedan intactas, sin fecha ni detalle inventados.
alter table private.haiku_libro_memoria_cuenta_v1
  add column detalle jsonb,
  add column detectado_en timestamptz,
  add constraint haiku_libro_memoria_informe_v1 check (
    (detalle is null and detectado_en is null) or
    (tipo = 'revision' and campos = 128 and detalle is not null and detectado_en is not null)
  );

-- Reemplazar solo la implementación privada conserva los privilegios de ambas funciones.
create or replace function private.haiku_libro_memoria_cuenta_impl_v1(p_cuenta uuid, p_enviar jsonb)
returns jsonb language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_hoy date := (statement_timestamp() at time zone 'America/Santiago')::date;
  v_fin date := (v_hoy + interval '2 months')::date;
  v_resultado jsonb;
  v_instante timestamptz := clock_timestamp();
  ref jsonb;
  d jsonb;
  par jsonb;
begin
  if v_uid is null or p_cuenta is distinct from v_uid
     or private.haiku_libro_es_admin_v1() is not true
     or private.haiku_tiene_permiso('reservas.ver') is not true then
    raise insufficient_privilege using message = 'No se puede consultar esta memoria.';
  end if;
  if jsonb_typeof(p_enviar) is distinct from 'array' or pg_column_size(p_enviar) > 262144 then
    raise invalid_parameter_value using message = 'Lista de pendientes no válida.';
  end if;
  if jsonb_array_length(p_enviar) > 500 then
    raise invalid_parameter_value using message = 'Demasiadas referencias en un envío.';
  end if;
  if jsonb_array_length(p_enviar) > 0 then
    if exists (
      select 1 from jsonb_array_elements(p_enviar) as envio(r)
      where case when jsonb_typeof(r) <> 'object' then true else (
          r - array['clave','huella','tipo','campos','desde','hasta','detalle']::text[] <> '{}'::jsonb
          or jsonb_typeof(r->'clave') is distinct from 'string'
          or jsonb_typeof(r->'huella') is distinct from 'string'
          or jsonb_typeof(r->'campos') is distinct from 'number'
          or (r->>'clave') !~ '^[0-9a-f]{64}$'
          or (r->>'huella') !~ '^[0-9a-f]{64}$'
          or (r->>'tipo' in ('alta','cambio','revision','cierre','retiro','cancelacion')) is not true
          or (r->>'campos') !~ '^[0-9]{1,5}$'
          or (r->>'desde' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true
          or (r->>'hasta' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true
      ) end
    ) then
      raise invalid_parameter_value using message = 'Formato de referencia no válido.';
    end if;
    if exists (
      select 1 from jsonb_to_recordset(p_enviar) as e(desde date, hasta date, campos integer)
      where e.desde > e.hasta or e.campos > 65535
    ) then
      raise invalid_parameter_value using message = 'Fechas o campos no válidos.';
    end if;

    -- El detalle es un conjunto cerrado de diferencias. No se acepta texto libre.
    for ref in select r from jsonb_array_elements(p_enviar) as envio(r) where r ? 'detalle' loop
      d := ref->'detalle';
      if ref->>'tipo' <> 'revision' or ref->>'campos' <> '128' or jsonb_typeof(d) <> 'object' then
        raise invalid_parameter_value using message = 'Detalle fuera de una revisión de informe.';
      end if;
      if d - array['fuente','personas','confirmacion','fechas','grupo']::text[] <> '{}'::jsonb
         or (d->>'fuente' in ('pdf','listado','resumen')) is not true
         or not (d ?| array['personas','confirmacion','fechas']) then
        raise invalid_parameter_value using message = 'Detalle de informe no válido.';
      end if;
      -- Los pares indican Libro y Cloudbeds, en ese orden.
      if d ? 'personas' then
        par := d->'personas';
        if jsonb_typeof(par) <> 'array' or jsonb_array_length(par) <> 2
           or (par->0)::text !~ '^[1-9][0-9]{0,2}$' or (par->1)::text !~ '^[1-9][0-9]{0,2}$'
           or par->0 = par->1 then
          raise invalid_parameter_value using message = 'Diferencia de huéspedes no válida.';
        end if;
      end if;
      if d ? 'confirmacion' and d->'confirmacion' not in
        ('["confirmada","pendiente"]'::jsonb,'["pendiente","confirmada"]'::jsonb) then
        raise invalid_parameter_value using message = 'Diferencia de confirmación no válida.';
      end if;
      -- Las fechas del Libro ya están en desde/hasta. Aquí solo va el otro intervalo.
      if d ? 'fechas' then
        par := d->'fechas';
        if jsonb_typeof(par) <> 'array' or jsonb_array_length(par) <> 2
           or (par->>0 ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true
           or (par->>1 ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') is not true then
          raise invalid_parameter_value using message = 'Formato de fechas de informe no válido.';
        end if;
        if (par->>0)::date >= (par->>1)::date
           or (par->>0 = ref->>'desde' and par->>1 = ref->>'hasta') then
          raise invalid_parameter_value using message = 'Diferencia de fechas no válida.';
        end if;
      end if;
      if d ? 'grupo' then
        par := d->'grupo';
        if jsonb_typeof(par) <> 'array' or jsonb_array_length(par) not between 2 and 11
           or exists (select 1 from jsonb_array_elements(par) as cab(n) where n::text !~ '^([1-9]|10|11)$')
           or (select count(distinct n) from jsonb_array_elements(par) as cab(n)) <> jsonb_array_length(par) then
          raise invalid_parameter_value using message = 'Grupo de cabañas no válido.';
        end if;
      end if;
    end loop;
    if exists (
      select 1 from jsonb_array_elements(p_enviar) as envio(r)
      where r ? 'detalle' group by r - 'detalle' having count(distinct r->'detalle') > 1
    ) then
      raise invalid_parameter_value using message = 'La misma revisión tiene dos detalles en el lote.';
    end if;

    -- Mismo orden de bloqueo entre equipos. Si el lote contiene una referencia
    -- antigua y otra detallada, solo se escribe una vez y se conserva el detalle.
    delete from private.haiku_libro_memoria_cuenta_v1
      where cuenta = v_uid and hasta < v_hoy - 30;
    insert into private.haiku_libro_memoria_cuenta_v1 as m
      (cuenta,hasta,desde,clave,huella,tipo,campos,detalle,detectado_en)
    select distinct on (e.hasta,e.desde,e.clave,e.huella,e.tipo,e.campos)
      v_uid,e.hasta,e.desde,e.clave,e.huella,e.tipo,e.campos,e.detalle,
      case when e.detalle is not null then v_instante end
    from jsonb_to_recordset(p_enviar) as e(
      clave text, huella text, tipo text, campos integer, desde date, hasta date, detalle jsonb
    )
    where e.hasta >= v_hoy - 14 and e.desde <= v_fin
    order by e.hasta,e.desde,e.clave,e.huella,e.tipo,e.campos,e.detalle nulls last
    on conflict (cuenta,hasta,desde,clave,huella,tipo,campos) do update
      set detalle=excluded.detalle, detectado_en=excluded.detectado_en
      where excluded.detalle is not null and m.detalle is distinct from excluded.detalle
        and (m.detectado_en is null or m.detectado_en <= excluded.detectado_en);
  end if;

  -- La respuesta antigua se mantiene sin claves extra cuando no hay un detalle.
  with filas as (
    select clave,huella,tipo,campos,desde,hasta,detalle,detectado_en
    from private.haiku_libro_memoria_cuenta_v1
    where cuenta = v_uid and hasta >= v_hoy - 14 and desde <= v_fin
    order by hasta,desde,clave,huella,tipo,campos
    limit 1201
  )
  select jsonb_build_object(
    'referencias',coalesce((select jsonb_agg(jsonb_strip_nulls(to_jsonb(f))) from (select * from filas limit 1200) f),'[]'::jsonb),
    'parcial',(select count(*) > 1200 from filas)
  ) into v_resultado;
  return v_resultado;
exception when invalid_datetime_format or datetime_field_overflow then
  raise invalid_parameter_value using message = 'Fecha de referencia no válida.';
end;
$$;
