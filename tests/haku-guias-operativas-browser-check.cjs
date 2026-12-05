const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {chromium}=require('playwright');
const guias=require('../js/haiku-guias-operativas-v1.js');
const fotos=Object.fromEntries(Object.values(guias.guias).filter(g=>g.grupo==='manager')
    .flatMap(g=>g.pasos.flatMap(p=>guias.imagenesDe(p))).map(r=>[r.completa.clave,[r.completa.ancho,r.completa.alto]]));
const root=path.resolve(__dirname,'..'),capturasDir=path.join(process.env.RUNNER_TEMP||require('node:os').tmpdir(),'haku-guias-capturas');let falloInicial=true,cargasGuia=0;
fs.mkdirSync(capturasDir,{recursive:true});
const server=http.createServer((req,res)=>{
    const url=new URL(req.url,'http://localhost'),name=url.pathname;
    if(name==='/')return res.writeHead(200,{'Content-Type':'text/html; charset=utf-8'}).end(`<!doctype html><html lang="es"><head>
        <meta name="viewport" content="width=device-width,initial-scale=1"><meta charset="utf-8">
        <link rel="stylesheet" href="/css/haiku-paleta-v1.css">
        <link rel="stylesheet" href="/css/styles.css"><link rel="stylesheet" href="/css/supabase-asistente-v1.css">
        <link rel="stylesheet" href="/css/supabase-haku-reconciliacion-v1.css">
        <link rel="stylesheet" href="/css/sites-asistente-v1.css"><link rel="stylesheet" href="/css/haiku-tema-oscuro-v1.css">
        <link rel="stylesheet" href="/css/haiku-tema-v1.css"><link rel="stylesheet" href="/css/haku-mobile-assistant-v1.css">
        </head><body><main>Panel de prueba</main>
        <script src="/js/supabase-asistente-v1.js?v=guias-test"></script><script src="/js/supabase-asistente-historial-v1.js"></script></body></html>`);
    if(name==='/js/haiku-guias-operativas-v1.js'){
        cargasGuia++;
        if(falloInicial){falloInicial=false;return res.writeHead(503).end('Fallo transitorio de prueba');}
    }
    if(/^\/js\/haiku-libro-(historial-ui-fix|confirm-cancel-fix)-v1\.js$/.test(name))return res.writeHead(200,{'Content-Type':'text/javascript'}).end('');
    const file=path.resolve(root,'.'+name);
    if(!file.startsWith(root+path.sep))return res.writeHead(403).end();
    const tipo={'.css':'text/css','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.js':'text/javascript'}[path.extname(name)]||'application/octet-stream';
    try{res.writeHead(200,{'Content-Type':tipo}).end(fs.readFileSync(file));}
    catch{res.writeHead(404).end();}
});
(async()=>{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
    try{
        const page=await browser.newPage({viewport:{width:1100,height:900}}),errors=[],externas=[];
        await require('./fixtures/dialogos.cjs').prepararNavegador(page);
        page.on('pageerror',e=>errors.push(e.message));
        await page.route('**/*',route=>{
            if(new URL(route.request().url()).hostname!=='127.0.0.1'){externas.push(route.request().url());return route.abort();}
            return route.continue();
        });
        const leerPng=archivo=>fs.readFileSync(path.join(root,'assets/guias',archivo)).toString('base64');
        await page.addInitScript(({miniatura,fotos})=>{
            const parametrosPrueba=new URLSearchParams(location.search);
            const sesion={auth:{id:'usuario-prueba'},usuario:{id:'usuario-prueba'}};
            window.haikuSesion=parametrosPrueba.has('sin-sesion')?null:sesion;
            window.haikuTienePermiso=permiso=>!parametrosPrueba.has('sin-permiso')||permiso!=='pagos.ver';
            window.__activarSesion=()=>{
                window.haikuSesion=sesion;
                window.dispatchEvent(new CustomEvent('haiku:auth-ready'));
            };
            window.__calls=[];window.__writes=[];window.__pending=[];
            window.__capturas=[];
            const imagenes={};
            function fotoSintetica(clave){
                if(!imagenes[clave]){
                    const canvas=document.createElement('canvas');
                    [canvas.width,canvas.height]=fotos[clave];
                    const ctx=canvas.getContext('2d');
                    ctx.fillStyle='#dee8f1';ctx.fillRect(0,0,canvas.width,canvas.height);
                    imagenes[clave]=canvas.toDataURL('image/png').split(',')[1];
                }
                return imagenes[clave];
            }
            window.haikuSupabase={auth:{onAuthStateChange(){}},
                functions:{invoke(name,args){__calls.push({name,args});return new Promise(resolve=>__pending.push(resolve));}},
                from(tabla){
                    if(tabla!=='haiku_manager_capturas_v1')throw Error('Lectura fuera del catálogo de capturas');
                    return {select(){return {async in(campo,claves){
                        if(campo!=='clave')throw Error('Se requiere una clave de captura');
                        __capturas.push(claves);
                        if(window.__demorarFoto&&claves[0].startsWith('fotos/'))await new Promise(resolve=>{window.__soltarFoto=resolve;});
                        return {data:claves.map(clave=>({clave,tipo:'image/png',contenido:clave.startsWith('fotos/')?fotoSintetica(clave):miniatura}))};
                    }};}};
                },
                rpc(...args){__writes.push(args);throw Error('No debe registrar datos');}};
            window.alert=()=>{};window.confirm=()=>true;
        },{miniatura:leerPng('manager/glosa-documento.png'),fotos});
        await page.goto(`http://127.0.0.1:${server.address().port}/`);
        await page.locator('#haiku-asistente-boton').click();
        const input=page.locator('#haiku-asistente-texto'),rapidas=page.locator('#haiku-asistente-rapidas');
        const ramaGuia=rapidas.getByRole('button',{name:'Guía',exact:true});
        const submenu=rapidas.locator('#haiku-asistente-guias');
        const accion=async id=>{
            if(!await rapidas.evaluate(e=>e.open))await rapidas.locator('summary').click();
            const boton=rapidas.locator(`[data-haiku-accion-rapida="${id}"]`);
            if(await boton.locator('xpath=..').getAttribute('id')==='haiku-asistente-guias'&&!await submenu.isVisible()){
                await ramaGuia.click();
            }
            await boton.click();
        };
        await rapidas.locator('summary').click();
        assert.equal(await ramaGuia.getAttribute('aria-expanded'),'false');
        assert.equal(await submenu.isVisible(),false);
        await ramaGuia.click();
        assert.equal(await ramaGuia.getAttribute('aria-expanded'),'true');
        assert.deepEqual(await submenu.getByRole('button').allTextContents(),['Ingresos Manager','Generar reserva','Recibir pago','SII · Nota de crédito y factura','SII · Factura de exportación']);
        await input.fill('Mi consulta de reserva pendiente');
        await page.locator('#haiku-asistente-archivos').setInputFiles({name:'captura-sintetica.png',mimeType:'image/png',buffer:Buffer.from([137,80,78,71,13,10,26,10])});
        await accion('ingresos-manager');
        await page.getByText('No pude abrir la guía. Pulsa la acción rápida para reintentar.',{exact:true}).waitFor();
        assert.equal(await input.inputValue(),'Mi consulta de reserva pendiente');
        await accion('ingresos-manager');
        const manager=page.locator('.haku-guia-operativa[data-haku-guia-grupo="manager"]');
        await manager.waitFor();assert.equal(await manager.locator('.haku-guia__opcion').count(),13);
        await manager.screenshot({path:path.join(capturasDir,'manager-menu.png')});
        assert.equal(cargasGuia,2,'reintento del módulo sin otra consulta');
        assert.equal(await page.evaluate(()=>HAIKU_ASISTENTE.adjuntos().length),1);
        assert.equal(await page.evaluate(()=>__calls.length),0);
        // Recorrer todas las variantes y verificar que el final nunca afirma un guardado.
        const opciones=await manager.locator('.haku-guia__opcion').evaluateAll(items=>items.map(e=>e.getAttribute('aria-label')));
        for(const nombre of opciones){
            await manager.getByRole('button',{name:new RegExp('^'+nombre.replace(/[.*+?^${}()|[\]\\]/g,'\\$&'))}).click();
            assert.ok(await manager.locator('.haku-guia__cuerpo').isVisible());
            let pasos=0;
            while(await manager.getByRole('button',{name:'Siguiente',exact:true}).count()){
                assert.ok(await manager.locator('.haku-guia__datos img').count()<=1,'sólo un recorte visible entre los campos');
                assert.ok(await manager.locator('img').count()<=3,'las acciones y el campo principal se mantienen compactos');
                await manager.getByRole('button',{name:'Siguiente',exact:true}).click();assert.ok(++pasos<10);
            }
            assert.ok(await manager.locator('img').count()<=3);
            await manager.getByRole('button',{name:'Terminar guía',exact:true}).click();
            assert.match(await manager.innerText(),/Fin de la guía.*No confirman que el pago o la reserva/s);
            await manager.getByRole('button',{name:'← Opciones',exact:true}).click();
        }
        const dialogo=page.getByRole('dialog',{name:'Captura del manual'});
        const marca=dialogo.locator('.haku-guia-imagen__marca');
        async function verificarMarca(clave,area){
            await marca.waitFor({state:'visible'});
            const [ancho,alto]=fotos[clave];
            const geometria=await marca.evaluate(el=>{
                const img=el.parentElement.querySelector('img');
                const f=img.getBoundingClientRect(),m=el.getBoundingClientRect();
                return [img.naturalWidth,img.naturalHeight,f.width,f.height,m.left-f.left,m.top-f.top,m.width,m.height];
            });
            assert.deepEqual(geometria.slice(0,2),[ancho,alto],clave);
            const esperada=area.map((valor,i)=>valor*(i%2?geometria[3]/alto:geometria[2]/ancho));
            assert.ok(esperada.every((v,i)=>Math.abs(v-geometria[i+4])<1),clave+' · marco alineado');
        }
        await manager.getByRole('button',{name:'Saldo al check-in · efectivo',exact:true}).click();
        assert.match(await manager.innerText(),/Detalles de pago.*Cancelar Varios.*Ingresar/s);
        await manager.getByRole('button',{name:'Siguiente',exact:true}).click();
        const tipoEfectivo=manager.locator('.haku-guia__campo').filter({has:page.locator('dt',{hasText:/^Tipo de documento$/})});
        assert.equal((await tipoEfectivo.locator('dd').innerText()).trim(),'EFE8');
        await manager.getByRole('button',{name:'← Opciones',exact:true}).click();
        for(const [nombre,paso,contenido,captura,clave,area] of [
            ['Ingresar boleta de alojamiento',0,/Manager → Ventas → Boleta de Venta/,'Manager → Ventas → Boleta de Venta','fotos/m3-60'],
            ['Ingresar boleta de alojamiento',0,/VENTA CABAÑA/,'Tipo Venta · VENTA CABAÑA','fotos/m3-61',[398,75,196,25]],
            ['Ingresar boleta de alojamiento',1,/chileno · 66666666-6.*extranjero · 55555555-5/s,'Campo Cliente para ingresar el RUT','fotos/m3-62'],
            ['Ingresar boleta de alojamiento',3,/Código.*C3\.2/s,'Código en Detalle de Boleta de Venta','fotos/m3-64',[19,68,220,25]],
            ['Cuadrar pago Airbnb',3,/Documento N.º.*DDMMAA.*correlativo según el orden de ingreso.*607266/s,'Tipo documento ARE del abono de Airbnb','fotos/m3-70'],
            ['Cuadrar pago Airbnb',4,/060726 en DDMMAA.*60726/s,'Tipo documento ANP de la diferencia de Airbnb','fotos/m3-71'],
            ['Cuadrar pago Airbnb',5,/E-BOV · Haber.*\$165\.600.*ARE · Debe.*\$139\.160.*ANP · Debe.*\$26\.440/s,'Totales Debe y Haber del comprobante P','fotos/m3-69']
        ]){
            await manager.getByRole('button',{name:nombre,exact:true}).click();
            for(let i=0;i<paso;i++)await manager.getByRole('button',{name:'Siguiente',exact:true}).click();
            assert.match(await manager.innerText(),contenido);
            for(const tema of ['claro','oscuro']){
                for(const width of [1100,390,320]){
                    await page.setViewportSize({width,height:900});
                    await page.evaluate(({tema,movil})=>{
                        const html=document.documentElement;
                        html.dataset.haikuTema=tema;
                        if(movil)html.dataset.hakuMobileAssistant='1';
                        else delete html.dataset.hakuMobileAssistant;
                        html.classList.toggle('haku-mobile-assistant-ready',movil);
                    },{tema,movil:width<500});
                    assert.ok(await manager.evaluate(e=>e.scrollWidth<=e.clientWidth+1),`${nombre} · ${tema} · ${width}`);
                    assert.ok(await page.locator('#haiku-asistente-panel').evaluate(e=>e.scrollWidth<=e.clientWidth+1));
                    const id=await manager.getAttribute('data-haku-guia-id');
                    await manager.screenshot({path:path.join(capturasDir,`${id}-${paso+1}-${tema}-${width}.png`)});
                    if(width!==390){
                        const recorte=manager.getByRole('button',{name:'Ampliar captura: '+captura,exact:true});
                        await recorte.locator('img[src^="blob:"]').evaluate(img=>img.decode());
                        await recorte.click();
                        await dialogo.locator('img[src^="blob:"]').evaluate(img=>img.decode());
                        assert.deepEqual(await page.evaluate(()=>__capturas.at(-1)),[clave]);
                        if(area)await verificarMarca(clave,area);
                        assert.ok(await dialogo.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
                        await page.keyboard.press('Escape');
                        await dialogo.waitFor({state:'detached'});
                        assert.equal(await recorte.evaluate(e=>e===document.activeElement),true);
                    }
                }
            }
            await manager.getByRole('button',{name:'← Opciones',exact:true}).click();
        }
        await manager.getByRole('button',{name:/^Agregar transferencia/}).click();
        await manager.getByRole('button',{name:'Ampliar captura: Finanzas → Comprobantes',exact:true}).click();
        await dialogo.locator('img[src^="blob:"]').evaluate(img=>img.decode());
        assert.deepEqual(await page.evaluate(()=>__capturas.at(-1)),['fotos/m1-03']);
        await page.keyboard.press('Escape');
        await dialogo.waitFor({state:'detached'});
        await manager.getByRole('button',{name:'Siguiente',exact:true}).click();
        assert.match(await manager.innerText(),/ARE.*Haber/s);
        // Comprobación en el panel web y en la vista incrustada en el chat móvil.
        const recorteGlosa=manager.getByRole('button',{name:'Ampliar captura: Glosa del abono ARE',exact:true});
        const recorteRut=manager.getByRole('button',{name:'Ver captura: Campo RUT del cliente',exact:true});
        for(const tema of ['claro','oscuro']){
            await page.evaluate(t=>document.documentElement.dataset.haikuTema=t,tema);
            // 280 px corresponde al espacio del chat en un teléfono de 320 px con el margen del panel nativo.
            for(const width of [1100,390,320,280]){
                await page.setViewportSize({width,height:900});
                await page.evaluate(movil=>{
                    const html=document.documentElement;
                    if(movil)html.dataset.hakuMobileAssistant='1';
                    else delete html.dataset.hakuMobileAssistant;
                    html.classList.toggle('haku-mobile-assistant-ready',movil);
                },width<500);
                assert.equal(await manager.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true,`${tema} ${width}: guía sin desborde`);
                assert.equal(await page.locator('#haiku-asistente-panel').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
                assert.equal(await recorteGlosa.locator('xpath=ancestor::div[contains(@class,"haku-guia__campo")]/dt').innerText(),'Glosa');
                assert.equal(await recorteRut.locator('xpath=ancestor::div[contains(@class,"haku-guia__campo")]/dt').innerText(),'RUT');
                const img=recorteGlosa.locator('img[src^="blob:"]');
                await img.scrollIntoViewIfNeeded();
                await img.evaluate(el=>el.decode());
                assert.equal(await img.evaluate(el=>el.clientHeight<=32&&el.naturalWidth===253),true);
                await manager.screenshot({path:path.join(capturasDir,`manager-are-${tema}-${width}.png`)});
                for(const [control,clave] of [[recorteGlosa,'fotos/m1-31'],[recorteRut,'fotos/m1-17']]){
                    await control.click();
                    const ampliada=dialogo.locator('img[src^="blob:"]');
                    await ampliada.evaluate(el=>el.decode());
                    assert.deepEqual(await page.evaluate(()=>__capturas.at(-1)),[clave]);
                    const area=clave==='fotos/m1-31'?[0,318,472,27]:[10,62,196,28];
                    await verificarMarca(clave,area);
                    assert.equal(await dialogo.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
                    await dialogo.getByRole('button',{name:'Tamaño real',exact:true}).click();
                    assert.equal(await ampliada.evaluate(el=>el.clientWidth===el.naturalWidth),true);
                    await verificarMarca(clave,area);
                    await page.keyboard.press('Escape');
                    await dialogo.waitFor({state:'detached'});
                    assert.equal(await control.evaluate(el=>el===document.activeElement),true);
                }
                const next=manager.getByRole('button',{name:'Siguiente',exact:true});
                await page.mouse.move(0,0);
                const fondo=await next.evaluate(e=>getComputedStyle(e).backgroundColor);
                await next.hover();
                assert.equal(await next.evaluate(e=>getComputedStyle(e).backgroundColor),fondo,'el hover conserva el fondo que contrasta con el texto');
                await manager.getByRole('button',{name:'Siguiente',exact:true}).focus();
                await page.keyboard.press('Enter');
                assert.match(await manager.innerText(),/ABB\$/);
                await manager.getByRole('button',{name:'Anterior',exact:true}).click();
            }
        }
        await page.setViewportSize({width:320,height:900});
        await manager.getByRole('button',{name:'← Opciones',exact:true}).click();
        await manager.getByRole('button',{name:'Agregar pago Booking',exact:true}).click();
        for(let i=0;i<2;i++)await manager.getByRole('button',{name:'Siguiente',exact:true}).click();
        const campoRutBooking=manager.locator('.haku-guia__campo').filter({has:page.locator('dt',{hasText:/^RUT$/})});
        assert.match(await campoRutBooking.locator('.haku-guia__nota-campo').innerText(),/55555555-5 para el cliente chileno si Booking no informa su RUT/);
        await campoRutBooking.locator('img[src^="blob:"]').evaluate(img=>img.decode());
        await manager.screenshot({path:path.join(capturasDir,'manager-booking-oscuro-320.png')});
        const cuadrar=manager.getByRole('button',{name:'Ampliar captura: Botón Cuadrar en AC+B',exact:true});
        await page.evaluate(()=>{window.__demorarFoto=true;});
        await cuadrar.click();
        await page.waitForFunction(()=>typeof window.__soltarFoto==='function');
        assert.deepEqual(await page.evaluate(()=>__capturas.at(-1)),['fotos/m1-41']);
        assert.equal(await marca.isVisible(),false,'el marco espera a que cargue la captura completa');
        await page.evaluate(()=>{
            document.documentElement.classList.add('haiku-privacidad-bloqueada');
            dispatchEvent(new CustomEvent('haiku:privacidad-cambio',{detail:{bloqueada:true}}));
            window.__soltarFoto();
            window.__demorarFoto=false;
        });
        await dialogo.waitFor({state:'detached'});
        assert.equal(await manager.locator('img[src^="blob:"]').count(),0,'el bloqueo limpia los datos y descarta descargas pendientes');
        await page.evaluate(()=>{
            document.documentElement.classList.remove('haiku-privacidad-bloqueada');
            dispatchEvent(new CustomEvent('haiku:privacidad-cambio',{detail:{bloqueada:false}}));
        });
        await cuadrar.click();
        await dialogo.locator('img[src^="blob:"]').evaluate(img=>img.decode());
        await page.keyboard.press('Escape');
        await dialogo.waitFor({state:'detached'});
        await manager.getByRole('button',{name:'← Opciones',exact:true}).click();
        await manager.getByRole('button',{name:'Agregar transferencia',exact:true}).click();
        await manager.getByRole('button',{name:'Siguiente',exact:true}).click();
        await page.evaluate(()=>{
            delete document.documentElement.dataset.hakuMobileAssistant;
            document.documentElement.classList.remove('haku-mobile-assistant-ready');
        });
        await page.locator('#haiku-asistente-cerrar').click();
        await page.locator('#haiku-asistente-boton').click();
        await accion('ingresos-manager');
        assert.equal(await manager.count(),1);assert.equal(await manager.getAttribute('data-haku-guia-paso'),'1');
        assert.equal(await input.inputValue(),'Mi consulta de reserva pendiente');
        // Una consulta real queda en vuelo mientras se abre el menú de reservas.
        await page.locator('.haiku-asistente-quitar').click();
        await input.fill('Revisa esta reserva sintética');await page.locator('#haiku-asistente-enviar').click();
        await page.waitForFunction(()=>__pending.length===1);
        await accion('proceso-reservas');
        const reservas=page.locator('.haku-guia-operativa[data-haku-guia-grupo="reservas"]');
        await reservas.getByRole('button',{name:'Crear reserva en Proyecto H',exact:true}).click();
        assert.match(await reservas.innerText(),/Preparar la reserva en Haku/);
        await reservas.getByRole('button',{name:'← Opciones',exact:true}).click();
        await reservas.getByRole('button',{name:/^Procesar una reserva completa/}).click();
        for(let i=0;i<3;i++)await reservas.getByRole('button',{name:'Siguiente',exact:true}).click();
        assert.equal(await reservas.locator('.haku-guia__medios button').count(),6);
        await reservas.getByRole('button',{name:'WebPay',exact:true}).click();
        assert.match(await reservas.innerText(),/Comprobar el aviso WebPay/);
        await page.evaluate(()=>{
            document.documentElement.dataset.hakuMobileAssistant='1';
            document.documentElement.classList.add('haku-mobile-assistant-ready');
        });
        await accion('recibir-pago');
        const pagos=page.locator('.haku-guia-operativa[data-haku-guia-grupo="pagos"]');
        await pagos.getByRole('button',{name:'Registrar pago en Proyecto H',exact:true}).click();
        await pagos.getByRole('button',{name:'Siguiente',exact:true}).click();
        assert.match(await pagos.innerText(),/ingresa este pago/);
        await pagos.getByRole('button',{name:'← Opciones',exact:true}).click();
        await pagos.getByRole('button',{name:'Registrar pago en Cloudbeds',exact:true}).click();
        await pagos.getByRole('button',{name:'Ampliar captura: Añadir pago',exact:true}).waitFor();
        assert.equal(await pagos.evaluate(el=>el.scrollWidth<=el.clientWidth+1),true);
        await page.evaluate(()=>{
            delete document.documentElement.dataset.hakuMobileAssistant;
            document.documentElement.classList.remove('haku-mobile-assistant-ready');
        });
        assert.equal(await page.evaluate(()=>__pending.length),1,'la consulta no se cancela');
        assert.equal(await page.evaluate(()=>__calls.length),1,'guías sin invocar otro análisis');
        await page.evaluate(()=>__pending.shift()({data:null,error:{message:'Consulta de prueba completada'}}));
        await page.waitForFunction(()=>!HAIKU_ASISTENTE.procesando());
        assert.match(await reservas.innerText(),/Comprobar el aviso WebPay/);
        // Una actualización del Libro no inserta respuestas ni desplaza la guía abierta.
        const mensajesAntes=await page.locator('#haiku-asistente-mensajes > *').count();
        await page.evaluate(()=>{
            window.HAIKU_LIBRO_RESERVA_V1={estado:()=>({generacion:2})};
            window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1={procesando:()=>false,obtenerResultado:async()=>({estado:'sin_cambios'})};
        });
        await page.addScriptTag({url:'/js/supabase-asistente-libro-auto-v1.js'});
        await page.evaluate(()=>window.dispatchEvent(new CustomEvent('haiku:libro-version-cargada',{
            detail:{carga_automatica:true,tenia_anterior:true,generacion:2}
        })));
        await page.locator('.haku-libro-auto').getByRole('button',{name:'Seguir con mi consulta',exact:true}).waitFor();
        assert.equal(await page.locator('#haiku-asistente-mensajes > *').count(),mensajesAntes);
        assert.match(await reservas.innerText(),/Comprobar el aviso WebPay/);
        await page.locator('.haku-libro-auto').getByRole('button',{name:'Seguir con mi consulta',exact:true}).click();
        // Cambiar el medio dentro del recorrido sustituye sólo sus pasos.
        await reservas.getByRole('button',{name:'Anterior',exact:true}).click();
        await reservas.getByRole('button',{name:'Transferencia',exact:true}).click();
        assert.match(await reservas.innerText(),/Verificar la transferencia en el banco/);
        let guard=0;
        while(await reservas.getByRole('button',{name:'Siguiente',exact:true}).count()){
            await reservas.getByRole('button',{name:'Siguiente',exact:true}).click();assert.ok(++guard<20);
        }
        assert.match(await reservas.innerText(),/Enviar confirmación del pago/);
        await reservas.getByRole('button',{name:'Terminar guía',exact:true}).click();
        // Persistencia: la guía se rehidrata; los botones de operaciones anteriores siguen bloqueados.
        await page.evaluate(()=>{
            const anterior=document.createElement('div');anterior.className='haiku-asistente-preview';
            const b=document.createElement('button');b.textContent='Operación anterior de prueba';anterior.append(b);
            document.getElementById('haiku-asistente-mensajes').append(anterior);
            HAIKU_ASISTENTE_HISTORIAL_V1.guardar();
        });
        await page.reload();await page.locator('#haiku-asistente-boton').click();
        await manager.getByRole('button',{name:'Siguiente',exact:true}).waitFor({state:'visible'});
        await page.waitForFunction(()=>!document.querySelector('.haku-guia-operativa button')?.disabled);
        assert.equal(await manager.getAttribute('data-haku-guia-paso'),'1');
        await manager.getByRole('button',{name:'Siguiente',exact:true}).click();assert.match(await manager.innerText(),/ABB\$/);
        assert.equal(await page.getByRole('button',{name:'Operación anterior de prueba',exact:true}).isDisabled(),true);
        assert.match(await reservas.innerText(),/Fin de la guía/);
        await reservas.getByRole('button',{name:'Volver a los pasos',exact:true}).click();
        assert.match(await reservas.innerText(),/Verificar el correo/);
        // Capturas reales: rutas locales, ampliación y teclado.
        const capturas=await page.evaluate(()=>Object.values(HAIKU_GUIAS_OPERATIVAS_V1.guias).flatMap(g=>g.pasos.flatMap(p=>HAIKU_GUIAS_OPERATIVAS_V1.imagenesDe(p))).map(r=>r.archivo).filter(Boolean));
        for(const archivo of new Set(capturas)){
            const response=await page.request.get(new URL('/assets/guias/'+archivo,page.url()).href);
            assert.equal(response.status(),200);assert.match(response.headers()['content-type'],/^image\//);
        }
        await reservas.getByRole('button',{name:'← Opciones',exact:true}).click();
        await reservas.getByRole('button',{name:'Subir pago a Cloudbeds',exact:true}).click();
        const mini=reservas.getByRole('button',{name:'Ampliar captura: Añadir pago',exact:true});
        await mini.scrollIntoViewIfNeeded();
        await mini.locator('img').evaluate(img=>img.decode());
        const estado=await reservas.getAttribute('data-haku-guia-paso');
        for(const tema of ['claro','oscuro']){
            await page.evaluate(t=>document.documentElement.dataset.haikuTema=t,tema);
            for(const width of [1100,390,320]){
                await page.setViewportSize({width,height:900});
                if(width===390)await reservas.screenshot({path:path.join(capturasDir,'cloudbeds-'+tema+'.png')});
                await mini.click();
                const modal=page.getByRole('dialog',{name:'Captura del manual'});
                await modal.locator('img').evaluate(img=>img.decode());
                assert.equal(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
                assert.equal(await modal.locator('img').evaluate(img=>img.naturalWidth>0&&getComputedStyle(img).objectFit==='contain'),true);
                await page.keyboard.press('Escape');await modal.waitFor({state:'detached'});
                assert.equal(await page.locator('#haiku-asistente-panel').isVisible(),true,'Escape cierra sólo la captura');
                assert.equal(await mini.evaluate(e=>e===document.activeElement),true);
                assert.equal(await reservas.getAttribute('data-haku-guia-paso'),estado);
            }
        }
        await reservas.getByRole('button',{name:'← Opciones',exact:true}).click();
        await reservas.getByRole('button',{name:'Procesar pago Booking',exact:true}).click();
        for(let i=0;i<2;i++)await reservas.getByRole('button',{name:'Siguiente',exact:true}).click();
        assert.equal(await reservas.locator('.haku-guia__captura').count(),4);
        await reservas.screenshot({path:path.join(capturasDir,'booking-galeria.png')});
        await reservas.locator('.haku-guia__captura').first().click();
        const galeria=page.getByRole('dialog',{name:'Captura del manual'});
        await page.keyboard.press('ArrowRight');assert.match(await galeria.locator('strong').innerText(),/Hotel/);
        await galeria.getByRole('button',{name:'Siguiente',exact:true}).click();assert.match(await galeria.locator('strong').innerText(),/Check-in/);
        await galeria.getByRole('button',{name:'Cerrar',exact:true}).click();
        assert.equal(await reservas.getAttribute('data-haku-guia-paso'),'2');
        // Fallo de imagen no bloquea el paso ni inventa una captura.
        await page.route('**/assets/guias/terminal-hotel.jpg?fallo-prueba=1',route=>route.abort());
        await reservas.locator('.haku-guia__captura').nth(1).click();
        // Una URL nueva fuerza la petición aunque la miniatura ya se haya cargado.
        await galeria.locator('img').evaluate(img=>{
            const url=new URL(img.src);
            url.searchParams.set('fallo-prueba','1');
            img.src=url.href;
        });
        await page.getByRole('dialog').getByText('No se pudo cargar la captura. Puedes continuar con los pasos.').waitFor();
        await page.keyboard.press('Escape');
        await reservas.getByRole('button',{name:'Siguiente',exact:true}).click();
        assert.match(await reservas.innerText(),/Completar Check-out/);
        await accion('guia-sii');
        const sii=page.locator('.haku-guia-operativa[data-haku-guia-grupo="sii"]');
        await sii.getByRole('button',{name:'Videos y capturas de referencia',exact:true}).click();
        assert.equal(await sii.getByRole('link',{name:'Tutorial 1 de Guadalupe'}).getAttribute('href'),'https://youtu.be/44vpJjszWvc');
        await sii.getByRole('button',{name:'← Opciones',exact:true}).click();
        await sii.getByRole('button',{name:'Anular boleta y emitir factura',exact:true}).click();
        const verificarCentroCaptura=async()=>{
            const {x,y,width,height}=await galeria.boundingBox();
            const viewport=page.viewportSize();
            assert.ok(Math.abs(x+width/2-viewport.width/2)<2,'la captura se centra horizontalmente');
            assert.ok(Math.abs(y+height/2-viewport.height/2)<2,'la captura se centra verticalmente');
        };
        await page.setViewportSize({width:1920,height:920});
        await sii.getByRole('button',{name:'Ampliar captura: Antes de entrar al SII',exact:true}).click();
        await galeria.locator('img').evaluate(async img=>{
            await img.decode();
            if(img.naturalWidth<1800)throw new Error('La portada del SII requiere la captura de alta resolución');
        });
        await verificarCentroCaptura();
        await page.screenshot({path:path.join(capturasDir,'sii-portada-centrada.png')});
        await page.keyboard.press('Escape');
        await galeria.waitFor({state:'detached'});
        await sii.getByLabel('Ir al paso').selectOption('3');
        await sii.getByRole('button',{name:'Ampliar captura: Abre el selector de empresa',exact:true}).click();
        assert.ok(await galeria.locator('img').evaluate(async img=>{
            await img.decode();
            return img.getBoundingClientRect().width<=img.naturalWidth;
        }),'la vista inicial conserva el tamaño nativo de una captura pequeña');
        await page.keyboard.press('Escape');
        await galeria.waitFor({state:'detached'});
        await sii.getByLabel('Ir al paso').selectOption('17');
        const capturaSii=sii.getByRole('button',{name:'Ampliar captura: Ingresa el Full Day y sus valores',exact:true});
        for(const tema of ['claro','oscuro']){
            await page.evaluate(t=>document.documentElement.dataset.haikuTema=t,tema);
            for(const width of [1100,390]){
                await page.setViewportSize({width,height:width===390?720:660});
                await capturaSii.click();
                await galeria.locator('img').evaluate(img=>img.decode());
                await verificarCentroCaptura();
                await galeria.getByRole('button',{name:'Acercar',exact:true}).click();
                const vista=galeria.locator('.haku-guia-imagen__vista');
                assert.ok(await vista.evaluate(el=>el.scrollWidth>el.clientWidth));
                if(width===1100){
                    assert.ok(await vista.evaluate(el=>el.scrollHeight>el.clientHeight));
                    const caja=await vista.boundingBox();
                    await page.mouse.move(caja.x+120,caja.y+90);
                    await page.mouse.down();
                    await page.mouse.move(caja.x+30,caja.y+35,{steps:4});
                    await page.mouse.up();
                    assert.ok(await vista.evaluate(el=>el.scrollLeft>0&&el.scrollTop>0));
                }
                await galeria.getByRole('button',{name:'Ajustar',exact:true}).click();
                assert.ok(await vista.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
                await galeria.screenshot({path:path.join(capturasDir,`sii-${tema}-${width}.png`)});
                await page.keyboard.press('Escape');
                await galeria.waitFor({state:'detached'});
                assert.ok(await capturaSii.evaluate(el=>el===document.activeElement));
            }
        }
        await accion('guia-exportacion');
        const exportacion=page.locator('.haku-guia-operativa[data-haku-guia-grupo="exportacion"]');
        const lectura=exportacion.getByRole('region',{name:'Contenido del paso'});
        const controles=exportacion.getByRole('navigation',{name:'Pasos de la guía'});
        const salto=exportacion.getByLabel('Ir al paso');
        await exportacion.getByRole('heading',{name:'Factura de exportación para alojamiento'}).waitFor();
        assert.equal(await salto.locator('option').count(),14);
        assert.equal(await salto.locator('optgroup').count(),4);
        for(const tema of ['claro','oscuro']){
            await page.evaluate(t=>document.documentElement.dataset.haikuTema=t,tema);
            for(const width of [1100,390]){
                await page.setViewportSize({width,height:width===390?720:900});
                await salto.selectOption('0');
                const altura=await exportacion.evaluate(e=>e.offsetHeight);
                await controles.getByRole('button',{name:'Siguiente',exact:true}).click();
                await exportacion.getByText('3 · Dirección habitual en el extranjero',{exact:true}).waitFor();
                assert.equal(await exportacion.evaluate(e=>e.offsetHeight),altura);
                assert.equal(await controles.getByRole('button',{name:'Anterior',exact:true}).isEnabled(),true);
                await salto.selectOption('7');
                await exportacion.getByText('Tipo Cambio a Pesos',{exact:true}).waitFor();
                const antes=await controles.evaluate(el=>el.offsetTop);
                assert.ok(await lectura.evaluate(el=>{el.scrollTop=el.scrollHeight;return el.scrollTop>0;}));
                assert.equal(await controles.evaluate(el=>el.offsetTop),antes);
                assert.ok(await controles.evaluate(el=>el.getBoundingClientRect().bottom<=
                    el.closest('#haiku-asistente-mensajes').getBoundingClientRect().bottom+1));
                assert.ok(await lectura.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
                await exportacion.screenshot({path:path.join(capturasDir,`exportacion-${tema}-${width}.png`)});
                await exportacion.getByRole('button',{name:'Ampliar captura: Indicador de servicio, país, moneda y tipo de cambio',exact:true}).click();
                await galeria.locator('img').evaluate(img=>img.decode());
                await verificarCentroCaptura();
                assert.equal(await galeria.locator('.haku-guia-captura-marcada__borde').count(),3);
                await galeria.getByRole('button',{name:'Acercar',exact:true}).click();
                assert.ok(await galeria.locator('.haku-guia-imagen__vista').evaluate(el=>el.scrollWidth>el.clientWidth));
                await page.keyboard.press('Escape');
                await galeria.waitFor({state:'detached'});
            }
        }
        await salto.selectOption('4');
        await exportacion.getByRole('button',{name:'Ampliar captura: Encabezado de Factura de Exportación',exact:true}).click();
        assert.match(await galeria.getByRole('link',{name:'Consultar la fuente oficial'}).getAttribute('href'),/#page=3$/);
        await galeria.getByRole('button',{name:'Siguiente',exact:true}).click();
        await galeria.locator('img').evaluate(img=>img.decode());
        assert.match(await galeria.getByRole('link',{name:'Consultar la fuente oficial'}).getAttribute('href'),/#page=1$/);
        await page.keyboard.press('Escape');
        await galeria.waitFor({state:'detached'});
        await controles.getByRole('button',{name:'Anterior',exact:true}).click();
        await exportacion.getByText(/Opción en gestión para Haiku/).waitFor();
        await accion('guia-exportacion');
        assert.equal(await exportacion.count(),1);
        assert.equal(await salto.inputValue(),'3');
        assert.equal(await page.evaluate(()=>__writes.length),0);assert.equal(await page.evaluate(()=>__calls.length),0);
        // La misma entrada que usa el enlace compartido espera la sesión y aplica los permisos de Haku.
        const urlCaptura=new URL('/?captura-manager=boleta-codigo',page.url());
        await page.goto(urlCaptura.href+'&sin-sesion=1');
        assert.equal(await dialogo.count(),0);
        assert.deepEqual(await page.evaluate(()=>__capturas),[]);
        await page.evaluate(()=>__activarSesion());
        await verificarMarca('fotos/m3-64',[19,68,220,25]);
        assert.match(await dialogo.locator('strong').innerText(),/Código en Detalle de Boleta de Venta/);
        assert.deepEqual(await page.evaluate(()=>__capturas.at(-1)),['fotos/m3-64']);
        await page.keyboard.press('Escape');await dialogo.waitFor({state:'detached'});
        await page.goto(urlCaptura.href+'&sin-permiso=1');
        await page.getByText('Esta captura está disponible para los perfiles de Haku con acceso a huéspedes y pagos.').waitFor();
        assert.equal(await dialogo.count(),0);
        assert.deepEqual(await page.evaluate(()=>__capturas),[]);
        assert.deepEqual(externas,[]);assert.deepEqual(errors,[]);
        console.log('Guías Haku: menús, variantes, temas, móvil, teclado, reintento, consulta en curso e historial OK');
    }finally{await browser.close();await new Promise(resolve=>server.close(resolve));}
})().catch(error=>{console.error(error);process.exitCode=1;server.close();});
