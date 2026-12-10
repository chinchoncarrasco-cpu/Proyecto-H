const { readFileSync, writeFileSync } = require('node:fs');
const { join, resolve } = require('node:path');

const destino = process.argv[2];
if (!destino) throw new Error('Indica la ruta del repositorio Haku-Mobile.');
const web = resolve(__dirname, '..');
const leer = nombre => readFileSync(join(web,nombre),'utf8');
const seccion = leer('index.html').match(/<section id="seccion-inventario"[\s\S]*?<\/section>/)[0]
    .replace('class="seccion-app"','class="seccion-app activa"')
    .replace(/^.*data-stock-vista="general".*\n/m,'');
const estilos = ['haiku-paleta-v1','haiku-inventario-v1'].map(x => leer('css/' + x + '.css')).join('\n');
const puente = `
(() => {
    const channel = 'haiku:stock:v1';
    let seq = 0;
    let initialized = false;
    let location = '';
    let movimiento = '';
    const pending = new Map();
    function send(message) {
        const value = {channel,...message};
        if (window.ReactNativeWebView) window.ReactNativeWebView.postMessage(JSON.stringify(value));
        else window.parent.postMessage(value,'*');
    }
    function receive(value) {
        if (value?.channel !== channel) return;
        if (value.type === 'init' || value.type === 'sync') {
            document.documentElement.dataset.haikuTema = value.theme === 'dark' ? 'oscuro' : 'claro';
            if (!initialized) {
                initialized = true;
                window.haikuSesion = {auth:{id:'native'}};
                window.dispatchEvent(new Event('haiku:auth-ready'));
            }
            if (!value.movimiento) movimiento = '';
            if (value.movimiento && movimiento !== value.movimiento) {
                movimiento = value.movimiento;
                if (movimiento.startsWith('conteo:')) window.HAIKU_STOCK_UBICACIONES?.registrarConteo(movimiento.slice(7));
                else window.HAIKU_STOCK_UBICACIONES?.registrarMovimiento(movimiento === 'nuevo' ? '' : movimiento);
                send({type:'movimiento-solicitado',movimiento});
            } else if (value.location && location !== value.location) {
                location = value.location;
                window.HAIKU_STOCK_UBICACIONES?.abrir(location);
            } else if (value.type === 'sync') document.dispatchEvent(new Event('haiku:stock-actualizado'));
        } else if (value.type === 'reply') {
            const job = pending.get(value.id);
            if (!job) return;
            clearTimeout(job.timer);
            pending.delete(value.id);
            job.resolve({data:value.data,error:value.error});
        }
    }
    window.HaikuStockEmbed = {receive,ready:() => send({type:'ready'})};
    window.addEventListener('message', event => { if (event.source === window.parent) receive(event.data); });
    window.haikuTienePermiso = () => initialized;
    window.haikuSupabase = {
        auth:{onAuthStateChange(){}},
        rpc(method,args) {
            const id = ++seq;
            return new Promise(resolve => {
                const timer = setTimeout(() => {
                    pending.delete(id);
                    resolve({error:{message:'La consulta tardó demasiado.'}});
                },18000);
                pending.set(id,{resolve,timer});
                send({type:'request',id,method,args});
            });
        },
    };
    document.addEventListener('click',event => {
        const boton = event.target.closest('[data-stock-accion]');
        if (['cabanas','reservas'].includes(boton?.dataset.stockAccion)) send({type:'navigate',page:boton.dataset.stockAccion});
    });
})();`;
const js = leer('js/haiku-stock-ubicaciones-v1.js').replace(/assets\/inventario\/[a-z-]+\.svg/g,
    ruta => 'data:image/svg+xml;base64,' + Buffer.from(leer(ruta)).toString('base64'));
if (/<\/script/i.test(js + puente) || /<\/style/i.test(estilos)) throw new Error('Revisa los recursos insertados.');
const html = `<!doctype html><html lang="es"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; form-action 'none'; base-uri 'none'">
<title>Stock de Haiku</title>
<style>${estilos}
body { margin:0; background:var(--cereza-lienzo); font:16px system-ui,sans-serif; }
#seccion-inventario.activa { padding:8px 12px 14px; }
#seccion-inventario .inv-cabecera h1 { font-size:1.4rem; }
</style><body>${seccion}
<script>${puente}</script><script>${js}</script><script>window.HaikuStockEmbed.ready();</script></body></html>`;
writeFileSync(resolve(destino,'features/inventario/stockDocument.ts'),
    '// Generado con scripts/sync-stock-movil.cjs de Proyecto H.\nexport const stockDocument = ' + JSON.stringify(html) + ';\n');
