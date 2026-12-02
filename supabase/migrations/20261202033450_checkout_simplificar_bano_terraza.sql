-- Require only the visible checkout checks. Keep the saved marks and accept the old point IDs from older clients.
create or replace function private.haiku_validar_recorrido_checkout_v3() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
declare k text; item jsonb; n integer; expected integer; area text; required text[];
  inventory text[]:=array['platos','tazas','vasos','copas_flauta','copas_vino','tenedores','cuchillos','cucharas_grandes','cucharas_chicas'];
begin
  if tg_op='UPDATE' and old.recorrido_version=3 and new.recorrido_version<>3 then
    raise exception 'No se puede retirar el detalle de esta revisión.' using errcode='22023'; end if;
  if tg_op='UPDATE' and old.revision_estado='revisada' and new.revision_estado='revisada'
    and (new.conteos is distinct from old.conteos or array(select distinct x from unnest(new.chequeados) x where x ~ '^(cocina|bano|living|terraza)_' order by x)
      is distinct from array(select distinct x from unnest(old.chequeados) x where x ~ '^(cocina|bano|living|terraza)_' order by x) or new.recorrido_version is distinct from old.recorrido_version) then
    raise exception 'Reabre la revisión antes de cambiar los checks.' using errcode='22023'; end if;
  if new.conteos<>'{}'::jsonb and new.recorrido_version<>3 then raise exception 'Versión de conteo no válida.' using errcode='22023'; end if;
  if new.conteos<>'{}'::jsonb then
    select numero into n from public.cabanas where id=new.cabana_id;
    expected:=case when n between 1 and 6 then 3 when n between 7 and 9 then 5 when n=10 then 2 when n=11 then 4 end;
    if expected is null then raise exception 'La cabaña no tiene dotación definida.' using errcode='22023'; end if;
    for k,item in select * from jsonb_each(new.conteos) loop
      if not(k=any(inventory)) or jsonb_typeof(item) is distinct from 'object'
        or jsonb_typeof(item->'encontrados') is distinct from 'number' or (item->>'encontrados') !~ '^\d{1,2}$'
        or item->'esperados' is distinct from to_jsonb(expected)
        or (select count(*) from jsonb_object_keys(item))<>2 then
        raise exception 'Cantidad o dotación no válida para esta cabaña.' using errcode='22023'; end if;
    end loop;
  end if;
  if new.recorrido_version=3 then
    foreach area in array array['cocina','bano','living','terraza'] loop
      required:=case area
        when 'cocina' then array['cocina_refri','cocina_perillas','cocina_gas','cocina_piso']
        when 'bano' then array['bano_secador','bano_toallas','bano_ducha','bano_piso']
        when 'living' then array['living_cama','living_cajones','living_controles','living_tv','living_ac','living_manilla','living_ventanales','living_piso']
        else array['terraza_atizador','terraza_escobillon','terraza_mesa','terraza_cojines','terraza_piso'] end;
      new.chequeados:=array_remove(new.chequeados,area);
      if new.chequeados @> required and (area<>'cocina' or new.conteos ?& inventory) then new.chequeados:=new.chequeados||area; end if;
    end loop;
  end if;
  return new;
end $$;
revoke all on function private.haiku_validar_recorrido_checkout_v3() from public,anon;

