const test=require('node:test'),assert=require('node:assert/strict');
const S=require('../js/haiku-libro-semantica-v1.js');
function hoja(texto,desplazada=false){return {celdas:[
 {r:1,c:2,valor:'12 sep',fechaISO:'2026-09-12'},{r:1,c:6,valor:'13 sep',fechaISO:'2026-09-13'},
 {r:2,c:0,valor:'cabaña 2'},{r:2,c:desplazada?3:2,valor:texto},
 {r:24,c:2,valor:'Pagos de arriendos de hoy'}],combinaciones:[{s:{r:2,c:desplazada?3:2},e:{r:2,c:4}}]};}
const normalizar=t=>S.normalizarHoja(hoja(t),'Sep26');
test('un nombre solo necesita el formato de reserva y señales independientes de la estadía',()=>{
 const texto='Irene // irene@example.test // 2 ADL // 1 NOCHE // Masajista: Rosa Vera';
 const conFormato=t=>{
  const d=hoja(t);
  d.estilos={1:{fill:{patternType:'solid',fgColor:{rgb:'FFB4A7D6'}}}};
  d.celdas.find(c=>c.r===2&&c.c===2).estiloId=1;
  return S.normalizarHoja(d,'Sep26');
 };
 const res=conFormato(texto).reservas[0];
 assert.equal(res.titular,'Irene');
 assert.match(res.advertencias.join(' '),/un solo nombre/);
 assert.equal(normalizar(texto).reservas.length,0);
 assert.equal(conFormato('Irene // 2 ADL // 1 NOCHE').reservas.length,0);
 assert.equal(conFormato('Irene // Rosa Vera // irene@example.test // 2 ADL').reservas[0].titular,'Irene');
 for(const prefijo of ['PIDE FACTURA','PROMO HAIKU','vienen con perrito mediano']) {
  const original=`${prefijo} // ${texto}`;
  assert.equal(conFormato(original).reservas[0].titular,'Irene');
  assert.equal(conFormato(original).reservas[0].texto_original,original);
 }
});
test('una errata en el verbo no borra la extensión explícita de noches',()=>{
 const d=hoja('Ana Pérez // 1 NOCHE // EXTEINDE 1 NOCHE DIRECTAMENTE');
 d.combinaciones[0].e.c=8;
 const [r]=S.normalizarHoja(d,'Sep26').reservas;
 assert.equal(r.noches,2);
 assert.equal(r.noches_texto_efectivas,2);
 assert.deepEqual(r.notas_interpretacion.filter(n=>!n.startsWith('Estado del Libro no determinado:')),[]);
});
test('reported operational notes preserve all thirteen guest blocks',()=>{
 const casos=[['Yerko Baeza','articulos de asado'],['Marco Iturrieta Rojas','NO MOVER'],['Yuly Barbieri T.','cenicero y art de asado'],['Marco Iturrieta Rojas','NO MOVER'],['Paulina Varas','solicitar rut'],['Katherine Rubiños','CENICERO Y ART DE ASADO'],['Bruno Borge','tienen llave de caja fuerte // tienen tenazas y sacacorcho'],['Yenny Acuña Berrios','se le presta articulos de asado'],['Edgardo Andrés Gálvez Miranda','pedir rut'],['Aneti Dupont','pedir rut // reserva booking'],['Matias Fernandez','CORTESÍA CHOCOLATES Y ESPUMANTE'],['Macarena Hurtado','se le vendio full day'],['Alejandra Calderon Arrigoni','pedir rut']];
 for(const [nombre,nota] of casos){
  for(const texto of [`${nombre} // ${nota} // 1 NOCHE`,`${nombre} // contacto@example.test // 1 NOCHE // ${nota}`,`${nota} // ${nombre} // 1 NOCHE`]){
   const res=normalizar(texto);assert.equal(res.reservas.length,1,texto);assert.equal(res.reservas[0].titular,nombre);assert.equal(res.reservas[0].texto_original,texto);
  }
 }
});
test('general actions and objects work beyond the reported literal phrases',()=>{
 for(const nota of ['NO ENTREGAR LLAVES','se les presta una sombrilla','reponer suministros','vender desayuno','solicitar documento','CHOCOLATES DE BIENVENIDA','ARTICULOS PARA PARRILLA','reserva airbnb']){
  assert.equal(normalizar(`${nota} // Ana Pérez // 1 NOCHE`).reservas[0]?.titular,'Ana Pérez',nota);
  assert.equal(normalizar(nota).reservas.length,0,nota);
 }
});
test('la celda de estadía conserva al primer titular aunque aparezcan nombres posteriores',()=>{
 const r=normalizar('Ana Pérez // 1 NOCHE // para recepción');assert.equal(r.reservas[0]?.titular,'Ana Pérez');
 for(const texto of ['Ana Pérez // Juan Soto // 1 NOCHE','Ana Pérez // 1 NOCHE // Juan Soto','Ana Pérez // contacto@example.test // juan soto']){
  const r=normalizar(texto);assert.equal(r.reservas[0].titular,'Ana Pérez');assert.equal(r.reservas[0].texto_original,texto);
 }
});
test('una propuesta de matrimonio y otros nombres posteriores conservan al titular inicial',()=>{
 for(const nota of ['PROPUESTA MATRIMONIO','Propuesta de matrimonio','PEDIDA DE MANO']){
  const texto=`Ana Pérez // ana@example.test // 2 ADL // 1 NOCHE // ${nota} // SOLICITA ESPUMANTE 22PM (CORTESÍA)`;
  const h=normalizar(texto);
  assert.equal(h.reservas.length,1,nota);
  assert.equal(h.reservas[0].titular,'Ana Pérez');
  assert.equal(h.reservas[0].texto_original,texto);
  assert.equal(normalizar(nota).reservas.length,0,nota);
  const dos=normalizar(`Ana Pérez // Juan Soto // 2 ADL // 1 NOCHE // ${nota}`);
  assert.equal(dos.reservas[0].titular,'Ana Pérez');
 }
 // La coincidencia debe ser la expresión completa, no palabras sueltas de un apellido.
 assert.equal(normalizar('Ana Matrimonio // 2 ADL // 1 NOCHE').reservas[0]?.titular,'Ana Matrimonio');
});
test('un titular repetido junto a la nota NO MOVER identifica una sola reserva',()=>{
 const textos=['Lidia Salas // 2 ADL // NO MOVERlidia salas','Lidia Salas // 2 ADL // LIDIA SALAS',
  'NO MOVERlidia salas // 2 ADL // Lidia Salas'];
 for(const texto of textos){
  const r=normalizar(texto);
  assert.equal(r.reservas.length,1,texto);
  assert.equal(r.reservas[0].titular,'Lidia Salas');
  assert.equal(r.reservas[0].texto_original,texto);
  assert.doesNotMatch(r.advertencias.join(' '),/varios posibles titulares/);
 }
 const d=hoja(textos[0]);
 d.celdas.find(c=>c.r===2&&c.c===2).runs=[
  {texto:'Lidia Salas // 2 ADL // ',font:{color:{rgb:'FF000000'}}},
  {texto:'NO MOVER',font:{color:{rgb:'FFFF0000'}}},
  {texto:'lidia salas',font:{color:{rgb:'FF000000'}}}
 ];
 assert.deepEqual(S.normalizarHoja(d,'Sep26').reservas[0].notas_importantes,['NO MOVER']);
 const duda=normalizar('Lidia Salas // 2 ADL // NO MOVERjuan soto');
 assert.equal(duda.reservas[0].titular,'Lidia Salas');
});
test('el orden, la coma y los espacios de un nombre completo no crean un segundo titular',()=>{
 for (const variante of ['Elena Salas','Salas, Elena','ElenaSalas','Éléna  Salas']){
  assert.equal(S.mismaPersona('Salas Elena',variante),true,variante);
  const texto=`Salas Elena // 2 ADL // Titular: ${variante}`;
  const h=normalizar(texto);
  assert.equal(h.reservas.length,1,texto);
  assert.equal(h.reservas[0].titular,'Salas Elena');
  assert.equal(h.reservas[0].texto_original,texto);
 }
 assert.equal(S.mismaPersona('Salas Elena','Elena Lara'),false);
 assert.equal(S.mismaPersona('Salas Elena','Elena'),false);
 assert.equal(S.mismaPersona('Salas Elena','Elena Slaas'),false);
 assert.equal(S.varianteTitular('Salas Elena','Elena'),'abreviado');
 assert.equal(S.varianteTitular('Elena Marta Salas Fuentes','Salas Elena'),'abreviado');
 for(const nombre of ['Elena Slaas','Elena Salaz','Elena Saalas','Elena Sals']){
  assert.equal(S.varianteTitular('Salas Elena',nombre),'errata',nombre);
 }
 assert.equal(S.varianteTitular('Salas Elena','Elena Lara'),null);
 assert.equal(S.varianteTitular('Salas Elena','Elena 2'),null);
 assert.equal(normalizar('ElenaSalas // PedirRut // 2 ADL').reservas[0]?.titular,'ElenaSalas');
 assert.equal(normalizar('Titular: LUIS // 2 ADL').reservas[0]?.titular,'LUIS');
 assert.equal(normalizar('Elena Salas // CORTESIAS DE CUMPLEAÑOS , CARNET EN WHATSAPP NEGRO // 2 ADL').reservas[0]?.titular,'Elena Salas');
});
test('la etiqueta del titular separa el nombre de los roles, las notas y los servicios',()=>{
 const texto='Pedir teléfono // Titular: Elena // Atendida por Irene Sol // Pago hecho por Clara Díaz // Persona de contacto: Alicia Prado // 2 ADL // 1 NOCHE // 1 MASAJE RELAJANTE DE HORA & 1 DESCONTRACTURANTE DE 1 HORA COMENZANDO A LAS 11.00 AM CON JOSEFINA X PAGAR // TINAJA TONEL A LAS 20,00 HRS X PAGAR';
 const h=normalizar(texto);
 assert.equal(h.reservas.length,1);
 assert.equal(h.reservas[0].titular,'Elena');
 assert.deepEqual(h.reservas[0].servicios.map(x=>[x.concepto,x.hora]),[['masaje','11:00'],['masaje','12:00'],['tonel','20:00']]);
 assert.equal(h.reservas[0].texto_original,texto);
 assert.equal(normalizar('Titular: Elena Salas // Elena Slaas // 2 ADL').reservas[0]?.titular,'Elena Salas');
 const dos=normalizar('Elena Salas // Elena Slaas // 2 ADL');
 assert.equal(dos.reservas[0].titular,'Elena Salas');
});
test('una variación de formato entre copias conserva la identidad y detecta las notas cambiadas',()=>{
 const D=require('../js/haiku-libro-diferencias-v1.js');
 const anterior=normalizar('Salas Elena // 2 ADL');
 const actual=normalizar('ElenaSalas // 2 ADL // Titular: Elena Salas');
 actual.reservas[0].notas_importantes=['Solicita confirmar el horario'];
 const comparacion=D.comparar([anterior],[actual]);
 assert.equal(comparacion.nuevas.length,0);
 assert.equal(comparacion.ya_no_aparecen.length,0);
 assert.equal(comparacion.ambiguas.length,0);
 assert.deepEqual(comparacion.modificadas[0].cambios.map(c=>c.campo),['notas_importantes']);
});
test('el informe conserva avisos ambiguos de fuentes sin el contrato de titular al inicio',()=>{
 const normalizar = texto => {
  const h=S.normalizarHoja(hoja(texto),'Sep26'), a=S.analizarTitular(texto);
  h.reservas=[]; h.advertencias=a.estado==='ambiguo'?['Aviso sintético de fuente anterior']:[]; h.anotaciones=a.estado==='ambiguo'?[{tipo:'reserva_por_identificar',advertencia_hoja:'Aviso sintético de fuente anterior',cabana:2,fecha:'2026-09-12',fechas_ocupadas:['2026-09-12'],origen:{hoja:'Sep26',celda:'C3'},titulares_posibles:a.candidatos.map(c=>c.texto),analisis_titular:a}]:[];
  return h;
 };
 const D=require('../js/haiku-libro-diferencias-v1.js');
 const anterior=normalizar('Ana Pérez // 2 ADL // contacto@example.test // Juan Soto');
 const misma=normalizar('Juan Soto // 2 ADL // Ana Pérez');
 const aviso={tipo:'titular_ambiguo',version:'ambas',hoja:'Sep26',celda:'C3',cabana:2,
  fecha_ingreso:'2026-09-12',titulares_posibles:['Ana Pérez','Juan Soto']};
 assert.deepEqual(D.comparar([anterior],[misma]).advertencias,[aviso]);
 const distinta=normalizar('Ana Pérez // 2 ADL // Marta López');
 assert.deepEqual(D.comparar([anterior],[distinta]).advertencias,[
  {...aviso,version:'anterior'},{...aviso,version:'actual',titulares_posibles:['Ana Pérez','Marta López']}
 ]);
 const separadas=D.comparar([anterior],[normalizar('Ana Pérez // 2 ADL')]).advertencias;
 assert.deepEqual(separadas,[{...aviso,version:'anterior'}]);
});
test('operational language does not expel a guest or become a reservation on its own',()=>{
 for(const nota of ['Llegará tarde','Solicita leña','Manager pendiente','Llegada tarde','Sin azúcar','Cena por pagar','AGREGAR ESTACIONAMIENTO','Enviar instrucciones','Preparar bienvenida','Camas juntas','Confirmado por recepción','VIENE CON MASCOTA','VIENEN CON 2 MASCOTAS','TRAE MASCOTA']){
  for(const texto of [`Ana Pérez // ${nota} // 1 NOCHE`,`${nota}\nAna Pérez\n1 NOCHE`]){
   const h=normalizar(texto);assert.equal(h.reservas.length,1,texto);assert.equal(h.reservas[0].titular,'Ana Pérez',texto);assert.equal(h.reservas[0].texto_original,texto);
  }
  assert.equal(normalizar(nota).reservas.length,0,nota);
 }
});
test('human names remain eligible alongside operational notes',()=>{
 for(const nombre of ['Agustin Rampa Spinelli','David Sanchez','Katty Vaisman','Andrés Mahecha','Flavia Flores Loyola']){
  assert.equal(normalizar(`${nombre} // Solicita leña // 1 NOCHE`).reservas[0]?.titular,nombre);
 }
 const h=normalizar('Ana Pérez // Juan Soto // 1 NOCHE');assert.equal(h.reservas[0].titular,'Ana Pérez');
});
test('Yervic: request before guest is retained as original information, never selected as titular',()=>{
 const texto='SOLICITA FACTURA // Yervic Enrique // +56 9 1234 5678 // 26.144.154-3 // 2 ADL // 1 NOCHE // FC';
 const r=normalizar(texto).reservas;assert.equal(r.length,1);assert.equal(r[0].titular,'Yervic Enrique');
 assert.equal(r[0].cabana,2);assert.equal(r[0].fecha_checkin,'2026-09-12');assert.equal(r[0].fecha_checkout,'2026-09-13');assert.equal(r[0].noches,1);assert.equal(r[0].texto_original,texto);
});
test('administrative verbs plus context exclude requests, not only exact invoice phrases',()=>{
 for(const nota of ['PIDE FACTURA','REQUIERE BOLETA','SOLICITA BOLETA','REQUIERE FACTURA','DEJAR CAMAS JUNTAS','DEJAR LAS BATAS','COORDINAR LATE CHECK OUT','POSIBLE LATE CHECK OUT','TRATO ESPECIAL','SOLICITAN UNA CUNA','PIDE DESAYUNO TEMPRANO']){
  for(const texto of [`${nota} // Nombre Persona // 1 noche`,`Nombre Persona\n${nota}\n1 noche`,`+56 9 1234 5678 // ${nota} // Nombre Persona`]){
   assert.equal(normalizar(texto).reservas[0]?.titular,'Nombre Persona',texto);
  }
  assert.equal(normalizar(nota).reservas.length,0,nota);
 }
});
test('structured fragments, labels, services and operator codes cannot compete with the unique guest',()=>{
 for(const dato of ['Teléfono de contacto','Correo electrónico','RUT documento','2 ADL','1 NOCHE','12/09/2026','FC','SIN ABONO','POR CONFIRMAR','CAMA ADICIONAL','JACUZZI CORTESÍA','FULL DAY','AIRBNB','HUESPED FRECUENTE','HUESPED FRECUENTE / TRATO ESPECIAL']){
  assert.equal(normalizar(`${dato} // David Sanchez`).reservas[0]?.titular,'David Sanchez',dato);
 }
});
test('WALK IN es un canal, con espacios o guion, antes o después del titular',()=>{
 for(const canal of ['WALK IN','walk in','Walk-In','WALKIN','WALK   IN']){
  for(const separador of [' // ',' / ','\n']) for(const partes of [[canal,'Ana Pérez','2 ADL'],['Ana Pérez','2 ADL',canal]]){
   const texto=partes.join(separador),h=normalizar(texto);
   assert.equal(h.reservas.length,1,texto);assert.equal(h.reservas[0].titular,'Ana Pérez');
   assert.equal(h.reservas[0].texto_original,texto);
  }
  assert.equal(normalizar(canal).reservas.length,0);
  const dudosa=normalizar(`Ana Pérez // ${canal} // Juan Soto`);
  assert.equal(dudosa.reservas[0].titular,'Ana Pérez');
 }
 assert.equal(normalizar('Walk Inés // 2 ADL').reservas[0]?.titular,'Walk Inés');
});
test('entregado más un insumo sigue siendo una nota, sin perder al huésped',()=>{
 for(const nota of ['Entregado Sacacorcho','entregado SACACORCHO','ENTREGADAS BATAS','ENTREGADO CARBON','ENTREGADAS TENAZAS','entregada llave','se le entrega de leña']){
  for(const texto of [`Ana Pérez // 2 ADL // ${nota}`,`${nota}\nAna Pérez\n1 noche`]){
   const h=normalizar(texto);assert.equal(h.reservas[0]?.titular,'Ana Pérez',texto);assert.equal(h.reservas[0].texto_original,texto);
  }
  assert.equal(normalizar(nota).reservas.length,0,nota);
 }
});
test('el orden de los nombres define al titular dentro de cada celda, incluso con ancla desplazada',()=>{
 for(const texto of ['Ana Pérez // Juan Soto','Juan Soto // Ana Pérez','Ana Pérez // +56 9 1234 5678 // Juan Soto','SOLICITA FACTURA // Ana Pérez // Juan Soto // 1 noche']){
  for(const desplazada of [false,true]){const h=S.normalizarHoja(hoja(texto,desplazada),'Sep26');assert.equal(h.reservas[0].titular,texto.startsWith('Juan Soto')?'Juan Soto':'Ana Pérez');assert.equal(h.reservas[0].texto_original,texto);}
 }
});
test('September payment parser and association keep their prior output',()=>{
 const d=require('./fixtures/libro-pagos-sep26.cjs')(),before=S.normalizarHoja(d,'Sep26');
 for(const c of d.celdas.filter(c=>c.r<24&&c.valor.startsWith('Macarena Hurtado')))c.valor='SOLICITA FACTURA // '+c.valor;
 const after=S.normalizarHoja(d,'Sep26');assert.deepEqual(after.pagos,before.pagos);
 assert.deepEqual(after.reservas.map(r=>[r.titular,r.pagos,r.pagos_sin_asociacion]),before.reservas.map(r=>[r.titular,r.pagos,r.pagos_sin_asociacion]));
});
test('cancellation context and operational-block classification retain their separate existing contract',()=>{
 const d=hoja('Yervic Enrique // 1 noche');d.celdas.push({r:16,c:0,valor:'CANCELACIONES'},{r:16,c:3,valor:'Carol Vega Ruiz // 1 noche'},{r:18,c:0,valor:'OTRAS VENTAS'});
 const h=S.normalizarHoja(d,'Sep26');assert.equal(h.cancelaciones.length,1);assert.equal(h.cancelaciones[0].titular,'Carol Vega Ruiz');
 const rojo=hoja('POSIBLE LATE CHECK OUT (X COORDINAR)');rojo.celdas.find(c=>c.r===2&&c.c===0).valor='cabaña 10';rojo.celdas.find(c=>c.r===2&&c.c===2).estiloId=0;rojo.estilos=[{fill:{patternType:'solid',fgColor:{rgb:'FFFF0000'}}}];
 const b=S.normalizarHoja(rojo,'Sep26');assert.equal(b.reservas.length,0);assert.equal(b.bloqueos.length,1);assert.equal(b.bloqueos[0].cabana,10);
 rojo.celdas.find(c=>c.r===2&&c.c===2).valor+=' // Ana Pérez // Juan Soto';const conflict=S.normalizarHoja(rojo,'Sep26');assert.equal(conflict.reservas.length,0);assert.equal(conflict.bloqueos.length,1); // Nombres aislados no vencen el rojo estructural.
});

