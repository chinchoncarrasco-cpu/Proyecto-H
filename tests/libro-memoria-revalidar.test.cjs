'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { entorno } = require('./fixtures/libro-servicio-manual.cjs');
const S = globalThis.HAIKU_LIBRO_SEMANTICA = require('../js/haiku-libro-semantica-v1.js');
const Q = require('../js/haiku-libro-consultas-v1.js');

// Todo permanece en memoria. Usamos el clasificador real con las tablas de prueba.
function memoria(texto = '1 HORA JACUZZI CORTESIA A LAS 22:00 // DEJAR BATAS') {
    const {state,c} = entorno(), db = c.haikuSupabase;
    globalThis.HAIKU_LIBRO_SERVICIOS_SCOPE_V2 = c.HAIKU_LIBRO_SERVICIOS_SCOPE_V2;
    db.auth.getSession = async () => ({data:{session:{user:{id:state.usuario}}}});
    const llamadas = [], from = db.from;
    db.from = tabla => {
        llamadas.push(tabla);
        const q = from(tabla);
        q.order = () => q;
        q.range = (a,b) => q.then(x=>({...x,data:x.data.slice(a,b+1)}));
        return q;
    };
    const estadia = state.db.reserva_estadias[0];
    Object.assign(estadia,{adultos:2,ninos:0,mascotas:0,reservas:state.db.reservas[0],cabanas:state.db.cabanas[0]});
    state.db.reserva_estadias = [estadia];
    const actual = {...state.reservas[0],id:'Oct26!C4',ninos:0,mascotas:0,texto_original:texto,
        servicios:S.servicios(texto,{origen_campo:'notas_reserva'}),estado_operativo:'sin_checkin',
        estado_confirmacion:'confirmada_por_color',notas_importantes:[],pagos:[],pagos_sin_asociacion:[],
        pagos_pendientes:[],advertencias:[]};
    const registro = {tipo:'nueva',id:'alta',detectado_en:'2026-10-05T12:00:00Z',
        fuente_vigente:{estado:'verificada',generacion:8},actual,anterior:null,cambios:[]};
    const revisar = async (registros = [registro]) => {
        const copia = structuredClone(registros);
        const resultado = await Q.revalidarCambiosDetectados(registros,db,{generacion:8});
        assert.deepEqual(structuredClone(registros),copia);
        assert.equal(state.escrituras.length,0);
        return resultado;
    };
    return {state,db,estadia,registro,llamadas,revisar};
}

test('un alta cubierta por el informe mantiene el servicio pendiente sin volver a crear la reserva',async()=>{
    const h = memoria();
    const out = await h.revisar();
    assert.deepEqual(out.resueltos,[]);
    assert.equal(out.items.length,1);
    assert.equal(out.items[0].tipo,'modificacion');
    assert.deepEqual(out.items[0].cambios.map(c=>c.campo),['servicios']);
    assert.equal(out.reservas.length,0);
    assert.equal(out.revisionServicios.reservas.length,1);
    assert.equal(out.serviciosContexto[0].estado,'faltante');
    assert.equal(out.notasContexto[0].estado,'faltante');
});

test('el servicio guardado desaparece del aviso y se conserva la nota hasta que también exista',async()=>{
    const h = memoria(), e=h.estadia;
    h.state.db.servicios.push({id:'jacuzzi1',reserva_id:e.reserva_id,estadia_id:e.id,
        fecha_servicio:e.fecha_ingreso,hora_inicio:'22:00',hora_fin:'23:00',estado_servicio:'programado',
        total:0,precio_unitario_aplicado:0,tipo_cobro:'cortesia',cantidad:1,personas:2,
        catalogo_servicios:{codigo:'tinajaJacuzzi',nombre:'Jacuzzi'}});
    const parcial = await h.revisar();
    assert.equal(parcial.serviciosContexto[0].estado,'en_sistema');
    assert.equal(parcial.notasContexto[0].estado,'faltante');
    assert.equal(parcial.items[0].cambios[0].proyecto,'Nota por revisar: DEJAR BATAS');
    h.state.db.notas.push({id:'nota1',texto:'Dejar batas',reserva_id:e.reserva_id,estadia_id:e.id});
    for(let i=0;i<2;i++){
        const completo = await h.revisar();
        assert.deepEqual(completo.resueltos,['alta']);
        assert.deepEqual(completo.items,[]);
        assert.deepEqual(completo.revisionServicios.reservas,[]);
    }
    assert.ok(h.llamadas.every(tabla=>['reserva_estadias','servicios','notas'].includes(tabla)));
});

