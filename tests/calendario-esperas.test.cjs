'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(process.env.HAKU_PGLITE_MODULE || '@electric-sql/pglite');

const migracion = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations',
    '20261218014422_calendario_esperas_y_fuera_servicio.sql'), 'utf8');

// Sólo en memoria. El cron simulado registra el comando para ejecutarlo a demanda.
const base = `
    create role anon;
    create role authenticated;
    create schema auth;
    create schema private;
    create schema cron;
    grant usage on schema private to authenticated;
    create function auth.uid() returns uuid language sql as $$
        select '00000000-0000-4000-8000-000000000001'::uuid;
    $$;
    create function private.haiku_usuario_activo() returns boolean language sql as $$
        select current_setting('test.activo')::boolean;
    $$;
    create function private.haiku_tiene_permiso(text) returns boolean language sql as $$
        select $1 = any(string_to_array(current_setting('test.permisos'), ','));
    $$;
    create table cron.job(nombre text primary key, frecuencia text, comando text);
    create function cron.schedule(text,text,text) returns void language sql as $$
        insert into cron.job values ($1,$2,$3);
    $$;
    create table public.cabanas(id uuid primary key default gen_random_uuid(), numero smallint unique, activa boolean);
    insert into public.cabanas(numero,activa) select i, i<11 from generate_series(1,11) i;
    create table public.bloqueos_cabana(
        id uuid primary key default gen_random_uuid(), cabana_id uuid references public.cabanas,
        tipo_bloqueo text, motivo text, desde timestamptz, hasta timestamptz, estado text,
        bloqueado_por uuid, bloqueado_en timestamptz, observaciones text, liberado_en timestamptz,
        liberado_por uuid, check (estado <> 'liberado' or liberado_en is not null)
    );
    create table public.reserva_estadias(
        cabana_id uuid references public.cabanas, fecha_ingreso date, fecha_salida date,
        tipo_estadia text, estado_estadia text, fullday_liberado_en timestamptz
    );
    set test.activo='true';
    set test.permisos='cabanas.ver,cabanas.bloquear,reservas.ver,reservas.crear';
    set time zone 'UTC';
`;

