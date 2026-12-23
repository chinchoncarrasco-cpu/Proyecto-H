'use strict';

const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {webcrypto}=require('node:crypto');

// Recorrido de la burbuja con los módulos web y datos sintéticos. Cada caso
// tiene su propia cuenta simulada, historial del PC y copia del Libro.
const dia='2030-10-10',cuenta='cuenta-prueba';
const modulos=['haiku-libro-semantica-v1','haiku-libro-diferencias-v1','haiku-libro-contexto-v1',
    'haiku-libro-memoria-cuenta-v1','haiku-libro-pagos-canon-v1','haiku-libro-lenguaje-natural-v1',
    'haiku-libro-pagos-destinos-v1','haiku-libro-servicios-scope-v2','haiku-libro-consultas-v1',
    'supabase-asistente-libro-actualizacion-v1'].map(nombre=>{
        const filename=require.resolve('../js/'+nombre+'.js');
        return new vm.Script(fs.readFileSync(filename,'utf8'),{filename});
    });

function ficha(S,partes){
    const titular='Abril Ejemplo';
    const runs=[{texto:titular+' // 2 ADL // ',font:{color:{rgb:'000000'}}},
        ...partes.map(texto=>({texto,font:{color:{rgb:'FF0000'}}}))];
    const texto_original=runs.map(x=>x.texto).join('');
    const formato=S.fuente({valor:texto_original,runs},[],titular);
    return {id:'Oct30!C4',hoja:'Oct30',cabana:6,titular,fecha_checkin:dia,fecha_checkout:dia,
        correo:'equipo@example.invalid',telefono:'+12025550199',
        tipo_estadia:'full_day',noches:0,geometria_inequivoca:true,adultos:2,ninos:null,huespedes_total:2,
        estado_confirmacion:'confirmada_por_color',estado_operativo:formato.estado,
        texto_original,formato,notas_importantes:formato.notas,servicios:[],menciones_servicio:[],
        pagos_pendientes:[],advertencias:[],pagos_sin_asociacion:[]};
}
function tablasH(){
    const estadia={id:'estadia',reserva_id:'reserva',fecha_ingreso:dia,fecha_salida:dia,cabanas:{numero:6},
        tipo_estadia:'fullday',estado_estadia:'confirmada',adultos:2,ninos:0,mascotas:0,fullday_liberado_en:null,
        reservas:{id:'reserva',titular_nombre:'Abril Ejemplo',estado_reserva:'confirmada',
            correo_contacto:'equipo@example.invalid',telefono_contacto:'+12025550199',
            observaciones:'[DATOS DEL LIBRO]\nAbril Ejemplo\n2 ADL\nFULDAY\n[/DATOS DEL LIBRO]'}};
    return {reserva_estadias:[estadia],servicios:[],
        notas:[{estadia_id:'estadia',reserva_id:'reserva',tipo:'administrativa',texto:'Full Day'}]};
}
function clienteSimulado(tablas){
    const referencias=new Map();
    return {
        auth:{getSession:async()=>({data:{session:{user:{id:cuenta}}}})},
        rpc:async(nombre,{p_enviar})=>{
            assert.equal(nombre,'haiku_libro_memoria_cuenta_v1');
            for(const x of p_enviar)referencias.set(JSON.stringify(x),x);
            return {data:{referencias:[...referencias.values()],parcial:false}};
        },
        from:tabla=>{
            assert.ok(Object.hasOwn(tablas,tabla),tabla);
            const q={select:columnas=>{
                if(tabla==='reserva_estadias')assert.match(columnas,/\bfullday_liberado_en\b/);
                return q;
            },in:()=>q,order:()=>q,lte:()=>q,gte:()=>q,
            range:async()=>({data:structuredClone(tablas[tabla])}),data:structuredClone(tablas[tabla])};
            return q;
        }
    };
}
async function abrir({partes=['F','ULDAY'],campo='notas_importantes',hoy=dia,editar,automatico,soloCuenta=false,probarLote}={}){
    const tablas=tablasH();
    const nodo={value:'',addEventListener(){}};
    const w={crypto:webcrypto,TextEncoder,AbortController,structuredClone,setTimeout,clearTimeout,
        setInterval:()=>0,clearInterval:()=>{},addEventListener(){},
        document:{documentElement:{dataset:{libroInformeReadonly:'1'}},getElementById:()=>nodo},
        haikuSesion:{auth:{id:cuenta},usuario:{activo:true},roles:['administrador']},
        haikuTienePermiso:()=>true,haikuSupabase:clienteSimulado(tablas)};
    w.window=w;
    const contexto=vm.createContext(w);
    for(const script of modulos)script.runInContext(contexto);
    const S=w.HAIKU_LIBRO_SEMANTICA;
    const actual=ficha(S,['F','ULLDAY']),anterior=ficha(S,partes);
    const cambio=campo==='observaciones_libro'?{campo,antes:['FULDAY'],ahora:['FULLDAY']}:
        {campo,antes:anterior.notas_importantes,ahora:actual.notas_importantes};
    const local={id:'local',tipo:'modificacion',actual,anterior,cambios:[cambio]};
    editar?.({local,tablas,estadia:tablas.reserva_estadias[0],S,diferencias:w.HAIKU_LIBRO_DIFERENCIAS_V1});
    const antes=structuredClone(tablas);
    let historial={version:1,ultima_lectura:{version:'a',dia:hoy},cambios:soloCuenta?[]:[local]};
    const estado=()=>({version:'a',generacion:2,cargado:true});
    const libro=w.HAIKU_LIBRO_RESERVA_V1={memoriaPersistente:true,listo:async()=>{},estado,
        leerCambiosDetectados:async()=>structuredClone(historial),
        guardarCambiosDetectados:async n=>{historial=structuredClone(n);},
        crearLectura:async()=>({estado,listarHojas:()=>[actual.hoja],consultarHojas:async()=>[
            {hoja:actual.hoja,cobertura:{geometria:true},reservas:[structuredClone(actual)]}]})};
    const d=w.HAIKU_LIBRO_DIFERENCIAS_V1;
    w.HAIKU_LIBRO_DIFERENCIAS_V1={...d,hoyChile:()=>hoy};
    // Sólo las referencias de las dos versiones del lector, sin detalle.
    await w.HAIKU_LIBRO_MEMORIA_CUENTA_V1.sincronizar(w,{cuenta,libro,hoy,ventana:d.ventanaActualizacion(hoy),
        vigente:()=>true,items:[actual,{...actual,notas_importantes:['F','ULLDAY']}].map(r=>({
            tipo:'modificacion',actual:r,cambios:[],fuente_vigente:{estado:'verificada'}}))});
    const api=w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1;
    let motivoAviso;
    if(automatico){
        const prev=automatico==='anterior'?[{...local,actual:anterior,cambios:[
            {campo:'notas_importantes',antes:[],ahora:[]}]}]:[];
        historial={version:1,cambios:prev};
        const hoja=r=>({hoja:r.hoja,cobertura:{geometria:true},reservas:[r],fechas:[dia,'2030-10-11']});
        const diff=d.comparar([hoja(anterior)],[hoja(actual)]);
        assert.equal(diff.modificadas.length,1);
        w.HAIKU_LIBRO_DIFERENCIAS_V1.compararUltimasVersiones=async()=>({...diff,hoy,
            ventana:d.ventanaActualizacion(hoy),libro_actual:{generacion:2}});
        const aviso=await api.obtenerResultadoAviso({soloBurbuja:true});
        if(automatico==='revisar'){
            assert.equal(aviso?.modificadas?.length,1);
            assert.equal(aviso.incorporacion?.listos?.length,0);
            motivoAviso=aviso.modificadas[0].motivoBurbuja;
            assert.ok(motivoAviso);
        }else assert.equal(aviso,null);
    }
    if(probarLote){
        await probarLote({w,api,historial,local});
        assert.deepEqual(tablas,antes);
        return;
    }
    const m=await api.obtenerMemoria();
    assert.equal(m.sincronizacion?.estado,'cuenta');
    assert.equal(m.incompleto,false);
    assert.deepEqual(tablas,antes);
    assert.equal(m.listos.length,0);
    if(motivoAviso)assert.equal(m.revisar[0]?.detalle,motivoAviso);
    return m.revisar;
}