test('una instrucción operativa se compara aun cuando el alta no trae servicios',async()=>{
    const h = memoria('DEJAR BATAS');
    assert.equal(h.registro.actual.servicios.length,0);
    const out = await h.revisar();
    assert.equal(out.notasContexto[0].estado,'faltante');
    assert.equal(out.items[0].cambios[0].proyecto,'Nota por revisar: DEJAR BATAS');
});

test('un cambio de estado ya aplicado no genera una nota con el titular, PAX o Webpay',async()=>{
    const h = memoria('Javiera Barrera // 2 PAX // Webpay');
    h.registro.cambios=[{campo:'estado_confirmacion',antes:'pendiente_por_color',ahora:'confirmada_por_color'}];
    const out=await h.revisar();
    assert.deepEqual(out.resueltos,['alta']);
    assert.deepEqual(out.items,[]);
    assert.deepEqual(out.notasContexto,[]);
    assert.deepEqual(h.llamadas,['reserva_estadias']);
});

test('una salida terminada no origina avisos nuevos y una fuente no vigente exige revisión',async()=>{
    const h=memoria();
    h.estadia.estado_estadia='checked_out';
    const terminado=await h.revisar();
    assert.deepEqual(terminado.resueltos,['alta']);
    assert.deepEqual(terminado.items,[]);
    h.registro.fuente_vigente.estado='no_disponible';
    const sinFuente=await h.revisar();
    assert.deepEqual(sinFuente.resueltos,[]);
    assert.equal(sinFuente.items[0].estado,'revision');
    assert.equal(sinFuente.items[0].accionable,false);
    assert.deepEqual(sinFuente.revisionServicios.reservas,[]);
});

test('un registro incompleto no hereda la coincidencia del siguiente registro válido',async()=>{
    const h=memoria('');
    const incompleto={...h.registro,id:'incompleto',actual:{...h.registro.actual,id:'Oct26!C3',titular:''}};
    const out=await h.revisar([incompleto,h.registro]);
    assert.deepEqual(out.resueltos,['alta']);
    assert.equal(out.items[0].id,'incompleto');
    assert.equal(out.items[0].estado,'revision');
    assert.equal(out.items[0].accionable,false);
});

test('tres adultos y un niño frente a cinco personas conserva la alerta antes de ofrecer servicios',async()=>{
    const h=memoria();
    Object.assign(h.registro.actual,{adultos:3,ninos:1});
    Object.assign(h.estadia,{adultos:null,ninos:null,huespedes_total:5});
    const pendiente=await h.revisar();
    assert.match(pendiente.items[0].alertaOcupacion,/4 huéspedes.*5/);
    assert.equal(pendiente.items[0].accionable,false);
    assert.deepEqual(pendiente.resueltos,[]);
    assert.deepEqual(pendiente.revisionServicios.reservas,[]);
    h.estadia.huespedes_total=4;
    const corregido=await h.revisar();
    assert.equal(corregido.items[0].alertaOcupacion,undefined);
    assert.equal(corregido.revisionServicios.reservas.length,1);
    assert.equal(corregido.serviciosContexto[0].estado,'faltante');
});

test('dos desgloses con totales distintos se revisan aunque no haya un cambio de edades declarado',async()=>{
    for(const texto of ['', 'DEJAR BATAS']){
        const h=memoria(texto);
        Object.assign(h.registro.actual,{adultos:3,ninos:1});
        Object.assign(h.estadia,{adultos:5,ninos:0});
        const pendiente=await h.revisar();
        assert.match(pendiente.items[0]?.alertaOcupacion,/4 huéspedes.*5/);
        assert.equal(pendiente.items[0].accionable,false);
        assert.deepEqual(pendiente.resueltos,[]);
        assert.deepEqual(pendiente.revisionServicios.reservas,[]);
        h.estadia.adultos=4;
        const corregido=await h.revisar();
        assert.equal(corregido.items[0]?.alertaOcupacion,undefined);
        assert.equal(corregido.revisionServicios.reservas.length,texto?1:0);
        if(!texto)assert.deepEqual(corregido.resueltos,['alta']);
    }
});

