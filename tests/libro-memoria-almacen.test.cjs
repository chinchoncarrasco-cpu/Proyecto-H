'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const fuente = fs.readFileSync(require.resolve('../js/supabase-libro-reserva-v1.js'), 'utf8');

// Un almacén transaccional de prueba para varias pestañas. Las solicitudes
// se resuelven en orden, incluso las escrituras añadidas desde onsuccess.
function almacenamiento() {
    const datos = new Map(), transacciones = [];
    const indexedDB = {open() {
        const apertura = {result: {close() {}, transaction(_, modo) {
            const tareas = [], operaciones = [];
            transacciones.push(operaciones);
            const agregar = (metodo, clave, valor) => {
                if (metodo !== 'get') assert.equal(modo, 'readwrite');
                const solicitud = {};
                operaciones.push([metodo, clave]);
                tareas.push(() => {
                    if (metodo === 'get') solicitud.result = structuredClone(datos.get(clave));
                    if (metodo === 'put') datos.set(clave, structuredClone(valor));
                    if (metodo === 'delete') datos.delete(clave);
                    if (metodo === 'clear') datos.clear();
                    solicitud.onsuccess?.();
                });
                return solicitud;
            };
            const tx = {objectStore: () => ({
                get: clave => agregar('get', clave), put: (valor, clave) => agregar('put', clave, valor),
                clear: () => agregar('clear'), delete: clave => agregar('delete', clave)
            })};
            queueMicrotask(() => {
                for (const tarea of tareas) tarea();
                tx.oncomplete();
            });
            return tx;
        }}};
        queueMicrotask(() => apertura.onsuccess());
        return apertura;
    }};
    return {datos, indexedDB, transacciones};
}

async function panel(base, {readonly = false, nativo = false, sinHuella = false} = {}) {
    const eventos = [], escuchas = new Map();
    const document = {readyState: 'complete', documentElement: {dataset: {hakuMobileAssistant: nativo ? '1' : ''}},
        getElementById: id => id === 'seccion-libro-reserva' ? {dataset:{libroModo: readonly ? 'informe-readonly' : ''}} : null};
    const ctx = vm.createContext({ArrayBuffer, Uint8Array, URL, structuredClone, console, document,
        addEventListener: (tipo, fn) => escuchas.set(tipo, fn),
        indexedDB: base.indexedDB, crypto: sinHuella ? undefined : webcrypto,
        dispatchEvent: e => eventos.push(e), CustomEvent: class {
            constructor(type, opt) { this.type = type; this.detail = opt?.detail; }
        }, setTimeout: f => queueMicrotask(f)});
    ctx.window = ctx;
    vm.runInContext(fuente.replace('function iniciar() {', `
        asegurarCssFidelidad = poblarSelector = actualizarPaginacion = renderizarHoja = () => {};
        leerConsulta = async buffer => {
            if (window.esperar) await window.esperar();
            return {nombres:['Mes'],version: new Uint8Array(buffer)[0]};
        };
        leerEnSegundoPlano = async () => ({nombres: ['Mes'], hojas: []});
        function iniciar() {`), ctx);
    const libro = ctx.HAIKU_LIBRO_RESERVA_V1;
    await libro.listo();
    const cargar = n => libro.cargarDesdeGoogle({name: 'Prueba.xlsx', size: 1,
        arrayBuffer: async () => Uint8Array.of(n).buffer});
    const sesion = (id, {activo=true, rol='administrador', permiso=true}={}) => {
        ctx.haikuSesion = id ? {auth:{id}, usuario:{activo}, roles:[{codigo:rol}]} : null;
        ctx.haikuTienePermiso = p => permiso && p === 'reservas.ver';
    };
    return {libro, eventos, cargar, sesion, ctx, emitir: evento => escuchas.get(evento)?.()};
}
const historial = id => ({version: 1, cambios: [{id}]});
const conflicto = error => error.lecturaCambiada === true;

test('primera revisión, cinco días sin abrir y F5 conservan la copia y sus pendientes sin fabricar novedades', async () => {
    const base = almacenamiento();
    const a = await panel(base);
    assert.equal(a.libro.memoriaPersistente, true);
    await a.cargar(1);
    const previo = await a.libro.leerCambiosDetectados();
    assert.deepEqual(structuredClone(previo), {version:1, cambios:[]});
    await a.libro.guardarCambiosDetectados(historial('pendiente'), previo);
    base.datos.get('actual').guardado_en = new Date(Date.now()-5*86400000).toISOString();
    const b = await panel(base);
    assert.equal(b.eventos.find(e=>e.type==='haiku:libro-vista-actualizada').detail.restaurado, true);
    await b.cargar(1);
    assert.equal(b.eventos.some(e=>e.type==='haiku:libro-version-cargada'), false);
    assert.deepEqual(await b.libro.leerCambiosDetectados(), historial('pendiente'));
    await b.cargar(2);
    assert.equal(b.eventos.filter(e=>e.type==='haiku:libro-version-cargada').length, 1);
    assert.deepEqual(await b.libro.leerCambiosDetectados(), historial('pendiente'));
});