test('Full Day con un alta y una edición de la misma nota mantiene un ingreso y una revisión, en ambos órdenes',async()=>{
    for(const invertir of [false,true])await abrir({
        editar({local,S}){
            Object.assign(local.actual,ficha(S,['F','ULLDAY // tina13:30 cortesía']));
            local.cambios[0].ahora=local.actual.notas_importantes;
        },
        async probarLote({w,api,historial,local}){
            historial.cambios.push({...structuredClone(local),tipo:'nueva',id:'alta',anterior:null});
            if(invertir)historial.cambios.reverse();
            const ingreso={estado:'hospedada',anterior:'confirmada',etiqueta:'Registrar ingreso',
                destino:{id:'estadia',reserva_id:'reserva',cabanas:{numero:6},
                    reservas:{titular_nombre:local.actual.titular},fecha_ingreso:dia,fecha_salida:dia}};
            w.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>null,estadosParaLote:()=>[ingreso]};
            for(let n=0;n<2;n++){
                const m=await api.obtenerMemoria();
                assert.equal(m.sincronizacion.estado,'cuenta');
                assert.equal(m.revisar.length,1);
                assert.match(m.revisar[0].detalle,/tina de cortesía a las 13:30/);
                assert.equal(m.listos.length,1,m.motivoEstadoPDF(ingreso));
                assert.equal(m.incluyeEstadoPDF(ingreso),true);
                const lote=m.seleccionar([m.listos[0].clave]).incorporacion;
                assert.equal(lote.listos.length,1);
                assert.deepEqual([...lote.listos[0].resumen],['Registrar ingreso','Cloudbeds']);
                assert.equal(lote.operacionesListas.length,0);
                assert.equal(lote.reservasListas.length,0);
            }
        }
    });
});

