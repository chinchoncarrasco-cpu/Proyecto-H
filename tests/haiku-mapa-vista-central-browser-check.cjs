const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { chromium } = require('playwright');

const read = file => readFileSync(join(__dirname, '..', file), 'utf8');
const markup = read('assets/mapa/recinto.html');
const bridge = read('js/haiku-mapa-v1.js');
const key = 'haiku:mapa:camara:v1:operador-prueba';
const destination = 'https://haiku-mapa.test/';
const centralName = 'Centrar en Recepción y estacionamientos';

async function check(browser, theme, device) {
    const phone = device.startsWith('móvil');
    const sizes = {
        'escritorio':{width:1790,height:653},
        'vista dividida':{width:720,height:552},
        'móvil':{width:360,height:800},
        'móvil compacto':{width:320,height:568},
    };
    const context = await browser.newContext({
        viewport:sizes[device],
        isMobile:phone,
        hasTouch:phone,
    });
    try {
        const page = await context.newPage();
        page.setDefaultTimeout(5000);
        const errors = [];
        page.on('pageerror', error => errors.push(error.message));
        await page.addInitScript(() => {
            window.haikuSesion = {auth:{id:'operador-prueba'}};
            window.haikuTienePermiso = () => true;
            window.snapshotCalls = 0;
            window.haikuSupabase = {
                auth:{onAuthStateChange() {}},
                async rpc(name) {
                    if (name !== 'haiku_mapa_dia_v1') throw new Error('Consulta inesperada: ' + name);
                    window.snapshotCalls++;
                    return {data:{fecha:'2026-11-28',permisos:{vehiculo:true},cabanas:[],elementos:[],personas:[],agenda:[]}};
                },
            };
        });
        await page.route(destination + '**', route => {
            const {pathname} = new URL(route.request().url());
            if (pathname === '/assets/mapa/recinto.html') return route.fulfill({contentType:'text/html',body:markup});
            if (pathname === '/js/haiku-mapa-v1.js') return route.fulfill({contentType:'text/javascript',body:bridge});
            return route.fulfill({contentType:'text/html',body:
                '<!doctype html><html data-haiku-tema="' + (theme === 'dark' ? 'oscuro' : 'claro') + '"><meta charset="utf-8">'
                + '<meta name="viewport" content="width=device-width,initial-scale=1">'
                + '<style>body{margin:0}.menu-item{position:absolute;left:-100vw}'
                + 'iframe{display:block;width:100%;height:100dvh;border:0}</style>'
                + '<button class="menu-item" data-seccion="mapa">Mapa</button>'
                + '<section id="seccion-mapa"><div class="haiku-mapa-viewport"></div><div class="haiku-mapa-aviso"></div></section>'
                + '<script src="/js/haiku-mapa-v1.js"></script>'});
        });
        const frame = page.frameLocator('iframe[data-haiku-mapa-interno]');
        const viewport = frame.locator('#viewport');
        const ready = async () => {
            await frame.locator('#day[datetime="2026-11-28"]').waitFor();
            await frame.locator('#viewport[data-scale]').waitFor();
        };
        const tap = name => {
            const button = frame.getByRole('button',{name,exact:true});
            return phone ? button.tap() : button.click();
        };
        const camera = () => viewport.evaluate(node => new Promise(resolve => requestAnimationFrame(() => {
            const scale = Number(node.dataset.scale);
            resolve({
                x:(node.clientWidth / 2 - Number(node.dataset.x)) / scale,
                y:(node.clientHeight / 2 - Number(node.dataset.y)) / scale,
                scale,width:node.clientWidth,height:node.clientHeight,
            });
        })));
        const closeEnough = (value, expected, tolerance = 0.02) =>
            assert(Math.abs(value - expected) < tolerance, value + ' difiere de ' + expected);
        const sameView = (current, expected) => {
            closeEnough(current.x,expected.x);
            closeEnough(current.y,expected.y);
            closeEnough(current.scale,expected.scale,0.00002);
        };

        await page.goto(destination);
        await ready();
        assert.equal(await frame.locator('html').getAttribute('data-theme'),theme);
        const initial = await camera();
        const initialOffset = await viewport.getAttribute('data-x');
        const previousZoom = Math.min(initial.width - 16,initial.height) / 540;
        closeEnough(initial.x,687,2);
        closeEnough(initial.y,929);
        closeEnough(initial.scale,previousZoom / 1.24,0.00002);
        assert(await viewport.evaluate(node => {
            const frame = node.getBoundingClientRect();
            return ['recepcion','p1','p9','p16'].every(ref => {
                const box = node.querySelector('[data-ref="' + ref + '"]').getBoundingClientRect();
                return box.width > 0 && box.left >= frame.left - 1 && box.right <= frame.right + 1
                    && box.top >= frame.top - 1 && box.bottom <= frame.bottom + 1;
            });
        }));
        assert.deepEqual(await frame.locator('.sectors button').evaluateAll(buttons =>
            buttons.map(button => button.getAttribute('aria-label') || button.textContent.trim())
        ), ['Norte',centralName,'Sur','Cabs']);

        await tap('Acercar');
        closeEnough((await camera()).scale,previousZoom,0.00002);
        await tap('Alejar');
        closeEnough((await camera()).scale,initial.scale,0.00002);
        await tap('Norte');
        const north = await camera();
        closeEnough(north.scale,initial.scale,0.00002);
        if (phone) assert(north.y < 500);
        else sameView(north,{x:345,y:369,scale:initial.scale});
        await tap('Sur');
        const south = await camera();
        closeEnough(south.scale,initial.scale,0.00002);
        if (phone) assert(south.y > 1100);
        else sameView(south,{x:667,y:1187,scale:initial.scale});
        await tap('Cabs');
        const cabins = await camera();
        closeEnough(cabins.x,384);
        if (!phone) sameView(cabins,{x:384,y:500,scale:initial.scale});
        assert(await viewport.evaluate((node, phone) => {
            const bounds = node.getBoundingClientRect();
            const sectors = node.querySelector('.sectors').getBoundingClientRect();
            const zoom = node.querySelector('.zoom').getBoundingClientRect();
            const cabinBoxes = Array.from({length:10}, (_, i) =>
                node.querySelector('[data-ref="c' + (i + 1) + '"] .footprint').getBoundingClientRect());
            const bottom = phone ? Math.min(sectors.top, zoom.top) : bounds.bottom;
            return sectors.right < zoom.left && zoom.right <= bounds.right && cabinBoxes.every(box =>
                box.left >= bounds.left && box.right <= bounds.right && box.top >= bounds.top && box.bottom <= bottom);
        }, phone), 'Cabs encuadra las CAB 1 a 10 con espacio para ambos grupos de botones.');
        await tap('Ver todo el recinto');
        assert((await camera()).scale < initial.scale);
        await tap(centralName);
        sameView(await camera(),initial);
        const buttonHeight = phone ? 38 : 32;
        const controls = await frame.locator('.toolbar button, .viewport-tools button')
            .evaluateAll(buttons => buttons.map(button => button.getBoundingClientRect().height));
        assert.equal(controls.length,16);
        assert(controls.every(height => height === buttonHeight));
        const bay = frame.locator('#regions [data-ref="p1"] .hit');
        await (phone ? bay.tap() : bay.click());
        await frame.getByRole('heading',{name:'Puesto 1',exact:true}).waitFor();
        const parkingActions = await frame.locator('#detail-body .actions').evaluate(row => {
            const bounds = row.getBoundingClientRect();
            return Array.from(row.querySelectorAll('button'), button => {
                const rect = button.getBoundingClientRect();
                return {height:rect.height, width:rect.width, available:bounds.width, text:button.textContent};
            });
        });
        assert.deepEqual(parkingActions.map(action => action.text),['Registrar vehículo','Desde favoritos']);
        assert(parkingActions.every(action => action.height === buttonHeight && action.width < action.available * .7));
        await tap('Cerrar detalle');
        await frame.locator('#viewport[data-x="' + initialOffset + '"]').waitFor();
        sameView(await camera(),initial);
        const initialCalls = await page.evaluate(() => window.snapshotCalls);
        await tap('Actualizar mapa');
        await page.waitForFunction(calls => window.snapshotCalls > calls,initialCalls);

        const box = await viewport.boundingBox();
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        let touch;
        if (phone) {
            const session = await context.newCDPSession(page);
            touch = (type,touchPoints) => session.send('Input.dispatchTouchEvent',{type,touchPoints});
            await touch('touchStart',[{x:x-32,y,id:1},{x:x+32,y,id:2}]);
            await touch('touchMove',[{x:x-56,y,id:1},{x:x+56,y,id:2}]);
            await touch('touchEnd',[]);
        } else {
            await page.mouse.move(x,y);
            await page.keyboard.down('Control');
            await page.mouse.wheel(0,-180);
            await page.keyboard.up('Control');
        }
        const zoomed = await camera();
        assert(zoomed.scale > initial.scale + .1);
        if (phone) {
            await touch('touchStart',[{x,y}]);
            await touch('touchMove',[{x:x+35,y:y+62}]);
            await touch('touchEnd',[]);
        } else {
            await page.mouse.move(x,y);
            await page.mouse.down();
            await page.mouse.move(x+35,y+62,{steps:5});
            await page.mouse.up();
        }
        const chosen = await camera();
        assert(Math.abs(chosen.y - zoomed.y) > 10);
        await page.waitForFunction(({key,chosen}) => {
            const saved = JSON.parse(sessionStorage.getItem(key));
            return saved && Math.abs(saved.y - chosen.y) < .02 && Math.abs(saved.scale - chosen.scale) < .00002;
        }, {key,chosen});

        const calls = await page.evaluate(() => window.snapshotCalls);
        await page.evaluate(() => document.dispatchEvent(new Event('haiku:resumen-datos-actualizados')));
        await page.waitForFunction(calls => window.snapshotCalls > calls,calls);
        sameView(await camera(),chosen);
        await page.reload();
        await ready();
        sameView(await camera(),chosen);

        await page.evaluate(() => {
            document.documentElement.classList.add('haiku-privacidad-bloqueada');
            window.dispatchEvent(new Event('haiku:privacidad-cambio'));
        });
        await page.locator('iframe[data-haiku-mapa-interno]').waitFor({state:'detached'});
        await page.evaluate(() => {
            document.documentElement.classList.remove('haiku-privacidad-bloqueada');
            window.dispatchEvent(new Event('haiku:privacidad-cambio'));
        });
        await ready();
        sameView(await camera(),chosen);

        await tap(centralName);
        await page.waitForFunction(key => sessionStorage.getItem(key) === null, key);
        await page.reload();
        await ready();
        sameView(await camera(),initial);
        assert.deepEqual(errors,[]);
        console.log('Encuadres y controles del mapa verificados',theme,device);
    } finally {
        await context.close();
    }
}

(async () => {
    const browser = await chromium.launch({executablePath:process.env.HAKU_BROWSER_PATH});
    try {
        for (const theme of ['light','dark']) {
            for (const device of ['escritorio','vista dividida','móvil','móvil compacto']) await check(browser,theme,device);
        }
    } finally {
        await browser.close();
    }
})().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
