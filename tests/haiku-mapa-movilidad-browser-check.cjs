const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const markup = readFileSync(join(__dirname, '../assets/mapa/recinto.html'), 'utf8');
const rules = readFileSync(join(__dirname, '../js/haiku-reserva-estado-manual-v1.js'), 'utf8');
const fixture = {
    fecha:'2026-11-28', permisos:{persona:true,vehiculo:true}, personas:[], agenda:[],
    cabanas:[
        {numero:1, estado_operativo:'libre-ingresa', ingreso_estadia_id:'walk', ingreso_reserva_id:'r-walk',
            ingreso_titular:'Llegada de prueba', aseo_estado:'completado'},
        {numero:11, estado_operativo:'sale-ingresa', salida_estadia_id:'car', salida_reserva_id:'r-car',
            ingreso_estadia_id:'next', ingreso_reserva_id:'r-next'},
    ],
    ocupacion_estadias:{walk:{huespedes:2,noches:1,por_llegar:true}, car:{hospedada:true}, next:{por_llegar:true}},
    movilidad:{walk:{revision:0}, car:{revision:0}, next:{revision:0}},
    notas_resumen:{1:['Dejar batas']},
    elementos:[{id:'car-11',tipo:'vehiculo',puesto:11,reserva_id:'r-car',revision:3,
        datos:{vehiculo:'Sedán',patente:'TEST11',estacionado:true}}],
};

