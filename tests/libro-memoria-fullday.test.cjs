'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {webcrypto} = require('node:crypto');
const S = require('../js/haiku-libro-semantica-v1.js');
const contexto = require('../js/haiku-libro-contexto-v1.js');
const {sincronizar} = require('../js/haiku-libro-memoria-cuenta-v1.js');
const {revalidarCambiosDetectados} = require('../js/haiku-libro-consultas-v1.js');

// Sólo datos sintéticos. La memoria guarda las referencias de ambas versiones,
// sin suministrar el texto anterior al segundo equipo.
const dia='2030-10-10', cuenta='pruebas';
function datos(){
    const titular='Abril Ejemplo';
    const runs=[{texto:titular+' // 2 ADL // ',font:{color:{rgb:'000000'}}},
        ...['F','ULLDAY'].map(texto=>({texto,font:{color:{rgb:'FF0000'}}}))];
    const texto_original=runs.map(r=>r.texto).join('');
    const formato=S.fuente({valor:texto_original,runs},[],titular);
    const ficha={id:'Oct30!C4',hoja:'Oct30',cabana:6,titular,fecha_checkin:dia,fecha_checkout:dia,
        tipo_estadia:'full_day',noches:0,geometria_inequivoca:true,adultos:2,ninos:null,huespedes_total:2,
        estado_confirmacion:'confirmada_por_color',estado_operativo:formato.estado,
        texto_original,formato,notas_importantes:formato.notas,servicios:[],menciones_servicio:[],
        pagos_pendientes:[],advertencias:[],pagos_sin_asociacion:[]};
    const h={id:'estadia',reserva_id:'reserva',fecha_ingreso:dia,fecha_salida:dia,cabanas:{numero:6},
        tipo_estadia:'fullday',estado_estadia:'confirmada',adultos:2,ninos:0,mascotas:0,
        reservas:{id:'reserva',titular_nombre:titular,estado_reserva:'confirmada',observaciones:'Visita Full Day'}};
    return {ficha,h,servicios:[]};
}
function crearLibro(ficha){
    return {crearLectura:async()=>({estado:()=>({generacion:2}),listarHojas:()=>[ficha.hoja],
        consultarHojas:async()=>[{hoja:ficha.hoja,cobertura:{geometria:true},reservas:[structuredClone(ficha)]}]})};
}
async function recuperar({ficha,parcial=false,previa=['F','ULLDAY'],extras=[],locales=[]}){
    const libro=crearLibro(ficha);
    const refs=[];
    const w={crypto:webcrypto,HAIKU_LIBRO_SEMANTICA:S,HAIKU_LIBRO_CONTEXTO_V1:contexto,
        haikuSesion:{auth:{id:cuenta}},haikuSupabase:{rpc:async(nombre,{p_enviar})=>{
            assert.equal(nombre,'haiku_libro_memoria_cuenta_v1');
            refs.push(...p_enviar);
            return {data:{referencias:p_enviar.length?[]:refs,parcial}};
        }}};
    const consultar=items=>sincronizar(w,{cuenta,libro,hoy:dia,ventana:{desde:dia,hasta:dia},vigente:()=>true,items});
    const versiones=[ficha,...(previa?[{...ficha,notas_importantes:previa}]:[]),...extras];
    await consultar(versiones.map(actual=>({tipo:'modificacion',actual,cambios:[],fuente_vigente:{estado:'verificada'}})));
    assert.ok(refs.every(x=>x.tipo==='revision'&&x.campos===0));
    const sync=await consultar([]);
    return sync.integrar(locales);
}
async function revisar(caso,registros){
    const tablas={reserva_estadias:[caso.h,...caso.otras||[]],servicios:caso.servicios};
    const antes=structuredClone(tablas);
    const cliente={auth:{getSession:async()=>({data:{session:{user:{id:cuenta}}}})},from:tabla=>{
        assert.ok(Object.hasOwn(tablas,tabla));
        const q={select:()=>q,in:()=>q,order:()=>q,range:async()=>({data:structuredClone(tablas[tabla])})};
        return q;
    }};
    const out=await revalidarCambiosDetectados(registros||await recuperar(caso),cliente);
    assert.deepEqual(tablas,antes);
    assert.deepEqual(out.reservas,[]);
    assert.ok(out.items.every(i=>i.accionable===false));
    return out;
}

test('el segundo equipo reconoce ambas lecturas del rótulo partido y omite sólo ese aviso',async()=>{
    const caso=datos(),registros=await recuperar(caso);
    assert.equal(registros.length,1);
    assert.equal(registros[0].rotuloFullDayVerificado,true);
    for(let i=0;i<2;i++){
        const out=await revisar(caso,registros);
        assert.deepEqual(out.items,[]);
        assert.deepEqual(out.resueltos,[registros[0].id]);
    }
});

test('una revisión sin evidencia exacta de ambas versiones nunca se oculta',async()=>{
    for(const cambio of [c=>c.previa=null,c=>c.previa=['Dejar batas'],c=>c.parcial=true,
        c=>c.extras=[{...c.ficha,notas_importantes:['Mantenimiento']}],
        c=>c.ficha.formato.fragmentos.pop(),c=>c.ficha.formato.fragmentos[1].color='000000']){
        const caso=datos();cambio(caso);
        const out=await revisar(caso);
        assert.equal(out.items.length,1);
        assert.deepEqual(out.resueltos,[]);
    }
});

