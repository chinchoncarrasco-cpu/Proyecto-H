// HAKU_CHROMIUM_PATH=/ruta/chromium SHOTS=/tmp/calendario node tests/calendario-linea-browser.cjs
// Prueba local y determinista. Solo usa archivos de la aplicación y datos ficticios.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const { auditarContraste } = require('./haiku-tema-browser-check.cjs');

const leer = nombre => fs.readFileSync(path.resolve(__dirname, '..', nombre), 'utf8');
const html = leer('index.html');
const cabecera = html.slice(html.indexOf('<header class="sites-shell-topbar'), html.indexOf('>', html.indexOf('<main ')) + 1);
const seccion = html.slice(html.indexOf('<section id="seccion-calendario"'), html.indexOf('<section id="seccion-cabanas"'));
assert.ok(seccion.includes('id="modal-bloqueo-calendario"'));
const catalogo = leer('js/app.js').match(/const catalogoCabanasReserva = \{[\s\S]*?\n\};/)[0];
// Orden de la cascada de panel.html, incluido el tema que se aplica al final.
const hojas = ['styles', 'sites-shell-v1', 'haiku-paleta-v1', 'supabase-pagos-acciones-desktop-v1',
    'sites-resumen-v1', 'sites-calendario-v1', 'haiku-calendario-linea-v1', 'sites-asistente-v1',
    'supabase-asistente-v1', 'haiku-panel-coordinacion-v1', 'haiku-tema-oscuro-v1', 'haiku-tema-v1',
    'haiku-tema-legibilidad-v1', 'haiku-redes-v1', 'haiku-cereza-v1', 'haiku-vista-dividida-v1'];
const css = hojas.map(nombre => leer('css/' + nombre + '.css')).join('\n');
const pagina = '<!doctype html><html lang="es" data-haiku-tema="oscuro"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style></head>'
    + '<body>' + cabecera + '<span id="fecha-actual" hidden></span>' + seccion + '</main></body></html>';
const carpeta = process.env.SHOTS;
if (carpeta) fs.mkdirSync(carpeta, { recursive: true });

function prepararDatos() {
    const datos = {};
    const estadias = {};
    function dia(fecha) {
        return (datos[fecha] ||= { cabanas: {} }).cabanas;
    }
    function alojar(id, cabana, numeroDia, noches, titular, estado = 'confirmada') {
        const fecha = '2026-12-' + numeroDia;
        const reservaId = 'R-' + id;
        const estadiaId = 'E-' + id;
        dia(fecha)[cabana] = { reservaId, estadiaId, titular, fechaOrigenReserva: fecha, noches,
            tipoEstadia: noches === 0 ? 'fullday' : 'alojamiento' };
        estadias[estadiaId] = { reservaId, estado };
    }
    alojar('sale', 1, 16, 1, 'Inés Ortega', 'checked_out');
    alojar('entra', 1, 17, 2, 'Martina Díaz', 'hospedada');
    alojar('relevo', 1, 19, 1, 'Mario Ríos');
    alojar('enero', 1, 31, 2, 'Ada Morales');
    alojar('larga', 2, 14, 4, 'Noelia Casas', 'hospedada');
    alojar('pago', 2, 21, 3, 'Matías Cortés', 'pendiente');
    alojar('fin', 2, 30, 2, 'Rita Toro');
    alojar('full', 3, 17, 0, 'Alejandra Soto');
    alojar('visita', 3, 19, 2, 'Simón Duarte');
    alojar('dupla', 3, 25, 2, 'Clara Cruz');
    alojar('corta', 4, 18, 1, 'Julia Vera');
    alojar('otra', 4, 19, 2, 'Bruno Torres');
    alojar('doble', 4, 31, 3, 'Gabriel Ruiz');
    alojar('viaje', 5, 17, 1, 'Hugo Castro', 'hospedada');
    alojar('finsemana', 5, 18, 2, 'Helena Pérez');
    alojar('extra', 5, 26, 3, 'Renato León');
    dia('2026-12-18')[6] = { estado: 'bloqueada', bloqueoId: 'B-1', bloqueoMotivo: 'Mantención',
        bloqueoFechaInicio: '2026-12-18', bloqueoFechaFin: '2026-12-20' };
    alojar('familia', 6, 20, 2, 'Francisca Luna');
    alojar('siete', 7, 15, 1, 'Pablo Casas', 'checked_out');
    alojar('grupo', 7, 18, 3, 'Ana Campos');
    alojar('viajera', 7, 24, 2, 'Julia Ramos');
    alojar('ocho', 8, 19, 1, 'Ernesto Prado');
    alojar('tarde', 8, 23, 0, 'Sandra Fuentes');
    alojar('nueve', 9, 16, 2, 'Álvaro Flores', 'hospedada');
    alojar('novena', 9, 24, 3, 'Daniela López');
    alojar('diez', 10, 20, 3, 'Tomás Solís');
    alojar('once', 11, 22, 2, 'Soledad Soto');
    alojar('ultimo', 11, 31, 1, 'Fabián Vidal');
    localStorage.setItem('haikuDatos', JSON.stringify(datos));
    localStorage.setItem('haikuEstadosCalendarioV1', JSON.stringify({ version: 2, estadias }));
    window.__fichas = [];
    window.HAIKU_RESUMEN_RESERVA_SITES_V1 = {
        abrirPorId: (id, boton, contexto) => window.__fichas.push([id, contexto.estadiaId, Number(contexto.numeroCabana)])
    };
    window.HAIKU_RESUMEN_REFRESH_V1 = {
        activo: () => true, publicando: () => false,
        solicitar: fecha => { window.__fechaResumen = fecha; }
    };
    window.haikuSupabase = {
        auth: { onAuthStateChange() {} },
        channel: () => ({ on() { return this; }, subscribe() { return this; } })
    };
}

