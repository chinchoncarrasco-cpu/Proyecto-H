'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
globalThis.HAIKU_LIBRO_SEMANTICA=require('../js/haiku-libro-semantica-v1.js');
require('../js/haiku-libro-resoluciones-v1.js');
const Q=require('../js/haiku-libro-consultas-v1.js');

// Ficha sintética y servidor de sólo lectura. El cotejo del lector se prueba
// aparte: aquí verificamos qué puede hacer la burbuja con su resultado.
function prueba(){
    const actual={
        id:'May28!B3',hoja:'May28',coordenadas_origen:{hoja:'May28',celda:'B3'},cabana:2,
        titular:'Amalia Robles',analisis_titular:{estado:'identificado'},texto_original:'Amalia Robles',
        fecha_checkin:'2028-05-01',fecha_checkout:'2028-05-03',fecha_ingreso_libro:'2028-04-20',
        tipo_estadia:'alojamiento',noches:2,geometria_inequivoca:true,estado_operativo:'sin_checkin',
        estado_confirmacion:'pendiente_por_color',adultos:null,ninos:null,huespedes_total:null,mascotas:null,
        servicios:[],notas_importantes:[],pagos:[],pagos_pendientes:[],pagos_sin_asociacion:[],advertencias:[]
    };
    const registro={id:'alta',tipo:'nueva',fuente_vigente:{estado:'verificada'},actual,anterior:null,cambios:[]};
    const h={registro,actual,memoria:true,crear:true,cuenta:'operador',lecturas:0,escrituras:0,
        pdf:{estado:'revisar',pdf:true,totalSugerido:2,leido:Date.now()}};
    Object.assign(globalThis,{
        catalogoCabanasReserva:{2:{capacidad:3}},haikuSesion:{auth:{id:h.cuenta}},
        haikuTienePermiso:p=>p==='reservas.ver'||p==='reservas.crear'&&h.crear,
        HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1:{permisoMemoria:()=>h.memoria},
        HAIKU_CLOUDBEDS_COTEJO_V1:{consultar:()=>h.pdf},
        HAIKU_LIBRO_RESERVA_V1:{estado:()=>({generacion:5,version:'a'.repeat(64)})}
    });
    const cliente={
        auth:{getSession:async()=>({data:{session:{user:{id:h.cuenta}}}})},
        from(){
            const q={select:()=>q,in:()=>q,eq:()=>q,lte:()=>q,gte:()=>q,order:()=>q,range:async()=>({data:[]})};
            return q;
        },
        async rpc(nombre,{p_identidades}){
            if(nombre!=='haiku_libro_leer_resoluciones_v1'){
                h.escrituras++;
                throw Error('Esta prueba no debe escribir datos.');
            }
            h.lecturas++;
            if(h.fallo)return {error:{message:'Sin conexión'}};
            return {data:h.manual?p_identidades.map(identidad=>({identidad,campo:'ocupacion',id:'resuelta',
                valor_confirmado:{adultos:2,ninos:0,mascotas:0}})):[]};
        }
    };
    h.cliente=cliente;
    h.revisar=async(desdeBurbuja=true,entradas=[registro])=>{
        const antes=structuredClone(entradas);
        const out=await Q.revalidarCambiosDetectados(entradas,cliente,{generacion:5,desdeBurbuja});
        assert.deepEqual(entradas,antes);
        assert.equal(h.escrituras,0);
        return out;
    };
    const decisiones=new Map(),aprobados=new Set();
    h.preparar=out=>Q.prepararIncorporacion(out,decisiones,aprobados,cliente);
    h.confirmar=(out,plan)=>Q.confirmarIncorporacion(out,decisiones,aprobados,plan,cliente);
    return h;
}

test('alta individual con PDF vigente: muestra el total y lo prepara sin edades ni cambios de fuente',async()=>{
    const h=prueba(),out=await h.revisar();
    const [item]=out.items;
    assert.equal(item.accionable,true);
    assert.deepEqual(item.vistaIncorporacion.campos.filter(c=>c.etiqueta==='Huéspedes (PDF)'),
        [{etiqueta:'Huéspedes (PDF)',propuesto:'2'}]);
    const plan=await h.preparar({...out,reservas:out.reservas.slice()});
    const alta=plan.items.find(i=>i.seleccionado);
    assert.equal(alta.categoria,'nuevas');
    const [estadia]=alta.payload.estadias;
    assert.deepEqual([estadia.datos.huespedes_total,estadia.datos.adultos,estadia.datos.ninos],[2,null,null]);
    assert.equal(estadia.ocupacion_manual,undefined);
    for(const r of [h.actual,item.actual,out.reservas[0],out.comparacion[0].libro]){
        assert.equal(r.huespedes_total,null);
        assert.equal(r.resolucion_manual,undefined);
    }
    assert.equal(h.escrituras,0);
    assert.equal(h.lecturas,2);
});

