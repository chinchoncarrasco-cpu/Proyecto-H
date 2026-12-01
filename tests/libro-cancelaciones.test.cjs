const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('./fixtures/dialogos.cjs').vm;
const S=require('../js/haiku-libro-semantica-v1.js'),D=require('../js/haiku-libro-diferencias-v1.js');
const r=()=>({id:'Sep26!C3',hoja:'Sep26',titular:'Carol Vega Ruiz',cabana:1,fecha_checkin:'2026-09-01',fecha_checkout:'2026-09-03',noches:2,tipo_estadia:'alojamiento',advertencias:[],correo:'carol@example.test'});
const e=()=>({bloque:'CANCELACIONES',titular:'Carol Vega Ruiz',fecha_checkin:'2026-09-01',noches:2,correo:'carol@example.test',origen:{hoja:'Sep26',celda:'D16'}});
const sheet=(rs,cs=[])=>({hoja:'Sep26',fechas:['2026-09-01','2026-09-02'],reservas:rs,cancelaciones:cs,cobertura:{geometria:true}});
const compare=(cs,rs=[])=>D.comparar([sheet([r()])],[sheet(rs,cs)]);
test('only positive unique cancellation evidence moves a missing reservation to its own category',()=>{
 assert.equal(compare([]).ya_no_aparecen.length,1);
 const out=compare([e()]);assert.equal(out.cancelaciones_confirmadas.length,1);assert.equal(out.ya_no_aparecen.length,0);assert.equal(out.resumen.cancelaciones_confirmadas,1);assert.equal(out.estado,'ok');
 for(const cs of [[{...e(),fecha_checkin:'2026-09-02'}],[e(),e()],[{...e(),noches:3}],[{...e(),correo:'other@example.test'}],[{...e(),noches:null,correo:null}],[{...e(),bloque:'OTRAS VENTAS'}]])assert.equal(compare(cs).cancelaciones_confirmadas,undefined);
 assert.equal(compare([e()],[r()]).cancelaciones_confirmadas,undefined);
});
test('CANCELACIONES boundaries follow primary labels, preserve source and exclude other areas and payment output',()=>{
 for(const fila of [8,12]){
 const data={celdas:[{r:1,c:2,valor:'1 sep',fechaISO:'2026-09-01'},{r:1,c:6,valor:'2 sep',fechaISO:'2026-09-02'},{r:2,c:0,valor:'cabaña 1'},
 {r:fila,c:0,valor:' CANCELACIONES '},{r:fila,c:3,valor:'CANCELADA A PETICIÓN // Carol Vega Ruiz // 2 noches // carol@example.test'},
 {r:fila-1,c:3,valor:'Otra Persona // 2 noches'},{r:fila+2,c:0,valor:'OTRAS VENTAS NO ASOCIADAS AL CHECK IN DEL DIA'},{r:fila+2,c:3,valor:'Fuera Bloque // 2 noches'},
 {r:fila+4,c:2,valor:'Pagos de arriendos de hoy'},{r:fila+5,c:0,valor:'cabaña 1'}],combinaciones:[{s:{r:fila,c:0},e:{r:fila+1,c:0}},{s:{r:fila+5,c:0},e:{r:fila+7,c:0}}]};
 const res=S.normalizarHoja(data,'Sep26');assert.equal(res.cancelaciones.length,1);assert.equal(res.cancelaciones[0].titular,'Carol Vega Ruiz');assert.equal(res.cancelaciones[0].origen.fila,fila+1);assert.equal(res.cancelaciones[0].fecha_checkin,'2026-09-01');assert.deepEqual(res.pagos,[]);
 }
});
test('la fila inmediatamente anterior a CANCELACIONES se lee aparte de la cabaña activa',()=>{
 const data={celdas:[
  {r:1,c:2,valor:'1 nov',fechaISO:'2026-11-01'},{r:1,c:6,valor:'2 nov',fechaISO:'2026-11-02'},
  {r:12,c:0,valor:'cabaña 11'},{r:12,c:6,valor:'Susana Activa // 2 ADL // 1 noche'},
  {r:13,c:2,valor:'Cancelado por tiempo caducado'},
  {r:13,c:6,valor:'Reserva cancelada por pago // Laura Ejemplo // pedir RUT // laura@example.test // 1 noche'},
  {r:14,c:0,valor:'CANCELACIONES'},
  {r:24,c:2,valor:'Pagos de arriendos de hoy'},{r:25,c:0,valor:'cabaña 11'},
  {r:26,c:3,valor:'Reserva cancelada // Otra Persona // 1 noche'}
 ],combinaciones:[
  {s:{r:12,c:6},e:{r:12,c:8}}, {s:{r:14,c:0},e:{r:22,c:0}}, {s:{r:25,c:0},e:{r:28,c:0}}
 ]};
 const h=S.normalizarHoja(data,'Nov26');
 assert.equal(h.reservas[0].titular,'Susana Activa');
 assert.equal(h.cancelaciones.length,1);
 const [baja]=h.cancelaciones;
 assert.equal(baja.titular,'Laura Ejemplo');
 assert.equal(baja.fecha_checkin,'2026-11-02');
 assert.equal(baja.noches,1);
 assert.equal(baja.origen.celda,'G14');
 assert.equal(baja.cabana,undefined);
 assert.equal(h.cancelaciones_por_identificar.length,1);
 assert.equal(h.cancelaciones_por_identificar[0].origen.celda,'C14');
});