-- checkout_00_recorrido_validar runs before checkout_detalle_validar and recalculates the sector flags.
create or replace function private.haiku_validar_detalle_checkout_v2() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
declare k text; item jsonb;
begin
  if new.revision_estado='revisada' and not(new.chequeados @> array['cocina','bano','living','terraza']) then
    if tg_op='UPDATE' and old.revision_estado='revisada' then
      raise exception 'Reabre la revisión antes de desmarcar un sector.' using errcode='22023';
    end if;
    raise exception 'Marca los cuatro sectores como revisados.' using errcode='22023';
  end if;
  for k,item in select * from jsonb_each(new.reposiciones) loop
    if k not in ('sal','aceite','te','cafe','te_hierbas','azucar','servilletas','champu','jabon','balsamo','jabon_liquido','papel_higienico','lena','diario','carbon')
      or jsonb_typeof(item)<>'number' or item::text !~ '^\d{1,2}$' or (k not in ('te','cafe','te_hierbas','champu','jabon','balsamo') and item::text not in ('0','1')) then raise exception 'Cantidad de reposición no válida.' using errcode='22023'; end if;
  end loop;
  if (select count(*) from jsonb_object_keys(new.observaciones))>40 then raise exception 'Demasiadas observaciones.' using errcode='22023'; end if;
  for k,item in select * from jsonb_each(new.observaciones) loop
    if k !~ '^[a-z][a-z0-9_]{0,63}$' or k in ('constructor','prototype','__proto__') or jsonb_typeof(item)<>'object'
      or coalesce(item->>'tipo','') not in ('dano','faltante','olvido','mantencion')
      or (item->>'area' is not null and item->>'area' not in ('cocina','bano','living','terraza'))
      or jsonb_typeof(item->'texto') is distinct from 'string' or length(item->>'texto')>1000
      or (btrim(item->>'texto')='' and coalesce(item->>'foto_path','')='') then raise exception 'Observación no válida.' using errcode='22023'; end if;
    if coalesce(item->>'foto_path','')<>'' and (length(item->>'foto_path')>240 or split_part(item->>'foto_path','/',2)<>new.estadia_id::text
      or split_part(item->>'foto_path','/',3) !~ ('^'||k||'_[a-f0-9]{32}[.]jpg$')
      or (split_part(item->>'foto_path','/',1)<>auth.uid()::text and coalesce(old.observaciones->k->>'foto_path','')<>item->>'foto_path')) then raise exception 'La foto no corresponde a esta observación.' using errcode='42501'; end if;
  end loop;
  return new;
end $$;

