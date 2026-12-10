const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const test = require('node:test');
const { PGlite } = require('@electric-sql/pglite');

const migrations = resolve(__dirname,'../supabase/migrations');
const sql = suffix => readFileSync(resolve(migrations,readdirSync(migrations).find(name => name.endsWith(suffix))), 'utf8');
const user = randomUUID(), cabin = randomUUID(), stay = randomUUID(), legacyStay = randomUUID();

test('el stock por lugar conserva el total y sigue préstamos, devoluciones y cargas', async () => {
    const db = new PGlite();
    try {
        await db.exec(`
            create role anon; create role authenticated;
            create schema private; create schema auth;
            grant usage on schema private,auth to authenticated;
            create function auth.uid() returns uuid language sql stable as
              $$select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid$$;
            create function private.haiku_usuario_activo() returns boolean language sql stable as
              $$select auth.uid() is not null$$;
            create function private.haiku_tiene_permiso(p text) returns boolean language sql stable as
              $$select auth.uid() is not null and (p in ('inventario.ver','revisiones.ver') or current_setting('qa.gestionar')='si')$$;
            create table public.roles(id uuid primary key default gen_random_uuid(),codigo text);
            create table public.permisos(id uuid primary key default gen_random_uuid(),codigo text,nombre text,descripcion text,categoria text);
            create table public.rol_permisos(rol_id uuid,permiso_id uuid);
            create table public.cabanas(id uuid primary key,numero smallint,activa boolean);
            create table public.reserva_estadias(id uuid primary key,cabana_id uuid references public.cabanas,
              fecha_salida date,estado_estadia text);
            grant select on public.reserva_estadias to authenticated;
            insert into public.cabanas values ('${cabin}',3,true);
            insert into public.reserva_estadias values ('${stay}','${cabin}','2026-12-12','hospedada'),
              ('${legacyStay}','${cabin}','2026-12-11','hospedada');
        `);
        await db.exec(sql('_haiku_inventario_v1.sql'));
        const checkout = sql('_checkout_recorrido_prestamos.sql');
        await db.exec(checkout.slice(checkout.indexOf('create table public.prestamos_estadia'),
            checkout.indexOf('create function private.haiku_notas_prestamos_estadia_v1')));
        await db.exec(checkout.slice(checkout.indexOf('create function public.haiku_guardar_prestamo_estadia_v1'),
            checkout.indexOf('grant execute on function public.haiku_guardar_prestamo_estadia_v1') +
            'grant execute on function public.haiku_guardar_prestamo_estadia_v1(uuid,text,jsonb) to authenticated;'.length));
        await db.exec(`select set_config('request.jwt.claim.sub','${user}',false),set_config('qa.gestionar','si',false);
            insert into private.haiku_inventario_articulos(codigo,descripcion,categoria,stock_minimo,entradas) values
              ('LEN30','Batas','Lencería',0,30),('LEN18','Sábanas king','Lencería',0,20),
              ('MC12','1 tabla de madera','Menaje cabañas',0,4),('AB02','Acondicionador','Amenities de baño',0,2),
              ('PL28','Bolsas blancas','Productos de limpieza',0,0);
            set role authenticated;`);
        const prestamo = (id,campo,valor,estadia = stay) => db.query(
            'select public.haiku_guardar_prestamo_estadia_v1($1,$2,$3::jsonb)',[estadia,campo,{id,area:'bano',origen:'manual',...valor}]);
        await prestamo('batas','prestamo',{label:'Batas',cantidad:2},legacyStay);
        await db.exec('reset role');
        await db.exec(sql('_haiku_stock_por_ubicacion.sql'));
        await db.exec(sql('_haiku_inventario_sectores.sql'));
        await db.exec(sql('_haiku_stock_procedencia_movimientos.sql'));
        await db.exec(sql('_haiku_stock_entregas_naifi.sql'));
        await db.exec('set role authenticated');
        const mover = (accion,payload,id = randomUUID()) => db.query('select public.haiku_stock_guardar_v1($1,$2::jsonb,$3)',[accion,payload,id]);
        const traslado = (origen,destino,articulos,id) => mover('traslado',{origen,destino,articulos},id);
        const contar = (destino,articulos,esperado = {}) => mover('conteo',{destino,articulos,esperado});
        const leer = async (p = 'todo') => (await db.query('select public.haiku_stock_leer_v1($1) datos',[p])).rows[0].datos;
        const saldo = async (codigo,ubicacion,vista) => (await leer(vista)).saldos.find(s => s.codigo===codigo && s.ubicacion===ubicacion)?.cantidad;
        const total = async codigo => (await db.query("select public.haiku_inventario_leer_v1('existencias') datos")).rows[0].datos
            .articulos.find(a => a.codigo === codigo).stock;

        assert.equal(await saldo('LEN30','sin_ubicar'),30);
        assert.equal(await saldo('MC12','sin_ubicar'),4);
        const general = (await db.query("select public.haiku_inventario_leer_v1('existencias') datos")).rows[0].datos;
        const ubicaciones = await leer();
        for (const datos of [general,ubicaciones]) {
            const articulos = new Map(datos.articulos.map(a => [a.codigo,a]));
            assert.deepEqual(datos.sectores.slice(0,3),['Cortesías','Préstamos','Amenities']);
            assert.equal(articulos.get('REC06').sector,'Cortesías');
            assert.equal(articulos.get('LEN30').sector,'Préstamos');
            assert.equal(articulos.get('LEN30').categoria,'Lencería');
            assert.equal(articulos.get('AB02').sector,'Amenities');
            assert.equal(articulos.get('MC12').descripcion,'Tabla de picar de madera');
            for (const codigo of ['REC19','REC20','REC21','REC22']) assert.equal(articulos.get(codigo).sector,'Préstamos');
        }
        await assert.rejects(prestamo('batas','prestamo',{label:'Batas',cantidad:3}),/Registra primero el stock/);
        await contar('limpia',{LEN30:20,LEN18:20,LEN32:16});
        await contar('recepcion',{LEN30:0,LEN32:0});
        await assert.rejects(contar('recepcion',{LEN30:1}),/Cambió el saldo/);
        const solicitud = randomUUID();
        await traslado('limpia','recepcion',{LEN30:16,LEN32:16},solicitud);
        await traslado('limpia','recepcion',{LEN30:16,LEN32:16},solicitud);
        assert.equal(await saldo('LEN30','recepcion','recepcion'),16);
        assert.equal(await saldo('LEN30','limpia','lavanderia'),4);
        assert.equal(await total('LEN30'),30);
        await assert.rejects(traslado('limpia','bodega',{LEN18:3,LEN30:8}),/stock suficiente/);
        assert.equal(await saldo('LEN18','limpia'),20);
        await traslado('limpia','cab:3',{LEN18:3});
        assert.equal(await saldo('LEN18','cab:3','cab:3'),3);
        await traslado('cab:3','sucia',{LEN18:2});
        await mover('entrada',{destino:'bodega',articulos:{PL28:30}});
        await traslado('bodega','recepcion',{PL28:12});
        await mover('salida',{origen:'recepcion',articulos:{PL28:2}});
        assert.equal(await saldo('PL28','bodega'),18);
        assert.equal(await saldo('PL28','recepcion'),10);
        assert.equal(await total('PL28'),28);
        const entrega = {origen:null,destino:'recepcion',articulos:{REC20:4},
            referencia_externa:'Bodega de la Sra. Naifi',fecha:'2026-12-10',responsable:'Recepción'};
        const solicitudEntrega = randomUUID();
        await mover('entrada',entrega,solicitudEntrega);
        await mover('entrada',entrega,solicitudEntrega);
        assert.equal(await saldo('REC20','recepcion'),4);
        assert.equal(await total('REC20'),4);
        const entrada = (await leer()).historial.find(m=>m.codigo==='REC20');
        assert.equal(entrada.origen,null);
        assert.equal(entrada.destino,'recepcion');
        assert.equal(entrada.referencia_externa,'Bodega de la Sra. Naifi');
        assert.equal(entrada.fecha_movimiento,'2026-12-10');
        assert.equal(entrada.responsable,'Recepción');
        await assert.rejects(mover('entrada',{...entrega,origen:'cab:3'}),/origen y destino/);
        await assert.rejects(traslado('recepcion','cab:3',{REC20:5}),/stock suficiente/);
        await mover('traslado',{origen:'recepcion',destino:'cab:3',articulos:{REC20:3},
            fecha:'2026-12-11',responsable:'Recepción'});
        assert.equal(await saldo('REC20','recepcion'),1);
        assert.equal(await saldo('REC20','cab:3'),3);
        assert.equal(await total('REC20'),4);
        const movimiento = (await leer()).historial.find(m=>m.codigo==='REC20');
        assert.equal(movimiento.origen,'recepcion');
        assert.equal(movimiento.destino,'cab:3');
        assert.equal(movimiento.fecha_movimiento,'2026-12-11');
        await mover('salida',{origen:'cab:3',destino:null,articulos:{REC20:1},referencia_externa:'Taller'});
        const salida = (await leer()).historial.find(m=>m.codigo==='REC20');
        assert.equal(salida.origen,'cab:3');
        assert.equal(salida.destino,null);
        assert.equal(salida.referencia_externa,'Taller');
        await assert.rejects(mover('conteo',{destino:'bodega_naifi',articulos:{REC20:1}}),/origen y destino/);

        const partida = {origen:'cab:3',destino:null,articulos:{REC20:1},referencia_externa:'Bodega de la Sra. Naifi'};
        const idPartida = randomUUID();
        await mover('salida',partida,idPartida);
        await mover('salida',partida,idPartida);
        await mover('salida',{...partida,origen:'recepcion'});
        await assert.rejects(mover('salida',{...partida,origen:'recepcion'}),/stock suficiente/);
        await mover('entrada',entrega);
        for (let i=0; i<41; i++) await contar('recepcion',{REC20:4},{REC20:4});
        const naifi = await leer('bodega_naifi');
        assert.deepEqual(naifi.articulos.map(({codigo,cantidad})=>[codigo,cantidad]),[['REC20',2]]);
        assert.deepEqual(naifi.historial.map(m=>m.origen),['recepcion','cab:3']);
        assert.deepEqual((await leer()).entregas_naifi,naifi);
        assert.equal(await saldo('REC20','bodega_naifi'),undefined);
        assert.equal(await saldo('REC20','recepcion'),4);
        assert.equal(await saldo('REC20','cab:3'),1);
        assert.equal(await total('REC20'),5);
        await prestamo('batas','devolucion',{label:'Batas',cantidad:1,total:2},legacyStay);
        assert.equal(await saldo('LEN30','recepcion'),16);
        await prestamo('batas','prestamo',{label:'Batas',cantidad:3});
        await prestamo('toallas_azules','prestamo',{label:'Toallas azules',cantidad:4});
        await prestamo('toallas_azules','prestamo',{label:'Toallas azules',cantidad:4});
        await assert.rejects(prestamo('toallas_azules','prestamo',{label:'Toallas azules',cantidad:17}),/stock suficiente/);
        assert.equal((await leer()).prestamos[0].cabana,3);
        assert.equal(await saldo('LEN32','recepcion'),12);
        assert.equal(await saldo('LEN32','estadia:'+stay),4);
        await prestamo('toallas_azules','devolucion',{label:'Toallas azules',cantidad:3,total:4});
        assert.equal(await saldo('LEN32','estadia:'+stay),1);
        await traslado('sucia','lavadora1',{LEN18:2,LEN32:2});
        await assert.rejects(traslado('sucia','lavadora1',{LEN32:1}),/ya tiene una carga/);
        await traslado('sucia','lavadora2',{LEN32:1});
        await prestamo('batas','devolucion',{label:'Batas',cantidad:3,total:3});
        await traslado('sucia','lavadora3',{LEN30:3});
        assert.equal(await saldo('LEN30','lavadora3'),3);
        await traslado('lavadora1','secando',{LEN18:2,LEN32:2});
        await traslado('secando','limpia',{LEN18:2,LEN32:2});
        assert.equal(await saldo('LEN32','limpia'),2);
        await assert.rejects(traslado('limpia','lavadora1',{LEN32:1}),/Carga desde ropa sucia/);
        await assert.rejects(traslado('recepcion','estadia:'+stay,{LEN32:1}),/lugares de origen y destino/);
        await assert.rejects(traslado('bodega','limpia',{PL28:1}),/Lencería/);
        await db.exec("select set_config('qa.gestionar','no',false)");
        await assert.rejects(contar('limpia',{LEN30:9}),/permiso/);
        await assert.rejects(db.query('select * from private.haiku_stock_ubicacion'),/permission denied/);
        await assert.rejects(db.query('select private.haiku_stock_entregas_naifi()'),/permission denied/);
        await db.exec('reset role; set role anon');
        await assert.rejects(leer(),/permission denied/);
        await assert.rejects(leer('bodega_naifi'),/permission denied/);
        await db.exec('reset role');
        await db.query('delete from public.reserva_estadias where id=$1',[stay]);
        assert.equal(await saldo('LEN32','sin_ubicar'),1);
        const {rows} = await db.query(`select a.codigo from private.haiku_inventario_articulos a
            left join private.haiku_stock_ubicacion s using(codigo) group by a.codigo,a.stock having coalesce(sum(s.cantidad),0)<>a.stock`);
        assert.deepEqual(rows,[]);
    } finally {
        await db.close();
    }
});
