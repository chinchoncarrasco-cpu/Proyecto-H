const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
require('../js/haiku-libro-diferencias-v1.js');
const A = require('../js/supabase-asistente-libro-actualizacion-v1.js');
const resultado = extra => ({estado:'ok',nuevas:[],modificadas:[],ya_no_aparecen:[],ambiguas:[],continuidades:[],advertencias:[],no_comparables:[],...extra});
const reserva = {titular:'Persona Prueba',cabana:8,fecha_checkin:'2026-09-11',fecha_checkout:'2026-09-13',noches:2};
for (const frase of ['Haku, informe de actualización','informe de actualizacion','qué cambió en el libro','que cambio en el libro','Haku, dame los cambios del libro','cambios de la última actualización','ultima actualización del libro','última actualización del libro','qué cambió desde la última carga']) {
    test(`intención: ${frase}`,()=>assert.equal(A.esConsulta(frase),true));
}
for (const frase of ['cambia la reserva','actualiza el libro','modifica los cambios del libro','resumen del día','busca a Juan en el libro','pagos del libro','no quiero informe de actualización','informe de actualización y elimina la reserva']) {
    test(`no intercepta: ${frase}`,()=>assert.equal(A.esConsulta(frase),false));
}
test('primera versión no se presenta como altas',()=>{
    const html=A.renderizar(resultado({estado:'sin_linea_base',nuevas:[{actual:reserva}]}));
    assert.match(html,/primera versión/);assert.doesNotMatch(html,/AGREGADA AL LIBRO|Persona Prueba/);
});
test('sin cambios',()=>assert.match(A.renderizar(resultado({estado:'sin_cambios'})),/No encontré cambios en las reservas/));
test('nueva: fechas y noches legibles, datos personales no visibles',()=>{
    const html=A.renderizar(resultado({nuevas:[{actual:{...reserva,rut_documento:'12345678-9',telefono:'999999999',correo:'privado@example.test'}}]}));
    assert.match(html,/AGREGADA AL LIBRO/);assert.match(html,/Entrada: 11-09-2026 · Salida: 13-09-2026 · 2 noches/);
    assert.doesNotMatch(html,/12345678|999999999|privado@example/);
});
test('modificaciones exclusivamente desde cambios; arrays, servicios y privacidad',()=>{
    const html=A.renderizar(resultado({modificadas:[{actual:{...reserva,texto_original:'NO MOSTRAR'},cambios:[
        {campo:'adultos',antes:2,ahora:3},{campo:'notas_importantes',antes:['Aniversario'],ahora:['Aniversario','Tinaja']},
        {campo:'servicios',antes:[],ahora:[{concepto:'Tinaja',hora:'20:00',pendiente:true}]},
        {campo:'correo',antes:'old@example.test',ahora:'new@example.test'}]}]}));
    for(const text of ['Adultos','Antes: 2<br>Ahora: 3','Aniversario · Tinaja','Tinaja · 20:00 · Pago pendiente','No se muestra aquí por privacidad']) assert.ok(html.includes(text));
    assert.doesNotMatch(html,/NO MOSTRAR|example.test|\[object Object\]/);
});
test('ya no aparece nunca equivale a cancelada',()=>{
    const html=A.renderizar(resultado({ya_no_aparecen:[{anterior:reserva}]}));assert.match(html,/YA NO APARECE/);assert.doesNotMatch(html,/cancelada/i);
});
test('ambigüedad conserva candidatos de ambas versiones para revisión',()=>{
    const html=A.renderizar(resultado({ambiguas:[{anteriores:[reserva],actuales:[{...reserva,cabana:10}]}]}));
    assert.match(html,/Necesita revisión/);assert.match(html,/Versión anterior/);assert.match(html,/Versión actual/);assert.match(html,/CAB 10/);
});
test('continuidad sola no suma modificaciones',()=>{
    const html=A.renderizar(resultado({continuidades:[{segmentos:[reserva,{...reserva,cabana:10}]}]}));
    assert.match(html,/<strong>0<\/strong><span>Con cambios/);assert.doesNotMatch(html,/CON CAMBIOS/);
});
test('hoja especial se advierte sin inventar contenido',()=>{
    const html=A.renderizar(resultado({diagnostico:{hojas_especiales_modificadas:['REEMBOLSOS']}}));
    assert.match(html,/REEMBOLSOS/);assert.match(html,/todavía no puede revisar su contenido en detalle/);
});
test('parcial y no comparable se presentan con incertidumbre',()=>{
    for(const estado of ['parcial','no_comparable']) assert.match(A.renderizar(resultado({estado})),/No pude revisar todo el Libro/);
});
test('contenido del Libro se escapa; no inyecta HTML',()=>{
    const html=A.renderizar(resultado({nuevas:[{actual:{...reserva,titular:'<img src=x onerror=alert(1)>'}}]}));
    assert.doesNotMatch(html,/<img/);assert.match(html,/&lt;img/);
});
test('cache reutiliza generación y vuelve a comparar al cambiarla',async()=>{
    let llamadas=0,g=1;const c=A.crearCache(async()=>{llamadas++;return resultado();},()=>g);
    await c.obtener();await c.obtener();assert.equal(llamadas,1);g++;await c.obtener();assert.equal(llamadas,2);
});
test('el informe vuelve a calcular el rango al cambiar el día aunque el Libro no haya cambiado',async()=>{
    let dia='2026-12-04';const comparaciones=[];
    const c=A.crearCache(async fecha=>{comparaciones.push(fecha);return resultado();},()=>1,()=>dia);
    await c.obtener();await c.obtener();dia='2026-12-05';await c.obtener();
    assert.deepEqual(comparaciones,['2026-12-04','2026-12-05']);
});
test('cache termina la consulta en vuelo, conserva su resultado y no lo reutiliza tras invalidar',async()=>{
    let llamadas=0,resolver;const c=A.crearCache(()=>{llamadas++;return new Promise(r=>resolver=r);},()=>1);
    const a=c.obtener(),b=c.obtener();await Promise.resolve();assert.equal(llamadas,1);c.invalidar();resolver(resultado());
    const fin=await Promise.allSettled([a,b]);assert.ok(fin.every(x=>x.status==='fulfilled'));
    const nueva=c.obtener();await Promise.resolve();assert.equal(llamadas,2);resolver(resultado());await nueva;
});
function montar(comparar) {
    class Elemento {
        constructor(){this.value='';this.children=[];this.listeners={};this.textContent='';this.innerHTML='';}
        appendChild(el){this.children.push(el);}
        addEventListener(t,fn,capture){(this.listeners[t] ||= []).push({fn,capture});}
        dispatchEvent(e){for(const x of this.listeners[e.type] || []) x.fn(e);}
        querySelector(){return this.adjunto || null;}
    }
    const ids=Object.fromEntries(['texto','enviar','mensajes','adjuntos'].map(x=>['haiku-asistente-'+x,new Elemento()]));
    const events={};let llamadas=0,g=1;
    const document={getElementById:id=>ids[id],createElement:()=>new Elemento(),head:new Elemento()};
    const captures={};
    const window={document,Event:class {constructor(type){this.type=type;}},addEventListener:(t,f,c)=>{events[t]=f;captures[t]=c;},
        HAIKU_LIBRO_RESERVA_V1:{estado:()=>({generacion:g})},
        HAIKU_LIBRO_DIFERENCIAS_V1:{compararUltimasVersiones:()=>{llamadas++;return comparar();}}};
    vm.runInNewContext(fs.readFileSync(require.resolve('../js/supabase-asistente-libro-actualizacion-v1.js'),'utf8'),{window});
    const enviar=(texto='Haku, informe de actualización',type='click',extra={})=>{
        ids['haiku-asistente-texto'].value=texto;
        const target=type==='click'?{closest:s=>s==='#haiku-asistente-enviar'?ids['haiku-asistente-enviar']:null}:ids['haiku-asistente-texto'];
        const e={type,target,key:'Enter',preventDefault(){this.prevented=true;},stopImmediatePropagation(){this.stopped=true;},...extra};
        events[type](e);return e;
    };
    return {ids,events,captures,enviar,llamadas:()=>llamadas,mensajes:()=>ids['haiku-asistente-mensajes'].children};
}
const tick=()=>new Promise(r=>setImmediate(r));
test('click capture muestra espera y resultado; evento del Libro invalida cache',async()=>{
    const h=montar(async()=>resultado());assert.equal(h.captures.click,true);
    const e=h.enviar();assert.ok(e.stopped);assert.match(h.mensajes()[1].textContent,/Comparando/);
    await tick();assert.match(h.mensajes()[1].innerHTML,/Qué cambió en el Libro/);
    h.enviar();await tick();assert.equal(h.llamadas(),1);h.events['haiku:libro-cambio']();h.enviar();await tick();assert.equal(h.llamadas(),2);
});
test('doble envío y Enter repetido no crean dos comparaciones ni mensajes duplicados',async()=>{
    let resolver;const h=montar(()=>new Promise(r=>resolver=r));h.enviar();h.enviar(undefined,'keydown');await tick();
    assert.equal(h.llamadas(),1);assert.equal(h.mensajes().length,2);resolver(resultado());await tick();
});
test('error libera ocupado y permite nueva consulta sin romper otras intenciones',async()=>{
    let falla=true;const h=montar(async()=>{if(falla)throw Error('Error de prueba');return resultado();});
    h.enviar();await tick();assert.equal(h.mensajes()[1].textContent,'Error de prueba');
    falla=false;h.enviar();await tick();assert.equal(h.llamadas(),2);
    assert.equal(h.enviar('resumen del día').stopped,undefined);
});
test('adjuntos, Shift Enter y composición no se interceptan',async()=>{
    const h=montar(async()=>resultado());
    assert.equal(h.enviar(undefined,'keydown',{shiftKey:true}).stopped,undefined);
    assert.equal(h.enviar(undefined,'keydown',{isComposing:true}).stopped,undefined);
    h.ids['haiku-asistente-adjuntos'].adjunto={};assert.equal(h.enviar().stopped,undefined);
    await tick();assert.equal(h.llamadas(),0);
});
test('integración: script antes del interceptor amplio del Libro y sólo una inclusión',()=>{
    const panel=fs.readFileSync(require.resolve('../panel.html'),'utf8');
    const modulo="'supabase-asistente-libro-actualizacion-v1'";
    assert.equal(panel.split(modulo).length-1,1);
    assert.ok(panel.indexOf("'haiku-libro-diferencias-v1'")<panel.indexOf(modulo));
    assert.ok(panel.indexOf(modulo)<panel.indexOf("'haiku-libro-consultas-v1'"));
});
test('intenciones del Libro se detienen antes de la ruta general; otros controles siguen libres',async()=>{
    const h=montar(async()=>resultado());
    assert.equal(h.enviar('qué cambió en el libro').stopped,true);
    await tick();
    assert.equal(h.enviar('busca a Juan en el libro').stopped,undefined);
    assert.equal(h.enviar(undefined,'click',{target:{closest:()=>null}}).stopped,undefined);
});
test('advertencia singular muestra el detalle real y no inventa titular',()=>{
    const html=A.renderizar(resultado({advertencias:[{tipo:'advertencia_de_origen_conservada',anterior:'Sep26!CE8',actual:'Sep26!CE8',detalles:['Las noches escritas no coinciden con las fechas combinadas; confirmar ingreso/salida.']}]}));
    assert.match(html,/Hay 1 aviso sobre datos que no pude leer o comparar bien\./);
    assert.match(html,/Sep26!CE8 · Este dato sigue necesitando revisión: La cantidad de noches escrita no coincide/);
    assert.doesNotMatch(html,/1 advertencias|Angelo/);
    assert.match(html,/<strong>0<\/strong><span>Por revisar/);
});
test('advertencias plurales conservan contexto explícito y se separan de ambiguas',()=>{
    const html=A.renderizar(resultado({advertencias:[{hoja:'Sep26',titular:'Persona Prueba',motivo:'Noches inconsistentes.'},{hoja:'Oct26',tipo:'huella_no_disponible'}],ambiguas:[{anteriores:[reserva],actuales:[]}]}));
    assert.match(html,/Hay 2 avisos sobre datos que no pude leer o comparar bien\./);
    assert.match(html,/Sep26 · Persona Prueba: Noches inconsistentes/);
    assert.match(html,/Oct26 · No pude comprobar si cambió esta hoja/);
    assert.match(html,/<strong>1<\/strong><span>Por revisar/);
});
test('avisos de validación y cobertura muestran código y motivo sin volcar objetos personales',()=>{
    const html=A.renderizar(resultado({estado:'parcial',advertencias:[{hoja:'Sep26',validacion:[{codigo:'checkout_anterior_al_checkin',origen:{hoja:'Sep26'},rut_documento:'12345678-9',correo:'privado@example.test'}]}],no_comparables:[{hoja:'Oct26',motivo:'Geometría no reconocida o lectura incompleta.'}]}));
    assert.match(html,/La salida figura antes de la entrada/);
    assert.match(html,/Oct26: No pude leer todas las reservas o sus fechas en esta hoja/);
    assert.doesNotMatch(html,/12345678|privado@example|\[object Object\]/);
});
test('detalle de advertencia escapa HTML y admite código sin explicación adicional',()=>{
    const html=A.renderizar(resultado({advertencias:[{hoja:'<img src=x>',codigo:'revision_de_origen'},{hoja:'Sep26',detalles:['<script>texto</script>']}]}));
    assert.match(html,/revision de origen/);assert.match(html,/&lt;script&gt;/);
    assert.doesNotMatch(html,/<img|<script/);
});

