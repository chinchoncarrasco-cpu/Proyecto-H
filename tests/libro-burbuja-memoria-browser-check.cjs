// Acceso manual, avisos y previsualización con el asistente real y datos aislados.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const leer=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const estilos=['styles','haiku-paleta-v1','supabase-asistente-v1','supabase-haku-reconciliacion-v1',
    'sites-asistente-v1','haiku-tema-oscuro-v1'].map(f=>leer('css/'+f+'.css')).join('\n');

async function ejemplo(){
    const estado={cargado:true,generacion:1,version:'antes'},entrada='2026-12-24',salida='2026-12-26';
    const nombres={1:'Ana Luna',2:'Luis Soto',3:'Simón Díaz',8:'Amalia Robles'};
    function alta(cabana){
        const celda='C'+(cabana+2);
        return {actual:{id:'Dic26!'+celda,cabana,hoja:'Dic26',coordenadas_origen:{hoja:'Dic26',celda},
            titular:nombres[cabana],fecha_checkin:entrada,fecha_checkout:salida,noches:2,adultos:3,ninos:1,
            estado_confirmacion:'confirmada_por_color',tipo_estadia:'alojamiento',geometria_inequivoca:true}};
    }
    const hoja={hoja:'Dic26',cobertura:{geometria:true},fechas:[entrada,salida],reservas:[1,2,3,8].map(n=>alta(n).actual)};
    let registro={version:1,cambios:[]};
    window.HAIKU_LIBRO_RESERVA_V1={memoriaPersistente:true,estado:()=>({...estado}),listo:async()=>{},
        leerCambiosDetectados:async()=>structuredClone(registro),guardarCambiosDetectados:async r=>{registro=structuredClone(r);},
        crearLectura:async()=>({estado:()=>({...estado}),listarHojas:()=>['Dic26'],consultarHojas:async()=>[hoja]})};
    window.HAIKU_LIBRO_DIFERENCIAS_V1={...HAIKU_LIBRO_DIFERENCIAS_V1,hoyChile:()=>'2026-12-23',
        compararUltimasVersiones:async()=>({estado:'ok',libro_actual:{generacion:estado.generacion},
            nuevas:(estado.generacion===1?[3]:[1,2,8]).map(alta)})};
    window.HAIKU_LIBRO_CONTEXTO_V1={actualizarDesdeLibro:async xs=>xs.map(x=>({...x,fuente_vigente:{estado:'verificada'}})),enriquecer:async xs=>xs};
    window.HAIKU_LIBRO_CONSULTAS={revalidarCambiosDetectados:async xs=>({
        items:xs.map(x=>({...x,accionable:true})),resueltos:[],reservas:xs.map(x=>x.actual),comparacion:[]})};
    const cliente={auth:{getSession:async()=>({data:{session:{user:{id:'demo'}}}})},
        from:()=>({select(){return this;},gte(){return this;},lte(){return this;},in(){return this;},order(){return this;},
            range:async()=>({data:[]})})};
    await HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1.obtenerMemoria();
    estado.generacion=2;estado.version='actual';
    const filas=[1,3,8].map(cabana=>({tipo:'reserva',id:'900000000000'+cabana,cabana,cabanas:[cabana],
        personas:cabana===8?5:4,titular:nombres[cabana],entrada,salida,noches:2,estado:'confirmada',
        resumenReservas:true,desdeListado:true,total:120000,pagado:0,saldo:120000,devolucion:0,
        origenes:[{archivo:'ejemplo.xlsx',fila:cabana+1}]}));
    window.cargarListado=()=>HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],cliente,null,[{filas}]);
    estado.cargado=false;
    window.cargarLibro=()=>{
        estado.cargado=true;
        dispatchEvent(new CustomEvent('haiku:libro-vista-actualizada',{detail:{cargado:true}}));
        dispatchEvent(new CustomEvent('haiku:libro-version-cargada',
            {detail:{carga_automatica:true,tenia_anterior:true,generacion:2}}));
    };
}

async function comprobarAcceso(abrir){
    await abrir.waitFor();
    assert.equal(await abrir.getAttribute('aria-label'),'Abrir Haku Bubble');
    assert.ok(await abrir.evaluate(el=>{
        const b=el.getBoundingClientRect(),avatar=document.getElementById('haiku-asistente-boton').getBoundingClientRect();
        const dx=b.left+b.width/2-avatar.left-avatar.width/2,dy=b.top+b.height/2-avatar.top-avatar.height/2;
        return b.left>=0&&b.bottom<=innerHeight&&b.width<avatar.width&&b.height<avatar.height&&dx<0&&dy>0&&
            Math.hypot(dx,dy)<=(b.width+avatar.width)/2+2;
    }),'Bubble debe ser más pequeño y tocar la parte inferior izquierda del avatar');
}

