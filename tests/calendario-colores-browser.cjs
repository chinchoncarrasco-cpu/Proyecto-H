// HAKU_CHROMIUM_PATH=/ruta/chromium node tests/calendario-colores-browser.cjs
// El cliente simulado alimenta el módulo real de estados, sin acceso a Supabase.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const leer = archivo => fs.readFileSync(path.resolve(__dirname, '..', archivo), 'utf8');
const html = leer('index.html');
const seccion = html.slice(html.indexOf('<section id="seccion-calendario"'), html.indexOf('<section id="seccion-cabanas"'));
const estilos = ['styles', 'sites-shell-v1', 'haiku-paleta-v1', 'sites-calendario-v1', 'haiku-calendario-linea-v1',
    'haiku-calendario-ficha-v1', 'haiku-calendario-acciones-v1', 'haiku-tema-oscuro-v1', 'haiku-tema-v1',
    'haiku-tema-legibilidad-v1', 'haiku-cereza-v1', 'haiku-vista-dividida-v1'].map(s => leer('css/' + s + '.css')).join('\n');

function luminancia(rgb) {
    const [r, g, b] = rgb.match(/\d+/g).map(n => Number(n) / 255)
        .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
    return r * .2126 + g * .7152 + b * .0722;
}

function contraste(a, b) {
    return (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
}

function preparar() {
    document.getElementById('seccion-calendario').classList.add('activa');
    const datos = {};
    const filas = [];
    for (const [cabana, dia, estado] of [[1, 17, 'pendiente'], [2, 17, 'confirmada'], [3, 16, 'hospedada'],
        [4, 14, 'checked_out'], [5, 20, 'pendiente']]) {
        const fecha = '2026-12-' + dia;
        const reservaId = 'R' + cabana, estadiaId = 'E' + cabana;
        (datos[fecha] ||= { cabanas: {} }).cabanas[cabana] = { reservaId, estadiaId, titular: 'Visita ' + cabana,
            fechaOrigenReserva: fecha, noches: cabana === 5 ? 0 : 1, tipoEstadia: cabana === 5 ? 'fullday' : 'alojamiento' };
        filas.push({ id: estadiaId, reserva_id: reservaId, estado_estadia: estado });
    }
    localStorage.setItem('haikuDatos', JSON.stringify(datos));
    window.haikuSupabase = {
        channel: () => ({ on() { return this; }, subscribe() { return this; } }),
        from: () => ({ select: async () => ({ data: filas }) })
    };
    window.cambiarEstado = estado => {
        filas[0].estado_estadia = estado;
        return window.HAIKU_CALENDARIO_ESTADOS_V1.refrescar();
    };
}

async function revisar(browser, tema) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, timezoneId: 'America/Santiago' });
    const errores = [];
    page.on('pageerror', error => errores.push(error.message));
    page.setDefaultTimeout(3000);
    await page.clock.setFixedTime(new Date('2026-12-17T15:00:00Z'));
    await page.route('**/*', ruta => ruta.request().isNavigationRequest() ? ruta.fulfill({
        contentType: 'text/html', body: '<!doctype html><html lang="es" data-haiku-tema="' + tema + '"><meta charset="utf-8">' +
            '<style>' + estilos + '</style><body><main><span id="fecha-actual"></span>' + seccion + '</main></body></html>'
    }) : ruta.abort());
    await page.goto('http://127.0.0.1/panel.html');
    await page.evaluate(preparar);
    for (const script of ['haiku-calendario-linea-v1', 'calendario', 'supabase-calendario-estados-v1']) {
        await page.addScriptTag({ content: leer('js/' + script + '.js') });
    }
    assert.deepEqual(errores, []);
    for (const [vista, selector] of [['linea', '#calendario-linea'], ['mes', '#calendario-grid']]) {
        if (vista === 'mes') await page.locator('[data-hcl="mes"]').click();
        await page.evaluate(() => window.cambiarEstado('pendiente'));
        const colores = () => page.locator(selector + ' .calendario-reserva-barra').evaluateAll(barras =>
            Object.fromEntries(barras.map(b => [b.dataset.reservaId, {
                estado: b.dataset.haikuEstadoCanonico,
                fondo: getComputedStyle(b).backgroundColor,
                texto: getComputedStyle(b.querySelector('.sites-calendario-barra-titular') || b).color
            }])));
        const inicial = await colores();
        assert.equal(inicial.R1?.estado, 'pendiente', vista);
        assert.equal(inicial.R2.estado, 'confirmada');
        const oscuro = tema === 'oscuro';
        assert.equal(inicial.R1.fondo, oscuro ? 'rgb(32, 79, 91)' : 'rgb(101, 170, 179)');
        assert.equal(inicial.R2.fondo, oscuro ? 'rgb(34, 53, 87)' : 'rgb(55, 95, 155)');
        for (const [id, { fondo, texto }] of Object.entries(inicial)) {
            const luz = luminancia(fondo);
            const caso = tema + ' ' + vista + ' ' + id;
            assert.ok(contraste(luz, luminancia(texto)) >= 4.5, caso + ' nombre legible');
            if (oscuro) assert.ok(luz < .10, caso + ' barra sin brillo excesivo');
            else assert.ok(contraste(luz, 1) > 2, caso + ' barra distinguible sobre blanco');
        }
        assert.equal(new Set(Object.values(inicial).map(v => v.fondo)).size, 5, 'Pendiente, confirmada, hospedada, salida y Full Day');
        await page.evaluate(() => window.cambiarEstado('confirmada'));
        assert.deepEqual(await colores(), { ...inicial, R1: inicial.R2 }, 'Solo la pendiente cambia de color al confirmar');
    }
    assert.deepEqual(errores, []);
    await page.close();
    console.log('Colores verificados por cabaña y mes en tema ' + tema);
}

(async () => {
    const browser = await chromium.launch({ executablePath: process.env.HAKU_CHROMIUM_PATH || undefined });
    try {
        for (const tema of ['oscuro', 'claro']) await revisar(browser, tema);
    } finally { await browser.close(); }
})().catch(err => { console.error(err); process.exitCode = 1; });
