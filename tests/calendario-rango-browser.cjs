// HAKU_CHROMIUM_PATH=/ruta/chromium SHOTS=/tmp/rangos node tests/calendario-rango-browser.cjs
// Calendario real en un origen aislado. No abre una sesión ni accede al servidor.
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');
const leer = archivo => fs.readFileSync(path.resolve(__dirname, '..', archivo), 'utf8');
const html = leer('index.html');
const seccion = html.slice(html.indexOf('<section id="seccion-calendario"'), html.indexOf('<section id="seccion-cabanas"'));
const cabecera = html.slice(html.indexOf('<header class="sites-shell-topbar'), html.indexOf('>', html.indexOf('<main ')) + 1);
const catalogo = leer('js/app.js').match(/const catalogoCabanasReserva = \{[\s\S]*?\n\};/)[0];
const hojas = ['styles', 'sites-shell-v1', 'haiku-paleta-v1', 'sites-resumen-v1', 'sites-calendario-v1',
    'haiku-calendario-linea-v1', 'haiku-calendario-acciones-v1', 'haiku-tema-oscuro-v1', 'haiku-tema-v1',
    'haiku-tema-legibilidad-v1', 'haiku-redes-v1', 'haiku-cereza-v1', 'haiku-vista-dividida-v1'];

function simular() {
    window.__idEspera = '00000000-0000-4000-8000-000000000002';
    localStorage.setItem('haikuDatos', JSON.stringify({
        '2026-12-19': { cabanas: { 2: { reservaId: 'antes', estadiaId: 'a', titular: 'Sale el 21', noches: 2 } } },
        '2026-12-21': { cabanas: { 1: {
            estado: 'bloqueada', bloqueoId: 'BLQ-SB-' + window.__idEspera, bloqueoTipo: 'tentativa',
            bloqueoFechaInicio: '2026-12-21', bloqueoFechaFin: '2026-12-23', bloqueoMotivo: 'Tentativa'
        } } },
        '2026-12-22': { cabanas: {
            3: { reservaId: 'visita', estadiaId: 'v', titular: 'Visita', noches: 0, tipoEstadia: 'fullday' },
            4: { estado: 'bloqueada', bloqueoId: 'B-4', bloqueoFechaInicio: '2026-12-22', bloqueoFechaFin: '2026-12-23' }
        } },
        '2026-12-24': { cabanas: { 2: { reservaId: 'despues', estadiaId: 'd', titular: 'Ingresa el 24', noches: 1 } } }
    }));
    document.querySelector('.menu-item.activo')?.classList.remove('activo');
    document.querySelector('.menu-item[data-seccion="calendario"]').classList.add('activo');
    document.getElementById('seccion-calendario').classList.add('activa');
    window.haikuSesion = { auth: { id: 'agente-1' } };
    window.haikuTienePermiso = () => true;
    window.__eventos = { nuevas: [], llamadas: [], refrescos: 0, dias: [], avisos: [] };
    window.HAIKU_DIALOGOS = {
        aviso: texto => window.__eventos.avisos.push(texto),
        confirmar: async () => true
    };
    window.HAIKU_RESUMEN_REFRESH_V1 = {
        activo: () => true, publicando: () => false, solicitar: fecha => window.__eventos.dias.push(fecha)
    };
    window.HAIKU_CALENDARIO_NUEVA_V1 = {
        abrir: async ({ cabana, desde, hasta, contacto }) => {
            window.__eventos.nuevas.push({ cabana, desde, hasta, ...(contacto && { contacto }) });
            return true;
        }
    };
    window.haikuSupabase = {
        auth: { onAuthStateChange() {} },
        rpc: async (nombre, parametros) => {
            window.__eventos.llamadas.push({ nombre, parametros });
            if (window.__conflicto) return { data: null, error: { message: 'La cabaña fue ocupada en otro equipo.' } };
            if (nombre === 'haiku_calendario_espera_v1') return { data: {
                nombre: 'Ana', apellido: 'Prueba', cabana: 1, desde: '2026-12-21', hasta: '2026-12-23',
                correo: 'ana@example.test', telefono: '+56911112222', vence_en: '2026-12-21T18:00:00Z'
            }, error: null };
            if (nombre === 'haiku_liberar_bloqueo_calendario') return { data: { ya_liberado: false }, error: null };
            return { data: { bloqueo_id: '00000000-0000-4000-8000-000000000001' }, error: null };
        }
    };
    window.HAIKU_BLOQUEOS_CALENDARIO_SUPABASE_V1 = { refrescar: async () => ++window.__eventos.refrescos };
}

