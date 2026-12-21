DO $map$
DECLARE
  fn regprocedure := 'public.haiku_mapa_dia_v1()'::regprocedure;
  original text := pg_get_functiondef(fn);
  marker text := $key$'huespedes', e.adultos + e.ninos,$key$;
BEGIN
  IF position($key$'estado', e.estado_estadia,$key$ in original)>0 THEN RETURN; END IF;
  IF (select md5(prosrc) from pg_proc where oid=fn) <> '343465a7dd639152afe0dd4caaf249cf'
    OR array_length(string_to_array(original,marker),1) <> 2 THEN
    RAISE EXCEPTION 'Revisar la versión de haiku_mapa_dia_v1';
  END IF;
  -- Extend only the existing reservas.ver-protected object for today's stays.
  EXECUTE replace(original,marker,$fields$'estado', e.estado_estadia,
                'ingreso', e.fecha_ingreso,
                'salida', e.fecha_salida,
                $fields$ || marker);
END
$map$;
