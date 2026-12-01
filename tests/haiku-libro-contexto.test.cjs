const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const C=require('../js/haiku-libro-contexto-v1.js'),S=require('../js/haiku-libro-semantica-v1.js');
require('../js/haiku-libro-diferencias-v1.js');
const r=(extra={})=>({id:'Sep26!AU9',hoja:'Sep26',titular:'Persona Ejemplo',cabana:7,fecha_checkin:'2026-09-12',fecha_checkout:'2026-09-14',noches:2,tipo_estadia:'alojamiento',adultos:2,ninos:0,mascotas:0,estado_confirmacion:'confirmada_por_color',estado_operativo:'checked_out',rut_documento:'19548208-k',advertencias:[],pagos:[],servicios:[],notas_importantes:[],pagos_pendientes:[],...extra});
const registro=(extra={})=>({id:'p1',tipo:'modificacion',anterior:r(),actual:r({fecha_checkout:'2026-09-13',noches:1}),cambios:[{campo:'fecha_checkout',antes:'2026-09-14',ahora:'2026-09-13'},{campo:'noches',antes:2,ahora:1}],...extra});
function lector(rows,cont=[]){return {crearLectura:async()=>({estado:()=>({generacion:4}),listarHojas:()=>['Sep26'],consultarHoja:async h=>{cont.push(h);return {reservas:rows,cobertura:{geometria:true}};}})};}
const sistema={id:'e1',reserva_id:'r1',estado_operativo:'checked_out'};
test('1HRA TINAJA indica duración y conserva el intervalo horario explícito',()=>{
 assert.deepEqual(S.horasDeServicio('1HRA TINAJA CORTESÍA tonel 22:15 a 23:15'),['22:15','23:15']);
 assert.deepEqual(S.horasDeServicio('Tonel a la 1 HR'),['01:00']);
 assert.deepEqual(S.horasDeServicio('Jacuzzi a las 19 HRS'),['19:00']);
 assert.deepEqual(S.horasDeServicio('Tinaja 1:00'),['01:00']);
 assert.deepEqual(S.horasDeServicio('12hrs tonel'),['12:00']);
});
const caso=(extra={})=>({...registro(),sistema,...extra});
function calendarioDias(noches,{libre=true,texto='2 noches'}={}){
 const celdas=[{r:1,c:51,valor:'13 nov',fechaISO:'2026-11-13'},{r:1,c:55,valor:'14 nov',fechaISO:'2026-11-14'},
  {r:1,c:59,valor:'15 nov',fechaISO:'2026-11-15'},{r:10,c:0,valor:'cabaña 9'},
  {r:10,c:51,valor:`Persona Ejemplo // 2 ADL // ${texto}`},{r:24,c:51,valor:'Pagos de arriendos de hoy'}];
 if(libre)celdas.push({r:10,c:51+4*noches,valor:'LIBRE'});
 return S.normalizarHoja({celdas,combinaciones:[{s:{r:10,c:51},e:{r:10,c:53+4*(noches-1)}}]},'Nov26');
}
async function contextoCalendario(data){
 const actual=data.reservas[0],l={crearLectura:async()=>({estado:()=>({generacion:1}),listarHojas:()=>['Nov26'],consultarHoja:async()=>data})};
 const [item]=await C.actualizarDesdeLibro([registro({actual,anterior:actual})],l);
 return {...item,sistema,contexto:C.construir({...item,sistema})};
}
test('contrasta texto con fechas de encabezados y muestra el día LIBRE de la misma cabaña',async()=>{
 const item=await contextoCalendario(calendarioDias(1)),e=item.contexto.calendario;
 assert.equal(e.rango,'AZ11:BB11');assert.deepEqual(e.noches,['2026-11-13']);assert.equal(e.siguiente_libre.celda,'BD11');
 const aviso=item.contexto.avisos.find(x=>x.codigo==='noches_contradictorias').texto;
 assert.match(aviso,/texto dice 2 noches.*noche del 13-11-2026.*14-11-2026.*LIBRE/);
 const html=require('../js/supabase-asistente-libro-actualizacion-v1.js').renderizarPendientes({items:[item]});
 assert.match(html,/Celdas revisadas: Nov26 · AZ11:BB11\. LIBRE: BD11/);
});
test('dos días ocupados y texto de dos noches se corroboran: no crea una contradicción',async()=>{
 const item=await contextoCalendario(calendarioDias(2));
 assert.equal(item.actual.fecha_checkout,'2026-11-15');assert.deepEqual(item.contexto.calendario.noches,['2026-11-13','2026-11-14']);
 assert.ok(!item.contexto.avisos.some(x=>x.codigo==='noches_contradictorias'));
 assert.match(item.contexto.hechos.join(' '),/2 noches del 13-11-2026 al 14-11-2026/);
});
test('no inventa LIBRE por una celda vacía, ni usa el LIBRE de otra cabaña',async()=>{
 const data=calendarioDias(1,{libre:false});data.espacios.push({fecha:'2026-11-14',cabana:8,estado:'libre_explicito',origen:{celda:'BD10'}});
 const item=await contextoCalendario(data);assert.equal(item.contexto.calendario.siguiente_libre,null);
 assert.doesNotMatch(item.contexto.avisos.find(x=>x.codigo==='noches_contradictorias').texto,/LIBRE/);
});
test('duración explícita con extensión se contrasta completa y no sólo con la primera noche',async()=>{
 const item=await contextoCalendario(calendarioDias(2,{texto:'1 noche // pidió extender 1 noche'}));
 assert.equal(item.actual.noches_texto,1);assert.equal(item.actual.noches_texto_efectivas,2);
 assert.ok(!item.contexto.avisos.some(x=>x.codigo==='noches_contradictorias'));
});
test('la extensión de celdas sobrevive a un aviso anterior que sólo incluía notas',async()=>{
 const anterior=calendarioDias(1,{texto:'1 noche'});
 const actual=calendarioDias(2,{texto:'1 noche // EXTENDIÓ UNA NOCHE CON TARIFA ESPECIAL POR PAGAR'});
 const [reserva]=anterior.reservas;
 const nota={campo:'notas_importantes',antes:['Nota anterior'],ahora:[]};
 const extension=[{campo:'fecha_checkout',antes:'2026-11-14',ahora:'2026-11-15'},
  {campo:'noches',antes:1,ahora:2}];
 const informe=global.HAIKU_LIBRO_DIFERENCIAS_V1.comparar([anterior],[actual]);
 assert.deepEqual(informe.modificadas[0].cambios.slice(0,2),extension);
 const fuente={crearLectura:async()=>({
  estado:()=>({generacion:4}),listarHojas:()=>['Nov26'],consultarHoja:async()=>actual
 })};
 const pendiente=registro({anterior:reserva,actual:reserva,cambios:[nota]});
 const [vigente]=await C.actualizarDesdeLibro([pendiente],fuente);
 assert.deepEqual(vigente.cambios,[...extension,nota]);
 assert.deepEqual(vigente.fuente_vigente.calendario.noches,['2026-11-13','2026-11-14']);
 assert.deepEqual(pendiente.cambios,[nota]);
 const ctx={HAIKU_LIBRO_SEMANTICA:S,structuredClone,console,Intl,Date,haikuTienePermiso:()=>true};
 vm.runInNewContext(fs.readFileSync(require.resolve('../js/haiku-libro-consultas-v1.js'),'utf8'),ctx);
 const tabla={id:'e1',reserva_id:'r1',fecha_ingreso:reserva.fecha_checkin,fecha_salida:reserva.fecha_checkout,
  estado_estadia:'confirmada',tipo_estadia:'alojamiento',adultos:2,cabanas:{numero:reserva.cabana},
  reservas:{id:'r1',titular_nombre:reserva.titular,estado_reserva:'confirmada'}};
 const db={auth:{getSession:async()=>({data:{session:{user:{id:'operador-ficticio'}}}})},from(nombre){
  const q={select(){return q},order(){return q},range:async()=>({data:nombre==='reserva_estadias'?[tabla]:[]})};
  return q;
 },rpc(){assert.fail('Detectar la extensión no escribe en Proyecto H');}};
 const resultado=await ctx.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados([vigente],db,{generacion:4});
 assert.deepEqual(Array.from(resultado.items[0].cambios,c=>c.campo),['fecha_checkout','noches','observaciones_libro']);
 assert.equal(resultado.items[0].requiereConfirmarEstadia,true);
 assert.equal(resultado.reservas.length,0);
});
test('geometría incierta o fechas deducidas del texto no se presentan como celdas comprobadas',async()=>{
 for(const cambios of [{geometria_inequivoca:false},{geometria_resuelta_texto:true}]){
  const data=calendarioDias(1);Object.assign(data.reservas[0],cambios);
  const item=await contextoCalendario(data);assert.equal(item.fuente_vigente.calendario,null);assert.equal(item.contexto.calendario,undefined);
 }
});
test('pendiente de una salida antigua vuelve al Libro vigente, conservando su ID y evidencia anterior',async()=>{
 const original=registro(),previo=structuredClone(original),out=await C.actualizarDesdeLibro([original],lector([r()]));
 assert.equal(out[0].id,'p1');assert.equal(out[0].actual.fecha_checkout,'2026-09-14');assert.equal(out[0].cambios[0].ahora,'2026-09-14');
 assert.equal(out[0].fuente_vigente.estado,'verificada');assert.deepEqual(original,previo);
});
test('dos pendientes de una ficha se agrupan sin perder notas, servicios ni IDs; una lectura por hoja',async()=>{
 const lecturas=[],a=registro(),b=registro({id:'p2',cambios:[{campo:'notas_importantes',antes:[],ahora:['Batas']}]});
 const out=await C.actualizarDesdeLibro([a,b],lector([r({notas_importantes:['Batas']})],lecturas));
 assert.equal(out.length,1);assert.deepEqual(out[0].ids_origen,['p1','p2']);assert.equal(out[0].cambios.length,3);assert.deepEqual(lecturas,['Sep26']);
});
test('no mezcla dos estadías de una misma persona',async()=>{
 const otra=r({id:'Sep26!BY9',fecha_checkin:'2026-09-22',fecha_checkout:'2026-09-24'});
 const out=await C.actualizarDesdeLibro([registro(),registro({id:'p2',actual:otra,anterior:otra})],lector([r(),otra]));
 assert.equal(out.length,2);
});
test('no confunde ausencia, duplicados o errores de lectura con cancelación o resolución',async()=>{
 for(const [rows,estado] of [[[],'no_encontrada'],[[r(),r()],'ambigua'],[[r({titular:'Otra Persona',rut_documento:'11111111-1'})],'no_encontrada']]){
  const out=await C.actualizarDesdeLibro([registro()],lector(rows));assert.equal(out[0].fuente_vigente.estado,estado);
 }
 const out=await C.actualizarDesdeLibro([registro()],{crearLectura:async()=>{throw Error('sin conexión')}});assert.equal(out[0].fuente_vigente.estado,'no_disponible');
});
test('no verifica una hoja incompleta y conserva cancelaciones para su flujo específico',async()=>{
 const l=lector([]);l.crearLectura=async()=>({estado:()=>({generacion:4}),listarHojas:()=>['Sep26'],consultarHoja:async()=>({reservas:[r()],cobertura:{geometria:false}})});
 const cancelada=registro({tipo:'cancelacion',actual:null});const out=await C.actualizarDesdeLibro([registro(),cancelada],l);
 assert.equal(out[0].fuente_vigente.estado,'no_disponible');assert.deepEqual(out[1],cancelada);
});
test('una cancelación exige bloque explícito, misma persona, fecha y datos de respaldo',async()=>{
 const evidencia={bloque:'CANCELACIONES',titular:'Persona Ejemplo',fecha_checkin:'2026-09-12',noches:1,rut_documento:'19548208-k'};
 const l=lector([]);l.crearLectura=async()=>({estado:()=>({generacion:4}),listarHojas:()=>['Sep26'],consultarHoja:async()=>({reservas:[],cancelaciones:[evidencia],cobertura:{geometria:true}})});
 assert.equal((await C.actualizarDesdeLibro([registro()],l))[0].fuente_vigente.estado,'cancelada');
 evidencia.bloque='PETICIONES';assert.equal((await C.actualizarDesdeLibro([registro()],l))[0].fuente_vigente.estado,'no_encontrada');
 evidencia.bloque='CANCELACIONES';evidencia.fecha_checkin='2026-09-22';assert.equal((await C.actualizarDesdeLibro([registro()],l))[0].fuente_vigente.estado,'no_encontrada');
});
function cliente(tablas,llamadas=[],demora){return {from(nombre){llamadas.push(nombre);let ids,campo;const q={select(){return q},in(k,v){campo=k;ids=v;return q},order(){return q},limit(){return q},abortSignal(){return q},then(a,b){return (demora?demora(nombre):Promise.resolve({data:(tablas[nombre]||[]).filter(x=>ids.includes(x[campo]))})).then(a,b)}};return q;}};}
const tablas={eventos_auditoria:[],estadia_noches:[{id:'n1',estadia_id:'e1',fecha:'2026-09-12'},{id:'n2',estadia_id:'e1',fecha:'2026-09-13'}],vista_estado_cargos:[1,2].map(n=>({cargo_id:'c'+n,reserva_id:'r1',estadia_id:'e1',estadia_noche_id:'n'+n,tipo_cargo:'alojamiento',estado:'activo',monto:162000,monto_ajustado:162000,aplicado_neto:162000,saldo_cargo:0}))};
test('explica cobros y pagos de la noche retirada sin alterar cantidades ni emitir escrituras',async()=>{
 const llamadas=[],out=await C.enriquecer([caso()],cliente(tablas,llamadas),{puedeVerPagos:true});
 assert.deepEqual(out[0].contexto.finanzas,{total:324000,aplicado:324000,retirado:162000,pagadoRetirado:162000});
 assert.match(out[0].contexto.avisos[0].texto,/162\.000/);assert.equal(llamadas.length,3);
});
test('las lecturas se agrupan: 100 tarjetas no generan 100 consultas',async()=>{
 const llamadas=[];await C.enriquecer(Array.from({length:100},()=>caso()),cliente(tablas,llamadas),{puedeVerPagos:true});
 assert.deepEqual(llamadas.sort(),['estadia_noches','eventos_auditoria','vista_estado_cargos']);
});
test('la burbuja conserva el contexto de servicios sin consultar auditoría ni cobros',async()=>{
 const llamadas=[];
 const item=caso({cambios:[...registro().cambios,{campo:'servicios'}]});
 const [resultado]=await C.enriquecer([item],cliente(tablas,llamadas),{
  consultarHistorialYFinanzas:false,puedeVerPagos:true,
  comparacion:{serviciosDetalle:[{estado:'faltante',reserva:item.actual,servicio:{concepto:'tonel'}}]}
 });
 assert.deepEqual(llamadas,[]);
 assert.equal(resultado.contexto.servicios[0].concepto,'tonel');
 assert.equal(resultado.contexto.finanzas,null);
});
test('notas y servicios reutilizan la comparación, sin lecturas financieras innecesarias',async()=>{
 const llamadas=[];const out=await C.enriquecer([caso({cambios:[{campo:'servicios'}]})],cliente(tablas,llamadas),{comparacion:{serviciosDetalle:[{estado:'en_sistema',reserva:r(),servicio:{concepto:'masaje',hora:'16:00'}},{estado:'faltante',reserva:r(),servicio:{concepto:'tonel',hora:'17:15'}}]}});
 assert.deepEqual(llamadas,['eventos_auditoria']);assert.equal(out[0].contexto.servicios.length,2);assert.equal(out[0].contexto.servicios[0].estado,'en_sistema');
 assert.doesNotMatch(out[0].contexto.hechos.join(' '),/servicio.*o nota/);
});
test('sin permiso de pagos o sin cargos visibles no informa cero ni permite concluir precio conservado',async()=>{
 const llamadas=[],out=await C.enriquecer([caso()],cliente(tablas,llamadas),{puedeVerPagos:false});
 assert.deepEqual(llamadas,['eventos_auditoria']);assert.equal(out[0].contexto.finanzas,null);assert.equal(out[0].contexto.avisos[0].codigo,'cobros_no_comprobados');
 const vacio=await C.enriquecer([caso()],cliente({}),{puedeVerPagos:true});assert.equal(vacio[0].contexto.finanzas,null);
});
test('fallos y lecturas truncadas se muestran como contexto no comprobado',async()=>{
 for(const respuesta of [{error:{message:'RLS'}},{data:Array(500).fill({})},{data:null}]){
 const out=await C.enriquecer([caso()],cliente({},[],async()=>respuesta),{puedeVerPagos:true});assert.equal(out[0].contexto.finanzas,null);
 }
});
test('el plazo limita la espera y una respuesta tardía no cambia el informe entregado',async()=>{
 let terminar;const promesa=new Promise(r=>terminar=r),inicio=Date.now();
 const out=await C.enriquecer([caso()],cliente({},[],()=>promesa),{puedeVerPagos:true,plazoMs:15});
 assert.ok(Date.now()-inicio<250);const antes=JSON.stringify(out);terminar({data:tablas.vista_estado_cargos});await new Promise(r=>setImmediate(r));assert.equal(JSON.stringify(out),antes);
});
test('distingue contradicción de noches, cambios en ambas fuentes e historial comprobado',()=>{
 const item=caso({actual:r({fecha_checkout:'2026-09-13',noches:1,noches_texto:2}),cambios:[{campo:'fecha_checkout',antes:'2026-09-14',ahora:'2026-09-13',proyecto:'2026-09-15'}]});
 const c=C.construir(item,{historial:{rows:[{reserva_id:'r1',estadia_id:'e1',creado_en:'2026-11-06',cambios:[{campo:'fecha_salida',anterior:'2026-09-14',nuevo:'2026-09-15'}]}]}});
 assert.ok(c.avisos.some(x=>x.codigo==='noches_contradictorias'));assert.ok(c.avisos.some(x=>x.codigo==='cambio_en_ambas_fuentes'));assert.match(C.fraseHistorial(c.historial),/14-09-2026 → 15-09-2026/);
});
test('integración: el pendiente obsoleto se resuelve con Libro actual y H, sin RPC ni cambios financieros',async()=>{
 const ctx={HAIKU_LIBRO_SEMANTICA:S,structuredClone,console,Intl,Date};vm.runInNewContext(fs.readFileSync(require.resolve('../js/haiku-libro-consultas-v1.js'),'utf8'),ctx);
 const vigente=await C.actualizarDesdeLibro([registro()],lector([r()]));
 const tabla={id:'e1',reserva_id:'r1',fecha_ingreso:'2026-09-12',fecha_salida:'2026-09-14',estado_estadia:'checked_out',tipo_estadia:'alojamiento',adultos:2,ninos:0,mascotas:0,cabanas:{numero:7},reservas:{id:'r1',titular_nombre:'Persona Ejemplo',titular_numero_documento:'19548208-k',estado_reserva:'checked_out'}};
 const db={auth:{getSession:async()=>({data:{session:{user:{id:'u'}}}})},from(){const q={select(){return q},lte(){return q},gte(){return q},order(){return q},range:async()=>({data:[tabla]})};return q;},rpc(){assert.fail('No debe escribir');}};
 const out=await ctx.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados(vigente,db,{generacion:4});
 assert.equal(out.items.length,0);assert.equal(out.resueltos[0],'p1');assert.equal(out.resueltosDetalle[0].motivo,'ya_coincide');
 const noVerificado=await ctx.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados([{...registro(),fuente_vigente:{estado:'no_disponible'}}],db,{generacion:4});
 assert.equal(noVerificado.items[0].accionable,false);assert.equal(noVerificado.reservas.length,0);
 const altaNoVerificada=await ctx.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados([{...registro({tipo:'nueva',actual:r()}),fuente_vigente:{estado:'no_disponible'}}],db,{generacion:4});
 assert.equal(altaNoVerificada.resueltos.length,0);assert.equal(altaNoVerificada.items[0].accionable,false);
 const cancelada={...registro({tipo:'nueva',cambios:[]}),fuente_vigente:{estado:'cancelada'}};
 const activa=await ctx.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados([cancelada],db,{generacion:4});
 assert.equal(activa.resueltos.length,0);assert.equal(activa.items[0].accionable,false);
 tabla.reservas.titular_nombre='Otra Persona';tabla.reservas.titular_numero_documento='11111111-1';
 const cerrada=await ctx.HAIKU_LIBRO_CONSULTAS.revalidarCambiosDetectados([cancelada],db,{generacion:4});
 assert.equal(cerrada.items.length,0);assert.equal(cerrada.resueltosDetalle[0].motivo,'cancelada_en_libro');
});

