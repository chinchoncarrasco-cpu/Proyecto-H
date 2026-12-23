'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const app=mod=>require('../js/'+mod+'-v1.js');
const S=require('../js/haiku-libro-semantica-v1.js'), C=app('haiku-libro-pagos-canon');
const L=app('haiku-libro-lenguaje-natural').crearSemantica(S,C);
const T=app('haiku-fullday-tarifa'), X=app('haiku-libro-contexto');
const Q=app('haiku-libro-consultas');
const casos=require('./fixtures/libro-banco-ocupacion.cjs');
// Solo una hoja en memoria y un cliente de lectura ficticio. Sin credenciales.

function leer(texto) {
 const hoja={celdas:[
 {r:1,c:2,valor:'24 oct',fechaISO:'2026-10-24'},{r:1,c:6,valor:'25 oct',fechaISO:'2026-10-25'},
 {r:1,c:10,valor:'26 oct',fechaISO:'2026-10-26'},{r:2,c:0,valor:'cabaña 7'},
 {r:2,c:2,valor:texto,estiloId:0},{r:24,c:2,valor:'Pagos de arriendos de hoy'}],
 combinaciones:[{s:{r:2,c:2},e:{r:2,c:4}}],estilos:[{fill:{fgColor:{rgb:'FFB4A7D6'}},font:{color:{rgb:'FF000000'}}}]};
 const salida=L.corregirResultado(C.corregirResultado(S.normalizarHoja(hoja,'Oct26')));
 const r=salida.reservas[0];
 if(salida.reservas.length!==1||salida.anotaciones.some(x=>x.tipo==='reserva_por_identificar'))
  return {resultado:'sin una única reserva',n:salida.reservas.length};
 if(r.texto_original!==texto)return {resultado:'cambió el texto de la celda'};
 const total=r.huespedes_total??null;
 return {titular:r.titular,adultos:r.adultos??null,ninos:r.ninos??null,
 total,totalGrupo:r.huespedes_grupo??null,
 tipo:r.tipo_estadia,tarifa:r.tipo_estadia==='full_day'?T.resolverLibro(r).tarifa:null};
}
async function nota(obs){
 const antes={id:'Oct26!C3',titular:'Amalia Robles',cabana:7,fecha_checkin:'2026-10-24',fecha_checkout:'2026-10-25',
 tipo_estadia:'alojamiento',noches:1,adultos:2,ninos:0,mascotas:0,estado_confirmacion:'confirmada_por_color',estado_operativo:'sin_checkin',
 rut_documento:null,correo:null,telefono:null,texto_original:'',notas_importantes:[],pagos_pendientes:[],pagos:[],pagos_sin_asociacion:[],servicios:[],advertencias:[]};
 const actual={...antes,texto_original:'Solicita una almohada'};
 const estancia={id:'e1',reserva_id:'r1',fecha_ingreso:antes.fecha_checkin,fecha_salida:antes.fecha_checkout,estado_estadia:'confirmada',
 tipo_estadia:'alojamiento',adultos:2,ninos:0,mascotas:0,cabanas:{numero:7},reservas:{id:'r1',grupo_reserva_id:null,
 titular_nombre:antes.titular,estado_reserva:'confirmada',observaciones:obs}};
 const cliente={auth:{getSession:async()=>({data:{session:{user:{id:'prueba'}}}})},from(tabla){
 const q={select:()=>q,in:()=>q,lte:()=>q,gte:()=>q,order:()=>q,range:async()=>({data:tabla==='reserva_estadias'?[estancia]:[]})};return q;}};
 const cambios=[{campo:'observaciones_libro',antes:[],ahora:[actual.texto_original]}];
 const out=await Q.revalidarCambiosDetectados([{id:'c1',tipo:'modificacion',anterior:antes,actual,cambios}],cliente,{generacion:2});
 return {pendientes:out.items.length,conflicto:out.items.some(item=>X.construir(item).avisos.some(a=>a.codigo==='cambio_en_ambas_fuentes'))};
}

