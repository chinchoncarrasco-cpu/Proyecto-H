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
    const prueba=window.prueba={modo:'todos',lecturas:0,lotes:[]};
    window.HAIKU_LIBRO_CONTEXTO_V1={actualizarDesdeLibro:async xs=>xs
        .filter(x=>prueba.modo==='todos'||(prueba.modo==='revision'&&x.actual.cabana===8))
        .map(x=>({...x,fuente_vigente:{estado:'verificada'}})),enriquecer:async xs=>xs};
    window.HAIKU_LIBRO_MEMORIA_CUENTA_V1={sincronizar:async()=>({estado:'cuenta',sinCoincidencia:prueba.modo==='parcial'?1:0})};
    window.HAIKU_LIBRO_CONSULTAS={revalidarCambiosDetectados:async xs=>{
        const items=xs.map(x=>({...x,accionable:true}));
        const serviciosContexto=[];
        if(prueba.ingresoPDF){
            // La estadía tiene un ingreso verificado y un servicio por resolver.
            const actual={...alta(4).actual,titular:'Ejemplo Ingreso',fecha_checkin:'2026-12-23',
                fecha_checkout:'2026-12-23',noches:0,tipo_estadia:'full_day'};
            const sistema={id:'estadia-4',reserva_id:'reserva-4',estado_operativo:'sin_checkin'};
            items.push({id:'servicio-4',tipo:'modificacion',actual,sistema,fuente_vigente:{estado:'verificada'},
                accionable:false,cambios:[{campo:'servicios'}]});
            // La alerta se calcula al clasificar. El resultado de la revalidación
            // todavía no tiene alertaServicio en la ficha del Full Day.
            serviciosContexto.push({item_id:'tonel-4',canonico:true,reserva:actual,estado:'revisar',ingresoPendiente:true,
                servicio:{concepto:'tonel'},lectura:{razones:['Falta una fecha inequívoca del servicio.',
                    'Falta indicar cuántas personas usarán el servicio.']}});
            items.push({id:'cancelacion-10',tipo:'cancelacion',estado:'pendiente',accionable:false,
                anterior:{...alta(10).actual,titular:'Ejemplo Cancelación'},
                sistema:{id:'estadia-10',reserva_id:'reserva-10',estado_operativo:'sin_checkin'}});
        }
        return {items,resueltos:[],reservas:items.filter(x=>x.accionable).map(x=>x.actual),comparacion:[],
            serviciosContexto,revisionServicios:{reservas:serviciosContexto.map(x=>x.reserva)}};
    }};
    const cliente={auth:{getSession:async()=>({data:{session:{user:{id:'demo'}}}})},
        from:()=>({select(){return this;},gte(){return this;},lte(){return this;},in(){return this;},order(){return this;},
            range:async()=>({data:[]})})};
    // La clasificación y la selección son reales. Nunca se llama al guardado del proyecto.
    const api=window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1;
    window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1={...api,
        async obtenerMemoria(vigente){
            prueba.lecturas++;
            const datos=await api.obtenerMemoria(vigente);
            if(prueba.pausar){
                prueba.pausar=false;
                await new Promise(ok=>{prueba.continuar=()=>{delete prueba.continuar;ok();};});
            }
            if(prueba.modo==='salida'){
                const lectura=prueba.lecturas;
                return {...datos,fuentePDF:'PDF de hoy · 13:51',revisar:[{
                    titular:'Persona Prueba',cabana:5,entrada:'2026-12-20',salida:'2026-12-22',
                    detalle:'El Libro y Cloudbeds registran la salida. En Proyecto H sigue hospedado.',
                    verReserva(boton){
                        if(!(boton instanceof HTMLButtonElement)||!boton.isConnected)return false;
                        const ficha=document.createElement('dialog');
                        ficha.setAttribute('aria-label','Ficha simulada de la cabaña 5');
                        ficha.textContent='Reserva de prueba · Lectura '+lectura;
                        document.body.appendChild(ficha);
                        ficha.showModal();
                        return true;
                    }
                }]};
            }
            if(prueba.cierrePDF)return datos;
            return {...datos,fuentePDF:prueba.cotejoOriginal?'Libro + PDF de hoy · 16:41':'Sin PDF de hoy en esta pestaña'};
        },
        async incorporarDesdeAviso({incorporacion:{listos,operacionesListas}}){
            prueba.lotes.push(listos.map(x=>Number(x.cabana)).sort((a,b)=>a-b));
            prueba.operaciones=operacionesListas;
            prueba.ingreso=listos.find(x=>Number(x.cabana)===4)?.resumen;
            prueba.canceladas=listos.filter(x=>x.cancelacionExplicita).map(x=>Number(x.cabana));
            return {reservas_creadas:listos.length-2,actualizaciones:2,confirmados:[],pendientes:[]};
        }};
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
    assert.equal(await manual.getByRole('button',{name:/Ver pendientes/}).count(),0);
    assert.equal(await manual.getByRole('button',{name:/^Incorporar/}).count(),nombre==='pendientes'?1:0);
    assert.equal(await manual.getByRole('button',{name:'Volver a comprobar',exact:true}).count(),1);
    assert.equal(await manual.getByRole('button',{name:'Cerrar',exact:true}).count(),1);
    const fuente=manual.locator('.haku-libro-auto__fuente-pdf');
    if(['sin-libro','sin-conexion'].includes(nombre))assert.equal(await fuente.count(),0);
    else{
        assert.equal(await fuente.innerText(),nombre==='salida'?'PDF de hoy · 13:51':'Sin PDF de hoy en esta pestaña');
        assert.ok(await fuente.evaluate(el=>el.clientHeight<=parseFloat(getComputedStyle(el).lineHeight)+1&&
            el.scrollWidth<=el.clientWidth+1&&el.closest('[role="dialog"]').getAttribute('aria-describedby')===el.id),
            'El indicador de la fuente debe caber en una línea y describir la burbuja');
    }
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