for(const [nombre,opciones] of [
    ['rótulo anterior partido',{}],
    ['rótulo anterior en un solo tramo',{partes:['FULDAY']}],
    ['cambio explícito en la glosa',{campo:'observaciones_libro'}],
    ['el lector anterior interpretó FULDAY como una noche',{editar:({local,diferencias})=>{
        // El error de ortografía afectaba también la salida calculada por el lector.
        Object.assign(local.anterior,{tipo_estadia:'alojamiento',noches:1,fecha_checkout:'2030-10-11'});
        const hoja=r=>({hoja:r.hoja,cobertura:{geometria:true},reservas:[r],fechas:[dia,'2030-10-11']});
        const d=diferencias.comparar([hoja(local.anterior)],[hoja(local.actual)]);
        assert.equal(d.modificadas.length,1);
        local.cambios=d.modificadas[0].cambios;
    }}],
    ['consulta del día anterior',{hoy:'2030-10-09'}],
    ['aviso automático y apertura manual',{automatico:'primera'}],
    ['historial previo con los tramos repetidos en la glosa',{automatico:'anterior'}],
    ['aviso automático con FULDAY sin separar',{automatico:'primera',partes:['FULDAY']}],
    ['consulta del día siguiente',{hoy:'2030-10-11'}]
]){
    test('Burbuja con FULDAY antiguo y FULLDAY vigente · '+nombre,async()=>{
        assert.equal((await abrir(opciones)).length,0);
    });
}
test('La burbuja automática y la manual mantienen el aviso si H tiene otro servicio',async()=>{
    const pendientes=await abrir({automatico:'revisar',editar:({tablas})=>{
        tablas.servicios.push({reserva_id:'reserva',estado_servicio:'programado'});
    }});
    assert.equal(pendientes.length,1);
});
for(const [nombre,editar] of [
    ['una glosa importada con otra indicación',({estadia})=>{
        estadia.reservas.observaciones=estadia.reservas.observaciones.replace('FULDAY','FULDAY\nPreparar batas');
    }],
    ['una indicación previa retirada del Libro',({local})=>{
        local.anterior.texto_original+=' // Entregar toallas';
    }],
    ['una nota real',({local,S})=>{
        Object.assign(local.actual,ficha(S,['F','ULLDAY // Preparar batas']));
        local.cambios[0].ahora=local.actual.notas_importantes;
        assert.ok(local.actual.notas_importantes.includes('Preparar batas'));
    }],
    ['un servicio pendiente',({tablas})=>tablas.servicios.push({reserva_id:'reserva',estado_servicio:'programado'})],
    ['una ocupación distinta',({estadia})=>{estadia.adultos=3;}],
    ['una fecha de salida distinta',({estadia})=>{estadia.fecha_salida='2030-10-11';}],
    ['la liberación del Full Day',({estadia})=>{estadia.fullday_liberado_en=dia;}]
]){
    test('La corrección del rótulo mantiene en revisión '+nombre,async()=>{
        const pendientes=await abrir({editar});
        assert.equal(pendientes.length,1);
        assert.equal(pendientes[0].cabana,6);
    });
}

