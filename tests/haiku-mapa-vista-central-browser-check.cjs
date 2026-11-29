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

async function check(browser, theme, phone) {
    const context = await browser.newContext({
        viewport:phone ? {width:360,height:800} : {width:1790,height:653},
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
        closeEnough(initial.x,676,2);
        closeEnough(initial.y,936);
        closeEnough(initial.scale,Math.min(initial.width - 16,initial.height) / 540,0.00002);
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
        ), ['Norte',centralName,'Sur']);

        await tap('Norte');
        assert((await camera()).y < 500);
        await tap('Sur');
        assert((await camera()).y > 1100);
        await tap('Ver todo el recinto');
        assert((await camera()).scale < initial.scale);
        await tap(centralName);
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
        console.log('Vista central y recarga verificadas',theme,phone ? 'móvil' : 'escritorio');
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