test('informe compacto conserva cambios y avisos sin mutar ni deduplicar casos',()=>{
    const r=resultado({modificadas:[{actual:reserva,cambios:[{campo:'notas_importantes',antes:['Nota extensa'],ahora:[]}]}],advertencias:[{hoja:'Sep26',motivo:'Revisar origen'},{hoja:'Sep26',motivo:'Revisar origen'}],no_comparables:[{hoja:'Oct26',motivo:'Cobertura parcial'}]});
    const antes=JSON.stringify(r),html=A.renderizar(r);
    assert.equal(JSON.stringify(r),antes);
    assert.match(html,/haku-actualizacion-sites__grupo--modificadas/);
    assert.match(html,/<span>Reservas con cambios \(1\)<\/span>/);
    assert.match(html,/class="haku-libro-item haku-pregunta-caso"/);
    assert.match(html,/Antes: Nota extensa<br>Ahora: Ninguno/);
    assert.match(html,/<span>Datos del Libro por revisar \(3\)<\/span>/);
    assert.equal((html.match(/Revisar origen/g)||[]).length,2);
    assert.match(html,/Cobertura parcial/);
    assert.doesNotMatch(html,/<details[^>]*\sopen(?:[\s=>])/);
});

test('sin cambios históricos pendientes muestra sincronización y oculta preparar',()=>{
    const html=A.renderizarPendientes({items:[],generacion:7,preparacion:{reservas:[reserva]}});
    assert.match(html,/Qué falta resolver en Proyecto H/);
    assert.match(html,/haku-pendientes-compactos haku-actualizacion-sites__historial/);
    assert.match(html,/No quedan cambios pendientes en este informe/);
    assert.match(html,/Volver a revisar/);
    assert.doesNotMatch(html,/Revisar cambios/);
});