test('dos pestañas que leyeron el mismo historial no se sobrescriben ni reabren un caso resuelto', async () => {
    const base = almacenamiento(), a = await panel(base);
    await a.cargar(1);
    await a.libro.guardarCambiosDetectados(historial('pendiente'));
    const b = await panel(base);
    const anterior = await b.libro.leerCambiosDetectados();
    const vacio = {version:1, cambios:[]};
    await a.libro.guardarCambiosDetectados(vacio, await a.libro.leerCambiosDetectados());
    assert.deepEqual(base.transacciones.at(-1), [['get','actual'],['get','cambios_detectados'],['put','cambios_detectados']]);
    await assert.rejects(b.libro.guardarCambiosDetectados(historial('obsoleto'), anterior), conflicto);
    assert.deepEqual(await b.libro.leerCambiosDetectados(), vacio);
    await b.libro.guardarCambiosDetectados(historial('nuevo'), await b.libro.leerCambiosDetectados());
    assert.deepEqual(await a.libro.leerCambiosDetectados(), historial('nuevo'));
});

for (const sinHuella of [false, true]) test('otra versión en otra pestaña invalida el guardado ' +
    (sinHuella ? 'por bytes' : 'por huella'), async () => {
    const base = almacenamiento(), a = await panel(base, {sinHuella});
    await a.cargar(1);
    const b = await panel(base, {sinHuella});
    const anterior = await a.libro.leerCambiosDetectados({comprobarCopia:true});
    await b.cargar(2);
    await assert.rejects(a.libro.leerCambiosDetectados({comprobarCopia:true}), conflicto);
    await assert.rejects(a.libro.guardarCambiosDetectados(historial('de otra versión'), anterior), conflicto);
    assert.equal(base.datos.has('cambios_detectados'), false);
});

test('una carga local posterior o quitar el Libro impiden resucitar pendientes en vuelo', async () => {
    const base = almacenamiento(), a = await panel(base);
    await a.cargar(1);
    const anterior = await a.libro.leerCambiosDetectados();
    await a.cargar(2);
    await assert.rejects(a.libro.guardarCambiosDetectados(historial('antiguo'), anterior), conflicto);
    const b = await panel(base);
    const actual = await a.libro.leerCambiosDetectados();
    await b.libro.limpiar();
    await assert.rejects(a.libro.guardarCambiosDetectados(historial('borrado'), actual), conflicto);
    assert.equal(base.datos.size, 0);
});

test('el informe de lectura y la WebView nativa siguen aislados del historial del panel', async () => {
    const base = almacenamiento();
    for (const modo of [{readonly:true},{nativo:true}]) {
        const a = await panel(base, modo);
        assert.equal(a.libro.memoriaPersistente, false);
        await a.cargar(1);
        await a.libro.guardarCambiosDetectados(historial('privado'), null);
        assert.equal(await a.libro.leerCambiosDetectados(), null);
    }
    assert.equal(base.transacciones.length, 0);
});

const primera = '10000000-1111-4000-8000-000000000001';
const segunda = '10000000-1111-4000-8000-000000000002';
const vacio = {version:1, cambios:[]};
test('el primer administrador autorizado recibe ambas claves antiguas una sola vez y sin tocar el XLSX', async () => {
    const base = almacenamiento(), p = await panel(base);
    await p.cargar(1); await p.cargar(2);
    const actual = base.datos.get('actual'), anterior = base.datos.get('anterior');
    base.datos.set('cambios_detectados', historial('heredado'));
    base.datos.set('avisos_cancelacion_cerrados', ['firma']);
    for (const [id, opciones] of [[null],['invalido'],[primera,{activo:false}],
            [primera,{rol:'recepcion'}],[primera,{permiso:false}]]) {
        p.sesion(id, opciones);
        assert.deepEqual(structuredClone(await p.libro.leerCambiosDetectados()), vacio);
        assert.deepEqual(structuredClone(await p.libro.leerAvisosCancelacionCerrados()), []);
        await p.libro.guardarCambiosDetectados(historial('ajeno'));
        assert.deepEqual(base.datos.get('cambios_detectados'), historial('heredado'));
    }
    p.sesion(primera);
    assert.deepEqual(await p.libro.leerAvisosCancelacionCerrados(), ['firma']);
    assert.deepEqual(await p.libro.leerCambiosDetectados(), historial('heredado'));
    assert.equal(base.datos.has('cambios_detectados'), false);
    assert.equal(base.datos.has('avisos_cancelacion_cerrados'), false);
    const b = await panel(base); b.sesion(segunda);
    assert.deepEqual(structuredClone(await b.libro.leerCambiosDetectados()), vacio);
    assert.deepEqual((await b.libro.leerAvisosCancelacionCerrados()) ?? [], []);
    await b.libro.guardarCambiosDetectados(historial('otra'));
    await b.libro.cerrarAvisoCancelacion('otra firma');
    assert.deepEqual(await p.libro.leerCambiosDetectados(), historial('heredado'));
    assert.deepEqual(await p.libro.leerAvisosCancelacionCerrados(), ['firma']);
    assert.equal(base.datos.get('actual'), actual);
    assert.equal(base.datos.get('anterior'), anterior);
    p.sesion(segunda);
    assert.deepEqual(await p.libro.leerCambiosDetectados(), historial('otra'));
    assert.deepEqual(await p.libro.leerAvisosCancelacionCerrados(), ['otra firma']);
    await b.libro.limpiar();
    p.sesion(primera);
    assert.deepEqual(await p.libro.leerCambiosDetectados(), historial('heredado'));
    assert.deepEqual(await p.libro.leerAvisosCancelacionCerrados(), ['firma']);
});