test('reserva activa y cancelación con el mismo RUT quedan en revisión aunque se abrevie el nombre', async () => {
 const F=require('./fixtures/libro-comparacion-readonly.cjs');
 const x=F.caso('estado-contradictorio',(r,db,data)=>{
  const hoja={celdas:[{r:1,c:2,valor:'3 oct',fechaISO:'2026-10-03'},{r:1,c:6,valor:'4 oct',fechaISO:'2026-10-04'},
   {r:1,c:10,valor:'5 oct',fechaISO:'2026-10-05'},{r:2,c:0,valor:'cabaña 1'},
   {r:2,c:2,valor:'Laura Ejemplo // RUT 11.111.111-1 // 2 ADL // 2 noches'},
   {r:14,c:0,valor:'CANCELACIONES'},{r:16,c:3,valor:'Laura Clara Ejemplo Ficticio // 11111111-1 // 2 ADL // 2 noches'},
   {r:24,c:2,valor:'Pagos de arriendos de hoy'},{r:25,c:0,valor:'cabaña 1'}],
   combinaciones:[{s:{r:2,c:2},e:{r:2,c:8}},{s:{r:14,c:0},e:{r:22,c:0}},{s:{r:25,c:0},e:{r:28,c:0}}]};
  Object.assign(data,S.normalizarHoja(hoja,'Oct26'));
  db.reserva_estadias=[];
 });
 const [activa]=x.data.reservas, [cancelada]=x.data.cancelaciones;
 assert.equal(S.mismaPersona(activa.titular,cancelada.titular),false);
 assert.equal(activa.cancelaciones_contradictorias[0].celda,'D17');
 assert.equal(S.reservaYCancelacionCoinciden(activa,{...cancelada,rut_documento:'22222222-2'}),false);
 assert.equal(S.reservaYCancelacionCoinciden(activa,{...cancelada,fecha_checkin:'2026-10-06'}),false);
 activa.pagos=[F.pago({titular:activa.titular})];
 const w=F.web(x.data),Q=w.HAIKU_LIBRO_CONSULTAS,cliente=F.cliente(x.db);
 const r=await Q.consultar(F.consulta,w.HAIKU_LIBRO_RESERVA_V1,cliente);
 assert.equal(r.comparacion[0].categoria,'cancelacion_contradictoria');
 assert.match(String(r.cancelaciones_revision),/reserva activa/);
 assert.equal(r.cancelaciones_confirmadas.length,0);
 const plan=await Q.prepararIncorporacion(r,new Map([[r.comparacion.grupos[0].clave,{valor:'nueva'}]]),new Set(),cliente);
 assert.match(plan.items[0].motivos.join(' '),/Oct26!C3.*Cancelaciones.*Oct26!D17/);
 assert.equal(Q.serializarIncorporacion(plan).length,0);
 assert.ok(plan.items.some(i=>i.reservaPendiente&&i.aprobable===false));
 assert.deepEqual(cliente.mutaciones,[]);
});
test('una reserva activa reagendada se puede conservar sin incorporar datos, pagos ni cancelaciones',async()=>{
 const F=require('./fixtures/libro-comparacion-readonly.cjs');
 const {data,db}=F.caso('reagendada',(r,db)=>{
  Object.assign(r,{correo:'contacto@example.test',telefono:'+56 9 00000001',pagos:[F.pago()],
   cancelaciones_contradictorias:[F.origen('D17')]});
  Object.assign(db.reserva_estadias[0].reservas,{titular_nombre:'Ficticiouno Andrea Apellidouno Segundo',
   correo_contacto:r.correo,telefono_contacto:r.telefono});
 });
 const w=F.web(data),Q=w.HAIKU_LIBRO_CONSULTAS,cliente=F.cliente(db), libro=w.HAIKU_LIBRO_RESERVA_V1;
 const consultar=()=>Q.consultar(F.consulta,libro,cliente);
 const resultado=await consultar(), [grupo]=resultado.comparacion.grupos;
 assert.equal(resultado.comparacion[0].reservaActiva.id,'estadia-ficticia-1');
 const decisiones=new Map([[grupo.clave,{valor:'mantener-activa:estadia-ficticia-1'}]]);
 const plan=await Q.prepararIncorporacion(resultado,decisiones,new Set(),cliente);
 assert.equal(plan.items[0].categoria,'asociadas');
 assert.match(plan.items[0].texto,/Se mantiene la reserva activa/);
 assert.equal(Q.serializarIncorporacion(plan).length,0);
 cliente.db.reserva_estadias[0].reservas.telefono_contacto='+56 9 00000002';
 const actualizado=await consultar();
 const invalido=await Q.prepararIncorporacion(actualizado,decisiones,new Set(),cliente);
 assert.equal(invalido.items[0].categoria,'pendientes');
 assert.equal(Q.serializarIncorporacion(invalido).length,0);
 assert.deepEqual(cliente.mutaciones,[]);
});
function environment(){
 let g=1,allow=true,writerCalls=0,confirmAccepted=true;const caso=compare([e()]).cancelaciones_confirmadas[0];
 const row={id:'r1',titular_nombre:r().titular,correo_contacto:r().correo,estado_reserva:'confirmada',estadias:[{id:'s1',fecha_ingreso:r().fecha_checkin,fecha_salida:r().fecha_checkout,estado_estadia:'confirmada',cabanas:{numero:1}}]};
 const libro={estado:()=>({generacion:g}),consultarHoja:async(h,v)=>v==='anterior'?sheet([r()]):sheet([],[e()])};
 const cliente={auth:{getSession:async()=>({data:{session:{user:{id:'u'}}}})},from(t){const q={select(){return q},eq(){return q},in(){return q},order(){return q},range:async()=>({data:t==='reservas'?[row]:[{id:'s1',reserva_id:'r1'}]})};return q;}};
 const context={structuredClone,HAIKU_LIBRO_SEMANTICA:S,HAIKU_LIBRO_DIFERENCIAS_V1:D,HAIKU_LIBRO_RESERVA_V1:libro,haikuSupabase:cliente,haikuTienePermiso:()=>allow,
 HAIKU_RESERVA_ESTADOS_SUPABASE_V2:{cancelar:async(id,options)=>{if(!confirmAccepted)return;if(await options.antesDeCancelar()===false)return {estado:'sin_cambios'};writerCalls++;return {estado:'cancelada'};}}};
 vm.runInNewContext(fs.readFileSync('js/haiku-libro-cancelaciones-v1.js','utf8'),context);
 return {api:context.HAIKU_LIBRO_CANCELACIONES_V1,context,caso,row,libro,cliente,calls:()=>writerCalls,change:()=>g++,deny:()=>allow=false,rejectConfirm:()=>confirmAccepted=false};
}

