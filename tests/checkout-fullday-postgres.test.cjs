// Disposable PostgreSQL; all guests, users and reservations are fictional.
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), path=require('node:path');
const {PGlite}=require('@electric-sql/pglite');
const read=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const user='10000000-0000-4000-8000-000000000001';
test('Full Day visible and writable after checkout/release; occupancy and lodging departures preserved',async()=>{
 const db=new PGlite();
 try {
 await db.exec(`create role authenticated;create role anon;create schema private;create schema auth;
 create function auth.uid() returns uuid language sql stable as $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
 create function private.haiku_usuario_activo() returns boolean language sql stable as $$select auth.uid() is not null$$;
 create function private.haiku_tiene_permiso(p text) returns boolean language sql stable as $$select coalesce(current_setting('qa.allowed',true),'true')='true'$$;
 create table public.usuarios(id uuid primary key,nombre text,apellido text);
 create table public.cabanas(id uuid primary key default gen_random_uuid(),numero smallint,nombre text,activa boolean default true,orden_visual integer);
 create table public.reservas(id uuid primary key default gen_random_uuid(),titular_nombre text);
 create table public.reserva_estadias(id uuid primary key default gen_random_uuid(),reserva_id uuid references reservas,cabana_id uuid references cabanas,
 tipo_estadia text,fecha_ingreso date,fecha_salida date,estado_estadia text,creado_en timestamptz default now(),hora_ingreso_prevista time,
 checkin_realizado_en timestamptz,checkout_realizado_en timestamptz,fullday_liberado_en timestamptz);
 create table public.bloqueos_cabana(id uuid,cabana_id uuid,estado text,desde timestamptz,hasta timestamptz,creado_en timestamptz,motivo text);
 create table public.aseos(id uuid,cabana_id uuid,fecha date,creado_en timestamptz,estado text,asignado_a uuid);
 create table public.revisiones_cabana(id uuid,cabana_id uuid,fecha date,creado_en timestamptz,estado text,resultado text);
 insert into usuarios values('${user}','Operador','QA');
 insert into cabanas(numero,nombre) select n,'CAB '||n from generate_series(1,9) n;
 insert into reservas(titular_nombre) select 'Huésped QA '||n from generate_series(1,9) n;
 insert into reserva_estadias(reserva_id,cabana_id,tipo_estadia,fecha_ingreso,fecha_salida,estado_estadia,checkout_realizado_en,fullday_liberado_en)
 select r.id,c.id,case when c.numero=7 then 'alojamiento' else 'fullday' end,
 case when c.numero=7 then '2026-12-02'::date when c.numero=8 then '2026-12-04'::date else '2026-12-03'::date end,
 case when c.numero=8 then '2026-12-04'::date else '2026-12-03'::date end,
 case when c.numero=4 then 'cancelada' when c.numero=5 then 'no_show' when c.numero in (2,3) then 'checked_out' else 'confirmada' end,
 case when c.numero in (2,3) then '2026-12-03 20:00Z'::timestamptz end,
 case when c.numero=3 then '2026-12-03 20:00Z'::timestamptz end
 from cabanas c join reservas r on r.titular_nombre='Huésped QA '||c.numero;
 -- CAB 6: overnight departure plus Full Day. Retain the overnight identity.
 insert into reserva_estadias(reserva_id,cabana_id,tipo_estadia,fecha_ingreso,fecha_salida,estado_estadia)
 select r.id,c.id,'alojamiento','2026-12-02','2026-12-03','hospedada' from cabanas c join reservas r on r.titular_nombre='Huésped QA 6' where c.numero=6;
 insert into bloqueos_cabana select gen_random_uuid(),id,'activo','2026-12-03 03:00Z','2026-12-04 03:00Z',now(),'QA' from cabanas where numero=9;
 select set_config('request.jwt.claim.sub','${user}',false);
 `);
 const old=read('supabase/migrations/20260902153028_fullday_calendario_y_liberacion_anticipada_v1.sql');
 const start=old.indexOf('create or replace function private.haiku_operacion_dia_impl');
 const definition=old.slice(start,old.indexOf('$function$;',old.indexOf('as $function$',start))+12);
 await db.exec(definition);
 const rows=()=>db.query("select * from private.haiku_operacion_dia_impl('2026-12-03')").then(r=>r.rows);
 const before=await rows();assert.equal(before.filter(r=>r.salida_estadia_id).length,2);
 await db.exec(read('supabase/migrations/20261203234113_checkout_fullday_salidas.sql'));
 const after=await rows();assert.equal(after.filter(r=>r.salida_estadia_id).length,6);
 const output=['salida_estadia_id','salida_reserva_id','salida_titular','salida_checkout_en'];
 const occupancy=r=>Object.fromEntries(Object.entries(r).filter(([k])=>!output.includes(k)));
 assert.deepEqual(after.map(occupancy),before.map(occupancy),'All other operation fields stay identical');
 for(const n of [1,2,3,9])assert.ok(after.find(r=>r.numero===n).salida_estadia_id);
 for(const n of [4,5,8])assert.equal(after.find(r=>r.numero===n).salida_estadia_id,null);
 for(const n of [6,7])for(const k of output)assert.deepEqual(after.find(r=>r.numero===n)[k],before.find(r=>r.numero===n)[k]);
 assert.equal(after.find(r=>r.numero===2).salida_checkout_en.toISOString(),'2026-12-03T20:00:00.000Z');
 assert.equal(after.find(r=>r.numero===3).estado_operativo,'libre-libre');
 assert.equal(after.find(r=>r.numero===9).estado_operativo,'bloqueada');
 // Existing revision writer and trigger consume the same operation contract.
 await db.exec(`create function public.haiku_operacion_dia(p_fecha date) returns table(cabana_id uuid,salida_estadia_id uuid) language sql as $$select d.cabana_id,d.salida_estadia_id from private.haiku_operacion_dia_impl(p_fecha) d$$;`);
 await db.exec(read('supabase/migrations/20261104173051_checkout_operativo.sql'));
 const fd=after.find(r=>r.numero===2);
 const write=(day,cab,stay)=>db.query("select public.haiku_guardar_revision_checkout_v1($1::date,$2::uuid,$3::uuid,'chequeado','{\"id\":\"llaves\",\"checked\":true}'::jsonb)",[day,cab,stay]);
 const businessBefore=(await db.query('select * from reserva_estadias order by id')).rows;
 await write('2026-12-03',fd.cabana_id,fd.salida_estadia_id);
 assert.deepEqual((await db.query('select chequeados from revisiones_checkout')).rows[0].chequeados,['llaves']);
 await assert.rejects(write('2026-12-04',fd.cabana_id,fd.salida_estadia_id),/no corresponde/);
 await assert.rejects(write('2026-12-03',after[0].cabana_id,fd.salida_estadia_id),/no corresponde/);
 assert.deepEqual((await db.query('select * from reserva_estadias order by id')).rows,businessBefore);
 await db.exec("select set_config('qa.allowed','false',false)");await assert.rejects(rows(),/Sin permiso/);
 await db.exec("select set_config('request.jwt.claim.sub','',false)");await assert.rejects(rows(),/inactivo/);
 } finally {await db.close();}
});
