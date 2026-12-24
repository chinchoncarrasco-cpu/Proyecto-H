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
test('La ficha actual se elige en la burbuja y puede retirarse antes de incorporar el lote',async()=>{
    const s=entorno(),api=s.abrir();
    s.w.HAIKU_LIBRO_SEMANTICA={totalPersonas:r=>r.adultos};
    const elegir=async()=>api.obtenerMemoria();
    s.w.HAIKU_LIBRO_MEMORIA_CUENTA_V1={
        sincronizar:async()=>({estado:'cuenta',integrar:(xs,probar)=>xs.map(x=>x.actual.cabana!==2?x:{
            ...x,fichaActualOpcional:probar,altaDesdeFicha:'prueba',salidaAnteriorAlta:'2026-12-31',
            actual:{...x.actual,adultos:2,noches:2,mascotas:1,camas_adicionales:1}})}),
        consultarRevisiones:async()=>new Map()
    };
    const antes=await elegir(),revision=antes.revisar[0];
    assert.deepEqual(cabanas(antes),[1]);
    assert.match(revision.fichaActual,/2 huéspedes · 1 perro · 1 cama adicional/);
    assert.equal(antes.seleccionar(['l1']),null);
    assert.equal(revision.usarFichaActual(),true);
    assert.equal(revision.usarFichaActual(),false);
    const m=await elegir();
    assert.deepEqual(cabanas(m),[1,2]);
    assert.equal(m.revisar.length,0);
    const lote=m.seleccionar(['l0','l1']);
    assert.equal(lote.incorporacion.reservasListas.length,2);
    assert.equal((await elegir()).listos[1].deshacerFichaActual(),true);
    assert.equal(m.seleccionar(['l1']),null);
    await assert.rejects(api.incorporarDesdeAviso(lote));
    const otra=await elegir();
    assert.equal(otra.revisar[0].usarFichaActual(),true);
    const preparada=await elegir();
    s.version='v2';s.generacion++;
    assert.equal(preparada.seleccionar(['l1']),null);
    assert.deepEqual(cabanas(await elegir()),[1]);
    assert.deepEqual(s.escritos,[]);
    assert.equal((await elegir()).revisar[0].usarFichaActual(),true);
    const seleccion=(await elegir()).seleccionar(['l1']);
    s.ajuste=x=>x.actual.id==='r2'&&x.salidaAnteriorAlta==='2026-12-31'?
        {...x,accionable:false,alertaMemoria:'Hay una cancelación anterior'}:x;
    await assert.rejects(api.incorporarDesdeAviso(seleccion));
    assert.deepEqual(s.escritos,[]);
});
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
        document:Object.assign(doc,{getElementById:id=>id==='haku-memoria'?s.vista:null}),CustomEvent,navigator:{onLine:true},
        setTimeout:f=>{reloj.set(f,f);return f;},clearTimeout:id=>reloj.delete(id),
        haikuSesion:{auth:{id:'u'}},haikuSupabase:{auth:{onAuthStateChange:f=>s.auth=f}},
        HAIKU_LIBRO_DIFERENCIAS_V1:{hoyChile:()=>s.hoy},
        HAIKU_LIBRO_RESERVA_V1:{listo:async()=>{},estado:()=>({generacion:1,cargado:true})},
        HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1:{permisoMemoria:()=>true,obtenerMemoria:async()=>{
            s.lecturas++;if(s.espera)await s.espera;
            return {listos:[{}],revisar:[]};
        }},
        HAIKU_ASISTENTE_LIBRO_AUTO_V1:{lectura:e=>{s.resumen=e;}},
        HAIKU_LIBRO_MEMORIA_VISTA_V1:{crear:acciones=>{
            s.acciones=acciones;
            return {estado:e=>{
                if(e.estado==='oculto')s.vista=null;
                if(e.abrir)s.vista={};
                s.estados.push(e.estado);
            },mostrar:()=>s.estados.push('abierta'),
            lanzador:activo=>{s.lanzador=activo;}};
        }}
    });
    s.emitir=(nombre,detail)=>w.dispatchEvent(new CustomEvent(nombre,{detail}));
    const pasar=()=>new Promise(r=>setImmediate(r));
    s.avanzar=async()=>{
        await pasar();
        const fs=[...reloj.values()];reloj.clear();fs.forEach(f=>f());
        await pasar();
    };
    s.w=w;
    s.control=instalar(w);
    return s;
}
test('La lista solicitada sobrevive a una nueva lectura sin aceptar la respuesta antigua',async()=>{
    for(const evento of ['online','haiku:libro-vista-actualizada','reemplazo']){
        const s=panel();
        s.emitir('haiku:auth-ready');await s.avanzar();
        const pausa=Promise.withResolvers();
        s.espera=pausa.promise;
        const clic=s.acciones.abrir();
        assert.ok(s.vista);
        if(evento==='reemplazo')s.emitir('haiku:libro-cambio');
        s.espera=null;
        s.emitir(evento==='reemplazo'?'haiku:libro-vista-actualizada':evento,{cargado:true});
        await s.avanzar();
        assert.equal(s.estados.at(-1),'abierta',evento);
        pausa.resolve();await clic;
        assert.equal(s.estados.filter(e=>e==='abierta').length,1);
    }
});
test('Volver, quitar el Libro o salir mientras se comprueban pendientes impide reabrir la lista',async()=>{
    for(const accion of ['volver','quitar','salir']){
        const s=panel();
        s.emitir('haiku:auth-ready');await s.avanzar();
        const pausa=Promise.withResolvers();
        s.espera=pausa.promise;
        const clic=s.acciones.abrir();
        if(accion==='volver')s.vista=null;
        if(accion==='quitar'){
            s.emitir('haiku:libro-cambio');
            s.emitir('haiku:libro-vista-actualizada',{cargado:false,origen:'eliminado'});
        }
        if(accion==='salir')s.auth('SIGNED_OUT');
        pausa.resolve();await clic;
        assert.equal(s.estados.includes('abierta'),false,accion);
        assert.equal(s.vista,null,accion);
    }
});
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
test('Bubble comparte la lectura en curso y no necesita una nueva edición ni abrir el chat',async()=>{
    const s=panel(),pausa=Promise.withResolvers();
    s.emitir('haiku:auth-ready');
    s.emitir('haiku:libro-vista-actualizada',{cargado:true,soloVerificacion:true});
    await s.avanzar();
    assert.equal(s.lanzador,true);
    assert.equal(s.lecturas,0);
    s.espera=pausa.promise;
    const primera=s.control.consultar(false,()=>true);
    await s.control.consultar(false,()=>true);
    s.emitir('focus');await s.avanzar();
    assert.equal(s.lecturas,1);
    pausa.resolve();await primera;
    assert.equal(s.resumen.datos.listos.length,1);
    await s.control.consultar(false,()=>true);
    assert.equal(s.lecturas,1);
    s.hoy='2026-12-23';
    await s.control.consultar(false,()=>true);
    assert.equal(s.lecturas,2);
    assert.equal(s.estados.includes('abierta'),false);
});
test('Cerrar sesión mientras Bubble espera la copia retira el acceso y descarta la consulta',async()=>{
    const s=panel(),pausa=Promise.withResolvers();
    s.w.HAIKU_LIBRO_RESERVA_V1={estado:()=>({cargado:false}),listo:()=>pausa.promise};
    s.emitir('haiku:auth-ready');
    assert.equal(s.lanzador,true);
    const consulta=s.control.consultar(false,()=>true);
    s.auth('SIGNED_OUT');pausa.resolve();await consulta;
    assert.equal(s.lanzador,false);
    assert.equal(s.lecturas,0);
    assert.equal(s.resumen,undefined);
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

// Dos navegadores con perfiles independientes, mismo contenido del Libro y RPC en memoria.
// No se comparte el registro de IndexedDB ni un objeto de sesión.
function dosEquipos(){
    const datos=new Map(),envios=[],existentes=new Set();
    const S=globalThis.HAIKU_LIBRO_SEMANTICA=require('../js/haiku-libro-semantica-v1.js');
    const contexto=require('../js/haiku-libro-contexto-v1.js');
    const filas=[1,2,3].map(n=>({...alta(n).actual,id:'Dic26!C'+n,hoja:'Dic26',
        titular:'Prueba Sintética '+n,texto_original:'Prueba Sintética '+n+' // 3 PAX // Dejar batas',
        huespedes_total:3,telefono:'000000000',rut_documento:'Documento ficticio '+n,
        fecha_checkout:'2026-12-31',tipo_estadia:'alojamiento',estado_confirmacion:'confirmada_por_color'}));
    function abrir(nuevas=[],cuenta='u'){
        const e=entorno();
        e.filas=structuredClone(filas);
        e.cambios={nuevas:nuevas.map(n=>({actual:e.filas[n-1]}))};
        e.existentes=existentes;e.api=e.abrir();
        const w=e.w;
        w.haikuSesion.auth.id=cuenta;
        w.crypto=require('node:crypto').webcrypto;
        w.HAIKU_LIBRO_MEMORIA_CUENTA_V1=require('../js/haiku-libro-memoria-cuenta-v1.js');
        w.HAIKU_LIBRO_SEMANTICA=S;
        const libro=w.HAIKU_LIBRO_RESERVA_V1;
        libro.leerAvisosCancelacionCerrados=async()=>e.cierres||[];
        libro.crearLectura=async()=>({
            estado:libro.estado,listarHojas:()=>['Dic26'],consultarHojas:async nombres=>
                nombres.map(hoja=>({hoja,cobertura:{geometria:true},reservas:structuredClone(e.filas)}))
        });
        w.HAIKU_LIBRO_CONTEXTO_V1.actualizarDesdeLibro=(xs,_,params)=>contexto.actualizarDesdeLibro(xs,libro,params);
        w.haikuSupabase.rpc=async(nombre,{p_cuenta,p_enviar})=>{
            assert.equal(nombre,'haiku_libro_memoria_cuenta_v1');
            assert.equal(p_cuenta,cuenta);
            if(e.caida)return {error:{message:'sin conexión'}};
            envios.push(structuredClone(p_enviar));
            if(!datos.has(cuenta))datos.set(cuenta,new Map());
            for(const r of p_enviar)datos.get(cuenta).set(JSON.stringify(r),structuredClone(r));
            return {data:{referencias:[...datos.get(cuenta).values()],parcial:!!e.parcial}};
        };
        return e;
    }
    return {abrir,datos,envios,existentes};
}
test('Los dos equipos aportan casos, recuperan el otro y no envían los datos de la celda',async()=>{
    const {abrir,envios,datos}=dosEquipos(),a=abrir([1]),b=abrir([2]);
    assert.deepEqual(cabanas(await a.api.obtenerMemoria()),[1]);
    const m=await b.api.obtenerMemoria();
    assert.equal(m.sincronizacion.estado,'cuenta');
    assert.deepEqual(cabanas(m),[1,2]);
    assert.deepEqual(cabanas(await a.api.obtenerMemoria()),[1,2]);
    assert.equal(datos.get('u').size,2);
    assert.equal(a.registro.cambios.length,1);assert.equal(b.registro.cambios.length,1);
    assert.deepEqual(a.escritos,[]);assert.deepEqual(b.escritos,[]);
    for(const x of envios.flat()){
        assert.deepEqual(Object.keys(x).sort(),['campos','clave','desde','hasta','huella','tipo']);
        assert.match(x.clave,/^[0-9a-f]{64}$/);assert.match(x.huella,/^[0-9a-f]{64}$/);
    }
    assert.doesNotMatch(JSON.stringify(envios),/PAX|Prueba|batas|Documento|Dic26|telefono/);
    const c=abrir([],'otra');
    assert.deepEqual(cabanas(await c.api.obtenerMemoria()),[]);
});
test('Una reserva resuelta por informe desaparece en ambos. Un remoto requiere confirmación local',async()=>{
    const {abrir,existentes}=dosEquipos(),a=abrir([1,2]),b=abrir();
    await a.api.obtenerMemoria();existentes.add('Dic26!C1');
    const m=await b.api.obtenerMemoria();
    assert.deepEqual(cabanas(m),[2]);assert.deepEqual(b.escritos,[]);
    const aviso=m.seleccionar([m.listos[0].clave]);
    await b.api.incorporarDesdeAviso(aviso);
    assert.deepEqual(b.escritos,['Dic26!C2']);
    assert.deepEqual(cabanas(await a.api.obtenerMemoria()),[]);
    assert.deepEqual(cabanas(await b.api.obtenerMemoria()),[]);
});
test('Una ficha distinta, reutilizada o duplicada en el otro equipo no se ofrece para guardar',async()=>{
    const {abrir}=dosEquipos(),a=abrir([1]);
    await a.api.obtenerMemoria();
    for(const modo of ['nombre','contenido','duplicada','ausente']){
        const b=abrir();
        if(modo==='nombre')b.filas[0].titular='Otra persona';
        if(modo==='contenido')b.filas[0].texto_original+=' // Modificación';
        if(modo==='duplicada')b.filas.push({...b.filas[0],id:'Dic26!Z1'});
        if(modo==='ausente')b.filas.shift();
        const m=await b.api.obtenerMemoria();
        assert.equal(m.sincronizacion.sinCoincidencia,1,modo);
        assert.equal(m.listos.length+m.revisar.length,0);
        assert.equal(m.seleccionar(['l0']),null);
    }
});
test('La caída del intercambio preserva la cola de este equipo y se recupera sin duplicar',async()=>{
    const {abrir}=dosEquipos(),a=abrir([1]),b=abrir([1,2]);
    a.caida=true;
    const local=await a.api.obtenerMemoria();assert.equal(local.sincronizacion.estado,'local');
    assert.deepEqual(cabanas(local),[1]);
    await b.api.obtenerMemoria();
    a.caida=false;a.parcial=true;const m=await a.api.obtenerMemoria();
    assert.equal(m.sincronizacion.estado,'parcial');assert.deepEqual(cabanas(m),[1,2]);
    assert.equal(m.revisar.length,0);
});
test('Sólo se recupera la nota añadida sin convertir el titular ni los PAX en notas',async()=>{
    const {abrir}=dosEquipos(),a=abrir(),b=abrir();
    const actual=a.filas[0];
    a.cambios={nuevas:[{actual}]};
    a.ajuste=x=>({...x,tipo:'modificacion',cambios:[{campo:'observaciones_libro',antes:[],ahora:['Dejar batas']}]});
    await a.api.obtenerMemoria();
    const m=await b.api.obtenerMemoria();
    assert.deepEqual(cabanas(m),[1]);
    const aviso=m.seleccionar(['l0']);
    assert.deepEqual(Array.from(aviso.modificadas[0].cambios[0].ahora),['Dejar batas']);
    assert.equal(aviso.nuevas.length,0);
});
test('Una discrepancia de ocupación recuperada sólo permite revisión en ambos equipos',async()=>{
    const {abrir}=dosEquipos(),a=abrir([1]),b=abrir();
    a.ajuste=b.ajuste=x=>({...x,alertaOcupacion:'Libro 4, Proyecto H 5'});
    await a.api.obtenerMemoria();
    const m=await b.api.obtenerMemoria();
    assert.equal(m.revisar.length,1);assert.equal(m.listos.length,0);
    assert.equal(m.seleccionar(['l0']),null);
});
test('Una cuenta que cambia mientras se cargan referencias no ve la memoria anterior',async()=>{
    const {abrir}=dosEquipos(),a=abrir([1]);
    const rpc=a.w.haikuSupabase.rpc;
    a.w.haikuSupabase.rpc=(...args)=>{const r=rpc(...args);a.w.haikuSesion.auth.id='otra';return r;};
    await assert.rejects(a.api.obtenerMemoria(),/Cambi/);
});

test('La burbuja separa una novedad de lo recuperado cinco días después, sin sumar lo ya resuelto',async()=>{
    const s=entorno();
    s.cambios={nuevas:[alta(1),alta(2),alta(4),alta(5)]};
    await s.abrir().obtenerMemoria();
    s.hoy='2026-12-27';s.generacion++;s.version='v2';s.cambios={nuevas:[alta(3)]};
    s.existentes.add('r1');
    s.ajuste=x=>x.actual.cabana===4?{...x,alertaOcupacion:'Total diferente'}:x;
    const api=s.abrir();
    s.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:r=>r.cabana===5?null:{estado:'coincide'}};
    const aviso=await api.obtenerResultadoAviso({soloBurbuja:true});
    const m=await api.obtenerMemoria();
    assert.deepEqual(structuredClone(m.anteriores(aviso)),{revisar:1,listos:2});
    assert.deepEqual(Array.from(aviso.incorporacion.reservasListas),['r3']);
    assert.equal(m.anteriores(m.seleccionar(['l0'])),null);
    assert.equal(m.anteriores({...aviso}),null);
    await api.incorporarDesdeAviso(aviso);
    assert.deepEqual(s.escritos,['r3']);
    s.w.haikuSesion.auth.id='otra';
    assert.equal(m.anteriores(aviso),null);
});
test('La burbuja muestra los 14 casos y confirma únicamente los 9 listos en el entorno simulado',async()=>{
    const s=entorno();
    s.cambios={nuevas:Array.from({length:14},(_,i)=>{
        const r=alta(i%11+1,i<11?'2026-12-24':'2026-12-27',i<11?'2026-12-26':'2026-12-29');
        r.actual.id='estadia'+i;
        r.actual.titular='Prueba '+i;
        return r;
    })};
    const api=s.abrir();
    s.ajuste=x=>Number(x.actual.id.slice(7))>=9?{...x,alertaOcupacion:'Revisar huéspedes'}:x;
    const datos=await api.obtenerMemoria();
    assert.equal(datos.revisar.length,5);
    assert.equal(datos.listos.length,9);
    const visual=datos.vistaBurbuja();
    assert.equal(visual.nuevas.length,14);
    assert.equal(api.puedeIncorporar(visual),false);
    const lote=datos.seleccionar(datos.listos.map(f=>f.clave));
    assert.equal(lote.incorporacion.listos.length,9);
    assert.equal(lote.nuevas.length,9);
    assert.deepEqual(s.escritos,[]);
    await api.incorporarDesdeAviso(lote);
    assert.deepEqual(s.escritos,Array.from({length:9},(_,i)=>'estadia'+i));
    assert.equal((await api.obtenerMemoria()).listos.length,0);
});
test('Revisar la salida, las fechas y la ocupación tiene prioridad sobre altas, servicios y notas',async()=>{
    const s=entorno();
    const estado=alta(5,'2026-12-19','2026-12-21');
    estado.actual.estado_operativo='checked_out';
    s.cambios={nuevas:[alta(3),alta(8),alta(2),alta(1)],modificadas:[{...estado,
        cambios:[{campo:'servicios',antes:[],ahora:[]},{campo:'estado_operativo',antes:'hospedada',ahora:'checked_out'}]}]};
    const api=s.abrir();
    s.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:r=>({
        3:{estado:'conflicto',motivo:'Fechas distintas. Libro 24–27 · Cloudbeds 24–26'},
        8:{estado:'conflicto',motivo:'Huéspedes distintos. Libro 4 · Cloudbeds 5'},
        2:{estado:'coincide'}}[r.cabana])};
    s.ajuste=x=>x.actual.cabana===5?{...x,sistema:{estado_operativo:'hospedada'},alertaSalida:'Revisar salida'}:x;
    const revalidar=s.w.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados;
    s.w.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados=async xs=>({...await revalidar(xs),
        revisionServicios:{reservas:[estado.actual]},
        notasContexto:[{ingresoPendiente:true,reserva:estado.actual,canonico:true,item_id:'n1',estado:'faltante',texto:'Dejar batas'}]});
    const m=await api.obtenerMemoria(),aviso=await api.obtenerResultadoAviso({soloBurbuja:true});
    assert.deepEqual(Array.from(m.revisar,f=>f.cabana),[5,3,8]);
    assert.deepEqual(cabanas(m),[1,2]);
    assert.equal(m.listos[0].detalle,'Reserva nueva');
    assert.deepEqual(Array.from(aviso.incorporacion.reservasListas),['r2','r1']);
    assert.equal(aviso.incorporacion.operacionesListas.length,0);
    assert.match(aviso.modificadas[0].motivoBurbuja,/salida/);
    assert.equal(aviso.nuevas.find(x=>x.actual.cabana===1).motivoBurbuja,undefined);
    assert.match(aviso.nuevas.find(x=>x.actual.cabana===8).motivoBurbuja,/Libro 4.*Cloudbeds 5/);
    assert.deepEqual(Array.from(m.seleccionar(['l0','l1']).incorporacion.reservasListas),['r1','r2']);
    assert.deepEqual(structuredClone(m.anteriores(aviso)),{revisar:0,listos:0});
    assert.deepEqual(s.escritos,[]);
});
test('Un cambio de informe o una discrepancia sobrevenida detiene la selección abierta en ambos accesos',async()=>{
    for(const modo of ['informe','alerta','otra cuenta','resuelta']){
        const s=entorno(),api=s.abrir();
        let revision=0;
        s.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'coincide'}),revision:()=>revision};
        const m=await api.obtenerMemoria(),manual=m.seleccionar(['l0']);
        const nueva=await api.obtenerResultadoAviso({soloBurbuja:true});
        if(modo==='informe')revision++;
        if(modo==='alerta')s.ajuste=x=>({...x,alertaOcupacion:'Diferencia nueva'});
        if(modo==='otra cuenta')s.w.haikuSesion.auth.id='otro';
        if(modo==='resuelta')s.existentes.add('r1');
        if(modo==='informe'){
            assert.equal(m.seleccionar(['l0']),null);
            assert.equal(m.anteriores(nueva),null);
        }
        for(const aviso of [manual,nueva])
            await assert.rejects(api.incorporarDesdeAviso(aviso),e=>e.haikuConflictoDatos===true);
        assert.deepEqual(s.escritos,[]);
    }
});

