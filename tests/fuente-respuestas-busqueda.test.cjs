const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const root = path.resolve(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const server = http.createServer((req, res) => {
    const name = new URL(req.url, 'http://localhost').pathname.slice(1);
    if (!name) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end('<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/css/haiku-paleta-v1.css"><link rel="stylesheet" href="/css/haiku-fuente-informativa-v1.css"><style>*{box-sizing:border-box}body{margin:0;font:14px system-ui;background:var(--cereza-lienzo)}</style><body>');
    }
    if (!/^(js|css)\/[\w.-]+$/.test(name) || !fs.existsSync(path.join(root, name))) return res.writeHead(404).end();
    res.setHeader('Content-Type', (name.endsWith('.css') ? 'text/css' : 'text/javascript') + '; charset=utf-8');
    res.end(fs.readFileSync(path.join(root, name)));
});
async function comprobar(browser, width, tema) {
    const origin = 'http://127.0.0.1:' + server.address().port;
    const context = await browser.newContext({ viewport: { width, height: 850 }, permissions: ['clipboard-read','clipboard-write'], hasTouch: width < 500 });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(origin);
    await page.evaluate(async ({ html, tema }) => {
        document.documentElement.dataset.haikuTema = tema;
        const section = new DOMParser().parseFromString(html, 'text/html').getElementById('seccion-fuente-informativa');
        section.classList.add('activa');
        document.body.append(section);
        window.haikuSesion = { auth: { id:'prueba' } };
        const rows = [
            {id:'01',titulo:'/Promoparalafechaindicada',texto:'Promoción paralafechaindicada',canal:'whatsapp'},
            {id:'02',titulo:'/Paralafechaindicada',texto:'Texto literal de fecha',canal:'whatsapp'},
            {id:'03',titulo:'/Paralacantidad',texto:'Texto literal de cantidad',canal:'whatsapp'},
            {id:'04',titulo:'/Otro',texto:'parala dentro del texto',canal:'whatsapp'},
            {id:'05',titulo:'/PáralaMeta',texto:'Respuesta Meta',canal:'meta'},
        ].map(row => ({ ...row, propietario:'prueba', revision:'r1' }));
        window.haikuSupabase = {
            auth:{ onAuthStateChange() {} },
            storage:{ from(){ return {}; } },
            from(name) {
                const q={select:()=>q,eq:()=>q,order:()=>q,range:async()=>({data:name==='haiku_fuente_cuenta_v1'?rows:[]}),maybeSingle:async()=>({data:null})};
                return q;
            }
        };
        await import('/js/haiku-fuente-informativa-v1.js');
    }, { html, tema });
    await page.getByRole('button',{name:'Sincronizar ahora',exact:true}).waitFor();
    await page.waitForFunction(()=>document.querySelector('.fuente-lista').textContent.includes('/Paralafechaindicada'));
    const input = page.locator('.fuente-buscar');
    const names = () => page.locator('.fuente-lista .fuente-fila button:first-child').allTextContents();
    const current = page.locator('.fuente-lista [aria-current="true"]');
    const copy = async expected => {
        await input.press('Enter');
        await page.waitForFunction(async value => await navigator.clipboard.readText()===value,expected);
        assert.ok(await input.evaluate(el=>document.activeElement===el));
        assert.equal(await page.locator('.fuente-estado').innerText(),'Texto copiado.');
    };
    await input.fill('rang');
    assert.deepEqual(await names(), ['/RangoPrecio','/RangoPrecio1']);
    assert.equal(await current.getAttribute('aria-label'),'Copiar /RangoPrecio');
    assert.ok(await current.evaluate(el=>el.classList.contains('fuente-primario')));
    assert.ok(await input.evaluate(el=>document.activeElement===el));
    await copy(await page.locator('.fuente-texto').innerText());
    await input.fill('parala');
    assert.deepEqual(await names(), ['/Paralafechaindicada','/Paralacantidad']);
    assert.equal(await current.getAttribute('aria-label'),'Copiar /Paralafechaindicada');
    await copy('Texto literal de fecha');
    await input.press('ArrowDown');
    assert.equal(await current.getAttribute('aria-label'),'Copiar /Paralacantidad');
    await copy('Texto literal de cantidad');
    await input.fill('/PARALA');
    assert.equal(await current.getAttribute('aria-label'),'Copiar /Paralafechaindicada');
    await copy('Texto literal de fecha');
    await input.fill('lafecha');
    assert.deepEqual(await names(),[]);
    await input.press('Enter');
    assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'Texto literal de fecha');
    await input.fill('promo');
    assert.deepEqual(await names(), ['/Promohaiku','/Promoparalafechaindicada']);
    await input.fill('parala');
    await page.getByRole('button',{name:'/Paralacantidad',exact:true}).click();
    assert.equal(await page.locator('.fuente-cabecera-visor h3').innerText(),'/Paralacantidad');
    assert.equal(await page.locator('.fuente-lista').isVisible(),false);
    await page.getByRole('button',{name:'Meta',exact:true}).click();
    await input.fill('parala');
    assert.deepEqual(await names(),['/PáralaMeta']);
    await copy('Respuesta Meta');
    await input.press('Escape');
    assert.equal(await page.locator('.fuente-lista').isVisible(),false);
    await page.getByRole('button',{name:'WhatsApp',exact:true}).click();
    await input.fill('parala');
    await page.getByRole('button',{name:'Copiar /Paralacantidad',exact:true}).click();
    await page.waitForFunction(async()=>await navigator.clipboard.readText()==='Texto literal de cantidad');
    await input.fill('parala');
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    if(process.env.HAKU_SHOTS)await page.screenshot({path:process.env.HAKU_SHOTS+'/fuente-'+width+'-'+tema+'.png'});
    assert.deepEqual(errors,[]);
    await context.close();
}
(async()=>{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const browser=await chromium.launch({executablePath:process.env.HAKU_CHROMIUM_PATH});
    try {
        for(const width of [1440,390])for(const tema of ['claro','oscuro'])await comprobar(browser,width,tema);
        console.log('OK · Copia directa, selección por teclado, prefijos y canales en escritorio y móvil, temas claro y oscuro.');
    }finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.close());