assert.equal(new Set(casos.map(c=>c.id)).size,casos.length);
for(const c of casos)test(c.id+' · '+c.area+' · '+c.entrada,async()=>{
    const datos=c.area==='Comparación de notas'?await nota(c.entrada):leer(c.entrada);
    for(const [campo,esperado] of Object.entries(c.esperado))
        assert.equal(datos[campo],esperado,campo+' en '+c.id);
});
const A=require('../js/supabase-asistente-libro-actualizacion-v1.js');
function reserva(cabana,texto){
 return {id:'Oct26!C'+cabana,titular:'Amalia Robles',cabana,correo:'amalia@example.invalid',
   fecha_checkin:'2026-10-24',fecha_checkout:'2026-10-25',tipo_estadia:'alojamiento',noches:1,
   estado_confirmacion:'confirmada_por_color',estado_operativo:'sin_checkin',
   texto_original:'',pagos:[],pagos_sin_asociacion:[],notas_importantes:[],pagos_pendientes:[],
   servicios:[],advertencias:[],...S.leerOcupacion(texto)};
}
test('Celdas repetidas de un grupo se presentan como un solo caso, sin asignar el total a cada estadía',()=>{
 const filas=[7,8,9,11].map(c=>reserva(c,'19 PAX'));
 S.distinguirReparto(filas);
 for(const r of filas){
   assert.equal(r.huespedes_grupo,19);assert.equal(r.huespedes_total,null);
   assert.deepEqual(r.reparto_grupo.cabanas,[7,8,9,11]);
 }
 const html=A.renderizarPendientes({items:filas.map((actual,i)=>({id:String(i),tipo:'nueva',actual,
     altaSinCoincidencia:true,accionable:false,revision:{motivos:['Repartir ocupación']}}))});
 assert.match(html,/Hay 1 caso por resolver/);assert.match(html,/19 huéspedes · Cabañas 7, 8, 9, 11/);
});
test('Dos cabañas con dos personas cada una mantienen sus cantidades',()=>{
 const filas=[1,2].map(c=>reserva(c,'2 PAX'));
 S.distinguirReparto(filas);
 assert.equal(filas.reduce((n,r)=>n+r.huespedes_total,0),4);
 assert.ok(filas.every(r=>!r.reparto_grupo));
});
test('Contacto contradictorio evita agrupar aun con la misma fecha y el mismo nombre',()=>{
 const filas=[reserva(1,'8 PAX'),{...reserva(2,'8 PAX'),correo:'otra@example.invalid'}];
 S.distinguirReparto(filas);assert.ok(filas.every(r=>!r.reparto_grupo));
});
test('Un reparto explícito incompatible merece revisión, aunque cada cifra individual parezca razonable',()=>{
 const filas=[reserva(6,'7pax (2pax acá)'),reserva(7,'7pax (4pax acá)')];
 S.distinguirReparto(filas);
 assert.ok(filas.every(r=>r.ocupacion_contradictoria));
});
test('El mismo desglose repetido en tres cabañas no multiplica los niños',()=>{
 const filas=[1,4,6].map(c=>reserva(c,'7 ADL 3 KID'));
 S.distinguirReparto(filas);assert.ok(filas.every(r=>r.huespedes_grupo===10&&r.ninos_grupo===3&&r.adultos===null));
});
async function revalidar(texto,adultos,ninos,huespedes_total=null){
 const actual=reserva(8,texto);
 const fila={id:'e',reserva_id:'r',fecha_ingreso:actual.fecha_checkin,fecha_salida:actual.fecha_checkout,
    estado_estadia:'confirmada',tipo_estadia:'alojamiento',adultos,ninos,huespedes_total,mascotas:0,cabanas:{numero:8},
    reservas:{id:'r',estado_reserva:'confirmada',titular_nombre:actual.titular,correo_contacto:actual.correo,observaciones:''}};
 const cliente={auth:{getSession:async()=>({data:{session:{user:{id:'ejemplo'}}}})},from(t){
     const q={select:()=>q,in:()=>q,lte:()=>q,gte:()=>q,order:()=>q,range:async()=>({data:t==='reserva_estadias'?[fila]:[]})};
     return q;
 }};
 return Q.revalidarCambiosDetectados([{id:'aviso',tipo:'nueva',actual,cambios:[]}],cliente,{generacion:2});
}
test('No volver a pedir edades cuando ya están en la ficha y el total coincide',async()=>{
 const mismos=await revalidar('3 pax',2,1);
 assert.equal(mismos.items.length,0);assert.deepEqual(mismos.resueltos,['aviso']);
});
test('Un total sin desglose ya registrado también resuelve un pendiente anterior',async()=>{
 assert.deepEqual((await revalidar('3 personas',0,0,3)).resueltos,['aviso']);
});
test('Una reserva ya ingresada con diferente total conserva el aviso sin autorización de escritura',async()=>{
 const salida=await revalidar('3 adultos + 1 niño',5,0);
 assert.equal(salida.resueltos.length,0);assert.equal(salida.items[0].accionable,false);
 assert.match(salida.items[0].alertaOcupacion,/4 huéspedes.*5/);
 assert.match(A.renderizarPendientes(salida),/Revisar huéspedes/);
});
