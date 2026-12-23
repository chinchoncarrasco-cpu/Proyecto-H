'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {webcrypto}=require('node:crypto');
const S=require('../js/haiku-libro-semantica-v1.js');
const contexto=require('../js/haiku-libro-contexto-v1.js');
const {ventanaActualizacion}=require('../js/haiku-libro-diferencias-v1.js');
const {sincronizar}=require('../js/haiku-libro-memoria-cuenta-v1.js');

// La cuenta ya tenía estas referencias antes de la corrección. Cada PC lee
// su propio Libro y sólo comparte las referencias a través de un RPC ficticio.
const casos=[
    ['servicio',5,'12-19','12-23','cambio',68],
    ['salida',7,'12-20','12-22','cambio',6],
    ['dia',9,'12-23','12-23','revision',0],
    ['estadia',9,'12-24','12-27','revision',0],
    ['confirmacion',7,'12-24','12-25','cambio',1],
    ['ocupacion',4,'12-24','12-26','alta',0],
    ['alta1',11,'12-25','12-27','alta',0],
    ['alta2',1,'12-25','12-27','alta',1],
    ['alta3',2,'12-27','12-28','alta',0],
    ['alta4',7,'01-02','01-04','alta',0],
    ['alta5',1,'01-02','01-04','alta',0],
    ['grupo',5,'01-11','01-14','alta',0],
    ['doble1',6,'01-22','01-23','alta',1],
    ['doble2',5,'01-22','01-23','alta',1]
];
const fecha=md=>(md.startsWith('12')?'2030-':'2031-')+md;

async function dosEquipos(){
    const filas=casos.map(([id,cabana,entrada,salida])=>({
        id,cabana,hoja:entrada.startsWith('12')?'Dic30':'Ene31',
        titular:'Prueba '+(id.startsWith('doble')?'doble':id),
        fecha_checkin:fecha(entrada),fecha_checkout:fecha(salida),
        tipo_estadia:entrada===salida?'full_day':'alojamiento',
        estado_operativo:id==='salida'?'checked_out':'sin_checkin',
        estado_confirmacion:'confirmada_por_color',texto_original:'Prueba // 2 PAX',
        servicios:id==='servicio'?[{texto_original:'Masaje por agendar'}]:[]
    }));
    const cuenta='cuenta-simulada';
    function equipo(reservas,rpc){
        const libro={crearLectura:async()=>({
            estado:()=>({generacion:1}),listarHojas:()=>['Dic30','Ene31'],
            consultarHojas:async hojas=>hojas.map(hoja=>({hoja,cobertura:{geometria:true},
                reservas:structuredClone(reservas.filter(r=>r.hoja===hoja))}))
        })};
        const w={crypto:webcrypto,HAIKU_LIBRO_SEMANTICA:S,HAIKU_LIBRO_CONTEXTO_V1:contexto,
            haikuSesion:{auth:{id:cuenta}},haikuSupabase:{rpc:async(nombre,{p_cuenta,p_enviar})=>{
                assert.equal(nombre,'haiku_libro_memoria_cuenta_v1');
                assert.equal(p_cuenta,cuenta);
                return {data:{referencias:structuredClone(rpc(p_enviar)),parcial:false}};
            }}};
        return (hoy,items=[])=>sincronizar(w,{cuenta,hoy,ventana:ventanaActualizacion(hoy),
            libro,items,vigente:()=>true});
    }
    const referencias=[];
    const a=equipo(filas,enviadas=>{
        assert.equal(enviadas.length,casos.length);
        enviadas.forEach((ref,i)=>{
            assert.deepEqual(Object.keys(ref).sort(),['campos','clave','desde','hasta','huella','tipo']);
            const [id,,,,tipo,campos]=casos[i];
            referencias.push({...ref,tipo,campos});
            // Una misma salida quedó señalada también para revisión.
            if(id==='salida')referencias.push({...ref,tipo:'revision',campos:0});
        });
        return [];
    });
    await a('2030-12-23',filas.map(actual=>({tipo:'nueva',actual,fuente_vigente:{estado:'verificada'}})));
    assert.doesNotMatch(JSON.stringify(referencias),/Prueba|PAX|Masaje/);
    const copia=structuredClone(filas);
    const b=equipo(copia,enviadas=>{assert.deepEqual(enviadas,[]);return referencias;});
    return {b,copia};
}

test('Otro PC recupera 14 estadías, incluso revisiones sin detalle y una salida anterior sin comprobar',async()=>{
    const {b}=await dosEquipos();
    for(let lectura=1;lectura<=2;lectura++){
        const sync=await b('2030-12-23');
        const items=sync.integrar([]);
        assert.equal(items.length,14,'Lectura '+lectura);
        assert.equal(sync.sinCoincidencia,0);
        assert.equal(sync.estado,'cuenta');
        const porId=new Map(items.map(x=>[x.actual.id,x]));
        assert.deepEqual([...porId.keys()].sort(),casos.map(([id])=>id).sort());
        assert.ok(items.every(x=>x.fuente_vigente.estado==='verificada'));
        for(const id of ['dia','estadia']){
            const caso=porId.get(id);
            assert.ok(caso.alertaMemoria);
            assert.equal(caso.requiereInformeCompleto,true);
            assert.notEqual(caso.accionable,true);
        }
        assert.ok(porId.get('salida').cambios.some(c=>c.campo==='estado_operativo'&&c.ahora==='checked_out'));
        assert.ok(porId.get('servicio').cambios.some(c=>c.campo==='servicios'&&c.operacionesAlta));
        assert.equal(porId.get('alta1').tipo,'nueva');
    }
});

test('Una referencia sin detalle no permite adivinar una ficha cambiada o duplicada',async()=>{
    const {b,copia}=await dosEquipos();
    copia.find(x=>x.id==='dia').texto_original+=' // Otra nota';
    copia.push({...copia.find(x=>x.id==='estadia'),id:'duplicada'});
    const sync=await b('2030-12-23');
    assert.equal(sync.sinCoincidencia,2);
    assert.equal(sync.integrar([]).some(x=>['dia','estadia','duplicada'].includes(x.actual.id)),false);
});

test('La salida pendiente sigue tras cinco días sin abrir el Libro y se revalida dentro de la ventana de 14 días',async()=>{
    const {b}=await dosEquipos();
    const contieneSalida=async hoy=>(await b(hoy)).integrar([]).some(x=>x.actual.id==='salida'&&
        x.cambios.some(c=>c.campo==='estado_operativo'&&c.ahora==='checked_out'));
    assert.equal(await contieneSalida('2030-12-28'),true);
    assert.equal(await contieneSalida('2031-01-05'),true);
    assert.equal(await contieneSalida('2031-01-06'),false);
});