test('la consulta normal, otro equipo y los casos dudosos no reciben el total del PDF',async()=>{
    const normal=prueba();
    assert.equal((await normal.revisar(false)).items[0].accionable,false);
    assert.equal(normal.lecturas,0);
    for(const escenario of [
        h=>h.pdf=null,h=>h.pdf.pdf=false,h=>h.pdf.estado='conflicto',h=>h.pdf.totalSugerido=4,
        h=>h.pdf.totalSugerido=0,h=>h.crear=false,h=>h.memoria=false,h=>h.fallo=true,h=>h.manual=true,
        h=>h.actual.huespedes_grupo=3,h=>h.actual.ocupacion_contradictoria=true,
        h=>h.registro.fuente_vigente.estado='sin_verificar',h=>h.registro.alertaMemoria='Anterior',
        h=>h.registro.alertaCloudbeds='Otra cifra',h=>h.registro.requiereConfirmarEstadia=true
    ]){
        const h=prueba();
        escenario(h);
        assert.equal((await h.revisar()).items[0]?.accionable,false,String(escenario));
    }
});

test('dos cabañas del mismo grupo no se completan con un total individual',async()=>{
    const h=prueba(),otra=structuredClone(h.registro);
    otra.id='segunda';
    Object.assign(otra.actual,{cabana:3,id:'May28!B4',coordenadas_origen:{hoja:'May28',celda:'B4'}});
    const out=await h.revisar(true,[h.registro,otra]);
    assert.deepEqual(out.items.map(i=>i.accionable),[false,false]);
    assert.equal(h.lecturas,0);
});

test('la preparación y la confirmación detienen cualquier cambio del respaldo o resolución superpuesta',async()=>{
    for(const escenario of [
        h=>h.pdf=null,h=>h.pdf.totalSugerido=3,h=>h.pdf.leido++,h=>h.crear=false,
        h=>h.memoria=false,h=>h.manual=true,()=>globalThis.haikuSesion.auth.id='otra'
    ]){
        const h=prueba(),out=await h.revisar(),plan=await h.preparar(out);
        escenario(h);
        await assert.rejects(h.preparar(out),/respaldo de huéspedes/,String(escenario));
        await assert.rejects(h.confirmar(out,plan),/respaldo de huéspedes/,String(escenario));
        assert.equal(h.escrituras,0);
    }
});

function grupoDePrueba(){
    const h=prueba();
    h.pdf={estado:'coincide',pdf:true};
    globalThis.catalogoCabanasReserva[3]={capacidad:5};
    globalThis.HAIKU_CLOUDBEDS_COTEJO_V1.verificarGrupoNuevo=rs=>Boolean(h.pdf)&&rs.length===2;
    h.fichas=[2,3].map((cabana,i)=>{
        const x=structuredClone(h.registro);
        x.id='alta'+cabana;
        Object.assign(x.actual,{id:'May28!B'+(cabana+1),coordenadas_origen:{hoja:'May28',celda:'B'+(cabana+1)},
            cabana,estado_confirmacion:'confirmada_por_color',huespedes_total:i?5:2,huespedes_grupo:7,
            reparto_grupo:{clave:'grupo',cabanas:[2,3],implicito:false,conflicto:false}});
        return x;
    });
    return h;
}

test('La burbuja prepara una sola alta de grupo, conserva el reparto y vuelve a validar el PDF al confirmar',async()=>{
    const h=grupoDePrueba();
    const informe=await h.revisar(false,h.fichas);
    assert.ok(!informe.gruposAlta?.length);
    assert.equal((await h.preparar(informe)).items.some(i=>i.seleccionado),false);
    const out=await h.revisar(true,h.fichas);
    assert.equal(out.gruposAlta.length,1);
    const decisiones=new Map([[out.gruposAlta[0].clave,{valor:'nueva'}]]),aprobados=new Set();
    const plan=await Q.prepararIncorporacion(out,decisiones,aprobados,h.cliente);
    const altas=plan.items.filter(x=>x.seleccionado);
    assert.equal(altas.length,1);
    assert.equal(altas[0].categoria,'nuevas');
    assert.deepEqual(altas[0].payload.estadias.map(x=>[x.cabana_numero,x.datos.huespedes_total,x.datos.adultos,x.datos.ninos]),
        [[2,2,null,null],[3,5,null,null]]);
    h.pdf=null;
    await assert.rejects(Q.confirmarIncorporacion(out,decisiones,aprobados,plan,h.cliente),e=>e.haikuConflictoDatos===true);
    assert.equal(h.escrituras,0);
});

test('Un grupo incompleto, implícito o sin respaldo nunca se ofrece como altas sueltas',async()=>{
    for(const cambiar of [h=>h.pdf=null,h=>h.fichas.pop(),h=>h.fichas[0].actual.huespedes_total=1,
        h=>h.fichas[0].actual.reparto_grupo.implicito=true,h=>h.fichas[1].actual.reparto_grupo.conflicto=true,
        h=>h.fichas[0].actual.reparto_grupo.cabanas=[2,4],h=>h.fichas[0].actual.estado_confirmacion='pendiente_por_color']){
        const h=grupoDePrueba();
        cambiar(h);
        const out=await h.revisar(true,h.fichas);
        assert.ok(!out.gruposAlta?.length,String(cambiar));
        assert.equal(out.items.some(x=>x.accionable),false,String(cambiar));
        assert.equal(h.escrituras,0);
    }
});

