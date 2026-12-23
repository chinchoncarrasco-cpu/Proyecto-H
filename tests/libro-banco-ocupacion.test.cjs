'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const app=mod=>require('../js/'+mod+'-v1.js');
const S=require('../js/haiku-libro-semantica-v1.js'), C=app('haiku-libro-pagos-canon');
const L=app('haiku-libro-lenguaje-natural').crearSemantica(S,C);
const T=app('haiku-fullday-tarifa'), X=app('haiku-libro-contexto');
const Q=app('haiku-libro-consultas');
const casos=require('./fixtures/libro-banco-ocupacion.cjs');
// Solo una hoja en memoria y un cliente de lectura ficticio. Sin credenciales.

function leerHoja(texto,runs) {
 const hoja={celdas:[
 {r:1,c:2,valor:'24 oct',fechaISO:'2026-10-24'},{r:1,c:6,valor:'25 oct',fechaISO:'2026-10-25'},
 {r:1,c:10,valor:'26 oct',fechaISO:'2026-10-26'},{r:2,c:0,valor:'cabaña 7'},
 {r:2,c:2,valor:texto,estiloId:0,runs},{r:24,c:2,valor:'Pagos de arriendos de hoy'}],
 combinaciones:[{s:{r:2,c:2},e:{r:2,c:4}}],estilos:[{fill:{fgColor:{rgb:'FFB4A7D6'}},font:{color:{rgb:'FF000000'}}}]};
 return L.corregirResultado(C.corregirResultado(S.normalizarHoja(hoja,'Oct26')));
}
function leer(texto) {
 const salida=leerHoja(texto);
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
function leerPreparacion(nota,encabezado='Amalia Robles // 2 ADL // 1 noche // '){
 const texto=encabezado+nota;
 const {reservas}=leerHoja(texto,[{texto:encabezado},{texto:nota,font:{color:{rgb:'FFFF0000'}}}]);
 assert.equal(reservas.length,1,nota);
 const [r]=reservas;
 assert.equal(r.texto_original,texto);
 assert.deepEqual(r.notas_importantes,[nota]);
 assert.deepEqual(r.servicios,[]);
 return r;
}
test('Perro y cama adicional escritos juntos o separados se leen sin sumar huéspedes ni crear servicios',()=>{
 for(const nota of ['1PERRO // 1CAMAADICIONAL','1 PERRO // 1 CAMA ADICIONAL',
   '1perro1camaadicional','1 camaadicional + 1 perro','1PERRO, 1CAMA ADICIONAL',
   '1 perro y 1 cama adicional','1perro // 1 perro // 1camaadicional // 1 cama adicional']){
   const r=leerPreparacion(nota);
   assert.equal(r.titular,'Amalia Robles');
   assert.equal(r.huespedes_total,2);
   assert.equal(r.mascotas,1,nota);
   assert.equal(r.mascotas_por_perro,true);
   assert.equal(r.camas_adicionales,1,nota);
   assert.equal(S.soloPreparacionAlojamiento(r.notas_importantes),true);
   assert.deepEqual(S.preparacionAlojamiento(r.notas_importantes),{mascotas:1,mascotas_por_perro:true,camas_adicionales:1});
   if(nota==='1PERRO // 1CAMAADICIONAL')assert.deepEqual(r.menciones_servicio,[]);
 }
});
test('Se conserva la cantidad explícita de mascotas y el desglose de personas',()=>{
 const r=leerPreparacion('1 mascota // 1perro // 1camaadicional','Amalia Robles // 2 ADL 1 KID // ');
 assert.equal(r.huespedes_total,3);
 assert.equal(r.ninos,1);
 assert.equal(r.mascotas,1);
 assert.equal(r.mascotas_por_perro,undefined);
 assert.equal(r.camas_adicionales,1);
});
test('Precios, negaciones, cantidades ambiguas y apellidos no son instrucciones de preparación',()=>{
 for(const nota of ['Sin 1 perro // No requiere 1 cama adicional','1PERRO por confirmar // ¿1CAMAADICIONAL?',
   '$10.000 1PERRO // 1CAMAADICIONAL $20.000','1 perro // 2 perros // 1 cama adicional // 2 camas adicionales',
   '1PERROSA // 1CAMAADICIONALMENTE','0PERRO // 0 CAMA ADICIONAL']){
   const r=leerPreparacion(nota,'Amalia Perro // 3 pax // ');
   assert.equal(r.titular,'Amalia Perro');
   assert.equal(r.huespedes_total,3);
   assert.equal(r.adultos,null);
   assert.equal(r.mascotas,null,nota);
   assert.equal(r.mascotas_por_perro,undefined);
   assert.equal(r.camas_adicionales,undefined,nota);
   assert.equal(S.soloPreparacionAlojamiento(r.notas_importantes),false);
 }
});
test('Una instrucción reconocida no valida una nota mixta ni datos contradictorios',()=>{
 const conocidas=['1 perro // 1CAMAADICIONAL','1 PERRO','1 cama adicional'];
 assert.equal(S.soloPreparacionAlojamiento(conocidas),true);
 assert.equal(S.soloPreparacionAlojamiento(['2 perros\n2 camas adicionales']),true);
 for(const notas of [null,[],['// '],['1PERRO',null],['1perro // 2 perros'],['1 cama adicional // 2 camas adicionales'],
   ['1PERRO // Retirar las llaves'],['1CAMAADICIONAL // 1PERRO por confirmar'],[...conocidas,'1 cama pagada'],
   [...conocidas,'Entrega pendiente'],[...conocidas,'2 ADL'],[...conocidas,'$15000']]){
   assert.equal(S.soloPreparacionAlojamiento(notas),false);
 }
 const r=leerPreparacion('1PERRO // 1CAMAADICIONAL // Traer almohada');
 assert.equal(S.soloPreparacionAlojamiento(r.notas_importantes),false);
 assert.equal(r.mascotas,1);
 assert.equal(r.camas_adicionales,1);
});
function copiaSinPreparacion(r){
 const copia=structuredClone(r);
 copia.mascotas=null;
 delete copia.mascotas_por_perro;
 delete copia.camas_adicionales;
 return copia;
}
test('La ficha antigua recupera solo los preparativos acreditados sin inventar un cambio de reserva',()=>{
 const version=r=>({cobertura:{geometria:true},reservas:[r]});
 for(const nota of ['1PERRO // 1CAMAADICIONAL','2 perros','1 cama adicional']){
  const actual=leerPreparacion(nota), previa=copiaSinPreparacion(actual);
  const [releida]=S.consolidarEstadiasMensuales([previa]);
  assert.deepEqual(releida,actual);
  assert.deepEqual(previa,copiaSinPreparacion(actual));
  assert.deepEqual(S.consolidarEstadiasMensuales([releida]),[actual]);
  assert.ok(!S.compararVersiones(version(previa),version(actual))[0].campos.includes('mascotas'));
 }
 const previa=copiaSinPreparacion(leerPreparacion('1 perro'));
 const cambio=S.compararVersiones(version(previa),version(leerPreparacion('2 perros')))[0];
 assert.ok(cambio.campos.includes('mascotas'));
 assert.ok(cambio.campos.includes('notas_importantes'));
});
test('Una ficha parcial, contradictoria o editada conserva la revisión y sus cantidades originales',()=>{
 const nota='1PERRO // 1CAMAADICIONAL', r=copiaSinPreparacion(leerPreparacion(nota));
 const f=r.formato;
 for(const previa of [
  {...r,mascotas:0},{...r,mascotas:2},{...r,camas_adicionales:0},{...r,camas_adicionales:2},
  {...r,ocupacion_contradictoria:true},{...r,advertencias:['Revisar el Libro']},
  {...r,formato:null},{...r,formato:{...f,notas:[]}},
  {...r,formato:{...f,fragmentos:f.fragmentos.map(x=>({...x,color:'000000'}))}},
  {...r,texto_original:r.texto_original+' // 2 perros'},{...r,notas_importantes:['2 perros']},
  copiaSinPreparacion(leerPreparacion(nota+' // Confirmar con el huésped')),
  copiaSinPreparacion(leerPreparacion(nota,'Amalia Robles // 2 ADL // sin perro // ')),
  copiaSinPreparacion(leerPreparacion(nota,'Amalia Robles // 2 ADL // 2 mascotas // ')),
  copiaSinPreparacion(leerPreparacion(nota,'Amalia Robles // 2 ADL // sin cama // ')),
  copiaSinPreparacion(leerPreparacion(nota,'Amalia Robles // 2 ADL // No requiere '))
 ]){
  const intacta=structuredClone(previa);
  assert.deepEqual(S.consolidarEstadiasMensuales([previa]),[intacta]);
 }
});
test('Releer el Libro mantiene la alerta y el historial del aviso local',async()=>{
 const actual=leerPreparacion('1PERRO // 1CAMAADICIONAL'), antigua=copiaSinPreparacion(actual);
 const aviso={id:'prueba',tipo:'nueva',anterior:null,actual:antigua,cambios:[],
  alertaMemoria:'Revisar otro cambio',requiereInformeCompleto:true,accionable:false};
 const antes=structuredClone(aviso);
 const libro={crearLectura:async()=>({estado:()=>({generacion:1}),listarHojas:()=>[actual.hoja],
  consultarHojas:async()=>[{hoja:actual.hoja,cobertura:{geometria:true},reservas:[antigua]}]})};
 const [vigente]=await X.actualizarDesdeLibro([aviso],libro);
 assert.equal(vigente.fuente_vigente.estado,'verificada');
 assert.deepEqual(vigente.actual,actual);
 assert.equal(vigente.alertaMemoria,aviso.alertaMemoria);
 assert.equal(vigente.requiereInformeCompleto,true);
 assert.equal(vigente.accionable,false);
 assert.deepEqual(aviso,antes);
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