async function check(browser, theme, phone) {
    const context = await browser.newContext({
        viewport:phone ? {width:390,height:820} : {width:1350,height:790}, isMobile:phone, hasTouch:phone,
    });
    try {
        const page = await context.newPage();
        page.setDefaultTimeout(6000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(({theme, fixture}) => {
            window.mobilityFixture = fixture;
            window.mobilityWrites = [];
            window.ReactNativeWebView = {
                postMessage(raw) {
                    const msg = JSON.parse(raw);
                    if (msg.type === 'ready') return window.HaikuMap.receive({channel:msg.channel,type:'init',theme});
                    if (msg.type !== 'request') return;
                    let data;
                    if (msg.method === 'snapshot') data = fixture;
                    else if (msg.method === 'reservationState') data = {fichas:[]};
                    else if (msg.method === 'cabinMobility') {
                        const args = msg.args;
                        const previous = fixture.movilidad[args.p_estadia];
                        if (previous.revision !== args.p_revision) throw new Error('Revisión incorrecta');
                        window.mobilityWrites.push(args);
                        const now = new Date(Date.parse('2026-11-28T15:00:00Z') + window.mobilityWrites.length * 1000).toISOString();
                        data = fixture.movilidad[args.p_estadia] = {
                            revision:previous.revision+1, accion:args.p_accion, medio:args.p_medio,
                            llegada_medio:args.p_accion === 'llegada' ? args.p_medio : previous.llegada_medio,
                            ultima_entrada:args.p_accion === 'salida' ? previous.ultima_entrada : now,
                            ultima_salida:args.p_accion === 'salida' ? now : previous.ultima_salida,
                        };
                    } else throw new Error('Solicitud inesperada: ' + msg.method);
                    window.HaikuMap.receive({channel:msg.channel,type:'reply',id:msg.id,data:structuredClone(data)});
                },
            };
        }, {theme, fixture});
        await page.route('https://haku-mobility.test/', route => route.fulfill({contentType:'text/html',body:markup}));
        await page.route('**/haiku-reserva-estado-manual-v1.js*', route => route.fulfill({contentType:'text/javascript',body:rules}));
        await page.goto('https://haku-mobility.test/');
        const region = key => page.locator('#regions [data-ref="' + key + '"]');
        const detail = page.locator('#details');
        const panel = detail.locator('.cabin-mobility');
        const action = name => panel.getByRole('button',{name,exact:true});
        const press = locator => phone ? locator.tap() : locator.click();
        const refresh = () => page.evaluate(() => window.HaikuMap.receive({channel:'haiku:mapa:v1',type:'refresh'}));
        const openCabin = async number => {
            await press(region('c'+number).locator('.footprint'));
            await press(panel.locator('summary'));
        };
        await region('p1').waitFor();
        assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
        const scale = phone ? .82 : 1.2;
        await page.evaluate(scale => center([630,900],scale),scale);
        await page.waitForFunction(scale => Number(document.querySelector('#viewport').dataset.scale) === scale, scale);
        assert.equal(await page.locator('.cabin-mobility-badge').count(),0);
        assert.notEqual(await region('p1').getAttribute('data-parking-reserved'),null);
        await openCabin(1);
        assert.equal(await action('Registrar llegada').isEnabled(),false);
        await press(action('Bicicleta'));
        await press(action('Registrar llegada'));
        await panel.getByText('Llegada registrada.',{exact:true}).waitFor();
        const bikeBadge = page.getByRole('button',{name:'CAB 1 · Bicicleta · En el recinto'});
        await bikeBadge.waitFor();
        assert.equal(await region('p1').getAttribute('data-parking-reserved'),null);
        assert.equal(await region('p1').locator('.parking-car').count(),0);
        assert.equal(await region('c1').locator('.cabin-note-badge').count(),1);

        await press(action('A pie'));
        await press(action('Marcar salida'));
        await panel.getByText('Salida registrada.',{exact:true}).waitFor();
        const away = page.getByRole('button',{name:'CAB 1 · A pie · Fuera del recinto'});
        await away.waitFor();
        assert.notEqual(await away.getAttribute('data-away'),null);
        assert.equal(await region('p1').getAttribute('data-parking-reserved'),null);
        await press(detail.getByRole('button',{name:'Cerrar detalle',exact:true}));
        if (!phone) {
            await away.hover();
            await page.locator('#tooltip').getByText('A pie · Fuera del recinto',{exact:true}).waitFor();
        }
        await press(away);
        assert.notEqual(await panel.getAttribute('open'),null);
        await press(action('Marcar entrada'));
        await panel.getByText('Entrada registrada.',{exact:true}).waitFor();
        await page.getByRole('button',{name:'CAB 1 · A pie · En el recinto'}).waitFor();
        assert.match(await panel.locator('.rows').innerText(),/Llegada\s+Bicicleta/);
        await press(detail.getByRole('button',{name:'Cerrar detalle',exact:true}));

        await openCabin(11);
        assert.equal(await action('Registrar llegada').count(),0);
        await press(action('A pie'));
        await press(action('Marcar salida'));
        await panel.getByText('Salida registrada.',{exact:true}).waitFor();
        await page.getByRole('button',{name:'CAB 11 · A pie · Fuera del recinto'}).waitFor();
        assert.notEqual(await region('p11').getAttribute('data-parking-hosted'),null);
        assert.equal(await region('p11').getAttribute('data-vehicle-away'),null);
        assert.deepEqual(await page.evaluate(() => window.mobilityFixture.elementos),fixture.elementos);
        const writes = await page.evaluate(() => window.mobilityWrites);
        assert.deepEqual(writes.map(w=>[w.p_estadia,w.p_numero,w.p_accion,w.p_medio,w.p_revision]), [
            ['walk',1,'llegada','bici',0], ['walk',1,'salida','pie',1], ['walk',1,'entrada','pie',2], ['car',11,'salida','pie',0],
        ]);

        await detail.getByText('Salida registrada.',{exact:true}).waitFor();
        await action('Marcar entrada').waitFor();
        await page.waitForFunction(() => !document.querySelector('#reload').disabled);
        await page.evaluate(() => {
            delete window.mobilityFixture.movilidad.car;
            window.mobilityFixture.ocupacion_estadias.car = {hospedada:false,checked_out:true};
            window.mobilityFixture.cabanas[1].salida_checkout_en = '2026-11-28T16:00:00Z';
        });
        await refresh();
        await region('movilidad-11').waitFor({state:'detached'});
        assert.equal(await panel.getAttribute('open'),null);
        await press(panel.locator('summary'));
        assert.equal(await action('Registrar llegada').isEnabled(),false);
        assert.deepEqual(errors,[]);
        console.log('Movilidad de cabañas verificada',theme,phone ? 'móvil' : 'escritorio');
    } finally {
        await context.close();
    }
}

(async () => {
    const browser = await chromium.launch({executablePath:process.env.HAKU_BROWSER_PATH});
    try {
        for (const theme of ['light','dark']) {
            await check(browser,theme,false);
            await check(browser,theme,true);
        }
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
