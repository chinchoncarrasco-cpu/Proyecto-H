'use strict';
// Datos ficticios. El orden reproduce patrones operativos, sin nombres ni contactos de clientes.
const casos = [];
const test = (id, area, entrada, esperado, propuesta = false) =>
  casos.push({ id, area, entrada, esperado, propuesta });
const huesped='Amalia Robles', segundo='Nicolás Pinto';
const nombre=(id,texto, titular=huesped)=>test(id,'Titular',texto,{titular});
nombre('T01',huesped+' // 2 ADL');
for (const [i,previo] of ['PROMO HAIKU','PIDE FACTURA','AIRBNB','TARIFA AUTORIZADA POR RECEPCIÓN',
  'ENTREGAR BATAS','PAGADO TRANSFERENCIA','LLEGADA ANTICIPADA','Vista panorámica','Portón cerrado',
  'Traer copas','Desayuno especial','Dejar luz encendida','Favor tocar timbre','Cama adicional',
  'NO MOVER','PROMO HAIKU // PAGADO TRANSFERENCIA // LLEGADA ANTICIPADA',
  'PENDIENTE DE PAGO','Viaja con perro'].entries()){
  nombre('T'+String(2+i).padStart(2,'0'),previo+' // '+huesped+' // 2 ADL');
}
nombre('T20','PROMO HAIKU\n'+huesped+'\n2 ADL\n1 NOCHE');
nombre('T21','FULL DAY '+huesped+' // 2 ADL');
nombre('T22','Titular: '+huesped+' // 2 ADL');
nombre('T23','Zoë Müller-Silva // 2 ADL','Zoë Müller-Silva');
nombre('T24','PIDE FACTURA // João de Souza // 2 ADL','João de Souza');
nombre('T25','Detalle de compras // Titular: '+huesped+' // 2 ADL');
nombre('T26','PROMO HAIKU // '+huesped+' // 3 PAX // Tinaja de cortesía');
for (const [i,cola] of [segundo,'Acompañante: '+segundo,'Paga '+segundo,'Retira las llaves '+segundo,
  'Recepción // '+segundo,'Facturar a // '+segundo,'Amalia Robles','Cama adicional',
  'JACUZZI // 2 personas','Portón cerrado','Avisar a '+segundo,'Llegan juntos // '+segundo].entries()){
  test('N'+(i+1),'Notas posteriores',huesped+' // 2 ADL // '+cola,{titular:huesped});
}
const occ=(id,t,a,n=0)=>test(id,'Edades declaradas',huesped+' // '+t,n===0?{adultos:a}:{adultos:a,ninos:n});
['2 ADL','2 adultos','2ADL','2 ADL + 1 niño','2 ADL 1 KID','2adl1niño','2 ADL 1 KIDS',
 '2ADL1KID','2 ADL 1 CHLD','2 ADL 1 niña','2 ADL 1 menor','2 ADL 1 NNA',
 '3 PAX // 2 ADL + 1 niño','3 personas // 2 ADL + 1 niño'].forEach((t,i)=>occ('E'+(i+1),t,2,i<3?0:1));
occ('E15','1 adl 2 KID',1,2);
occ('E16','2 ADL 3 KID',2,3);
occ('E17','3ADL2KID',3,2);
occ('E18','2adl 2 niños',2,2);
occ('E19','2 Adlt + 3 niños',2,3);
occ('E20','2 ADL 2 KID',2,2);
for (const [i,t] of ['3 PAX','3Pax','3pax','3 personas','3 huéspedes','Cantidad de personas: 3','3 PERSONAS // 1 mascota','3 pax // tinaja para 2 personas','3 PAX // 1 noche'].entries())
  test('P'+(1+i),'Total y desglose',huesped+' // '+t,{total:3,adultos:null,ninos:null},true);
test('P10','Total y desglose',huesped+' // 2pax',{total:2,adultos:null,ninos:null},true);
test('P11','Total y desglose',huesped+' // 4pax',{total:4,adultos:null,ninos:null},true);
for (const [i,t] of ['Tinaja para 3 personas','Masaje para 2 pax','JACUZZI // 3 personas','capacidad 5 personas',
  '0 personas','2 o 3 personas','máximo 4 huéspedes','3 personas por confirmar','2 noches // tinaja 18:00',
  'masaje 2 personas // entregado','2 ADL // Jacuzzi para 5 personas','2 ADL // 1 mascota'].entries())
  test('S'+(1+i),'Cantidades ajenas',huesped+' // '+t,{adultos:i<10?null:2,total:i<10?null:2});
for(const [id,t,m,propuesta] of [['F1','2 ADL',120000],['F2','2 ADL + 1 niño',120000],['F3','3 ADL',180000],
  ['F4','1 ADL',null],['F5','3 PAX',null,true],['F6','3 personas',null,true],['F7','3 huéspedes',null,true],['F8','Tinaja para 3 personas',null]])
  test(id,'Tarifa Full Day',huesped+' // FULLDAY // '+t,{tipo:'full_day',tarifa:m},!!propuesta);
test('G1','Distribución de grupo',huesped+' // 7pax (2pax acá)',{total:2,totalGrupo:7,adultos:null,ninos:null},true);
test('G2','Distribución de grupo',huesped+' // 7pax (5pax acá)',{total:5,totalGrupo:7,adultos:null,ninos:null},true);
// Cuatro cabañas de un mismo bloque de grupo. No asignar 19 por cabaña.
test('G3','Distribución de grupo',huesped+' // Grupo de 19 PAX // Cabañas 1, 2, 3 y 4',{total:null,totalGrupo:19,adultos:null,ninos:null},true);
for(const [id,obs,pendientes] of [['A1','',1],['A2','Solicita una almohada',0],['A3','Comentario interno',1]])
  test(id,'Comparación de notas',obs,{pendientes,conflicto:false});
// La persona adicional de un servicio no altera la ocupación. Una mención
// de terceros tampoco debe enviar el caso a una segunda revisión de identidad.
test('S13','Cantidades ajenas',huesped+' // 2 ADL // 1 niño // 1 mascota // Jacuzzi 4 personas',{adultos:2,ninos:1,total:3});
test('T27','Titular','Revisar extintor // '+huesped+' // 2 ADL',{titular:huesped});
test('N13','Notas posteriores',huesped+' // 2 ADL // Camas separadas // Llegará con '+segundo,{titular:huesped});
test('P12','Total y desglose',huesped+' // 3 huéspedes // 2 ADL // 1 KID',{total:3,adultos:2,ninos:1},true);
test('P13','Total y desglose',huesped+' // 3 PAX // 2 ADL + 1 niño',{total:3,adultos:2,ninos:1},true);
module.exports=casos;