function notaConServicio(estado='en_sistema',ingresoPendiente=false){
    const s=entorno(),ficha=alta(7),reserva=ficha.actual;
    s.cambios={modificadas:[{...ficha,cambios:[{campo:'servicios',antes:[],ahora:[],operacionesAlta:true}]}]};
    s.ajuste=x=>({...x,sistema:{estado_operativo:'hospedada'},accionable:false,estado:'revision'});
    s.api=s.abrir();
    s.servicio={reserva,canonico:true,item_id:'s1',estado,ingresoPendiente};
    const consultas=s.w.HAIKU_LIBRO_CONSULTAS,revalidar=consultas.revalidarCambiosDetectados;
    consultas.revalidarCambiosDetectados=async xs=>({...await revalidar(xs),
        revisionServicios:{reservas:[reserva]},serviciosContexto:[s.servicio],
        notasContexto:[{reserva,canonico:true,item_id:'n1',estado:'faltante',ingresoPendiente:true,texto:'Dejar batas'}]});
    s.w.HAIKU_LIBRO_CONFIRM_CANCEL_FIX_V4={crearIncorporacionAviso:()=>async()=>{
        s.escritos.push('n1');
        return {ok:true,notas_creadas:1};
    }};
    return s;
}
for(const [estado,ingreso] of [['revisar',true],['revisar',false],['diferente',false]]){
    test(`Una nota lista no oculta un servicio en duda (${estado}, ingreso pendiente ${ingreso})`,async()=>{
        const s=notaConServicio(estado,ingreso);
        const memoria=await s.api.obtenerMemoria(),automatico=await s.api.obtenerResultadoAviso({soloBurbuja:true});
        assert.equal(memoria.listos.length,0);
        assert.deepEqual(Array.from(memoria.revisar,x=>x.cabana),[7]);
        assert.equal(memoria.seleccionar(['l0']),null);
        assert.equal(s.api.puedeIncorporar(automatico),false);
        assert.equal(automatico.incorporacion.operacionesListas.length,0);
        assert.deepEqual(s.escritos,[]);
    });
}
test('Una nota lista con el servicio ya registrado se ofrece en ambos accesos, sin duplicar el servicio',async()=>{
    const s=notaConServicio(),m=await s.api.obtenerMemoria();
    assert.deepEqual(cabanas(m),[7]);
    assert.equal(m.revisar.length,0);
    for(const aviso of [m.seleccionar([m.listos[0].clave]),await s.api.obtenerResultadoAviso({soloBurbuja:true})]){
        assert.equal(s.api.puedeIncorporar(aviso),true);
        assert.deepEqual(Array.from(aviso.incorporacion.operacionesListas,x=>x.id),['n1']);
    }
    assert.deepEqual(s.escritos,[]);
});
test('Al confirmar una nota, un conflicto nuevo en el servicio detiene tanto memoria como el aviso automático',async()=>{
    for(const automatico of [false,true]){
        const s=notaConServicio(),m=await s.api.obtenerMemoria();
        const aviso=automatico?await s.api.obtenerResultadoAviso({soloBurbuja:true}):m.seleccionar([m.listos[0].clave]);
        assert.equal(s.api.puedeIncorporar(aviso),true);
        s.servicio.estado='diferente';
        await assert.rejects(s.api.incorporarDesdeAviso(aviso),e=>e.haikuConflictoDatos===true);
        assert.deepEqual(s.escritos,[]);
    }
});

