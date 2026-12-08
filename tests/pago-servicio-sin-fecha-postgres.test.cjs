const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const vm = require("node:vm");
const { PGlite } = require(process.env.HAKU_PGLITE_MODULE || "@electric-sql/pglite");
const read = file => fs.readFileSync(path.join(__dirname, "..", file), "utf8");
const migration = "supabase/migrations/" + fs.readdirSync(path.join(__dirname, "..", "supabase/migrations"))
    .find(file => file.endsWith("_haiku_pago_servicio_sin_fecha.sql"));

test("pago con fecha de ingreso, idempotencia y aplicación sólo a cargos de la estadía", async () => {
    const db = new PGlite();
    const [user, reserva, estadia, otra, otraEstadia, cabana, servicio, servicio2, cargo, cargo2, alojamiento, pago] =
        Array.from({ length: 12 }, () => randomUUID());
    const one = async (sql, args) => (await db.query(sql, args)).rows[0];
    try {
        await db.exec(read("tests/fixtures/libro-distribucion-schema.sql"));
        await db.exec(`
            alter table pagos add pago_origen_id uuid references pagos, add verificado_por uuid, add verificado_en timestamptz;
            alter table servicios add hora_inicio time;
            alter table pago_aplicaciones add unique(pago_id,cargo_id);
            drop view vista_estado_cargos;
            create view vista_estado_cargos as
                select c.id cargo_id,c.reserva_id,c.estadia_id,c.servicio_id,c.tipo_cargo,c.estado,
                    'Masaje'::text concepto,c.monto-coalesce((select sum(a.monto_aplicado) from pago_aplicaciones a where a.cargo_id=c.id),0) saldo_cargo
                from cargos c;
            grant usage on schema auth,private to authenticated;
            grant select on reservas,reserva_estadias,vista_estado_cargos,servicios,pagos,pago_aplicaciones to authenticated;
            grant insert,update on pagos,pago_aplicaciones to authenticated;
            alter table pagos enable row level security;
            alter table pago_aplicaciones enable row level security;
            create policy pagos_habilitados on pagos to authenticated using (private.haiku_tiene_permiso('pagos.registrar'));
            create policy aplicaciones_habilitadas on pago_aplicaciones to authenticated using (private.haiku_tiene_permiso('pagos.registrar'));
        `);
        await db.exec(read(migration));
        await db.query("insert into reservas values ($1,'Prueba','checked_out'),($2,'Otra','confirmada')", [reserva,otra]);
        await db.query("insert into cabanas values ($1, 1)", [cabana]);
        await db.query(`insert into reserva_estadias values
            ($1,$2,$5,'2026-12-01','2026-12-04','checked_out'),
            ($3,$4,$5,'2026-12-01','2026-12-04','confirmada')`, [estadia,reserva,otraEstadia,otra,cabana]);
        await db.query(`insert into servicios(id,reserva_id,estadia_id,fecha_servicio,estado_servicio)
            values($1,$3,$4,'2026-12-02','realizado'),($2,$3,$4,'2026-12-03','realizado')`, [servicio,servicio2,reserva,estadia]);
        await db.query(`insert into cargos(id,reserva_id,estadia_id,servicio_id,tipo_cargo,estado,monto)
            values($1,$4,$5,$6,'servicio','activo',30000),($2,$4,$5,$7,'servicio','activo',15000),
                  ($3,$4,$5,null,'alojamiento','activo',90000)`,
            [cargo,cargo2,alojamiento,reserva,estadia,servicio,servicio2]);

        await db.exec("set role anon");
        await assert.rejects(one("select haiku_pagos_servicio_sin_fecha_v1($1,$2)", [reserva,estadia]), /permission denied/);
        await db.exec("reset role; set role authenticated");
        await db.query("select set_config('request.jwt.claim.sub',$1,false)", [user]);
        const registro = (id = pago, fecha = null, folio = "123", e = estadia, ingreso = "2026-12-01") =>
            one("select haiku_registrar_pago_servicio_sin_fecha_v1($1,$2,$3,'Masaje',$4,$5,'tarjeta_debito',$6) dato",
                [reserva,e,id,40000,fecha,JSON.stringify({folio,bovtar:"456",fecha_ingreso_esperada:ingreso})]);
        const leer = (r = reserva, e = estadia) =>
            one("select haiku_pagos_servicio_sin_fecha_v1($1,$2) dato", [r,e]).then(r => r.dato);
        const asociar = (id, disponible, saldo) => one(
            "select haiku_asociar_pago_servicio_sin_fecha_v1($1,$2,$3,$4,$5,$6) dato",
            [reserva,estadia,pago,id,disponible,saldo]).then(r => r.dato);

        assert.equal((await registro()).dato.reintento,false);
        assert.equal((await registro()).dato.reintento,true);
        await assert.rejects(registro(randomUUID()), /ya está registrado/);
        await assert.rejects(registro(randomUUID(),null,"321",otraEstadia), /ya no está disponible/);
        await assert.rejects(registro(randomUUID(),null,"322",estadia,"2026-12-02"), /fecha de ingreso cambió/);
        const guardado = await one(`select estado,etapa_operativa, datos_origen,
            (fecha_pago at time zone 'America/Santiago')::date::text as fecha from pagos where id=$1`, [pago]);
        assert.equal(guardado.estado,"confirmado");
        assert.equal(guardado.etapa_operativa,"otro");
        assert.equal(guardado.fecha,"2026-12-01");
        assert.equal(guardado.datos_origen.fuente_fecha_pago,"ingreso_libro");
        assert.equal((await one("select count(*)::int n from pago_aplicaciones")).n,0);
        assert.equal((await leer()).pagos[0].disponible,40000);
        assert.equal((await leer(otra,otraEstadia)).pagos.length,0);
        await assert.rejects(asociar(alojamiento,40000,90000), /cambió/);

        assert.deepEqual(await asociar(cargo,40000,30000), {aplicado:30000,disponible:10000,saldo_cargo:0});
        await assert.rejects(asociar(cargo,40000,30000), /cambió/);
        assert.deepEqual(await asociar(cargo2,10000,15000), {aplicado:10000,disponible:0,saldo_cargo:5000});
        assert.equal((await leer()).pagos.length,0);
        assert.equal((await one("select saldo_cargo::int saldo from vista_estado_cargos where cargo_id=$1",[alojamiento])).saldo,90000);
        const nuevo = randomUUID();
        await registro(nuevo,"2026-12-02","124");
        assert.equal((await one("select datos_origen->>'fuente_fecha_pago' modo from pagos where id=$1",[nuevo])).modo,"comprobante");
        await db.exec("set haku.test_permit = 'off'");
        await assert.rejects(registro(randomUUID(),null,"125"), /Sin permiso/);
    } finally { await db.close(); }
});

test("un pago de servicio por asociar no oculta otras deudas", () => {
    const contexto = { window: {} };
    vm.runInNewContext(read("js/supabase-finanzas-resumen-v1.js"), contexto);
    const resumen = contexto.window.HAIKU_FINANZAS_RESUMEN_V1.detalle(
        [{ estado:"activo",tipo_cargo:"alojamiento",monto:90000,saldo_cargo:90000,aplicado_neto:0 }],
        [{ tipo_movimiento:"pago",estado:"confirmado",monto:40000,datos_origen:{ destino_pago_pendiente:true } }]
    );
    assert.equal(resumen.abono,40000);
    assert.equal(resumen.saldoNeto,90000);
    assert.equal(resumen.sinAplicar,40000);
});