for(const campo of ['fechas','cabaña']){
 test(`el cambio de ${campo} identificado por el historial requiere confirmación individual`,async()=>{
  const anterior=r({estado_operativo:'confirmada',
   ...(campo==='fechas'?{rut_documento:null}:{fecha_checkout:'2026-09-12',tipo_estadia:'full_day',noches:0})});
  const valores=campo==='fechas'?{fecha_checkin:'2026-12-10',fecha_checkout:'2026-12-12'}:{cabana:8,estado_operativo:'checked_out'};
  const actual={...anterior,...valores};
  const cambios=Object.entries(valores).map(([campo,ahora])=>({campo,antes:anterior[campo],ahora}));
  const tabla={id:'e1',reserva_id:'r1',fecha_ingreso:anterior.fecha_checkin,fecha_salida:anterior.fecha_checkout,
   estado_estadia:'confirmada',tipo_estadia:campo==='fechas'?'alojamiento':'fullday',adultos:2,ninos:0,mascotas:0,
   cabanas:{numero:anterior.cabana},reservas:{id:'r1',titular_nombre:anterior.titular,
   titular_numero_documento:anterior.rut_documento,estado_reserva:'confirmada'}};
  const llamadas=[];
  const db={
   auth:{getSession:async()=>({data:{session:{user:{id:'operador-ficticio'}}}})},
   from(nombre){
    const q={select(){return q},order(){return q},range:async()=>({data:nombre==='reserva_estadias'?[tabla]:[]})};
    return q;
   },
   async rpc(nombre,args){
    assert.equal(nombre,'haiku_reprogramacion_preparar_v1');
    llamadas.push(args);
    return {data:{version:1,reserva_id:'r1',estadia_id:'e1',firma:'propuesta-ficticia',
     origen:{cabana_numero:anterior.cabana,fecha_ingreso:anterior.fecha_checkin,fecha_salida:anterior.fecha_checkout},
     destino:args.p_destino,items:[],bloqueos:[],snapshot:{estadia:{tipo_estadia:tabla.tipo_estadia}}}};
   }
  };
  const ctx={HAIKU_LIBRO_SEMANTICA:S,structuredClone,console,Intl,Date,
   HAIKU_LIBRO_RESERVA_V1:{estado:()=>({generacion:4,version:'lectura-fixture'})},
   HAIKU_REPROGRAMACION_V1:require('../js/haiku-reprogramacion-estadia-v1.js'),
   haikuSesion:{usuario:{activo:true},roles:['admin']},haikuTienePermiso:()=>true};
  for(const script of ['haiku-libro-consultas-v1','supabase-asistente-libro-actualizacion-v1'])
   vm.runInNewContext(fs.readFileSync(require.resolve('../js/'+script+'.js'),'utf8'),ctx);
  const api=ctx.HAIKU_LIBRO_CONSULTAS;
  const resultado=await api.revalidarCambiosDetectados([registro({anterior,actual,cambios,
   fuente_vigente:{estado:'verificada'}})],db,{generacion:4});
  const [item]=resultado.items;
  assert.equal(item.accionable,false);
  assert.equal(item.requiereConfirmarEstadia,true);
  assert.equal(resultado.reservas.length,0);
  assert.equal(llamadas.length,0);
  assert.equal(item.preparacion.traslado.id,'e1');
  const html=ctx.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1.renderizarPendientes(resultado);
  assert.match(html,/data-haku-aprobar-pendiente="0">Aprobación manual/);
  assert.match(html,/revisa el origen y el destino/);
  assert.doesNotMatch(html,/data-haku-preparar-pendientes/);
  const plan=await api.prepararIncorporacion(item.preparacion,new Map(),new Set(),db);
  assert.equal(llamadas.length,1);
  const enviados=api.serializarIncorporacion(plan);
  assert.equal(enviados.length,1);
  assert.equal(enviados[0].tipo,'reserva_actualizar');
  assert.equal(enviados[0].reserva_id,'r1');
  assert.equal(enviados[0].estadia_id,'e1');
  assert.equal(enviados[0].reprogramacion_v1.propuesta.destino.fecha_ingreso,actual.fecha_checkin);
  assert.equal(enviados[0].reprogramacion_v1.propuesta.destino.fecha_salida,actual.fecha_checkout);
  assert.equal(enviados[0].reprogramacion_v1.propuesta.destino.cabana_numero,actual.cabana);
  if(campo==='cabaña')assert.equal(enviados[0].estadia.despues.estado_estadia,'checked_out');
 });
}
test('lote canónico conserva estilos, texto enriquecido y semántica; abre XLSX y ZIP una sola vez',async()=>{
 const path=require('node:path'),os=require('node:os'),assets=process.env.HAIKU_LIBRO_WORKER_ASSETS||path.join(os.tmpdir(),'haiku-jonathan-real-xlsx');
 const XLSX=require(path.join(assets,'xlsx.full.min.js')),JSZip=require(path.join(assets,'jszip.min.js'));
 let lecturas=0,zips=0;
 const L=require('../js/supabase-libro-reserva-worker-v1.js').crearLector({XLSX:{...XLSX,read(...args){lecturas++;return XLSX.read(...args)}},JSZip:{loadAsync(...args){zips++;return JSZip.loadAsync(...args)}}});
 const bytes=fs.readFileSync(path.join(__dirname,'fixtures/libro-reconciliacion-oct26-real.xlsx'));
 const lote=await L.leerHojas(bytes,['Oct26']);assert.equal(lecturas,1);assert.equal(zips,1);
 const individual=await L.leerHoja(bytes,'Oct26');
 assert.deepEqual(lote[0].datos,individual);assert.deepEqual(S.normalizarHoja(lote[0].datos,'Oct26'),S.normalizarHoja(individual,'Oct26'));
 await assert.rejects(L.leerHojas(bytes,[]),/1 y 8/);await assert.rejects(L.leerHojas(bytes,['Oct26','Oct26']),/distintas/);
});
test('la actualización del contexto pide un lote único de las hojas necesarias',async()=>{
 let llamadas=0;const l={crearLectura:async()=>({estado:()=>({generacion:4}),listarHojas:()=>['Sep26','Oct26'],consultarHojas:async nombres=>{
  llamadas++;assert.deepEqual(nombres,['Sep26']);return [{hoja:'Sep26',reservas:[r()],cobertura:{geometria:true}}];
 },consultarHoja(){assert.fail('No debe repetir la lectura por hoja')}})};
 const out=await C.actualizarDesdeLibro([registro(),registro({id:'p2'})],l);assert.equal(llamadas,1);assert.equal(out[0].fuente_vigente.estado,'verificada');
});