test('PROMO HAIKU y PIDE FACTURA antes del nombre se conservan y no se vuelven titulares',()=>{
 for(const [prefijo,nombre] of [['PROMO HAIKU','manuel Enriquez'],['PIDE FACTURA','Jose Manuel'],
  ['PROMO HAIKU // PIDE FACTURA','Manuel Enríquez'],['PIDE FACTURA // PROMO HAIKU','José Manuel']]) {
  for(const separador of [' // ',' / ','\n']) {
   const texto=[prefijo,nombre,'2 ADL','1 NOCHE','vienen con perrito mediano'].join(separador);
   const d=normalizar(texto),r=d.reservas[0];
   assert.equal(d.reservas.length,1,texto);assert.equal(r.titular,nombre,texto);
   assert.equal(r.texto_original,texto);assert.equal(r.adultos,2);
   assert.equal(r.analisis_titular.titular_al_inicio,true);
   assert.equal(d.anotaciones.filter(a=>a.tipo==='reserva_por_identificar').length,0);
   assert.deepEqual(d.pagos,[]);assert.deepEqual(r.servicios,[]);
  }
 }
});
test('un texto posterior desconocido o con nombres no compite con el titular inicial',()=>{
 const notas=['vienen con perrito mediano','vienen con una perrita grande','traen dos gatitos',
  'con un conejo pequeño','el pórtico azul reservado para la sorpresa','consulta especial por la bicicleta familiar',
  'Mario Ejemplo','Titular: Mario Ejemplo','pedir documentación a la llegada'];
 for(const nota of notas) {
  const texto=`Clara Ejemplo // clara@example.test // 2 ADL // 1 NOCHE // ${nota}`;
  const d=normalizar(texto),r=d.reservas[0];
  assert.equal(r.titular,'Clara Ejemplo',nota);assert.equal(r.texto_original,texto);
  assert.equal(r.correo,'clara@example.test');assert.equal(d.reservas.length,1);
  assert.equal(d.anotaciones.filter(a=>a.tipo==='reserva_por_identificar').length,0);
 }
 for(const nota of notas.slice(0,4)) {
  const texto=`${nota} // Clara Ejemplo // 2 ADL // 1 NOCHE`;
  assert.equal(normalizar(texto).reservas[0].titular,'Clara Ejemplo',nota);
  assert.equal(normalizar(nota).reservas.length,0,nota);
 }
});
test('dos bloques distintos de estadía en el mismo día siguen necesitando revisión',()=>{
 const d=hoja('Clara Ejemplo // 2 ADL // 1 NOCHE');
 d.combinaciones=[];
 d.celdas.push({r:2,c:3,valor:'Manuel Ejemplo // 2 ADL // 1 NOCHE'});
 const h=S.normalizarHoja(d,'Sep26');
 assert.equal(h.reservas.length,0);
 assert.equal(h.anotaciones.filter(a=>a.tipo==='reserva_por_identificar').length,2);
 assert.ok(h.anotaciones.every(a=>a.motivo_identificacion.includes('más de un bloque')));
});