-- Let the triggers validate finalization with the recalculated flags, including reviews already in progress.
create or replace function public.haiku_guardar_revision_checkout_v2(p_fecha date,p_cabana_id uuid,p_estadia_id uuid,p_campo text,p_valor jsonb)
returns public.revisiones_checkout language plpgsql security invoker set search_path=public,pg_temp as $$
declare r public.revisiones_checkout; v_id text; v_q jsonb; v_items jsonb; v_obs jsonb; v_text text; v_path text;
begin
  if auth.uid() is null or not private.haiku_usuario_activo() or not private.haiku_tiene_permiso('revisiones.gestionar') then
    raise exception 'Tu usuario no puede editar la revisión de salida.' using errcode='42501';
  end if;
  if p_campo in ('hora_out','encargado','recuperado','chequeado') then
    return public.haiku_guardar_revision_checkout_v1(p_fecha,p_cabana_id,p_estadia_id,p_campo,p_valor);
  end if;
  if p_campo is null or p_campo not in ('reposicion','observacion','revision_estado') then raise exception 'Campo de salida no válido.' using errcode='22023'; end if;
  if p_campo='reposicion' then
    v_items:=p_valor->'items';
    if jsonb_typeof(v_items) is distinct from 'object' or (select count(*) from jsonb_object_keys(v_items)) not between 1 and 3 then raise exception 'Reposición no válida.' using errcode='22023'; end if;
    for v_id,v_q in select * from jsonb_each(v_items) loop
      if v_id not in ('sal','aceite','te','cafe','te_hierbas','azucar','servilletas','champu','jabon','balsamo','jabon_liquido','papel_higienico','lena','diario','carbon')
        or jsonb_typeof(v_q)<>'number' or v_q::text !~ '^\d{1,2}$'
        or (v_id not in ('te','cafe','te_hierbas','champu','jabon','balsamo') and v_q::text not in ('0','1')) then raise exception 'Cantidad de reposición no válida.' using errcode='22023'; end if;
    end loop;
  elsif p_campo='observacion' then
    v_id:=p_valor->>'id';
    if v_id is null or v_id !~ '^[a-z][a-z0-9_]{0,63}$' or v_id in ('constructor','prototype','__proto__') then raise exception 'Observación no válida.' using errcode='22023'; end if;
    if p_valor->'borrar' is distinct from 'true'::jsonb then
      v_text:=btrim(coalesce(p_valor->>'texto','')); v_path:=nullif(p_valor->>'foto_path','');
      if coalesce(p_valor->>'tipo','') not in ('dano','faltante','olvido','mantencion') or
        (p_valor->>'area' is not null and p_valor->>'area' not in ('cocina','bano','living','terraza')) or
        length(v_text)>1000 or (v_text='' and v_path is null) then raise exception 'Completa el detalle o adjunta una foto.' using errcode='22023'; end if;
      if v_path is not null and (length(v_path)>240 or split_part(v_path,'/',2)<>p_estadia_id::text or split_part(v_path,'/',3) !~ ('^'||v_id||'_[a-f0-9]{32}[.]jpg$')) then raise exception 'La foto no corresponde a esta estadía y observación.' using errcode='22023'; end if;
      v_obs:=jsonb_build_object('id',v_id,'tipo',p_valor->>'tipo','area',p_valor->>'area','texto',v_text,'foto_path',v_path);
    end if;
  elsif jsonb_typeof(p_valor) is distinct from 'string' or p_valor#>>'{}' not in ('pendiente','en_revision','revisada') then
    raise exception 'Estado de revisión no válido.' using errcode='22023';
  end if;
  insert into public.revisiones_checkout(fecha_operativa,cabana_id,estadia_id) values(p_fecha,p_cabana_id,p_estadia_id)
    on conflict(fecha_operativa,cabana_id,estadia_id) do nothing;
  select * into r from public.revisiones_checkout where fecha_operativa=p_fecha and cabana_id=p_cabana_id and estadia_id=p_estadia_id for update;
  if not found then raise exception 'No se pudo guardar la revisión.' using errcode='42501'; end if;
  if p_campo='reposicion' then
    update public.revisiones_checkout set reposiciones=reposiciones||v_items
      where fecha_operativa=p_fecha and cabana_id=p_cabana_id and estadia_id=p_estadia_id returning * into r;
  elsif p_campo='observacion' then
    if p_valor->'borrar'='true'::jsonb then
      update public.revisiones_checkout set observaciones=observaciones-v_id where fecha_operativa=p_fecha and cabana_id=p_cabana_id and estadia_id=p_estadia_id returning * into r;
    else
      if not(r.observaciones ? v_id) and (select count(*) from jsonb_object_keys(r.observaciones))>=40 then raise exception 'Hay demasiadas observaciones en esta revisión.' using errcode='22023'; end if;
      if v_path is not null and split_part(v_path,'/',1)<>auth.uid()::text and coalesce(r.observaciones->v_id->>'foto_path','')<>v_path then raise exception 'Adjunta una foto propia o conserva la existente.' using errcode='42501'; end if;
      update public.revisiones_checkout set observaciones=jsonb_set(observaciones,array[v_id],v_obs,true) where fecha_operativa=p_fecha and cabana_id=p_cabana_id and estadia_id=p_estadia_id returning * into r;
    end if;
  else
    update public.revisiones_checkout set revision_estado=p_valor#>>'{}',
      revision_iniciada_en=case when p_valor#>>'{}'='en_revision' then coalesce(revision_iniciada_en,clock_timestamp()) else revision_iniciada_en end,
      revision_finalizada_en=case when p_valor#>>'{}'='revisada' then clock_timestamp() else null end,
      encargado=case when encargado='' and p_valor#>>'{}'='en_revision' then coalesce((select btrim(concat_ws(' ',nombre,apellido)) from public.usuarios where id=auth.uid()),'') else encargado end
      where fecha_operativa=p_fecha and cabana_id=p_cabana_id and estadia_id=p_estadia_id returning * into r;
  end if;
  return r;
end $$;
revoke all on function public.haiku_guardar_revision_checkout_v2(date,uuid,uuid,text,jsonb) from public,anon;
grant execute on function public.haiku_guardar_revision_checkout_v2(date,uuid,uuid,text,jsonb) to authenticated;