function salida(dias){
    const h=memoria('DEJAR BATAS'), r=h.registro;
    const hoy=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago'}).format(new Date());
    const fin=S.sumarDias(hoy,dias), inicio=S.sumarDias(fin,-1);
    Object.assign(h.estadia,{fecha_ingreso:inicio,fecha_salida:fin,estado_estadia:'hospedada'});
    h.estadia.reservas.estado_reserva='hospedada';
    Object.assign(r.actual,{fecha_checkin:inicio,fecha_checkout:fin,estado_operativo:'checked_out'});
    r.tipo='modificacion';
    r.anterior={...r.actual,estado_operativo:'hospedada',servicios:[]};
    r.cambios=[{campo:'estado_operativo',antes:'hospedada',ahora:'checked_out'},
        {campo:'servicios',antes:[],ahora:r.actual.servicios,operacionesAlta:true}];
    return h;
}

test('una nota junto a una salida vencida con H hospedada no oculta el conflicto ni se ofrece para guardar',async()=>{
    const h=salida(-1);
    const pendiente=await h.revisar(), item=pendiente.items[0];
    assert.equal(item.alertaSalida,'El Libro indica salida y en Proyecto H sigue hospedado.');
    assert.deepEqual(item.revision.motivos,[item.alertaSalida]);
    assert.equal(item.estado,'revision');
    assert.equal(item.accionable,false);
    assert.equal(item.sistema.estado_operativo,'hospedada');
    assert.deepEqual(item.cambios.map(c=>c.campo),['estado_operativo','servicios']);
    assert.deepEqual(pendiente.resueltos,[]);
    assert.deepEqual(pendiente.reservas,[]);
    assert.deepEqual(pendiente.revisionServicios.reservas,[]);
    h.estadia.estado_estadia=h.estadia.reservas.estado_reserva='checked_out';
    h.state.db.notas.push({id:'nota1',texto:'Dejar batas',reserva_id:h.estadia.reserva_id,estadia_id:h.estadia.id});
    const corregido=await h.revisar();
    assert.deepEqual(corregido.items,[]);
    assert.deepEqual(corregido.resueltos,['alta']);
});

test('la salida de hoy en Chile sigue su flujo habitual aunque incluya una nota',async()=>{
    const out=await salida(0).revisar();
    assert.equal(out.items[0].alertaSalida,undefined);
    assert.equal(out.revisionServicios.reservas.length,1);
});

function salidaVerificada(){
    const h=salida(-1);
    Object.assign(h.registro.actual,{geometria_inequivoca:true,analisis_titular:{estado:'identificado'}});
    h.burbuja=()=>Q.revalidarCambiosDetectados([h.registro],h.db,{generacion:8,desdeBurbuja:true});
    return h;
}

test('Una salida vencida verificada se ofrece en el lote habitual sin aplicar las notas o los servicios',async t=>{
    const previo=globalThis.HAIKU_CLOUDBEDS_COTEJO_V1;
    t.after(()=>globalThis.HAIKU_CLOUDBEDS_COTEJO_V1=previo);
    for(const pdf of [false,true]){
        globalThis.HAIKU_CLOUDBEDS_COTEJO_V1=pdf?{consultar:()=>({estado:'revisar',pdf:true,salidaVerificada:true})}:undefined;
        const h=salidaVerificada(), original=structuredClone(h.registro);
        const out=await h.burbuja(),[item]=out.items;
        assert.equal(item.salidaLibro,pdf?'libro_pdf':'libro');
        assert.equal(item.accionable,true);
        assert.deepEqual(item.cambios.map(x=>x.campo),['estado_operativo']);
        assert.deepEqual(out.revisionServicios.reservas,[]);
        assert.equal(out.reservas[0].estado_operativo,'checked_out');
        for(const k of ['servicios','pagos','notas_importantes'])assert.deepEqual(out.reservas[0][k],[]);
        assert.equal(out.reservas[0]._omitirActualizacionNotas,true);
        assert.deepEqual(structuredClone(h.registro),original);
        assert.equal(h.state.escrituras.length,0);
    }
});

