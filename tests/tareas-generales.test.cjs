const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { parseHTML } = require('linkedom');
const source = fs.readFileSync(require('node:path').join(__dirname, '../js/haiku-tareas-generales-v1.js'), 'utf8');
const esperar = () => new Promise(resolve => setImmediate(resolve));
const diferida = () => { let resolver; return { promesa: new Promise(r => { resolver = r; }), resolver: v => resolver(v) }; };
const tarea = (fecha = '2026-01-19', extra = {}) => ({ fecha_operativa: fecha, tipo: 'jardines_terraza', titulo: 'Jardines y terraza', descripcion: 'Sra. Naifi', encargado: 'Camila', revisor: 'Felipe', estado: 'pendiente', revision: 1, ...extra });
const datos = (fecha, extra = {}) => ({ fecha, puede_editar: true, puede_verificar: true, tareas: [tarea(fecha)], anteriores: [], ...extra });
const rellenar = (e, nombre, valor) => {
    const campo = e.document.querySelector(`[data-tg-field="${nombre}"]`);
    campo.value = valor; campo.dispatchEvent(new e.window.Event('input', { bubbles: true }));
};
const elegirEstado = (e, accion) => {
    const selector = e.document.querySelector('[data-tg-state]');
    // Linkedom sólo ofrece el getter de value; el navegador real tiene setter.
    Object.defineProperty(selector, 'value', { value: accion, writable: true, configurable: true });
    selector.dispatchEvent(new e.window.Event('change', { bubbles: true }));
};
const terminar = async () => { for (let i = 0; i < 6; i++) await esperar(); };

async function entorno(handler, { AbortSignal } = {}) {
    const dom = parseHTML('<html><body><section id="cabinsGeneralTasks"></section></body></html>');
    const document = dom.document;
    const eventos = new EventTarget();
    const window = { crypto: webcrypto, Event: dom.Event, addEventListener: eventos.addEventListener.bind(eventos), dispatchEvent: eventos.dispatchEvent.bind(eventos) };
    const llamadas = [], almacen = new Map();
    let canalEliminado = 0;
    window.haikuSesion = { auth: { id: 'usuario-a' } };
    const apiCliente = {
        rpc: (nombre, args) => {
            llamadas.push({ nombre, args: structuredClone(args) });
            const responder = async signal => handler ? handler(nombre, args, almacen, signal) : { data: almacen.get(args.p_fecha) || datos(args.p_fecha) };
            return AbortSignal ? { abortSignal: responder } : responder();
        },
        channel: () => ({ on() { return this; }, subscribe() { return this; } }),
        removeChannel: () => { canalEliminado++; }
    };
    window.haikuSupabase = apiCliente;
    const contexto = vm.createContext({ window, document, fechaSeleccionada: '2026-01-19', console, Intl, Date, setTimeout, clearTimeout, AbortSignal });
    vm.runInContext(source, contexto);
    await esperar(); await esperar();
    return { window, document, contexto, api: window.HAIKU_TAREAS_GENERALES_V1, llamadas, almacen, canalEliminado: () => canalEliminado };
}

test('sólo confirma datos remotos y escapa nombres y notas al construir el DOM', async () => {
    const e = await entorno((n, a) => ({ data: datos(a.p_fecha, { tareas: [tarea(a.p_fecha, { encargado: '<img src=x onerror=alert(1)>', nota: '<script>falla()</script>' })] }) }));
    assert.equal(e.api.contexto().datos.tareas.length, 1);
    assert.equal(e.document.querySelector('img'), null);
    assert.equal(e.document.querySelector('script'), null);
    assert.match(e.document.querySelector('input[name="encargado"]').value, /<img/);
    assert.match(e.document.querySelector('textarea').innerHTML, /&lt;script&gt;/);
    assert.equal(e.llamadas.some(c => c.nombre.includes('guardar')), false);
});

test('una lectura vencida reintenta una vez y deja actualizar si vuelve a vencer', async () => {
    const plazos = [];
    const e = await entorno((nombre, args, _, signal) => {
        assert.equal(nombre, 'haiku_tareas_generales_dia_v1');
        if (plazos.length > 2) return { data: datos(args.p_fecha) };
        return new Promise(resolve => signal.addEventListener('abort', () => resolve({ error: { message: 'AbortError' } })));
    }, { AbortSignal: { timeout(ms) {
        assert.equal(ms, 7_000);
        const control = new AbortController(); plazos.push(control); return control.signal;
    } } });
    assert.match(e.document.querySelector('.tg-meta').textContent, /Cargando/);
    const lectura = e.api.cargar('2026-01-19', { forzar: true });
    plazos[0].abort(); await esperar();
    assert.equal(e.llamadas.length, 2);
    plazos[1].abort(); await lectura;
    assert.match(e.document.querySelector('.tg-error').textContent, /tardó demasiado.*Actualizar/);
    await e.api.cargar('2026-01-19', { forzar: true });
    assert.equal(e.document.querySelector('.tg-error'), null);
    assert.equal(e.llamadas.length, 3);
    assert.equal(e.api.contexto().datos.tareas.length, 1);
});