async function capturar(page, nombre) {
    if (carpeta) await page.screenshot({ path: path.join(carpeta, nombre + '.png'), animations: 'disabled' });
}

async function cargar(browser, width, height, tema) {
    const page = await browser.newPage({
        viewport: { width, height }, isMobile: width <= 780, hasTouch: width <= 780,
        timezoneId: 'America/Santiago', locale: 'es-CL'
    });
    const errores = [];
    page.on('pageerror', error => { errores.push(error.message); console.error(error); });
    page.setDefaultTimeout(4500);
    await page.clock.setFixedTime(new Date('2026-12-17T15:00:00Z'));
    await page.route('**/*', route => {
        if (route.request().isNavigationRequest()) return route.fulfill({ contentType: 'text/html', body: pagina });
        if (route.request().url().endsWith('/haku-cordillera-inverso.svg')) {
            return route.fulfill({ contentType: 'image/svg+xml', body: leer('assets/haku-cordillera-inverso.svg') });
        }
        return route.abort();
    });
    await page.goto('http://127.0.0.1/panel.html');
    await page.evaluate(valor => { document.documentElement.dataset.haikuTema = valor; }, tema);
    await page.evaluate(prepararDatos);
    for (const nombre of ['haiku-cereza-nav-v1', 'haiku-calendario-linea-v1', 'calendario',
        'haiku-redes-core-v1', 'haiku-redes-ui-v1', 'supabase-calendario-estados-v1']) {
        await page.addScriptTag({ content: leer('js/' + nombre + '.js') });
    }
    // El catálogo de app.js llega después del primer render de calendario.js.
    await page.addScriptTag({ content: catalogo });
    assert.equal(await page.locator('#seccion-calendario').isVisible(), false);
    await page.evaluate(() => {
        const menu = document.querySelector('.menu-item[data-seccion="calendario"]');
        menu.click();
        document.querySelector('.menu-item.activo')?.classList.remove('activo');
        menu.classList.add('activo');
        document.querySelector('#seccion-calendario').classList.add('activa');
    });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
    return { page, errores };
}