test('No ofrecer la salida con conflicto, grupo, fuente insegura o cambio de fechas',async t=>{
    const previo=globalThis.HAIKU_CLOUDBEDS_COTEJO_V1;
    t.after(()=>globalThis.HAIKU_CLOUDBEDS_COTEJO_V1=previo);
    for(const mutar of [
        h=>h.estadia.adultos=5,h=>h.estadia.reservas.grupo_reserva_id='grupo',
        h=>h.registro.actual.geometria_inequivoca=false,h=>h.registro.actual.analisis_titular.estado='dudoso',
        h=>h.registro.cambios.push({campo:'fecha_checkout',antes:'2020-10-15',ahora:h.registro.actual.fecha_checkout}),
        h=>h.registro.fuente_vigente.estado='ambigua',h=>h.registro.actual.advertencias=['Fecha incierta'],
        h=>h.registro.alertaMemoria='Cambio pendiente',
        ()=>globalThis.HAIKU_CLOUDBEDS_COTEJO_V1={consultar:()=>({pdf:true,salidaEnDuda:true})}
    ]){
        const h=salidaVerificada();
        mutar(h);
        const out=await h.burbuja();
        assert.ok(!out.items.some(i=>i.salidaLibro||i.accionable),String(mutar));
        assert.deepEqual(out.reservas,[]);
        assert.equal(h.state.escrituras.length,0);
    }
});

test('una salida vencida y una ocupación contradictoria generan un solo caso con ambos motivos',async()=>{
    const h=salida(-1);
    Object.assign(h.registro.actual,{adultos:3,ninos:1});
    h.estadia.adultos=5;
    const out=await h.revisar(), item=out.items[0];
    assert.equal(out.total,1);
    assert.match(item.alertaSalida,/sigue hospedado/);
    assert.match(item.alertaOcupacion,/4 huéspedes.*5/);
    assert.deepEqual(item.revision.motivos,[item.alertaSalida,item.alertaOcupacion]);
    assert.deepEqual(out.revisionServicios.reservas,[]);
});

test('un alta con salida ya registrada no se reabre por comparar desgloses históricos',async()=>{
    const h=memoria();
    Object.assign(h.registro.actual,{estado_operativo:'checked_out',adultos:3,ninos:1});
    Object.assign(h.estadia,{estado_estadia:'checked_out',adultos:5});
    const terminado=await h.revisar();
    assert.deepEqual(terminado.resueltos,['alta']);
    assert.deepEqual(terminado.items,[]);
});

test('Revisión recuperada sin historial no autoriza crear ni actualizar y se cierra al coincidir la nota',async()=>{
    const h=memoria('Dejar batas'),r=h.registro;
    Object.assign(r,{alertaMemoria:'Revisión pendiente',requiereInformeCompleto:true,tipo:'modificacion'});
    r.actual.notas_importantes=['Dejar batas'];
    r.anterior=structuredClone(r.actual);
    const faltante=await h.revisar();
    assert.equal(faltante.items.length,1);
    assert.equal(faltante.items[0].accionable,false);
    assert.equal(faltante.items[0].alertaMemoria,'Revisión pendiente');
    assert.deepEqual(faltante.reservas,[]);
    assert.deepEqual(faltante.revisionServicios.reservas,[]);
    h.estadia.reservas.observaciones='Dejar batas';
    assert.deepEqual((await h.revisar()).resueltos,[r.id]);
});
test('Una alerta recuperada sin ficha en Proyecto H no se puede preparar como alta',async()=>{
    const h=memoria('');
    h.registro.alertaMemoria='Revisar el informe';
    h.state.db.reserva_estadias=[];
    const pendiente=await h.revisar();
    assert.equal(pendiente.items.length,1);
    assert.equal(pendiente.items[0].accionable,false);
    assert.deepEqual(pendiente.reservas,[]);
});