test('el texto distingue una reserva faltante de una posible coincidencia sin cambiar datos ni habilitar acciones',()=>{
    for(const [accionable,proyecto] of [[true,'sin_coincidencia'],[false,'ambigua'],[false,'sin_coincidencia']]){
        const pendientes={generacion:7,items:[{tipo:'nueva',actual:reserva,detectado_generacion:7,
            estado:accionable?'pendiente':'revision',accionable,proyecto}],preparacion:{reservas:[reserva]}};
        const antes=JSON.stringify(pendientes),html=A.renderizarPendientes(pendientes);
        assert.equal(JSON.stringify(pendientes),antes);
        assert.match(html,/Entrada: 11-09-2026 · Salida: 13-09-2026/);
        assert.match(html,/Nada se guarda sin tu confirmación/);
        if(accionable){
            assert.match(html,/Falta incorporar esta reserva en Proyecto H/);
            assert.match(html,/data-haku-preparar-pendientes/);
        }else{
            assert.match(html,proyecto==='ambigua'?/No pude identificar con certeza esta reserva en Proyecto H/:/No encontré esta reserva en Proyecto H, pero faltan datos válidos/);
            assert.match(html,/Volver a revisar/);
            assert.doesNotMatch(html,/Falta incorporar|data-haku-preparar-pendientes/);
        }
        assert.doesNotMatch(html,/coincidencia segura|sin_coincidencia|Revalidación focalizada/);
    }
});