async function revisar(page, width) {
    const linea = page.locator('#calendario-linea');
    const colores = () => page.locator('.calendario-reserva-barra[data-reserva-id]').evaluateAll(barras =>
        Object.fromEntries(barras.map(el => [el.dataset.reservaId, getComputedStyle(el).backgroundColor])));
    const barra = id => linea.locator('.calendario-reserva-barra[data-reserva-id="R-' + id + '"]');
    const dia = fecha => linea.locator('.hcl-dia[data-fecha="' + fecha + '"]').first();
    const celda = fecha => linea.locator('.hcl-fila[data-cabana="2"] .hcl-celda[data-fecha="' + fecha + '"]');
    const navegar = nombre => page.locator('[data-hcl="' + nombre + '"]').click();
    const fecha = linea.locator('input[type="date"]');
    const balance = () => linea.locator('.hcl-balance span').allTextContents();
    assert.ok(await linea.isVisible(), 'Calendario por cabañas de inicio');
    assert.equal(await linea.locator('.hcl-fila[data-cabana]').count(), 11);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'Desborde de página en ' + width);
    const pie = linea.locator('.hcl-pie');
    assert.ok(await pie.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight + 1), 'Pie visible en ' + width);
    assert.deepEqual(await page.evaluate(auditarContraste, '#calendario-linea'), []);
    const hoy = await dia('2026-12-17').boundingBox();
    assert.ok(hoy.x >= 0 && hoy.x + hoy.width <= width + 1, 'Hoy visible en ' + width);
    const centro = rect => rect.x + rect.width / 2;
    const sale = await barra('sale').boundingBox();
    const entra = await barra('entra').boundingBox();
    const relevo = await barra('relevo').boundingBox();
    assert.ok(Math.abs(sale.y - entra.y) < 2 && Math.abs(entra.y - relevo.y) < 2, 'Un solo carril para relevos');
    assert.ok(Math.abs((sale.x + sale.width + entra.x) / 2 - centro(hoy)) < 3, 'Relevo centrado el día 17');
    assert.ok(Math.abs((entra.x + entra.width + relevo.x) / 2 - centro(await dia('2026-12-19').boundingBox())) < 3, 'Salida tras dos noches');
    assert.equal(await barra('sale').getAttribute('data-haiku-estado-canonico'), 'checked_out');
    assert.equal(await barra('entra').getAttribute('data-haiku-estado-canonico'), 'hospedada');
    assert.equal(await barra('relevo').getAttribute('data-haiku-estado-canonico'), 'confirmada');
    assert.equal(await barra('pago').getAttribute('data-haiku-estado-canonico'), 'pendiente');
    const coloresPorCabana = await colores();
    assert.equal(await barra('entra').getAttribute('data-ingreso'), '2026-12-17');
    assert.equal(await barra('entra').getAttribute('data-salida'), '2026-12-19');
    assert.equal(await barra('full').getAttribute('data-salida'), '2026-12-17');
    assert.deepEqual(await balance(), ['2 ingresos', '1 salida', '1 Full Day']);
    assert.equal(await page.evaluate(() => cabanaDisponibleParaBloqueo(3, '2026-12-17', '2026-12-18')), false,
        'Un Full Day activo impide bloquear su fecha');
    assert.equal(await page.evaluate(() => cabanaDisponibleParaBloqueo(3, '2026-12-18', '2026-12-19')), true,
        'El Full Day no bloquea la fecha siguiente');
    assert.match(await dia('2026-12-17').innerText(), /36%/, 'Cuatro noches ocupadas. El Full Day no cuenta como noche');
    assert.match(await celda('2026-12-18').getAttribute('title'), /Disponible/);
    assert.ok(await barra('full').evaluate(el => el.classList.contains('cal-reserva-fullday')));
    assert.equal(await linea.locator('.hcl-fila[data-cabana="6"] .calendario-bloqueo-barra').count(), 1);
    await barra('entra').hover();
    const detalle = linea.locator('.hcl-detalle');
    assert.match(await detalle.innerText(), /Ingreso 17\/12\/2026.*Salida 19\/12\/2026.*2 noches/);
    for (const id of ['entra', 'full']) {
        if (width <= 780) await barra(id).tap();
        else await barra(id).click();
    }
    assert.deepEqual(await page.evaluate(() => window.__fichas), [['R-entra', 'E-entra', 1], ['R-full', 'E-full', 3]]);

    // Recorrer la grilla no debe desplazar las cabeceras. Un refresco mantiene la posición.
    const visor = linea.locator('.hcl-scroll');
    const rotulo = linea.locator('.hcl-fila[data-cabana="1"] .hcl-rotulo');
    const izquierda = (await rotulo.boundingBox()).x;
    const arriba = (await dia('2026-12-17').boundingBox()).y;
    const abajo = (await pie.boundingBox()).y;
    await visor.evaluate((el, paso) => el.scrollBy(paso, 100), hoy.width);
    await page.waitForFunction(() => document.querySelector('#calendario-linea input[type=date]').value === '2026-12-18');
    assert.ok(Math.abs((await rotulo.boundingBox()).x - izquierda) < 2);
    assert.ok(Math.abs((await dia('2026-12-18').boundingBox()).y - arriba) < 2);
    assert.ok(Math.abs((await pie.boundingBox()).y - abajo) < 2);
    const posicion = () => visor.evaluate(el => [el.scrollLeft, el.scrollTop]);
    const inicial = await posicion();
    await page.evaluate(() => generarCalendario());
    assert.deepEqual(await posicion(), inicial);
    await visor.evaluate(el => { el.scrollTop = 0; });

    // Agotar el extremo derecho obliga a ampliar el tramo sin perder el día visible.
    const ultima = await linea.locator('.hcl-dia').last().getAttribute('data-fecha');
    await visor.evaluate(el => { el.scrollLeft = el.scrollWidth; });
    await page.waitForFunction(d => document.querySelector('.hcl-dia:last-child').dataset.fecha > d, ultima);
    const antesDelBorde = await dia(ultima).boundingBox();
    assert.ok(antesDelBorde.x > izquierda && antesDelBorde.x + antesDelBorde.width <= width + 1);
    await navegar('hoy');
    await navegar('siguiente');
    assert.equal(await fecha.inputValue(), '2026-12-24');
    await navegar('anterior');
    assert.equal(await fecha.inputValue(), '2026-12-17');
    await fecha.fill('2026-12-31');
    await fecha.dispatchEvent('change');
    const cruza = await barra('enero').boundingBox();
    assert.equal(await barra('enero').getAttribute('data-ingreso'), '2026-12-31');
    assert.equal(await barra('enero').getAttribute('data-salida'), '2027-01-02');
    assert.match(await celda('2026-12-31').getAttribute('title'), /Ocupada/);
    assert.match(await celda('2027-01-01').getAttribute('title'), /Disponible/);
    assert.match(await dia('2026-12-31').innerText(), /36%/);
    assert.match(await dia('2027-01-01').innerText(), /18%/);
    assert.deepEqual(await balance(), ['3 ingresos', '0 salidas']);
    assert.ok(Math.abs(centro(cruza) - centro(await dia('2027-01-01').boundingBox())) < 3, 'Estadía continua entre años');
    await capturar(page, 'enero-' + width);
    await navegar('mes');
    assert.ok(await page.locator('#calendario-grid').isVisible());
    assert.equal(await linea.isVisible(), false);
    // En móvil la vista mensual usa una agenda en lugar de barras.
    if (width > 780) {
        const coloresMensuales = await colores();
        assert.ok(Object.keys(coloresMensuales).length > 0);
        for (const [id, color] of Object.entries(coloresMensuales)) {
            assert.equal(coloresPorCabana[id], color, 'Fondo de la reserva ' + id + ' entre vistas');
        }
    }
    await navegar('linea');
    assert.equal(await fecha.inputValue(), '2026-12-31');
    await navegar('mes');
    await page.locator('#mes-siguiente').click();
    await navegar('linea');
    assert.ok(await linea.isVisible());
    assert.equal(await fecha.inputValue(), '2027-01-01', 'La vista por cabañas retoma el mes elegido');
    assert.deepEqual(await balance(), ['0 ingresos', '2 salidas']);
    assert.equal(await barra('enero').count(), 1);
    await navegar('hoy');
    assert.equal(await fecha.inputValue(), '2026-12-17');
    await navegar('mas');
    assert.ok((await dia('2026-12-17').boundingBox()).width > hoy.width);
    await navegar('menos');
    assert.ok(Math.abs((await dia('2026-12-17').boundingBox()).width - hoy.width) < 1);
    const tarifas = linea.locator('[data-hcl="tarifas"]');
    const valorInicial = await tarifas.getAttribute('aria-pressed');
    await tarifas.click();
    assert.notEqual(await tarifas.getAttribute('aria-pressed'), valorInicial);
    await capturar(page, 'tarifas-' + width);
    await tarifas.click();
    await page.locator('#activar-bloqueo-calendario').click();
    await celda('2026-12-18').click();
    await celda('2026-12-20').click();
    await page.locator('#modal-bloqueo-calendario').waitFor({ state: 'visible' });
    assert.equal((await page.locator('#bloqueo-noches').innerText()).trim(), '2');
    assert.ok(await page.locator('[data-bloqueo-cabana="2"]').isVisible(), 'Cabaña libre desde su salida');
    assert.equal(await page.locator('[data-bloqueo-cabana="6"]').count(), 0, 'Se excluye la cabaña bloqueada');
    assert.equal(await page.locator('[data-bloqueo-cabana="1"]').count(), 0, 'Se excluye la cabaña ocupada');
    await page.locator('#cancelar-bloqueo-calendario').click();
    if (await page.locator('#activar-bloqueo-calendario').getAttribute('aria-pressed') === 'true') {
        await page.locator('#activar-bloqueo-calendario').click();
    }
    await page.locator('[data-calendar-mode="redes"]').click();
    assert.ok(await page.locator('#haiku-redes').isVisible());
    assert.equal(await linea.isVisible(), false);
    await page.locator('[data-calendar-mode="reservas"]').click();
    assert.ok(await linea.isVisible());
    await navegar('hoy');
    await dia('2026-12-17').click();
    assert.equal(await page.evaluate(() => window.__fechaResumen), '2026-12-17');
}

async function ejecutar() {
    const browser = await chromium.launch({ executablePath: process.env.HAKU_CHROMIUM_PATH || undefined });
    try {
        const tamanos = [[1900, 875, 'oscuro'], [1440, 900, 'claro'], [1024, 768, 'oscuro'], [390, 844, 'oscuro'], [320, 640, 'claro']];
        const pruebas = await Promise.all(tamanos.map(async ([width, height, tema]) => {
            const { page, errores } = await cargar(browser, width, height, tema);
            await capturar(page, 'calendario-' + width);
            return { page, errores, width, height, tema };
        }));
        for (const { page, errores, width, height, tema } of pruebas) {
            await revisar(page, width);
            assert.deepEqual(errores, []);
            await page.close();
            console.log('Calendario verificado en ' + width + ' × ' + height + ' (' + tema + ')');
        }
    } finally {
        await browser.close();
    }
}
ejecutar().catch(error => { console.error(error); process.exitCode = 1; });
