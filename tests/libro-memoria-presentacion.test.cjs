// Casos ficticios. La memoria intercambia una referencia por cabaña, aunque
// el operador pueda revisar una sola vez una discrepancia común al grupo.
'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const vm=require('node:vm'),fs=require('node:fs');
const fuente=fs.readFileSync(require.resolve('../js/supabase-asistente-libro-actualizacion-v1.js'),'utf8');
const diferencias=require('../js/haiku-libro-diferencias-v1.js');
const motivo='Grupo de cabañas 2, 4 · Confirmación distinta. Libro confirmada · Cloudbeds pendiente';
const reserva=cabana=>({id:'Sep26!B'+cabana,cabana,titular:'Persona Ejemplo',
    fecha_checkin:'2026-09-12',fecha_checkout:'2026-09-16',tipo_estadia:'alojamiento'});
function grupo(cabana){
    return {...reserva(cabana),reparto_grupo:{clave:'grupo-prueba',cabanas:[2,4],conflicto:false},
        huespedes_total:2,huespedes_grupo:4};
}
function entorno({nuevas=[],operaciones=[],informe,recuerdo}){
    const hoy='2026-09-11',nodo={value:'',addEventListener(){}},compartidas=[];
    let registro={version:1,cambios:[]};
    const w={document:{getElementById:()=>nodo},addEventListener(){},
        haikuSesion:{auth:{id:'u'},usuario:{activo:true},roles:['administrador']},
        haikuTienePermiso:()=>true,haikuSupabase:{auth:{getUser:async()=>({data:{user:{id:'u'}}})}},
        HAIKU_LIBRO_RESERVA_V1:{memoriaPersistente:true,listo:async()=>{},
            estado:()=>({version:'libro',generacion:1,cargado:true}),
            leerCambiosDetectados:async()=>structuredClone(registro),
            guardarCambiosDetectados:async n=>{registro=structuredClone(n);}},
        HAIKU_LIBRO_DIFERENCIAS_V1:{...diferencias,hoyChile:()=>hoy,
            compararUltimasVersiones:async()=>({estado:'ok',libro_actual:{generacion:1},
                nuevas:nuevas.map(actual=>({actual})),
                modificadas:operaciones.map(x=>({actual:x.reserva,cambios:[{campo:'servicios',antes:[],ahora:[x.servicio]}]}))})},
        HAIKU_LIBRO_CONTEXTO_V1:{
            actualizarDesdeLibro:async xs=>xs.map(x=>({...x,fuente_vigente:{estado:'verificada'}})),
            enriquecer:async xs=>xs},
        HAIKU_LIBRO_CONSULTAS:{
            revalidarCambiosDetectados:async xs=>({
                items:xs.map(x=>({...x,accionable:true,...(recuerdo?{alertaMemoria:recuerdo}:{})})),
                serviciosContexto:operaciones,revisionServicios:{reservas:operaciones.map(x=>x.reserva)},
                comparacion:[],resueltos:[]})},
        HAIKU_CLOUDBEDS_COTEJO_V1:{consultar:r=>informe&&r.reparto_grupo?{estado:'conflicto',motivo:informe}:null},
        HAIKU_LIBRO_MEMORIA_CUENTA_V1:{sincronizar:async(_,datos)=>{
            compartidas.push(...datos.items.map(i=>i.actual.cabana));return {estado:'cuenta'};
        }}};
    vm.runInNewContext(fuente,{window:w,structuredClone,console,setTimeout,clearTimeout});
    return {api:w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1,compartidas};
}
const servicio={canonico:true,estado:'revisar',item_id:'ejemplo',reserva:reserva(6),
    servicio:{concepto:'tonel',texto_original:'Contenido privado'},
    lectura:{hora:'18:00:00',fecha:null,razones:['Falta una fecha inequívoca del servicio; no usar la fecha de entrada.']}};
