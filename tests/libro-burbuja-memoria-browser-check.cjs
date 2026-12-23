// Prueba aislada desde la carga del listado hasta la previsualización. Sin acceso a servicios reales.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const leer=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const plantilla=leer('js/supabase-asistente-v1.js').split('root.innerHTML = `')[1].split('`;')[0];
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
    window.haikuSesion={auth:{id:'demo'},usuario:{activo:true},roles:['administrador']};
    window.haikuTienePermiso=()=>true;
    window.HAIKU_ASISTENTE={abrir(){document.querySelector('#haiku-asistente-panel').hidden=false;
        dispatchEvent(new CustomEvent('haiku:panel-estado',{detail:{abierto:true}}));}};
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
                return /^js\/[\w-]+\.js$/.test(f)?r.fulfill({contentType:'text/javascript',body:leer(f)}):r.abort();
            });
            await p.setContent('<!doctype html><html lang="es" data-haiku-tema="'+tema+'"><head><style>'+estilos+
                '</style></head><body><div class="haiku-asistente-root">'+plantilla+'</div></body></html>');
            const cargar=nombre=>p.addScriptTag({url:'https://haku.invalid/js/'+nombre+'.js'});
            for(const f of ['haiku-libro-semantica-v1','haiku-libro-diferencias-v1','haiku-cloudbeds-informes-v1',
                'supabase-asistente-cloudbeds-informes-v1','supabase-asistente-libro-actualizacion-v1',
                'supabase-asistente-libro-prioridad-v1','supabase-asistente-libro-auto-v1','haiku-libro-memoria-vista-v1'])await cargar(f);
            await p.evaluate(ejemplo);
            await cargar('haiku-libro-memoria-v1');
            await p.evaluate(()=>dispatchEvent(new CustomEvent('haiku:libro-version-cargada',
                {detail:{carga_automatica:true,tenia_anterior:true,generacion:2}})));
            const aviso=p.locator('body > .haku-libro-auto');
            const previos=aviso.getByRole('button',{name:/Pendientes anteriores · 1 listo/});
            try{
                await previos.waitFor();
                assert.doesNotMatch(await aviso.innerText(),/Cloudbeds|sin cotejo/i);
                assert.equal(await aviso.getByRole('button',{name:'Incorporar (3)'}).count(),1);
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
                assert.deepEqual(errores,[]);
                console.log('PASS burbuja',width,tema);
            }catch(e){console.error(errores,await p.locator('body').innerText());throw e;}
            await p.close();
        }
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
