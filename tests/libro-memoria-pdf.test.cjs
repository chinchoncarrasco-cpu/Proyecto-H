'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const S=require('../js/haiku-libro-semantica-v1.js');
const ctx=require('../js/haiku-libro-contexto-v1.js');
const {ventanaActualizacion}=require('../js/haiku-libro-diferencias-v1.js');
const {sincronizar,consultarRevisiones}=require('../js/haiku-libro-memoria-cuenta-v1.js');
const A=require('../js/supabase-asistente-libro-actualizacion-v1.js');
const ahora=Date.parse('2030-12-23T17:00:00Z'), leido=ahora-60000;
const informe=(estado='coincide',emision=leido)=>({estado,leido:emision,pdf:true});
const item=actual=>({actual,tipo:'nueva',fuente_vigente:{estado:'verificada'}});
const bloqueadas=items=>items.filter(x=>x.alertaMemoria).map(x=>x.actual.cabana).sort();

async function entorno(t,preparar=()=>{}){
    t.mock.timers.enable({apis:['Date'],now:ahora});
    const filas=[1,2,3,4].map(cabana=>({
        id:'Dic30!B'+cabana,cabana,hoja:'Dic30',fecha_checkin:'2030-12-26',fecha_checkout:'2030-12-27',
        titular:cabana<3?'Prueba Grupo':'Prueba '+cabana,texto_original:'Prueba privada // 2 PAX',
        tipo_estadia:'alojamiento',fecha_ingreso_libro:'2030-12-21',geometria_inequivoca:true,huespedes_total:2,
        estado_confirmacion:'confirmada_por_color',estado_operativo:'sin_checkin',notas_importantes:[],
        ...(cabana<3?{huespedes_grupo:4,reparto_grupo:{cabanas:[1,2],clave:'grupo',conflicto:false}}:{})
    }));
    preparar(filas);
    const refs=[],recibos=[];
    function abrir(consultar=()=>null,cuenta='a'){
        const copia=structuredClone(filas);
        const libro={estado:()=>({generacion:1,version:'copia',cargado:true}),crearLectura:async()=>({
            listarHojas:()=>['Dic30'],estado:libro.estado,consultarHojas:async()=>[
                {hoja:'Dic30',cobertura:{geometria:true},reservas:structuredClone(copia)}]
        })};
        const w={haikuSesion:{auth:{id:cuenta}},crypto:webcrypto,HAIKU_LIBRO_RESERVA_V1:libro,HAIKU_LIBRO_SEMANTICA:S,
            HAIKU_LIBRO_CONTEXTO_V1:ctx,HAIKU_CLOUDBEDS_COTEJO_V1:{consultar},
            haikuSupabase:{rpc:async(nombre,{p_cuenta,p_enviar})=>{
                assert.equal(nombre,'haiku_libro_memoria_cuenta_v1');assert.equal(p_cuenta,cuenta);
                for(const x of p_enviar){
                    if(!x.pdf){refs.push(x);continue;}
                    recibos.push(x);
                    const previa=refs.find(y=>y.clave===x.clave&&y.huella===x.huella&&y.campos===128);
                    assert.ok(previa);
                    previa.pdf=x.pdf;
                }
                return {data:{referencias:structuredClone(refs),parcial:Boolean(w.parcial)}};
            }}};
        async function leer(items=[],hoy='2030-12-23',probarFicha=false){
            const res=await sincronizar(w,{libro,cuenta,items,hoy,ventana:ventanaActualizacion(hoy),vigente:()=>true});
            return res.integrar?.(items,probarFicha)??items;
        }
        const revisar=(xs=copia)=>consultarRevisiones(w,cuenta,xs.map(item));
        return {w,copia,leer,revisar};
    }
    await abrir().leer(filas.map(r=>({...item(r),alertaCloudbeds:true})));
    assert.equal(refs.length,4);
    return {abrir,refs,recibos,filas};
}

test('El mismo PDF se valida una vez y tras recargar o cambiar de equipo se conserva también la ausencia',async t=>{
    const {abrir,refs,recibos}=await entorno(t);
    const a=abrir(r=>informe(r.cabana===4?'sin_fila':'coincide'));
    assert.deepEqual(bloqueadas(await a.leer()),[4]);
    await a.leer();
    assert.equal(recibos.length,4);
    assert.doesNotMatch(JSON.stringify(recibos),/Prueba|PAX|Dic30|titular|Grupo|texto_original/);
    assert.deepEqual(Object.keys(recibos[0].pdf).sort(),['emitido','estado','prueba']);
    for(const equipo of [abrir(),abrir()]){
        const visibles=await equipo.leer();
        assert.deepEqual(bloqueadas(visibles),[4]);
        assert.match(visibles.find(x=>x.actual.cabana===4).alertaMemoria,/filtros/);
        assert.deepEqual([...await equipo.revisar()].map(([id])=>id),['Dic30!B4']);
    }
    assert.equal(refs.length,4);assert.equal(recibos.length,4);
    assert.equal((await abrir(undefined,'b').leer()).length,0);
});

test('Un PDF más reciente solo aclara la confirmación de la misma alta sin huéspedes y no transmite el total',async t=>{
    const {abrir,refs,recibos}=await entorno(t,filas=>Object.assign(filas[2],{huespedes_total:null,mascotas:2}));
    const alerta=refs[2];
    alerta.detalle={fuente:'pdf',confirmacion:['confirmada','pendiente']};
    alerta.detectado_en=new Date(leido-10000).toISOString();
    const local={...informe('revisar'),idReserva:'ejemplo',totalSugerido:2};
    const equipo=abrir(r=>r.cabana===3?local:null);
    const actual=equipo.copia[2];
    assert.equal((await equipo.revisar([actual])).size,0);
    assert.equal((await equipo.leer()).find(i=>i.actual.cabana===3).alertaMemoria,undefined);
    assert.equal((await abrir().revisar([actual])).size,1);
    assert.doesNotMatch(JSON.stringify(recibos),/totalSugerido|ejemplo/);
    for(const cambio of [{idReserva:null},{leido:leido-10000},{totalSugerido:null},{pdf:false}]){
        assert.equal((await abrir(()=>({...local,...cambio})).revisar([actual])).size,1);
    }
    assert.equal((await equipo.revisar([{...actual,texto_original:'Otra versión'}])).size,1);
    alerta.detalle.personas=[3,2];
    assert.equal((await equipo.revisar([actual])).size,1);
});