// Una sola edición puede cambiar el color, el rótulo y la fecha que
// calculaba el lector anterior. Ejercitar la comparación real y la memoria.
function historialMixto({local,diferencias},previo={}){
    Object.assign(local.anterior,{tipo_estadia:'alojamiento',noches:1,fecha_checkout:'2030-10-11',
        estado_confirmacion:'pendiente_por_color'},previo);
    const hoja=r=>({hoja:r.hoja,cobertura:{geometria:true},reservas:[r],fechas:[dia,'2030-10-11']});
    const diff=diferencias.comparar([hoja(local.anterior)],[hoja(local.actual)]);
    assert.equal(diff.modificadas.length,1);
    local.cambios=diff.modificadas[0].cambios;
    assert.ok(local.cambios.some(x=>x.campo==='estado_confirmacion'));
}

for(const automatico of [false,'primera','anterior']){
    test('La confirmación resuelta y el rótulo no se reabren · '+(automatico||'manual'),async()=>{
        const filas=await abrir({automatico,editar:historialMixto});
        assert.equal(filas.length,0);
    });
}
for(const [nombre,partes] of [
    ['separador en rojo',['// FULDAY']],
    ['separador y letras en varios tramos',['// F','ULDAY']],
    ['separador de cierre',['FULDAY //']],
]){
    test('El color del separador no convierte el rótulo en nota · '+nombre,async()=>{
        assert.equal((await abrir({partes,automatico:'primera'})).length,0);
    });
}
for(const previo of [{huespedes_total:3},{adultos:1},{mascotas:1}]){
    test('El historial conserva la ocupación anterior ya conciliada · '+Object.keys(previo)[0],async()=>{
        const filas=await abrir({editar:datos=>historialMixto(datos,previo)});
        assert.equal(filas.length,0);
    });
}
test('Los tramos de la nota pueden estar unidos en un historial anterior',async()=>{
    const filas=await abrir({editar:({local})=>{local.cambios[0].antes=['FULDAY'];}});
    assert.equal(filas.length,0);
});
test('El otro equipo coteja el bloque importado aunque sólo tenga las referencias de cuenta',async()=>{
    assert.equal((await abrir({soloCuenta:true})).length,0);
    const filas=await abrir({soloCuenta:true,editar:({estadia})=>{
        estadia.reservas.observaciones=estadia.reservas.observaciones.replace('FULDAY','FULDAY // Preparar batas');
    }});
    assert.equal(filas.length,1);
    assert.match(filas[0].detalle,/notas/i);
});
test('Aviso automático y consulta manual explican la confirmación que aún difiere',async()=>{
    const filas=await abrir({automatico:'revisar',editar:datos=>{
        historialMixto(datos);
        datos.estadia.estado_estadia=datos.estadia.reservas.estado_reserva='pendiente';
    }});
    assert.match(filas[0].detalle,/confirmación/);
});
for(const [nombre,modificar,motivo] of [
    ['confirmación pendiente',({estadia})=>{estadia.estado_estadia=estadia.reservas.estado_reserva='pendiente';},/confirmaci/i],
    ['servicio agendado',({tablas})=>{tablas.servicios.push({reserva_id:'reserva',estado_servicio:'programado'});},/servicio/i],
    ['indicación real',({local})=>{local.anterior.texto_original+=' // Preparar batas';},/texto|nota/i],
    ['nota retirada en el historial',({local})=>{local.cambios.find(c=>c.campo==='notas_importantes').antes.push('Preparar batas');},/nota/i],
    ['otra indicación en H',({estadia})=>{estadia.reservas.observaciones=estadia.reservas.observaciones.replace('FULDAY','FULDAY // Flores');},/texto|nota/i],
]){
    test('El Full Day conserva y explica una diferencia real · '+nombre,async()=>{
        const filas=await abrir({editar:datos=>{historialMixto(datos);modificar(datos);}});
        assert.equal(filas.length,1);
        assert.match(filas[0].detalle,motivo);
        assert.doesNotMatch(filas[0].detalle,/Falta el detalle|Preparar batas|Flores|@/);
    });
}