test('la salida pendiente explica el cambio y la confirmación; conserva la comparación cerrada',()=>{
    const anterior=global.haikuSesion;
    try{
        global.haikuSesion={usuario:{activo:true},roles:['administrador']};
        const item={tipo:'modificacion',actual:reserva,estado:'pendiente',accionable:true,sistema:{reserva_id:'r1'},
            preparacion:{reservas:[reserva]},cambios:[
                {campo:'fecha_checkout',antes:'2026-09-14',ahora:'2026-09-13',proyecto:'2026-09-14'},
                {campo:'noches',antes:2,ahora:1,proyecto:2}]};
        const original=JSON.stringify(item),html=A.renderizarPendientes({items:[item]});
        assert.match(html,/La salida cambió del 14-09-2026 al 13-09-2026\. Pasa de 2 noches a 1\./);
        assert.match(html,/Este cambio todavía no está guardado en Proyecto H/);
        assert.match(html,/Falta tu confirmación\. Abre «Aprobación manual»/);
        assert.match(html,/<details class="haku-pendiente-comparacion"><summary>Ver comparación de datos \(2\)/);
        assert.match(html,/En Proyecto H: 14-09-2026/);
        assert.equal(JSON.stringify(item),original);
        global.haikuSesion.roles=['recepcion'];
        const recepcion=A.renderizarPendientes({items:[item]});
        assert.doesNotMatch(recepcion,/Abre «Aprobación manual»|data-haku-aprobar-pendiente/);
    }finally{global.haikuSesion=anterior;}
});

test('una cancelada comprobada explica por qué no se incorpora y sólo permite ver su reserva',()=>{
    const pendientes={items:[],resueltosDetalle:[{actual:reserva,sistema:{reserva_id:'reserva-cancelada',estado_reserva:'cancelada'}}]};
    const html=A.renderizarPendientes(pendientes);
    assert.match(html,/Ya registrada y cancelada/);
    assert.match(html,/No hace falta incorporarla otra vez/);
    assert.match(html,/No necesitas aprobar nada/);
    assert.match(html,/data-haku-ver-resuelta="0"/);
    assert.doesNotMatch(html,/data-haku-aprobar-pendiente|data-haku-preparar-pendientes|Necesita revisión|reserva-cancelada/);
    pendientes.resueltosDetalle[0].sistema.estado_reserva='no_show';
    assert.match(A.renderizarPendientes(pendientes),/Ya registrada como «No se presentó»/);
});

