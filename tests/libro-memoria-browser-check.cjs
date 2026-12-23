// Vista aislada con la plantilla y los estilos reales de Haku. Sin red ni escritura de datos.
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
const { chromium } = require('playwright');
const leer = ruta => fs.readFileSync(path.join(__dirname,'..',ruta),'utf8');
const plantilla = leer('js/supabase-asistente-v1.js').split('root.innerHTML = `')[1].split('`;')[0];
const estilos = ['styles','haiku-paleta-v1','supabase-asistente-v1','supabase-haku-reconciliacion-v1',
    'sites-asistente-v1','haiku-tema-oscuro-v1'].map(archivo=>leer('css/'+archivo+'.css')).join('\n');

(async()=>{
    const browser = await chromium.launch({headless:true,
        executablePath:process.env.HAKU_CHROMIUM_PATH || process.env.HAIKU_BROWSER_PATH || undefined});
    try {
        for (const width of [320,390,1100]) for (const tema of ['claro','oscuro']) {
            const pagina = await browser.newPage({viewport:{width,height:width===320?568:760}});
            pagina.setDefaultTimeout(3500);
            const errores = [];
            pagina.on('pageerror',e=>errores.push(e.message));
            await pagina.route('**/*',r=>r.abort());
            await pagina.setContent('<!doctype html><html lang="es" data-haiku-tema="'+tema+'"><head><style>'+
                estilos+'</style></head><body><div class="haiku-asistente-root">'+plantilla+'</div></body></html>');
            await pagina.addScriptTag({content:leer('js/haiku-libro-memoria-vista-v1.js')});
            await pagina.evaluate(()=>{
                const panel = document.getElementById('haiku-asistente-panel');
                const flotante = document.getElementById('haiku-asistente-boton');
                function cambiar(abierto) {
                    panel.hidden = !abierto;
                    flotante.setAttribute('aria-expanded',String(abierto));
                    window.dispatchEvent(new CustomEvent('haiku:panel-estado',{detail:{abierto}}));
                }
                flotante.onclick=()=>cambiar(true);
                document.getElementById('haiku-asistente-cerrar').onclick=()=>cambiar(false);
                const limpiar = document.createElement('button');
                limpiar.type='button'; limpiar.className='haiku-asistente-borrar-historial';
                limpiar.textContent='Limpiar historial';
                document.querySelector('.haiku-asistente-cabecera-acciones').prepend(limpiar);
                document.getElementById('haiku-asistente-texto').value='Mi consulta original';
                document.getElementById('haiku-asistente-mensajes').textContent='Respuesta actual';
                window.muestras = {
                    revisar:[{titular:'Titular sintético',cabana:'1, 4 y 6',entrada:'2026-12-31',salida:'2027-01-02',detalle:'Revisar huéspedes en el informe.'}],
                    listos:Array.from({length:12},(_,i)=>({clave:'prueba'+i,titular:i?'Ficticia '+i:'<img onerror="alert(1)">',
                        cabana:i+1,entrada:'2027-01-10',salida:'2027-01-11',detalle:i?'Corregir horario del servicio':'x'.repeat(120)}))
                };
                window.selecciones=[];
                window.informes=0;
                window.m = window.HAIKU_LIBRO_MEMORIA_VISTA_V1.crear({
                    abrir:()=>{m.estado({estado:'revisando'});m.estado({estado:'listo',total:13});m.mostrar(muestras);},
                    previsualizar:async claves=>{selecciones.push(claves);return true;},
                    informe:()=>{informes++;return true;}
                });
                m.estado({estado:'listo',total:13});
            });
            const acceso = pagina.locator('.haku-memoria-acceso');
            const flotante = pagina.locator('#haiku-asistente-boton');
            const vista = pagina.locator('#haku-memoria');
            const insignia = pagina.locator('.haku-memoria-insignia');
            const sinc = vista.locator('.hm-sinc');
            const seleccion = vista.getByRole('button',{name:/Ver selección/});
            const volver = vista.getByRole('button',{name:/Volver/});
            const listos = vista.locator('.hm-listos summary');
            const rect = await insignia.boundingBox();
            assert.ok(rect && rect.x+rect.width<=width && rect.y>0);
            assert.equal(await insignia.textContent(),'13');
            assert.ok(await insignia.evaluate(n=>getComputedStyle(n.parentElement).overflow==='visible'));
            await flotante.click();
            assert.equal(await acceso.textContent(),'Pendientes del Libro · 13');
            assert.ok(await acceso.evaluate(n=>n.offsetHeight>15 && n.getBoundingClientRect().bottom<=n.closest('header').getBoundingClientRect().bottom+1));
            await acceso.click();
            assert.ok(await vista.isVisible());
            assert.equal(await sinc.count(),0);
            await pagina.evaluate(()=>m.mostrar({...muestras,sincronizacion:{estado:'cuenta'}}));
            assert.equal(await sinc.getAttribute('role'),'status');
            const hora = new Date(await sinc.locator('time').getAttribute('datetime'));
            const chile = hora.toLocaleTimeString('es-CL',{
                timeZone:'America/Santiago',hour:'2-digit',minute:'2-digit',hourCycle:'h23'
            });
            assert.equal(await sinc.innerText(),'Sincronizado con tu cuenta · '+chile+' en Chile');
            assert.ok(await sinc.evaluate(n=>n.parentElement.matches('.hm-barra') &&
                n.nextElementSibling.matches('button') && n.offsetHeight<36));
            assert.doesNotMatch(await vista.innerText(),/Pendientes del Libro/);
            assert.ok(await vista.evaluate(n=>n.scrollWidth<=n.clientWidth+1 &&
                n.querySelector('.hm-lista').scrollWidth<=n.querySelector('.hm-lista').clientWidth+1 &&
                n.querySelector('.hm-pie').getBoundingClientRect().bottom<=innerHeight+1 &&
                n.getBoundingClientRect().top >= document.querySelector('.haiku-asistente-cabecera').getBoundingClientRect().bottom-1));
            assert.ok(await pagina.locator('#haiku-asistente-cerrar').isVisible());
            assert.equal(await vista.locator('input:checked,img').count(),0);
            assert.equal(await vista.locator('details').first().locator('input').count(),0);
            assert.match(await vista.innerText(),/Cabañas 1, 4 y 6/);
            assert.match(await vista.innerText(),/31 dic 2026 → 2 ene 2027 · Revisar huéspedes en el informe\./);
            assert.equal(await vista.locator('.hm-revisar [title]').getAttribute('title'),'31/12/2026 → 02/01/2027');
            assert.equal(await vista.locator('details[open].hm-revisar').count(),1);
            assert.equal(await vista.locator('details[open].hm-listos').count(),0);
            assert.equal(await listos.innerText(),'Listos para incorporar (12)');
            assert.ok(await seleccion.isDisabled());
            const casillas = vista.getByRole('checkbox');
            await listos.click();
            assert.equal(await vista.locator('img').count(),0);
            assert.match(await vista.innerText(),/10 → 11 ene · Corregir horario del servicio/);
            await casillas.nth(1).check();
            assert.equal(await seleccion.innerText(),'Ver selección (1)');
            assert.ok(await casillas.first().evaluate(n=>n.indeterminate));
            await casillas.first().check();
            assert.equal(await seleccion.innerText(),'Ver selección (12)');
            await casillas.first().uncheck();
            assert.ok(await seleccion.isDisabled());
            await casillas.nth(2).check();
            await seleccion.click();
            assert.deepEqual(await pagina.evaluate(()=>selecciones),[['prueba1']]);
            assert.equal(await vista.count(),0);
            await acceso.click();
            assert.ok(await seleccion.isDisabled());
            await listos.click();
            await casillas.nth(1).check();
            await pagina.evaluate(()=>{ window.botonViejo=document.querySelector('.hm-principal');m.estado({estado:'revisando'});botonViejo.click(); });
            assert.equal(await vista.locator('input').count(),0);
            assert.equal(await seleccion.count(),0);
            assert.equal(await pagina.evaluate(()=>selecciones.length),1);
            await pagina.evaluate(()=>m.estado({estado:'error'}));
            assert.equal(await vista.locator('input').count(),0);
            await vista.getByRole('button',{name:'Reintentar',exact:true}).click();
            await listos.click();
            assert.equal(await casillas.count(),13);
            await volver.click();
            assert.equal(await vista.count(),0);
            await pagina.evaluate(()=>m.mostrar({incompleto:true}));
            assert.match(await vista.innerText(),/No se pudieron comprobar/);
            await vista.getByRole('button',{name:'Ver informe'}).click();
            assert.equal(await pagina.evaluate(()=>informes),1);
            assert.equal(await vista.count(),0);
            await pagina.evaluate(()=>{m.estado({estado:'listo',total:0});m.mostrar({});});
            assert.equal(await insignia.count(),0);
            assert.match(await vista.innerText(),/No quedan cambios/);
            assert.equal(await acceso.innerText(),'Pendientes del Libro · 0');
            for (const [estado, sinCoincidencia, texto] of [
                ['local',0,/siguen en este equipo.*al abrir la lista/],
                ['parcial',0,/Quedan casos por comprobar/],
                ['cuenta',14,/otra copia.*actualizado en ambos equipos/]
            ]) {
                await pagina.evaluate(sincronizacion=>m.mostrar({sincronizacion}),{estado,sinCoincidencia});
                assert.match(await sinc.innerText(),texto);
                assert.doesNotMatch(await vista.innerText(),/No quedan cambios|14 cambios|Persona/);
                assert.equal(await vista.locator('details,input,.hm-vacio').count(),0);
                assert.equal(await insignia.count(),0);
                assert.ok(await sinc.evaluate(n=>n.scrollWidth<=n.clientWidth+1 && n.offsetHeight<95));
                assert.ok(await vista.getByRole('button',{name:'Ver informe'}).isVisible());
            }
            await pagina.evaluate(()=>m.mostrar({...muestras,sincronizacion:{estado:'cuenta',sinCoincidencia:1}}));
            await listos.click();
            assert.equal(await casillas.count(),13);
            assert.equal(await vista.locator('input:checked').count(),0);
            assert.match(await sinc.innerText(),/ambos equipos/);
            // Sin cargar informes, el lote mantiene las altas y excluye únicamente la revisión.
            await pagina.evaluate(()=>{
                window.mixta={
                    revisar:[
                        {titular:'Juana Pérez',cabana:8,entrada:'2026-12-24',salida:'2026-12-26',detalle:'Libro 4 personas · Cloudbeds 5 huéspedes'},
                        {titular:'Matías Gómez',cabana:'1, 3, 6 y 8',entrada:'2027-01-04',salida:'2027-01-04',detalle:'Revisar la distribución del grupo'}
                    ],
                    listos:[
                        {clave:'a',titular:'Ana Soto',cabana:2,entrada:'2026-12-23',salida:'2026-12-25',detalle:'Actualizar reserva · Confirmación'},
                        {clave:'b',titular:'Pedro Silva',cabana:5,entrada:'2026-12-24',salida:'2026-12-25',detalle:'Reserva nueva'},
                        {clave:'c',titular:'Carlos Ruiz',cabana:9,entrada:'2026-12-25',salida:'2026-12-28',detalle:'Servicio agendado'}
                    ],
                    sincronizacion:{estado:'cuenta'}
                };
                m.estado({estado:'listo',total:5});
                m.mostrar(mixta);
            });
            assert.match(await vista.innerText(),/24 → 26 dic · Libro 4 personas · Cloudbeds 5 huéspedes/);
            assert.match(await vista.innerText(),/4 ene · Revisar la distribución del grupo/);
            assert.equal(await vista.locator('.hm-revisar input').count(),0);
            assert.equal(await listos.innerText(),'Listos para incorporar (3)');
            await listos.click();
            assert.match(await vista.innerText(),/Seleccionar todos los listos/);
            assert.ok(await vista.locator('.hm-lista').evaluate(n=>n.scrollWidth<=n.clientWidth+1));
            if (process.env.HAKU_MEMORIA_CAPTURAS) {
                await pagina.locator('#haiku-asistente-panel').screenshot({
                    path:path.join(process.env.HAKU_MEMORIA_CAPTURAS,'haku-memoria-'+tema+'-'+width+'.png')
                });
            }
            await casillas.first().check();
            assert.ok(await casillas.nth(2).isChecked());
            assert.equal(await seleccion.innerText(),'Ver selección (3)');
            await seleccion.click();
            assert.deepEqual(await pagina.evaluate(()=>selecciones.at(-1)),['a','b','c']);
            await pagina.evaluate(()=>m.mostrar(mixta));
            await listos.click();
            await casillas.nth(2).check();
            assert.ok(await casillas.first().evaluate(n=>n.indeterminate && !n.checked));
            await seleccion.click();
            assert.deepEqual(await pagina.evaluate(()=>selecciones.at(-1)),['b']);
            await pagina.evaluate(()=>m.mostrar({listos:[mixta.listos[1]]}));
            assert.equal(await listos.innerText(),'Listos para incorporar (1)');
            assert.equal(await casillas.count(),2);
            assert.ok(await seleccion.isDisabled());
            await casillas.first().check();
            assert.equal(await seleccion.innerText(),'Ver selección (1)');
            await pagina.locator('#haiku-asistente-cerrar').click();
            assert.equal(await vista.count(),0);
            await flotante.click();
            await acceso.click();
            await pagina.evaluate(()=>m.estado({estado:'oculto'}));
            assert.equal(await vista.count(),0);
            assert.equal(await insignia.count(),0);
            assert.equal(await acceso.count(),0);
            assert.equal(await pagina.locator('.haiku-asistente-titulo span').textContent(),'Asistente operativo');
            assert.equal(await flotante.getAttribute('aria-label'),'Abrir Haku');
            assert.equal(await pagina.locator('#haiku-asistente-texto').inputValue(),'Mi consulta original');
            assert.equal(await pagina.locator('#haiku-asistente-mensajes').textContent(),'Respuesta actual');
            assert.equal(await pagina.locator('.haiku-asistente-panel [inert]').count(),0);
            // Controlador y vista reales. Retener la respuesta del clic hasta
            // que otra lectura complete el contador, sin escribir en el Libro.
            await pagina.evaluate(()=>{
                window.haikuSesion={auth:{id:'prueba'}};
                window.HAIKU_LIBRO_RESERVA_V1={listo:async()=>{},estado:()=>({cargado:true,generacion:1})};
                window.HAIKU_LIBRO_DIFERENCIAS_V1={hoyChile:()=>'2026-12-23'};
                window.llamadas=0;
                window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1={
                    permisoMemoria:()=>true,
                    obtenerMemoria:async()=>{
                        llamadas++;
                        if(window.pausar) {
                            window.pausar=false;
                            await new Promise(r=>{window.terminar=r;});
                            return {listos:[],revisar:[]};
                        }
                        return {...muestras,revisar:[...muestras.revisar,{titular:'Otra revisión'}],
                            sincronizacion:{estado:'cuenta'}};
                    }
                };
            });
            await pagina.addScriptTag({content:leer('js/haiku-libro-memoria-v1.js')});
            await pagina.getByRole('button',{name:'Pendientes del Libro · 14'}).waitFor();
            await pagina.evaluate(()=>{
                const antes=Date.now;
                Date.now=()=>antes()+9500;
                window.pausar=true;
            });
            await acceso.click();
            assert.equal(await vista.getAttribute('aria-busy'),'true');
            assert.equal(await vista.locator('input').count(),0);
            await pagina.evaluate(()=>{
                window.dispatchEvent(new Event('focus'));
                window.dispatchEvent(new CustomEvent('haiku:libro-cambio'));
                window.dispatchEvent(new CustomEvent('haiku:libro-vista-actualizada',{detail:{cargado:true,restaurado:true}}));
            });
            await sinc.waitFor();
            await pagina.evaluate(async()=>{terminar();await new Promise(r=>setTimeout(r,0));});
            assert.equal(await vista.locator('.hm-datos').count(),14);
            assert.equal(await vista.locator('input:checked').count(),0);
            assert.equal(await vista.getAttribute('aria-busy'),'false');
            await volver.click();
            await pagina.evaluate(()=>{window.pausar=true;});
            await acceso.click();
            await volver.click();
            await pagina.evaluate(async()=>{terminar();await new Promise(r=>setTimeout(r,0));});
            assert.equal(await vista.count(),0);
            assert.equal(await pagina.locator('.haiku-asistente-panel [inert]').count(),0);
            assert.equal(await pagina.locator('#haiku-asistente-texto').inputValue(),'Mi consulta original');
            assert.deepEqual(errores,[]);
            console.log('PASS memoria',width,tema);
            await pagina.close();
        }
    } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
