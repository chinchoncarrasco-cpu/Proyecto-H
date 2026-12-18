// Carga los dos módulos de producción en una VM sin red y simula PostgREST.
const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const fecha = '2026-12-18';
const usuario = 'operador';
const cabana = { id: 'cab-8', numero: 8, activa: true };

function escenario(tipo, previa) {
    const local = {};
    const operaciones = [];
    const revisiones = previa ? [{
        id: 'anterior', fecha, cabana_id: cabana.id, tipo_revision: tipo, es_repaso: false,
        estado: 'en_proceso', resultado: null, observaciones: 'Conservar', detalle_bano: 'Sin cambios'
    }] : [];
    const tablas = { cabanas: [cabana], revisiones_cabana: revisiones, revision_items: [],
        checklist_items: [{ id: 'item-1', activo: true, categoria: 'Baño', nombre: 'Toalla' }] };
    let fallar = false;
    function from(tabla) {
        assert.ok(Object.hasOwn(tablas, tabla), tabla);
        let accion = 'select', payload;
        const filtros = [];
        const consulta = {
            select() { return this; }, limit() { return this; }, order() { return this; },
            eq(k, v) { filtros.push(f => f[k] === v); return this; },
            neq(k, v) { filtros.push(f => f[k] !== v); return this; },
            in(k, lista) { filtros.push(f => lista.includes(f[k])); return this; },
            insert(datos) { accion = 'insert'; payload = datos; return this; },
            update(datos) { accion = 'update'; payload = datos; return this; },
            single() { return ejecutar('una'); }, maybeSingle() { return ejecutar('opcional'); },
            then(ok, error) { return ejecutar('varias').then(ok, error); }
        };
        async function ejecutar(modo) {
            operaciones.push({ tabla, accion, payload });
            let filas = tablas[tabla].filter(f => filtros.every(fn => fn(f)));
            if (accion === 'insert') {
                filas = [{ id: 'nueva', es_repaso: false, ...payload }];
                tablas[tabla].push(filas[0]);
            } else if (accion === 'update') {
                if (fallar) return { error: new Error('Fallo simulado') };
                filas.forEach(f => Object.assign(f, payload));
            }
            if (modo === 'una' && filas.length !== 1) return { error: new Error('Fila no encontrada') };
            return { data: structuredClone(modo === 'varias' ? filas : filas[0] ?? null), error: null };
        }
        return consulta;
    }
    const entorno = vm.createContext({
        console: { log() {}, error: console.error }, addEventListener() {},
        document: { readyState: 'complete', getElementById: () => null, addEventListener() {}, dispatchEvent() {} },
        CustomEvent: class {}, localStorage: { getItem: () => null },
        fechaSeleccionada: fecha, obtenerDatosDia: () => ({ cabanas: { 8: local } }),
        haikuSesion: { auth: { id: usuario } },
        haikuSupabase: { from, auth: { getUser: async () => ({ data: { user: { id: usuario } } }) } },
        HAIKU_CABANAS_SITES_V1: {},
        HAIKU_REPASO_CHECKLIST_V1: { sections: [{ category: 'Baño', items: [{ id: '1', label: 'Toalla' }] }] }
    });
    entorno.window = entorno;
    const repaso = tipo === 'repaso';
    const archivo = repaso ? 'supabase-repaso-v2.js' : 'supabase-aseo-revision-v1.js';
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'js', archivo), 'utf8'), entorno, { filename: archivo });
    const api = repaso ? entorno.HAIKU_REPASO_V2 : entorno.HAIKU_REVISION_SUPABASE_V1;
    return {
        guardar: valor => api.guardarEstadoRevision('8', valor, fecha),
        fallo() { fallar = true; },
        ciclo: () => repaso ? local.repasoRevision : local.revisionCompletaCiclo,
        escrituras: () => operaciones.filter(o => o.accion !== 'select'),
        operaciones, revisiones
    };
}

for (const tipo of ['completa', 'repaso']) {
    for (const previa of [false, true]) {
        test(tipo + (previa ? ' existente conserva observaciones' : ' nueva nace lista en una escritura'), async () => {
            const s = escenario(tipo, previa);
            await s.guardar('lista');
            await new Promise(setImmediate);
            assert.deepEqual(s.escrituras().map(o => o.accion), [previa ? 'update' : 'insert']);
            assert.equal(s.operaciones.at(-1).accion, previa ? 'update' : 'insert', 'sin recargar después de confirmar');
            assert.equal(s.revisiones.length, 1);
            const r = s.revisiones[0];
            assert.equal(r.cabana_id, cabana.id);
            assert.equal(r.fecha, fecha);
            assert.equal(r.tipo_revision, tipo);
            assert.equal(r.revisado_por, usuario);
            assert.equal(r.estado, 'completada');
            assert.equal(r.resultado, 'lista');
            assert.ok(r.finalizado_en);
            assert.equal(s.ciclo().id, r.id);
            assert.equal(s.ciclo().resultado, 'lista');
            if (previa) {
                assert.equal(r.observaciones, 'Conservar');
                assert.equal(r.detalle_bano, 'Sin cambios');
            }
        });
    }
    test(tipo + ' mantiene el último estado confirmado si falla la actualización', async () => {
        const s = escenario(tipo, true);
        await s.guardar('lista');
        s.fallo();
        await assert.rejects(s.guardar('pendiente'), /Fallo simulado/);
        await new Promise(setImmediate);
        assert.deepEqual(s.escrituras().map(o => o.accion), ['update', 'update']);
        assert.equal(s.ciclo().resultado, 'lista');
        assert.equal(s.revisiones[0].resultado, 'lista');
    });
}