test('la revisión explica candidatos distintos y datos faltantes sin exponer contactos ni ejecutar HTML',()=>{
    const pendientes={items:[{tipo:'nueva',actual:reserva,estado:'revision',accionable:false,proyecto:'ambigua',
        revision:{categoria:'modificacion_titular',motivos:[],candidatos:[{titular:'<img src=x>Otra Persona',cabana:reserva.cabana,
            fecha_checkin:reserva.fecha_checkin,fecha_checkout:reserva.fecha_checkout,correo:'privado@example.test'}]}}]};
    const html=A.renderizarPendientes(pendientes);
    assert.match(html,/misma cabaña y fechas, pero los datos del huésped no coinciden/);
    assert.match(html,/Busca esta reserva en «Reservas»/);
    assert.match(html,/&lt;img src=x&gt;/);assert.doesNotMatch(html,/<img|privado@example/);
    pendientes.items[0].revision.categoria='ambiguo';
    pendientes.items[0].revision.motivos=['Falta confirmar la cantidad de adultos.'];
    const advertencia=A.renderizarPendientes(pendientes);
    assert.match(advertencia,/misma cabaña y fechas, pero hay datos del Libro por aclarar/);
    assert.doesNotMatch(advertencia,/datos del huésped no coinciden|otra cabaña o fechas/);
    pendientes.items[0].proyecto='sin_coincidencia';
    pendientes.items[0].revision={motivos:['Falta una cantidad válida de adultos.'],candidatos:[]};
    const falta=A.renderizarPendientes(pendientes);
    assert.match(falta,/Falta una cantidad válida de adultos/);
    assert.match(falta,/Revisa los datos indicados en el Libro/);
    assert.doesNotMatch(falta,/Falta incorporar esta reserva|data-haku-preparar-pendientes/);
});

