'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'), vm=require('node:vm');
const fuente=archivo=>fs.readFileSync(require.resolve('../js/'+archivo+'.js'),'utf8');

function entorno(antes={adultos:0,ninos:0,huespedes_total:3,mascotas:1}, tipo='alojamiento'){
    const modal={dataset:{reservaId:'res',numeroCabana:'8'},hidden:false};
    const nodos={'ficha-reserva-modal':modal,'ficha-reserva-ocupacion':{}};
    const filas=Array.from({length:5},(_,i)=>{
        const fila={style:{}};
        nodos['ficha-acompanante-'+(i+1)]={value:'',closest:()=>fila};
        return fila;
    });
    const cache={res:{estadiaId:'est',...antes}}, escrituras=[], avisos=[];
    const c={console:{info(){},warn(){}},addEventListener(){},setTimeout(){},haikuSesion:{},haikuTienePermiso:()=>true,
        catalogoCabanasReserva:{8:{capacidad:5}},
        document:{createElement:()=>({}),addEventListener(){},head:{appendChild(){}},querySelector:()=>null,getElementById:k=>nodos[k]},
        localStorage:{getItem:()=>JSON.stringify(cache),setItem:(_,v)=>Object.assign(cache,JSON.parse(v))},
        HAIKU_DIALOGOS:{aviso:m=>avisos.push(m),formulario:async config=>{c.config=config;return c.respuesta;},
            ocupacion:async actual=>{c.detalle=actual;return c.respuesta;}},
        haikuSupabase:{rpc:async(nombre,p)=>{
            escrituras.push({nombre,...p});
            if(c.fallo)return {error:{message:'Cambió la ocupación.'}};
            c.duranteGuardado?.();
            return {data:{estadia_id:p.p_estadia_id,reserva_id:p.p_reserva_id,estadias_actualizadas:1,
                adultos:p.p_adultos,ninos:p.p_ninos,huespedes_total:p.p_huespedes_total,mascotas:p.p_mascotas}};
        }}};
    c.window=c;
    vm.createContext(c);
    for(const nombre of ['supabase-ficha-v2','supabase-ficha-ocupacion-rapida-v1'])vm.runInContext(fuente(nombre),c);
    c.haikuMostrarOcupacionFichaV2(modal,{...antes,id:'est',tipo_estadia:tipo});
    return {c,nodos,modal,cache,filas,escrituras,avisos,texto:()=>nodos['ficha-reserva-ocupacion'].textContent,
        editar:async respuesta=>{c.respuesta=respuesta;await c.HAIKU_FICHA_OCUPACION_RAPIDA_V1.editar();}};
}

test('editar únicamente total y mascotas conserva las edades sin especificar y muestra los acompañantes',async()=>{
    const h=entorno();
    assert.match(h.texto(),/3 huéspedes · Sin desglose/);
    assert.deepEqual(h.filas.map(f=>f.style.display),['','','none','none','none']);
    await h.editar({huespedes_total:'4',adultos:'',ninos:'',mascotas:'2'});
    assert.deepEqual(JSON.parse(JSON.stringify(h.escrituras)),[{
        nombre:'haiku_actualizar_ocupacion_estadia_v1',p_reserva_id:'res',p_estadia_id:'est',
        p_antes:{adultos:0,ninos:0,huespedes_total:3,mascotas:1},
        p_adultos:null,p_ninos:null,p_huespedes_total:4,p_mascotas:2
    }]);
    assert.equal(h.cache.res.huespedes_total,4);assert.equal(h.cache.res.adultos,0);
    assert.match(h.texto(),/4 huéspedes/);assert.equal(h.filas[2].style.display,'');
    assert.equal(h.c.config.validar({adultos:'2',ninos:'1',huespedes_total:'4'}).campo,'huespedes_total');
    assert.equal(h.c.config.validar({adultos:'2',ninos:'',huespedes_total:'2'}).campo,'ninos');
    assert.equal(h.c.config.validar({adultos:'2',ninos:'0',huespedes_total:'2'}),null);
});

test('completar el desglose no duplica el total ni borra nombres registrados',async()=>{
    const h=entorno();h.nodos['ficha-acompanante-4'].value='Nombre conservado';
    await h.editar({huespedes_total:'3',adultos:'2',ninos:'1',mascotas:'0'});
    assert.equal(h.escrituras[0].p_huespedes_total,null);
    assert.deepEqual([h.cache.res.adultos,h.cache.res.ninos,h.cache.res.huespedes_total],[2,1,null]);
    assert.equal(h.filas[3].style.display,'');assert.match(h.texto(),/2 ADL · 1 NIÑ/);
    await h.editar(null);assert.equal(h.c.detalle.adultos,2);
    assert.equal(h.escrituras.length,1);
});

test('cifras incompatibles o fuera de capacidad y Full Day sin desglose no se envían',async()=>{
    const h=entorno();
    for(const v of [{adultos:'3',ninos:'1',huespedes_total:'3'}, {adultos:'',ninos:'',huespedes_total:'6'}])
        await h.editar({...v,mascotas:'0'});
    assert.equal(h.escrituras.length,0);
    for(const tipo of ['fullday','alojamiento']){
        const d=entorno({huespedes_total:null,adultos:2,ninos:0,mascotas:0},tipo);
        await d.editar({huespedes_total:'3',adultos:'',ninos:'',mascotas:'0'});
        assert.equal(d.escrituras.length,0);
    }
});

test('un rechazo o una respuesta tardía no altera otra ficha ni su caché',async()=>{
    for(const fallo of [true,false]){
        const h=entorno();h.c.fallo=fallo;
        h.c.duranteGuardado=()=>{h.modal.dataset.estadiaId='otra';};
        await h.editar({huespedes_total:'4',adultos:'',ninos:'',mascotas:'1'});
        assert.equal(h.cache.res.huespedes_total,3);assert.match(h.texto(),/3 huéspedes/);
        assert.equal(h.avisos.length,fallo?1:0);
    }
});

test('la edición completa conserva 0/0 cuando solo conoce el total y bloquea Full Day sin detalle',async()=>{
    const rpc=[];
    const c={document:{addEventListener(){},createElement:()=>({}),head:{appendChild(){}}},
        console:{info(){}},setTimeout(){},haikuSupabase:{rpc:async (_,p)=>{rpc.push(p);return {data:{}};}},
        HAIKU_FULLDAY_TARIFA_V1:{},haikuTienePermiso:()=>true,totalSinDesgloseEdicion:()=>3};
    c.window=c;
    vm.runInNewContext(fuente('supabase-edicion-pre').replace('    const estilo = document.createElement("style");','    window.guardar=guardarEdicionCompleta; return;'),c);
    const datos={cabana:8,titular:'Persona ficticia',llegada:'2027-02-05',salida:'2027-02-06',
        adultos:0,ninos:0,mascotas:0,tipoEstadia:'alojamiento'};
    await c.guardar('res',datos);
    assert.deepEqual([rpc[0].p_adultos,rpc[0].p_ninos],[0,0]);
    await assert.rejects(c.guardar('res',{...datos,tipoEstadia:'fullday',tarifaFullDay:120000}),/adultos/);
    await assert.rejects(c.guardar('res',{...datos,adultos:1}),/total/);
    await c.guardar('res',{...datos,adultos:2,ninos:1});
    assert.equal(rpc.length,2);assert.deepEqual([rpc[1].p_adultos,rpc[1].p_ninos],[2,1]);
});
