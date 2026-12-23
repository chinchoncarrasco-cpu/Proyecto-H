-- La cifra independiente solo existe si aún se desconoce el desglose.
-- Las aplicaciones antiguas conservan sus columnas NOT NULL. Sin PAX, nada cambia.
-- No se infiere ocupación para ninguna fila ya existente.
begin;
set local lock_timeout = '4s';

alter table public.reserva_estadias
  add column huespedes_total smallint,
  add constraint reserva_estadias_total_sin_desglose check (
    huespedes_total is null or
    (tipo_estadia = 'alojamiento' and huespedes_total > 0 and adultos = 0 and ninos = 0)
  ) not valid;

comment on column public.reserva_estadias.huespedes_total is
  'Total local sin desglose en alojamiento. Si es NULL se usan adultos y niños. Nunca se suma a ellos ni se guarda aquí el total de un grupo.';

-- Una edición anterior a esta versión puede completar el desglose, pero
-- no sustituir silenciosamente un total conocido por uno contradictorio.
create function private.haiku_estadia_cuidar_total_v1()
returns trigger language plpgsql security invoker set search_path = ''
as $fn$
declare
  capacidad integer;
begin
  if tg_op = 'UPDATE' and old.huespedes_total is not null
     and new.huespedes_total = old.huespedes_total and new.adultos > 0 then
    if new.adultos::integer + new.ninos <> old.huespedes_total then
      raise exception 'El desglose difiere del total conocido. Revisa la ocupación de esta cabaña.'
        using errcode='22023';
    end if;
    new.huespedes_total := null;
  end if;
  if new.huespedes_total is not null and (
       tg_op = 'INSERT' or new.huespedes_total is distinct from old.huespedes_total
       or new.cabana_id is distinct from old.cabana_id) then
    select c.capacidad_total into capacidad from public.cabanas c where c.id=new.cabana_id;
    if capacidad is null or new.huespedes_total > capacidad then
      raise exception 'Revisa el total de huéspedes y la capacidad de la cabaña.' using errcode='22023';
    end if;
  end if;
  return new;
end;
$fn$;
revoke all on function private.haiku_estadia_cuidar_total_v1() from public, anon, authenticated;
create trigger reserva_estadias_cuidar_total_v1
before insert or update of huespedes_total,adultos,ninos,cabana_id on public.reserva_estadias
for each row execute function private.haiku_estadia_cuidar_total_v1();

-- Un total declarado junto con edades explícitas se usa solo como control.
-- Aceptar exclusivamente la cantidad de la cabaña, no la del grupo ni la de un servicio.
create function private.haiku_total_sin_edades_v1(datos jsonb)
returns smallint language plpgsql immutable security invoker set search_path = ''
as $fn$
declare
  n integer;
begin
  if datos->>'ocupacion_contradictoria' = 'true' then
    raise exception 'Hay cifras de ocupación contradictorias.' using errcode='22023';
  end if;
  if datos->>'huespedes_total' is null then return null; end if;
  if jsonb_typeof(datos->'huespedes_total') <> 'number'
     or (datos->>'huespedes_total') !~ '^[1-9][0-9]{0,4}$' then
    raise exception 'El total de huéspedes debe ser un entero positivo.' using errcode='22023';
  end if;
  n := (datos->>'huespedes_total')::integer;
  if n > 32767 then raise exception 'Total de huéspedes fuera de rango.' using errcode='22023'; end if;
  if datos->>'adultos' is not null then
    if (datos->>'adultos')::smallint < 1 or coalesce((datos->>'ninos')::smallint,0) < 0
       or n <> (datos->>'adultos')::integer + coalesce((datos->>'ninos')::smallint,0) then
      raise exception 'El total de huéspedes no coincide con los adultos y niños.' using errcode='22023';
    end if;
    return null;
  end if;
  if lower(btrim(datos->>'tipo_estadia')) is distinct from 'alojamiento'
     or datos->>'ninos' is not null then
    raise exception 'Se necesita el desglose de adultos y niños para esta estadía.' using errcode='22023';
  end if;
  return n::smallint;
end;
$fn$;
revoke all on function private.haiku_total_sin_edades_v1(jsonb) from public, anon, authenticated;