test('El servicio indica hora y dato faltante en la lista y la burbuja, sin asumir la noche',async()=>{
    const {api}=entorno({operaciones:[servicio]});
    const m=await api.obtenerMemoria(),a=await api.obtenerResultadoAviso({soloBurbuja:true});
    assert.equal(m.revisar[0].detalle,'Tonel de madera · 18:00 · Confirma el día.');
    assert.equal(a.modificadas[0].motivoBurbuja,m.revisar[0].detalle);
    assert.equal(m.listos.length,0);
    assert.equal(m.seleccionar(['l0']),null);
    assert.equal(api.puedeIncorporar(a),false);
});
test('Si ya se conoce el día, la revisión pide únicamente la hora ausente',async()=>{
    const {api}=entorno({operaciones:[{...servicio,lectura:{fecha:'2026-09-14',hora:null,
        razones:['Falta un horario inequívoco del servicio.']}}]});
    const m=await api.obtenerMemoria();
    assert.equal(m.revisar[0].detalle,'Tonel de madera · Confirma la hora.');
});
test('La cantidad de huéspedes no resuelve por sí sola el uso del tonel',async()=>{
    const lectura={hora:'18:00',razones:[...servicio.lectura.razones,
        'Falta indicar cuántas personas usarán la tinaja y la reserva no permite inferirlo.']};
    const {api}=entorno({operaciones:[{...servicio,reserva:{...reserva(6),huespedes_total:3},lectura}]});
    const m=await api.obtenerMemoria();
    assert.equal(m.revisar[0].detalle,'Tonel de madera · 18:00 · Confirma el día y la cantidad de personas.');
    assert.equal(m.listos.length,0);
});
test('Agrupa la revisión de confirmación pero mantiene ambas referencias y las excluye de la selección',async()=>{
    const {api,compartidas}=entorno({nuevas:[grupo(4),grupo(2),reserva(9)],informe:motivo});
    const m=await api.obtenerMemoria();
    assert.deepEqual(compartidas.sort(),[2,4,9]);
    assert.equal(m.revisar.length,1);
    assert.equal(m.revisar[0].cabana,'2, 4');
    assert.equal(m.revisar[0].detalle,'Confirmación distinta. Libro confirmada · Cloudbeds pendiente');
    assert.equal(m.revisar[0].item,undefined);
    assert.deepEqual(Array.from(m.vistaBurbuja().nuevas,x=>x.actual.cabana).sort(),[2,4,9]);
    assert.deepEqual(Array.from(m.seleccionar(['l0']).nuevas,x=>x.actual.cabana),[9]);
    assert.equal(m.seleccionar(['l0','l1']),null);
});
test('La alerta compartida del informe conserva su fecha y sigue sin permitir la incorporación',async()=>{
    const recuerdo=motivo+' · Detectado el 11/09/2026 a las 16:05 (Cloudbeds PDF)';
    const {api}=entorno({nuevas:[grupo(2),grupo(4)],recuerdo});
    const m=await api.obtenerMemoria();
    assert.equal(m.revisar.length,1);
    assert.match(m.revisar[0].detalle,/Detectado el 11\/09\/2026 a las 16:05 \(Cloudbeds PDF\)$/);
    assert.equal(m.seleccionar(['l0']),null);
});
test('Un nombre idéntico o un grupo incompleto nunca bastan para combinar alertas',async()=>{
    const {api}=entorno({});
    const fila=(cabana,cambios={},detalle=motivo)=>({cabana,detalle,item:{tipo:'nueva',actual:{...grupo(cabana),...cambios},alertaCloudbeds:detalle}});
    for(const b of [fila(2),fila(4,{titular:'Otra persona'}),fila(4,{fecha_checkout:'2026-09-17'}),
        fila(4,{reparto_grupo:null}),fila(4,{reparto_grupo:{...grupo(4).reparto_grupo,conflicto:true}}),
        fila(4,{},'Hay que revisar la fecha'),fila(4,{},motivo+' · Informe del 11/09/2026')]){
        assert.equal(api.agruparConfirmaciones([fila(2),b]).length,2);
    }
    assert.equal(api.agruparConfirmaciones([fila(2)])[0].cabana,2);
});
