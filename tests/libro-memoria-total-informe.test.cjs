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