test('Una revisión sin detalle llega una sola vez a ambos equipos y queda fuera del lote',async()=>{
    const {abrir,datos,existentes}=dosEquipos();
    const origen=abrir([1]),destino=abrir([1,2]);
    origen.ajuste=x=>({...x,requiereInformeCompleto:true,accionable:false});
    await origen.api.obtenerMemoria();
    for(const equipo of [destino,abrir(),destino]){
        const m=await equipo.api.obtenerMemoria();
        assert.deepEqual(cabanas(m),[2]);
        assert.deepEqual(Array.from(m.revisar,x=>x.cabana),[1]);
        assert.match(m.revisar[0].detalle,/detalle del cambio/);
        assert.equal(m.sincronizacion.sinCoincidencia,0);
        assert.deepEqual(Array.from(m.seleccionar(['l0']).incorporacion.reservasListas),['Dic26!C2']);
        assert.deepEqual(equipo.escritos,[]);
    }
    existentes.add('Dic26!C1');
    assert.equal((await abrir().api.obtenerMemoria()).revisar.length,0);
    assert.equal(datos.get('u').size,3);
});
test('Un conflicto encontrado al cargar el informe frena el lote abierto en otro PC, incluso tras recargar',async()=>{
    const {abrir,envios}=dosEquipos(),a=abrir([1,2]),b=abrir();
    const m=await a.api.obtenerMemoria();
    const seleccion=m.seleccionar(['l0','l1']),aviso=await a.api.obtenerResultadoAviso({soloBurbuja:true});
    b.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:r=>r.cabana===1?{estado:'conflicto',motivo:'Libro 4, informe 5'}:null};
    const conInforme=await b.api.obtenerMemoria();
    assert.deepEqual(cabanas(conInforme),[2]);
    assert.match(conInforme.revisar[0].detalle,/Libro 4, informe 5/);
    for(const lote of [seleccion,aviso]){
        await assert.rejects(a.api.incorporarDesdeAviso(lote),e=>e.haikuConflictoDatos===true);
        assert.deepEqual(a.escritos,[]);
    }
    for(const equipo of [a,abrir(),abrir([1])]){
        const despues=await equipo.api.obtenerMemoria();
        assert.deepEqual(cabanas(despues),[2]);
        assert.equal(despues.revisar.length,1);
        assert.match(despues.revisar[0].detalle,/informe anterior/);
        assert.equal(despues.revisar[0].cabana,1);
    }
    const automatico=await a.api.obtenerResultadoAviso({soloBurbuja:true});
    assert.deepEqual(Array.from(automatico.incorporacion.reservasListas),['Dic26!C2']);
    assert.match(automatico.nuevas.find(x=>x.actual.cabana===1).motivoBurbuja,/informe anterior/);
    assert.doesNotMatch(JSON.stringify(envios),/Libro 4|informe 5|Prueba|PAX/);
    a.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'coincide'})};
    assert.deepEqual(cabanas(await a.api.obtenerMemoria()),[1,2]);
});
test('La salida de ayer sigue visible tras cinco días y desaparece al cerrar la estadía',async()=>{
    const {abrir,existentes}=dosEquipos(),a=abrir(),b=abrir();
    a.cambios={nuevas:[{actual:a.filas[0]}]};
    for(const e of [a,b]){
        Object.assign(e.filas[0],{fecha_checkin:'2026-12-19',fecha_checkout:'2026-12-21',estado_operativo:'checked_out'});
        e.ajuste=x=>({...x,alertaSalida:'Aún figura hospedado',sistema:{estado_operativo:'hospedada'},accionable:false});
    }
    assert.equal((await a.api.obtenerMemoria()).revisar.length,1);
    b.hoy='2026-12-26';
    for(let i=0;i<2;i++){
        const m=await b.api.obtenerMemoria();
        assert.deepEqual(cabanas(m),[]);
        assert.equal(m.revisar.length,1);
        assert.equal(m.revisar[0].detalle,'Aún figura hospedado');
    }
    existentes.add(a.filas[0].id);
    assert.equal((await b.api.obtenerMemoria()).revisar.length,0);
});

