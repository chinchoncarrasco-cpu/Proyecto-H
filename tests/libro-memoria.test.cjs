// El historial local sobrevive al cambio de página. La sesión y la selección no.
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),vm=require('node:vm');
const fuente=fs.readFileSync(require.resolve('../js/supabase-asistente-libro-actualizacion-v1.js'),'utf8');
const diferencias=require('../js/haiku-libro-diferencias-v1.js');
const {instalar}=require('../js/haiku-libro-memoria-v1.js');

function alta(n,entrada='2026-12-30',salida='2027-01-01'){
    return {actual:{id:'r'+n,cabana:n,titular:'Persona '+n,fecha_checkin:entrada,fecha_checkout:salida}};
}
function entorno(){
    const s={version:'v1',generacion:1,hoy:'2026-12-22',lecturas:0,registro:{version:1,cambios:[]},
        cambios:{nuevas:[alta(1),alta(2)]},existentes:new Set(),escritos:[],ajuste:x=>x};
    const libro={memoriaPersistente:true,listo:async()=>{},
        estado:()=>({version:s.version,generacion:s.generacion,cargado:true}),
        leerCambiosDetectados:async({comprobarCopia}={})=>{
            if(comprobarCopia&&s.otraCopia)throw Error('Copia obsoleta');
            return structuredClone(s.registro);
        },
        guardarCambiosDetectados:async(n,p)=>{
            assert.deepEqual(structuredClone(p),s.registro);
            s.registro=structuredClone(n);
        }};
    s.abrir=()=>{
        const node={value:'',addEventListener(){}};
        const w={document:{getElementById:()=>node},addEventListener(){},
            haikuSesion:{auth:{id:'u'},usuario:{activo:true},roles:['administrador']},haikuTienePermiso:()=>true,
            haikuSupabase:{auth:{getUser:async()=>({data:{user:{id:'u'}}})}},
            HAIKU_LIBRO_RESERVA_V1:libro,
            HAIKU_LIBRO_DIFERENCIAS_V1:{...diferencias,hoyChile:()=>s.hoy,
                compararUltimasVersiones:async()=>{
                    s.lecturas++;
                    return {estado:'ok',libro_actual:{generacion:s.generacion},...s.cambios};
                }},
            HAIKU_LIBRO_CONTEXTO_V1:{
                actualizarDesdeLibro:async xs=>xs.map(x=>({...x,fuente_vigente:{estado:'verificada'}})),
                enriquecer:async xs=>xs},
            HAIKU_LIBRO_CONSULTAS:{
                revalidarCambiosDetectados:async xs=>{
                    const resueltos=[],items=[];
                    for(const x of xs){
                        if(s.existentes.has(x.actual.id))resueltos.push(x.id);
                        else items.push(s.ajuste({...x,accionable:true}));
                    }
                    return {items,resueltos,reservas:items.filter(x=>x.accionable).map(x=>x.actual),comparacion:[]};
                },
                prepararIncorporacion:async({reservas})=>({items:reservas.map(x=>({id:x.id,categoria:'nuevas',seleccionado:true}))}),
                confirmarIncorporacion:async({reservas})=>{
                    for(const r of reservas){s.escritos.push(r.id);s.existentes.add(r.id);}
                    return {resultado:{ok:true,reservas_creadas:reservas.length},detalle:{reservas}};
                }
            }};
        vm.runInNewContext(fuente,{window:w,structuredClone,console,setTimeout,clearTimeout});
        s.w=w;
        return w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1;
    };
    return s;
}
const cabanas=m=>Array.from(m.listos,x=>x.cabana);
test('F5, cinco días sin abrir, un informe externo y un cambio de versión conservan sólo lo pendiente',async()=>{
    const s=entorno();
    assert.deepEqual(cabanas(await s.abrir().obtenerMemoria()),[1,2]);
    assert.deepEqual(cabanas(await s.abrir().obtenerMemoria()),[1,2]);
    assert.equal(s.lecturas,1);
    s.hoy='2026-12-27';s.generacion++;s.version='v2';s.cambios={nuevas:[alta(3)]};
    s.existentes.add('r1');
    assert.deepEqual(cabanas(await s.abrir().obtenerMemoria()),[2,3]);
    s.existentes.add('r3');
    assert.deepEqual(cabanas(await s.abrir().obtenerMemoria()),[2]);
    assert.equal(s.lecturas,2);
    assert.deepEqual(s.registro.cambios.map(x=>x.actual.id),['r2']);
    assert.deepEqual(s.escritos,[]);
});
test('Se conserva el historial fuera de la ventana y no se insiste con estadías terminadas',async()=>{
    const s=entorno();
    s.cambios={nuevas:[alta(1,'2026-12-20','2026-12-21'),alta(2,'2026-12-20','2026-12-22'),alta(3,'2027-03-01','2027-03-02')]};
    const api=s.abrir();
    assert.deepEqual(cabanas(await api.obtenerMemoria()),[2]);
    assert.equal(s.registro.cambios.length,3);
    s.hoy='2027-01-02';
    assert.deepEqual(cabanas(await api.obtenerMemoria()),[3]);
});
test('La selección es explícita, única y acotada. Un doble clic confirma una sola vez',async()=>{
    const s=entorno(),api=s.abrir(),m=await api.obtenerMemoria(),k=m.listos[1].clave;
    assert.equal(m.seleccionar([]),null);
    assert.equal(m.seleccionar([k,'desconocida']),null);
    const aviso=m.seleccionar([k,k]);
    assert.deepEqual(Array.from(aviso.incorporacion.reservasListas),['r2']);
    assert.deepEqual(s.escritos,[]);
    await Promise.all([api.incorporarDesdeAviso(aviso),api.incorporarDesdeAviso(aviso)]);
    assert.deepEqual(s.escritos,['r2']);
    assert.deepEqual(cabanas(await api.obtenerMemoria()),[1]);
});
test('La diferencia de ocupación real se revisa y una fuente incompleta no habilita la selección',async()=>{
    const s=entorno();
    s.ajuste=x=>x.actual.cabana===1?{...x,alertaOcupacion:'Libro 4, Cloudbeds 5'}:{...x,fuente_vigente:{estado:'lectura_incompleta'}};
    const m=await s.abrir().obtenerMemoria();
    assert.equal(m.incompleto,true);assert.equal(m.listos.length,0);
    assert.equal(m.revisar.length,1);assert.match(m.revisar[0].detalle,/Libro 4, Cloudbeds 5/);
    assert.equal(m.seleccionar(['l0']),null);
    assert.equal(s.registro.cambios.length,2);
});
test('Un cambio de correo solo queda en el informe y un cambio mixto no se guarda desde la memoria',async()=>{
    const s=entorno();
    const correo={campo:'correo',antes:'',ahora:'valor'},nota={campo:'notas_importantes',antes:[],ahora:['Batas']};
    s.cambios={modificadas:[{...alta(1),cambios:[correo]},{...alta(2),cambios:[correo,nota]}]};
    const m=await s.abrir().obtenerMemoria();
    assert.equal(m.listos.length,0);assert.equal(m.revisar.length,1);
    assert.equal(m.revisar[0].cabana,2);
    assert.deepEqual(s.escritos,[]);
});
for(const causa of ['otra cuenta','otra versión','otra pestaña','ya resuelta','cambio de contenido']){
    test('Se detiene antes del envío con '+causa,async()=>{
        const s=entorno(),api=s.abrir(),m=await api.obtenerMemoria(),aviso=m.seleccionar(['l0','l1']);
        if(causa==='otra cuenta')s.w.haikuSesion.auth.id='otra';
        if(causa==='otra versión')s.version='v2';
        if(causa==='otra pestaña')s.otraCopia=true;
        if(causa==='ya resuelta')s.existentes.add('r1');
        if(causa==='cambio de contenido')s.ajuste=x=>({...x,vistaIncorporacion:{campos:[{etiqueta:'Nueva nota'}]}});
        await assert.rejects(api.incorporarDesdeAviso(aviso),/cambi|obsoleta/);
        assert.deepEqual(s.escritos,[]);
    });
}
test('Los permisos y el modo sin copia local bloquean la lectura',async()=>{
    const s=entorno(),api=s.abrir();
    s.w.haikuSesion.roles=['lector'];
    await assert.rejects(api.obtenerMemoria());
    s.w.haikuSesion.roles=['administrador'];s.w.HAIKU_LIBRO_RESERVA_V1.memoriaPersistente=false;
    await assert.rejects(api.obtenerMemoria());
    assert.equal(s.lecturas,0);
});

