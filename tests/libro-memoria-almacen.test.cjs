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
                    if (metodo === 'clear') datos.clear();
                    solicitud.onsuccess?.();
                });
                return solicitud;
            };
            const tx = {objectStore: () => ({
                get: clave => agregar('get', clave), put: (valor, clave) => agregar('put', clave, valor),
                clear: () => agregar('clear')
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
    const eventos = [];
    const document = {readyState: 'complete', documentElement: {dataset: {hakuMobileAssistant: nativo ? '1' : ''}},
        getElementById: id => id === 'seccion-libro-reserva' ? {dataset:{libroModo: readonly ? 'informe-readonly' : ''}} : null};
    const ctx = vm.createContext({ArrayBuffer, Uint8Array, URL, structuredClone, console, document,
        indexedDB: base.indexedDB, crypto: sinHuella ? undefined : webcrypto,
        dispatchEvent: e => eventos.push(e), CustomEvent: class {
            constructor(type, opt) { this.type = type; this.detail = opt?.detail; }
        }, setTimeout: f => queueMicrotask(f)});
    ctx.window = ctx;
    vm.runInContext(fuente.replace('function iniciar() {', `
        asegurarCssFidelidad = poblarSelector = actualizarPaginacion = renderizarHoja = () => {};
        leerEnSegundoPlano = async () => ({nombres: ['Mes'], hojas: []});
        function iniciar() {`), ctx);
    const libro = ctx.HAIKU_LIBRO_RESERVA_V1;
    await libro.listo();
    const cargar = n => libro.cargarDesdeGoogle({name: 'Prueba.xlsx', size: 1,
        arrayBuffer: async () => Uint8Array.of(n).buffer});
    return {libro, eventos, cargar};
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