test('una tercera lectura con tina de cortesía conserva el aviso y explica la hora sin agendar ni registrar el ingreso',async()=>{
    for(const texto of ['tina13:30 cortesía','TINAJA 9:15 de cortesía','Tina 25:00 de cortesía','Tina 13:30 cortesía cancelada']){
        const caso=datos(),actual=caso.ficha,anterior=structuredClone(actual);
        const runs=actual.formato.fragmentos.map(x=>({texto:x.texto,font:{color:{rgb:x.color}}}));
        runs.at(-1).texto+=' // '+texto;
        actual.texto_original=runs.map(x=>x.texto).join('');
        actual.formato=S.fuente({valor:actual.texto_original,runs},[],actual.titular);
        actual.notas_importantes=actual.formato.notas;
        caso.previa=null;
        caso.extras=[anterior,{...anterior,notas_importantes:['F','ULLDAY']}];
        const registros=await recuperar(caso);
        assert.ok(!registros[0].rotuloFullDayVerificado);
        const out=await revisar(caso,registros);
        assert.deepEqual(out.resueltos,[]);
        assert.equal(out.items.length,1);
        assert.deepEqual(out.items[0].actual.notas_importantes,[texto]);
        assert.equal(out.items[0].actual.estado_operativo,'sin_checkin');
        const aviso=out.items[0].alertaMemoria;
        if(texto.startsWith('tina13'))assert.match(aviso,/tina de cortesía a las 13:30.*si está agendada/);
        else if(texto.startsWith('TINAJA'))assert.match(aviso,/09:15/);
        else assert.doesNotMatch(aviso,/agendada|25:00|13:30/);
        assert.doesNotMatch(aviso,/tonel|jacuzzi|check-in/i);
    }
});

test('la misma marca en el PC se revalida sin retirar cambios de otras fuentes',async()=>{
    const caso=datos();
    const local={id:'local',tipo:'modificacion',actual:caso.ficha,anterior:structuredClone(caso.ficha),
        cambios:[],fuente_vigente:{estado:'verificada'}};
    caso.locales=[local];
    assert.deepEqual((await revisar(caso)).resueltos,['local']);
    local.cambios=[{campo:'observaciones_libro',antes:[],ahora:['Preparar batas']}];
    const out=await revisar(caso);
    assert.equal(out.items.length,1);
    assert.deepEqual(out.items[0].cambios[0].ahora,['Preparar batas']);
    assert.deepEqual(out.resueltos,[]);
});

test('el aviso depurado del PC conserva las mismas garantías que en el segundo equipo',async()=>{
    for(const desfasada of ['actual','anterior']){
        const caso=datos(),local={id:'local',tipo:'modificacion',actual:structuredClone(caso.ficha),
            anterior:structuredClone(caso.ficha)};
        local[desfasada].formato.notas=local[desfasada].notas_importantes=['F','ULLDAY'];
        local.cambios=[{campo:'notas_importantes',antes:local.anterior.notas_importantes,ahora:local.actual.notas_importantes}];
        caso.locales=await contexto.actualizarDesdeLibro([local],crearLibro(caso.ficha),{ventana:{desde:dia,hasta:dia}});
        assert.deepEqual(caso.locales[0].cambios,[{campo:'notas_importantes',antes:[],ahora:[]}]);
        const originales=structuredClone(caso.locales);
        const limpio=await revisar(caso);
        assert.deepEqual(limpio.resueltos,['local']);
        assert.equal(limpio.resueltosDetalle[0].motivo,'rotulo_full_day_verificado');
        assert.deepEqual(caso.locales,originales);
        caso.h.adultos=3;
        assert.equal((await revisar(caso)).items.length,1);
        caso.h.adultos=2;
        caso.locales[0].cambios.push({campo:'observaciones_libro',antes:[],ahora:['Preparar batas']});
        const real=await revisar(caso);
        assert.deepEqual(real.resueltos,[]);
        assert.deepEqual(real.items[0].cambios.find(x=>x.campo==='observaciones_libro').ahora,['Preparar batas']);
    }
});

test('una diferencia de identidad, reserva, ocupación o servicio conserva la revisión del Full Day',async()=>{
    for(const cambio of [c=>c.h.reservas.titular_nombre='Otro Ejemplo',c=>c.h.cabanas.numero=5,
        c=>c.h.fecha_salida='2030-10-11',c=>c.h.estado_estadia='pendiente',
        c=>c.h.reservas.estado_reserva='pendiente',c=>c.h.tipo_estadia='alojamiento',
        c=>c.h.fullday_liberado_en=dia,c=>c.h.adultos=3,c=>c.h.adultos=null,
        c=>Object.assign(c.h,{adultos:1,ninos:1}),c=>c.otras=[{...c.h,id:'otra'}],
        c=>c.servicios=[{reserva_id:c.h.reserva_id,estado_servicio:'programado'}],
        c=>c.ficha.pagos_pendientes=['Revisar pago'],c=>c.ficha.notas_importantes=['Dejar batas'],
        c=>c.ficha.servicios=[{concepto:'tonel',texto_original:'Tonel a las 15:00'}]]){
        const caso=datos();cambio(caso);
        const out=await revisar(caso);
        assert.equal(out.items.length,1,String(cambio));
        assert.deepEqual(out.resueltos,[]);
    }
});