test('Web, burbuja y WebView leen los mismos pendientes tras cinco días sin compartir el archivo local',async()=>{
    const {abrir,existentes}=dosEquipos();
    const pc=abrir([1,2]);
    pc.ajuste=x=>x.actual.cabana===1?{...x,requiereInformeCompleto:true,accionable:false}:x;
    const origen=await pc.api.obtenerMemoria();
    assert.deepEqual(cabanas(origen),[2]);
    function abrirMovil(){
        const m=abrir();
        Object.assign(m.w.HAIKU_LIBRO_RESERVA_V1,{memoriaPersistente:false,memoriaDeSesion:true});
        m.hoy='2026-12-27';
        m.cambios={estado:'sin_linea_base'};
        return m;
    }
    const telefono=abrirMovil();
    const datos=await telefono.api.obtenerMemoria();
    assert.equal(datos.sincronizacion.estado,'cuenta');
    assert.deepEqual(cabanas(datos),cabanas(origen));
    assert.deepEqual(Array.from(datos.revisar,x=>x.cabana),[1]);
    assert.ok(datos.vistaBurbuja());
    assert.equal(datos.seleccionar(['l0']).incorporacion.listos.length,1);
    assert.equal(telefono.registro.cambios.length,0);
    existentes.add('Dic26!C2');
    for(const equipo of [telefono,abrirMovil(),pc]){
        const actualizado=await equipo.api.obtenerMemoria();
        assert.deepEqual(cabanas(actualizado),[]);
        assert.deepEqual(Array.from(actualizado.revisar,x=>x.cabana),[1]);
        assert.deepEqual(equipo.escritos,[]);
    }
});