test('la consulta mensual y los avisos guardados comprueban ambos tramos de la misma estadía',async()=>{
 const a=r({id:'Nov26!DP7',hoja:'Nov26',cabana:5,rut_documento:null,estado_operativo:'sin_checkin',noches:1,noches_texto:2,
  fecha_checkin:'2026-11-30',fecha_checkout:'2026-12-01',coordenadas_origen:{hoja:'Nov26',celda:'DP7'},texto_original:'Persona Ejemplo // 2 ADL // 2 noches'});
 const b={...a,id:'Dic26!C7',hoja:'Dic26',fecha_checkin:'2026-12-01',fecha_checkout:'2026-12-02',coordenadas_origen:{hoja:'Dic26',celda:'C7'}};
 const hojas={Nov26:{hoja:'Nov26',reservas:[a],cobertura:{geometria:true}},Dic26:{hoja:'Dic26',reservas:[b],cobertura:{geometria:true}}};
 const lecturas=[];
 const fuente={listo:async()=>{},estado:()=>({cargado:true,generacion:4}),listarHojas:()=>Object.keys(hojas),
  consultarHoja:async hoja=>{lecturas.push(hoja);return structuredClone(hojas[hoja]);}};
 const ctx={HAIKU_LIBRO_SEMANTICA:S,HAIKU_LIBRO_DIFERENCIAS_V1:require('../js/haiku-libro-diferencias-v1.js'),structuredClone,console,Intl,Date};
 vm.runInNewContext(fs.readFileSync(require.resolve('../js/haiku-libro-consultas-v1.js'),'utf8'),ctx);
 const api=ctx.HAIKU_LIBRO_CONSULTAS;
 const consulta=await api.consultar('reservas de diciembre 2026',fuente);
 assert.equal(consulta.reservas.length,1);
 assert.equal(consulta.reservas[0].fecha_checkin,'2026-11-30');
 assert.equal(consulta.reservas[0].fecha_checkout,'2026-12-02');
 assert.deepEqual(lecturas,['Dic26','Nov26']);

 const avisos=[a,b].map((actual,i)=>({id:'aviso-'+i,tipo:'nueva',actual,cambios:[]}));
 const vigentes=await C.actualizarDesdeLibro(avisos,{crearLectura:async()=>fuente});
 assert.equal(vigentes.length,1);
 assert.deepEqual(vigentes[0].ids_origen,['aviso-0','aviso-1']);
 assert.equal(vigentes[0].actual.noches,2);
 const partidas=[a,b].map((r,i)=>({id:'e'+i,reserva_id:'r'+i,cabanas:{numero:5},
  fecha_ingreso:r.fecha_checkin,fecha_salida:r.fecha_checkout,estado_estadia:'pendiente',tipo_estadia:'alojamiento',
  reservas:{id:'r'+i,titular_nombre:r.titular,estado_reserva:'pendiente',observaciones:'[DATOS DEL LIBRO]\n2 noches\n[/DATOS DEL LIBRO]'}}));
 const db=(estadias)=>({auth:{getSession:async()=>({data:{session:{user:{id:'u'}}}})},from(tabla){
  const q={select(){return q},order(){return q},lte(){return q},gte(){return q},range:async()=>({data:tabla==='reserva_estadias'?estadias:[]})};return q;
 },rpc(){assert.fail('la validación de la propuesta no escribe');}});
 const nueva=await api.revalidarCambiosDetectados(vigentes,db([]),{generacion:4});
 assert.equal(nueva.items.length,1);assert.equal(nueva.items[0].accionable,true);
 const operaciones=api.serializarIncorporacion(api.crearPlanIncorporacion(nueva.reservas,nueva.comparacion));
 assert.equal(operaciones.length,1);assert.equal(operaciones[0].tipo,'reserva_nueva');
 assert.equal(operaciones[0].estadias.length,1);
 const [estadia]=operaciones[0].estadias;
 assert.equal(estadia.cabana_numero,5);assert.equal(estadia.noches,2);
 assert.equal(estadia.datos.fecha_ingreso,'2026-11-30');assert.equal(estadia.datos.fecha_salida,'2026-12-02');

 const revalidada=await api.revalidarCambiosDetectados(vigentes,db(partidas),{generacion:4});
 assert.equal(revalidada.items.length,1);assert.equal(revalidada.items[0].accionable,false);
 assert.match(revalidada.items[0].revision.motivos.join(' '),/ya están guardados sus tramos por separado/);
 assert.equal(revalidada.reservas.length,0);
 const mensual=await api.consultar('comparar reservas de diciembre 2026 con Proyecto H',fuente,db(partidas));
 assert.equal(mensual.comparacion.length,1);
 assert.equal(mensual.comparacion[0].categoria,'tramos_mensuales_incorporados');
 assert.equal(mensual.comparacion.cambiosLibro.filter(c=>c.campo==='reserva').length,0);
 const guardada=await api.revalidarCambiosDetectados(vigentes,db([{...partidas[0],fecha_salida:b.fecha_checkout}]),{generacion:4});
 assert.equal(guardada.items.length,0);assert.equal(guardada.resueltos.length,1);
});