for(const adicionales of [0,1])test('Un grupo se envía una vez sin pagos con doble clic y lectura atrasada · '+
    (adicionales?'recibo con estadía añadida':'recibo conjunto'),async()=>{
    const h=grupoDePrueba(),enviados=[];
    // El servidor confirma el alta, pero la consulta posterior sigue devolviendo
    // cero filas. El cierre de notas nunca debe volver a enviar la reserva.
    const leer=h.cliente.rpc;
    h.cliente.auth.getUser=async()=>({data:{user:{id:h.cuenta}}});
    h.cliente.rpc=async(nombre,args)=>{
        if(nombre!=='haiku_incorporar_libro_v1')return leer(nombre,args);
        enviados.push(structuredClone(args.p_items));
        return {data:{ok:true,reservas_creadas:1,estadias_agregadas:adicionales,pagos_creados:0,actualizaciones:0,
            resultados:args.p_items.map(x=>({tipo:x.tipo,item_id:x.item_id,reserva_id:'11111111-1111-4111-8111-111111111111'})),
            omitidos:0,detalle_omitidos:[]}};
    };
    let registro={version:1,cambios:[]};
    const window={
        document:{getElementById:()=>({value:'',addEventListener(){}})},addEventListener(){},
        haikuSesion:{auth:{id:h.cuenta},usuario:{activo:true},roles:['administrador']},
        haikuSupabase:h.cliente,haikuTienePermiso:globalThis.haikuTienePermiso,
        HAIKU_LIBRO_RESERVA_V1:{memoriaPersistente:true,listo:async()=>{},
            estado:()=>({...globalThis.HAIKU_LIBRO_RESERVA_V1.estado(),cargado:true}),
            leerCambiosDetectados:async()=>structuredClone(registro),guardarCambiosDetectados:async r=>{registro=structuredClone(r);}},
        HAIKU_LIBRO_DIFERENCIAS_V1:{...require('../js/haiku-libro-diferencias-v1.js'),hoyChile:()=>'2028-04-28',
            compararUltimasVersiones:async()=>({estado:'ok',libro_actual:{generacion:5},nuevas:h.fichas.map(({actual})=>({actual}))})},
        HAIKU_LIBRO_CONTEXTO_V1:{actualizarDesdeLibro:async xs=>xs.map(x=>({...x,fuente_vigente:{estado:'verificada'}})),enriquecer:async xs=>xs},
        HAIKU_LIBRO_SEMANTICA:globalThis.HAIKU_LIBRO_SEMANTICA,
        HAIKU_LIBRO_CONSULTAS:{...Q,prepararIncorporacion:(...xs)=>Q.prepararIncorporacion(...xs,h.cliente),
            confirmarIncorporacion:(...xs)=>Q.confirmarIncorporacion(...xs,h.cliente)},
        HAIKU_CLOUDBEDS_COTEJO_V1:globalThis.HAIKU_CLOUDBEDS_COTEJO_V1
    };
    const fuente=require('node:fs').readFileSync(require.resolve('../js/supabase-asistente-libro-actualizacion-v1.js'),'utf8');
    require('node:vm').runInNewContext(fuente,{window,structuredClone,setTimeout,clearTimeout});
    const api=window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1,memoria=await api.obtenerMemoria();
    assert.equal(memoria.listos.length,1);
    const lote=memoria.seleccionar([memoria.listos[0].clave]);
    assert.equal(lote.incorporacion.listos.length,1);
    assert.equal(lote.incorporacion.reservasListas.length,2);
    assert.equal(enviados.length,0);
    const [fin]=await Promise.all([api.incorporarDesdeAviso(lote),api.incorporarDesdeAviso(lote)]);
    assert.equal(enviados.length,1);
    assert.equal(enviados[0].length,1);
    assert.equal(enviados[0][0].tipo,'reserva_nueva');
    assert.equal(enviados[0][0].estadias.length,2);
    assert.deepEqual(enviados[0][0].estadias.map(e=>[e.cabana_numero,e.datos.huespedes_total]),[[2,2],[3,5]]);
    assert.equal(fin.reservas_creadas,1);
    assert.equal(fin.estadias_agregadas,adicionales);
    assert.deepEqual(Array.from(fin.confirmados,x=>[x.grupo,x.cabana,x.detalles[0][0]]),adicionales?
        [['reservas','CAB 2','Estadía principal'],['estadias','CAB 3','Estadía añadida']]:
        [['reservas','CAB 2, 3','Reserva de grupo incorporada']]);
    assert.equal(h.escrituras,0);
});