async function ejecutar(browser, width, height, tema) {
    const movil = width < 780;
    const page = await browser.newPage({ viewport: { width, height }, isMobile: movil, hasTouch: movil,
        timezoneId: 'America/Santiago', locale: 'es-CL' });
    const errores = [];
    page.on('pageerror', err => errores.push(err.message));
    page.setDefaultTimeout(3500);
    await page.clock.setFixedTime(new Date('2026-12-21T15:00:00Z'));
    const css = hojas.map(nombre => leer('css/' + nombre + '.css')).join('\n');
    await page.route('**/*', ruta => {
        if (ruta.request().url().endsWith('/haku-cordillera-inverso.svg')) {
            return ruta.fulfill({ contentType: 'image/svg+xml', body: leer('assets/haku-cordillera-inverso.svg') });
        }
        if (!ruta.request().isNavigationRequest()) return ruta.abort();
        return ruta.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="es" data-haiku-tema="' + tema + '"><meta charset="utf-8">'
            + '<meta name="viewport" content="width=device-width,initial-scale=1"><style>' + css + '</style>'
            + cabecera + '<span id="fecha-actual" hidden></span>' + seccion + '</main></html>' });
    });
    await page.goto('http://127.0.0.1/panel.html');
    await page.evaluate(simular);
    for (const nombre of ['haiku-cereza-nav-v1', 'haiku-calendario-linea-v1', 'calendario',
        'haiku-calendario-arrastre-v1', 'haiku-calendario-acciones-v1']) {
        await page.addScriptTag({ content: leer('js/' + nombre + '.js') });
    }
    await page.addScriptTag({ content: catalogo });
    await page.evaluate(() => generarCalendario());
    await page.waitForFunction(() => document.querySelector('.hcl-scroll').scrollLeft > 0);

    const menu = page.locator('#hca-menu');
    const form = page.locator('#hca-form');
    const eventos = () => page.evaluate(() => window.__eventos);
    const capturar = async nombre => {
        if (!process.env.SHOTS) return;
        fs.mkdirSync(process.env.SHOTS, { recursive: true });
        if (movil) await page.waitForTimeout(350); // Dejar que se desvanezca el resaltado táctil de Chromium.
        await page.screenshot({ path: path.join(process.env.SHOTS, nombre + '-' + width + '.png'), animations: 'disabled' });
    };
    const pulsar = (el, opciones) => movil ? el.tap(opciones) : el.click(opciones);
    const celda = (cabana, fecha) => page.locator('.hcl-fila[data-cabana="' + cabana + '"] .hcl-celda[data-fecha="' + fecha + '"]');
    async function marcar(cabana, fecha, salida) {
        const el = celda(cabana, fecha);
        // La columna fija no debe ocultar la celda. Si hace falta, desplazar la grilla entre IN y OUT.
        await el.evaluate(c => {
            const r = c.getBoundingClientRect();
            const visor = c.closest('.hcl-scroll');
            const izquierda = c.closest('.hcl-fila').querySelector('.hcl-rotulo').getBoundingClientRect().right;
            const derecha = visor.getBoundingClientRect().right;
            if (r.x < izquierda || r.right > derecha) visor.scrollLeft += r.x - izquierda - 28;
        });
        const r = await el.boundingBox();
        // El día del relevo permite seleccionar la mitad de salida o de entrada, sin pulsar otra reserva.
        await pulsar(el, { position: { x: r.width * (salida ? 0.25 : 0.75), y: r.height * 0.68 } });
    }
    async function seleccionar(cabana = '2', desde = '2026-12-21', hasta = '2026-12-24') {
        await marcar(cabana, desde, false);
        assert.equal(await menu.isVisible(), false, 'Primer clic solo fija el ingreso');
        await marcar(cabana, hasta, true);
        await menu.waitFor({ state: 'visible' });
    }
    const accion = nombre => pulsar(menu.locator('[data-hca="' + nombre + '"]'));
    const campo = nombre => form.locator('[name="' + nombre + '"]');
    const guardar = () => pulsar(form.locator('[type="submit"]'));
    try {
        // Al cancelar no se crea nada. Se admiten tanto una salida previa como el relevo posterior.
        await seleccionar();
        for (const opcion of ['nueva', 'tentativa', 'bloqueo', 'fuera']) {
            assert.ok(await menu.locator('[data-hca="' + opcion + '"]').isVisible());
        }
        const contenido = await menu.innerText();
        assert.match(contenido, /3 noches/i);
        assert.match(contenido, /495[. ]?000/, 'Tres noches a la tarifa del catálogo de Haku');
        const caja = await menu.boundingBox();
        assert.ok(caja.x >= 0 && caja.x + caja.width <= width + 1 && caja.y >= 0 && caja.y + caja.height <= height + 1);
        await capturar('rango');
        await page.keyboard.press('Escape');
        await menu.waitFor({ state: 'hidden' });
        assert.deepEqual((await eventos()).llamadas, []);
        await page.evaluate(() => { window.haikuTienePermiso = codigo => codigo !== 'cabanas.bloquear'; });
        await seleccionar();
        assert.equal(await menu.locator('[data-hca="nueva"]').isEnabled(), true);
        for (const opcion of ['tentativa', 'bloqueo', 'fuera']) {
            assert.equal(await menu.locator('[data-hca="' + opcion + '"]').isDisabled(), true);
        }
        await page.keyboard.press('Escape');
        await page.evaluate(() => { window.haikuTienePermiso = () => true; });

        // En medio del rango hay una noche ocupada, un Full Day o un bloqueo.
        for (const [cabana, hasta] of [['2', '2026-12-26'], ['3', '2026-12-24'], ['4', '2026-12-24']]) {
            await marcar(cabana, '2026-12-21', false);
            await marcar(cabana, hasta, true);
            assert.equal(await menu.isVisible(), false, 'Se rechaza el cruce en la cabaña ' + cabana);
            await page.keyboard.press('Escape');
        }
        assert.deepEqual((await eventos()).llamadas, []);
        assert.deepEqual((await eventos()).nuevas, []);

        // En la reserva normal sólo se abre el formulario. El rango puede cruzar año.
        await seleccionar('2', '2026-12-30', '2027-01-02');
        await accion('nueva');
        await menu.waitFor({ state: 'hidden' });
        assert.deepEqual((await eventos()).nuevas, [{ cabana: '2', desde: '2026-12-30', hasta: '2027-01-02' }]);
        assert.deepEqual((await eventos()).llamadas, []);

        for (const [opcion, tipo] of [['tentativa', 'tentativa'], ['bloqueo', 'manual'], ['fuera', 'fuera_servicio']]) {
            const previo = (await eventos()).llamadas.length;
            await seleccionar();
            await accion(opcion);
            await form.waitFor({ state: 'visible' });
            assert.equal(await campo('desde').inputValue(), '2026-12-21');
            assert.equal(await campo('hasta').inputValue(), '2026-12-24');
            assert.equal(await campo('cabana').inputValue(), '2');
            assert.equal((await eventos()).llamadas.length, previo);
            if (tipo === 'tentativa') {
                await capturar('tentativa');
                await guardar();
                assert.equal((await eventos()).llamadas.length, previo, 'No se permite guardar una tentativa vacía');
                await campo('nombre').fill('Andrea');
                await campo('apellido').fill('Prueba');
                await campo('correo').fill('prueba@example.test');
                await campo('telefono').fill('+56911112222');
                await campo('duracion').fill('2');
                for (const [unidad, minutos] of [['minutos', 2], ['dias', 2880], ['horas', 120]]) {
                    await campo('unidad').selectOption(unidad);
                    const instante = await page.evaluate(delta => new Date(Date.now() + delta * 60000)
                        .toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short' }), minutos);
                    assert.ok((await form.locator('#hca-vence').textContent()).includes(instante));
                }
            } else {
                await campo('motivo').fill('Prueba de ' + opcion);
            }
            assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
            await guardar();
            await form.waitFor({ state: 'hidden' });
            const { llamadas, refrescos } = await eventos();
            assert.equal(llamadas.length, previo + 1);
            const { nombre, parametros: p } = llamadas[previo];
            assert.equal(nombre, 'haiku_calendario_apartar_v1');
            assert.equal(p.p_tipo, tipo);
            assert.equal(Number(p.p_cabana), 2);
            assert.equal(p.p_desde, '2026-12-21');
            assert.equal(p.p_hasta, '2026-12-24');
            if (tipo === 'tentativa') {
                assert.equal(p.p_minutos, 120);
                assert.equal(p.p_nombre, 'Andrea');
                assert.equal(p.p_apellido, 'Prueba');
                assert.equal(p.p_correo, 'prueba@example.test');
                assert.equal(p.p_telefono, '+56911112222');
            } else {
                assert.equal(p.p_motivo, 'Prueba de ' + opcion);
            }
            assert.equal(refrescos, llamadas.length, 'La disponibilidad se refresca tras cada guardado');
        }
        // Si el servidor detectó un cruce, conservar el formulario sin simular guardado local.
        await seleccionar();
        await accion('fuera');
        await campo('motivo').fill('Reparación de prueba');
        await campo('hasta').fill('2026-12-25');
        await guardar();
        assert.equal((await eventos()).llamadas.length, 3, 'Las fechas editadas se validan de nuevo');
        await campo('hasta').fill('2026-12-24');
        await page.evaluate(() => { window.__conflicto = true; });
        await guardar();
        assert.match(await form.locator('[role="alert"]').innerText(), /otro equipo/);
        assert.equal(await campo('motivo').inputValue(), 'Reparación de prueba');
        assert.equal((await eventos()).refrescos, 3);
        await page.keyboard.press('Escape');
        await form.waitFor({ state: 'hidden' });

        // La barra de una tentativa se consulta por UUID. Revisarla o cancelar nunca la libera.
        const id = await page.evaluate(() => { window.__conflicto = false; return window.__idEspera; });
        const espera = page.locator('#calendario-linea .calendario-reserva-barra[data-tipo-bloqueo="tentativa"]');
        const detalle = page.locator('#hca-dialogo');
        const abrirEspera = async () => {
            await pulsar(espera);
            await detalle.locator('.hca-datos strong').waitFor({ state: 'visible' });
            assert.deepEqual((await eventos()).llamadas.at(-1), { nombre: 'haiku_calendario_espera_v1', parametros: { p_id: id } });
        };
        await pulsar(page.locator('[data-hcl="hoy"]'));
        await abrirEspera();
        const texto = await detalle.innerText();
        const vence = await page.evaluate(() => new Date('2026-12-21T18:00:00Z')
            .toLocaleString('es-CL', { timeZone: 'America/Santiago', dateStyle: 'short', timeStyle: 'short' }));
        for (const dato of ['Ana Prueba', 'Cabaña 1', 'ana@example.test', '+56911112222', vence]) {
            assert.ok(texto.includes(dato), 'Falta el dato de la espera ' + dato);
        }
        await capturar('espera');
        await pulsar(detalle.locator('[data-hca="liberar"]'));
        assert.ok(await detalle.locator('[data-hca="confirmar"]').isVisible());
        await page.keyboard.press('Escape');
        await detalle.waitFor({ state: 'hidden' });
        assert.equal((await eventos()).llamadas.length, 5);
        assert.equal((await eventos()).refrescos, 3);
        await abrirEspera();
        await pulsar(detalle.locator('[data-hca="pasar"]'));
        assert.equal((await eventos()).llamadas.length, 6, 'Preparar requiere confirmación explícita');
        await pulsar(detalle.locator('[data-hca="continuar"]'));
        await detalle.waitFor({ state: 'hidden' });
        const final = await eventos();
        assert.deepEqual(final.llamadas.at(-1), { nombre: 'haiku_liberar_bloqueo_calendario', parametros: { p_bloqueo_id: id } });
        assert.equal(final.refrescos, 4);
        assert.equal(final.nuevas.length, 2);
        const { contacto, ...rango } = final.nuevas.at(-1);
        assert.deepEqual(rango, { cabana: '1', desde: '2026-12-21', hasta: '2026-12-23' });
        assert.equal(contacto.correo, 'ana@example.test');
        assert.deepEqual((await eventos()).dias, [], 'Seleccionar una celda no abre Resumen');
        assert.deepEqual(errores, []);
        console.log('Selección IN/OUT y cuatro acciones verificadas en ' + width + ' × ' + height + ' (' + tema + ')');
    } catch (error) {
        await capturar('error');
        console.error({ width, errores, eventos: await eventos() });
        throw error;
    } finally {
        await page.close();
    }
}

(async () => {
    const browser = await chromium.launch({ executablePath: process.env.HAKU_CHROMIUM_PATH || undefined });
    try {
        for (const [ancho, alto, tema] of [[1440, 900, 'oscuro'], [390, 844, 'claro'], [320, 640, 'oscuro']]) {
            await ejecutar(browser, ancho, alto, tema);
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