function panel(){
    const eventos=new EventTarget(),doc=new EventTarget(),reloj=new Map();
    const s={lecturas:0,estados:[],hoy:'2026-12-22'};
    const w=Object.assign(eventos,{
        document:Object.assign(doc,{getElementById:()=>null}),CustomEvent,navigator:{onLine:true},
        setTimeout:f=>{reloj.set(f,f);return f;},clearTimeout:id=>reloj.delete(id),
        haikuSesion:{auth:{id:'u'}},haikuSupabase:{auth:{onAuthStateChange:f=>s.auth=f}},
        HAIKU_LIBRO_DIFERENCIAS_V1:{hoyChile:()=>s.hoy},
        HAIKU_LIBRO_RESERVA_V1:{listo:async()=>{},estado:()=>({generacion:1,cargado:true})},
        HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1:{permisoMemoria:()=>true,obtenerMemoria:async()=>{
            s.lecturas++;if(s.espera)await s.espera;
            return {listos:[{}],revisar:[]};
        }},
        HAIKU_LIBRO_MEMORIA_VISTA_V1:{crear:acciones=>{
            s.acciones=acciones;
            return {estado:e=>s.estados.push(e.estado),mostrar:()=>s.estados.push('abierta')};
        }}
    });
    s.emitir=(nombre,detail)=>w.dispatchEvent(new CustomEvent(nombre,{detail}));
    const pasar=()=>new Promise(r=>setImmediate(r));
    s.avanzar=async()=>{
        await pasar();
        const fs=[...reloj.values()];reloj.clear();fs.forEach(f=>f());
        await pasar();
    };
    s.control=instalar(w);
    return s;
}
test('Agrupa los guardados y no abre la lista al recuperar la copia, volver al panel o recuperar la conexión',async()=>{
    const s=panel();
    s.emitir('haiku:auth-ready');
    s.emitir('haiku:libro-vista-actualizada',{cargado:true,restaurado:true});
    await s.avanzar();
    s.emitir('haiku:panel-estado',{abierto:true});
    await s.avanzar();
    assert.equal(s.lecturas,1);
    s.control.actualizar();s.control.actualizar();s.emitir('haiku:libro-incorporado');
    await s.avanzar();
    assert.equal(s.lecturas,2);
    s.emitir('offline');
    assert.equal(s.estados.at(-1),'error');
    s.emitir('online');await s.avanzar();
    assert.equal(s.lecturas,3);assert.equal(s.estados.includes('abierta'),false);
    await s.acciones.abrir();assert.equal(s.estados.at(-1),'abierta');
});
test('Una comprobación silenciosa del Libro y una salida de sesión no dejan casos visibles',async()=>{
    const s=panel();
    s.emitir('haiku:libro-vista-actualizada',{cargado:true,soloVerificacion:true});
    s.emitir('pageshow');await s.avanzar();
    assert.equal(s.lecturas,0);
    const pausa=Promise.withResolvers();
    s.espera=pausa.promise;
    s.emitir('haiku:libro-vista-actualizada',{cargado:true});
    await s.avanzar();
    s.auth('SIGNED_OUT');pausa.resolve();
    s.emitir('pageshow');await s.avanzar();
    assert.equal(s.lecturas,1);assert.equal(s.estados.at(-1),'oculto');
    assert.equal(s.estados.includes('listo'),false);
});
test('El panel recupera la memoria tras una verificación silenciosa sin esperar otra edición',async()=>{
    const s=panel();
    s.emitir('haiku:libro-vista-actualizada',{cargado:true,soloVerificacion:true});
    await s.avanzar();assert.equal(s.lecturas,0);
    s.emitir('haiku:panel-estado',{abierto:true});
    await s.avanzar();assert.equal(s.lecturas,1);assert.equal(s.estados.at(-1),'listo');
});
test('Si otra pestaña sustituyó la copia tampoco se ofrece una lista obsoleta',async()=>{
    const s=entorno(),api=s.abrir();
    await api.obtenerMemoria();s.otraCopia=true;
    await assert.rejects(api.obtenerMemoria(),/obsoleta/);
    assert.equal(s.registro.cambios.length,2);
});
test('Ver informe desde una selección conserva la comparación completa y respeta el cierre',async()=>{
    const s=entorno(),api=s.abrir();
    s.cambios={nuevas:[alta(1),alta(2)],generado_en:'2026-12-22T16:00:00.000Z'};
    const m=await api.obtenerMemoria(),aviso=m.seleccionar(['l0']);
    let completo=null;
    s.w.HAIKU_LIBRO_CONTEXTO_V1.fraseHistorial=()=>'';
    s.w.HAIKU_ASISTENTE_LIBRO_INCORPORACION_V1={adjuntar:(_,resultado)=>{completo=resultado;}};
    s.w.document.createElement=()=>({querySelector:()=>null,querySelectorAll:()=>[],appendChild(){},addEventListener(){}});
    s.w.document.getElementById().appendChild=()=>{};
    assert.equal(await aviso.verInformeCompleto(()=>false),false);
    assert.equal(completo,null);
    assert.equal(await aviso.verInformeCompleto(()=>true),true);
    assert.equal(completo.nuevas.length,2);
    assert.equal(aviso.nuevas.length,1);
    assert.deepEqual(s.escritos,[]);
});
