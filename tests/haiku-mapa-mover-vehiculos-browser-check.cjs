const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const markup = readFileSync(join(__dirname, '../assets/mapa/recinto.html'), 'utf8');
const details = {
    vehiculo:'Camioneta', patente:'TEST15', color:'Gris', modelo:'Prueba', nota:'Auto habitual',
    estacionado:false, llegada:'2026-11-28T15:00:00Z', ultima_salida:'2026-11-28T18:00:00Z',
};
const fixture = {
    fecha:'2026-11-28', permisos:{vehiculo:true}, cabanas:[], personas:[], agenda:[],
    elementos:[
        {id:'auto-adicional',revision:3,tipo:'vehiculo',puesto:15,reserva_id:null,vehiculo_id:null,datos:details},
        {id:'auto-ocupado',revision:1,tipo:'vehiculo',puesto:9,datos:{vehiculo:'SUV',patente:'TEST09',estacionado:true}},
    ],
};

async function check(browser, theme, phone) {
    const context = await browser.newContext({
        viewport:phone ? {width:390,height:820} : {width:1350,height:790}, isMobile:phone, hasTouch:phone,
    });
    try {
        const page = await context.newPage();
        page.setDefaultTimeout(5500);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(({theme,fixture}) => {
            window.parkingFixture = fixture;
            window.parkingSaves = [];
            window.ReactNativeWebView = {
                postMessage(raw) {
                    const msg = JSON.parse(raw);
                    if (msg.type === 'ready') return window.HaikuMap.receive({channel:msg.channel,type:'init',theme});
                    if (msg.type !== 'request') return;
                    let data = fixture;
                    let error;
                    if (msg.method === 'save') {
                        const args = msg.args;
                        window.parkingSaves.push(args);
                        const row = fixture.elementos.find(record => record.id === args.p_id);
                        const fields = args.p_datos;
                        if (window.rejectParkingMove || args.p_revision !== row.revision) {
                            window.rejectParkingMove = false;
                            error = {code:'40001', message:'El elemento cambió. Actualiza el mapa antes de editar.'};
                        } else {
                            if (args.p_accion !== 'guardar') throw new Error('Acción inesperada: ' + args.p_accion);
                            row.puesto = fields.puesto;
                            row.reserva_id = fields.reserva_id;
                            row.vehiculo_id = fields.vehiculo_id;
                            Object.assign(row.datos,{
                                vehiculo:fields.vehiculo, patente:fields.patente, modelo:fields.modelo,
                                color:fields.color, nota:fields.nota,
                            });
                            row.revision++;
                            data = {id:row.id,revision:row.revision};
                        }
                    } else if (msg.method !== 'snapshot') {
                        throw new Error('Consulta inesperada: ' + msg.method);
                    }
                    window.HaikuMap.receive({channel:msg.channel,type:'reply',id:msg.id,data:structuredClone(data),error});
                },
            };
        }, {theme,fixture});
        await page.route('https://haku-mover.test/', route => route.fulfill({contentType:'text/html',body:markup}));
        const bay = n => page.locator('#regions [data-ref="p' + n + '"]');
        const source = bay(15).locator('[data-vehicle-grip]');
        const panel = page.locator('#details');
        const feedback = page.locator('#vehicle-move-feedback');
        const dragging = page.locator('#viewport[data-moving-vehicle]');
        const click = locator => phone ? locator.tap() : locator.click();
        const submissions = () => page.evaluate(() => window.parkingSaves);
        const refresh = () => page.evaluate(() => window.HaikuMap.receive({channel:'haiku:mapa:v1',type:'refresh'}));
        const open = async () => {
            await source.waitFor();
            assert.equal(await page.locator('html').getAttribute('data-theme'),theme);
            await page.evaluate(() => center([785,960],1.18));
            await page.waitForFunction(() => Number(document.getElementById('viewport').dataset.scale) === 1.18);
        };
        await page.goto('https://haku-mover.test/');
        await open();

        // The same update is accessible from the vehicle sheet without dragging.
        await click(source);
        await click(panel.getByRole('button',{name:'Mover',exact:true}));
        await panel.getByRole('combobox',{name:'Puesto de destino'}).selectOption('16');
        await click(panel.getByRole('button',{name:'Mover',exact:true}));
        await panel.getByRole('heading',{name:'Dueña',exact:true}).waitFor();
        await panel.getByText('Fuera del recinto',{exact:true}).waitFor();
        assert.equal((await submissions())[0].p_datos.puesto,16);

        await page.reload();
        await open();
        const device = phone ? await context.newCDPSession(page) : null;
        const centerOf = async locator => {
            const box = await locator.boundingBox();
            assert(box);
            return {x:box.x + box.width / 2,y:box.y + box.height / 2};
        };
        const touch = (type,touchPoints) => device.send('Input.dispatchTouchEvent',{type,touchPoints});
        async function holdAndHover(number) {
            const start = await centerOf(source);
            const end = await centerOf(bay(number).locator('.hit'));
            if (phone) {
                await touch('touchStart',[start]);
                await dragging.waitFor();
                await touch('touchMove',[end]);
            } else {
                await page.mouse.move(start.x,start.y);
                await page.mouse.down();
                await page.mouse.move(end.x,end.y,{steps:7});
                await dragging.waitFor();
            }
            assert.equal(await page.locator('#vehicle-drag-layer .parking-car').count(),1);
        }
        async function release(cancel = false) {
            if (phone) await touch(cancel ? 'touchCancel' : 'touchEnd',[]);
            else {
                if (cancel) await page.keyboard.press('Escape');
                await page.mouse.up();
            }
            await dragging.waitFor({state:'detached'});
            assert.equal(await page.locator('#vehicle-drag-layer .parking-car').count(),0);
        }
        const camera = () => page.locator('#viewport').evaluate(node => [node.dataset.scale,node.dataset.x,node.dataset.y]);
        const initialCamera = await camera();

        await holdAndHover(9);
        await feedback.getByText('Ese puesto ya está ocupado.',{exact:true}).waitFor();
        assert.equal(await bay(9).getAttribute('data-vehicle-drop'),'blocked');
        await release();
        assert.equal((await submissions()).length,0);

        await page.evaluate(() => {
            window.parkingFixture.elementos[0].reserva_id = 'estadía-vinculada';
            window.parkingFixture.elementos[0].vehiculo_id = 'ficha-vinculada';
        });
        await refresh();
        await holdAndHover(16);
        await feedback.getByText('El puesto Dueña requiere un vehículo sin estadía vinculada.',{exact:true}).waitFor();
        await release();
        assert.equal((await submissions()).length,0);
        await page.evaluate(() => {
            window.parkingFixture.elementos[0].reserva_id = null;
            window.parkingFixture.elementos[0].vehiculo_id = null;
        });
        await refresh();

        await holdAndHover(16);
        await feedback.getByText('Mover a Dueña',{exact:true}).waitFor();
        assert.equal(await bay(16).getAttribute('data-vehicle-drop'),'allowed');
        await release(true);
        assert.equal((await submissions()).length,0);
        assert.equal(await bay(16).locator('.parking-car').count(),0);
        assert.deepEqual(await camera(),initialCamera);

        await page.evaluate(() => { window.rejectParkingMove = true; });
        await holdAndHover(16);
        await release();
        await feedback.getByText('El elemento cambió. Actualiza el mapa antes de editar.',{exact:true}).waitFor();
        await source.waitFor();
        assert.equal(await bay(16).locator('.parking-car').count(),0);
        await holdAndHover(16);
        await release();
        await feedback.getByText('Vehículo movido a Dueña.',{exact:true}).waitFor();
        await bay(16).locator('.parking-car').waitFor();
        assert.equal(await bay(15).locator('.parking-car').count(),0);
        assert.deepEqual(await camera(),initialCamera);
        const saves = await submissions();
        assert.equal(saves.length,2);
        assert.deepEqual(saves[1].p_datos,{
            puesto:16,reserva_id:null,vehiculo_id:null,vehiculo:'Camioneta',
            patente:'TEST15',modelo:'Prueba',color:'Gris',nota:'Auto habitual',
        });
        assert.deepEqual(await page.evaluate(() => window.parkingFixture.elementos[0].datos),details);
        assert.deepEqual(errors,[]);
        console.log('Traslado de vehículos verificado',theme,phone ? 'móvil' : 'escritorio');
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