test('La revisión sin detalle muestra el conflicto comprobado al adjuntar el informe sin habilitar un alta',async()=>{
    const {abrir}=dosEquipos(), a=abrir([1]), b=abrir();
    a.ajuste=x=>({...x,requiereInformeCompleto:true,accionable:false});
    await a.api.obtenerMemoria();
    const original=await b.api.obtenerMemoria();
    assert.match(original.revisar[0].detalle,/detalle del cambio/);
    const motivo='Fechas distintas. Libro 27 · Cloudbeds 26';
    b.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'conflicto',motivo})};
    const revisada=await b.api.obtenerMemoria();
    assert.equal(revisada.revisar[0].detalle,motivo);
    assert.deepEqual(cabanas(revisada),[]);
    assert.equal(revisada.seleccionar(['l0']),null);
    b.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'coincide'})};
    const sinDetalle=await b.api.obtenerMemoria();
    assert.deepEqual(cabanas(sinDetalle),[]);
    assert.match(sinDetalle.revisar[0].detalle,/detalle del cambio/);
    assert.deepEqual(b.escritos,[]);
});

test('Cambiar una nota mantiene la diferencia de ocupación en la burbuja y en otro equipo, incluso después de cinco días',async()=>{
    const {abrir}=dosEquipos();
    const a=abrir([1]);
    a.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'conflicto',motivo:'Huéspedes distintos. Libro 3 · Cloudbeds 4'})};
    assert.equal((await a.api.obtenerMemoria()).revisar.length,1);
    for(const ids of [[],[1]]) {
        const b=abrir(ids);
        b.hoy='2026-12-27';
        b.filas[0].texto_original+=' // Dejar toallas';
        b.filas[0].notas_importantes=['Dejar toallas'];
        const m=await b.api.obtenerMemoria();
        assert.equal(m.revisar.length,1);
        assert.equal(m.listos.length,0);
        assert.match(m.revisar[0].detalle,/informe anterior/);
        assert.equal(m.seleccionar(['l0']),null);
        if(ids.length)assert.equal(b.api.puedeIncorporar(await b.api.obtenerResultadoAviso({soloBurbuja:true})),false);
        assert.deepEqual(b.escritos,[]);
    }
});
test('La alerta recibida después de seleccionar se exige también en la última comprobación con otra nota',async()=>{
    const {abrir}=dosEquipos(),b=abrir([1]);
    b.filas[0].texto_original+=' // Dejar toallas';
    const m=await b.api.obtenerMemoria(), seleccion=m.seleccionar(['l0']);
    const a=abrir([1]);
    a.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'conflicto',motivo:'Huéspedes distintos. Libro 3 · Cloudbeds 4'})};
    assert.equal((await a.api.obtenerMemoria()).revisar.length,1);
    await assert.rejects(b.api.incorporarDesdeAviso(seleccion),e=>e.haikuConflictoDatos===true);
    assert.deepEqual(b.escritos,[]);
});

test('El detalle mínimo cruza de PC a móvil sin el informe, sobrevive a la edición de una nota y exige una comprobación nueva',async()=>{
    const {abrir,datos,envios}=dosEquipos(),pc=abrir([1,2]);
    const aviso={estado:'conflicto',motivo:'Huéspedes distintos. Libro 3 · Cloudbeds 4',
        detalle:{fuente:'pdf',personas:[3,4],archivo:'reserva-privada.pdf',texto:'No transmitir'}};
    pc.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:r=>r.cabana===1?aviso:null};
    const inicial=await pc.api.obtenerMemoria();
    assert.deepEqual(cabanas(inicial),[2]);
    const guardado=[...datos.get('u').values()].find(x=>x.campos===128);
    assert.deepEqual(guardado.detalle,{fuente:'pdf',personas:[3,4]});
    assert.doesNotMatch(JSON.stringify(envios),/privada|transmitir|Prueba|Documento|PAX|Huéspedes/);
    guardado.detectado_en='2026-12-23T06:20:00Z';
    const app=abrir();
    Object.assign(app.w.HAIKU_LIBRO_RESERVA_V1,{memoriaPersistente:false,memoriaDeSesion:true});
    app.hoy='2026-12-27';app.filas[0].texto_original+=' // Otra instrucción';
    let m=await app.api.obtenerMemoria();
    assert.deepEqual(cabanas(m),[2]);
    assert.match(m.revisar[0].detalle,/Libro 3 · Cloudbeds 4 · Detectado el 23\/12\/2026 a las 03:20 \(Cloudbeds PDF\)/);
    assert.doesNotMatch(m.revisar[0].detalle,/Libro actual/);
    assert.equal(m.seleccionar(['l1']),null);
    const otro=abrir([1]);otro.filas[0].huespedes_total=4;
    otro.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'coincide',leido:Date.parse('2026-12-20T06:20:00Z')})};
    m=await otro.api.obtenerMemoria();
    assert.deepEqual(cabanas(m),[2]);
    assert.match(m.revisar[0].detalle,/Libro actual 4 huéspedes/);
    assert.equal((await abrir([],'otra').api.obtenerMemoria()).revisar.length,0);
    assert.deepEqual(otro.escritos,[]);
});
test('La fecha específica de una revisión antigua viaja a otro PC y ninguna coincidencia parcial permite crear',async()=>{
    const {abrir}=dosEquipos(),a=abrir([1]);
    a.ajuste=x=>({...x,requiereInformeCompleto:true,accionable:false});
    await a.api.obtenerMemoria();
    const b=abrir();
    b.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'conflicto',motivo:'Fechas distintas',
        detalle:{fuente:'listado',fechas:['2026-12-30','2027-01-02']}})};
    await b.api.obtenerMemoria();
    const m=await abrir().api.obtenerMemoria();
    assert.match(m.revisar[0].detalle,/Libro 30-12-2026 → 31-12-2026 · Cloudbeds 30-12-2026 → 02-01-2027/);
    assert.equal(m.listos.length,0);
    assert.equal(m.seleccionar(['l0']),null);
});
test('Un valor inesperado conserva el bloqueo sin guardar fragmentos de la celda',async()=>{
    for(const detalle of [{fuente:'pdf',personas:[2,'texto sensible']},{fuente:'texto sensible',confirmacion:['pendiente','confirmada']},
        {fuente:'pdf',fechas:['2026-02-30','2026-03-02']},{fuente:'pdf',confirmacion:['confirmada','texto sensible']},
        {fuente:'resumen',grupo:[2,2],personas:[1,3]}]){
        const {abrir,envios}=dosEquipos(),a=abrir([1]);
        a.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'conflicto',motivo:'texto sensible',detalle})};
        await a.api.obtenerMemoria();
        const m=await abrir().api.obtenerMemoria();
        assert.equal(m.listos.length,0);assert.match(m.revisar[0].detalle,/informe anterior/);
        assert.doesNotMatch(JSON.stringify(envios),/sensible|detalle/);
    }
});

