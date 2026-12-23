'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
global.HAIKU_LIBRO_SEMANTICA = require('../js/haiku-libro-semantica-v1.js');
const Q = require('../js/haiku-libro-consultas-v1.js');
const id = '00000000-0000-4000-8000-000000000001';
const titular = 'Ángela Ejemplo';
const nombreLibro = 'Ángela ejemplo';
const ficha = {posicion:1, titular_id:id, titular_nombre:titular};

function escenario(t, {nombres=[nombreLibro], tipo='rut', motivo='nombre_distinto', sugerencias=[ficha]}={}) {
    const permiso = global.haikuTienePermiso;
    global.haikuTienePermiso = p=>['reservas.crear','huespedes.ver'].includes(p);
    t.after(()=>{global.haikuTienePermiso=permiso;});
    const reservas = nombres.map((nombre,i)=>({
        id:'Oct26!C'+(i+3), coordenadas_origen:{hoja:'Oct26',celda:'C'+(i+3)},
        cabana:i+1, titular:nombre, rut_documento:'12.345.670-K', tipo_documento:tipo,
        fecha_checkin:'2026-10-'+(10+3*i), fecha_checkout:'2026-10-'+(12+3*i), noches:2,
        adultos:2, ninos:0, mascotas:0, tipo_estadia:'alojamiento',
        pagos:[], pagos_sin_asociacion:[], servicios:[], advertencias:[]
    }));
    const result={reservas,q:{desde:'2026-10-01',hasta:'2026-10-31'}};
    const decisiones=new Map(), aprobados=new Set();
    const estado={sugerencias, motivo,lecturas:[],escrituras:[]};
    const cliente={
        auth:{getSession:async()=>({data:{session:{user:{id:'simulada'}}}})},
        from() {
            const q={range:async()=>({data:[]})};
            for(const metodo of ['select','eq','in','gte','lte','order']) q[metodo]=()=>q;
            return q;
        },
        async rpc(nombre,args) {
            if(nombre==='haiku_libro_revisar_rut_altas_v1') {
                estado.lecturas.push(nombre);
                return {data:estado.motivo?args.p_altas.map((_,i)=>({posicion:i+1,motivo:estado.motivo})):[]};
            }
            if(nombre==='haiku_libro_sugerir_titular_rut_v1') {
                estado.lecturas.push(nombre);
                if(estado.sugerencias instanceof Error) throw estado.sugerencias;
                return {data:estado.sugerencias};
            }
            estado.escrituras.push({nombre,items:args.p_items});
            return {data:{ok:true,reservas_creadas:1,resultados:[]}};
        }
    };
    return Object.assign(estado,{
        reservas,
        aviso:()=>Q.revalidarCambiosDetectados(reservas.map(actual=>({id:'alta:'+actual.id,tipo:'nueva',actual})),cliente),
        preparar:()=>Q.prepararIncorporacion(result,decisiones,aprobados,cliente),
        guardar:plan=>Q.confirmarIncorporacion(result,decisiones,aprobados,plan,cliente)
    });
}

for(const tipo of ['rut',null]) test('La misma ficha por RUT con mayúsculas diferentes queda lista y conserva el ID al confirmar · '+(tipo||'implícito'),async t=>{
    const e=escenario(t,{tipo});
    const aviso=await e.aviso();
    assert.equal(aviso.items[0].accionable,true);
    assert.equal(aviso.reservas.length,1);
    assert.equal(aviso.items[0].revision.conflictoRutAlta,undefined);
    const plan=await e.preparar();
    const [alta]=Q.serializarIncorporacion(plan);
    assert.equal(alta.titular_existente_v1,id);
    assert.equal(alta.reserva.titular_nombre,titular);
    assert.equal(alta.reserva.titular_tipo_documento,'rut');
    assert.equal(e.reservas[0].titular,nombreLibro);
    assert.equal(e.escrituras.length,0);
    await e.guardar(plan);
    assert.deepEqual(e.escrituras,[{nombre:'haiku_libro_incorporar_titular_rut_v1',items:[alta]}]);
});

for(const [caso,sugerencias] of [
    ['otro apellido',[{...ficha,titular_nombre:'Ángela Ejemplo Soto'}]],
    ['nombre sin tilde',[{...ficha,titular_nombre:'Angela Ejemplo'}]],
    ['dos fichas',[ficha,{...ficha,titular_id:'00000000-0000-4000-8000-000000000002'}]],
    ['ficha sin ID',[{...ficha,titular_id:''}]],
    ['error de conexión al comprobar la ficha',new Error('Conexión interrumpida')],
    ['ficha no disponible',[]]
]) test('Conserva revisión ante '+caso,async t=>{
    const e=escenario(t,{sugerencias});
    assert.equal((await e.aviso()).items[0].accionable,false);
    assert.deepEqual(Q.serializarIncorporacion(await e.preparar()),[]);
    assert.equal(e.escrituras.length,0);
});

test('Un RUT bloqueado nunca se propone, aunque el nombre coincida',async t=>{
    const e=escenario(t,{motivo:'rut_en_revision'});
    assert.equal((await e.aviso()).items[0].accionable,false);
    assert.deepEqual(Q.serializarIncorporacion(await e.preparar()),[]);
    assert.ok(e.lecturas.every(x=>x==='haiku_libro_revisar_rut_altas_v1'));
});

test('Un pasaporte explícito con formato similar a un RUT no se cruza con la ficha por RUT',async t=>{
    const e=escenario(t,{tipo:'pasaporte'});
    assert.equal((await e.aviso()).items[0].accionable,true);
    const [alta]=Q.serializarIncorporacion(await e.preparar());
    assert.equal(alta.reserva.titular_tipo_documento,'pasaporte');
    assert.equal(alta.reserva.titular_nombre,nombreLibro);
    assert.equal(alta.titular_existente_v1,undefined);
    assert.deepEqual(e.lecturas,[]);
});

test('Si cambia la ficha entre la vista previa y la confirmación, el lote se detiene',async t=>{
    const e=escenario(t);
    const plan=await e.preparar();
    assert.equal(Q.serializarIncorporacion(plan).length,1);
    e.sugerencias=[{...ficha,titular_id:'00000000-0000-4000-8000-000000000002'}];
    await assert.rejects(e.guardar(plan),error=>error.haikuConflictoDatos===true);
    assert.equal(e.escrituras.length,0);
});

test('Dos altas de un RUT sin ficha con distinta capitalización conservan una grafía común',async t=>{
    const e=escenario(t,{nombres:[titular,nombreLibro],motivo:'nombres_distintos_en_lote'});
    assert.equal((await e.aviso()).reservas.length,2);
    const altas=Q.serializarIncorporacion(await e.preparar());
    assert.deepEqual(altas.map(a=>a.reserva.titular_nombre),[titular,titular]);
    assert.ok(altas.every(a=>!a.titular_existente_v1));
    assert.equal(e.reservas[1].titular,nombreLibro);
});

test('Dos nombres distintos para un RUT sin ficha en el lote requieren revisión',async t=>{
    const e=escenario(t,{nombres:[titular,'Otra Persona'],motivo:'nombres_distintos_en_lote'});
    assert.equal((await e.aviso()).reservas.length,0);
    assert.deepEqual(Q.serializarIncorporacion(await e.preparar()),[]);
});