test('Cambiar una cabaña invalida la comprobación del grupo completo, sin alterar las independientes',async t=>{
    const {abrir}=await entorno(t);
    await abrir(()=>informe()).leer();
    for(const cambiar of [r=>r.huespedes_total=1,r=>r.notas_importantes.push('Batas'),
        r=>r.fecha_ingreso_libro='2030-12-22',r=>r.reparto_grupo.conflicto=true,r=>r.geometria_inequivoca=false]){
        const b=abrir();cambiar(b.copia[1]);
        assert.deepEqual(bloqueadas(await b.leer()),[1,2]);
        assert.equal((await b.revisar([b.copia[0]])).size,1);
    }
    const c=abrir();c.copia[2].texto_original+=' // cambio';
    assert.deepEqual(bloqueadas(await c.leer()),[3]);
});

test('Una alerta nueva, una revisión sin detalle y una comprobación parcial conservan sus bloqueos',async t=>{
    const {abrir,refs}=await entorno(t);
    await abrir(()=>informe()).leer();
    refs[1].detectado_en=new Date(ahora).toISOString();
    const {pdf,...r}=refs[2];refs.push({...r,campos:0});
    const b=abrir();
    assert.deepEqual(bloqueadas(await b.leer()),[1,2,3]);
    assert.deepEqual([...(await b.revisar()).keys()],['Dic30!B1','Dic30!B2','Dic30!B3']);
    b.w.parcial=true;
    assert.deepEqual(bloqueadas(await b.leer()),[1,2,3,4]);
    await assert.rejects(b.revisar(),/comprobar/);
});

test('La medianoche en Santiago y un informe posterior sin evidencia impiden revivir una coincidencia',async t=>{
    const {abrir,recibos}=await entorno(t);
    await abrir(()=>informe()).leer();
    await abrir(()=>informe('revisar',ahora)).leer();
    assert.deepEqual(bloqueadas(await abrir().leer()),[1,2,3,4]);
    assert.deepEqual(bloqueadas(await abrir(()=>informe()).leer()),[1,2,3,4]);
    assert.equal(recibos.length,8);
    t.mock.timers.tick(3000);
    await abrir(()=>informe('coincide',ahora+2000)).leer();
    assert.deepEqual(bloqueadas(await abrir().leer()),[]);
    t.mock.timers.tick(11*3600*1000);
    assert.deepEqual(bloqueadas(await abrir().leer([],'2030-12-24')),[1,2,3,4]);
    assert.equal((await abrir().revisar()).size,4);
});

test('Un PDF posterior con cobertura dispar retira la coincidencia de ambas cabañas del grupo',async t=>{
    const {abrir,recibos}=await entorno(t);
    await abrir(()=>informe()).leer();
    await abrir(r=>r.cabana>2?null:informe(r.cabana===1?'sin_fila':'revisar',ahora)).leer();
    assert.deepEqual(recibos.slice(4).map(x=>x.pdf.estado),['revisar','revisar']);
    assert.deepEqual(bloqueadas(await abrir().leer()),[1,2]);
    assert.equal((await abrir().revisar()).size,2);
});

async function conPreparacion(t,nota='1PERRO // 1CAMAADICIONAL',noches=1){
    const e=await entorno(t,filas=>Object.assign(filas[2],{
        titular:'Amalia Robles',texto_original:'Amalia Robles // 2ADL // '+noches+' NOCHE'+(noches===1?'':'S')+' // '+nota,
        analisis_titular:{estado:'identificado'},notas_importantes:[nota],adultos:2,ninos:null,
        fecha_checkout:'2030-12-'+(26+noches),noches,noches_texto_efectivas:noches,mascotas:null,servicios:[],menciones_servicio:[],
        pagos:[],pagos_sin_asociacion:[],advertencias:[],pagos_pendientes:[]
    }));
    // El lector anterior no distinguía estos preparativos. Su firma histórica
    // y las dos revisiones se generan antes de habilitar el reconocimiento.
    e.refs.push({...e.refs[2],campos:0});
    await e.abrir(()=>informe()).leer();
    Object.assign(e.filas[2],S.preparacionAlojamiento([nota]));
    return e;
}
test('El alta se reconstruye con la ficha actual sin borrar la revisión y se vuelve a comprobar al seleccionar',async t=>{
    const {abrir,refs}=await conPreparacion(t);
    const b=abrir();
    const candidato=(await b.leer()).find(x=>x.actual.cabana===3);
    assert.ok(candidato.altaDesdeFicha);
    assert.ok(candidato.alertaMemoria);
    assert.equal(candidato.accionable,false);
    const db={auth:{getSession:async()=>({data:{session:{user:{id:'a'}}}})},from:()=>({select(){return this},lte(){return this},gte(){return this},in(){return this},
        order(){return this},range:async()=>({data:[]})})};
    const Q=require('../js/haiku-libro-consultas-v1.js');
    const out=await Q.revalidarCambiosDetectados([candidato],db,{generacion:1});
    const lista=out.items[0];
    assert.ok(lista.altaSinCoincidencia&&lista.accionable);
    assert.equal(lista.actual.mascotas,1);
    assert.equal(lista.actual.camas_adicionales,1);
    assert.deepEqual(lista.actual.notas_importantes,['1PERRO // 1CAMAADICIONAL']);
    const seleccion=new Map([[lista.actual.id,lista.altaDesdeFicha]]);
    const alertas=()=>consultarRevisiones(b.w,'a',[lista],undefined,seleccion);
    assert.equal((await alertas()).size,0);
    assert.equal((await consultarRevisiones(b.w,'a',[lista])).size,1);
    assert.equal(refs.filter(x=>x.campos===0).length,1);
    delete refs[2].pdf;
    assert.equal((await alertas()).size,1);
    refs.length=0;
    assert.equal((await alertas()).size,1);
});
test('Si una preparación sigue bloqueada se explica el campo del historial local sin publicar el dato anterior',async t=>{
    const {abrir}=await conPreparacion(t);
    const b=abrir(),r=b.copia[2];
    const local={...item(r),tipo:'modificacion',id:'nota-local',anterior:{...r,notas_importantes:['Texto privado']},
        cambios:[{campo:'notas_importantes',antes:['Texto privado'],ahora:r.notas_importantes}]};
    const aviso=(await b.leer([local])).find(x=>x.actual.cabana===3);
    assert.equal(aviso.accionable,false);
    assert.match(aviso.alertaMemoria,/historial.*notas/);
    assert.doesNotMatch(aviso.alertaMemoria,/Texto privado/);
});
test('La señal de salida viaja separada de una marca antigua y se vuelve a bloquear ante una baja',async t=>{
    const {abrir,refs}=await entorno(t,filas=>Object.assign(filas[2],{
        fecha_checkin:'2030-12-20',fecha_checkout:'2030-12-22',estado_operativo:'checked_out'
    }));
    const base=refs[2];
    refs.splice(0,refs.length,{...base,campos:0},...([2,6].map(campos=>({...base,tipo:'cambio',campos}))));
    const b=abrir(),[aviso]=await b.leer();
    assert.ok(aviso.alertaMemoria&&aviso.salidaPorContrastar&&!aviso.accionable);
    const salida={...aviso,salidaLibro:'libro',accionable:true,cambios:[{campo:'estado_operativo',ahora:'checked_out'}]};
    const revisar=()=>consultarRevisiones(b.w,'a',[salida]);
    assert.equal((await revisar()).size,0);
    refs.push({...base,tipo:'retiro',campos:0});
    assert.equal((await revisar()).size,1);
    assert.ok(!(await b.leer())[0]?.salidaPorContrastar);
});
test('Otra operación en la misma ficha, un retiro o una lectura parcial impiden reconstruir un alta',async t=>{
    const {abrir,refs}=await conPreparacion(t);
    for(const cambio of [{servicios:[{}]},{advertencias:['duda']},{estado_operativo:'hospedada'},
        {noches_texto_efectivas:2},{analisis_titular:{estado:'ambiguo'}},{mascotas:2},{camas_adicionales:2}]){
        const b=abrir();
        Object.assign(b.copia[2],cambio);
        assert.ok(!(await b.leer()).some(i=>i.altaDesdeFicha));
    }
    const c=abrir();c.w.parcial=true;
    assert.ok(!(await c.leer()).some(i=>i.altaDesdeFicha));
    refs.push({...refs.at(-1),tipo:'retiro'});
    assert.ok(!(await abrir().leer()).some(i=>i.altaDesdeFicha));
});
test('Una nota sin interpretar conserva su revisión aunque los datos principales coincidan',async t=>{
    const {abrir}=await conPreparacion(t,'1PERRO // Preguntar por cambio de fecha');
    const reserva=(await abrir().leer()).find(x=>x.actual.cabana===3);
    assert.ok(reserva.alertaMemoria&&!reserva.altaDesdeFicha);
});