test('El PDF solo despeja los avisos anteriores verificados y explica la ausencia sin crear ni cancelar',async()=>{
    const {abrir,datos}=dosEquipos(),a=abrir([1,2,3]);
    a.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'conflicto',motivo:'Confirmación distinta'})};
    assert.equal((await a.api.obtenerMemoria()).revisar.length,3);
    const refs=[...datos.get('u').values()].filter(x=>x.campos===128);
    assert.equal(refs.length,3);
    refs[2].detectado_en='2026-12-23T18:30:00Z';
    const b=abrir(),leido=Date.parse('2026-12-23T16:30:00Z');
    b.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:r=>({estado:r.cabana===2?'sin_fila':'coincide',pdf:true,leido})};
    for(let i=0;i<2;i++){
        const m=await b.api.obtenerMemoria();
        assert.deepEqual(cabanas(m),[1]);
        assert.deepEqual(Array.from(m.revisar,x=>x.cabana),[2,3]);
        assert.match(m.revisar[0].detalle,/no aparece en el PDF.*filtros/);
        assert.match(m.revisar[1].detalle,/posterior al PDF/);
        assert.equal(m.seleccionar(m.revisar.map(x=>x.clave)),null);
    }
    assert.deepEqual(b.escritos,[]);
    assert.equal((await abrir().api.obtenerMemoria()).revisar.length,3);
});

test('Una coincidencia PDF aclara las fechas y conserva por separado el cambio sin detalle',async()=>{
    const {abrir}=dosEquipos(),a=abrir([1]);
    a.ajuste=x=>({...x,requiereInformeCompleto:true,accionable:false});
    await a.api.obtenerMemoria();
    const b=abrir();
    b.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'conflicto',motivo:'Fechas distintas'})};
    await b.api.obtenerMemoria();
    b.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({estado:'coincide',pdf:true,leido:Date.now()})};
    const m=await b.api.obtenerMemoria();
    assert.deepEqual(cabanas(m),[]);
    assert.match(m.revisar[0].detalle,/coinciden.*detalle de otro cambio/);
    assert.doesNotMatch(m.revisar[0].detalle,/Carga el informe/);
    assert.deepEqual(b.escritos,[]);
});

test('La salida sin estadía identificada abre la ficha de la misma sesión sin incorporarla al lote',async()=>{
    const {abrir}=dosEquipos(),a=abrir([1]);
    const destinos=[];
    Object.assign(a.filas[0],{fecha_checkin:'2026-12-19',fecha_checkout:'2026-12-21',estado_operativo:'checked_out'});
    a.ajuste=x=>({...x,alertaSalida:'Salida según el Libro',sistema:{estado_operativo:'hospedada',reserva_id:'ficha'},accionable:false});
    a.w.HAIKU_INSPECTOR_V1={abrirReserva:id=>destinos.push(id)};
    const sinPDF=await a.api.obtenerMemoria();
    assert.equal(sinPDF.revisar[0].verReserva,undefined);
    let salidaVerificada=true;
    a.w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({pdf:true,estado:'revisar',salidaVerificada})};
    const m=await a.api.obtenerMemoria();
    assert.equal(m.listos.length,0);
    assert.match(m.revisar[0].detalle,/Libro y Cloudbeds registran la salida/);
    assert.equal(m.seleccionar(['l0']),null);
    m.revisar[0].verReserva({});
    salidaVerificada=false;
    assert.equal(m.revisar[0].verReserva({}),false);
    salidaVerificada=true;
    a.w.haikuSesion.auth.id='otra';
    assert.equal(m.revisar[0].verReserva({}),false);
    assert.deepEqual(destinos,['ficha']);
    assert.deepEqual(a.escritos,[]);
});

test('El lote incluye la salida elegida una vez y rechaza otro destino o campos adicionales',async()=>{
    for(const variante of ['correcta','otra estadía','otra reserva','notas','otro estado','sin salida']){
        const s=entorno(),api=s.abrir();
        const actual={...alta(5,'2026-12-19','2026-12-21').actual,estado_operativo:'checked_out'};
        const cambio={campo:'estado_operativo',antes:'hospedada',ahora:'checked_out'};
        const sistema={id:'estadia',reserva_id:'reserva',estado_operativo:'hospedada'};
        s.cambios={modificadas:[{actual,anterior:{...actual,estado_operativo:'hospedada'},cambios:[cambio]}]};
        s.ajuste=x=>({...x,salidaLibro:'libro_pdf',sistema:{...sistema}});
        const carga={tipo:'reserva_actualizar',estadia_id:'estadia',reserva_id:'reserva',reserva:{despues:{}},
            estadia:{antes:{estado_estadia:'hospedada'},despues:{estado_estadia:'checked_out'}}};
        s.w.HAIKU_LIBRO_CONSULTAS.prepararIncorporacion=async()=>({
            items:variante==='sin salida'?[]:[{seleccionado:true,payload:carga,categoria:'actualizaciones'}]});
        const m=await api.obtenerMemoria();
        assert.equal(m.listos[0].detalle,'Registrar salida · Libro y Cloudbeds');
        const aviso=m.seleccionar([m.listos[0].clave]);
        assert.deepEqual(Array.from(aviso.incorporacion.operacionesListas),[]);
        assert.deepEqual(s.escritos,[]);
        if(variante==='otra estadía')sistema.id='distinta';
        if(variante==='otra reserva')sistema.reserva_id='distinta';
        if(variante==='notas')carga.reserva.despues.observaciones='Cambio ajeno';
        if(variante==='otro estado')carga.estadia.despues.estado_estadia='confirmada';
        if(variante==='correcta'){
            await Promise.all([api.incorporarDesdeAviso(aviso),api.incorporarDesdeAviso(aviso)]);
            assert.deepEqual(s.escritos,[actual.id]);
        }else{
            await assert.rejects(api.incorporarDesdeAviso(aviso),/cambió|Cambió/);
            assert.deepEqual(s.escritos,[],variante);
        }
    }
});

