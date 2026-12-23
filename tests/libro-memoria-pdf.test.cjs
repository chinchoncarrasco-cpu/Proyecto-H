'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const S=require('../js/haiku-libro-semantica-v1.js');
const ctx=require('../js/haiku-libro-contexto-v1.js');
const {ventanaActualizacion}=require('../js/haiku-libro-diferencias-v1.js');
const {sincronizar,consultarRevisiones}=require('../js/haiku-libro-memoria-cuenta-v1.js');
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
        async function leer(items=[],hoy='2030-12-23'){
            const res=await sincronizar(w,{libro,cuenta,items,hoy,ventana:ventanaActualizacion(hoy),vigente:()=>true});
            return res.integrar?.(items)??items;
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

async function conPreparacion(t,nota='1PERRO // 1CAMAADICIONAL'){
    const e=await entorno(t,filas=>Object.assign(filas[2],{
        titular:'Amalia Robles',texto_original:'Amalia Robles // 2ADL // 1 NOCHE // '+nota,
        analisis_titular:{estado:'identificado'},notas_importantes:[nota],adultos:2,ninos:null,
        noches:1,noches_texto_efectivas:1,mascotas:null,servicios:[],menciones_servicio:[],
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