-- La creación común ya admite 0/0. Adjuntar el total solo a la fila recién
-- devuelta por ese escritor, dentro de la misma transacción y antes de confirmar.
create function private.haiku_alta_con_total_v1(resultado jsonb, total smallint)
returns void language plpgsql security invoker set search_path = ''
as $fn$
begin
  if total is null then return; end if;
  update public.reserva_estadias
     set huespedes_total = total
   where id = (resultado->>'estadia_id')::uuid and reserva_id = (resultado->>'reserva_id')::uuid
     and tipo_estadia='alojamiento' and adultos=0 and ninos=0 and huespedes_total is null;
  if not found then
    raise exception 'Cambió la estadía creada. Se cancela la operación completa.' using errcode='22023';
  end if;
end;
$fn$;
revoke all on function private.haiku_alta_con_total_v1(jsonb,smallint) from public, anon, authenticated;

-- Modificar únicamente los puntos acordados de las definiciones instaladas.
-- abortar si cambió una firma o si una referencia ya no es única.
-- CREATE OR REPLACE conserva propietarios, permisos, auditoría e idempotencia.
do $patch$
declare
  f regprocedure;
  fuente text;
  parte text[];
  i int;
begin
  foreach f in array array[
    'public.haiku_ficha_reserva_core(uuid)'::regprocedure,
    'public.haiku_incorporar_libro_v1(uuid,jsonb)'::regprocedure,
    'private.haiku_libro_agregar_estadia_v1(uuid,jsonb)'::regprocedure,
    'public.haiku_crear_lote_listado_cloudbeds_asistente_v2(jsonb)'::regprocedure
  ] loop
    fuente := pg_get_functiondef(f);
    if f='public.haiku_ficha_reserva_core(uuid)'::regprocedure then
      parte := array[
        $a$'adultos',[[:space:]]*e\.adultos,$a$,
        $b$'huespedes_total', e.huespedes_total, 'adultos', e.adultos,$b$
      ];
    elsif f='public.haiku_incorporar_libro_v1(uuid,jsonb)'::regprocedure then
      parte := array[
        $a$v_resultado[[:space:]]*:=[[:space:]]*public\.haiku_crear_reserva\($a$,
        $b$if (v_datos->>'adultos') is null and private.haiku_total_sin_edades_v1(v_datos) is null then
      raise exception 'Falta el total de huéspedes o el desglose de la cabaña.' using errcode='22023';
    end if;
    v_resultado := public.haiku_crear_reserva($b$,
        $a$v_reserva_id[[:space:]]*:=[[:space:]]*\(v_resultado[[:space:]]*->>[[:space:]]*'reserva_id'\)::uuid;$a$,
        $b$\&
    perform private.haiku_alta_con_total_v1(v_resultado,private.haiku_total_sin_edades_v1(v_datos));$b$
      ];
    elsif f='private.haiku_libro_agregar_estadia_v1(uuid,jsonb)'::regprocedure then
      parte := array[
        $a$v_adultos[[:space:]]+smallint;$a$,
        $b$\&
  v_total_sin_edades smallint;$b$,
        $a$if[[:space:]]+v_adultos is null or v_adultos < 1 or v_ninos < 0 or v_mascotas < 0 then$a$,
        $b$v_total_sin_edades := private.haiku_total_sin_edades_v1(p_estadia->'datos');
  if v_total_sin_edades is not null then v_adultos := 0; end if;
  if (v_total_sin_edades is null and (v_adultos is null or v_adultos < 1))
     or v_ninos < 0 or v_mascotas < 0 then$b$,
        $a$adultos,[[:space:]]*ninos,[[:space:]]*mascotas,[[:space:]]*estado_estadia,[[:space:]]*tipo_estadia$a$,
        $b$\&, huespedes_total$b$,
        $a$v_adultos,[[:space:]]*v_ninos,[[:space:]]*v_mascotas,[[:space:]]*'pendiente',[[:space:]]*v_tipo$a$,
        $b$\&, v_total_sin_edades$b$
      ];
    else
      parte := array[
        $a$v_adultos[[:space:]]+smallint;$a$,
        $b$\&
  v_total_sin_edades smallint;$b$,
        $a$v_resultado[[:space:]]*:=[[:space:]]*public\.haiku_crear_reserva\($a$,
        $b$v_total_sin_edades := private.haiku_total_sin_edades_v1(v_item);
    if v_total_sin_edades is not null then
      v_adultos := null;
      v_ninos := null;
    end if;
    v_resultado := public.haiku_crear_reserva($b$,
        $a$v_estadia_id[[:space:]]*:=[[:space:]]*nullif\(v_resultado[[:space:]]*->>[[:space:]]*'estadia_id',[[:space:]]*''\)::uuid;$a$,
        $b$\&
    perform private.haiku_alta_con_total_v1(v_resultado,v_total_sin_edades);$b$,
        $a$'adultos',[[:space:]]*v_adultos,[[:space:]]*'ninos',[[:space:]]*v_ninos,$a$,
        $b$\& 'huespedes_total', v_total_sin_edades,$b$
      ];
    end if;
    for i in 1..cardinality(parte) by 2 loop
      if regexp_count(fuente,parte[i],1,'i') <> 1 then
        raise exception 'La definición de % cambió en el punto %. Migración cancelada.',f,(i+1)/2;
      end if;
      fuente := regexp_replace(fuente,parte[i],parte[i+1],'i');
    end loop;
    execute fuente;
  end loop;
end;
$patch$;

-- La edición rápida actúa solo en esta estadía y rechaza una ficha desactualizada.
-- Invocador y RLS del usuario, sin ampliar permisos sobre tablas.
create function public.haiku_actualizar_ocupacion_estadia_v1(
  p_reserva_id uuid, p_estadia_id uuid, p_huespedes_total integer,
  p_adultos integer, p_ninos integer, p_mascotas integer, p_antes jsonb
) returns jsonb language plpgsql security invoker set search_path = ''
as $fn$
declare
  e public.reserva_estadias%rowtype;
  antes jsonb;
  capacidad integer;
  total integer;
  sin_edades boolean := p_adultos is null and p_ninos is null;
begin
  if auth.uid() is null or private.haiku_tiene_permiso('reservas.editar') is not true then
    raise exception 'Sin permiso para editar la ocupación.' using errcode='42501';
  end if;
  select re.* into e from public.reserva_estadias re
   join public.reservas r on r.id=re.reserva_id
   where re.reserva_id=p_reserva_id and re.id=p_estadia_id
     and re.estado_estadia not in ('cancelada','no_show')
     and r.estado_reserva not in ('cancelada','no_show')
   for update of re;
  if not found then raise exception 'Estadía no disponible para edición.' using errcode='42501'; end if;
  antes := jsonb_build_object('adultos',e.adultos,'ninos',e.ninos,
                              'huespedes_total',e.huespedes_total,'mascotas',e.mascotas);
  if p_antes is distinct from antes and (
       e.huespedes_total is null or
       p_antes is distinct from (antes || '{"adultos":null,"ninos":null}'::jsonb)) then
    raise exception 'Cambió la ocupación. Vuelve a abrir la ficha y revisa los valores.' using errcode='22023';
  end if;
  if p_mascotas is null or p_mascotas not between 0 and 32767 then
    raise exception 'Cantidad de mascotas inválida.' using errcode='22023';
  end if;
  if sin_edades then
    if e.tipo_estadia <> 'alojamiento' or e.adultos <> 0 or e.ninos <> 0 then
      raise exception 'Conserva el desglose de adultos y niños en esta estadía.' using errcode='22023';
    end if;
    total := p_huespedes_total;
  else
    if p_adultos is null or p_adultos not between 1 and 32767
      or p_ninos is null or p_ninos not between 0 and 32767 then
      raise exception 'Revisa las cantidades de adultos y niños.' using errcode='22023';
    end if;
    total := p_adultos + p_ninos;
    if p_huespedes_total is not null and total <> p_huespedes_total then
      raise exception 'El total no coincide con el desglose.' using errcode='22023';
    end if;
  end if;
  select c.capacidad_total into capacidad from public.cabanas c where c.id=e.cabana_id;
  if capacidad is null or total is null or total not between 1 and least(32767,capacidad) then
    raise exception 'Revisa el total de huéspedes y la capacidad de la cabaña.' using errcode='22023';
  end if;
  update public.reserva_estadias
     set adultos=coalesce(p_adultos,0), ninos=coalesce(p_ninos,0),
         huespedes_total=case when sin_edades then total else null end,
         mascotas=p_mascotas
   where id=e.id and reserva_id=e.reserva_id;
  if not found then raise exception 'No se pudo editar la ocupación.' using errcode='42501'; end if;
  return jsonb_build_object('reserva_id',e.reserva_id,'estadia_id',e.id,
    'huespedes_total',case when sin_edades then total else null end,
    'adultos',p_adultos,'ninos',p_ninos,'mascotas',p_mascotas,
    'capacidad_total',capacidad,'estadias_actualizadas',1);
end;
$fn$;
revoke all on function public.haiku_actualizar_ocupacion_estadia_v1(uuid,uuid,integer,integer,integer,integer,jsonb)
  from public, anon;
grant execute on function public.haiku_actualizar_ocupacion_estadia_v1(uuid,uuid,integer,integer,integer,integer,jsonb)
  to authenticated;
notify pgrst,'reload schema';
commit;