test('una lectura atrasada de otro día nunca reemplaza el día seleccionado', async () => {
    const anterior = diferida();
    const e = await entorno((n, a) => a.p_fecha === '2026-01-18' ? anterior.promesa : { data: datos(a.p_fecha) });
    const p = e.api.cargar('2026-01-18');
    await e.api.cargar('2026-01-20');
    anterior.resolver({ data: datos('2026-01-18') }); await p;
    assert.equal(e.api.contexto().fecha, '2026-01-20');
    assert.equal(e.document.querySelector('[data-tg-key]').dataset.tgKey, '2026-01-20:jardines_terraza');
});

test('cambiar de cuenta invalida lecturas, borradores y canal de la cuenta anterior', async () => {
    const anterior = diferida(); let bloquear = false;
    const e = await entorno((n, a) => bloquear ? anterior.promesa : { data: datos(a.p_fecha) });
    bloquear = true; const p = e.api.cargar('2026-01-19', { forzar: true });
    e.window.haikuSesion = { auth: { id: 'usuario-b' } }; bloquear = false;
    await e.api.cargar('2026-01-20');
    anterior.resolver({ data: datos('2026-01-19', { tareas: [tarea('2026-01-19', { encargado: 'Dato de cuenta anterior' })] }) }); await p;
    assert.equal(e.api.contexto().usuario, 'usuario-b');
    assert.equal(e.api.contexto().fecha, '2026-01-20');
    assert.doesNotMatch(e.document.body.textContent, /Dato de cuenta anterior/);
    assert.equal(e.canalEliminado(), 1);
});

test('doble pulsación usa un solo writer y el estado no cambia antes de la confirmación', async () => {
    const escritura = diferida(); let confirmada = false;
    const e = await entorno((n, a) => n.includes('guardar') ? escritura.promesa : { data: datos(a.p_fecha, { tareas: [tarea(a.p_fecha, { estado: confirmada ? 'en_curso' : 'pendiente', revision: confirmada ? 2 : 1 })] }) });
    const a = e.api.guardar('2026-01-19:jardines_terraza', 'iniciar');
    const b = e.api.guardar('2026-01-19:jardines_terraza', 'iniciar');
    await b;
    assert.equal(e.llamadas.filter(c => c.nombre.includes('guardar')).length, 1);
    assert.equal(e.api.contexto().datos.tareas[0].estado, 'pendiente');
    confirmada = true; escritura.resolver({ data: { tarea: tarea('2026-01-19', { estado: 'en_curso', revision: 2 }) } }); await a;
    assert.equal(e.api.contexto().datos.tareas[0].estado, 'en_curso');
    assert.match(e.document.body.textContent, /Tarea iniciada/);
});

test('si cambia el día mientras guarda, la respuesta no devuelve la interfaz al día anterior', async () => {
    const escritura = diferida();
    const e = await entorno((n, a) => n.includes('guardar') ? escritura.promesa : { data: datos(a.p_fecha) });
    const p = e.api.guardar('2026-01-19:jardines_terraza', 'iniciar');
    await e.api.cargar('2026-01-20');
    escritura.resolver({ data: { tarea: tarea('2026-01-19', { revision: 2 }) } }); await p;
    assert.equal(e.api.contexto().fecha, '2026-01-20');
    assert.equal(e.api.contexto().datos.fecha, '2026-01-20');
});

test('un rechazo no muestra éxito y un fallo de transporte conserva el mismo UUID al reintentar', async () => {
    let intentos = 0;
    const e = await entorno((n, a) => {
        if (!n.includes('guardar')) return { data: datos(a.p_fecha) };
        if (++intentos === 1) throw new Error('Conexión interrumpida');
        return { data: { tarea: tarea(a.p_fecha, { revision: 2 }) } };
    });
    await e.api.guardar('2026-01-19:jardines_terraza', 'iniciar');
    assert.doesNotMatch(e.document.body.textContent, /Tarea iniciada/);
    await e.api.guardar('2026-01-19:jardines_terraza', '', {}, true);
    const escrituras = e.llamadas.filter(c => c.nombre.includes('guardar'));
    assert.equal(escrituras.length, 2);
    assert.deepEqual(escrituras[0].args, escrituras[1].args);
});

