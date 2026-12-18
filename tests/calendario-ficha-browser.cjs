// HAKU_CHROMIUM_PATH=/ruta/chromium node tests/calendario-ficha-browser.cjs
// El lector es simulado. Las acciones abren la ficha oficial sin operar sobre una base real.
'use strict';
const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const leer = archivo => fs.readFileSync(path.resolve(__dirname, '..', archivo), 'utf8');
const css = ['styles','sites-shell-v1','haiku-paleta-v1','sites-resumen-v1','sites-calendario-v1','haiku-calendario-ficha-v1',
    'haiku-tema-oscuro-v1','haiku-tema-v1','haiku-tema-legibilidad-v1'].map(n => leer('css/' + n + '.css')).join('\n');
const { auditarContraste } = require('./haiku-tema-browser-check.cjs');

function datos() {
    const reservaId = '10000000-0000-4000-8000-000000000001';
    const estadiaId = '10000000-0000-4000-8000-000000000002';
    const entrada = '2026-12-31', salida = '2027-01-02';
    window.haikuSupabase = {};
    window.haikuSesion = { auth: { id: 'operador' } };
    window.puedeEditar = true;
    window.haikuTienePermiso = p => p === 'reservas.ver' || (p === 'reservas.editar' && window.puedeEditar);
    window.ficha = {
        reserva: { id: reservaId, codigo_haiku: 'H-123', cloudbeds_id: '456', titular_nombre: 'Nora Prado',
            estado_reserva: 'pendiente', observaciones: 'Ingreso en la tarde' },
        estadias: [
            { id:'10000000-0000-4000-8000-000000000003', reserva_id:reservaId,
                cabana_numero:1, fecha_ingreso:entrada, fecha_salida:salida, adultos:1, tipo_estadia:'alojamiento' },
            { id:estadiaId, reserva_id:reservaId, cabana_numero:2, fecha_ingreso:entrada, fecha_salida:salida,
                estado_estadia:'pendiente', adultos:2, ninos:1, hora_ingreso_prevista:'18:30:00', tipo_estadia:'alojamiento' }
        ],
        cargos: [{ estado:'activo', monto:200000, monto_ajustado:150000, saldo_cargo:30000 },
            { estado:'anulado', monto:1000000, saldo_cargo:590000 }],
        pagos: [],
        notas: [{ fecha_operacion:entrada, texto:'<b>Nota sin HTML</b>' }]
    };
    window.barra = { reservaId: reservaId + '::TRAMO::2026-12-31::CAB2', estadiaId, fechaIngreso:entrada,
        numeroCabana:2, noches:2, titular:'Nora Prado' };
    window.haikuLeerFichaSupabaseV2 = async id => id === reservaId ? window.ficha : null;
    window.haikuPrepararEdicionFichaSupabaseV2 = (f, tramo) => tramo === estadiaId;
    window.abrirModalEditarReserva = id => window.edito = id === reservaId;
    window.HistorialSupabase = { abrirReserva(id, meta) { window.historial = [id === reservaId, meta.cabana]; } };
    window.abrirReservaCalendario = (r, b) => window.HAIKU_RESUMEN_RESERVA_SITES_V1.abrirPorId(r.reservaId, b, r);
    document.querySelector('#barra').onclick = e => window.HAIKU_CALENDARIO_FICHA_V1.abrir(window.barra, e.target);
}