test('un cambio histórico accionable muestra valores y habilita preparar sin exponer contacto',()=>{
    const actual={...reserva,correo:'privado@example.test',telefono:'999999999',rut_documento:'12345678-9',estado_operativo:'hospedada'};
    const pendientes={generacion:7,items:[{tipo:'modificacion',actual,detectado_generacion:6,estado:'pendiente',accionable:true,
        cambios:[{campo:'estado_operativo',antes:'confirmada',ahora:'hospedada',proyecto:'confirmada'}]}],preparacion:{reservas:[actual]}};
    const html=A.renderizarPendientes(pendientes);
    assert.match(html,/PENDIENTE DE UNA ACTUALIZACIÓN ANTERIOR/);
    assert.match(html,/Antes en el Libro: Confirmada/);assert.match(html,/Ahora en el Libro: Huéspedes alojados/);assert.match(html,/En Proyecto H: Confirmada/);
    assert.match(html,/class="haku-pendiente-item haku-actualizacion-sites__pendiente/);
    assert.doesNotMatch(html,/<details[^>]*\sopen(?:[\s=>])/);
    assert.match(html,/data-haku-preparar-pendientes/);
    assert.match(html,/Revisar cambios/);assert.doesNotMatch(html,/privado@example|999999999|12345678/);
});

test('una posible coincidencia muestra noches por fuente y sólo muestra orden con versiones del Libro',()=>{
    const actual={...reserva,cabana:9,fecha_checkin:'2026-11-13',fecha_checkout:'2026-11-14'};
    const candidato={...actual,fecha_checkout:'2026-11-15'};
    const item={tipo:'nueva',actual,estado:'revision',proyecto:'ambigua',revision:{candidatos:[candidato]}};
    const sinHistorial=A.renderizarPendientes({items:[item]});
    assert.match(sinHistorial,/En el Libro<\/strong><br>CAB 9 · 13-11-2026 → 14-11-2026 · 1 noche/);
    assert.match(sinHistorial,/Posible coincidencia en Proyecto H<\/strong><br>CAB 9 · 13-11-2026 → 15-11-2026 · 2 noches/);
    assert.doesNotMatch(sinHistorial,/Antes en el Libro|Ahora en el Libro|La salida cambió/);
    const conHistorial=A.renderizarPendientes({items:[{...item,tipo:'modificacion',anterior:candidato,
        cambios:[{campo:'fecha_checkout',antes:candidato.fecha_checkout,ahora:actual.fecha_checkout}]}]});
    assert.match(conHistorial,/Antes en el Libro<\/strong><br>[^<]*15-11-2026 · 2 noches[\s\S]*Ahora en el Libro<\/strong><br>[^<]*14-11-2026 · 1 noche/);
});

test('un cambio detectado en la generación actual se distingue como cambio de esta actualización',()=>{
    const actual={...reserva,adultos:3};
    const html=A.renderizarPendientes({generacion:7,items:[{tipo:'modificacion',actual,detectado_generacion:7,estado:'pendiente',accionable:true,
        cambios:[{campo:'adultos',antes:2,ahora:3,proyecto:2}]}],preparacion:{reservas:[actual]}});
    assert.match(html,/DE ESTA ACTUALIZACIÓN/);assert.match(html,/Antes en el Libro: 2/);assert.match(html,/Ahora en el Libro: 3/);
    assert.match(html,/En Proyecto H: 2/);assert.match(html,/Revisar cambios/);
});
test('la preparación individual muestra Aprobación manual al administrador y conserva el enlace a la reserva',()=>{
    const antes=global.haikuSesion;
    const item={tipo:'modificacion',actual:reserva,estado:'pendiente',accionable:true,sistema:{reserva_id:'reserva-prueba'},
        cambios:[{campo:'fecha_checkout',antes:'2026-09-14',ahora:'2026-09-13',proyecto:'2026-09-14'}],
        preparacion:{reservas:[reserva],comparacion:[],generacion:3}};
    try{
        global.haikuSesion={usuario:{activo:true},roles:[{codigo:'administrador'}]};
        const html=A.renderizarPendientes({items:[item]});assert.match(html,/data-haku-aprobar-pendiente="0"/);
        assert.match(html,/Aprobación manual/);assert.match(html,/Ver reserva/);
        global.haikuSesion.roles=[{codigo:'recepcion'}];
        assert.doesNotMatch(A.renderizarPendientes({items:[item]}),/data-haku-aprobar-pendiente/);
        global.haikuSesion={usuario:{activo:false},roles:[{codigo:'administrador'}]};
        assert.doesNotMatch(A.renderizarPendientes({items:[item]}),/data-haku-aprobar-pendiente/);
    }finally{global.haikuSesion=antes;}
});

test('historial fusiona A→B y B→C sin inventar una auditoría mensual',()=>{
    const a={...reserva,estado_operativo:'confirmada'},b={...reserva,estado_operativo:'hospedada'},c={...b,adultos:3};
    const ab={generado_en:'2026-09-18T10:00:00Z',modificadas:[{anterior:a,actual:b,cambios:[{campo:'estado_operativo',antes:'confirmada',ahora:'hospedada'}]}]};
    const bc={generado_en:'2026-09-19T10:00:00Z',modificadas:[{anterior:b,actual:c,cambios:[{campo:'adultos',antes:2,ahora:3}]}]};
    const uno=A.fusionarHistorialCambios(null,ab,2),dos=A.fusionarHistorialCambios(uno,bc,3);
    assert.equal(dos.cambios.length,1);assert.equal(dos.cambios[0].actual.adultos,3);
    assert.deepEqual(dos.cambios[0].cambios.map(x=>x.campo).sort(),['adultos','estado_operativo']);
    assert.equal(dos.cambios[0].detectado_en,bc.generado_en);
    assert.deepEqual(A.fusionarHistorialCambios(dos,bc,3).cambios,dos.cambios);
});

test('cache histórica no relee XLSX y Revalidar sólo repite la consulta focal',async()=>{
    let lecturas=0,guardados=0,revalidaciones=0,g=7,registro={version:1,cambios:[]};
    const resultadoInforme={libro_actual:{generacion:7},modificadas:[]};
    const cache=A.crearCachePendientes({generacion:()=>g,leer:async()=>{lecturas++;return registro;},guardar:async x=>{guardados++;registro=x;},
        revalidarCambios:async cambios=>{revalidaciones++;assert.equal(cambios.length,0);return {items:[],resueltos:[],reservas:[],comparacion:[],q:null};}});
    await cache.obtener(resultadoInforme);await cache.obtener(resultadoInforme);
    assert.deepEqual([lecturas,guardados,revalidaciones],[1,0,1]);
    await cache.obtener(resultadoInforme,{revalidar:true});
    assert.deepEqual([lecturas,guardados,revalidaciones],[2,0,2]);
    g=8;await assert.rejects(cache.obtener(resultadoInforme),/Libro cambió/);
});

test('el informe revalida sólo pendientes del rango y mantiene los demás en el historial',async()=>{
    const antigua={...reserva,titular:'Persona Anterior',fecha_checkin:'2026-11-05',fecha_checkout:'2026-11-06'};
    const vigente={...reserva,titular:'Persona Vigente',fecha_checkin:'2026-12-10',fecha_checkout:'2026-12-11'};
    const futura={...reserva,titular:'Persona Futura',fecha_checkin:'2027-02-05',fecha_checkout:'2027-02-06'};
    let historial=A.fusionarHistorialCambios(null,{nuevas:[antigua,vigente,futura].map(actual=>({actual}))},2);
    const ventana={desde:'2026-11-20',hasta:'2027-02-04'};
    const cache=A.crearCachePendientes({generacion:()=>3,leer:async()=>historial,guardar:async x=>{historial=x;},
        contexto:{actualizarDesdeLibro:async(cambios,_,opciones)=>{
            assert.deepEqual(opciones.ventana,ventana);
            assert.deepEqual(cambios.map(x=>x.actual.titular),[vigente.titular]);return cambios;
        },enriquecer:async items=>items},
        revalidarCambios:async cambios=>({items:[],resueltos:cambios.map(x=>x.id)})});
    const pendientes=await cache.obtener(resultado({libro_actual:{generacion:3},ventana}));
    assert.equal(pendientes.resueltos.length,1);
    assert.deepEqual(historial.cambios.map(x=>x.actual.titular),[antigua.titular,futura.titular]);
});

test('un fallo focal conserva el historial y permite reintentar',async()=>{
    let intentos=0,registro={version:1,cambios:[]};
    const cache=A.crearCachePendientes({generacion:()=>3,leer:async()=>registro,guardar:async x=>{registro=x;},
        revalidarCambios:async()=>{intentos++;if(intentos===1)throw Error('Supabase no disponible');return {items:[],resueltos:[],reservas:[],comparacion:[],q:null};}});
    const informe={libro_actual:{generacion:3},modificadas:[]};
    await assert.rejects(cache.obtener(informe),/Supabase no disponible/);
    await cache.obtener(informe,{revalidar:true});assert.equal(intentos,2);
});
test('incorporar desde aviso revalida sólo sus cambios sin leer ni alterar otros pendientes',async()=>{
    const informe={estado:'ok',libro_actual:{generacion:3},nuevas:[{actual:reserva}]};
    const original=JSON.stringify(informe);let consultas=0;
    const cache=A.crearCachePendientes({soloAviso:true,generacion:()=>4,
        leer:()=>assert.fail('no debe sumar el historial a este aviso'),
        guardar:()=>assert.fail('la preparación no modifica el historial'),
        contexto:{actualizarDesdeLibro:async rows=>rows.map(r=>({...r,actual:{...r.actual,adultos:3}})),enriquecer:async rows=>rows},
        revalidarCambios:async(rows,{generacion})=>{
            consultas++;assert.equal(rows.length,1);assert.equal(rows[0].actual.adultos,3);assert.equal(generacion,4);
            return {items:consultas===1?rows:[],resueltos:consultas===1?[]:[rows[0].id],
                reservas:consultas===1?rows.map(r=>r.actual):[],comparacion:[],q:{}};
        }});
    assert.equal((await cache.obtener(informe)).preparacion.generacion,4);
    assert.equal((await cache.obtener(informe,{revalidar:true})).items.length,0);
    assert.equal(consultas,2);assert.equal(JSON.stringify(informe),original);
});
test('incorporación directa requiere administrador y cambios concretos',async()=>{
    const sesion=global.haikuSesion;
    try{
        const informe={estado:'ok',nuevas:[{actual:reserva}],incorporacion:{listos:[{}],pendientes:[]}};
        global.haikuSesion={usuario:{activo:true},roles:['recepcion']};
        assert.equal(A.puedeIncorporar(informe),false);
        await assert.rejects(A.incorporarDesdeAviso(informe),/administrador/);
        global.haikuSesion={usuario:{activo:true},roles:['administrador']};
        assert.equal(A.puedeIncorporar(informe),true);
        const soloPendientes={...informe,incorporacion:{listos:[],pendientes:[{}]}};
        assert.equal(A.puedeIncorporar(soloPendientes),false);
        assert.equal(A.puedeRevisarDesdeAviso(soloPendientes),true);
        await assert.rejects(A.incorporarDesdeAviso(soloPendientes),/no contiene cambios completos/);
        assert.equal(A.puedeIncorporar({estado:'ok',nuevas:[{actual:reserva}]}),false);
        assert.equal(A.puedeIncorporar({estado:'ok',advertencias:[{}]}),false);
        assert.equal(A.puedeIncorporar({estado:'sin_linea_base',nuevas:[{}]}),false);
    }finally{global.haikuSesion=sesion;}
});
test('informe anterior revalida sus pendientes con el Libro actual y conserva el origen',async()=>{
    let registro={version:1,cambios:[]},leidas=0;
    const informe={libro_actual:{generacion:3},nuevas:[{actual:{...reserva,adultos:2}}]};
    const original=JSON.stringify(informe);
    const cache=A.crearCachePendientes({generacion:()=>4,leer:async()=>registro,guardar:async x=>{registro=x;},
        contexto:{actualizarDesdeLibro:async rows=>{leidas++;return rows.map(r=>({...r,actual:{...r.actual,adultos:3},
            fuente_vigente:{estado:'verificada',generacion:4}}));},enriquecer:async rows=>rows},
        revalidarCambios:async(rows,{generacion})=>{
            assert.equal(generacion,4);assert.equal(rows[0].actual.adultos,3);assert.equal(rows[0].detectado_generacion,3);
            return {items:rows,resueltos:[],reservas:rows.map(r=>r.actual),comparacion:[],q:{}};
        }});
    const fin=await cache.obtener(informe);assert.equal(fin.preparacion.generacion,4);
    assert.equal(fin.preparacion.reservas[0].adultos,3);assert.equal(JSON.stringify(informe),original);
    await cache.obtener(informe);assert.equal(leidas,1);
});
test('un cambio durante la lectura termina en la generación vigente sin cancelar el informe',async()=>{
    let g=3,intentos=0,registro={version:1,cambios:[]};
    const informe={libro_actual:{generacion:3},nuevas:[{actual:reserva}]};
    const cache=A.crearCachePendientes({generacion:()=>g,leer:async()=>registro,guardar:async x=>{registro=x;},
        contexto:{actualizarDesdeLibro:async rows=>{if(++intentos===1){g=4;cache.invalidar();}return rows;},enriquecer:async rows=>rows},
        revalidarCambios:async(rows,{generacion})=>{assert.equal(generacion,4);return {items:rows,resueltos:[],reservas:rows.map(x=>x.actual),comparacion:[]};}});
    const [a,b]=await Promise.all([cache.obtener(informe),cache.obtener(informe)]);
    assert.equal(a.generacion,4);assert.equal(b.generacion,4);assert.equal(a.preparacion.generacion,4);
    assert.equal(registro.cambios.length,1);assert.equal(registro.cambios[0].detectado_generacion,3);
});
test('la cache retira el pendiente cancelado pero conserva la explicación y el enlace en el informe',async()=>{
    let registro={version:1,cambios:[{id:'cancelada',tipo:'nueva',actual:reserva}]},consultas=0;
    const detalle={id:'cancelada',actual:reserva,motivo:'ya_cancelada',sistema:{reserva_id:'r-cancelada',estado_reserva:'cancelada'}};
    const cache=A.crearCachePendientes({generacion:()=>3,leer:async()=>registro,guardar:async x=>{registro=x;},
        revalidarCambios:async()=>{consultas++;return {items:[],resueltos:['cancelada'],resueltosDetalle:[detalle],reservas:[],comparacion:[]};}});
    const informe={libro_actual:{generacion:3},modificadas:[]};
    const out=await cache.obtener(informe);
    assert.equal(registro.cambios.length,0);
    assert.equal(out.items.length,0);assert.equal(out.resueltosDetalle[0].sistema.reserva_id,'r-cancelada');
    assert.match(A.renderizarPendientes(out),/Ya registrada y cancelada/);
    assert.equal((await cache.obtener(informe)).resueltosDetalle[0],detalle);assert.equal(consultas,1);
});
test('una revisión de servicios mantiene Ver reserva, cuenta cero preparables y no expone identificadores persistentes',()=>{
    const html=A.renderizarPendientes({items:[{tipo:'modificacion',actual:reserva,estado:'revision',accionable:false,
        sistema:{reserva_id:'00000000-0000-4000-8000-000000000001'},
        cambios:[{campo:'servicios',antes:[],ahora:[{concepto:'jacuzzi',hora:'18:00'}],proyecto:'Ya existe a las 17:00; confirma el cambio de horario.'}]}],generacion:3});
    assert.match(html,/Listos para tu revisión<\/span><strong>0<\/strong>/);
    assert.match(html,/data-haku-ver-reserva="0">Ver reserva/);
    assert.match(html,/confirma el cambio de horario/);
    assert.doesNotMatch(html,/Revisar cambios|00000000-0000/);
});
test('la cancelación anterior muestra Aprobación manual al administrador aunque falte asociarla',()=>{
    const antes=global.haikuSesion;
    const item={tipo:'cancelacion',anterior:reserva,detectado_generacion:2,accionable:false,estado:'revision',
        proyecto:'No se pudo asociar de forma única'};
    const pendientes={generacion:3,items:[item]};
    try{
        global.haikuSesion={usuario:{activo:true},roles:['administrador']};
        const html=A.renderizarPendientes(pendientes);
        assert.match(html,/PENDIENTE DE UNA ACTUALIZACIÓN ANTERIOR/);
        assert.match(html,/data-haku-aprobar-pendiente="0">Aprobación manual/);
        assert.doesNotMatch(html,/data-haku-preparar-pendientes|data-haku-ver-reserva/);
        global.haikuSesion.roles=['recepcion'];
        assert.doesNotMatch(A.renderizarPendientes(pendientes),/data-haku-aprobar-pendiente/);
    }finally{global.haikuSesion=antes;}
});
test('el administrador puede abrir la aprobación de servicios pendientes sin convertirlos en cambios de reserva',()=>{
    const anterior=global.haikuSesion;
    const item={tipo:'modificacion',actual:reserva,estado:'revision',accionable:false,
        sistema:{reserva_id:'reserva-de-prueba'},cambios:[{campo:'servicios',antes:[{concepto:'tonel',hora:'19:15',cortesia:true}],
            ahora:[{concepto:'jacuzzi',hora:'18:00',cortesia:true}],proyecto:'Preparado para incorporar.'}]};
    const pendientes={items:[item],generacion:3},copia=JSON.stringify(pendientes);
    try{
        global.haikuSesion={usuario:{activo:true},roles:[{codigo:'administrador'}]};
        const html=A.renderizarPendientes(pendientes);
        assert.match(html,/data-haku-aprobar-pendiente="0">Aprobación manual/);
        assert.match(html,/data-haku-ver-reserva="0">Ver reserva/);
        assert.doesNotMatch(html,/data-haku-preparar-pendientes|reserva-de-prueba/);
        assert.equal(JSON.stringify(pendientes),copia);
        for(const cambio of [{sistema:null},{actual:null},{tipo:'cancelacion'},{cambios:[{campo:'adultos',antes:2,ahora:3}]}]){
            assert.doesNotMatch(A.renderizarPendientes({items:[{...item,...cambio}],generacion:3}),/data-haku-aprobar-pendiente/);
        }
        assert.doesNotMatch(A.renderizarPendientes({items:[item]}),/data-haku-aprobar-pendiente/);
        for(const sesion of [{usuario:{activo:true},roles:['recepcion']},{usuario:{activo:false},roles:['administrador']}]){
            global.haikuSesion=sesion;
            assert.doesNotMatch(A.renderizarPendientes(pendientes),/data-haku-aprobar-pendiente/);
        }
    }finally{global.haikuSesion=anterior;}
});