async function revisarDiferencia(aviso){
    const resumen=aviso.locator('summary').filter({hasText:'Requiere revisión (1)'});
    await resumen.waitFor();
    if(!await resumen.evaluate(el=>el.parentElement.open))await resumen.click();
    const texto=await resumen.locator('..').innerText();
    assert.match(texto,/Amalia Robles/);
    assert.match(texto,/Libro 4.*Cloudbeds 5/);
}

async function pausarLectura(p,comprobar){
    await p.evaluate(()=>{prueba.pausar=true;});
    await comprobar.click();
    await p.waitForFunction(()=>Boolean(prueba.continuar));
}

async function comprobarNovedadesPDF(p,aviso,comprobar,conPendientes){
    await p.evaluate(conPendientes=>{
        prueba.ingresoPDF=conPendientes;
        prueba.cotejoOriginal=window.HAIKU_CLOUDBEDS_COTEJO_V1;
        prueba.cancelacionesOriginal=window.HAIKU_LIBRO_CANCELACIONES_V1;
        const entrada='2026-12-24',estadoAnterior='pendiente',estado='confirmada';
        const propuesta={estado:'hospedada',anterior:'confirmada',etiqueta:'Registrar ingreso',
            destino:{id:'estadia-4',reserva_id:'reserva-4',cabanas:{numero:4},reservas:{titular_nombre:'Ejemplo Ingreso'},
                fecha_ingreso:'2026-12-23',fecha_salida:'2026-12-23'}};
        window.HAIKU_LIBRO_CANCELACIONES_V1={cancelacionParaLote:async i=>({
            estado:'cancelada',anterior:'confirmada',etiqueta:'Cancelar reserva',
            destino:{...i.sistema,cabanas:{numero:i.anterior.cabana},reservas:{titular_nombre:i.anterior.titular},
                fecha_ingreso:i.anterior.fecha_checkin,fecha_salida:i.anterior.fecha_checkout}
        })};
        window.HAIKU_CLOUDBEDS_COTEJO_V1={...prueba.cotejoOriginal,
            estadosParaLote:()=>conPendientes?[propuesta]:[],
            prepararEstadosLote:async()=>({vigente:()=>true,guardar:async()=>'ok'}),
            permiteCancelacion:d=>d.id==='estadia-10',
            novedadesPDF:()=>({
                desde:Date.parse('2026-12-23T13:51:00-03:00'),hasta:Date.parse('2026-12-23T16:41:00-03:00'),
                cambios:[
                    {titular:'Ejemplo Ingreso',cabanas:[4],entrada:'2026-12-23',estadoAnterior:'confirmada',estado:'hospedada'},
                    {titular:'Amalia Robles',cabanas:[8],entrada,estadoAnterior,estado,pago:185000,saldo:0},
                    {titular:'Ejemplo Grupo',cabanas:[5,6,7,9],entrada,estadoAnterior,estado,pago:1080000,saldo:1079988}
                ]
            })};
    },conPendientes);
    if(conPendientes){
        // El aviso al recibir el PDF y el acceso manual exponen el mismo lote.
        const lote=aviso.getByRole('button',{name:'Incorporar (5)',exact:true});
        await p.evaluate(()=>HAIKU_LIBRO_MEMORIA_V1.actualizar({informeCloudbeds:true}));
        await lote.waitFor();
        const automatico=await aviso.innerText();
        await aviso.getByRole('button',{name:'Cerrar',exact:true}).click();
        await p.locator('#haku-bubble-abrir').click();
        await lote.waitFor();
        assert.equal(await aviso.innerText(),automatico);
    }
    await comprobar.click();
    await comprobar.click({trial:true});
    const bloque=aviso.locator('details.haku-libro-auto__novedades-pdf');
    await bloque.waitFor();
    assert.match(await bloque.locator('summary').innerText(),/Novedades del PDF \(3\)/);
    if(!await bloque.evaluate(el=>el.open))await bloque.locator('summary').click();
    const texto=await bloque.innerText();
    for(const dato of ['Ejemplo Ingreso','Ingreso registrado','Amalia Robles','Confirmada','Ejemplo Grupo',
        '$185.000','$1.080.000','$1.079.988'])assert.ok(texto.includes(dato),dato);
    assert.ok(await bloque.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    assert.equal(await bloque.locator('button').count(),0,'El PDF solo informa las novedades');
    if(conPendientes){
        const lote=aviso.getByRole('button',{name:'Incorporar (5)',exact:true});
        assert.ok(await lote.isEnabled());
        assert.equal(await aviso.getByRole('button',{name:/^(Incorporar|Cancelar|Registrar ingreso)/}).count(),1);
        assert.ok(await aviso.getByText('Listos para incorporar (5)',{exact:true}).isVisible());
        const pie=aviso.locator('.haku-libro-auto__acciones');
        assert.equal(await pie.getByRole('note').innerText(),'Incluye 1 cancelación · CAB 10');
        assert.ok(await pie.getByRole('note').isVisible());
        const ingreso=aviso.locator('.haku-libro-auto__ver-detalle').filter({hasText:'Ejemplo Ingreso · CAB 4'});
        if(!await ingreso.isVisible())await aviso.locator('summary').filter({hasText:'Ver más casos listos'}).click();
        assert.equal(await ingreso.locator('small').innerText(),'Registrar ingreso · Cloudbeds');
        const revision=aviso.locator('.haku-libro-auto__por-revisar');
        assert.equal(await revision.locator('summary').innerText(),'Requieren revisión (2)');
        assert.match(await revision.innerText(),/Amalia Robles/);
        const servicio=revision.locator('li').filter({hasText:'Ejemplo Ingreso · CAB 4'});
        assert.match(await servicio.innerText(),/Tonel de madera · Confirma el día y la cantidad de personas/);
        assert.ok(await aviso.evaluate(el=>[el,...el.querySelectorAll('.haku-libro-auto__cuerpo,button')]
            .every(e=>e.scrollWidth<=e.clientWidth+1)),'Las novedades y el lote deben caber sin desplazamiento horizontal');
        if(process.env.HAKU_BUBBLE_CAPTURAS){
            const tema=await p.locator('html').getAttribute('data-haiku-tema');
            await aviso.screenshot({path:path.join(process.env.HAKU_BUBBLE_CAPTURAS,'novedades-'+tema+'-'+p.viewportSize().width+'.png')});
            await ingreso.evaluate(el=>el.scrollIntoView({block:'start'}));
            await aviso.screenshot({path:path.join(process.env.HAKU_BUBBLE_CAPTURAS,'ingreso-'+tema+'-'+p.viewportSize().width+'.png')});
        }
        // Solo el doble de prueba recibe el lote. El servicio y la diferencia
        // de huéspedes quedan afuera. Un doble clic no debe duplicar el ingreso.
        assert.deepEqual(await p.evaluate(()=>prueba.lotes),[]);
        await lote.click({trial:true});
        await lote.evaluate(boton=>{boton.click();boton.click();});
        assert.deepEqual(await p.evaluate(()=>prueba.lotes),[[1,2,3,4,10]]);
        assert.deepEqual(await p.evaluate(()=>prueba.canceladas),[10]);
        assert.equal(await p.evaluate(()=>prueba.ingreso.join(' · ')),'Registrar ingreso · Cloudbeds');
        assert.deepEqual(await p.evaluate(()=>prueba.operaciones),[]);
    }else assert.equal(await aviso.getByRole('button',{name:/^Incorporar/}).count(),0);
    await p.evaluate(()=>{
        window.HAIKU_CLOUDBEDS_COTEJO_V1=prueba.cotejoOriginal;
        window.HAIKU_LIBRO_CANCELACIONES_V1=prueba.cancelacionesOriginal;
        delete prueba.cotejoOriginal;
        delete prueba.cancelacionesOriginal;
        delete prueba.ingresoPDF;
    });
}

// Cerrar la tarjeta del informe no descarta la lectura local. La cuenta
// simulada no tiene copia del PDF ni puede proporcionar el destino del ingreso.
async function comprobarCierrePDF(p,abrir,aviso,comprobar){
    await p.context().setOffline(false);
    await p.clock.setFixedTime(new Date('2026-12-23T20:00:00Z'));
    await p.evaluate(async()=>{
        document.getElementById('haiku-asistente-texto').value='';
        prueba.modo='todos';
        prueba.ingresoPDF=prueba.cierrePDF=true;
        const titular='Ejemplo Ingreso',entrada='2026-12-23',registro='2026-12-16',id='9000000000044';
        const lector=await HAIKU_LIBRO_RESERVA_V1.crearLectura();
        const [hoja]=await lector.consultarHojas(['Dic26']);
        hoja.fechas.unshift(entrada);
        hoja.reservas.push({id:'Dic26!CM6',hoja:'Dic26',coordenadas_origen:{hoja:'Dic26',celda:'CM6'},
            titular,cabana:4,fecha_checkin:entrada,fecha_checkout:entrada,fecha_ingreso_libro:registro,
            noches:0,tipo_estadia:'full_day',adultos:2,ninos:0,geometria_inequivoca:true,
            estado_confirmacion:'confirmada_por_color',estado_operativo:'sin_checkin'});
        const reservas={id:'reserva-4',cloudbeds_id:id,titular_nombre:titular,estado_reserva:'confirmada'};
        const e={id:'estadia-4',reserva_id:reservas.id,cabanas:{numero:4},fecha_ingreso:entrada,
            fecha_salida:entrada,estado_estadia:'confirmada',tipo_estadia:'fullday',adultos:2,ninos:0};
        Object.assign(haikuSupabase,{
            auth:{getSession:async()=>({data:{session:{user:{id:'demo'}}}})},
            from(tabla){
                const data=tabla==='reserva_estadias'?[{...e,reservas}]:
                    tabla==='reservas'?[{...reservas,reserva_estadias:[e]}]:[];
                const q={select:()=>q,in:()=>q,gte:()=>q,lte:()=>q,order:()=>q,range:async()=>({data})};
                return q;
            }
        });
        const pdf=(hora,estado)=>({archivo:estado+'.pdf',tipos:['reservas'],filtros:[],filas:[{
            tipo:'reserva',id,titular,cabana:4,cabanas:[4],cantidadCabanas:1,entrada,salida:'2026-12-24',
            noches:1,personas:2,estado,desdeListado:true,resumenReservas:true,soloLectura:true,
            total:120000,pagado:0,saldo:120000,pdfCanal:{registro,emitido:Date.parse(entrada+'T'+hora+':00Z')},
            origenes:[{pagina:1,fila:1},{pagina:2,fila:1}]
        }]});
        const api=HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1;
        const modelo=await api.analizar([],haikuSupabase,null,[pdf('16:51','confirmada'),pdf('19:41','hospedada')]);
        await api.montar(document.body.appendChild(document.createElement('div')),modelo);
    });
    const cotejo=()=>p.evaluate(()=>{
        const api=HAIKU_CLOUDBEDS_COTEJO_V1;
        return [api.novedadesPDF()?.cambios.length,api.estadosParaLote().map(x=>x.estado)];
    });
    assert.deepEqual(await cotejo(),[1,['hospedada']]);
    const cierre=p.getByRole('button',{name:'Cerrar informe Cloudbeds'});
    await cierre.click();
    await cierre.waitFor({state:'detached'});
    const cdp=await p.context().newCDPSession(p);
    try{await cdp.send('HeapProfiler.collectGarbage');}finally{await cdp.detach();}
    assert.deepEqual(await cotejo(),[1,['hospedada']],'Cerrar la tarjeta debe conservar la novedad y el ingreso');
    if(!await aviso.isVisible())await abrir.click();
    await comprobar.click();
    await comprobar.click({trial:true});
    const novedades=aviso.locator('.haku-libro-auto__novedades-pdf');
    await novedades.waitFor();
    assert.match(await novedades.textContent(),/Incluido en «Incorporar»/);
    const ingreso=aviso.locator('.haku-libro-auto__ver-detalle').filter({hasText:'Ejemplo Ingreso · CAB 4'});
    if(!await ingreso.isVisible())await aviso.locator('summary').filter({hasText:'Ver más casos listos'}).click();
    assert.equal(await ingreso.locator('small').innerText(),'Registrar ingreso · Cloudbeds');
    assert.match(await aviso.textContent(),/Tonel de madera · Confirma el día y la cantidad de personas/);
    assert.ok(await aviso.getByRole('button',{name:'Incorporar (4)',exact:true}).isEnabled());
    assert.deepEqual(await p.evaluate(()=>prueba.lotes),[[1,2,3,4,10]],'Cerrar o releer nunca guarda el ingreso');
}

async function comprobarSalida(p,aviso,comprobar,tema){
    const lotes=await p.evaluate(()=>{prueba.modo='salida';return prueba.lotes;});
    await comprobar.click();
    const boton=aviso.getByRole('button',{name:'Revisar salida',exact:true});
    const ficha=p.getByRole('dialog',{name:'Ficha simulada de la cabaña 5'});
    await boton.waitFor();
    await comprobarManual(p,aviso,tema,'salida');
    const original=await boton.elementHandle();
    const lectura=await p.evaluate(()=>prueba.lecturas);
    await pausarLectura(p,comprobar);
    assert.ok(await boton.isDisabled());
    await p.evaluate(()=>prueba.continuar());
    await boton.click({trial:true});
    assert.ok(await original.evaluate(el=>el.isConnected),'La lectura conserva el botón de la misma fila');
    assert.equal(await ficha.count(),0);
    await boton.click();
    await ficha.waitFor();
    assert.equal(await ficha.innerText(),'Reserva de prueba · Lectura '+(lectura+1));
    assert.ok(await p.locator('#haiku-asistente-panel').isHidden());
    assert.equal(await p.locator('#haku-memoria').count(),0);
    assert.deepEqual(await p.evaluate(()=>prueba.lotes),lotes);
    await ficha.evaluate(el=>{el.close();el.remove();});
    assert.equal(await aviso.count(),1);
    assert.ok(await boton.isEnabled());
}

async function comprobarContinuidad(p,aviso,comprobar,incorporar){
    const filas=aviso.locator('.haku-libro-auto__ver-detalle');
    const mas=aviso.locator('summary').filter({hasText:'Ver más casos listos'});
    assert.equal(await filas.count(),2);
    await mas.click();
    await filas.nth(2).waitFor();
    assert.deepEqual(await filas.locator('strong').allInnerTexts(),['Ana Luna · CAB 1','Luis Soto · CAB 2','Simón Díaz · CAB 3']);
    const ficha=filas.first();
    await ficha.click();
    const desplazamiento=await aviso.locator('.haku-libro-auto__cuerpo').evaluate(cuerpo=>{
        // En móvil el detalle se abre en línea. En escritorio flota junto a la burbuja.
        if(!cuerpo.querySelector('.haku-libro-auto__detalle-listo--flotante'))cuerpo.scrollTop=24;
        return cuerpo.scrollTop;
    });
    if(p.viewportSize().width<720)assert.ok(desplazamiento>0);
    const comprobarVista=async()=>{
        assert.ok(await p.locator('#haiku-asistente-panel').isHidden());
        assert.equal(await p.locator('#haku-memoria').count(),0);
        assert.equal(await filas.count(),3);
        assert.equal(await ficha.getAttribute('aria-expanded'),'true');
        assert.ok(await aviso.locator('.haku-libro-auto__detalle-listo:visible').isVisible());
        assert.doesNotMatch(await aviso.innerText(),/Comprobando pendientes/i);
        assert.equal(await aviso.locator('.haku-libro-auto__cuerpo').evaluate(el=>el.scrollTop),desplazamiento);
    };
    await comprobarVista();
    const antes=await p.evaluate(()=>prueba.lecturas);
    await pausarLectura(p,comprobar);
    assert.ok(await incorporar.isDisabled());
    assert.ok(await comprobar.isDisabled());
    await comprobarVista();
    await p.evaluate(()=>prueba.continuar());
    await comprobar.click({trial:true});
    assert.ok(await incorporar.isEnabled());
    await comprobarVista();
    assert.equal(await p.evaluate(()=>prueba.lecturas),antes+1);
    // Reproducir el regreso a la ventana tras el intervalo de ocho segundos.
    // La revalidación debe conservar la fila abierta incluso si llega otra señal.
    await p.evaluate(()=>{
        const ahora=Date.now;
        Date.now=()=>ahora()+10000;
        prueba.pausar=true;
        dispatchEvent(new Event('focus'));
    });
    await p.waitForFunction(()=>Boolean(prueba.continuar));
    await p.evaluate(()=>dispatchEvent(new CustomEvent('haiku:libro-vista-actualizada',
        {detail:{cargado:true,soloVerificacion:true}})));
    await comprobarVista();
    assert.ok(await incorporar.isDisabled());
    await p.evaluate(()=>prueba.continuar());
    await comprobar.click({trial:true});
    await comprobarVista();
    assert.ok(await incorporar.isEnabled());
    assert.equal(await p.evaluate(()=>prueba.lecturas),antes+2);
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
                if(f==='css/haku-cloudbeds-informes-v1.css')return r.fulfill({contentType:'text/css',body:leer(f)});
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
            for(const f of ['supabase-asistente-v1','haiku-libro-semantica-v1','haiku-libro-diferencias-v1',
                'haiku-cloudbeds-pdf-v1','haiku-cloudbeds-informes-v1',
                'supabase-asistente-cloudbeds-informes-v1','supabase-asistente-libro-actualizacion-v1',
                'supabase-asistente-libro-prioridad-v1','supabase-asistente-libro-auto-v1','haiku-libro-memoria-vista-v1'])await cargar(f);
            await p.evaluate(ejemplo);
            await cargar('haiku-libro-memoria-v1');
            const abrir=p.locator('#haku-bubble-abrir');
            const aviso=p.locator('body > .haku-libro-auto');
            const cerrar=aviso.getByRole('button',{name:'Cerrar',exact:true});
            const comprobar=aviso.getByRole('button',{name:'Volver a comprobar',exact:true});
            const incorporar=aviso.getByRole('button',{name:'Incorporar (3)',exact:true});
            const previos=aviso.getByRole('button',{name:/Pendientes anteriores|Ver pendientes del Libro/});
            try{
                // El acceso existe incluso si aún no hubo un aviso automático.
                await comprobarAcceso(abrir);
                await abrir.click();
                await aviso.getByText(/No hay un Libro/i).waitFor();
                assert.doesNotMatch(await aviso.innerText(),/Sin pendientes/i);
                await comprobarManual(p,aviso,tema,'sin-libro');
                await p.keyboard.press('Escape');
                await aviso.waitFor({state:'hidden'});

                // Tres novedades y un caso anterior se consultan juntos desde el primer aviso.
                await p.evaluate(()=>cargarLibro());
                await aviso.getByRole('button',{name:'Incorporar (4)'}).waitFor();
                assert.equal(await previos.count(),0);
                assert.match(await aviso.innerText(),/Sin PDF de hoy en esta pestaña/);
                assert.equal(await aviso.getByRole('button',{name:/^Incorporar/}).count(),1);
                assert.equal(await aviso.evaluate(el=>el.contains(document.activeElement)),false);
                await conservarAviso(abrir,aviso);
                await p.evaluate(async()=>{await cargarListado();});
                await incorporar.waitFor();
                await revisarDiferencia(aviso);
                assert.match(await aviso.innerText(),/Luis Soto/);
                assert.equal(await aviso.getByRole('button',{name:/^Incorporar/}).count(),1);
                assert.ok(await aviso.evaluate(el=>el.getBoundingClientRect().left>=0&&el.getBoundingClientRect().right<=innerWidth+1&&
                    [...el.querySelectorAll('.haku-libro-auto__cuerpo,.haku-libro-auto__acciones')].every(e=>e.scrollWidth<=e.clientWidth+1)));
                if(process.env.HAKU_BUBBLE_CAPTURAS)await aviso.screenshot({path:path.join(process.env.HAKU_BUBBLE_CAPTURAS,'burbuja-'+tema+'-'+width+'.png')});
                const panel=p.locator('#haku-memoria');
                // El círculo recupera la misma lista sin abrir el panel ni duplicar filas.
                const lista=await aviso.innerText();
                await cerrar.click();
                await abrir.click();
                await incorporar.waitFor();
                await revisarDiferencia(aviso);
                assert.equal(await aviso.innerText(),lista);
                assert.equal(await aviso.getAttribute('role'),'dialog');
                assert.equal(await previos.count(),0);
                await comprobarContinuidad(p,aviso,comprobar,incorporar);
                await revisarDiferencia(aviso);
                assert.deepEqual(await p.evaluate(()=>prueba.lotes),[]);
                await cerrar.click();
                await aviso.waitFor({state:'hidden'});

                // La selección por casillas sigue disponible en el asistente grande.
                await p.locator('#haiku-asistente-boton').click();
                await p.locator('.haku-memoria-acceso').click();
                await panel.getByText('Requieren revisión (1)').waitFor();
                assert.match(await panel.innerText(),/Libro 4.*Cloudbeds 5/);
                await panel.getByText('Listos para incorporar (3)').click();
                await panel.locator('.hm-lote input').check();
                assert.equal(await panel.locator('input:checked').count(),4);
                await panel.getByRole('button',{name:'Ver selección (3)'}).click();
                await aviso.getByRole('button',{name:'Incorporar (3)'}).waitFor();
                assert.doesNotMatch(await aviso.innerText(),/Amalia Robles|anteriores/);
                assert.equal(await aviso.locator('.haku-libro-auto__fuente-pdf').count(),0);
                await p.locator('#haiku-asistente-cerrar').click();
                await conservarAviso(abrir,aviso);
                await aviso.getByRole('button',{name:'Seguir con mi consulta'}).click();

                // El acceso manual usa las mismas filas y acciones que la burbuja automática.
                const mensajes=p.locator('#haiku-asistente-mensajes'),historial=await mensajes.textContent();
                await abrir.click();
                await incorporar.waitFor();
                assert.match(await aviso.locator('.haku-libro-auto__marca').innerText(),/Haku · Libro de Reserva/);
                assert.ok(await aviso.getByRole('button',{name:'Ver informe',exact:true}).isVisible());
                assert.equal(await panel.count(),0);
                await revisarDiferencia(aviso);
                await comprobarManual(p,aviso,tema,'pendientes');
                await comprobarContinuidad(p,aviso,comprobar,incorporar);
                await comprobarNovedadesPDF(p,aviso,comprobar,true);
                await cerrar.click();
                await aviso.waitFor({state:'hidden'});

                await abrir.click();
                // Volver a leer al retirar los dobles del informe y de la cancelación.
                await comprobar.click();
                await incorporar.waitFor();
                await p.evaluate(()=>{prueba.modo='revision';});
                await comprobar.click();
                await incorporar.waitFor({state:'hidden'});
                await revisarDiferencia(aviso);
                assert.doesNotMatch(await aviso.innerText(),/Sin pendientes|Ana Luna|Luis Soto|Simón Díaz/i);
                await comprobarManual(p,aviso,tema,'solo-revision');

                // Cerrar durante una lectura no permite que la respuesta vuelva a abrir la burbuja.
                await pausarLectura(p,comprobar);
                await cerrar.click();
                await aviso.waitFor({state:'hidden'});
                await p.evaluate(()=>{prueba.continuar();return new Promise(requestAnimationFrame);});
                assert.equal(await aviso.count(),0);

                await abrir.click();
                await revisarDiferencia(aviso);
                await p.evaluate(()=>{prueba.modo='vacio';});
                await comprobar.click();
                await aviso.getByText(/Sin pendientes/i).waitFor();
                assert.match(await aviso.innerText(),/copia/i);
                assert.doesNotMatch(await aviso.innerText(),/Amalia Robles/);
                const lecturas=await p.evaluate(()=>prueba.lecturas);
                await cerrar.click();
                await aviso.waitFor({state:'hidden'});
                await abrir.click();
                await aviso.getByText(/Sin pendientes/i).waitFor();
                assert.equal(await p.evaluate(()=>prueba.lecturas),lecturas);
                await comprobarManual(p,aviso,tema,'sin-pendientes');
                await comprobarNovedadesPDF(p,aviso,comprobar,false);

                // Ni una sincronización incompleta ni una desconexión representan un cero.
                await p.evaluate(()=>{prueba.modo='parcial';});
                await comprobar.click();
                await aviso.getByText(/Revisión parcial/).waitFor();
                assert.doesNotMatch(await aviso.innerText(),/Sin pendientes/i);
                await comprobarManual(p,aviso,tema,'parcial');

                await comprobarSalida(p,aviso,comprobar,tema);
                await p.context().setOffline(true);
                await p.waitForFunction(()=>!navigator.onLine);
                await aviso.getByText(/Sin conexión/i).waitFor();
                await cerrar.click();
                await abrir.click();
                await aviso.getByText(/Sin conexión/i).waitFor();
                assert.doesNotMatch(await aviso.innerText(),/Sin pendientes/i);
                await comprobarManual(p,aviso,tema,'sin-conexion');
                // El círculo grande conserva el chat y sus borradores.
                await p.locator('#haiku-asistente-boton').click();
                await aviso.waitFor({state:'hidden'});
                await abrir.waitFor({state:'hidden'});
                await p.locator('#haiku-asistente-texto').fill('Borrador de prueba');
                await p.locator('#haiku-asistente-cerrar').click();
                await abrir.click();
                await cerrar.click();
                assert.equal(await p.locator('#haiku-asistente-texto').inputValue(),'Borrador de prueba');
                assert.equal(await mensajes.textContent(),historial);
                assert.deepEqual(await p.evaluate(()=>prueba.lotes),[[1,2,3,4,10]]);
                if(width===1100&&tema==='oscuro'){
                    await cargar('haiku-asistente-lenguaje-v1');
                    await cargar('supabase-asistente-operaciones-v1');
                    await comprobarCierrePDF(p,abrir,aviso,comprobar);
                }
                assert.deepEqual(errores,[]);
                console.log('PASS burbuja',width,tema);
            }catch(e){console.error(errores,await p.locator('body').innerText());throw e;}
            await p.close();
        }
    }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
