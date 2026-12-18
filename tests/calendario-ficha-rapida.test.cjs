// Probar con una respuesta detenida permite comprobar el primer render y la concurrencia sin medir la red.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require('playwright');
const archivo = ruta => path.resolve(__dirname, '..', ruta);

async function probar(browser, width, tema) {
    const page = await browser.newPage({ viewport: { width, height: 780 }, hasTouch: width < 500 });
    page.setDefaultTimeout(3500);
    const errores = [];
    page.on('pageerror', error => errores.push(error.message));
    await page.route('**/*', route => route.abort());
    await page.setContent('<button id="a">A</button><button id="b">B</button>');
    await page.evaluate(tema => {
        document.documentElement.dataset.haikuTema = tema;
        window.haikuSesion = { auth: { id: 'local' } };
        window.haikuTienePermiso = () => true;
        window.lecturas = [];
        function peticion(tabla, id) {
            return {
                select() { return this; }, order() { return this; },
                eq(campo, valor) { if (campo === 'reserva_id') id = valor; return this; },
                abortSignal(signal) { this.signal = signal; return this; },
                then(resolve) { lecturas.push({ tabla, id, signal: this.signal, resolve }); }
            };
        }
        window.haikuSupabase = {
            rpc: (nombre, params) => peticion(nombre, params.p_reserva_id),
            from: tabla => peticion(tabla)
        };
        window.abrir = id => HAIKU_CALENDARIO_FICHA_V1.abrir({
            reservaId: id + '::TRAMO::2', estadiaId: 'e' + id, titular: 'Local ' + id, numeroCabana: 5,
            fechaIngreso: '2026-12-31', noches: 2, esFullDay: id === 'b'
        }, document.getElementById(id));
        window.responder = (id, falla) => {
            const e = { id: 'e' + id, cabana_numero: falla === 'tramo' ? 6 : 5, reserva_id: id,
                fecha_ingreso: '2026-12-31', fecha_salida: id === 'b' ? '2026-12-31' : '2027-01-02',
                tipo_estadia: id === 'b' ? 'fullday' : 'alojamiento', estado_estadia: 'confirmada', adultos: 2 };
            const datos = {
                haiku_ficha_reserva_core: { reserva: { id, titular_nombre: 'Remoto ' + id },
                    estadias: [e, { ...e, id: 'otro', cabana_numero: 6 }] },
                notas: [{ texto: 'Nota ' + id }],
                pagos: [{ tipo_movimiento: 'pago', etapa_operativa: 'abono', monto: 55000, estado: 'confirmado' },
                    { tipo_movimiento: 'devolucion', monto: 5000, estado: 'confirmado' }],
                vista_estado_cargos: [
                    { estado: 'activo', monto: 100000, monto_ajustado: 90000, saldo_cargo: 40000 },
                    { estado: 'activo', tipo_cargo: 'servicio', monto: 10000, saldo_cargo: 10000 },
                    { estado: 'anulado', monto: 99999, saldo_cargo: 99999 }
                ]
            };
            for (const q of lecturas.filter(x => x.id === id)) {
                q.resolve(q.tabla === falla ? { error: new Error('Fallo simulado') } : { data: datos[q.tabla] });
            }
        };
    }, tema);
    await page.addStyleTag({ path: archivo('css/haiku-calendario-ficha-v1.css') });
    for (const js of ['supabase-finanzas-resumen-v1', 'supabase-ficha-v2', 'haiku-reserva-estado-manual-v1',
        'haiku-calendario-ficha-v1']) await page.addScriptTag({ path: archivo('js/' + js + '.js') });
    const ficha = page.locator('#hcl-ficha');
    const inicial = await page.evaluate(() => {
        abrir('a');
        return document.getElementById('hcl-ficha').innerText;
    });
    assert.match(inicial, /31\/12\/2026/);
    assert.match(inicial, /02\/01\/2027/);
    assert.doesNotMatch(inicial, /Saldo pendiente|Datos de la reserva|\$/);
    assert.deepEqual(await page.evaluate(() => lecturas.map(x => [x.tabla,x.id])), [
        ['haiku_ficha_reserva_core', 'a'], ['vista_estado_cargos', 'a'], ['notas', 'a'], ['pagos', 'a']
    ]);
    await page.evaluate(() => abrir('b'));
    assert.ok(await page.evaluate(() => lecturas.filter(x => x.id === 'a').every(x => x.signal.aborted)));
    assert.match(await ficha.innerText(), /Full Day/);
    await page.evaluate(() => responder('b'));
    await ficha.locator('[data-hcf="datos"]').waitFor();
    await page.evaluate(() => responder('a')); // una respuesta tardía incluso si el transporte ignoró abort()
    const texto = await ficha.innerText();
    assert.match(texto, /Remoto b/);
    assert.doesNotMatch(texto, /Remoto a|Salida/);
    assert.match(texto, /\$100\.000/);
    assert.match(texto, /\$50\.000/);
    assert.match(texto, /2 estadías/);
    await ficha.locator('[data-hcf="notas"]').click();
    assert.match(await ficha.innerText(), /Nota b/);
    assert.ok(await ficha.evaluate(el => el.scrollWidth <= el.clientWidth));
    await page.evaluate(() => abrir('a'));
    await page.evaluate(() => responder('a', 'vista_estado_cargos'));
    await ficha.locator('[data-hcf="reintentar"]').click();
    await page.evaluate(() => responder('a', 'tramo'));
    assert.match(await ficha.innerText(), /estadía cambió/);
    assert.equal(await ficha.locator('[data-hcf="datos"]').count(), 0);
    await page.evaluate(() => abrir('b'));
    await page.evaluate(() => { haikuSesion.auth.id = 'otra'; responder('b'); });
    await ficha.waitFor({ state: 'detached' });
    assert.deepEqual(errores, []);
    await page.close();
}

(async () => {
    const browser = await chromium.launch({ executablePath: process.env.HAKU_CHROMIUM_PATH });
    try {
        for (const ancho of [1440, 390]) for (const tema of ['claro', 'oscuro']) await probar(browser, ancho, tema);
        console.log('OK · Ficha de calendario en escritorio y móvil, con demoras, error y cambio de reserva.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