test('Calendario de Haku con bloqueos y reservas tentativas', async t => {
    const db = new PGlite();
    t.after(() => db.close());
    await db.exec(base);
    await db.exec(migracion);
    const uno = async (sql, parametros = []) => (await db.query(sql, parametros)).rows[0];
    const bloquear = async (cabana, desde, hasta, tipo = 'tentativa', minutos = 120, correo = 'prueba@example.org') =>
        (await uno(`select public.haiku_calendario_apartar_v1($1::smallint,$2::date,$3::date,$4,
            'Mantención', 'NombreFicticio', 'ApellidoFicticio', $5, '+56912345678', $6) as b`,
        [cabana, desde, hasta, tipo, correo, minutos])).b;
    const consultar = async id => (await uno('select public.haiku_calendario_espera_v1($1) as e', [id])).e;
    const inicio = '2099-12-31', fin = '2100-01-02';
    const denegado = { code: '42501' };
    const tarea = await uno('select * from cron.job');
    assert.equal(tarea.nombre, 'haiku_calendario_vencer_v1');
    assert.equal(tarea.frecuencia, '15 seconds');
    const vencer = () => db.exec(tarea.comando);

    await t.test('Exige sesión activa, permisos de bloqueo y permiso de creación para tentativas', async () => {
        await db.exec('set role anon');
        await assert.rejects(bloquear(1, inicio, fin), denegado);
        await db.exec("set role authenticated; set test.activo='false'");
        await assert.rejects(bloquear(1, inicio, fin), denegado);
        await db.exec("set test.activo='true'; set test.permisos='cabanas.ver,reservas.ver,reservas.crear'");
        await assert.rejects(bloquear(1, inicio, fin, 'manual'), denegado);
        await db.exec("set test.permisos='cabanas.ver,cabanas.bloquear,reservas.ver'");
        await assert.rejects(bloquear(1, inicio, fin), denegado);
        await assert.rejects(vencer(), denegado);
        await db.exec("set test.permisos='cabanas.ver,cabanas.bloquear,reservas.ver,reservas.crear'");
        await assert.rejects(bloquear(1, inicio, inicio), /posterior/);
        await assert.rejects(bloquear(1, fin, inicio), /posterior/);
        await assert.rejects(bloquear(1, inicio, fin, 'tentativa', 0), /positiva/);
        await assert.rejects(bloquear(1, inicio, fin, 'tentativa', 15, 'sin-correo'), /contacto/);
        await assert.rejects(bloquear(11, inicio, fin), /no disponible/);
        await db.exec('reset role');
        assert.equal((await uno('select count(*)::int cantidad from public.bloqueos_cabana')).cantidad, 0);
    });

    await t.test('Protege el contacto y conserva el rango en hora chilena al cruzar el año', async () => {
        await db.exec('set role authenticated');
        const { bloqueo_id: id } = await bloquear(2, inicio, fin);
        const detalle = await consultar(id);
        assert.equal(detalle.cabana, 2);
        assert.equal(detalle.desde, inicio);
        assert.equal(detalle.hasta, fin);
        assert.equal(detalle.correo, 'prueba@example.org');
        assert.equal(detalle.telefono, '+56912345678');
        await assert.rejects(db.query('select * from private.haiku_esperas_calendario'), denegado);
        await db.exec("set test.permisos='cabanas.ver,cabanas.bloquear'");
        await assert.rejects(consultar(id), denegado);
        await db.exec("reset role; set test.permisos='cabanas.ver,cabanas.bloquear,reservas.ver,reservas.crear'");
        const registro = await uno(`select b.*, e.vence_en-b.bloqueado_en between interval '120 minutes'
            and interval '121 minutes' as duracion_correcta from public.bloqueos_cabana b
            join private.haiku_esperas_calendario e on e.bloqueo_id=b.id where b.id=$1`, [id]);
        assert.ok(registro.duracion_correcta);
        assert.equal(registro.estado, 'activo');
        assert.doesNotMatch(registro.motivo + registro.observaciones, /Ficticio|prueba@|56912345678/);
    });

    await t.test('Impide el doble uso y permite relevo al día de salida', async () => {
        for (const tipo of ['tentativa', 'manual', 'fuera_servicio']) {
            await assert.rejects(bloquear(2, inicio, fin, tipo), /ya tiene/);
            await assert.rejects(bloquear(2, '2100-01-01', '2100-01-04', tipo), /ya tiene/);
        }
        await bloquear(2, '2099-12-30', inicio, 'manual');
        await bloquear(2, fin, '2100-01-03', 'fuera_servicio');
        await db.exec(`insert into public.reserva_estadias
            select id,'2099-12-30','2100-01-01','alojamiento','confirmada',null from public.cabanas where numero=3;
            insert into public.reserva_estadias
            select id,'2099-12-31','2099-12-31','fullday','confirmada',null from public.cabanas where numero=4;`);
        await assert.rejects(bloquear(3, inicio, fin), /ya tiene/);
        await bloquear(3, '2100-01-01', fin, 'manual');
        await assert.rejects(bloquear(4, inicio, fin), /ya tiene/);
        await db.exec("update public.reserva_estadias set fullday_liberado_en=now() where tipo_estadia='fullday'");
        await bloquear(4, inicio, fin, 'fuera_servicio');
    });

    await t.test('La liberación manual y el vencimiento limpian los contactos sin alterar otros bloqueos', async () => {
        const anticipada = (await bloquear(5, inicio, fin)).bloqueo_id;
        const caduca = (await bloquear(6, inicio, fin)).bloqueo_id;
        await db.query(`update public.bloqueos_cabana set estado='liberado',liberado_por=auth.uid(),
            liberado_en=now() where id=$1`, [anticipada]);
        await db.query(`update private.haiku_esperas_calendario set vence_en=now()-interval '1 minute'
            where bloqueo_id=$1`, [caduca]);
        assert.equal(await consultar(anticipada), null);
        assert.equal(await consultar(caduca), null);
        const otros = async () => (await db.query(`select * from public.bloqueos_cabana
            where id<>$1 order by id`, [caduca])).rows;
        const antes = await otros();
        await vencer();
        await vencer();
        assert.deepEqual(await otros(), antes);
        const b = await uno('select * from public.bloqueos_cabana where id=$1', [caduca]);
        assert.equal(b.estado, 'liberado');
        assert.ok(b.liberado_en);
        assert.equal(b.liberado_por, null);
        assert.deepEqual((await db.query(`select c.numero from private.haiku_esperas_calendario e
            join public.bloqueos_cabana b on e.bloqueo_id=b.id join public.cabanas c on b.cabana_id=c.id`)).rows,
        [{ numero: 2 }]);
        await bloquear(5, inicio, fin);
        await bloquear(6, inicio, fin);
    });
});