function visualEnvironment(){
 const x=environment();
 class Element {
  constructor(tag){this.tag=tag;this.children=[];this.events={};this.textContent='';}
  append(...xs){this.children.push(...xs)} appendChild(x){this.children.push(x)} replaceChildren(...xs){this.children=xs}
  setAttribute(k,v){this[k]=v} addEventListener(k,f){this.events[k]=f}
 }
 x.context.document={createElement:t=>new Element(t)};x.context.addEventListener=(k,f)=>{x.onChange=f;};
 x.out=new Element('div');x.nodes=(el=x.out)=>[el,...el.children.flatMap(c=>x.nodes(c))];x.text=()=>x.nodes().map(e=>e.textContent).join(' ');
 return x;
}
test('review uses real reservation data and only a saved cancellation opens the completed screen',async()=>{
 const x=visualEnvironment(),detected=await x.api.detectarActual(sheet([],[e()]),x.cliente);
 x.api.adjuntar(x.out,detected,1);
 assert.equal(x.nodes().filter(n=>n.className?.includes('haiku-cancelacion-card')).length,1);
 for(const text of ['Carol Vega Ruiz','CAB 1','CANCELACIONES · Sep26 · D16','Confirmada en el Libro','Haku · por verificar','2 noches'])assert.ok(x.text().includes(text),text);
 const button=x.nodes().find(n=>n.tag==='button');assert.equal(button.textContent,'Preparar cancelación');assert.equal(typeof button.events.click,'function');
 await button.events.click();assert.equal(x.calls(),0);
 for(const text of ['Revisar cancelación','Carol Vega Ruiz','CAB 1','1 sep → 3 sep 2026 · 2 noches','Libro · Sep26 · D16 Cancelada','Proyecto H','Activa → Cancelada','Ver reserva'])assert.ok(x.text().includes(text),text);
 const confirmar=x.nodes().find(n=>n.textContent==='Confirmar cancelación');await confirmar.events.click();assert.equal(x.calls(),1);
 for(const text of ['Cancelación completada','Carol Vega Ruiz','Libro · Sep26 · D16','Proyecto H','Cancelada','Volver a la revisión'])assert.ok(x.text().includes(text),text);
 assert.equal(x.nodes().filter(n=>n.textContent==='Carol Vega Ruiz').length,1);
 assert.equal(x.nodes().filter(n=>n.textContent==='Cancelación completada').length,1);
 assert.equal(x.nodes().filter(n=>n.textContent==='Confirmar cancelación').length,0);
 await x.nodes().find(n=>n.textContent==='Volver a la revisión').events.click();assert.match(x.text(),/Proyecto H: Cancelada/);
 await button.events.click();assert.equal(x.calls(),1,'detached or double-clicked action cannot cancel twice');
});