test('Una preparación ya presente en la ficha se propone una vez aunque este PC recuerde la nota añadida', async t=>{
    const {abrir,refs}=await conPreparacion(t);
    const db={auth:{getSession:async()=>({data:{session:{user:{id:'a'}}}})},from:()=>({select(){return this},lte(){return this},
        gte(){return this},in(){return this},order(){return this},range:async()=>({data:[]})})};
    const Q=require('../js/haiku-libro-consultas-v1.js');
    for(const tipo of ['nueva','modificacion']){
        const b=abrir(),r=b.copia[2],local={...item(r),tipo,id:'nota-local',
            anterior:tipo==='nueva'?null:{...r,notas_importantes:[]},
            cambios:[{campo:'notas_importantes',antes:[],ahora:r.notas_importantes}]};
        const original=structuredClone(local);
        const unida=(await b.leer([local])).find(x=>x.actual.cabana===3);
        assert.ok(unida.altaDesdeFicha);
        const out=await Q.revalidarCambiosDetectados([unida],db,{generacion:1,desdeBurbuja:true});
        const [alta]=out.items;
        assert.equal(out.items.length,1);
        assert.equal(alta.tipo,'nueva');
        assert.equal(alta.accionable,true);
        assert.equal(alta.actual.mascotas,1);
        assert.equal(alta.actual.camas_adicionales,1);
        assert.deepEqual(alta.actual.notas_importantes,r.notas_importantes);
        assert.deepEqual(local,original);
        const elegida=new Map([[r.id,alta.altaDesdeFicha]]);
        assert.equal((await consultarRevisiones(b.w,'a',[alta],undefined,elegida)).size,0);
        const pdf=refs[2].pdf;
        delete refs[2].pdf;
        assert.equal((await consultarRevisiones(b.w,'a',[alta],undefined,elegida)).size,1);
        refs[2].pdf=pdf;
    }
});

function extensionConNota(r,fusion=false,confirmada=false){
    const anterior={...r,fecha_checkout:'2030-12-28',noches:2,noches_texto_efectivas:2,
        notas_importantes:[],mascotas:null,texto_original:'Amalia Robles // 2ADL // 2 NOCHES'};
    if(confirmada)anterior.estado_confirmacion='pendiente_por_color';
    const campos=['fecha_checkout','noches','notas_importantes'];
    if(confirmada)campos.push('estado_confirmacion');
    const cambios=campos.map(campo=>({campo,antes:anterior[campo],ahora:r[campo]}));
    const previa=fusion?A.fusionarHistorialCambios(null,{nuevas:[{actual:anterior}]},1):null;
    const resultado={modificadas:[{anterior,actual:r,cambios}]};
    return {...A.fusionarHistorialCambios(previa,resultado,2).cambios[0],fuente_vigente:{estado:'verificada'}};
}
test('Un vínculo de Cloudbeds incompatible frena el alta reconstruida en esta sesión y en el siguiente equipo',async t=>{
    const {abrir,refs,recibos}=await conPreparacion(t,undefined,3);
    const motivo='El ID de Cloudbeds ya figura en otra reserva de Proyecto H.';
    const idReserva='987654321007';
    const b=abrir(r=>r.cabana===3?{...informe('conflicto',ahora),idReserva,identidadEnConflicto:true,motivo}:null);
    const local=extensionConNota(b.copia[2]);
    const caso=(await b.leer([local])).find(x=>x.actual.cabana===3);
    assert.equal(caso.alertaMemoria,motivo);
    assert.ok(!caso.altaDesdeFicha);
    assert.equal(refs[2].pdf.estado,'revisar');
    assert.ok(!JSON.stringify(recibos).includes(idReserva));
    assert.ok(!JSON.stringify(refs).includes(motivo));
    assert.ok(!(await abrir().leer()).find(x=>x.actual.cabana===3).altaDesdeFicha);
});