function propuestaDeEstado(n,estado='hospedada'){
    return {estado,anterior:estado==='confirmada'?'pendiente':'confirmada',
        etiqueta:estado==='hospedada'?'Registrar ingreso':estado==='cancelada'?'Cancelar reserva':'Confirmar reserva',
        destino:{id:'e'+n,reserva_id:'reserva'+n,cabanas:{numero:n},reservas:{titular_nombre:'Persona '+n},
            fecha_ingreso:'2026-12-22',fecha_salida:'2026-12-22'}};
}
function estadosDePrueba(s,propuestas){
    s.guardaEstado=[];
    s.refrescos=[];
    s.w.HAIKU_ASISTENTE_OPERACIONES_SUPABASE_V1={refrescarEstadosLote:ids=>s.refrescos.push([...ids])};
    s.comprobaciones=0;
    s.vigente=true;
    s.w.HAIKU_CLOUDBEDS_COTEJO_V1={
        estadosParaLote:()=>propuestas,
        permiteCancelacion:()=>s.permiteCancelacion!==false,
        prepararEstadosLote:async xs=>{
            s.comprobaciones++;
            if(s.fallaPreparacion)throw Error('Cambió el PDF.');
            assert.ok(xs.every(p=>propuestas.includes(p)));
            return {vigente:()=>s.vigente,guardar:async i=>{
                if(i===s.fallaIndice)throw Error('Cambió la reserva.');
                s.guardaEstado.push(xs[i].destino.id);
                return 'Estado guardado.';
            }};
        }
    };
}
const seleccionarTodo=m=>m.seleccionar(m.listos.map(x=>x.clave));
test('Un solo lote de once cabañas combina altas, ingresos y confirmaciones. La tina sigue en revisión sin agendarse',async()=>{
    const s=entorno(),api=s.abrir();
    const visita=alta(3,s.hoy,s.hoy).actual;
    Object.assign(visita,{tipo_estadia:'full_day',notas_importantes:['Tina 13:30 de cortesía']});
    s.cambios.modificadas=[{actual:visita,anterior:{...visita,notas_importantes:[]},
        cambios:[{campo:'notas_importantes',antes:[],ahora:visita.notas_importantes}]}];
    s.ajuste=x=>x.actual.cabana===3?{...x,accionable:false,alertaMemoria:'Tina a las 13:30',
        sistema:{id:'e3',reserva_id:'reserva3'}}:x;
    estadosDePrueba(s,Array.from({length:9},(_,i)=>propuestaDeEstado(i+3,i%2?'confirmada':'hospedada')));
    const m=await api.obtenerMemoria();
    assert.equal(m.listos.length,11);
    assert.equal(m.revisar.length,1);assert.match(m.revisar[0].detalle,/Tina/);
    assert.equal(m.listos[2].detalle,'Registrar ingreso · Cloudbeds');
    const primera=s.w.HAIKU_CLOUDBEDS_COTEJO_V1.estadosParaLote()[0];
    assert.equal(m.incluyeEstadoPDF(primera),true);
    assert.equal(m.incluyeEstadoPDF({...primera}),false);
    const lote=seleccionarTodo(m);
    assert.equal(lote.incorporacion.listos.length,11);
    assert.deepEqual(Array.from(lote.incorporacion.reservasListas),['r1','r2']);
    assert.equal(lote.incorporacion.operacionesListas.length,0);
    assert.equal(s.guardaEstado.length+s.escritos.length,0);
    const [a,b]=await Promise.all([api.incorporarDesdeAviso(lote),api.incorporarDesdeAviso(lote)]);
    assert.equal(a,b);
    assert.equal(s.comprobaciones,1);
    assert.deepEqual(s.refrescos,[Array.from({length:9},(_,i)=>'reserva'+(i+3))]);
    assert.deepEqual(s.escritos,['r1','r2']);assert.equal(new Set(s.guardaEstado).size,9);
    assert.equal(a.actualizaciones,9);assert.equal(a.confirmados.length,11);
    assert.equal(a.servicios_creados,0);assert.equal(a.notas_creadas,0);
});
test('El ingreso se separa de dos referencias a una misma nota y se bloquea si alguna trae un conflicto',async()=>{
    const independientes=[null,'servicios','observaciones_libro','operador','mascotas','pagos_pendientes'];
    const conflictos=['adultos','fecha_checkout','estado_operativo','titular','campo_desconocido'];
    for(const invertir of [false,true])for(const otro of [...independientes,...conflictos]){
        const s=entorno(),api=s.abrir(),actual=alta(3,s.hoy,s.hoy).actual;
        Object.assign(actual,{tipo_estadia:'full_day',notas_importantes:['Tina de cortesía a las 13:30']});
        const nota={campo:'notas_importantes',antes:[],ahora:actual.notas_importantes};
        s.cambios={modificadas:[{actual,anterior:{...actual,notas_importantes:[]},cambios:[nota]}],
            nuevas:[{actual,cambios:[nota]}]};
        s.ajuste=x=>{
            const conAlerta=(x.tipo==='nueva')!==invertir;
            const cambios=otro&&!conAlerta?[nota,{campo:otro,antes:2,ahora:3}]:[nota];
            return {...x,tipo:'modificacion',cambios,accionable:!conAlerta,
                ...(conAlerta?{alertaMemoria:'Full Day · Tina a las 13:30'}:{}),
                sistema:{id:'e3',reserva_id:'reserva3',cabana:3,fecha_checkin:s.hoy,fecha_checkout:s.hoy,
                    estado_operativo:'confirmada',estado_reserva:'confirmada',tipo_estadia:'fullday'}};
        };
        const propuesta=propuestaDeEstado(3);
        estadosDePrueba(s,[propuesta]);
        const m=await api.obtenerMemoria();
        assert.equal(m.revisar.length,1);
        assert.match(m.revisar[0].detalle,/Tina/);
        const apto=independientes.includes(otro);
        assert.equal(m.listos.length,apto?1:0,m.motivoEstadoPDF(propuesta));
        assert.equal(m.incluyeEstadoPDF(propuesta),apto);
        if(apto){
            const lote=seleccionarTodo(m);
            assert.equal(lote.incorporacion.listos.length,1);
            assert.equal(lote.incorporacion.operacionesListas.length,0);
            assert.equal(lote.incorporacion.reservasListas.length,0);
            assert.equal(lote.incorporacion.listos[0].resumen[0],'Registrar ingreso');
            await api.incorporarDesdeAviso(lote);
            assert.deepEqual(s.guardaEstado,['e3']);
        }else{
            assert.equal(s.guardaEstado.length,0);
        }
        assert.deepEqual(s.escritos,[]);
    }
});

