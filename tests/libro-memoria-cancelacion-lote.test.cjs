'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
require('../js/haiku-libro-semantica-v1.js');
require('../js/haiku-libro-diferencias-v1.js');
const {revalidarCambiosDetectados}=require('../js/haiku-libro-consultas-v1.js');
const {cancelacionParaLote}=require('../js/haiku-libro-cancelaciones-v1.js');

// El cliente y el Libro son dobles en memoria. Sólo se admite la RPC de
// cancelación y se registra cada intento, también las comprobaciones.
function entorno(estado='confirmada'){
    const r={id:'Dic35!F4',hoja:'Dic35',titular:'Alba Ríos',cabana:2,fecha_checkin:'2035-12-25',
        fecha_checkout:'2035-12-27',tipo_estadia:'alojamiento',noches:2,adultos:2,geometria_inequivoca:true,
        estado_operativo:'sin_checkin',analisis_titular:{estado:'identificado'},estado_confirmacion:'confirmada_por_color',
        advertencias:[],notas_importantes:[],servicios:[],menciones_servicio:[],pagos:[],pagos_pendientes:[]};
    const evidencia={titular:r.titular,cabana:r.cabana,fecha_checkin:r.fecha_checkin,noches:2,
        origen:{hoja:r.hoja,celda:'F40'},bloque:'CANCELACIONES'};
    const hoja={hoja:r.hoja,cobertura:{geometria:true},cancelaciones:[structuredClone(evidencia)],reservas:[]};
    const e={id:'estadia',estado_estadia:estado,cabana_id:'cab',cabanas:{numero:r.cabana},fecha_ingreso:r.fecha_checkin,
        fecha_salida:r.fecha_checkout,tipo_estadia:'alojamiento',checkin_realizado_en:null,checkout_realizado_en:null,
        fullday_liberado_en:null,adultos:2};
    const v={id:'reserva',titular_nombre:r.titular,grupo_reserva_id:null,estado_reserva:estado,estadias:[e]};
    const sistema={id:e.id,reserva_id:v.id,grupo_reserva_id:null,estado_reserva:estado,estado_operativo:estado,
        titular:r.titular,fecha_checkin:r.fecha_checkin,fecha_checkout:r.fecha_checkout,cabana:r.cabana,tipo_estadia:r.tipo_estadia};
    const registro={tipo:'cancelacion',id:'aviso',anterior:r,evidencia,actual:null,cambios:[]};
    const item={...registro,sistema,estado:'pendiente',accionable:false};
    const entorno={e,v,r,hoja,item,registro,reservas:[v],llamadas:[],permiso:true,usuario:'cuenta',generacion:5,version:'A'};
    const cliente={auth:{getSession:async()=>({data:{session:{user:{id:entorno.usuario}}}})},from:tabla=>{
        const q={select:campos=>{
            if(tabla==='reservas'){
                assert.match(campos,/grupo_reserva_id/);
                assert.match(campos,/checkin_realizado_en,checkout_realizado_en,fullday_liberado_en/);
            }
            return q;
        },eq:()=>q,in:()=>q,order:()=>q,lte:()=>q,gte:()=>q,range:async()=>{
            const datos=tabla==='reservas'?entorno.reservas:tabla==='reserva_estadias'?
                entorno.reservas.flatMap(a=>a.estadias.map(f=>({...f,reserva_id:a.id,reservas:a}))):[];
            return {data:structuredClone(datos)};
        }};
        return q;
    },rpc:async(nombre,args)=>{
        assert.equal(nombre,'haiku_libro_cancelacion_segura_lote_v1');
        entorno.llamadas.push(structuredClone(args));
        return entorno.respuesta||{data:{estado:args.p_confirmar?'cancelada':'listo'}};
    }};
    globalThis.haikuSupabase=cliente;
    globalThis.haikuSesion={auth:{id:'cuenta'}};
    globalThis.haikuTienePermiso=p=>entorno.permiso&&p==='reservas.cancelar';
    globalThis.HAIKU_LIBRO_RESERVA_V1={
        estado:()=>({version:entorno.version,generacion:entorno.generacion}),
        consultarHoja:async()=>structuredClone(hoja)
    };
    entorno.revisar=()=>revalidarCambiosDetectados([registro],cliente,{generacion:5,desdeBurbuja:true});
    entorno.proponer=()=>cancelacionParaLote(item,5);
    entorno.confirmaciones=()=>entorno.llamadas.map(x=>x.p_confirmar);
    return entorno;
}

test('el historial conserva sólo el destino único, sin seleccionarlo como una modificación ordinaria',async()=>{
    const h=entorno();
    const [unico]=(await h.revisar()).items;
    assert.equal(unico.sistema.reserva_id,'reserva');
    assert.equal(unico.accionable,false);
    assert.equal((await cancelacionParaLote(unico,5)).estado,'cancelada');
    h.reservas.push({...h.v,id:'otra',estadias:[{...h.e,id:'otra-estadia'}]});
    const [ambiguo]=(await h.revisar()).items;
    assert.equal(ambiguo.sistema,null);
    assert.equal(await cancelacionParaLote(ambiguo,5),null);
    assert.deepEqual(h.confirmaciones(),[false]);
});