test('el campo Nombre al comienzo identifica al huésped y la instrucción sobre IVA no compite como titular',()=>{
 for(const nota of ['REVISARVALORSIN IVA','Revisar valor sin IVA','REVISAR EL VALOR CON IVA']){
  const texto='Nombre: Ana Prueba//Rut: Pasaporte ficticio//Correo: reserva@example.test//Cantidad de personas: 3//DEJARBATAS//'+nota;
  const reserva=normalizar(texto).reservas[0];
  assert.equal(reserva.titular,'Ana Prueba');
  assert.ok(reserva.texto_original.includes(nota));
  assert.equal(normalizar(nota).reservas.length,0);
 }
 assert.equal(normalizar('Ana Prueba//2 ADL//Nombre: Otra Persona').reservas[0].titular,'Ana Prueba');
});
test('instrucciones iniciales dejan el primer nombre válido y todas las notas originales',()=>{
 for(const nota of ['Traer copas','Vista panorámica','Portón cerrado','Favor tocar timbre','Viaja con perro',
  'Detalle de compras','POR FAVOR TRAER LAS TOALLAS','Viajan con una perrita','No tocar el citófono']){
  for(const nombre of ['Amalia Prueba','Titular: Amalia Prueba']){
   const texto=`${nota} // ${nombre} // 3 PAX // Acompañante: Andrés Robles // Otra Persona`;
   const d=normalizar(texto);
   assert.deepEqual(d.reservas.map(r=>r.titular),['Amalia Prueba'],texto);
   assert.equal(d.reservas[0].texto_original,texto);
   assert.equal(d.reservas[0].huespedes_total,3);
   assert.ok(!d.anotaciones.some(a=>a.tipo==='reserva_por_identificar'));
  }
  assert.equal(normalizar(nota).reservas.length,0,nota);
 }
});
test('una palabra del vocabulario de recepción aislada no desplaza el titular',()=>{
 for(const nombre of ['Olga Vista','María Portón','Juan Cerrado','Amalia Copas','Ana del Río','Vista Flores','Favor Ruiz']){
  const d=normalizar(`${nombre} // 2 ADL // Traer copas // Titular: Clara Real`);
  assert.equal(d.reservas[0]?.titular,nombre);
 }
 assert.equal(normalizar('Titular: Vista Panorámica // 2 ADL // Clara Real').reservas[0]?.titular,'Vista Panorámica');
 assert.equal(S.analizarTitular('Traer copas // Amalia Prueba').estado,'ambiguo');
});
test('una instrucción coloreada no sustituye al titular para determinar el estado',()=>{
 const d=hoja('Traer copas // Amalia Prueba // 3 PAX');
 d.celdas.find(c=>c.r===2&&c.c===2).runs=[
  {texto:'Traer copas // ',font:{color:{rgb:'FFFFFFFF'}}},
  {texto:'Amalia Prueba',font:{color:{rgb:'FFFF0000'}}},
  {texto:' // 3 PAX',font:{color:{rgb:'FFFFFFFF'}}}
 ];
 const [r]=S.normalizarHoja(d,'Sep26').reservas;
 assert.equal(r.titular,'Amalia Prueba');
 assert.equal(r.estado_operativo,'no_determinado');
});