test('back and close preserve the original review nodes without applying a cancellation',async()=>{
 for(const accion of ['Volver','×']){
  const x=visualEnvironment();x.api.adjuntar(x.out,await x.api.detectarActual(sheet([],[e()]),x.cliente),1);
  const original=x.out.children[1].children[0],button=x.nodes().find(n=>n.tag==='button');
  await button.events.click();await x.nodes().find(n=>n.tag==='button'&&n.textContent===accion).events.click();
  assert.equal(x.out.children[1].children[0],original);assert.equal(x.calls(),0);assert.doesNotMatch(x.text(),/Revisar cancelación/);
 }
});

test('compact initial cards keep the stay dates, including month and year boundaries',()=>{
 for(const [entrada,salida,noches,esperado] of [
  ['2026-12-11','2026-12-12',1,'11 → 12 dic 2026 · 1 noche'],
  ['2026-11-30','2026-12-02',2,'30 nov → 2 dic 2026 · 2 noches'],
  ['2026-12-31','2027-01-02',2,'31 dic 2026 → 2 ene 2027 · 2 noches']
 ]){
  const x=visualEnvironment();x.api.adjuntar(x.out,{cancelaciones_confirmadas:[{anterior:{...r(),fecha_checkin:entrada,fecha_checkout:salida,noches},evidencia:e()}]},1);
  assert.ok(x.text().includes(esperado),esperado);
  assert.ok(x.text().includes('CANCELACIONES · Sep26 · D16'));
  assert.ok(x.text().includes('Haku · por verificar'));
  assert.equal(x.calls(),0);
 }
});

test('both screens open the matching reservation through the current inspector',async()=>{
 const x=visualEnvironment(),ids=[];x.context.HAIKU_INSPECTOR_V1={abrirReserva:async id=>{ids.push(id);return true;}};
 x.api.adjuntar(x.out,await x.api.detectarActual(sheet([],[e()]),x.cliente),1);
 await x.nodes().find(n=>n.tag==='button').events.click();await x.nodes().find(n=>n.textContent==='Ver reserva').events.click();
 await x.nodes().find(n=>n.textContent==='Confirmar cancelación').events.click();await x.nodes().find(n=>n.textContent==='Ver reserva').events.click();
 assert.deepEqual(ids,['r1','r1']);assert.equal(x.calls(),1);
});

test('refused confirmation, RPC errors and manual-review blockers never display a false completion',async()=>{
 for(const scenario of ['refused','rpc','permission','identity']){
  const x=visualEnvironment();x.api.adjuntar(x.out,await x.api.detectarActual(sheet([],[e()]),x.cliente),1);
  await x.nodes().find(n=>n.tag==='button').events.click();
  if(scenario==='refused')x.rejectConfirm();
  if(scenario==='rpc')x.context.HAIKU_RESERVA_ESTADOS_SUPABASE_V2.cancelar=async(id,options)=>{await options.antesDeCancelar();throw Error('Error al guardar');};
  if(scenario==='permission')x.deny();
  if(scenario==='identity')x.row.titular_nombre='Otra Persona';
  await x.nodes().find(n=>n.textContent==='Confirmar cancelación').events.click();
  assert.equal(x.calls(),0);assert.doesNotMatch(x.text(),/Cancelación completada|Cambio confirmado/);
  assert.match(x.text(),scenario==='refused'?/Cancelación no confirmada/:scenario==='rpc'?/Error al guardar/:scenario==='permission'?/No tienes permiso/:/no se identifica/);
  assert.equal(x.nodes().find(n=>n.textContent==='Confirmar cancelación').disabled,scenario!=='refused');
 }
});