test('Si otra reserva recibió el mismo ID después de leer el PDF no se vuelve a proponer el alta',async t=>{
    const {abrir}=await conPreparacion(t,undefined,3);
    const b=abrir(),[r]=(await b.leer([extensionConNota(b.copia[2])])).filter(x=>x.actual.cabana===3);
    const Q=require('../js/haiku-libro-consultas-v1.js'),idReserva='987654321007';
    const previo=globalThis.HAIKU_CLOUDBEDS_COTEJO_V1;
    t.after(()=>{if(previo)globalThis.HAIKU_CLOUDBEDS_COTEJO_V1=previo;else delete globalThis.HAIKU_CLOUDBEDS_COTEJO_V1;});
    globalThis.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({...informe(),idReserva})};
    const otra={id:'otra',reserva_id:'distinta',fecha_ingreso:r.actual.fecha_checkin,fecha_salida:r.actual.fecha_checkout,
        cabanas:{numero:7},tipo_estadia:'alojamiento',estado_estadia:'confirmada',adultos:2,
        reservas:{id:'distinta',titular_nombre:'Otra persona',estado_reserva:'confirmada',cloudbeds_id:idReserva}};
    const db={auth:{getSession:async()=>({data:{session:{user:{id:'a'}}}})},from:tabla=>({select(){return this},lte(){return this},
        gte(){return this},in(){return this},order(){return this},range:async()=>({data:tabla==='reserva_estadias'?[otra]:[]})})};
    const revisar=()=>Q.revalidarCambiosDetectados([r],db,{generacion:1,desdeBurbuja:true});
    const out=await revisar();
    assert.ok(!out.items[0].accionable);
    assert.match(out.items[0].alertaCloudbeds,/ID de Cloudbeds/);
    assert.ok(!JSON.stringify(out).includes(idReserva));
    otra.reservas.cloudbeds_id=idReserva+'1';
    assert.ok((await revisar()).items[0].accionable);
});

