// HAKU_CHROMIUM_PATH=/ruta/chromium node tests/calendario-nueva-browser.cjs
// Usa los controladores reales. Solo se sirve contenido local y no se escribe en la BD.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const leer = file => fs.readFileSync(path.resolve(__dirname, '..', file), 'utf8');
const scripts = ['haiku-fullday-tarifa-v1', 'supabase-edicion-pre', 'supabase-nueva-reserva-fullday-v1',
    'supabase-data', 'calendario', 'app', 'supabase-reserva-calendario-nav', 'supabase-reserva-multiple-v1',
    'supabase-reserva-cambio-cabana-v2', 'supabase-reserva-cambio-cabana-v1', 'haiku-calendario-nueva-v1'];
const html = leer('index.html').replace(/<script\b[\s\S]*?<\/script>/gi, '').replace(/<link\b[^>]*>/gi, '');
const rango = { cabana: 11, desde: '2026-12-31', hasta: '2027-01-02' };

async function probar(browser, ancho) {
    const movil = ancho < 600;
    const page = await browser.newPage({ viewport: { width: ancho, height: 800 }, hasTouch: movil, isMobile: movil,
        locale: 'es-CL', timezoneId: 'America/Santiago' });
    page.setDefaultTimeout(3000);
    const errores = [];
    page.on('pageerror', error => errores.push(error.message));
    await page.route('**/*', route => route.request().isNavigationRequest()
        ? route.fulfill({ contentType: 'text/html', body: html }) : route.abort());
    await page.goto('http://calendario.test/panel.html');
    for (const hoja of ['styles', 'haiku-paleta-v1', 'supabase-reserva-multiple-v1', 'supabase-reserva-cambio-cabana-v1',
        'haiku-tema-oscuro-v1', 'haiku-tema-v1']) await page.addStyleTag({ content: leer('css/' + hoja + '.css') });
    await page.evaluate(oscuro => {
        document.documentElement.dataset.haikuTema = oscuro ? 'oscuro' : 'claro';
        window.haikuTienePermiso = permiso => permiso === 'reservas.crear';
        window.HAIKU_DIALOGOS = { aviso: texto => { window.aviso = texto; } };
        window.llamadas = [];
        window.disponibles = [2, 5, 11];
        window.haikuSupabase = {
            rpc: async (nombre, parametros) => {
                window.llamadas.push({ nombre, parametros });
                if (nombre === 'haiku_cabanas_disponibles') return { data: window.disponibles.map(numero => ({ numero })) };
                // Interrumpimos incluso el guardado simulado, una vez recibido el payload.
                return { error: { message: 'Escritura simulada' } };
            }
        };
    }, movil);
    for (const nombre of scripts) await page.addScriptTag({ content: leer('js/' + nombre + '.js') });
    const abrir = datos => page.evaluate(d => window.HAIKU_CALENDARIO_NUEVA_V1.abrir(d), datos);
    const modal = page.locator('#modal-nueva-reserva');
    const tarjeta = page.locator('.reserva-cabana-opcion.seleccionada');
    await assert.rejects(abrir({ ...rango, desde: '2026-12-32' }), /Selecciona/);
    await assert.rejects(abrir({ ...rango, cabana: 7 }), /no está disponible/);
    assert.equal(await modal.isVisible(), false);
    // Simular una apertura anterior como Full Day.
    await page.locator('#boton-nueva-reserva').evaluate(el => el.click());
    await page.locator('[data-haiku-tipo-estadia="fullday"]').click();
    await page.locator('[data-haiku-tipo-estadia="fullday"].activo').waitFor();
    await page.locator('#cerrar-nueva-reserva').click();
    assert.ok(await abrir(rango));
    await page.waitForTimeout(160); // Dejar que finalicen los listeners diferidos de Full Day.
    assert.equal(await tarjeta.getAttribute('data-cabana'), '11');
    assert.match(await tarjeta.innerText(), /2 noches.*370\.000/);
    assert.equal(await page.locator('.reserva-cabana-opcion').count(), 3);
    assert.ok(await page.locator('#continuar-reserva-detalles').isEnabled());
    assert.deepEqual(await page.evaluate(() => window.HAIKU_RESERVA_MULTIPLE_V1.selecciones.map(s => s.cabana)), ['11']);
    await page.locator('.reserva-cabana-opcion[data-cabana="2"]').click();
    assert.equal(await tarjeta.count(), 2);
    await page.locator('#cerrar-nueva-reserva').click();
    assert.ok(await abrir({ ...rango, contacto: { nombre: 'Ana', apellido: 'Prueba', correo: 'ana@example.test', telefono: '12345' } }));
    assert.equal(await tarjeta.count(), 1);
    await page.locator('.reserva-ocupacion-adultos').selectOption('2');
    await page.locator('#continuar-reserva-detalles').click();
    assert.match(await page.locator('#reserva-cabana-seleccionada').innerText(), /31-12-2026\s*→\s*02-01-2027/);
    assert.equal(await page.locator('#reserva-cabana-seleccionada .reserva-detalles-total strong').innerText(), '$370.000');
    assert.equal(await page.locator('#reserva-nuevo-titular').inputValue(), 'Ana Prueba');
    assert.equal(await page.locator('#reserva-nuevo-correo').inputValue(), 'ana@example.test');
    assert.equal(await page.locator('#reserva-nuevo-telefono').inputValue(), '12345');
    assert.equal(await page.evaluate(() => window.llamadas.every(c => c.nombre === 'haiku_cabanas_disponibles')), true);
    // La disponibilidad cambia antes de guardar. El validador normal debe detener la creación.
    await page.evaluate(() => { window.disponibles = []; });
    await page.locator('#crear-nueva-reserva').click();
    await page.waitForFunction(() => window.aviso?.includes('no está disponible'));
    assert.equal(await page.evaluate(() => window.llamadas.some(c => c.nombre === 'haiku_crear_reserva')), false);
    await page.evaluate(() => { window.disponibles = [11]; });
    await page.locator('#crear-nueva-reserva').click();
    await page.waitForFunction(() => window.aviso === 'Escritura simulada');
    const ultima = await page.evaluate(() => window.llamadas.at(-1));
    assert.equal(ultima.nombre, 'haiku_crear_reserva');
    assert.equal(ultima.parametros.p_adultos, 2);
    assert.equal(ultima.parametros.p_tipo_estadia, 'alojamiento');
    assert.equal(ultima.parametros.p_fecha_ingreso, rango.desde);
    assert.equal(ultima.parametros.p_fecha_salida, rango.hasta);
    assert.equal(ultima.parametros.p_cabana_numero, rango.cabana);
    assert.deepEqual(ultima.parametros.p_tarifas, {}, 'Sin sobrescribir la tarifa del catálogo');
    assert.deepEqual(errores, []);
    await page.close();
    console.log('Nueva reserva desde el calendario verificada a ' + ancho + ' px');
}

(async () => {
    const browser = await chromium.launch({ executablePath: process.env.HAKU_CHROMIUM_PATH || undefined });
    try { await probar(browser, 1366); await probar(browser, 390); }
    finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