test('a permission blocker during preparation is presented in the review and cannot be confirmed',async()=>{
 const x=visualEnvironment();x.api.adjuntar(x.out,await x.api.detectarActual(sheet([],[e()]),x.cliente),1);x.deny();
 await x.nodes().find(n=>n.tag==='button').events.click();assert.match(x.text(),/Revisión necesaria.*No tienes permiso/);
 const button=x.nodes().find(n=>n.textContent==='Confirmar cancelación');assert.ok(button.disabled);await button.events.click();assert.equal(x.calls(),0);
});

test('review reflects pending or hosted state and computes nights from the verified stay',async()=>{
 for(const [estado,texto] of [['pendiente','Pendiente'],['hospedada','Hospedada']]){
  const x=visualEnvironment();x.row.estado_reserva=estado;const detected=await x.api.detectarActual(sheet([],[{...e(),noches:null}]),x.cliente);
  x.libro.consultarHoja=async()=>sheet([],[{...e(),noches:null}]);x.api.adjuntar(x.out,detected,1);await x.nodes().find(n=>n.tag==='button').events.click();
  assert.match(x.text(),/2 noches/);assert.equal(x.nodes().find(n=>n['data-estado']===estado).textContent,texto);
 }
});

test('concurrent confirmation is single-flight, and returning an already-cancelled result is not a new completion',async()=>{
 for(const coincide of [false,true]){
  const x=visualEnvironment();let release,calls=0;
  x.context.HAIKU_RESERVA_ESTADOS_SUPABASE_V2.cancelar=async(id,options)=>{
   calls++;await new Promise(ok=>{release=ok;});if(await options.antesDeCancelar()===false)return {estado:'sin_cambios'};return {estado:'cancelada'};
  };
  x.api.adjuntar(x.out,await x.api.detectarActual(sheet([],[e()]),x.cliente),1);await x.nodes().find(n=>n.tag==='button').events.click();
  const button=x.nodes().find(n=>n.textContent==='Confirmar cancelación'),saving=button.events.click();await button.events.click();
  await x.nodes().find(n=>n.textContent==='Volver').events.click();assert.equal(calls,1);
  if(coincide)x.row.estado_reserva='cancelada';release();await saving;
  assert.match(x.text(),coincide?/Ya estaba cancelada/:/Cancelación completada/);if(coincide)assert.doesNotMatch(x.text(),/Cancelación completada/);
 }
});
test('resolved and manual-review cards preserve all cases and have no cancellation buttons',async()=>{
 const x=visualEnvironment();x.row.estado_reserva='cancelada';
 const result=await x.api.detectarActual(sheet([],[e()]),x.cliente);
 result.cancelaciones_revision=['Daniela Ubierna Yáñez · Sep26: La reserva no se identifica de forma única.','Aviso sin estructura: conservar todos los detalles.'];
 x.api.adjuntarResueltas(x.out,result);x.api.adjuntarRevision(x.out,result);
 const sections=x.nodes().filter(n=>n.tag==='details');assert.equal(sections.length,2);assert.ok(sections.every(n=>n.open===false&&n.children[0].tag==='summary'));
 assert.equal(sections[0].children[0].textContent,'Cancelaciones · Ya coincide (1)');assert.equal(sections[1].children[0].textContent,'Cancelaciones por verificar (2)');
 assert.ok(x.out.children.every(n=>n.tag!=='details'),'existing positional accordion colors keep their positions');
 assert.equal(x.nodes().filter(n=>n.tag==='section').length,3);assert.equal(x.nodes().filter(n=>n.tag==='button').length,0);
 for(const text of ['✓ Ya coincide','Proyecto H: Cancelada','No se requiere ninguna escritura.','CANCELACIONES · Sep26 · D16','Daniela Ubierna Yáñez','La reserva no se identifica de forma única.','Aviso sin estructura: conservar todos los detalles.','Sin acción automática.'])assert.ok(x.text().includes(text),text);
});
test('visual preview invalidation retains existing disabled button and prevents writing; ordinary result is untouched',async()=>{
 const x=visualEnvironment();const ordinary={reservas:[]};x.api.adjuntar(x.out,ordinary,1);x.api.adjuntarResueltas(x.out,ordinary);x.api.adjuntarRevision(x.out,ordinary);assert.equal(x.out.children.length,0);
 x.api.adjuntar(x.out,await x.api.detectarActual(sheet([],[e()]),x.cliente),1);const button=x.nodes().find(n=>n.tag==='button');
 await button.events.click();x.onChange();assert.ok(button.disabled);assert.match(x.text(),/El Libro cambió/);assert.doesNotMatch(x.text(),/PREVISUALIZACIÓN/);await button.events.click();assert.equal(x.calls(),0);
 const confirmar=x.nodes().find(n=>n.textContent==='Confirmar cancelación');assert.ok(confirmar.disabled);await confirmar.events.click();assert.equal(x.calls(),0);
});

