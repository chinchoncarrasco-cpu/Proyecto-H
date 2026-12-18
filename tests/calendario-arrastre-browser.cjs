// HAKU_CHROMIUM_PATH=/ruta/chromium node tests/calendario-arrastre-browser.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const leer = nombre => fs.readFileSync(path.resolve(__dirname, '..', nombre), 'utf8');

async function abrir(browser, movil) {
    const page = await browser.newPage({
        viewport: movil ? { width: 390, height: 844 } : { width: 1350, height: 820 },
        isMobile: movil, hasTouch: movil, timezoneId: 'America/Santiago'
    });
    page.setDefaultTimeout(3500);
    await page.clock.setFixedTime(new Date('2026-12-17T15:00:00Z'));
    const html = leer('index.html');
    const seccion = html.slice(html.indexOf('<section id="seccion-calendario"'), html.indexOf('<section id="seccion-cabanas"'));
    const css = ['styles', 'haiku-paleta-v1', 'sites-calendario-v1', 'haiku-calendario-linea-v1']
        .map(nombre => leer('css/' + nombre + '.css')).join('\n');
    await page.route('**/*', route => route.request().isNavigationRequest()
        ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">'
            + '<style>' + css + '</style><span id="fecha-actual" hidden></span>' + seccion })
        : route.abort());
    await page.goto('http://localhost/panel.html');
    await page.evaluate(() => {
        document.getElementById('seccion-calendario').classList.add('activa');
        localStorage.setItem('haikuDatos', JSON.stringify({
            '2026-12-17': { cabanas: {
                1: { reservaId: 'r', estadiaId: 'e', titular: 'Prueba', noches: 2 },
                2: { estado: 'bloqueada', bloqueoId: 'b', bloqueoFechaFin: '2026-12-19' }
            } }
        }));
        // Las acciones globales de bloqueos también escuchan en fase de captura.
        window.clics = [];
        document.addEventListener('click', e => {
            if (!e.target.closest('.hcl-scroll')) return;
            window.clics.push(e.target.closest('.calendario-reserva-barra')?.dataset.cabana || 'día');
            e.stopImmediatePropagation();
        }, true);
    });
    for (const nombre of ['haiku-calendario-linea-v1', 'calendario', 'haiku-calendario-arrastre-v1']) {
        await page.addScriptTag({ content: leer('js/' + nombre + '.js') });
    }
    await page.waitForFunction(() => document.querySelector('.hcl-scroll').scrollLeft > 0);
    return page;
}

async function raton(page) {
    const visor = page.locator('.hcl-scroll');
    const scroll = () => visor.evaluate(el => el.scrollLeft);
    const hoy = page.locator('.hcl-dia[aria-current]');
    const barra = page.locator('.calendario-reserva-barra[data-cabana="1"]');
    const bloqueo = page.locator('.calendario-bloqueo-barra');
    const celda = page.locator('.hcl-fila[data-cabana="3"] .hcl-celda[data-fecha="2026-12-17"]');
    const ancho = (await hoy.boundingBox()).width;
    async function mover(desde, delta) {
        const previo = await scroll();
        const r = await desde.boundingBox();
        const x = r.x + r.width / 2, y = r.y + r.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + delta, y, { steps: 5 });
        await page.mouse.up();
        assert.equal(await scroll(), previo - (Math.abs(delta) < 5 ? 0 : delta));
        assert.equal(await visor.evaluate(el => el.classList.contains('hcl-arrastrando')), false);
    }
    await mover(celda, -ancho);
    await page.waitForFunction(() => document.querySelector('#calendario-linea input').value === '2026-12-18');
    await mover(hoy, ancho);
    await page.waitForFunction(() => document.querySelector('#calendario-linea input').value === '2026-12-17');
    await mover(barra, -ancho);
    await mover(bloqueo, ancho);
    assert.deepEqual(await page.evaluate(() => window.clics), []);
    await bloqueo.click();
    await mover(barra, 2);
    await hoy.press('Enter');
    assert.deepEqual(await page.evaluate(() => window.clics), ['2', '1', 'día']);

    // Se cruza el margen de fechas sin soltar el botón. La cuadrícula cambia de origen.
    const limite = await page.locator('.hcl-dia').last().getAttribute('data-fecha');
    await visor.evaluate(el => el.scrollLeft = el.scrollWidth - el.clientWidth - 1000);
    const r = await visor.boundingBox();
    await page.mouse.move(r.x + 1000, r.y + 170);
    await page.mouse.down();
    await page.mouse.move(r.x + 300, r.y + 170, { steps: 4 });
    await page.waitForFunction(ultima => document.querySelector('.hcl-dia:last-child').dataset.fecha > ultima, limite);
    const nuevo = await scroll();
    await page.mouse.move(r.x + 220, r.y + 170);
    await page.mouse.up();
    assert.equal(await scroll(), nuevo + 80);
    assert.equal(await page.evaluate(() => window.clics.length), 3);
}

async function tactil(page) {
    const visor = page.locator('.hcl-scroll');
    const inicio = await visor.evaluate(el => el.scrollLeft);
    const r = await visor.boundingBox();
    const cdp = await page.context().newCDPSession(page);
    for (let x = 340; x >= 180; x -= 20) {
        await cdp.send('Input.dispatchTouchEvent', { type: x === 340 ? 'touchStart' : 'touchMove',
            touchPoints: [{ x, y: r.y + 190 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForFunction(pos => document.querySelector('.hcl-scroll').scrollLeft > pos, inicio);
    assert.deepEqual(await page.evaluate(() => window.clics), []);
    assert.equal(await visor.evaluate(el => el.classList.contains('hcl-arrastrando')), false);
}

(async () => {
    const browser = await chromium.launch({ executablePath: process.env.HAKU_CHROMIUM_PATH || undefined });
    try {
        await raton(await abrir(browser, false));
        await tactil(await abrir(browser, true));
        console.log('Arrastre con ratón, renovación de fechas, clics, teclado y gesto táctil correctos.');
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