test('un cambio de cuenta durante la lectura o el guardado impide divulgar o sustituir pendientes', async () => {
    const base = almacenamiento(), p = await panel(base);
    await p.cargar(1);
    p.sesion(primera);
    const lectura = p.libro.leerCambiosDetectados();
    p.sesion(segunda);
    await assert.rejects(lectura, conflicto);
    p.sesion(primera);
    const previo = await p.libro.leerCambiosDetectados();
    const escritura = p.libro.guardarCambiosDetectados(historial('solo A'), previo);
    p.sesion(segunda);
    await assert.rejects(escritura, conflicto);
    await assert.rejects(p.libro.guardarCambiosDetectados(historial('solo A'), previo), conflicto);
    assert.deepEqual(structuredClone(await p.libro.leerCambiosDetectados()), vacio);
    const cierre = p.libro.cerrarAvisoCancelacion('solo B');
    p.sesion(primera);
    await assert.rejects(cierre, conflicto);
    assert.deepEqual((await p.libro.leerAvisosCancelacionCerrados()) ?? [], []);
    const lista = historial('lista A');
    await p.libro.guardarCambiosDetectados(lista, previo);
    await assert.rejects(p.libro.guardarCambiosDetectados(historial('obsoleta'), previo), conflicto);
    const leida = await p.libro.leerCambiosDetectados();
    p.sesion(segunda);
    await assert.rejects(p.libro.guardarCambiosDetectados(lista), conflicto);
    await assert.rejects(p.libro.guardarCambiosDetectados(leida), conflicto);
    assert.deepEqual(structuredClone(await p.libro.leerCambiosDetectados()), vacio);
});

for (const sinHuella of [true,false]) test('WebView compara dos versiones en sesión y preserva el disco del visor, sin huella '+sinHuella, async()=>{
    const base = almacenamiento(), a = await panel(base,{nativo:true,sinHuella});
    a.sesion(primera);
    assert.equal(a.libro.memoriaDeSesion,true);
    assert.equal(a.libro.memoriaPersistente,false);
    await a.cargar(1);
    const registro = await a.libro.leerCambiosDetectados();
    await a.libro.guardarCambiosDetectados(historial('temporal'), registro);
    await assert.rejects(a.libro.guardarCambiosDetectados(historial('obsoleto'), registro), conflicto);
    assert.equal(await a.libro.consultarIndice('anterior'),null);
    await a.cargar(2);
    await a.cargar(2);
    const lectura = await a.libro.crearLectura();
    assert.equal((await lectura.consultarIndice('anterior')).version,1);
    assert.equal((await a.libro.consultarIndice('anterior')).version,1);
    assert.equal((await a.libro.consultarIndice('actual')).version,2);
    assert.equal(a.eventos.filter(e=>e.type==='haiku:libro-version-cargada').length,1);
    assert.deepEqual(structuredClone(await a.libro.leerCambiosDetectados()),historial('temporal'));
    await a.libro.cerrarAvisoCancelacion('cerrada');
    a.emitir('haiku:memoria-fin-sesion');
    assert.equal(a.libro.estado().cargado,false);
    await assert.rejects(lectura.consultarHoja('Mes'),conflicto);
    a.sesion(segunda);
    assert.deepEqual(structuredClone(await a.libro.leerCambiosDetectados()),vacio);
    assert.equal((await a.libro.leerAvisosCancelacionCerrados()).length,0);
    await a.cargar(3);
    assert.equal(await a.libro.consultarIndice('anterior'),null);
    assert.equal(base.transacciones.length,0);
});

test('WebView descarta el resultado pendiente al cambiar de cuenta, incluso antes del evento de sesión', async()=>{
    const base = almacenamiento(), a = await panel(base,{nativo:true});
    a.sesion(primera);
    await a.cargar(1);
    const lectura = await a.libro.crearLectura(), registro = await a.libro.leerCambiosDetectados();
    const inicio = Promise.withResolvers(), terminar = Promise.withResolvers();
    a.ctx.esperar = () => {inicio.resolve();return terminar.promise;};
    const resultado = lectura.consultarHoja('Mes');
    await inicio.promise;
    a.sesion(segunda);
    terminar.resolve();
    await assert.rejects(resultado,conflicto);
    await assert.rejects(lectura.consultarHojas(['Mes']),conflicto);
    await assert.rejects(a.libro.guardarCambiosDetectados(historial('ajeno'),registro),conflicto);
    assert.equal(a.libro.estado().cargado,false);
    assert.equal(base.transacciones.length,0);
});