test('la propuesta y la preparación sólo comprueban. Guardar confirma una única vez el destino mostrado',async()=>{
    for(const estado of ['confirmada','pendiente']){
        const h=entorno(estado),original=structuredClone(h.item);
        const opcion=await h.proponer();
        assert.deepEqual(h.confirmaciones(),[false]);
        assert.equal(opcion.estado,'cancelada');
        assert.equal(opcion.anterior,estado);
        assert.equal(opcion.etiqueta,'Cancelar reserva');
        assert.deepEqual(opcion.destino,{id:'estadia',reserva_id:'reserva',cabanas:{numero:2},
            reservas:{titular_nombre:h.r.titular},fecha_ingreso:h.r.fecha_checkin,fecha_salida:h.r.fecha_checkout});
        const propuesta=await opcion.preparar();
        assert.deepEqual(h.confirmaciones(),[false,false]);
        const dos=await Promise.allSettled([propuesta.guardar(),propuesta.guardar()]);
        assert.deepEqual(dos.map(x=>x.status),['fulfilled','rejected']);
        assert.equal(dos[0].value,'cancelada');
        assert.deepEqual(h.confirmaciones(),[false,false,true]);
        assert.deepEqual(h.llamadas[2],{...h.llamadas[0],p_confirmar:true});
        assert.deepEqual(h.item,original);
    }
});

test('una ausencia, una evidencia ambigua o una reserva con grupo o actividad nunca permiten cancelar',async()=>{
    for(const cambiar of [
        h=>h.item.tipo='retiro',h=>h.item.actual=h.r,h=>h.item.evidencia.bloque='NOTAS',
        h=>delete h.item.evidencia.noches,h=>h.hoja.cancelaciones=[],h=>h.hoja.reservas=[h.r],
        h=>h.hoja.cancelaciones.push(h.item.evidencia),h=>h.hoja.cobertura.geometria=false,
        h=>h.hoja.cancelaciones_por_identificar=[h.item.evidencia],h=>h.hoja.cancelaciones[0].origen.celda='F41',
        h=>h.r.reparto_grupo={clave:'G'},h=>h.r.analisis_titular.estado='ambiguo',h=>h.r.pagos=[{}],
        h=>h.r.servicios=[{}],h=>h.r.estado_operativo='hospedada',h=>h.item.alertaCloudbeds='Activa',
        h=>h.reservas.push({...h.v,id:'otra'}),h=>h.v.estadias.push({...h.e,id:'otra'}),
        h=>h.v.grupo_reserva_id='grupo-de-una-estadia',h=>delete h.v.grupo_reserva_id,
        h=>h.e.checkin_realizado_en='2035-12-25T14:00:00Z',h=>h.e.checkout_realizado_en='2035-12-27T14:00:00Z',
        h=>h.v.estado_reserva='hospedada',h=>h.e.estado_estadia='hospedada',h=>h.item.sistema.id='otra',
        h=>h.item.sistema.reserva_id='otra',h=>h.permiso=false,h=>h.usuario='otra',h=>h.generacion++
    ]){
        const h=entorno();
        cambiar(h);
        assert.equal(await h.proponer(),null,String(cambiar));
        assert.deepEqual(h.confirmaciones(),[],String(cambiar));
    }
});

test('un rechazo, una actividad o una RPC ausente dejan el caso en revisión',async()=>{
    for(const respuesta of [{data:{estado:'ya_coincide'}},{data:{estado:'revisar',motivo:'Abonos'}},
        {error:{code:'PGRST202'}},{data:null}]){
        const h=entorno();
        h.respuesta=respuesta;
        assert.equal(await h.proponer(),null);
        assert.deepEqual(h.confirmaciones(),[false]);
    }
});

test('si cambia el Libro, firma, destino, grupo, actividad, permisos o sesión se detiene tanto al preparar como al guardar',async()=>{
    for(const tarde of [false,true])for(const cambiar of [
        h=>h.e.id='otra',h=>h.v.id='otra',h=>h.e.cabana_id='otra',h=>h.v.telefono_contacto='0000000',
        h=>h.v.grupo_reserva_id='G',h=>h.e.checkin_realizado_en='2035-12-25T14:00:00Z',
        h=>h.hoja.cancelaciones[0].texto_original='Cambio en el Libro',h=>h.hoja.reservas=[h.r],
        h=>h.permiso=false,h=>h.usuario='otra',h=>h.generacion++,h=>h.version='B'
    ]){
        const h=entorno(),opcion=await h.proponer(),propuesta=tarde&&await opcion.preparar();
        cambiar(h);
        await assert.rejects(()=>tarde?propuesta.guardar():opcion.preparar(),String(cambiar));
        assert.ok(!h.confirmaciones().includes(true),String(cambiar));
    }
});