test('una actualización mientras escribe exige revisar el conflicto antes de guardar', async () => {
    let revision = 1;
    const e = await entorno((n, a) => ({ data: datos(a.p_fecha, { tareas: [tarea(a.p_fecha, { revision })] }) }));
    const raiz = e.document.querySelector('#cabinsGeneralTasks');
    raiz.insertAdjacentHTML('beforeend', '<input id="edicion">');
    e.document.activeElement = e.document.querySelector('#edicion');
    revision = 2; await e.api.cargar('2026-01-19', { forzar: true });
    assert.equal(e.document.querySelector('[data-tg-key]').dataset.tgRevision, '1');
    await e.api.guardar('2026-01-19:jardines_terraza', 'asignar', { encargado: 'Nombre obsoleto' });
    assert.equal(e.llamadas.filter(c => c.nombre.includes('guardar')).length, 0);
    assert.equal(e.document.querySelector('[data-tg-key]').dataset.tgRevision, '2');
});

test('sólo lectura bloquea el writer incluso si se invoca directamente', async () => {
    const e = await entorno((n, a) => ({ data: datos(a.p_fecha, { puede_editar: false, puede_verificar: false }) }));
    await e.api.guardar('2026-01-19:jardines_terraza', 'verificar');
    assert.equal(e.llamadas.filter(c => c.nombre.includes('guardar')).length, 0);
});

test('un refresco conserva el botón enfocado para no interrumpir la pulsación', async () => {
    const e = await entorno();
    const boton = e.document.querySelector('[data-tg-save-assignment]');
    e.document.activeElement = boton;
    await e.api.cargar('2026-01-19', { forzar: true });
    assert.equal(e.document.querySelector('[data-tg-save-assignment]'), boton);
});

test('el historial termina de mostrarse aunque su botón conserve el foco', async () => {
    const e = await entorno((n, a) => ({ data: n.includes('historial') ? [{ titulo: 'Jardines', accion: 'asignar', actor_nombre: 'Felipe', creado_en: '2026-01-19T12:00:00Z', detalle: { encargado: 'Camila' } }] : datos(a.p_fecha) }));
    e.document.querySelector('[data-tg-open]').dispatchEvent(new e.window.Event('click', { bubbles: true }));
    e.document.activeElement = e.document.querySelector('[data-tg-open]');
    await e.api.historial('2026-01-19', 'jardines_terraza');
    assert.match(e.document.querySelector('.tg-history').textContent, /Asignación guardada/);
    assert.match(e.document.querySelector('.tg-history').textContent, /Camila/);
});

test('asignación, estado y nota se completan en la misma fila sin abrir un detalle', async () => {
    let actual = tarea();
    const e = await entorno((n, a) => {
        if (!n.includes('guardar')) return { data: datos(a.p_fecha, { tareas: [actual] }) };
        actual = { ...actual, ...(a.p_accion === 'asignar' ? a.p_datos : {}), revision: actual.revision + 1 };
        return { data: { tarea: actual } };
    });
    const input = (nombre, valor) => {
        const campo = e.document.querySelector(`[data-tg-field="${nombre}"]`);
        campo.value = valor; campo.dispatchEvent(new e.window.Event('input', { bubbles: true }));
    };
    assert.equal(e.document.querySelector('.tg-detail'), null);
    assert.ok(e.document.querySelector('.tg-row input[name="encargado"]'));
    assert.ok(e.document.querySelector('.tg-row input[name="revisor"]'));
    assert.ok(e.document.querySelector('.tg-row textarea'));
    assert.equal(e.document.querySelector('[data-tg-save-assignment]').disabled, true);
    input('nota', 'Revisar la terraza.'); input('encargado', 'Scarla'); input('revisor', 'Renata');
    assert.equal(e.document.querySelector('[data-tg-save-assignment]').disabled, false);
    assert.equal(e.document.querySelector('[data-tg-state]').disabled, false);
    e.document.querySelector('[data-tg-assignment]').dispatchEvent(new e.window.Event('submit', { bubbles: true, cancelable: true }));
    await esperar(); await esperar();
    const escritura = e.llamadas.find(c => c.nombre.includes('guardar'));
    assert.equal(escritura.args.p_accion, 'asignar');
    assert.deepEqual(escritura.args.p_datos, { encargado: 'Scarla', revisor: 'Renata' });
    assert.equal(e.document.querySelector('textarea').value, 'Revisar la terraza.');
    assert.equal(e.document.querySelector('[data-tg-state]').disabled, false);
});