async function conservarAviso(abrir,aviso){
    const original=await aviso.elementHandle();
    const texto=await aviso.innerText();
    await abrir.click();
    assert.equal(await aviso.count(),1);
    assert.ok(await original.evaluate(el=>el.isConnected&&el.contains(document.activeElement)),
        'El acceso debe enfocar el aviso o la selección ya visible sin reemplazarlos');
    assert.equal(await aviso.innerText(),texto);
}

async function comprobarManual(p,manual,tema,nombre){
    assert.equal(await p.locator('.haku-libro-auto').count(),1);
    assert.equal(await manual.getByRole('button',{name:/Incorporar/}).count(),0);
    assert.ok(await manual.evaluate(el=>{
        const caja=el.getBoundingClientRect();
        return caja.left>=0&&caja.right<=innerWidth+1&&caja.top>=0&&caja.bottom<=innerHeight&&
            [el,...el.querySelectorAll('.haku-libro-auto__cuerpo,.haku-libro-auto__acciones,button')]
                .every(e=>e.scrollWidth<=e.clientWidth+1);
    }),'La burbuja y sus controles deben caber en la pantalla');
    if(process.env.HAKU_BUBBLE_CAPTURAS){
        const {width,height}=p.viewportSize(),box=await manual.boundingBox();
        const x=Math.max(0,Math.floor(box.x)-16),y=Math.max(0,Math.floor(box.y)-16);
        await p.screenshot({path:path.join(process.env.HAKU_BUBBLE_CAPTURAS,'manual-'+nombre+'-'+tema+'-'+width+'.png'),
            clip:{x,y,width:width-x,height:height-y}});
    }
}
(async()=>{
    const browser=await chromium.launch({headless:true,executablePath:process.env.HAKU_CHROMIUM_PATH||undefined});
    try{
        for(const width of [320,390,1100])for(const tema of ['claro','oscuro']){
            const p=await browser.newPage({viewport:{width,height:width===320?568:780}});
            p.setDefaultTimeout(4200);
            const errores=[];
            p.on('pageerror',e=>errores.push(e.message));
            await p.route('**/*',r=>{
                const f=new URL(r.request().url()).pathname.slice(1);
                if(f==='assets/haku-cordillera-inverso.svg'&&fs.existsSync(path.join(__dirname,'..',f)))
                    return r.fulfill({contentType:'image/svg+xml',body:leer(f)});
                return /^js\/[\w-]+\.js$/.test(f)?r.fulfill({contentType:'text/javascript',body:leer(f)}):r.abort();
            });
            await p.setContent('<!doctype html><html lang="es" data-haiku-tema="'+tema+'"><head><base href="https://haku.invalid/"><style>'+estilos+
                '</style></head><body></body></html>');
            await p.evaluate(()=>{
                window.haikuSupabase={};
                window.haikuSesion={auth:{id:'demo'},usuario:{activo:true},roles:['administrador']};
                window.haikuTienePermiso=()=>true;
            });
            const cargar=nombre=>p.addScriptTag({url:'https://haku.invalid/js/'+nombre+'.js'});
            for(const f of ['supabase-asistente-v1','haiku-libro-semantica-v1','haiku-libro-diferencias-v1','haiku-cloudbeds-informes-v1',
                'supabase-asistente-cloudbeds-informes-v1','supabase-asistente-libro-actualizacion-v1',
                'supabase-asistente-libro-prioridad-v1','supabase-asistente-libro-auto-v1','haiku-libro-memoria-vista-v1'])await cargar(f);
            await p.evaluate(ejemplo);
            await cargar('haiku-libro-memoria-v1');
            const abrir=p.locator('#haku-bubble-abrir'),manual=p.locator('#haku-bubble-manual.haku-libro-auto');
            const cerrar=manual.getByRole('button',{name:'Cerrar',exact:true});
            const pendientes=manual.getByRole('button',{name:/Ver pendientes/});
            const aviso=p.locator('body > .haku-libro-auto');
            const previos=aviso.getByRole('button',{name:/Pendientes anteriores · 1 listo/});
            try{
                // El acceso existe incluso si aún no hubo un aviso automático.
                await comprobarAcceso(abrir);
                await abrir.click();
                await manual.getByText(/No hay un Libro/i).waitFor();
                assert.equal(await pendientes.count(),0);
                assert.doesNotMatch(await manual.innerText(),/Sin pendientes/i);
                await comprobarManual(p,manual,tema,'sin-libro');
                await p.keyboard.press('Escape');
                await manual.waitFor({state:'hidden'});

                await p.evaluate(()=>cargarLibro());
                await previos.waitFor();
                assert.doesNotMatch(await aviso.innerText(),/Cloudbeds|sin cotejo/i);
                assert.equal(await aviso.getByRole('button',{name:'Incorporar (3)'}).count(),1);
                await conservarAviso(abrir,aviso);
                await p.evaluate(async()=>{await cargarListado();});
                await aviso.getByRole('button',{name:'Incorporar (2)'}).waitFor();
                await previos.waitFor();
                assert.match(await aviso.innerText(),/Libro 4.*Cloudbeds 5/);
                assert.match(await aviso.innerText(),/Luis Soto/);
                assert.equal(await aviso.getByRole('button',{name:'Incorporar (3)'}).count(),0);
                assert.ok(await aviso.evaluate(el=>el.getBoundingClientRect().left>=0&&el.getBoundingClientRect().right<=innerWidth+1&&
                    [...el.querySelectorAll('.haku-libro-auto__cuerpo,.haku-libro-auto__acciones')].every(e=>e.scrollWidth<=e.clientWidth+1)));
                if(process.env.HAKU_BUBBLE_CAPTURAS)await aviso.screenshot({path:path.join(process.env.HAKU_BUBBLE_CAPTURAS,'burbuja-'+tema+'-'+width+'.png')});
                await previos.click();
                const panel=p.locator('#haku-memoria');
                await panel.getByText('Requieren revisión (1)').waitFor();
                assert.match(await panel.innerText(),/Libro 4.*Cloudbeds 5/);
                await panel.getByText('Listos para incorporar (3)').click();
                await panel.locator('.hm-lote input').check();
                assert.equal(await panel.locator('input:checked').count(),4);
                await panel.getByRole('button',{name:'Ver selección (3)'}).click();
                await aviso.getByRole('button',{name:'Incorporar (3)'}).waitFor();
                assert.doesNotMatch(await aviso.innerText(),/Amalia Robles|anteriores/);
                await p.locator('#haiku-asistente-cerrar').click();
                await conservarAviso(abrir,aviso);
                await aviso.getByRole('button',{name:'Seguir con mi consulta'}).click();

                // Los cuatro casos de la memoria siguen disponibles al descartar la vista previa.
                const mensajes=p.locator('#haiku-asistente-mensajes'),historial=await mensajes.textContent();
                await abrir.click();
                await manual.getByRole('button',{name:'Ver pendientes (4)'}).waitFor();
                await comprobarManual(p,manual,tema,'pendientes');
                await pendientes.click();
                await manual.waitFor({state:'hidden'});
                await panel.getByText('Requieren revisión (1)').waitFor();
                await panel.getByText('Listos para incorporar (3)').waitFor();
                assert.equal(await panel.locator('input:checked').count(),0);
                await p.locator('#haiku-asistente-cerrar').click();

                // La siguiente comprobación ya no devuelve casos. No se guarda ni se envía un mensaje.
                await abrir.click();
                await pendientes.waitFor();
                await p.evaluate(()=>{
                    window.lecturas=0;
                    window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1={...HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1,
                        async obtenerMemoria(){window.lecturas++;return {listos:[],revisar:[],sincronizacion:{estado:'cuenta'}};}};
                });
                await manual.getByRole('button',{name:'Volver a comprobar'}).click();
                await manual.getByText(/Sin pendientes/i).waitFor();
                assert.match(await manual.innerText(),/copia/i);
                assert.equal(await pendientes.count(),0);
                assert.equal(await p.evaluate(()=>lecturas),1);
                await cerrar.click();
                await manual.waitFor({state:'hidden'});

                // Al volver a llamar a Bubble con cero pendientes se reutiliza la lectura reciente.
                await abrir.click();
                await manual.getByText(/Sin pendientes/i).waitFor();
                assert.equal(await pendientes.count(),0);
                assert.equal(await p.evaluate(()=>lecturas),1);
                await comprobarManual(p,manual,tema,'sin-pendientes');

                // Ni una sincronización incompleta ni una desconexión representan un cero.
                await p.evaluate(()=>{
                    window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1={...HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1,
                        async obtenerMemoria(){return {listos:[],revisar:[],sincronizacion:{estado:'cuenta',sinCoincidencia:1}};}};
                });
                await manual.getByRole('button',{name:'Volver a comprobar'}).click();
                await manual.getByText(/Revisión parcial/).waitFor();
                assert.doesNotMatch(await manual.innerText(),/Sin pendientes/i);

                await p.context().setOffline(true);
                await p.waitForFunction(()=>!navigator.onLine);
                await manual.getByText(/Sin conexión/i).waitFor();
                await cerrar.click();
                await abrir.click();
                await manual.getByText(/Sin conexión/i).waitFor();
                assert.doesNotMatch(await manual.innerText(),/Sin pendientes/i);
                assert.equal(await pendientes.count(),0);
                // El círculo grande conserva el chat y sus borradores.
                await p.locator('#haiku-asistente-boton').click();
                await manual.waitFor({state:'hidden'});
                await abrir.waitFor({state:'hidden'});
                await p.locator('#haiku-asistente-texto').fill('Borrador de prueba');
                await p.locator('#haiku-asistente-cerrar').click();
                await abrir.click();
                await cerrar.click();
                assert.equal(await p.locator('#haiku-asistente-texto').inputValue(),'Borrador de prueba');
                assert.equal(await mensajes.textContent(),historial);
                assert.deepEqual(errores,[]);
                console.log('PASS burbuja',width,tema);
            }catch(e){console.error(errores,await p.locator('body').innerText());throw e;}
            await p.close();
        }
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
