const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const archivo = nombre => path.resolve(__dirname, '..', nombre);
const html = fs.readFileSync(archivo('index.html'), 'utf8');

async function comprobar(browser, width, tema) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, hasTouch: width < 500 });
    page.setDefaultTimeout(3000);
    const errores = [];
    page.on('pageerror', err => errores.push(err.message));
    // Origen local para localStorage. Ninguna solicitud llega a la red.
    await page.route('**/*', ruta => ruta.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' }));
    await page.goto('https://prueba.invalid/');
    await page.evaluate(({ html, tema }) => {
        document.documentElement.dataset.haikuTema = tema;
        document.documentElement.classList.add('haiku-cabanas-pendiente');
        const seccion = new DOMParser().parseFromString(html, 'text/html').getElementById('seccion-cabanas');
        document.body.append(seccion);
        seccion.classList.add('activa');
        window.fechaSeleccionada = '2026-12-18';
        window.haikuSesion = { auth: { id: 'prueba' } };
        const cabanas = { 8: { revisionCompletaCiclo: { fecha: fechaSeleccionada, verificado: true } } };
        window.obtenerDatosDia = () => ({ cabanas });
        window.avisos = [];
        window.HAIKU_DIALOGOS = { aviso: mensaje => avisos.push(mensaje) };
        window.escrituras = [];
        window.HAIKU_REVISION_SUPABASE_V1 = {
            guardarEstadoRevision(numero, valor, fecha) {
                escrituras.push([String(numero), valor, fecha]);
                return new Promise((resolve, reject) => {
                    window.terminar = exito => {
                        if (!exito) return reject(new Error('Fallo simulado'));
                        Object.assign(cabanas[numero].revisionCompletaCiclo, { estado: 'completada', resultado: valor });
                        resolve();
                    };
                });
            }
        };
    }, { html, tema });
    await page.addStyleTag({ path: archivo('css/sites-cabanas-v1.css') });
    await page.addScriptTag({ path: archivo('js/sites-cabanas-v1.js') });
    assert.deepEqual(errores, []);
    const fila = page.locator('[data-cb-cabin="8"]');
    const selector = fila.locator('[data-cb-revision-select]');
    const revision = fila.locator('[data-cb-revision-state]');
    const final = fila.locator('[data-cb-final-state]');
    const otra = page.locator('#aseo-resumen [data-aseo-encargado="9"]');
    await otra.evaluate(input => { input.value = 'Borrador'; });
    for (const [valor, texto, previo, exito] of [['lista', 'Lista', 'Pendiente', true], ['pendiente', 'Pendiente', 'Lista', false]]) {
        await selector.focus();
        await selector.selectOption(valor);
        assert.equal(await revision.innerText(), texto);
        assert.equal(await fila.locator('[data-cb-repaso]').innerText(), 'Guardando…');
        assert.ok(await fila.locator('[data-cb-repaso]').isDisabled());
        assert.equal(await final.innerText(), previo);
        // Simula una actualización de la misma fila mientras el servidor aún no responde.
        await page.evaluate(() => HAIKU_CABANAS_SITES_V1.actualizarEstadoCabana('8'));
        assert.equal(await revision.innerText(), texto);
        assert.ok(await selector.isDisabled());
        assert.ok(await page.locator('#aseo-resumen [data-cb-revision-select="9"]').isEnabled());
        assert.equal(await otra.inputValue(), 'Borrador');
        await page.evaluate(ok => terminar(ok), exito);
        assert.ok(await selector.isEnabled());
        assert.equal(await fila.locator('[data-cb-repaso]').innerText(), 'Repaso');
        assert.equal(await selector.inputValue(), 'lista');
        assert.equal(await revision.innerText(), 'Lista');
        assert.equal(await final.innerText(), 'Lista');
        assert.equal(await otra.inputValue(), 'Borrador');
    }
    assert.equal(await page.evaluate(() => avisos.length), 1);
    assert.deepEqual(await page.evaluate(() => escrituras), [['8', 'lista', '2026-12-18'], ['8', 'pendiente', '2026-12-18']]);
    // Los once avisos de Repaso de un mismo resumen sólo reconstruyen una vez la tabla.
    const cambios = await page.evaluate(async () => {
        const lista = document.querySelector('[data-cb-cabin="8"]').parentElement;
        const observador = new MutationObserver(() => {});
        observador.observe(lista, { childList: true });
        let publicando = true;
        window.HAIKU_RESUMEN_REFRESH_V1 = { publicando: () => publicando };
        const api = window.HAIKU_CABANAS_SITES_V1;
        for (let n = 1; n <= 11; ++n) api.actualizarEstadoCabana(n);
        api.pintarOperacion(fechaSeleccionada);
        const durante = observador.takeRecords().length;
        publicando = false;
        await Promise.resolve();
        const despues = observador.takeRecords().length;
        observador.disconnect();
        return [durante, despues];
    });
    assert.deepEqual(cambios, [0, 1]);
    assert.deepEqual(errores, []);
    await page.close();
}

(async () => {
    const browser = await chromium.launch({ executablePath: process.env.HAKU_CHROMIUM_PATH });
    try {
        for (const ancho of [1440, 390]) for (const tema of ['claro', 'oscuro']) await comprobar(browser, ancho, tema);
        console.log('OK · Revisión por fila, confirmación y error en escritorio y móvil con ambos temas.');
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