test('el selector de estado conserva el foco mientras llega una actualización remota', async () => {
    const e = await entorno();
    const selector = e.document.querySelector('[data-tg-state]');
    e.document.activeElement = selector;
    await e.api.cargar('2026-01-19', { forzar: true });
    assert.equal(e.document.querySelector('[data-tg-state]'), selector);
});

test('después de guardar una nota permite pasar de En curso a Realizada con revisor pendiente', async () => {
    let actual = tarea('2026-01-19', { estado: 'en_curso' });
    const e = await entorno((n, a) => {
        if (!n.includes('guardar')) return { data: datos(a.p_fecha, { tareas: [actual] }) };
        actual = { ...actual, ...a.p_datos, revision: actual.revision + 1, ...(a.p_accion === 'realizar' ? { estado: 'realizada' } : {}) };
        return { data: { tarea: actual } };
    });
    rellenar(e, 'revisor', 'FC'); rellenar(e, 'nota', 'Revisar el jardín.');
    await e.api.guardar('2026-01-19:jardines_terraza', 'nota', { nota: 'Revisar el jardín.' });
    assert.equal(e.document.querySelector('[data-tg-state]').disabled, false);
    assert.match(e.document.querySelector('[data-tg-state-hint]').textContent, /primero la asignación/);
    elegirEstado(e, 'realizar'); await terminar();
    const escrituras = e.llamadas.filter(c => c.nombre.includes('guardar'));
    assert.deepEqual(escrituras.map(c => c.args.p_accion), ['nota', 'asignar', 'realizar']);
    assert.deepEqual(escrituras.map(c => c.args.p_revision), [1, 2, 3]);
    assert.equal(actual.estado, 'realizada'); assert.equal(actual.revisor, 'FC');
    assert.equal(actual.nota, 'Revisar el jardín.');
});

test('espera la confirmación de la asignación antes de marcar Realizada', async () => {
    const escritura = diferida(); let actual = tarea('2026-01-19', { estado: 'en_curso' });
    const e = await entorno((n, a) => {
        if (!n.includes('guardar')) return { data: datos(a.p_fecha, { tareas: [actual] }) };
        if (a.p_accion === 'asignar') return escritura.promesa;
        actual = { ...actual, estado: 'realizada', revision: 3 }; return { data: { tarea: actual } };
    });
    rellenar(e, 'revisor', 'FC'); elegirEstado(e, 'realizar'); await esperar();
    assert.deepEqual(e.llamadas.filter(c => c.nombre.includes('guardar')).map(c => c.args.p_accion), ['asignar']);
    assert.equal(e.api.contexto().datos.tareas[0].estado, 'en_curso');
    actual = { ...actual, revisor: 'FC', revision: 2 }; escritura.resolver({ data: { tarea: actual } }); await terminar();
    assert.equal(actual.estado, 'realizada');
});

for (const transporte of [false, true]) test(`no completa la tarea si la asignación ${transporte ? 'queda sin confirmar' : 'es rechazada'}`, async () => {
    const e = await entorno((n, a) => {
        if (!n.includes('guardar')) return { data: datos(a.p_fecha, { tareas: [tarea(a.p_fecha, { estado: 'en_curso' })] }) };
        if (transporte) throw new Error('Conexión interrumpida');
        return { error: { code: '40001', message: 'La tarea cambió en otro dispositivo.' } };
    });
    rellenar(e, 'revisor', 'FC'); elegirEstado(e, 'realizar'); await terminar();
    assert.deepEqual(e.llamadas.filter(c => c.nombre.includes('guardar')).map(c => c.args.p_accion), ['asignar']);
    assert.equal(e.api.contexto().datos.tareas[0].estado, 'en_curso');
    assert.match(e.document.querySelector('.tg-error').textContent, transporte ? /Conexión/ : /otro dispositivo/);
});

test('cambiar el día mientras guarda la asignación interrumpe la segunda acción', async () => {
    const escritura = diferida();
    const e = await entorno((n, a) => n.includes('guardar') ? escritura.promesa : { data: datos(a.p_fecha) });
    rellenar(e, 'revisor', 'FC'); elegirEstado(e, 'realizar');
    await e.api.cargar('2026-01-20');
    escritura.resolver({ data: { tarea: tarea('2026-01-19', { revisor: 'FC', revision: 2 }) } }); await terminar();
    assert.equal(e.api.contexto().fecha, '2026-01-20');
    assert.deepEqual(e.llamadas.filter(c => c.nombre.includes('guardar')).map(c => c.args.p_accion), ['asignar']);
});