test('la lectura une diciembre y enero con una errata de duración o con la misma ficha completa',async()=>{
 const hoja=(nombre,fechas,cantidad,texto)=>{
  const inicio=nombre==='Dic26'?6:2;
  const celdas=fechas.map((fechaISO,i)=>({r:1,c:2+4*i,valor:fechaISO.slice(-2)+' '+nombre.slice(0,3),fechaISO}));
  celdas.push({r:2,c:0,valor:'cabaña 1'},{r:2,c:inicio,valor:texto},{r:24,c:2,valor:'Pagos de arriendos de hoy'});
  return S.normalizarHoja({celdas,combinaciones:[{s:{r:2,c:inicio},e:{r:2,c:inicio+2+4*(cantidad-1)}}]},nombre);
 };
 const registro='Persona Ejemplo // 2 ADL // 14-11-2026 // contacto@example.test';
 const diciembre=['2026-12-30','2026-12-31'];
 const enero=['2027-01-01','2027-01-02','2027-01-03'];
 for(const [duracion,salida,noches] of [[' // 3 ncohes','2027-01-03',3],['','2027-01-02',2]]){
  const d=hoja('Dic26',diciembre,1,registro+duracion),e=hoja('Ene27',enero,noches-1,registro+duracion);
  assert.equal(d.reservas[0].noches_texto,duracion?3:null);
  const [unica,...resto]=S.consolidarEstadiasMensuales([...d.reservas,...e.reservas]);
  assert.equal(resto.length,0);
  assert.deepEqual([unica.fecha_checkin,unica.fecha_checkout,unica.noches],['2026-12-31',salida,noches]);
  assert.deepEqual(unica.tramos_mensuales.map(t=>t.hoja),['Dic26','Ene27']);
  assert.deepEqual(unica.advertencias,[]);
 }
 for(const [a,b] of [
  [registro,registro.replace('14-11','15-11')],
  [registro+' // 2 noches // 3 noches',registro+' // 2 noches // 3 noches'],
  [registro+' // 1 noche',registro+' // 1 noche']
 ]){
  const tramos=[...hoja('Dic26',diciembre,1,a).reservas,...hoja('Ene27',enero,1,b).reservas];
  assert.equal(S.consolidarEstadiasMensuales(tramos).length,2);
 }
});
test('cerrar un caso agrupado retira sus dos avisos y conserva el pendiente no resuelto',async()=>{
 const libroActual=lector([r()]);
 const ctx={HAIKU_LIBRO_CONTEXTO_V1:{...C,actualizarDesdeLibro:rows=>C.actualizarDesdeLibro(rows,libroActual)},HAIKU_LIBRO_RESERVA_V1:libroActual,structuredClone,Date};
 vm.runInNewContext(fs.readFileSync(require.resolve('../js/supabase-asistente-libro-actualizacion-v1.js'),'utf8'),ctx);
 let historial={version:1,cambios:[registro(),registro({id:'p2'}),registro({id:'p3',actual:r({id:'Sep26!ZZ99',titular:'Otra Persona',rut_documento:'11111111-1'})})]},consultas=0;
 const cache=ctx.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1.crearCachePendientes({generacion:()=>4,leer:async()=>historial,guardar:async x=>{historial=x},revalidarCambios:async rows=>{
  consultas++;assert.equal(rows.length,2);return {items:[rows[1]],resueltos:[rows[0].id],resueltosDetalle:[rows[0]],reservas:[]};
 }});
 const informe={estado:'sin_cambios',libro_actual:{generacion:4}};
 await cache.obtener(informe);assert.deepEqual(Array.from(historial.cambios,x=>x.id),['p3']);await cache.obtener(informe);assert.equal(consultas,1);
});
test('servicios reutilizan el contexto de lectura; su revisión independiente vuelve a consultar las reservas',async()=>{
 const {entorno}=require('./fixtures/libro-servicio-manual.cjs'),e=entorno(),llamadas=[],from=e.c.haikuSupabase.from;
 e.c.haikuSupabase.from=t=>{llamadas.push(t);return from(t)};
 const sistema=e.state.db.reserva_estadias.map(x=>({...x,...e.state.db.reservas.find(r=>r.id===x.reserva_id),id:x.id,cabana_numero:e.state.db.cabanas.find(c=>c.id===x.cabana_id).numero}));
 const a=await e.api.compararReservas(e.state.reservas,{desde:'2026-10-10',hasta:'2026-10-11'},e.c.haikuSupabase,sistema);
 assert.ok(a.items.length);assert.ok(!llamadas.includes('reserva_estadias'));assert.ok(!llamadas.includes('reservas'));assert.ok(!llamadas.includes('cabanas'));
 llamadas.length=0;await e.construir();assert.ok(llamadas.includes('reserva_estadias'));assert.equal(e.state.escrituras.length,0);
});
test('presentación compacta conserva consecuencias, escapa datos y agrupa resueltos sin contarlos como pendientes',()=>{
 const A=require('../js/supabase-asistente-libro-actualizacion-v1.js');
 const item=caso({contexto:{hechos:['Alojamiento: $324.000. Pagos aplicados: $324.000.'],avisos:[{codigo:'noche_con_cobro',texto:'La noche tiene $162.000 de pagos aplicados.'}],servicios:[{estado:'faltante',concepto:'<img src=x>',hora:'17:15'}]}});
 const html=A.renderizarPendientes({items:[item],resueltosDetalle:[{...registro(),motivo:'ya_coincide'},{...registro(),motivo:'cancelada_en_libro'}]});
 assert.match(html,/324\.000/);assert.match(html,/162\.000/);assert.match(html,/Ya resueltos \(2\)/);assert.match(html,/Hay 1 caso/);
 assert.match(html,/Libro actual y Proyecto H ya coinciden/);assert.match(html,/Cancelada en el Libro/);assert.doesNotMatch(html,/<img/);
});