async function comprobar(browser, width, tema) {
    const page = await browser.newPage({ viewport: {width,height:width < 500 ? 568 : 800},hasTouch:width<500 });
    const errores = [];
    page.on('pageerror', e => errores.push(e.message));
    page.setDefaultTimeout(2500);
    await page.setContent('<!doctype html><html lang="es" data-haiku-tema="' + tema + '"><style>' + css +
        '</style><body><button id="barra" style="position:fixed;top:15%;left:45%">Nora</button></body></html>');
    await page.evaluate(datos);
    for (const archivo of ['haiku-calendario-ficha-v1','supabase-finanzas-resumen-v1','haiku-reserva-estado-manual-v1',
        'sites-resumen-reserva-v1']) await page.addScriptTag({content:leer('js/'+ archivo + '.js')});
    const popup = page.locator('#hcl-ficha');
    const barra = page.locator('#barra');
    const ver = async () => width < 500 ? barra.tap() : barra.click();
    const accion = nombre => popup.locator('[data-hcf="' + nombre + '"]').click();
    const drawer = page.locator('#sites-resumen-reserva-drawer');
    await ver();
    await popup.locator('.hcf-resumen').waitFor();
    const estado = popup.locator('.hcf-estado');
    assert.equal(await estado.evaluate(el => getComputedStyle(el).backgroundColor),
        tema === 'oscuro' ? 'rgb(32, 79, 91)' : 'rgb(101, 170, 179)');
    assert.notEqual(await popup.locator('.hcf-pendiente dd').evaluate(el => getComputedStyle(el).color),
        await estado.evaluate(el => getComputedStyle(el).color), 'El saldo conserva su color propio');
    const texto = await popup.innerText();
    for (const dato of ['31/12/2026','02/01/2027','18:30','$150.000','$30.000','2 estadías']) assert.ok(texto.includes(dato),dato);
    assert.ok(await popup.evaluate(el => {
        const r = el.getBoundingClientRect();
        return r.x>=0 && r.y>=0 && r.right <= innerWidth && r.bottom <= innerHeight && el.scrollWidth<=el.clientWidth;
    }));
    assert.deepEqual(await page.evaluate(auditarContraste,'#hcl-ficha'),[]);
    if (process.env.SHOTS) await popup.screenshot({path:process.env.SHOTS + '/ficha-' + width + '.png'});
    await accion('notas');
    assert.match(await popup.innerText(), /<b>Nota sin HTML<\/b>/);
    assert.equal(await popup.locator('b').count(), 0);
    await accion('reserva');
    await accion('datos');
    assert.equal(await drawer.locator('[data-reserva-kicker]').innerText(), 'CABAÑA 2');
    await drawer.locator('[data-reserva-cerrar]').click();
    await ver();
    await accion('estado');
    await drawer.locator('[data-reserva-estado-menu]').waitFor();
    await drawer.locator('[data-reserva-cerrar]').click();
    await ver();
    await accion('editar');
    await page.waitForFunction(() => window.edito);
    await ver();
    await accion('historial');
    assert.deepEqual(await page.evaluate(() => window.historial), [true,'2']);
    await page.evaluate(() => window.puedeEditar = false);
    await ver();
    assert.equal(await popup.locator('[data-hcf=editar],[data-hcf=estado]').count(),0);
    await page.keyboard.press('Escape');
    assert.equal(await popup.count(),0);
    await page.evaluate(() => {
        window.puedeEditar = true;
        window.barra.esFullDay = true;
        Object.assign(window.ficha.estadias[1],{tipo_estadia:'fullday',fecha_salida:'2026-12-31',estado_estadia:'checked_out'});
        window.ficha.cargos = [];
    });
    await ver();
    assert.match(await popup.innerText(),/Full Day/);
    assert.match(await popup.innerText(),/Sin verificar/);
    assert.equal(await popup.locator('[data-hcf=editar],[data-hcf=estado]').count(),0);
    await accion('cerrar');
    await page.evaluate(() => window.barra.numeroCabana = 1);
    await ver();
    assert.match(await popup.innerText(),/estadía cambió/);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('haiku:privacidad-cambio',{detail:{bloqueada:true}})));
    assert.equal(await popup.count(),0);
    await page.evaluate(() => {
        window.barra.numeroCabana = 2;
        window.ficha.estadias[0].reserva_id = 'otra-reserva';
    });
    await ver();
    assert.match(await popup.innerText(),/estadía cambió/);
    assert.equal(await popup.locator('.hcf-resumen').count(),0);
    await accion('cerrar');
    await page.evaluate(() => {
        window.ficha.estadias[0].reserva_id = window.ficha.reserva.id;
        window.haikuLeerFichaSupabaseV2 = () => Promise.reject(new Error('Sin conexión'));
    });
    await ver();
    assert.match(await popup.innerText(),/No se pudo consultar/);
    await page.evaluate(() => window.haikuLeerFichaSupabaseV2 = async () => window.ficha);
    await accion('reintentar');
    await popup.locator('.hcf-resumen').waitFor();
    await accion('cerrar');
    await page.evaluate(() => {
        window.haikuLeerFichaSupabaseV2 = () => new Promise(resolve => window.resolver = resolve);
    });
    await ver();
    await accion('cerrar');
    await page.evaluate(() => window.resolver(window.ficha));
    assert.equal(await popup.count(),0);
    assert.deepEqual(errores,[]);
    await page.close();
}

(async () => {
    const browser = await chromium.launch({executablePath:process.env.HAKU_CHROMIUM_PATH || undefined});
    try {
        for (const [width,tema] of [[1440,'oscuro'],[1024,'claro'],[390,'oscuro'],[320,'claro']]) {
            await comprobar(browser,width,tema);
            console.log('Ficha verificada',width,tema);
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error);process.exitCode=1; });