test('La misma alta con salida extendida y nota añadida se arma una vez, sin escribir ni perder la ficha anterior',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3);
    const Q=require('../js/haiku-libro-consultas-v1.js');
    const estadias=[];
    const db={auth:{getSession:async()=>({data:{session:{user:{id:'a'}}}})},from:tabla=>({select(){return this},lte(){return this},
        gte(){return this},in(){return this},order(){return this},range:async()=>({data:tabla==='reserva_estadias'?estadias:[]})})};
    for(const fusion of [false,true])for(const confirmada of [false,true]){
        estadias.length=0;
        const b=abrir(),r=b.copia[2],local=extensionConNota(r,fusion,confirmada),original=structuredClone(local);
        const unida=(await b.leer([local])).find(x=>x.actual.cabana===3);
        assert.equal(unida.salidaAnteriorAlta,'2030-12-28');
        const revisar=()=>Q.revalidarCambiosDetectados([unida],db,{generacion:1,desdeBurbuja:true});
        const out=await revisar(),[alta]=out.items;
        assert.equal(out.items.length,1);
        assert.equal(alta.tipo,'nueva');
        assert.equal(alta.accionable,true);
        assert.equal(alta.actual.fecha_checkout,'2030-12-29');
        assert.equal(alta.actual.estado_confirmacion,'confirmada_por_color');
        assert.deepEqual(alta.cambios,[]);
        assert.equal(alta.actual.mascotas,1);
        assert.equal(alta.actual.camas_adicionales,1);
        assert.deepEqual(alta.actual.notas_importantes,r.notas_importantes);
        const elegida=new Map([[r.id,alta.altaDesdeFicha]]);
        assert.equal((await consultarRevisiones(b.w,'a',[alta],undefined,elegida)).size,0);
        const pdf=refs[2].pdf;
        delete refs[2].pdf;
        assert.equal((await consultarRevisiones(b.w,'a',[alta],undefined,elegida)).size,1);
        refs[2].pdf=pdf;
        const tardia=structuredClone(unida);
        tardia.cambios.push({campo:'observaciones_libro',antes:['Aviso por revisar'],ahora:[]});
        const alterada=await Q.revalidarCambiosDetectados([tardia],db,{generacion:1,desdeBurbuja:true});
        assert.ok(!alterada.items.some(x=>x.accionable));
        estadias.push({id:'antigua',reserva_id:'cancelada',fecha_ingreso:r.fecha_checkin,fecha_salida:'2030-12-28',
            cabanas:{numero:3},tipo_estadia:'alojamiento',estado_estadia:'cancelada',adultos:2,
            reservas:{id:'cancelada',titular_nombre:r.titular,estado_reserva:'cancelada'}});
        assert.ok(!(await revisar()).items.some(x=>x.accionable));
        assert.deepEqual(local,original);
    }
});
test('El historial identifica cada campo sin sugerir un traslado ni publicar texto libre',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicio=structuredClone(refs);
    for(const [campo,patron] of [['operador',/operador/],['estado_operativo',/estado de la estadía/],
        ['observaciones_libro',/observaciones/],['mascotas',/mascotas/],['otro',/sin identificar/]]){
        refs.splice(0,refs.length,...structuredClone(inicio));
        const b=abrir(),local=extensionConNota(b.copia[2],false,true);
        local.cambios.push({campo,antes:['Privado'],ahora:['Privado']});
        const caso=(await b.leer([local])).find(x=>x.actual.cabana===3);
        assert.ok(caso.alertaMemoria&&!caso.altaDesdeFicha&&!caso.accionable);
        assert.match(caso.alertaMemoria,/28\/12\/2030 al 29\/12\/2030/);
        assert.match(caso.alertaMemoria,/confirmación/);
        assert.match(caso.alertaMemoria,patron);
        assert.doesNotMatch(caso.alertaMemoria,/cabaña|Privado/);
    }
    const b=abrir(),local=extensionConNota(b.copia[2]);
    local.cambios.shift();
    const caso=(await b.leer([local])).find(x=>x.actual.cabana===3);
    assert.ok(!caso.altaDesdeFicha);
    assert.match(caso.alertaMemoria,/2 a 3 noches/);
    assert.doesNotMatch(caso.alertaMemoria,/cabaña|salida cambió/);
});
test('La extensión y la nota no absorben una confirmación dudosa, duplicada o de otra versión',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicio=structuredClone(refs);
    for(const mutar of [x=>x.cambios[3].antes='no_determinado',x=>x.cambios[3].ahora='pendiente_por_color',
        x=>x.cambios.push(x.cambios[3]),x=>x.anterior.estado_confirmacion='confirmada_por_color',
        x=>x.cambios.push({campo:'titular'}),x=>x.anterior.texto_original+=' // Aviso anterior']){
        refs.splice(0,refs.length,...structuredClone(inicio));
        const b=abrir(),local=extensionConNota(b.copia[2],false,true);
        mutar(local);
        const caso=(await b.leer([local])).find(x=>x.actual.cabana===3);
        assert.ok(caso.alertaMemoria&&!caso.altaDesdeFicha&&!caso.accionable);
    }
});
test('Al fusionar un alta se conserva el control de la observación anterior sin copiarla en el aviso',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicio=structuredClone(refs);
    for(const confirmada of [false,true])for(const variante of ['retirada','antigua','releida']){
        refs.splice(0,refs.length,...structuredClone(inicio));
        const b=abrir(),cambio=extensionConNota(b.copia[2],false,confirmada);
        if(variante==='retirada')cambio.anterior.texto_original+=' // Observación privada';
        const previa=A.fusionarHistorialCambios(null,{nuevas:[{actual:cambio.anterior}]},1);
        const [fusion]=A.fusionarHistorialCambios(previa,{modificadas:[cambio]},2).cambios;
        assert.equal(fusion.ampliacionComprobada,variante!=='retirada');
        if(variante==='antigua')delete fusion.ampliacionComprobada;
        fusion.fuente_vigente={estado:'verificada',actualizada:variante==='releida'};
        const caso=(await b.leer([fusion])).find(x=>x.actual.cabana===3);
        assert.ok(!caso.altaDesdeFicha&&!caso.accionable&&caso.alertaMemoria);
        assert.doesNotMatch(JSON.stringify(caso),/Observación privada/);
    }
});
test('Una ampliación antigua solo se recupera con la fila previa completa o se ofrece a revisión explícita',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicio=structuredClone(refs);
    for(const modo of ['anterior','repetida','sinCopia','otraGlosa','otraPersona','rechazada','parcial','idsRepetidos','error']){
        refs.splice(0,refs.length,...structuredClone(inicio));
        const b=abrir(),r=b.copia[2],local=extensionConNota(r,true,true);
        delete local.ampliacionComprobada;
        if(modo==='rechazada')local.ampliacionComprobada=false;
        if(modo==='idsRepetidos')local.ids_detectados[1]=local.ids_detectados[0];
        const anterior=extensionConNota(r,false,true).anterior;
        if(modo==='otraGlosa')anterior.texto_original+=' // Nota privada';
        if(modo==='otraPersona')anterior.titular='Nombre distinto';
        b.w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1=A;
        b.w.HAIKU_LIBRO_RESERVA_V1.consultarHoja=async(hoja,version,tipo)=>{
            assert.equal(hoja,r.hoja);assert.equal(version,'anterior');assert.equal(tipo,'semantica');
            if(modo==='sinCopia')throw Error('Todavía no hay un Libro anterior.');
            if(modo==='error')throw Error('Error de lectura');
            return {hoja,cobertura:{geometria:modo!=='parcial'},reservas:[modo==='repetida'?r:anterior]};
        };
        const original=structuredClone(local);
        const consulta=async probar=>(await b.leer([local],undefined,probar)).find(x=>x.actual.id===r.id);
        const informe=await consulta(false),burbuja=await consulta(true);
        assert.equal(Boolean(informe.altaDesdeFicha),modo==='anterior',modo);
        assert.equal(Boolean(burbuja.altaDesdeFicha),['anterior','repetida','sinCopia'].includes(modo),modo);
        assert.equal(Boolean(burbuja.fichaActualOpcional),['repetida','sinCopia'].includes(modo),modo);
        assert.equal(burbuja.accionable,false);
        assert.deepEqual(local,original);
        assert.doesNotMatch(JSON.stringify(burbuja),/Nota privada/);
    }
});
function ampliacionConPreparacionPrevia(r,notas){
    const cambio=extensionConNota(r,false,true);
    const anterior=cambio.anterior;
    anterior.texto_original+=' // '+notas.join(' // ');
    anterior.notas_importantes=notas;
    cambio.cambios.find(c=>c.campo==='notas_importantes').antes=notas;
    const primera=A.fusionarHistorialCambios(null,{nuevas:[{actual:anterior}]},1);
    const [local]=A.fusionarHistorialCambios(primera,{modificadas:[cambio]},2).cambios;
    // Las versiones antiguas conservaban los ids y las notas, sin este control.
    delete local.ampliacionComprobada;
    local.fuente_vigente={estado:'verificada'};
    return {local,anterior};
}
test('Una preparación que sigue íntegra tras ampliar la estadía solo se ofrece por elección explícita y con PDF vigente',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicial=structuredClone(refs);
    const Q=require('../js/haiku-libro-consultas-v1.js');
    const db={auth:{getSession:async()=>({data:{session:{user:{id:'a'}}}})},from:()=>({select(){return this},lte(){return this},
        gte(){return this},in(){return this},order(){return this},range:async()=>({data:[]})})};
    for(const notas of [['1PERRO'],['1CAMAADICIONAL'],['1PERRO','1CAMAADICIONAL'],['1 cama adicional // 1 perro']]){
        refs.splice(0,refs.length,...structuredClone(inicial));
        const b=abrir(),r=b.copia[2],{local,anterior}=ampliacionConPreparacionPrevia(r,notas);
        const intacto=structuredClone(local);
        b.w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1=A;
        b.w.HAIKU_LIBRO_RESERVA_V1.consultarHoja=async()=>({cobertura:{geometria:true},reservas:[anterior]});
        const leer=async probar=>(await b.leer([local],undefined,probar)).find(x=>x.actual.id===r.id);
        const informe=await leer(false),opcion=await leer(true);
        assert.ok(!informe.altaDesdeFicha&&!informe.accionable);
        assert.ok(opcion.fichaActualOpcional&&opcion.conservaNotasPrevias&&!opcion.accionable);
        assert.equal(opcion.salidaAnteriorAlta,anterior.fecha_checkout);
        const {items}=await Q.revalidarCambiosDetectados([opcion],db,{generacion:1,desdeBurbuja:true});
        assert.equal(items.length,1);
        assert.ok(items[0].fichaActualOpcional&&items[0].accionable);
        assert.deepEqual(items[0].actual.notas_importantes,r.notas_importantes);
        assert.equal(items[0].actual.mascotas,1);
        assert.equal(items[0].actual.camas_adicionales,1);
        delete refs[2].pdf;
        const sinPDF=await leer(true);
        assert.ok(!sinPDF.fichaActualOpcional&&!sinPDF.altaDesdeFicha&&!sinPDF.accionable);
        assert.deepEqual(local,intacto);
    }
});
test('No se ofrece la ampliación si cambió una cantidad, falta otra indicación o se retiró texto de la nota',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicial=structuredClone(refs);
    for(const notas of [['2PERROS'],['1 perro // 2 camas adicionales'],['1PERRO','2PERROS'],
        ['1PERRO // Texto privado'],['Texto privado'],['Sin 1 perro'],['1 cama adicional?']]){
        refs.splice(0,refs.length,...structuredClone(inicial));
        const b=abrir(),r=b.copia[2],{local}=ampliacionConPreparacionPrevia(r,notas);
        b.w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1=A;
        b.w.HAIKU_LIBRO_RESERVA_V1.consultarHoja=async()=>({cobertura:{geometria:true},reservas:[r]});
        const caso=(await b.leer([local],undefined,true)).find(x=>x.actual.id===r.id);
        assert.ok(caso.alertaMemoria&&!caso.altaDesdeFicha&&!caso.fichaActualOpcional&&!caso.accionable);
        assert.doesNotMatch(caso.alertaMemoria,/Texto privado/);
    }
    assert.equal(S.conservaPreparacion(['1PERRO','1CAMAADICIONAL'],['1PERRO']),false);
});
test('Un alta ampliada con el id anterior del perro se puede elegir sin cambiar el historial ni incorporarse sola',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicio=structuredClone(refs);
    for(const modo of ['repetida','sinCopia','incompatible','otraNota','otrosHuespedes','servicio','advertencia','incompleta']){
        refs.splice(0,refs.length,...structuredClone(inicio));
        const b=abrir(),r=b.copia[2],local=extensionConNota(r,true,true);
        delete local.ampliacionComprobada;
        const actual={...r,mascotas_por_perro:undefined};
        const [intermedia]=A.extraerCambiosDetectados({nuevas:[{actual,cambios:local.cambios}]});
        assert.notEqual(intermedia.id,local.id);
        local.id=modo==='incompatible'?'cambio:incompatible':intermedia.id;
        const intacta=structuredClone(local),anterior=structuredClone(r);
        if(modo==='otraNota')anterior.notas_importantes=['Información privada'];
        if(modo==='otrosHuespedes')anterior.adultos=3;
        if(modo==='servicio')anterior.servicios=[{nombre:'Prueba'}];
        if(modo==='advertencia')anterior.advertencias=['Información privada'];
        b.w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1=A;
        b.w.HAIKU_LIBRO_RESERVA_V1.consultarHoja=async()=>{
            if(modo==='sinCopia')throw Error('Todavía no hay un Libro anterior.');
            return {cobertura:{geometria:modo!=='incompleta'},reservas:[anterior]};
        };
        const leer=async probar=>(await b.leer([local],undefined,probar)).find(x=>x.actual.id===r.id);
        const informe=await leer(false),opcion=await leer(true);
        assert.ok(!informe.altaDesdeFicha&&!informe.accionable);
        assert.equal(opcion.id,local.id);
        assert.equal(opcion.accionable,false);
        const elegible=['repetida','sinCopia'].includes(modo);
        assert.equal(Boolean(opcion.fichaActualOpcional),elegible,modo);
        assert.equal(Boolean(opcion.altaDesdeFicha),elegible,modo);
        if(elegible){
            assert.equal(opcion.salidaAnteriorAlta,'2030-12-28');
            assert.equal(opcion.actual.mascotas,1);
            assert.equal(opcion.actual.camas_adicionales,1);
        }else{
            assert.match(opcion.alertaMemoria,modo==='incompatible'?/vincular/:modo==='incompleta'?/leer completa/:/diferencias adicionales/);
            assert.doesNotMatch(opcion.alertaMemoria,/privada/i);
        }
        assert.deepEqual(local,intacta);
    }
});
test('La ficha de una ampliación admite cortes equivalentes de Excel, sin ignorar colores de notas, pagos ni cambios de reserva',async t=>{
    const {filas}=await conPreparacion(t,undefined,3),r=filas[2];
    altasEntreLectores(r);
    r.formato.fondo='B4A7D6';
    const copia=structuredClone(r);
    const [texto,nota]=copia.formato.fragmentos;
    copia.formato.fondo='D9D2E9';
    copia.formato.fragmentos=[texto,{...nota,texto:nota.texto.slice(0,6)},{...nota,texto:nota.texto.slice(6)}];
    assert.equal(ctx.mismaFichaDeAlta(copia,r),true);
    for(const modificar of [x=>x.formato.fondo='D5A6BD',x=>x.formato.fragmentos[2].color='000000',
        x=>x.formato.fragmentos[1].texto+='x',x=>x.formato.notas=[],x=>x.notas_importantes=[],
        x=>x.pagos_pendientes=['Pendiente'],x=>x.pagos=[{monto:1}],x=>x.estado_confirmacion='pendiente_por_color',
        x=>x.titular='Otra persona',x=>x.operador='Otro',x=>x.cabana=1,x=>x.adultos=3]){
        const otra=structuredClone(copia);
        modificar(otra);
        assert.equal(ctx.mismaFichaDeAlta(otra,r),false,String(modificar));
    }
});
test('Al releer un alta anterior al lector de personas solo se ofrece la ficha si ambas lecturas identifican al mismo titular y ocupación',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicio=structuredClone(refs);
    const analisis=(texto,titularAlInicio)=>{
        const {candidatos,...datos}=S.analizarTitular(texto,true,true,{titularAlInicio});
        assert.equal(candidatos.length,1);
        return datos;
    };
    const canon=require('../js/haiku-libro-pagos-canon-v1.js');
    const lenguaje=require('../js/haiku-libro-lenguaje-natural-v1.js').crearSemantica(S,canon);
    const original={tipo_movimiento:'alojamiento',pago_recibido:null,estado_pago:'por_confirmar',monto:3,
        codigo_autorizacion:'PRUEBA1',moneda:'CLP',medio_pago:'webpay',cabana:3,titular:'Amalia Robles',
        fecha_comprobante:'2030-12-22',fecha_bloque:'2030-12-26',texto_original:'WebPay por confirmar',
        evidencia_financiera:{sector:'pagos',columnas_ocupadas:{fecha:true,detalle:true,concepto:true,monto:true}}};
    for(const [modo,razon] of [['historica'],['comprobante'],['conAnterior'],['personas',/ocupación/],
        ['ambiguo',/titular/],['ninos',/ocupación/],['declarada',/ocupación/],['cambioNota',/notas de preparación/],
        ['importe',/comprobantes/],['autorizacion',/comprobantes/],['retirada',/comprobantes/],
        ['contacto',/contacto/],['otroTexto',/texto de la celda/]]){
        refs.splice(0,refs.length,...structuredClone(inicio));
        const b=abrir(),r=b.copia[2],libro=b.w.HAIKU_LIBRO_RESERVA_V1;
        r.analisis_titular=analisis(r.texto_original,true);
        Object.assign(r,S.leerOcupacion(r.texto_original));
        r.pagos=lenguaje.corregirResultado(canon.corregirResultado({pagos:[original]})).pagos;
        const local=extensionConNota(r,true,true),previa=local.actual;
        delete local.ampliacionComprobada;
        previa.analisis_titular=analisis(r.texto_original,false);
        for(const k of ['huespedes_total','huespedes_grupo','ocupacion_contradictoria'])delete previa[k];
        if(modo==='personas')previa.adultos=3;
        if(modo==='ninos')previa.ninos=1;
        if(modo==='declarada')previa.huespedes_total=4;
        if(modo==='ambiguo')previa.analisis_titular.estado='ambiguo';
        if(modo==='cambioNota')previa.notas_importantes=['Texto privado'];
        if(modo==='comprobante'||modo==='importe'||modo==='autorizacion')previa.pagos=[structuredClone(original)];
        if(modo==='importe')previa.pagos[0].monto++;
        if(modo==='autorizacion')previa.pagos[0].codigo_autorizacion='Otro';
        if(modo==='retirada')previa.pagos=[];
        if(modo==='contacto')previa.correo='privado@example.invalid';
        if(modo==='otroTexto')previa.texto_original+=' // Texto privado';
        const intacta=structuredClone(local);
        const anterior=modo==='conAnterior'?extensionConNota(r,false,true).anterior:r;
        libro.consultarHoja=async()=>({cobertura:{geometria:true},reservas:[anterior]});
        b.w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1=A;
        const vigentes=await ctx.actualizarDesdeLibro([local],libro);
        const leer=async opcion=>(await b.leer(vigentes,undefined,opcion)).find(x=>x.actual.id===r.id);
        const informe=await leer(false),burbuja=await leer(true);
        assert.ok(!informe.altaDesdeFicha&&!informe.accionable,modo);
        assert.equal(Boolean(burbuja.fichaActualOpcional),!razon,modo);
        assert.equal(Boolean(burbuja.altaDesdeFicha),!razon,modo);
        assert.equal(burbuja.accionable,false);
        if(razon)assert.match(burbuja.alertaMemoria,razon,modo);
        else assert.deepEqual(burbuja.actual,r);
        assert.doesNotMatch(burbuja.alertaMemoria,/privado|PRUEBA1|WebPay/i);
        assert.deepEqual(local,intacta);
    }
});
test('Una extensión no absorbe una retirada, una glosa, otro campo, otro titular ni noches incoherentes',async t=>{
    const {abrir,refs}=await conPreparacion(t,undefined,3),inicio=structuredClone(refs);
    for(const mutar of [x=>x.anterior.titular='Otra persona',x=>x.anterior.texto_original+=' // Entregar batas',
        x=>x.cambios[1].antes=1,x=>x.cambios[2].antes=['Consultar hora'],x=>x.cambios[2].ahora=[],
        x=>x.cambios.push({campo:'servicios',antes:[],ahora:[]}),x=>x.cambios.splice(1,1),
        x=>x.cambios[0].antes='2030-12-30',x=>x.requiereConfirmarEstadia=true]){
        refs.splice(0,refs.length,...structuredClone(inicio));
        const b=abrir(),local=extensionConNota(b.copia[2]);
        mutar(local);
        const unida=(await b.leer([local])).find(x=>x.actual.cabana===3);
        assert.ok(!unida.altaDesdeFicha&&unida.alertaMemoria,String(mutar));
        if(local.cambios.length===3&&local.cambios[0].antes==='2030-12-28')
            assert.match(unida.alertaMemoria,/28\/12\/2030 al 29\/12\/2030/);
    }
});