test('current cancellation is detected with no previous version or an identical previous version',async()=>{
 for(const previous of [null,sheet([],[e()])]){
  const x=environment(),reads=[];x.libro.consultarHoja=async(h,v)=>{reads.push(v);if(v==='anterior'){if(!previous)throw Error('No anterior');return previous;}return sheet([],[e()]);};
  const result=await x.api.detectarActual(sheet([],[e()]),x.cliente);
  assert.equal(result.cancelaciones_confirmadas.length,1);const caso=result.cancelaciones_confirmadas[0];
  assert.equal(caso.fuente,'libro_actual');assert.equal(caso.actual.cabana,1);
  const preview=await x.api.preparar(caso,1);assert.equal(x.calls(),0);
  await x.api.confirmar(preview);assert.equal(x.calls(),1);assert.ok(!reads.includes('anterior'));
 }
});
test('current cancellation conflicts, duplicate evidence, missing signals and non-active state require manual review',async()=>{
 for(const mutate of [
  (x,h)=>h.cancelaciones.push(e()),(x,h)=>h.reservas.push(r()),
  (x,h)=>h.cancelaciones[0].noches=3,(x,h)=>h.cancelaciones[0].correo='other@example.test',
  (x,h)=>Object.assign(h.cancelaciones[0],{noches:null,correo:null}),
  (x,h)=>h.cobertura.geometria=false,(x,h)=>x.row.estado_reserva='no_show',
  (x,h)=>x.row.estadias.push({...x.row.estadias[0],id:'s2'}),
  (x,h)=>x.row.titular_nombre='Carola Vega Ruiz',
  (x,h)=>x.row.estadias[0].fecha_ingreso='2026-09-02'
 ]){const x=environment(),h=sheet([],[e()]);mutate(x,h);const out=await x.api.detectarActual(h,x.cliente);assert.equal(out.cancelaciones_confirmadas.length,0);assert.ok(out.cancelaciones_revision.length);assert.equal(x.calls(),0);}
});
test('one extra exact signal suffices, normalized identity is exact, and two compatible reservations are ambiguous',async()=>{
 const x=environment();x.row.titular_nombre='  CÁROL   VEGA RUIZ ';
 for(const evidence of [{...e(),correo:null},{...e(),noches:null}])assert.equal((await x.api.detectarActual(sheet([],[evidence]),x.cliente)).cancelaciones_confirmadas.length,1);
 const from=x.cliente.from;x.cliente.from=t=>{const q=from(t);if(t==='reservas')q.range=async()=>({data:[x.row,{...x.row,id:'r2'}]});return q;};
 const out=await x.api.detectarActual(sheet([],[e()]),x.cliente);assert.equal(out.cancelaciones_confirmadas.length,0);assert.equal(out.cancelaciones_revision.length,1);
});
test('already cancelled and disappeared without CANCELACIONES never propose writing',async()=>{
 const x=environment();x.row.estado_reserva='cancelada';const out=await x.api.detectarActual(sheet([],[e()]),x.cliente);
 assert.equal(out.cancelaciones_confirmadas.length,0);assert.equal(out.cancelaciones_ya_coinciden.length,1);
 const p=await x.api.preparar(out.cancelaciones_ya_coinciden[0],1);assert.equal(p.estado,'ya_coincide');await x.api.confirmar(p);assert.equal(x.calls(),0);
 assert.equal((await x.api.detectarActual(sheet([]),x.cliente)).cancelaciones_confirmadas.length,0);
});
test('snapshot del comparador detecta cancelaciones actuales sin consultas adicionales',()=>{
 const x=environment(),snapshot=[{id:'s1',reserva_id:'r1',titular:r().titular,rut_documento:null,correo:r().correo,telefono:null,
  estado_reserva:'confirmada',fecha_checkin:r().fecha_checkin,fecha_checkout:r().fecha_checkout,estado_operativo:'confirmada',cabana:1}];
 const out=x.api.detectarActualConSnapshot([sheet([],[e()])],snapshot);
 assert.equal(out.cancelaciones_confirmadas.length,1);assert.equal(out.cancelaciones_revision.length,0);assert.equal(out.cancelaciones_ya_coinciden.length,0);
 snapshot[0].estado_reserva='cancelada';const listo=x.api.detectarActualConSnapshot([sheet([],[e()])],snapshot);
 assert.equal(listo.cancelaciones_confirmadas.length,0);assert.equal(listo.cancelaciones_ya_coinciden.length,1);
});
test('snapshot ambiguo o incompatible conserva la cancelación para revisión manual',()=>{
 const x=environment(),base={id:'s1',reserva_id:'r1',titular:r().titular,correo:r().correo,estado_reserva:'confirmada',
  fecha_checkin:r().fecha_checkin,fecha_checkout:r().fecha_checkout,estado_operativo:'confirmada',cabana:1};
 for(const snapshot of [[],[base,{...base,id:'s2',reserva_id:'r2'}],[{...base,correo:'otra@example.test'}]]){
  const out=x.api.detectarActualConSnapshot([sheet([],[e()])],snapshot);
  assert.equal(out.cancelaciones_confirmadas.length,0);assert.equal(out.cancelaciones_revision.length,1);
 }
});
test('current preview revalidates generation, evidence, identity and target snapshot',async()=>{
 for(const mutate of [x=>x.change(),x=>x.libro.consultarHoja=async()=>sheet([]),x=>x.row.correo_contacto='changed@example.test',x=>x.row.id='r2']){
  const x=environment(),out=await x.api.detectarActual(sheet([],[e()]),x.cliente),p=await x.api.preparar(out.cancelaciones_confirmadas[0],1);
  mutate(x);await assert.rejects(x.api.confirmar(p));assert.equal(x.calls(),0);
 }
});
test('Carlos remains a normal modification while current Carol cancellation is independently detected; Sep26 payments unchanged',async()=>{
 const x=environment(),fixture=require('./fixtures/libro-pagos-sep26.cjs')(),h=S.normalizarHoja(fixture,'Sep26'),before=JSON.stringify(h);
 const carlos={...r(),titular:'Carlos Márquez'},old=sheet([carlos]),current=sheet([{...carlos,correo:'nuevo@example.test'}],[e()]);
 current.reservas[0].correo=carlos.correo;current.reservas[0].adultos=3;old.reservas[0].adultos=2;
 const diff=D.comparar([old],[current]);assert.equal(diff.modificadas.length,1);assert.equal(diff.modificadas[0].anterior.titular,'Carlos Márquez');
 assert.equal((await x.api.detectarActual(current,x.cliente)).cancelaciones_confirmadas.length,1);
 await x.api.detectarActual(h,x.cliente);assert.equal(JSON.stringify(h),before);
});
test('Libro vs Proyecto H consultation reads current CANCELACIONES without requesting previous sheet',async()=>{
 const x=environment(),reads=[];const ctx={structuredClone,HAIKU_LIBRO_SEMANTICA:S,HAIKU_LIBRO_CANCELACIONES_V1:x.api};
 vm.runInNewContext(fs.readFileSync('js/haiku-libro-consultas-v1.js','utf8'),ctx);
 const libro={listo:async()=>{},estado:()=>({cargado:true,generacion:1}),listarHojas:()=>['Sep26'],consultarHoja:async(h,v)=>{reads.push(v||'actual');assert.notEqual(v,'anterior');return sheet([],[e()]);}};
 const out=await ctx.HAIKU_LIBRO_CONSULTAS.consultar('Libro: compara septiembre 2026',libro,x.cliente);
 assert.equal(out.cancelaciones_confirmadas.length,1);assert.equal(out.comparacion.length,0);assert.deepEqual(reads,['actual']);
});
test('el atajo mensual lee sólo las reservas candidatas y conserva los avisos sin titular',async()=>{
 const x=environment(),lecturas=[],desde='2026-09-01';
 const hoja={...sheet([],[e()]),cancelaciones_por_identificar:[{
  bloque:'CANCELACIONES',fecha_checkin:desde,origen:{hoja:'Sep26',celda:'G14'},advertencias:['Falta un titular inequívoco.']
 }]};
 const ctx={structuredClone,HAIKU_LIBRO_SEMANTICA:S,HAIKU_LIBRO_CANCELACIONES_V1:x.api,
  Date:class extends Date{constructor(...args){super(...(args.length?args:['2026-09-15T12:00:00Z']));}}};
 vm.runInNewContext(fs.readFileSync('js/haiku-libro-consultas-v1.js','utf8'),ctx);
 const libro={listo:async()=>{},estado:()=>({cargado:true,generacion:1}),listarHojas:()=>['Ago26','Sep26','Oct26'],
  consultarHoja:async(h,version)=>{assert.equal(h,'Sep26');assert.equal(version,undefined);return hoja;}};
 const cliente={...x.cliente,from(t){lecturas.push(t);return x.cliente.from(t);}};
 const Q=ctx.HAIKU_LIBRO_CONSULTAS,out=await Q.consultar('Libro: compara cancelaciones del mes actual con Proyecto H',libro,cliente);
 assert.equal(out.q.desde,desde);
 assert.equal(out.q.hasta,'2026-09-30');
 assert.equal(out.cancelaciones_confirmadas.length,1);
 assert.equal(out.cancelaciones_revision.length,1);
 assert.match(Q.respuesta(out),/Sep26 · G14.*Falta un titular inequívoco/);
 assert.deepEqual(lecturas,['reserva_estadias','reservas']);
 assert.equal(x.calls(),0);
});
test('preview is read-only and cancellation uses existing confirmation with second reading',async()=>{const x=environment(),p=await x.api.preparar(x.caso,1);assert.equal(p.estado,'propuesta');assert.equal(x.calls(),0);assert.equal((await x.api.confirmar(p)).estado,'cancelada');assert.equal(x.calls(),1);await assert.rejects(x.api.confirmar(p),/no válida/)});
test('already cancelled is no-op; confirmation refusal never writes',async()=>{const x=environment();x.row.estado_reserva='cancelada';const p=await x.api.preparar(x.caso,1);assert.equal(p.estado,'ya_coincide');await x.api.confirmar(p);assert.equal(x.calls(),0);const y=environment(),q=await y.api.preparar(y.caso,1);y.rejectConfirm();await y.api.confirmar(q);assert.equal(y.calls(),0)});
test('una cancelación del historial se prepara con la evidencia vigente, aunque haya cambiado de celda',async()=>{
 const x=environment(),historial={...x.caso,fuente:'historial'};
 x.change();
 const vigente={...e(),origen:{hoja:'Sep26',celda:'D19'}},lecturas=[];
 x.libro.consultarHoja=async(_h,version)=>{lecturas.push(version);return sheet([],[vigente]);};
 const vista=await x.api.preparar(historial,2);
 assert.equal(vista.reserva_id,'r1');
 assert.equal(vista.origen_libro.celda,'D19');
 assert.equal(x.calls(),0);
 await x.api.confirmar(vista);
 assert.equal(x.calls(),1);
 assert.deepEqual(lecturas,['actual','actual']);
});
test('el historial protege la cancelación frente a evidencia retirada, duplicada o cambiada',async()=>{
 for(const actual of [sheet([]),sheet([],[e(),e()]),sheet([{...r(),titular:'Vega Ruiz Carol'}],[e()])]){
  const x=environment(),historial={...x.caso,fuente:'historial'};
  x.libro.consultarHoja=async()=>actual;
  await assert.rejects(x.api.preparar(historial,1));assert.equal(x.calls(),0);
 }
 const x=environment(),vista=await x.api.preparar({...x.caso,fuente:'historial'},1);
 x.libro.consultarHoja=async()=>sheet([],[{...e(),origen:{hoja:'Sep26',celda:'D19'}}]);
 await assert.rejects(x.api.confirmar(vista),/evidencia del Libro cambió/);
 assert.equal(x.calls(),0);
});
test('changed generation, target, permissions and evidence block before writing',async()=>{
 for(const mutate of [x=>x.change(),x=>x.row.titular_nombre='Otra Persona',x=>x.deny(),x=>x.libro.consultarHoja=async(h,v)=>v==='anterior'?sheet([r()]):sheet([])]){
 const x=environment(),p=await x.api.preparar(x.caso,1);mutate(x);await assert.rejects(x.api.confirmar(p));assert.equal(x.calls(),0);
 }
 const x=environment();x.row.estadias.push({...x.row.estadias[0],id:'s2'});await assert.rejects(x.api.preparar(x.caso,1),/segmentos/);
});
test('existing ficha cancellation runs the revalidation hook after native confirm, before its original RPC',async()=>{
 const src=fs.readFileSync('js/supabase-reserva-estados-v1.js','utf8');const fn=src.slice(src.indexOf('    async function cancelarReservaSupabase'),src.indexOf('    function datosVisualesConFullDay'));
 const calls=[],ctx={window:{confirm:()=>{calls.push('confirm');return true;}},cancelando:false,cliente:{rpc:async()=>{calls.push('rpc');return {data:{}};}},cerrarMenuEstado(){},cerrarFicha(){},retirarReservaDelCache(){},renderCalendarioInmediato(){},refrescarFuentesSupabase:async()=>{},console,alert(){}};vm.runInNewContext(fn+';this.run=cancelarReservaSupabase;',ctx);
 await ctx.run('r1',{antesDeCancelar:async()=>{calls.push('revalidar');return false;}});assert.deepEqual(calls,['confirm','revalidar']);calls.length=0;
 await ctx.run('r1');assert.deepEqual(calls,['confirm','rpc']);
});
