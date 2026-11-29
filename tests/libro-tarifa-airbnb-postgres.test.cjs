const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {randomUUID} = require('node:crypto');
const init = require('./fixtures/cloudbeds-writer-w1-runtime.cjs');
const escritores = require('./fixtures/airbnb-libro-writers-sql.cjs');

const read = file => fs.readFileSync(file,'utf8');

test('tarifa del Libro y abono Airbnb se incorporan juntos con la autoridad de alojamiento', async t => {
    const base = await escritores.preparar(true);
    const [{definicion}] = (await base.db.query("select pg_get_functiondef('public.haiku_incorporar_libro_v1(uuid,jsonb)'::regprocedure) definicion")).rows;
    await base.db.close();
    const db = await init();
    t.after(() => db.close());
    await db.exec(read('supabase/migrations/20260929194050_total_v32_servicios_separados.sql'));
    await db.exec(read('supabase/migrations/20261117055000_haiku_total_noches_historicas.sql'));
    await db.exec("alter table pagos alter column id set default gen_random_uuid()," +
        " add column if not exists moneda text default 'CLP',add column if not exists medio_pago text," +
        " add column if not exists folio text,add column if not exists codigo_autorizacion text," +
        " add column if not exists bove text,add column if not exists referencia_externa text," +
        " add column if not exists observaciones text,add column if not exists creado_por uuid," +
        " add column if not exists creado_en timestamptz default now(),add column if not exists pagador_nombre text;");
    await db.exec(read('tests/fixtures/registrar-pago-supabase.sql'));
    await db.exec(read('supabase/migrations/20260908113000_haku_incorporar_libro_v1.sql').split('create or replace function private.haiku_libro_agregar_estadia_v1')[0]);
    await db.exec(definicion);
    await db.exec(read('supabase/migrations/20261129002504_libro_tarifa_airbnb.sql'));
    const q = (sql,args=[]) => db.query(sql,args);
    const uno = async (sql,args) => (await q(sql,args)).rows[0];
    const reserva = randomUUID(), estadia = randomUUID(), cabana = randomUUID(), servicio = randomUUID();
    await q('insert into cabanas(id,numero,precio_base) values($1,3,160000)',[cabana]);
    await q("insert into reservas(id,titular_nombre,estado_reserva) values($1,'Titular Airbnb','pendiente')",[reserva]);
    await q("insert into reserva_estadias(id,reserva_id,cabana_id,fecha_ingreso,fecha_salida,tipo_estadia,estado_estadia)" +
        " values($1,$2,$3,'2026-11-28','2026-11-29','alojamiento','pendiente')",[estadia,reserva,cabana]);
    await q("insert into estadia_noches(estadia_id,fecha,tarifa,origen_tarifa) values($1,'2026-11-28',160000,'manual')",[estadia]);
    await q("insert into servicios(id,reserva_id,total,estado_servicio) values($1,$2,30000,'agendado')",[servicio,reserva]);
    await q("insert into cargos(reserva_id,estadia_id,servicio_id,tipo_cargo,concepto,monto,moneda,estado)" +
        " values($1,$2,$3,'servicio','Tinaja',30000,'CLP','activo')",[reserva,estadia,servicio]);
    const origen = {hoja:'Nov26',celda:'DH36:DK36'}, geometria = {estadia_id:estadia,cabana:3,ingreso:'2026-11-28',salida:'2026-11-29'};
    const ajuste = {tipo:'tarifa_airbnb_libro',item_id:'tarifa-airbnb',reserva_id:reserva,...geometria,origen,
        total_actual:160000,pagado_actual:0,saldo_actual:160000,total_objetivo:165600,version_libro:'a'.repeat(64)};
    const pago = {tipo:'pago',item_id:'abono-airbnb',reserva_id:reserva,aprobado_manualmente:true,
        argumentos:{p_reserva_id:reserva,p_monto:165600,p_medio_pago:'airbnb_prepaid_card',p_fecha_pago:'2026-11-27',p_modo_aplicacion:'alojamiento'},
        datos_origen:{origen,tipo_movimiento:'alojamiento',fecha_bloque:'2026-11-28',
            tarifa_airbnb_libro_v1:{...geometria,total:165600,total_viajero:160000,ganancias_anfitrion:139160}}};
    const incorporar = async (items,operacion=randomUUID()) => (await uno(
        'select public.haiku_incorporar_libro_v1($1,$2::jsonb) resultado',[operacion,JSON.stringify(items)])).resultado;
    const saldo = () => uno('select total_alojamiento,pagado_alojamiento,saldo_alojamiento' +
        ' from vista_saldos_alojamiento_reserva where reserva_id=$1',[reserva]);
    const antes = {total_alojamiento:160000,pagado_alojamiento:0,saldo_alojamiento:160000};

    await assert.rejects(incorporar([pago]), /Revisa la tarifa Airbnb y el saldo/);
    await assert.rejects(incorporar([ajuste,{...pago,argumentos:{...pago.argumentos,p_monto:139160}}]), /no corresponde al total/);
    await assert.rejects(incorporar([{...ajuste,total_actual:159000},pago]), /tarifa o el saldo cambiaron/);
    assert.deepEqual(await saldo(),antes);
    await q("select set_config('haku.test_permit','off',false)");
    await assert.rejects(incorporar([ajuste,pago]), /Sin permiso/);
    await q("select set_config('haku.test_permit','on',false)");
    await q("insert into pagos(reserva_id,monto,moneda,medio_pago,estado,tipo_movimiento)" +
        " values($1,139160,'CLP','airbnb_prepaid_card','confirmado','pago')",[reserva]);
    await assert.rejects(incorporar([ajuste,pago]), /posible pago Airbnb duplicado/);
    assert.deepEqual(await saldo(),antes);
    await q('delete from pagos where reserva_id=$1',[reserva]);

    const operacion = randomUUID();
    const resultado = await incorporar([pago,ajuste],operacion);
    assert.equal(resultado.actualizaciones,1);
    assert.equal(resultado.pagos_creados,1);
    assert.equal(resultado.resultados[0].tipo,'tarifa_airbnb_libro');
    assert.deepEqual(await saldo(),{total_alojamiento:165600,pagado_alojamiento:165600,saldo_alojamiento:0});
    assert.deepEqual(await uno("select monto,medio_pago,(fecha_pago at time zone 'America/Santiago')::date::text fecha" +
        " from pagos where reserva_id=$1 and estado='confirmado'",[reserva]),
    {monto:165600,medio_pago:'airbnb_prepaid_card',fecha:'2026-11-27'});
    assert.equal((await uno('select monto from cargos where servicio_id=$1',[servicio])).monto,30000);
    assert.equal((await incorporar([pago,ajuste],operacion)).reintento,true);
    assert.equal((await uno("select count(*)::int n from pagos where reserva_id=$1 and estado='confirmado'",[reserva])).n,1);
});