test('La relectura de preparación no absorbe notas retiradas, otro titular, servicios ni cambios de salida',async t=>{
    const {abrir,refs}=await conPreparacion(t);
    const inicial=structuredClone(refs);
    for(const mutar of [i=>i.cambios[0].antes.push('Aviso previo'),i=>i.anterior.titular='Otra persona',
        i=>i.cambios.push({campo:'fecha_checkout',antes:'2030-12-26',ahora:i.actual.fecha_checkout}),
        i=>i.cambios.push({campo:'servicios',antes:[],ahora:[]}),i=>i.alertaServicio='Pendiente',
        i=>i.requiereConfirmarEstadia=true,i=>i.cambios[0].ahora=['otra nota']]){
        refs.splice(0,refs.length,...structuredClone(inicial));
        const b=abrir(),r=b.copia[2],local={...item(r),tipo:'modificacion',id:'nota-local',
            anterior:{...r,notas_importantes:[]},cambios:[{campo:'notas_importantes',antes:[],ahora:r.notas_importantes}]};
        mutar(local);
        const unida=(await b.leer([local])).find(x=>x.actual.cabana===3);
        assert.ok(!unida.altaDesdeFicha&&unida.alertaMemoria,String(mutar));
    }
});

function altasEntreLectores(r){
    const [nota]=r.notas_importantes;
    r.formato={notas:[nota],fragmentos:[
        {texto:r.texto_original.slice(0,-nota.length),color:'000000'},{texto:nota,color:'FF0000'}]};
    const anterior={...r,mascotas:null};
    delete anterior.mascotas_por_perro;
    delete anterior.camas_adicionales;
    const alta=actual=>A.extraerCambiosDetectados({nuevas:[{actual}]},1)[0];
    // El lector intermedio firmó el 1 como una cantidad explícita.
    const intermedia=alta({...r,mascotas_por_perro:undefined});
    intermedia.actual=structuredClone(r);
    return [alta(anterior),intermedia];
}
test('La misma alta no se registra de nuevo al reconocer el perro, venga de cualquiera de los dos lectores',async t=>{
    const {filas}=await conPreparacion(t),r=filas[2];
    const [antes,intermedia]=altasEntreLectores(r);
    assert.notEqual(antes.id,intermedia.id);
    const aviso={nuevas:[{actual:r}]};
    assert.equal(A.extraerCambiosDetectados(aviso)[0].id,antes.id);
    for(const previa of [antes,intermedia]){
        assert.deepEqual(A.fusionarHistorialCambios({cambios:[previa]},aviso,2).cambios,[previa]);
    }
    for(const cambio of [{mascotas:2},{mascotas:1,mascotas_por_perro:false},{texto_original:r.texto_original+' // Otra nota'},
        {fecha_checkout:'2030-12-28'},{adultos:3},{titular:'Otra persona'}]){
        const distinta={nuevas:[{actual:{...r,...cambio}}]};
        assert.equal(A.fusionarHistorialCambios({cambios:[antes]},distinta,2).cambios.length,2);
    }
    for(const grupo of [{reparto_grupo:{clave:'grupo'}},{huespedes_grupo:4},{tramos_mensuales:[{hoja:'Dic30'}]}]){
        assert.equal(A.extraerCambiosDetectados({nuevas:[{actual:{...r,...grupo}}]})[0].id,intermedia.id);
    }
});
test('Dos altas puras de la misma celda conservan sus dos identificadores y los controles de la cuenta',async t=>{
    const {abrir,filas,refs}=await conPreparacion(t);
    const originales=altasEntreLectores(filas[2]),intactas=structuredClone(originales);
    const b=abrir(),libro=b.w.HAIKU_LIBRO_RESERVA_V1;
    for(const registros of [originales,originales.slice().reverse()]){
        const vigentes=await ctx.actualizarDesdeLibro(registros,libro);
        assert.equal(vigentes.length,1);
        assert.deepEqual(vigentes[0].ids_origen,registros.map(x=>x.id));
        assert.deepEqual(vigentes[0].actual,filas[2]);
        assert.equal(vigentes[0].accionable,undefined);
        const alta=(await b.leer(vigentes)).find(x=>x.actual.cabana===3);
        assert.ok(alta.altaDesdeFicha&&alta.alertaMemoria);
        assert.equal(alta.accionable,false);
        const db={auth:{getSession:async()=>({data:{session:{user:{id:'a'}}}})},from:()=>({select(){return this},lte(){return this},
            gte(){return this},in(){return this},order(){return this},range:async()=>({data:[]})})};
        const Q=require('../js/haiku-libro-consultas-v1.js');
        const out=await Q.revalidarCambiosDetectados([alta],db,{generacion:1,desdeBurbuja:true});
        assert.equal(out.items.length,1);
        assert.equal(out.items[0].accionable,true);
        assert.deepEqual(out.items[0].ids_origen,vigentes[0].ids_origen);
    }
    delete refs[2].pdf;
    const sinPDF=(await b.leer(await ctx.actualizarDesdeLibro(originales,libro))).find(x=>x.actual.cabana===3);
    assert.ok(sinPDF.alertaMemoria&&!sinPDF.altaDesdeFicha);
    assert.deepEqual(originales,intactas);
});
test('Al resolver una doble alta se retiran ambos avisos originales y se conserva el resto del historial',async t=>{
    const {abrir,filas}=await conPreparacion(t);
    const originales=altasEntreLectores(filas[2]),libro=abrir().w.HAIKU_LIBRO_RESERVA_V1;
    const ajena={...originales[0],id:'otra',actual:filas[3]};
    let guardado;
    const cache=A.crearCachePendientes({memoria:true,generacion:()=>1,
        leer:async()=>({cambios:[...originales,ajena]}),guardar:async r=>{guardado=r;},
        contexto:{actualizarDesdeLibro:xs=>ctx.actualizarDesdeLibro(xs,libro),enriquecer:async xs=>xs},
        revalidarCambios:async xs=>({items:[],resueltos:[xs[0].id]})});
    const out=await cache.obtener({libro_actual:{generacion:1},hoy:'2030-12-23'});
    assert.deepEqual(out.resueltos,originales.map(x=>x.id));
    assert.deepEqual(guardado.cambios,[ajena]);
});
test('El refresco no agrupa altas distintas, grupos, avisos con alertas ni fichas sin evidencia completa',async t=>{
    const {abrir,filas}=await conPreparacion(t);
    const originales=altasEntreLectores(filas[2]);
    for(const mutar of [
        xs=>xs[0].actual.fecha_checkout='2030-12-28', xs=>xs[0].actual.adultos=3,
        xs=>xs[0].actual.notas_importantes=[],xs=>xs[0].actual.mascotas=0,
        xs=>xs[0].actual.formato.fragmentos[1].color='000000',xs=>xs[1].actual.camas_adicionales=2,
        xs=>xs[1].alertaMemoria='Revisar',xs=>xs[0].requiereInformeCompleto=true,
        xs=>xs[1].cambios.push({campo:'fecha_checkout'}),xs=>xs[0].anterior=structuredClone(xs[0].actual),
        xs=>xs[0].ids_detectados=['otra'],xs=>xs[1].actual=structuredClone(xs[0].actual),
        xs=>xs.push({...xs[1],id:'tercera'}),(_,r)=>r.adultos=3,
        (xs,r)=>{for(const f of [xs[0].actual,xs[1].actual,r])f.reparto_grupo={clave:'grupo',cabanas:[3,4]};}
    ]){
        const b=abrir(),xs=structuredClone(originales);
        mutar(xs,b.copia[2]);
        const salida=await ctx.actualizarDesdeLibro(xs,b.w.HAIKU_LIBRO_RESERVA_V1);
        assert.equal(salida.length,xs.length,String(mutar));
    }
});