test('Un aviso de tina no oculta el motivo si hay otro conflicto en el ingreso de un Full Day',async()=>{
    for(const [campo,motivo] of [['huespedes_grupo',/ocupación/],['telefono',/contacto/],['fecha_checkout',/fechas/]]){
        const s=entorno(),api=s.abrir();
        const r=alta(3,s.hoy,s.hoy).actual;
        Object.assign(r,{tipo_estadia:'full_day',notas_importantes:['Tina a las 13:30']});
        s.cambios.modificadas=[{actual:r,anterior:{...r,notas_importantes:[]},
            cambios:[{campo:'notas_importantes',antes:[],ahora:r.notas_importantes}]}];
        s.ajuste=x=>x.actual.cabana===3?{...x,accionable:false,alertaMemoria:'Tina a las 13:30',
            sistema:{id:'e3',reserva_id:'reserva3'},cambios:[...x.cambios,{campo}]}:x;
        const propuesta=propuestaDeEstado(3);
        estadosDePrueba(s,[propuesta]);
        const m=await api.obtenerMemoria();
        assert.equal(m.incluyeEstadoPDF(propuesta),false);
        assert.match(m.motivoEstadoPDF(propuesta),motivo);
        assert.match(m.revisar[0].detalle,/Tina/);
        assert.equal(m.listos.length,2);
        assert.equal(s.guardaEstado.length+s.escritos.length,0);
    }
});
test('Propuestas PDF sin cambios del Libro y selección parcial. Un estado del Libro no se cuenta dos veces',async()=>{
    const s=entorno(),api=s.abrir();
    s.cambios={};
    estadosDePrueba(s,[propuestaDeEstado(1),propuestaDeEstado(2,'confirmada')]);
    const m=await api.obtenerMemoria(),lote=m.seleccionar([m.listos[1].clave]);
    assert.equal(api.puedeIncorporar(lote),true);
    assert.equal(lote.incorporacion.listos[0].resumen[0],'Confirmar reserva');
    await api.incorporarDesdeAviso(lote);
    assert.deepEqual(s.guardaEstado,['e2']);assert.deepEqual(s.escritos,[]);
    const t=entorno(),otra=t.abrir();
    const anterior=alta(3,t.hoy,t.hoy).actual;
    t.cambios={modificadas:[{anterior,actual:{...anterior,estado_operativo:'hospedada'},
        cambios:[{campo:'estado_operativo',antes:'sin_checkin',ahora:'hospedada'}]}]};
    t.ajuste=x=>({...x,sistema:{id:'e3',reserva_id:'reserva3'}});
    estadosDePrueba(t,[propuestaDeEstado(3)]);
    const vista=await otra.obtenerMemoria();
    assert.equal(vista.listos.length,1);
    await otra.incorporarDesdeAviso(seleccionarTodo(vista));
    assert.deepEqual(t.guardaEstado,[]);assert.deepEqual(t.escritos,['r3']);
});
test('Un PDF desactualizado, una selección alterada o un destino en duda se frenan antes del primer guardado',async()=>{
    for(const causa of ['pdf','nombre','vigencia']){
        const s=entorno(),api=s.abrir();
        estadosDePrueba(s,[propuestaDeEstado(3)]);
        const lote=seleccionarTodo(await api.obtenerMemoria());
        if(causa==='nombre')lote.incorporacion.listos[2].titular='Otros datos';
        if(causa==='vigencia')s.vigente=false;
        if(causa==='pdf')s.fallaPreparacion=true;
        await assert.rejects(api.incorporarDesdeAviso(lote),e=>e.haikuConflictoDatos===true);
        assert.deepEqual(s.guardaEstado,[]);assert.deepEqual(s.escritos,[]);
    }
});
test('Si falla el segundo estado, el recibo identifica los guardados y reintentar el aviso no los duplica',async()=>{
    const s=entorno(),api=s.abrir();
    estadosDePrueba(s,[propuestaDeEstado(3),propuestaDeEstado(4)]);
    s.fallaIndice=1;
    const lote=seleccionarTodo(await api.obtenerMemoria());
    for(let i=0;i<2;i++)await assert.rejects(api.incorporarDesdeAviso(lote),
        e=>e.haikuConflictoDatos&&e.incorporado.actualizaciones===1&&e.incorporado.reservas_creadas===2&&
        e.incorporado.confirmados.at(-1).cabana===3);
    assert.deepEqual(s.guardaEstado,['e3']);assert.deepEqual(s.escritos,['r1','r2']);
});
test('Solo una cancelación del Libro verificada y sin veto queda junto a los listos. Se vuelve a verificar al incorporar',async()=>{
    for(const veto of ['sin veto','antes','después']){
        const s=entorno(),api=s.abrir();
        const anterior=alta(4,s.hoy,s.hoy).actual;
        s.cambios={cancelaciones_confirmadas:[{anterior,evidencia:{}}]};
        s.w.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados=async xs=>({
            items:xs.map(x=>({...x,estado:'pendiente',accionable:false,sistema:{id:'e4',reserva_id:'reserva4'}})),resueltos:[]});
        estadosDePrueba(s,[]);
        s.permiteCancelacion=veto!=='antes';
        s.w.HAIKU_LIBRO_CANCELACIONES_V1={cancelacionParaLote:async()=>({...propuestaDeEstado(4,'cancelada'),
            preparar:async()=>({guardar:async()=>{s.guardaEstado.push('e4');return 'cancelada';}})})};
        const m=await api.obtenerMemoria();
        if(veto==='antes'){
            assert.equal(m.listos.length,0);assert.equal(m.revisar.length,1);continue;
        }
        assert.equal(m.revisar.length,0);
        const lote=seleccionarTodo(m);
        assert.equal(lote.incorporacion.listos[0].cancelacionExplicita,true);
        assert.deepEqual(s.guardaEstado,[]);
        if(veto==='después'){
            s.permiteCancelacion=false;
            await assert.rejects(api.incorporarDesdeAviso(lote));assert.deepEqual(s.guardaEstado,[]);
        }else{
            await api.incorporarDesdeAviso(lote);
            assert.deepEqual(s.guardaEstado,['e4']);
        }
    }
});

test('Una reserva de grupo cuenta una vez, con dos fichas inseparables y el reparto visible en el lote',async()=>{
    const s=entorno(),api=s.abrir(),q=s.w.HAIKU_LIBRO_CONSULTAS;
    const grupo={clave:'agrupada',ids:['r6','r7'],cabanas:[6,7],personas:[2,5],total:7};
    s.cambios.nuevas=[alta(7),alta(6),alta(10)];
    for(const {actual:r} of s.cambios.nuevas.slice(0,2)){
        r.titular='Titular de prueba';
        r.reparto_grupo={clave:'grupo',cabanas:[6,7],implicito:false};
        r.huespedes_grupo=7;
        r.huespedes_total=r.cabana===6?2:5;
    }
    const revalidar=q.revalidarCambiosDetectados;
    q.revalidarCambiosDetectados=async xs=>{
        const out=await revalidar(xs);
        if(grupo.ids.every(id=>out.reservas.some(r=>r.id===id)))out.gruposAlta=[grupo];
        return out;
    };
    let llamadas=0;
    q.prepararIncorporacion=async(entrada,decisiones)=>{
        assert.equal(decisiones.get(grupo.clave).valor,'nueva');
        assert.equal(entrada.gruposAlta.length,1);
        assert.deepEqual(Array.from(entrada.reservas,r=>r.id).sort(),grupo.ids);
        const estadias=entrada.reservas.map(r=>({cabana_numero:r.cabana,datos:{
            fecha_ingreso:r.fecha_checkin,fecha_salida:r.fecha_checkout,huespedes_total:r.huespedes_total}}));
        return {items:[{id:'reserva:agrupada',seleccionado:true,categoria:'nuevas',payload:{estadias}}]};
    };
    q.confirmarIncorporacion=async()=>{
        llamadas++;
        return {resultado:{ok:true,reservas_creadas:1},detalle:{reservas:[
            {cabana:'CAB 6',cabanasGrupo:[6,7],conEstadiasAdicionales:true,periodo:'2 noches'}]}};
    };
    const m=await api.obtenerMemoria();
    assert.equal(m.listos.length,2);
    const unica=m.listos.find(f=>f.cabana==='6, 7');
    assert.match(unica.detalle,/CAB 6 · 2 personas.*CAB 7 · 5 personas/);
    assert.equal(m.vistaBurbuja().nuevas.length,2);
    const aviso=m.seleccionar([unica.clave]);
    assert.equal(aviso.incorporacion.listos.length,1);
    assert.equal(aviso.nuevas.length,2);
    assert.deepEqual(Array.from(aviso.incorporacion.reservasListas).sort(),grupo.ids);
    const [fin]=await Promise.all([api.incorporarDesdeAviso(aviso),api.incorporarDesdeAviso(aviso)]);
    assert.equal(llamadas,1);
    assert.equal(fin.confirmados[0].cabana,'CAB 6, 7');
});

test('Si el plan omite una ficha anunciada, la burbuja detiene el lote antes de la primera escritura',async()=>{
    const s=entorno(),api=s.abrir();
    const m=await api.obtenerMemoria(),aviso=m.seleccionar(m.listos.map(f=>f.clave));
    s.w.HAIKU_LIBRO_CONSULTAS.prepararIncorporacion=async()=>({items:[
        {id:'r1',categoria:'nuevas',seleccionado:true},{id:'r2',categoria:'pendientes',seleccionado:false}]});
    await assert.rejects(()=>api.incorporarDesdeAviso(aviso),/no incluye todas/);
    assert.deepEqual(s.escritos,[]);
});
