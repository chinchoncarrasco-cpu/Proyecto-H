/* ETAPA 3: una versión nueva confirmada, manual o desde Google, inicia el aviso. */
(function(root) {
    'use strict';
    if (root.HAIKU_ASISTENTE_LIBRO_AUTO_V1) return;
    const lista = x => Array.isArray(x) ? x : [];
    const fecha = x => /^\d{4}-\d{2}-\d{2}$/.test(x || '') ? x.split('-').reverse().join('-') : 'Fecha no determinada';
    const normalizar = x => String(x ?? '').normalize('NFC').trim().replace(/\s+/g,' ').toLowerCase();
    const breve = (x,max=100) => { const s=String(x??'').trim().replace(/\s+/g,' '); return s.length>max?s.slice(0,max-1)+'…':s; };
    // El aviso es visible fuera del chat: no copiar contactos, documentos ni montos.
    function ocultarDatosAviso(x) {
        return String(x??'').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[correo]')
            .replace(/(?:\$|\bCLP\s*|\bUSD\s*)\s*\d[\d.,]*/gi,'[monto]')
            .replace(/\b\d{1,2}\.\d{3}\.\d{3}-[\dk]\b|\b\d{7,8}-[\dk]\b/gi,'[documento]')
            .replace(/\b(rut|dni|pasaporte|documento|carnet)\s*[#:.-]?\s*[a-z]{0,3}\d[\w.-]{3,}/gi,'$1 [documento]')
            .replace(/\+?\d[\d ()-]{6,}\d/g,s=>/^\d{4}-\d{2}-\d{2}$/.test(s)||/^\d{2}-\d{2}-\d{4}$/.test(s)?s:s.replace(/\D/g,'').length>=8?'[dato]':s);
    }
    const notaBreve=(x,max=84)=>breve(ocultarDatosAviso(x),max);
    function fechaCorta(x,conAno=false) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(x||'')) return 'Sin fecha';
        const [ano,mes,dia]=x.split('-');
        const meses=['ene.','feb.','mar.','abr.','may.','jun.','jul.','ago.','sep.','oct.','nov.','dic.'];
        return `${Number(dia)} ${meses[Number(mes)-1]||mes}${conAno?' '+ano:''}`;
    }
    function cambioFecha(antes,ahora) {
        const ano=String(antes).slice(0,4)!==String(ahora).slice(0,4);
        if (/^\d{4}-\d{2}-\d{2}$/.test(antes||'') && /^\d{4}-\d{2}-\d{2}$/.test(ahora||'') && antes.slice(0,7)===ahora.slice(0,7)) return `${Number(antes.slice(-2))} → ${fechaCorta(ahora)}`;
        return `${fechaCorta(antes,ano)} → ${fechaCorta(ahora,ano)}`;
    }
    const nombreServicio = s => ({tonel:'Tonel',jacuzzi:'Jacuzzi',tinaja:'Tinaja',masaje:'Masaje',cuna:'Cuna',cama_adicional:'Cama adicional',lateout:'Salida tardía',desayuno:'Desayuno'})[normalizar(s?.concepto)] || 'Servicio';
    const horaServicio = s => /^\d{1,2}:\d{2}$/.test(s?.hora||'')?s.hora:'Sin hora';
    const servicioBreve = s => `${nombreServicio(s)} · ${horaServicio(s)}`;
    function diferenciaServicios(c) {
        const clave=s=>JSON.stringify([normalizar(s?.concepto),s?.fecha_servicio||s?.fecha||null,s?.hora??null,s?.hora_fin??null,
            s?.pendiente??null,s?.cortesia??null,s?.monto??null]);
        const anteriores=lista(c.antes),actuales=lista(c.ahora);
        const restantes=(origen,comparar)=>{const claves=comparar.map(clave);return origen.filter(s=>{const i=claves.indexOf(clave(s));if(i<0)return true;claves.splice(i,1);return false;});};
        return {retirados:restantes(anteriores,actuales),agregados:restantes(actuales,anteriores)};
    }
    function detalleServicios(c) {
        const {retirados:antes,agregados:ahora}=diferenciaServicios(c);
        if (antes.length===1 && ahora.length===1) {
            const a=antes[0],b=ahora[0],na=nombreServicio(a),nb=nombreServicio(b),ha=horaServicio(a),hb=horaServicio(b);
            if (na!==nb || ha!==hb) return {etiqueta:['Tonel','Jacuzzi','Tinaja'].includes(na)&&['Tonel','Jacuzzi','Tinaja'].includes(nb)?'Tinaja':'Servicio',texto:na===nb?`${na} · ${ha} → ${hb}`:ha===hb?`${na} → ${nb} · ${hb}`:`${servicioBreve(a)} → ${servicioBreve(b)}`};
            if(normalizar(a.concepto)!==normalizar(b.concepto))return {etiqueta:'Servicio',texto:'Cambió el tipo de servicio.'};
            return {etiqueta:'Servicio',texto:`${nb}: cambió la condición de cobro.`};
        }
        const partes=[];
        if (ahora.length) partes.push(`Agregado: ${ahora.slice(0,2).map(servicioBreve).join('; ')}${ahora.length>2?` (+${ahora.length-2})`:''}`);
        if (antes.length) partes.push(`Retirado: ${antes.slice(0,2).map(servicioBreve).join('; ')}${antes.length>2?` (+${antes.length-2})`:''}`);
        return {etiqueta:'Servicios',texto:partes.join(' · ')||'Cambió la información del servicio.'};
    }
    function detalleCambio(c) {
        if(['notas_importantes','observaciones_libro','pagos_pendientes','servicios'].includes(c.campo)){
            const d=root.HAIKU_LIBRO_DIFERENCIAS_V1?.detallarCambio?.(c);
            if(d){
                const valor=x=>typeof x==='string'?notaBreve(x):[x.concepto,x.fecha_servicio||x.fecha,x.hora].filter(Boolean).join(' · ');
                return {etiqueta:c.campo==='servicios'?'Servicios':'Notas',texto:[
                    d.retirados.length?'Retirado: '+d.retirados.map(valor).join('; '):'',
                    d.agregados.length?'Agregado: '+d.agregados.map(valor).join('; '):''
                ].filter(Boolean).join(' · ')||'Revisa el antes y el después.'};
            }
        }
        const numeros={cabana:'Cabaña',noches:'Noches',huespedes_total:'Huéspedes',huespedes_grupo:'Huéspedes del grupo',adultos:'Adultos',ninos:'Niños',mascotas:'Mascotas'};
        if (c.campo==='fecha_checkin'||c.campo==='fecha_checkout') return {etiqueta:'Fecha',texto:`${c.campo==='fecha_checkin'?'Entrada':'Salida'}: ${cambioFecha(c.antes,c.ahora)}`};
        if (numeros[c.campo]) {const numero=v=>/^\d+$/.test(String(v))?String(v):'Sin dato';return {etiqueta:numeros[c.campo],texto:`${numero(c.antes)} → ${numero(c.ahora)}`};}
        if (c.campo==='notas_importantes') {
            const antes=lista(c.antes).filter(n=>!lista(c.ahora).some(a=>normalizar(a)===normalizar(n))),ahora=lista(c.ahora).filter(n=>!lista(c.antes).some(a=>normalizar(a)===normalizar(n)));
            const notas=(xs,accion)=>xs.length?`${accion} «${notaBreve(xs[0])}»${xs.length>1?` (+${xs.length-1})`:''}`:'';
            return {etiqueta:'Nota',texto:[notas(antes,'Se retiró'),notas(ahora,'Se agregó')].filter(Boolean).join(' · ')||'Se modificó una nota.'};
        }
        if (c.campo==='servicios') return detalleServicios(c);
        const estados={pendiente_por_color:'Pendiente',confirmada_por_color:'Confirmada',sin_checkin:'Sin ingreso',hospedada:'Hospedada',checked_out:'Salida registrada',cancelada:'Cancelada',no_show:'No Show',confirmada:'Confirmada',pendiente:'Pendiente',full_day:'Full Day',alojamiento:'Alojamiento'};
        if (['estado_confirmacion','estado_operativo','tipo_estadia'].includes(c.campo)) return {etiqueta:c.campo==='tipo_estadia'?'Estadía':'Estado',texto:`${estados[c.antes]||'Sin definir'} → ${estados[c.ahora]||'Sin definir'}`};
        const otros={titular:['Titular','Cambió el nombre del titular.'],operador:['Operador','Cambió el responsable de la reserva.'],rut_documento:['Documento','Cambió el RUT o documento.'],correo:['Contacto','Cambió el correo.'],telefono:['Contacto','Cambió el teléfono.'],pagos_pendientes:['Pagos','Cambió la información de pagos pendientes.']};
        const [etiqueta,texto]=otros[c.campo]||['Reserva','Cambió un dato de la reserva.'];return {etiqueta,texto};
    }
    const tiposAvisoOperativo = {
        cancelacion:['cancelación del Libro','cancelaciones del Libro'],
        horario:['cambio de horario','cambios de horario'],
        servicioRetirado:['servicio retirado','servicios retirados'],
        reservaAusente:['reserva que ya no aparece','reservas que ya no aparecen'],
        posibleRetiro:['reserva por verificar','reservas por verificar'],
        servicio:['cambio de servicio','cambios de servicio'],
        huespedes:['diferencia de huéspedes','diferencias de huéspedes'],
        estadia:['cambio de estadía','cambios de estadía']
    };
    const fechaServicio=s=>s?.fecha_servicio||s?.fecha;
    const horaVisible=s=>[s?.hora,s?.hora_fin].filter(x=>/^\d{1,2}:\d{2}$/.test(x||'')).join('–');
    const turno=s=>[fechaServicio(s)&&fechaCorta(fechaServicio(s)),horaVisible(s)].filter(Boolean).join(' · ');
    const reservaPorVerificar=(r,x)=>r.pendientesSinVerificar||x.fuente_vigente&&x.fuente_vigente.estado!=='ausencia_verificada';
    function avisosDeServicios(item) {
        const comprobados=lista(item.retirosServicios).filter(x=>['modificado','retirado'].includes(x.tipo));
        if(comprobados.length)return comprobados.map(x=>{
            const etiqueta=notaBreve(x.antes?.concepto||'Servicio',70);
            return x.tipo==='modificado'
                ? {tipo:'horario',titulo:'Cambió el horario de un servicio',detalles:[{etiqueta,texto:`${turno(x.antes)} → ${turno(x.despues)}`}]}
                : {tipo:'servicioRetirado',titulo:'Servicio retirado del Libro',detalles:[{etiqueta,texto:turno(x.antes)}]};
        });
        return lista(item.cambios).filter(c=>c.campo==='servicios'&&Array.isArray(c.antes)&&Array.isArray(c.ahora)).flatMap(c=>{
            const {retirados,agregados}=root.HAIKU_LIBRO_DIFERENCIAS_V1?.detallarCambio?.(c)||diferenciaServicios(c);
            if(!retirados.length)return [];
            const [antes]=retirados,[despues]=agregados;
            const mismoTipo=despues&&normalizar(antes?.concepto)===normalizar(despues.concepto);
            const cambioHorario=[[fechaServicio(antes),fechaServicio(despues)],[horaVisible(antes),horaVisible(despues)]].some(([a,b])=>a&&b&&a!==b);
            if(retirados.length===1&&agregados.length===1&&mismoTipo&&cambioHorario)return [{
                tipo:'horario',titulo:'Cambió el horario en el Libro',detalles:[{etiqueta:nombreServicio(antes),texto:`${turno(antes)} → ${turno(despues)}`}]
            }];
            const retiroSeguro=!agregados.length&&(!item.fuente_vigente||item.fuente_vigente.estado==='verificada')&&
                !lista(item.retirosServicios).some(x=>x.tipo==='revision');
            return [{tipo:retiroSeguro?'servicioRetirado':'servicio',
                titulo:retiroSeguro?'Servicio retirado del Libro':'Cambió un servicio en el Libro',detalles:[detalleCambio(c)]}];
        });
    }
    function avisosOperativos(r,porOrigen) {
        const casosPorTipo=new Map();
        const agregar=(tipo,caso)=>{
            if(!casosPorTipo.has(tipo))casosPorTipo.set(tipo,[]);
            casosPorTipo.get(tipo).push(caso);
        };
        for(const x of lista(r.cancelaciones_confirmadas))agregar('cancelacion',porOrigen.get(x));
        for(const x of lista(r.ya_no_aparecen))agregar(reservaPorVerificar(r,x)?'posibleRetiro':'reservaAusente',porOrigen.get(x));
        for(const x of [...lista(r.nuevas),...lista(r.modificadas)]){
            if(x.alertaOcupacion)agregar('huespedes',porOrigen.get(x));
        }
        for(const x of lista(r.modificadas)){
            const caso=porOrigen.get(x);
            for(const {tipo,titulo,detalles} of avisosDeServicios(x))agregar(tipo,{...caso,titulo,detalles});
            const estadia=lista(x.cambios).filter(c=>['fecha_checkin','fecha_checkout','cabana','tipo_estadia'].includes(c.campo));
            if(estadia.length)agregar('estadia',{...caso,titulo:'Cambió la estadía en el Libro',detalles:estadia.map(detalleCambio)});
        }
        return Object.entries(tiposAvisoOperativo).flatMap(([tipo,[uno,varios]])=>{
            const casos=casosPorTipo.get(tipo);
            return casos?.length?[{tipo,casos,rotulo:`${casos.length} ${casos.length===1?uno:varios}`}]:[];
        });
    }
    function describirBurbuja(r) {
        const casos=[],porOrigen=new Map();
        const detalleAbono = root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1?.detalleAbono;
        const pendienteAnterior=x=>x.detectado_generacion!=null&&x.detectado_generacion!==r.libro_actual?.generacion;
        const agregar=(origen,titulo,reserva,detalles)=>{
            const caso={titulo,reserva:`${breve(reserva?.titular||'Nombre no indicado',60)} · CAB ${reserva?.cabana??'—'}`,
                detalles,motivoBurbuja:origen.motivoBurbuja===origen.alertaOcupacion?undefined:origen.motivoBurbuja,
                fechaIngreso:reserva?.fecha_checkin,detectadoEn:origen.detectado_en||r.generado_en};
            casos.push(caso);porOrigen.set(origen,caso);
        };
        for(const x of lista(r.nuevas)) {
            if(x.alertaOcupacion){
                agregar(x,'Revisar huéspedes',x.actual,[{etiqueta:'Ocupación',texto:x.alertaOcupacion}]);
                continue;
            }
            const abonos = lista(r.abonos).filter(a => a.nueva && a.nueva === x.actual?.id);
            const detalles = [{etiqueta:'Estadía',texto:`${fechaCorta(x.actual?.fecha_checkin,true)} → ${fechaCorta(x.actual?.fecha_checkout,true)}`}];
            const asociados = abonos.filter(a => ['reserva_nueva','asociado'].includes(a.estado)).length;
            const titulo = asociados ? `Reserva nueva · ${asociados} ${asociados === 1 ? 'abono asociado' : 'abonos asociados'}` :
                pendienteAnterior(x)?'Reserva pendiente de incorporar':'Se agregó una reserva';
            for (const a of abonos.slice(0,2)) {
                const d = detalleAbono?.(a);
                if (d) detalles.push({etiqueta:d.titulo,texto:d.monto});
            }
            if (abonos.length > 2) detalles.push({etiqueta:'Abonos',texto:`${abonos.length - 2} más en el informe.`});
            agregar(x,titulo,x.actual,detalles);
        }
        for(const x of lista(r.modificadas)) {
            const cambios=lista(x.cambios),detalles=cambios.slice(0,3).map(detalleCambio);
            if(x.alertaOcupacion)detalles.unshift({etiqueta:'Revisar huéspedes',texto:x.alertaOcupacion});
            if(cambios.length>3)detalles.push({etiqueta:'Además',texto:`${cambios.length-3} ${cambios.length===4?'cambio':'cambios'} más en el informe.`});
            agregar(x,pendienteAnterior(x)?'Cambio pendiente':'Cambió una reserva',x.actual,
                detalles.length?detalles:[{etiqueta:'Reserva',texto:'Cambió la información de la reserva.'}]);
        }
        for (const abono of lista(r.abonos).filter(a => !a.nueva)) {
            const detalle = detalleAbono?.(abono);
            if (!detalle) continue;
            const caso = {...detalle,detectadoEn:r.generado_en};
            casos.push(caso); porOrigen.set(abono,caso);
        }
        for(const x of lista(r.cancelaciones_confirmadas)) agregar(x,'Cancelada en el Libro',x.anterior,[{etiqueta:'Estado',texto:'Figura en CANCELACIONES. Falta confirmarla en Proyecto H.'}]);
        for(const x of lista(r.ya_no_aparecen)){
            const porVerificar=reservaPorVerificar(r,x);
            agregar(x,porVerificar?'Posible retiro por revisar':'Una reserva ya no aparece',x.anterior,[{etiqueta:'Libro',
                texto:x.fuente_vigente?.motivo||(porVerificar?'Falta comprobar la continuidad y la cobertura del Libro.':
                    'No aparece en la copia leída. Revisa su continuidad antes de resolver.')}]);
        }
        const avisos=[];
        if(r.pendientesSinVerificar)avisos.push(r.soloNovedades?'No pude verificar estos cambios en Proyecto H.':'Conservé los pendientes. Falta comprobarlos en Proyecto H.');
        if(['parcial','no_comparable'].includes(r.estado))avisos.push('No pude revisar todo el Libro.');
        const ambiguas=lista(r.ambiguas).length,advertencias=lista(r.advertencias).length;
        if(ambiguas)avisos.push(`${ambiguas} ${ambiguas===1?'caso por':'casos por'} aclarar.`);
        if(advertencias)avisos.push(`${advertencias} ${advertencias===1?'dato por':'datos por'} revisar.`);
        const {detalleAviso:formatearAviso,detalleTitularAmbiguo}=root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1||{};
        const grupos=root.HAIKU_ASISTENTE_LIBRO_PRIORIDAD_V1?.clasificar?.(r,{incluirOrigen:true,formatearAviso})?.grupos;
        const describirCaso=x=>{
            const conocido=porOrigen.get(x.origen);
            if(conocido&&x.origen?.alertaOcupacion)return conocido;
            if(conocido)return x.tipo==='modificada'&&lista(x.origen.cambios).length
                ? {...conocido,detalles:x.origen.cambios.map(detalleCambio)}:conocido;
            const titular=detalleTitularAmbiguo?.(x.origen);
            if(titular)return titular;
            const reservas=[...new Set(lista(x.segmentos).filter(s=>s.titular||s.cabana!=null)
                .map(s=>`${breve(s.titular||'Nombre no indicado',60)} · CAB ${s.cabana??'—'}`))];
            const motivo=x.detalleAviso||(formatearAviso&&x.origen?.motivo?formatearAviso(x.origen.motivo):'No pude identificar con certeza a qué reserva corresponde.');
            return {titulo:x.tipo==='ambigua'?'Reserva por aclarar':x.tipo==='cobertura'?'Lectura incompleta':'Dato por revisar',
                reserva:[x.versionAviso,...reservas].filter(Boolean).join(' · '),
                detalles:[{etiqueta:'Motivo',texto:notaBreve(motivo,600)}]};
        };
        const prioridades=grupos?[['hoy','Hoy'],['manana','Mañana'],['proximos','Próximos'],['informativos','Info']]
            .map(([clave,nombre])=>({clave,nombre,total:lista(grupos[clave]).length,casos:lista(grupos[clave]).map(describirCaso)})):[];
        const advertenciasClasificadas=new Map(Object.values(grupos||{}).flat().filter(x=>x.tipo==='advertencia').map(x=>[x.origen,x]));
        const datosPorRevisar=lista(r.advertencias).map(origen=>describirCaso(advertenciasClasificadas.get(origen)||{
            tipo:'advertencia',origen,detalleAviso:formatearAviso?.(origen),
            versionAviso:origen?.version==='anterior'?'Versión anterior':origen?.version==='actual'?'Versión actual':null
        }));
        const sinCambios=r.pendientesResueltos?'Sin cambios pendientes':'Sin cambios entre copias';
        return {titulo:casos.length>1?`${casos.length} cambios en el Libro`:casos.length?'':avisos.length?'Actualización por revisar':sinCambios,
            casos:casos.slice(0,3),restantes:Math.max(0,casos.length-3),avisos,prioridades,datosPorRevisar,operativos:avisosOperativos(r,porOrigen),
            detalle:!casos.length&&!avisos.length&&!r.pendientesResueltos?'Esto no compara con Proyecto H.':''};
    }
    function resumir(r) {
        const n=lista(r.nuevas).length,m=lista(r.modificadas).length,b=lista(r.ya_no_aparecen).length,a=lista(r.ambiguas).length;
        const c=lista(r.cancelaciones_confirmadas).length;
        const abonos=lista(r.abonos).filter(a=>!a.nueva).length;
        const total=n+m+b+c+abonos, avisos=lista(r.advertencias).length;
        let texto, revision=a>0 || avisos>0 || r.pendientesSinVerificar===true;
        if (lista(r.abonos).some(x => !x.estado)) revision=true;
        if (['parcial','no_comparable'].includes(r.estado)) {
            texto='Comparé la actualización, pero una parte requiere revisión.'; revision=true;
        } else if (!['ok','sin_cambios'].includes(r.estado)) {
            return {texto:'No pude completar el informe de esta actualización. Puedes solicitarlo en Haku.',revision:true};
        } else if (!total && a) texto=`La actualización contiene ${a} ${a===1?'caso que requiere':'casos que requieren'} revisión.`;
        else if (!total) texto=r.pendientesResueltos?'No quedan cambios por incorporar de este aviso.':
            'Las reservas no cambiaron respecto de la copia anterior del Libro. Esto no comprueba si quedan diferencias con Proyecto H; usa Comparar Libro para revisarlas.';
        else if (total===abonos) texto=`Detecté ${abonos} ${abonos===1?'abono':'abonos'} en la actualización del Libro.`;
        else if (total===1 && c===1) texto=`${r.cancelaciones_confirmadas[0].anterior?.titular || 'Una reserva'} aparece en CANCELACIONES del Libro.`;
        else if (total===1 && n===1) {
            const x=r.nuevas[0].actual || {};
            texto=`Se agregó una reserva al Libro: ${x.titular || 'Nombre no indicado'} · CAB ${x.cabana ?? '—'} · Entrada: ${fecha(x.fecha_checkin)} · Salida: ${fecha(x.fecha_checkout)}.`;
        } else if (total===1 && m===1) {
            const x=r.modificadas[0], campos={cabana:'Cabaña',fecha_checkin:'Entrada',fecha_checkout:'Salida',noches:'Noches',adultos:'Adultos',ninos:'Niños',mascotas:'Mascotas'};
            const cambios=lista(x.cambios).filter(c=>Object.hasOwn(campos,c.campo)).slice(0,2).map(c=>{
                const mostrar=v=>c.campo.startsWith('fecha_') ? fecha(v) : typeof v==='number' ? v : /^\d+$/.test(String(v)) ? v : 'Sin dato';
                return `${campos[c.campo]}: antes ${mostrar(c.antes)}, ahora ${mostrar(c.ahora)}`;
            });
            texto=`Cambió una reserva en el Libro: ${x.actual?.titular || 'Nombre no indicado'} · CAB ${x.actual?.cabana ?? '—'}. ${cambios.length?cambios.join(' · '):'Abre el informe para ver qué datos cambiaron.'}`;
        } else texto=`Encontré ${total} ${total===1?'cambio':'cambios'} en el Libro: ${n} reservas agregadas · ${m} con cambios · ${b} ${b===1?'ya no aparece':'ya no aparecen'}${abonos ? ` · ${abonos} ${abonos===1?'abono':'abonos'}` : ''}.`;
        if (total && a) texto+=` ${a} ${a===1?'caso requiere':'casos requieren'} revisión.`;
        if (c) texto+=` ${c} cancelación${c===1?'':'es'} confirmada${c===1?'':'s'} en el Libro; pendiente${c===1?'':'s'} de revisión y confirmación en Proyecto H.`;
        if (avisos) texto+=` Además, hay ${avisos} ${avisos===1?'aviso sobre datos que necesitan':'avisos sobre datos que necesitan'} revisión.`;
        if (root.HAIKU_ASISTENTE_LIBRO_PRIORIDAD_V1) texto+=' '+root.HAIKU_ASISTENTE_LIBRO_PRIORIDAD_V1.resumen(r);
        return {texto,revision,burbuja:describirBurbuja(r)};
    }
    function crearControlador({generacion,obtener,mostrar,limpiar}) {
        let ultima=-1, token=0, temporizador;
        return {
            invalidar(){token++;clearTimeout(temporizador);limpiar();},
            async cargar(detail) {
                const cargaAdmitida = detail?.carga_manual || detail?.carga_automatica;
                if (!cargaAdmitida || !detail.tenia_anterior || !Number.isInteger(detail.generacion) || detail.generacion!==generacion() || detail.generacion<=ultima) return;
                ultima=detail.generacion;
                const turno=++token,g=detail.generacion;
                const vigente=()=>turno===token && generacion()===g;
                const soloCambiosNuevos = detail.carga_automatica && !detail.carga_manual;
                let detectado = false, espera;
                limpiar();
                clearTimeout(temporizador);
                const iniciarEspera = () => {
                    if (espera != null) return;
                    espera=temporizador=setTimeout(()=>{
                        if (vigente()) mostrar({texto:detectado
                            ? 'Detecté cambios en el Libro. El informe está tardando más de lo habitual.'
                            : 'El informe está tardando más de lo habitual. Puedes cerrar el aviso y seguir trabajando.',pendiente:true,revision:true});
                    },30_000);
                };
                if (!soloCambiosNuevos) {
                    mostrar({texto:'Revisando la actualización…',pendiente:true});
                    iniciarEspera();
                }
                try {
                    const resultado=await obtener(() => {
                        if (!vigente() || detectado) return;
                        detectado = true;
                        mostrar({texto:'Detecté cambios en el Libro. Comprobando qué falta incorporar…',pendiente:true,soloCambiosNuevos});
                        iniciarEspera();
                    },{soloCambiosNuevos});
                    if (!vigente()) return;
                    if (!resultado || resultado.estado==='sin_linea_base') {limpiar();return;}
                    mostrar({...resumir(resultado),resultado,soloCambiosNuevos});
                } catch (_) {
                    if (vigente()) mostrar({texto:'No pude completar el informe de esta actualización. Puedes solicitarlo en Haku.',revision:true});
                } finally {
                    clearTimeout(espera);
                }
            }
        };
    }
    const formatoHoraAviso=new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',year:'numeric',month:'2-digit',
        day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
    const formatoListaAviso=new Intl.ListFormat('es-CL');
    function horaAviso(valor,etiqueta='Detectado por Haku') {
        // Formatea el instante aportado, sin sustituir una fecha ausente por la hora actual.
        if(typeof valor!=='string' || !Number.isFinite(Date.parse(valor)))return null;
        const instante=new Date(valor),ahora=new Date();
        const partes=fecha=>Object.fromEntries(formatoHoraAviso.formatToParts(fecha).map(p=>[p.type,p.value]));
        const d=partes(instante),hoy=partes(ahora),hora=`${d.hour}:${d.minute}`;
        const mismoDia=['year','month','day'].every(k=>d[k]===hoy[k]);
        const fecha=`${d.day}/${d.month}${d.year===hoy.year?'':'/'+d.year}`;
        return {iso:instante.toISOString(),texto:mismoDia?hora:`${fecha} · ${hora}`,
            descripcion:`${etiqueta} el ${d.day}/${d.month}/${d.year} a las ${hora} (hora de Chile)`};
    }
    const frasesPendientes=motivos=>lista(motivos).flatMap(x=>String(x??'').split(' · ')).map(x=>x.trim()).filter(Boolean);
    const camposServicio=[
        ['Fecha del servicio','la fecha','Falta la fecha',/^Falta (?:una fecha inequívoca del servicio|la fecha del (?:masaje|servicio)|indicar el día)\b/],
        ['Horario','la hora','Falta el horario',/^Falta (?:horario del masaje|un horario inequívoco del servicio|indicar la hora)\b/],
        ['Duración','la duración','Falta la duración',/^Falta (?:la )?duración del masaje\b/]
    ];
    function razonesPendiente(motivos,servicio) {
        const frases=frasesPendientes(motivos), datos=new Set(), otros=new Set();
        for(const frase of frases){
            const campo=servicio&&camposServicio.find(x=>x[3].test(frase));
            if(campo)datos.add(campo);
            else if(frase!=='Falta fecha u hora para comprobar el servicio existente sin adivinar.'||!servicio)
                otros.add(notaBreve(frase,220));
        }
        const faltaFechaOHora=frases.includes('Falta fecha u hora para comprobar el servicio existente sin adivinar.');
        if(servicio&&faltaFechaOHora&&!datos.has(camposServicio[0])&&!datos.has(camposServicio[1])){
            if(servicio.fecha&&!servicio.hora)datos.add(camposServicio[1]);
            else if(servicio.hora&&!servicio.fecha)datos.add(camposServicio[0]);
            else otros.add('Confirma la fecha y el horario del servicio.');
        }
        return {datos:camposServicio.filter(c=>datos.has(c)),otros:[...otros]};
    }
    function motivoCortoPendiente({datos,otros}) {
        if(datos.length>1)return `Faltan ${datos.length} datos`;
        if(datos.length)return datos[0][2];
        const motivo=otros[0];
        if(/^No hay una equivalencia segura/.test(motivo))return 'Confirma el tipo';
        if(/(?:cortesía para Late Check-out|cortesía.+salida tardía)/i.test(motivo))return 'Confirma la cortesía';
        if(/contradictoria.+fecha/i.test(motivo))return 'Revisa la fecha';
        if(/^Elige cómo tratar esta reserva/.test(motivo))return 'Elige cómo incorporarla';
        if(/(?:asociar de forma|a qué reserva corresponde)/i.test(motivo))return 'Confirma la asociación';
        return breve(motivo,38).replace(/\.$/,'');
    }
    function casoPendiente(p) {
        const legado=String(p.reserva||'').match(/^(.*) · CAB (.+)$/);
        const esServicio=p.tipo==='servicio';
        const servicios=lista(p.servicios);
        const vistos=new Set(), bloques=[];
        for(const s of servicios){
            const nombre=notaBreve(s.nombre,60)||'Servicio';
            const titulo=[nombre,s.fecha?fechaCorta(s.fecha):'',lista(s.turnos).join(' y ')||String(s.hora||'').slice(0,5)].filter(Boolean).join(' · ');
            const {datos,otros}=razonesPendiente(s.motivos,s);
            const texto=notaBreve(s.texto,140);
            const clave=JSON.stringify([titulo,datos.map(d=>d[0]),otros,texto]);
            if(vistos.has(clave))continue;
            vistos.add(clave);
            bloques.push({titulo,nombre,datos,otros:datos.length||otros.length?otros:['Revisa los datos del servicio.'],texto});
        }
        const causasDeServicios=new Set(servicios.flatMap(s=>frasesPendientes(s.motivos)).map(normalizar));
        const motivoGeneral=frasesPendientes(p.motivos).filter(x=>!causasDeServicios.has(normalizar(x)));
        const general=razonesPendiente(motivoGeneral,esServicio?{}:null);
        const datos=general.datos.filter(campo=>!bloques.some(b=>b.datos.includes(campo)));
        const otros=general.otros;
        const nombreGeneral=esServicio?nombreServicio({concepto:p.concepto}):p.tipo==='nota'?'Nota':'Reserva';
        if(datos.length||otros.length||!bloques.length){
            bloques.push({titulo:bloques.length?'Otros datos por revisar':nombreGeneral,nombre:nombreGeneral,datos,
                otros:datos.length||otros.length?otros:[esServicio?'Revisa los datos del servicio.':'Revisa a qué reserva corresponde.']});
        }
        const principal=bloques[0];
        const fechaIngreso=/^\d{4}-\d{2}-\d{2}$/.test(p.fechaIngreso||'')?p.fechaIngreso:null;
        const origen=[p.origen?.hoja,p.origen?.celda].filter(Boolean).map(v=>notaBreve(v,24)).join(', ');
        return {titular:notaBreve(p.titular||legado?.[1]||p.reserva,100)||'Reserva',
            cabana:`CAB ${p.cabana??legado?.[2]??'—'}`,fechaIngreso,detectadoEn:p.detectadoEn,
            origen,resumen:p.extension?`Extensión · ${p.extension.nochesAntes} → ${p.extension.nochesLibro} noches`
                :`${principal.nombre} · ${motivoCortoPendiente(principal)}`,bloques};
    }
    function agruparMovimientos(movimientos, vistaPrevia) {
        const grupos=new Map();
        for(const fila of movimientos){
            const clave=fila.reservaId || (vistaPrevia&&fila.cabana&&fila.fechaIngreso
                ? JSON.stringify([fila.titular,fila.cabana,fila.fechaIngreso,fila.fechaSalida]) : Symbol());
            if(!grupos.has(clave))grupos.set(clave,[]);
            grupos.get(clave).push(fila);
        }
        return [...grupos.values()];
    }
    function medirDetalleListo(boton,aviso) {
        if(!root.matchMedia?.('(min-width: 720px) and (hover: hover) and (pointer: fine)').matches)return null;
        const margen=8, separacion=5, anchoMinimo=264;
        const caja=aviso.getBoundingClientRect();
        const izquierda=caja.left-margen-separacion, derecha=root.innerWidth-caja.right-margen-separacion;
        const alCostadoIzquierdo=izquierda>=anchoMinimo;
        const ancho=Math.min(356,alCostadoIzquierdo?izquierda:derecha);
        if(ancho<anchoMinimo)return null;
        return {ancho,margen,izquierda:alCostadoIzquierdo?caja.left-ancho-separacion:caja.right+separacion,
            arriba:boton.getBoundingClientRect().top};
    }
    function posicionarDetalleListo(panel,{ancho,margen,izquierda,arriba}) {
        panel.classList.add('haku-libro-auto__detalle-listo--flotante');
        panel.style.width=`${ancho}px`;
        panel.style.left=`${izquierda}px`;
        panel.style.insetBlock=`${margen}px`;
        panel.style.setProperty('--haku-detalle-arriba',`${Math.max(0,arriba-margen)}px`);
    }
    function crearVistaPendientes({toast,aviso,cuerpoAviso,contenedor,pendientes,generadoEn,nodo,id,botonInforme,cerrar,revisar,abrirPendientes,posicionar}) {
        const total=pendientes.length;
        const fechaAviso=Date.parse(generadoEn);
        const anteriores=pendientes.filter(p=>Date.parse(p.detectadoEn)<fechaAviso).length;
        const historial=anteriores?`${anteriores} de revisiones anteriores`:'';
        const icono=(padre,nombre)=>nodo(padre,'span',`haku-libro-casos__icono haku-libro-casos__icono--${nombre}`).setAttribute('aria-hidden','true');
        const boton=(padre,clase,texto)=>{const el=nodo(padre,'button',clase,texto);el.type='button';return el;};
        const abrir=boton(contenedor,'haku-libro-casos__abrir');
        icono(abrir,'pendiente');
        nodo(abrir,'strong','haku-libro-casos__enlace-titulo','Pendientes de ingreso');
        nodo(abrir,'span','haku-libro-auto__cantidad',String(total)).setAttribute('aria-hidden','true');
        icono(abrir,'siguiente');
        abrir.setAttribute('aria-label',`${total} ${total===1?'pendiente':'pendientes'} de ingreso`);
        if(historial)abrir.title=historial;
        abrir.setAttribute('aria-controls',id);
        abrir.setAttribute('aria-expanded','false');

        const panel=nodo(toast,'section','haku-libro-casos');
        panel.hidden=true;panel.id=id;panel.setAttribute('aria-labelledby',id+'-titulo');
        panel.setAttribute('aria-live','off');
        let vista;
        toast.classList.add('haku-libro-auto--con-pendientes');
        abrir.addEventListener('click',()=>{
            if(!abrirPendientes())return;
            vista??=montarVistaPendientes({panel,toast,aviso,cuerpoAviso,pendientes,historial,nodo,botonInforme,cerrar,revisar,posicionar,abrir,icono,boton});
            vista.abrir();
        });
        return {adaptar:()=>vista?.adaptar(),retirar(){
            abrir.remove();panel.remove();toast.classList.remove('haku-libro-auto--con-pendientes');
        }};
    }
    function montarVistaPendientes({panel,toast,aviso,cuerpoAviso,pendientes,historial,nodo,botonInforme,cerrar,revisar,posicionar,abrir,icono,boton}) {
        const id=panel.id;
        const deServicios=pendientes.filter(p=>p.tipo==='servicio').length;
        const deNotas=pendientes.filter(p=>p.tipo==='nota').length;
        const deReservas=pendientes.length-deServicios-deNotas;
        const recuento=[deServicios&&`${deServicios} de servicios`,deReservas&&`${deReservas} de reservas`,deNotas&&`${deNotas} de notas`,historial].filter(Boolean).join(' · ');
        const contenido=root.document.createDocumentFragment();
        const cabecera=nodo(contenido,'header','haku-libro-casos__cabecera');
        const volver=boton(cabecera,'haku-libro-casos__volver');
        volver.setAttribute('aria-label','Volver al aviso');icono(volver,'volver');
        const encabezado=nodo(cabecera,'div','haku-libro-casos__encabezado');
        const titulo=nodo(encabezado,'h2','','Pendientes de ingreso');titulo.id=id+'-titulo';
        nodo(titulo,'span','haku-libro-casos__total',String(pendientes.length));
        nodo(encabezado,'p','haku-libro-casos__meta',recuento);
        const salir=boton(cabecera,'haku-libro-casos__cerrar');
        salir.setAttribute('aria-label','Cerrar burbuja');icono(salir,'cerrar');
        salir.addEventListener('click',cerrar);

        const cuerpo=nodo(contenido,'div','haku-libro-casos__cuerpo');
        const listaCasos=nodo(cuerpo,'div','haku-libro-casos__lista');
        const detalle=nodo(cuerpo,'section','haku-libro-casos__detalle');
        detalle.id=id+'-detalle';
        const pie=nodo(contenido,'footer','haku-libro-casos__pie');
        botonInforme(pie).className='haku-libro-casos__informe';
        if(revisar){
            const completar=boton(pie,'haku-libro-casos__completar','Completar pendientes');
            completar.addEventListener('click',revisar);
        }
        let indice=-1, desplazamiento=0;
        const movil=()=>root.matchMedia?.('(max-width: 719px), (pointer: coarse)').matches===true;
        const filas=pendientes.map((pendiente,i)=>{
            const caso=casoPendiente(pendiente);
            const fila=nodo(listaCasos,'div','haku-libro-casos__caso');
            const control=boton(fila,'haku-libro-casos__fila');
            const texto=nodo(control,'span','haku-libro-casos__rotulo');
            nodo(texto,'strong','',caso.titular);
            nodo(texto,'span','haku-libro-casos__meta',`${caso.cabana} · ${caso.resumen}`);
            icono(control,'desplegar');
            control.setAttribute('aria-controls',detalle.id);
            control.setAttribute('aria-expanded','false');
            control.addEventListener('click',()=>{
                const esMovil=movil();
                seleccionar(esMovil&&indice===i?-1:i);
                if(esMovil&&indice>=0){
                    const area=listaCasos.getBoundingClientRect();
                    const fila=control.getBoundingClientRect();
                    const exceso=fila.top<area.top?fila.top-area.top:
                        Math.min(Math.max(0,detalle.getBoundingClientRect().bottom-area.bottom),fila.top-area.top);
                    if(exceso)listaCasos.scrollTop+=exceso;
                }
            });
            return {fila,control,caso};
        });
        function ubicarDetalle() {
            const destino=movil()&&indice>=0?filas[indice].fila:cuerpo;
            if(detalle.parentElement!==destino)destino.appendChild(detalle);
        }
        function seleccionar(i) {
            if(i===indice)return;
            filas[indice]?.control.setAttribute('aria-expanded','false');
            indice=i;
            filas[indice]?.control.setAttribute('aria-expanded','true');
            ubicarDetalle();
            if(i<0){
                detalle.hidden=true;
                detalle.replaceChildren();
                return;
            }
            const c=filas[i].caso;
            const cambiosLibro=pendientes[i].cambiosLibro;
            const simple=c.bloques.length===1&&c.bloques[0].titulo===c.bloques[0].nombre;
            detalle.className='haku-libro-casos__detalle'+(simple?' haku-libro-casos__detalle--simple':'');
            const contenido=root.document.createDocumentFragment();
            const reserva=nodo(contenido,'div','haku-libro-casos__reserva');
            nodo(reserva,'h3','haku-libro-casos__titular',c.titular);
            const info=nodo(reserva,'div','haku-libro-casos__identidad');
            nodo(info,'strong','haku-libro-casos__cabana',c.cabana);
            if(c.fechaIngreso){
                const ingreso=nodo(info,'time','',`IN ${fecha(c.fechaIngreso).replaceAll('-','/')}`);
                ingreso.setAttribute('datetime',c.fechaIngreso);
            }
            const deteccion=horaAviso(c.detectadoEn);
            if(deteccion){
                const hora=nodo(info,'time','haku-libro-auto__hora',deteccion.texto);
                hora.setAttribute('datetime',deteccion.iso);hora.title=deteccion.descripcion;
                hora.setAttribute('aria-label',deteccion.descripcion);
            }
            const extension=pendientes[i].extension;
            if(extension){
                const cambio=nodo(contenido,'div','haku-libro-casos__grupo');
                nodo(cambio,'h4','haku-libro-casos__servicio',`Extensión en el Libro · ${extension.nochesLibro} noches`);
                nodo(cambio,'p','haku-libro-casos__motivo',`Salida ${cambioFecha(extension.salidaAntes,extension.salidaLibro)}`);
            }
            for(const bloque of cambiosLibro?.length?[]:c.bloques){
                const grupo=nodo(contenido,'div','haku-libro-casos__grupo');
                nodo(grupo,'h4','haku-libro-casos__servicio',bloque.titulo);
                if(bloque.datos.length){
                    nodo(grupo,'p','haku-libro-casos__meta haku-libro-casos__datos-titulo','Datos por confirmar');
                    const datos=nodo(grupo,'ul','haku-libro-casos__datos');
                    for(const campo of bloque.datos)nodo(datos,'li','',campo[0]);
                    const faltantes=formatoListaAviso.format(bloque.datos.map(campo=>campo[1]));
                    nodo(grupo,'p','haku-libro-casos__datos-movil',`Confirma ${faltantes}.`);
                }
                for(const motivo of bloque.otros)nodo(grupo,'p','haku-libro-casos__motivo',motivo);
            }
            const fuentes=[...new Set(c.bloques.map(b=>b.texto).filter(Boolean))];
            if(!cambiosLibro?.length&&(fuentes.length||c.origen)){
                const fuente=nodo(contenido,'div','haku-libro-casos__fuente');
                nodo(fuente,'span','haku-libro-casos__meta',`En el Libro${c.origen?' · '+c.origen:''}`);
                for(const texto of fuentes)nodo(fuente,'p','',`«${texto}»`);
            }
            detalle.replaceChildren(contenido);
            root.HAIKU_LIBRO_CONSULTAS?.renderizarCambiosLibro?.(detalle,cambiosLibro,{compacto:true});
            detalle.hidden=false;
            detalle.scrollTop=0;
        }
        const adaptar=()=>{
            if(panel.hidden)return;
            if(!movil()&&indice<0)seleccionar(0);
            else ubicarDetalle();
        };
        function cambiarVista(abierta) {
            if(abierta)desplazamiento=cuerpoAviso.scrollTop;
            panel.hidden=!abierta;aviso.hidden=abierta;
            abrir.setAttribute('aria-expanded',String(abierta));
            toast.classList.toggle('haku-libro-auto--casos-abiertos',abierta);
            posicionar();
            if(!abierta)cuerpoAviso.scrollTop=desplazamiento;
            (abierta?volver:abrir).focus?.({preventScroll:true});
        }
        volver.addEventListener('click',()=>cambiarVista(false));
        panel.addEventListener('keydown',e=>{if(e.key==='Escape'){e.preventDefault();cambiarVista(false);}});
        detalle.hidden=true;
        panel.appendChild(contenido);
        return {adaptar,abrir:()=>cambiarVista(true)};
    }
    // La consulta y la notificación se dibujan con mostrar(). El contenido
    // informativo puede incluir más casos que el lote autorizado para guardar.
    function avisoDeLectura({estado,datos,copiaObsoleta}) {
        const mensaje=(texto,fuentePDF='')=>({consulta:true,texto,fuentePDF,firma:JSON.stringify([texto,fuentePDF])});
        if(root.navigator?.onLine===false)return mensaje('Sin conexión. Vuelve a comprobar cuando tengas internet.');
        if(estado==='sinLibro')return mensaje('No hay un Libro cargado en este equipo. Abre el Libro de reservas para consultarlo.');
        if(estado!=='listo')return mensaje(copiaObsoleta?'La copia del Libro cambió. Recarga la página para ver los pendientes.':
            'No pudimos comprobar los pendientes del Libro.');
        const {listos,revisar,sincronizacion:sync}=datos;
        const fuentePDF=typeof datos.fuentePDF==='string'?datos.fuentePDF.trim():'';
        const parcial=datos.incompleto||sync&&(sync.estado!=='cuenta'||sync.sinCoincidencia>0);
        let advertencia='';
        if(sync?.estado==='local')advertencia='Solo se revisó este equipo. Falta sincronizar con tu cuenta.';
        else if(sync?.sinCoincidencia>0){
            const cantidad=sync.sinCoincidencia===1?'1 ficha':sync.sinCoincidencia+' fichas';
            advertencia='Revisión parcial. No pude identificar '+cantidad+' en esta copia del Libro. Actualiza el Libro y vuelve a comprobar.';
        }else if(parcial)advertencia='Revisión parcial. Quedan cambios por comprobar.';
        // También al reutilizar una lectura reciente, consultar el permiso
        // actual. La selección ya contiene los estados que se pudieron verificar.
        const cotejo=root.HAIKU_CLOUDBEDS_COTEJO_V1;
        const cambiosPDF=cotejo?.novedadesPDF?.(datos.incluyeEstadoPDF,datos.motivoEstadoPDF);
        const novedadesPDF=cotejo?.resumenPDF?.(cambiosPDF);
        // Una misma visita puede tener el ingreso en el lote y el servicio
        // en revisión. Aclararlo en esa fila sin añadir otra tarea ni botón.
        const ingresos=new Map();
        if(novedadesPDF&&!cambiosPDF?.remoto&&cambiosPDF?.cambios?.length===novedadesPDF.filas.length){
            for(const [i,c] of cambiosPDF.cambios.entries()){
                if(c.estado!=='hospedada'||c.estadoAnterior!=='confirmada'||c.cabanas?.length!==1||!c.titular)continue;
                const casos=revisar.filter(r=>r.entrada===c.entrada&&Number(r.cabana)===c.cabanas[0]&&
                    normalizar(r.titular)===normalizar(c.titular));
                const motivo=novedadesPDF.filas[i].motivo;
                if(casos.length===1&&motivo)ingresos.set(casos[0],motivo);
            }
        }
        if(!listos.length&&!revisar.length){
            const vacio=mensaje(advertencia||'Sin pendientes en la copia revisada.',fuentePDF);
            return {...vacio,novedadesPDF,firma:JSON.stringify([vacio.firma,novedadesPDF])};
        }
        // Conservar la identidad del resultado, su alcance y su validación
        // de cuenta, versión y contenido. Las revisiones nunca entran al lote.
        const resultado=listos.length?datos.seleccionar(listos.map(f=>f.clave)):null;
        if(listos.length&&!resultado)return mensaje('Los cambios ya no coinciden. Vuelve a comprobar el Libro.');
        const visual=datos.vistaBurbuja?.()||resultado;
        const burbuja=visual?describirBurbuja(visual):null;
        const firma=JSON.stringify([visual?.libro_actual?.generacion,visual?.hoy,resultado?.incorporacion,revisar,advertencia,burbuja,fuentePDF,novedadesPDF,
            listos.map(x=>typeof x.deshacerFichaActual==='function')],
            (clave,valor)=>clave==='detectadoEn'?undefined:['verReserva','usarFichaActual'].includes(clave)?typeof valor==='function':valor);
        return {consulta:true,burbuja,resultado,datos,firma,advertencia,fuentePDF,novedadesPDF,ingresos};
    }
    let previsualizarMemoria,abrirBurbuja,recibirLectura;
    function instalar() {
        let toast, estadoConsulta, acciones=[],avisoProtegido=false,avisoDiferido,numeroAviso=0,adaptarPendientes,cerrarVistaLista;
        const consultando = () => root.HAIKU_ASISTENTE?.procesando?.() === true || root.HAIKU_LIBRO_CONSULTAS?.procesando?.() === true || root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1?.procesando?.() === true;
        const consultaVisible = () => consultando() || Boolean(root.document.querySelector?.('#haiku-asistente-mensajes [data-haiku-libro-respuesta="1"], #haiku-asistente-mensajes .haiku-asistente-preview, #haiku-asistente-mensajes .haku-guia-operativa')) || Boolean(root.document.getElementById('haiku-asistente-texto')?.value?.trim());
        root.document.getElementById('haiku-asistente-texto')?.addEventListener('input',()=>{
            for (const boton of acciones) if (!boton.informeAnterior&&!boton.incorporacionBloqueada) boton.disabled=consultando();
            if (estadoConsulta && !consultando()) estadoConsulta.textContent='Tu consulta y revisión se conservan.';
        });
        function posicionarAviso() {
            if(!toast?.style)return;
            cerrarVistaLista?.();
            const panel=root.document.getElementById('haiku-asistente-panel') || root.document.querySelector?.('.haiku-asistente-panel');
            const caja=panel?.hidden===false ? panel.getBoundingClientRect?.() : null;
            const ancho=root.innerWidth || root.document.documentElement?.clientWidth || 0;
            const alto=root.innerHeight || root.document.documentElement?.clientHeight || 0;
            const anchoAviso=caja?.width>0&&ancho>0?toast.offsetWidth:0;
            toast.style.removeProperty('right');toast.style.removeProperty('left');
            toast.style.removeProperty('bottom');toast.style.removeProperty('max-height');
            if(caja && caja.width>0 && ancho>0) {
                const margen=12;
                if(caja.left>=anchoAviso+2*margen) {
                    toast.style.right=`${ancho-caja.left+margen}px`;
                    toast.style.bottom=`${Math.max(margen,alto-caja.bottom)}px`;
                    toast.dataset.juntoHaku='1';
                } else {
                    // Pantallas estrechas: aviso compacto sobre el panel, siempre
                    // cerrable y sin cambiar el tamaño ni el scroll de la consulta.
                    const abajo=Math.max(margen,alto-caja.bottom);
                    toast.style.right=`${margen}px`;toast.style.bottom=`${abajo}px`;
                    const abierto=toast.classList?.contains('haku-libro-auto--casos-abiertos');
                    const altura=abierto?Math.min(alto-abajo-margen,430,Math.max(210,caja.height)):
                        Math.max(140,Math.min(alto*.46,caja.height-24));
                    toast.style.maxHeight=`${altura}px`;
                    toast.dataset.juntoHaku='compacto';
                }
            } else delete toast.dataset.juntoHaku;
            adaptarPendientes?.();
        }
        root.addEventListener('haiku:panel-estado',e=>{
            if(e.detail?.abierto&&recibirLectura&&!avisoProtegido)cerrarAviso();
            else posicionarAviso();
        });
        root.addEventListener('resize',posicionarAviso);
        root.addEventListener('keydown',e=>{
            if(e.key!=='Escape')return;
            if(cerrarVistaLista?.()){e.preventDefault();return;}
            if(recibirLectura&&!avisoProtegido){
                e.preventDefault();
                cerrarAviso();
            }
        },true);
        function limpiar() {
            avisoDiferido=null;
            if(avisoProtegido)return;
            recibirLectura=null;
            cerrarVistaLista?.();cerrarVistaLista=null;
            toast?.remove();toast=null;estadoConsulta=null;adaptarPendientes=null;
            for (const boton of acciones) {
                boton.informeAnterior=true;boton.disabled=true;
                if (!boton.prioridadLocal) boton.textContent=boton.avisoCompacto?'Informe anterior':'Informe de una versión anterior';
                boton.title='Informe de una versión anterior';
            }
            acciones=[];
        }
        function cerrarAviso(){
            const volver=recibirLectura&&toast?.contains?.(root.document.activeElement);
            recibirLectura=null;
            cerrarVistaLista?.();cerrarVistaLista=null;
            avisoProtegido=false;toast?.remove();toast=null;adaptarPendientes=null;
            acciones=acciones.filter(b=>b.isConnected!==false);
            if(volver)root.document.getElementById('haku-bubble-abrir')?.focus({preventScroll:true});
            if(!avisoDiferido)return;
            const siguiente=avisoDiferido;avisoDiferido=null;
            const api=root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1;
            if(!siguiente.resultado||!api?.obtenerResultadoAviso){mostrar(siguiente);return;}
            // El siguiente aviso pudo compararse mientras aún se estaba guardando.
            const generacion=root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion;
            const vigente=()=>!toast&&root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion===generacion;
            const {soloCambiosNuevos}=siguiente;
            void api.obtenerResultadoAviso({soloCambiosNuevos,soloBurbuja:true}).then(resultado=>{
                if(resultado&&vigente())mostrar({...resumir(resultado),resultado,soloCambiosNuevos});
            },()=>{if(vigente())mostrar(siguiente);});
        }
        const puedeConsultar=()=>root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1?.permisoMemoria?.()&&
            typeof root.HAIKU_LIBRO_MEMORIA_V1?.consultar==='function';
        function consultarBurbuja(enfocar){
            const memoria=root.HAIKU_LIBRO_MEMORIA_V1;
            if(!memoria?.consultar)return;
            mostrar({consulta:true,inicial:true,texto:'Consultando el Libro…'});
            const actual=toast;
            if(enfocar)actual.focus({preventScroll:true});
            void memoria.consultar(false,()=>toast===actual&&!avisoProtegido);
        }
        function mostrar(aviso) {
            if(avisoProtegido){avisoDiferido=aviso;return;}
            // La última edición solo decide si hay que avisar. También al
            // salir de un recibo, usar la misma selección validada del círculo.
            if(aviso.resultado?.soloNovedades&&!aviso.resultado.desdeMemoria&&puedeConsultar()){
                consultarBurbuja(false);
                return;
            }
            recibirLectura=null;
            const {texto,revision=false,pendiente=false,burbuja,consulta=false}=aviso;
            let {resultado,datos}=aviso;
            const doc=root.document;
            if (!doc.getElementById('haku-libro-auto-estilo')) {
                const estilo=doc.createElement('style');estilo.id='haku-libro-auto-estilo';
                estilo.textContent='.haku-libro-auto{position:fixed;right:18px;bottom:88px;width:min(340px,calc(100vw - 36px));box-sizing:border-box;z-index:10000;background:var(--cereza-superficie,#fffdfb);color:var(--cereza-texto,#2c2329);border:1px solid var(--cereza-linea,#e7deda);border-radius:16px;padding:14px;box-shadow:0 6px 22px #21151b26;font:13px/1.5 system-ui;overflow-wrap:anywhere;max-height:45vh;overflow:auto}.haku-libro-auto--revision{background:var(--cereza-relieve,#faf6f3);border-color:var(--cereza-linea,#e7deda)}.haku-libro-auto p{margin:7px 0}.haku-libro-auto button{cursor:pointer;background:var(--cereza-superficie,#fffdfb);color:var(--cereza-acento,#78263f);border:1px solid var(--cereza-linea,#e7deda);border-radius:8px;padding:6px 10px;margin:5px 6px 0 0}.haku-libro-auto button:disabled{cursor:default;opacity:.6}';
                doc.head.appendChild(estilo);
            }
            cerrarVistaLista?.();
            toast?.remove();adaptarPendientes=null;toast=doc.createElement('aside');toast.className='haku-libro-auto'+(revision?' haku-libro-auto--revision':'');toast.setAttribute('role','status');toast.setAttribute('aria-live','polite');
            acciones=acciones.filter(b=>b.isConnected!==false);
            const actual=toast;
            if(consulta){
                toast.setAttribute('role','dialog');
                toast.setAttribute('aria-label','Haku · Libro de Reserva');
                toast.tabIndex=-1;
            }
            const nodo=(padre,tag,clase,contenido)=>{const el=doc.createElement(tag);el.className=clase;if(contenido)el.textContent=contenido;padre?.appendChild(el);return el;};
            const api=root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1;
            const incorporacion=resultado?.incorporacion;
            const listos=lista(incorporacion?.listos),pendientesIniciales=lista(incorporacion?.pendientes);
            const automatico=resultado?.soloNovedades&&!resultado.desdeMemoria;
            const novedades=automatico?[...lista(resultado.nuevas),...lista(resultado.modificadas)]:[];
            const alertas=novedades.filter(x=>x.alertaOcupacion||x.alertaSalida||x.alertaCloudbeds||x.alertaMemoria||x.alertaServicio);
            const vistaAviso=nodo(toast,'div','haku-libro-auto__aviso-incorporado');
            const marca=nodo(vistaAviso,'strong','haku-libro-auto__marca',
                consulta||automatico?'Haku · Libro de Reserva':resultado?.desdeMemoria?'Haku · Pendientes del Libro':incorporacion?'Haku · Libro de Reserva':'Haku');
            const cuerpoAviso=nodo(vistaAviso,'div','haku-libro-auto__cuerpo');
            if(consulta&&aviso.fuentePDF){
                const fuente=nodo(cuerpoAviso,'span','haku-libro-auto__aviso haku-libro-auto__fuente-pdf',aviso.fuentePDF);
                fuente.id='haku-fuente-pdf-'+(++numeroAviso);
                toast.setAttribute('aria-describedby',fuente.id);
            }
            if(aviso.novedadesPDF){
                const {titulo,periodo,filas,resumen}=aviso.novedadesPDF;
                const grupo=nodo(cuerpoAviso,'details','haku-libro-auto__desplegable haku-libro-auto__novedades-pdf');
                nodo(grupo,'summary','',titulo+' · '+periodo);
                const contenido=nodo(grupo,'div','haku-libro-auto__filtrado haku-libro-auto__categoria');
                for(const fila of filas){
                    const caso=nodo(contenido,'div','haku-libro-auto__caso');
                    nodo(caso,'strong','',fila.titulo);
                    nodo(caso,'span','',fila.detalle);
                    if(fila.motivo)nodo(caso,'span','haku-libro-auto__aviso',fila.motivo);
                }
                nodo(contenido,'span','haku-libro-auto__aviso',resumen);
                grupo.open=!datos&&filas.length<=3;
            }
            let vistaLista, aperturaDetalle;
            const cancelarAperturaDetalle=boton=>{
                if(!aperturaDetalle||(boton&&aperturaDetalle.boton!==boton))return false;
                root.clearTimeout(aperturaDetalle.timer);
                aperturaDetalle=null;
                return true;
            };
            const cerrarDetalleListo=()=>{
                if(!vistaLista)return;
                if(vistaLista.retraso)root.clearTimeout(vistaLista.retraso);
                vistaLista.boton.setAttribute('aria-expanded','false');
                vistaLista.panel.hidden=true;
                vistaLista.panel.classList.remove('haku-libro-auto__detalle-listo--flotante');
                vistaLista.panel.removeAttribute('style');
                vistaLista=null;
                return true;
            };
            cerrarVistaLista=()=>{
                const cancelado=cancelarAperturaDetalle();
                return cerrarDetalleListo()||cancelado;
            };
            cuerpoAviso.addEventListener('scroll',()=>{
                cancelarAperturaDetalle();
                if(vistaLista?.flotante)cerrarDetalleListo();
            },{passive:true});
            let guardando=false,finalizado=false,estadoGuardado,vistaPendientes,avisoSiguiente,comprobando=false;
            const botonesIncorporar=[],actualizarSalidas=[];
            let botonComprobar,informeBurbuja;
            const memoria=root.HAIKU_LIBRO_MEMORIA_V1;
            if(consulta&&memoria?.consultar){
                const comprobar=nodo(marca,'button','haku-libro-auto__comprobar','Volver a comprobar');
                comprobar.type='button';
                comprobar.setAttribute('aria-label','Volver a comprobar');
                comprobar.title='Comparar todos los pendientes de la copia del Libro con Proyecto H';
                const ocupar=valor=>{
                    comprobando=valor;
                    comprobar.disabled=valor;
                    comprobar.setAttribute('aria-busy',String(valor));
                    for(const actualizar of actualizarSalidas)actualizar();
                    for(const boton of [informeBurbuja,...botonesIncorporar]){
                        if(!boton)continue;
                        boton.incorporacionBloqueada=valor;
                        boton.disabled=valor||consultando();
                    }
                };
                const vigente=()=>toast===actual&&!avisoProtegido;
                recibirLectura=lectura=>{
                    if(!vigente())return;
                    if(lectura.estado==='revisando'){ocupar(true);return;}
                    const nuevo=avisoDeLectura(lectura);
                    // Mantener el desplegable, el desplazamiento y el foco si
                    // solo cambió la lectura, renovando el lote que se validará.
                    if(aviso.firma===nuevo.firma){
                        resultado=nuevo.resultado;
                        datos=nuevo.datos;
                        ocupar(false);
                        return;
                    }
                    const enfocar=actual.contains(doc.activeElement);
                    mostrar(nuevo);
                    if(enfocar)toast?.focus({preventScroll:true});
                };
                comprobar.addEventListener('click',()=>{
                    if(comprobando||!vigente())return;
                    ocupar(true);
                    void memoria.consultar(true,vigente);
                });
                if(aviso.inicial)ocupar(true);
                botonComprobar=comprobar;
            }
            const mostrarCaso=(padre,caso)=>{
                const bloque=nodo(padre,'section','haku-libro-auto__caso');
                const cabecera=nodo(bloque,'div','haku-libro-auto__cabecera');
                nodo(cabecera,'strong','haku-libro-auto__titulo',caso.titulo);
                const ingreso=/^\d{4}-\d{2}-\d{2}$/.test(caso.fechaIngreso||'')?caso.fechaIngreso:null;
                const deteccion=horaAviso(caso.detectadoEn);
                const fechas=ingreso||deteccion?nodo(cabecera,'span','haku-libro-auto__fechas'):null;
                if(ingreso){
                    const visible=fecha(ingreso).replaceAll('-','/');
                    const entrada=nodo(fechas,'time','haku-libro-auto__ingreso',`IN: ${visible}`);
                    entrada.setAttribute('datetime',ingreso);
                    entrada.setAttribute('aria-label',`Fecha de ingreso ${visible}`);
                }
                if(deteccion){
                    const hora=nodo(fechas,'time','haku-libro-auto__hora',deteccion.texto);
                    hora.setAttribute('datetime',deteccion.iso);
                    hora.setAttribute('title',deteccion.descripcion);
                    hora.setAttribute('aria-label',deteccion.descripcion);
                }
                if(caso.reserva)nodo(bloque,'p','haku-libro-auto__reserva',caso.reserva);
                const detalles=nodo(bloque,'dl','haku-libro-auto__detalles');
                for(const d of caso.detalles){nodo(detalles,'dt','',d.etiqueta);nodo(detalles,'dd','',d.texto);}
                if(caso.motivoBurbuja)nodo(bloque,'p','haku-libro-auto__aviso',caso.motivoBurbuja);
            };
            function mostrarDetalleListo(panel,grupo) {
                const linea=(padre,etiqueta,propuesto,anterior)=>{
                    const fila=nodo(padre,'div','haku-libro-auto__detalle-campo');
                    nodo(fila,'dt','',etiqueta);
                    const dato=(clase,rotulo,valor)=>{
                        const celda=nodo(fila,'dd',clase);
                        if(rotulo)nodo(celda,'span','haku-libro-auto__detalle-etiqueta',rotulo);
                        nodo(celda,'span','haku-libro-auto__detalle-valor',valor);
                    };
                    if(anterior!==undefined)dato('haku-libro-auto__antes','Antes',anterior);
                    dato('haku-libro-auto__propuesto',anterior!==undefined?'Se guardará':'',propuesto);
                };
                const notas=(padre,etiqueta,textos,clase)=>{
                    if(!textos.length)return;
                    const fila=nodo(padre,'div','haku-libro-auto__detalle-notas '+clase);
                    nodo(fila,'strong','',etiqueta);
                    const items=nodo(fila,'ul','');
                    for(const texto of new Set(textos.map(ocultarDatosAviso).filter(Boolean)))nodo(items,'li','',texto);
                };
                for(const x of grupo){
                    const vista=x.vista;
                    if(!vista)continue;
                    const seccion=nodo(panel,'div','haku-libro-auto__detalle-operacion');
                    nodo(seccion,'strong','haku-libro-auto__detalle-titulo',vista.accion);
                    const campos=lista(vista.campos);
                    if(campos.length){
                        const compara=campos.some(c=>c.anterior!==undefined);
                        if(compara){
                            const cabecera=nodo(seccion,'div','haku-libro-auto__detalle-campo haku-libro-auto__detalle-columnas');
                            cabecera.setAttribute('aria-hidden','true');
                            nodo(cabecera,'span','','Campo');
                            nodo(cabecera,'span','haku-libro-auto__antes','Antes');
                            nodo(cabecera,'span','haku-libro-auto__propuesto','Se guardará');
                        }
                        const cambios=nodo(seccion,'dl','haku-libro-auto__detalle-campos');
                        for(const c of campos)linea(cambios,c.etiqueta,notaBreve(c.propuesto,110),compara?notaBreve(c.anterior??'—',110):undefined);
                    }
                    const retiradas=lista(vista.notasReserva?.retiradas), añadidas=lista(vista.notasReserva?.añadidas);
                    notas(seccion,'Notas que se retirarán',retiradas,'haku-libro-auto__antes');
                    notas(seccion,'Notas que se añadirán',[...añadidas,...lista(vista.notas)],'haku-libro-auto__propuesto');
                    const servicios=lista(vista.servicios);
                    if(servicios.length){
                        nodo(seccion,'strong','','Servicios que se añadirán');
                        const items=nodo(seccion,'ul','haku-libro-auto__detalle-servicios haku-libro-auto__propuesto');
                        for(const servicio of servicios){
                            const cuando=[servicio.fecha&&fechaCorta(servicio.fecha),servicio.hora,servicio.cortesia&&'Cortesía'].filter(Boolean);
                            const cantidad=Number(servicio.cantidad)>1?`${servicio.cantidad} × `:'';
                            nodo(items,'li','',notaBreve([cantidad+servicio.nombre,...cuando].join(' · '),110));
                        }
                    }
                    if(vista.revisarServiciosAlta)nodo(seccion,'p','haku-libro-auto__aviso','Los servicios y notas asociados se comprobarán al incorporar.');
                    if(!campos.length&&!añadidas.length&&!retiradas.length&&!lista(vista.notas).length&&!servicios.length)
                        nodo(seccion,'p','haku-libro-auto__aviso','Abre «Ver informe» para revisar el detalle.');
                }
            }
            function adjuntarDetalleListo(fila,grupo,reserva) {
                const boton=nodo(fila,'button','haku-libro-auto__ver-detalle');
                boton.type='button';
                boton.setAttribute('aria-label',`Ver cambios de ${reserva}`);
                const panel=nodo(fila,'div','haku-libro-auto__detalle-listo');
                panel.id='haku-aviso-detalle-'+(++numeroAviso);
                panel.hidden=true;
                boton.setAttribute('aria-controls',panel.id);
                boton.setAttribute('aria-expanded','false');
                panel.setAttribute('role','region');
                panel.setAttribute('aria-label',`Cambios de ${reserva}`);
                const cabecera=nodo(boton,'span','haku-libro-auto__detalle-rotulo');
                nodo(cabecera,'strong','',reserva);
                const resumen=[...new Set(grupo.flatMap(x=>lista(x.resumen)))];
                nodo(cabecera,'small','',notaBreve(resumen.join(' · '),110));
                const abrir=origen=>{
                    cancelarAperturaDetalle();
                    if(vistaLista?.boton===boton){
                        if(vistaLista.retraso)root.clearTimeout(vistaLista.retraso);
                        return;
                    }
                    // Una vista integrada sí puede mover la ficha que viene debajo.
                    if(vistaLista&&!vistaLista.flotante)cerrarDetalleListo();
                    const posicion=origen!=='toque'?medirDetalleListo(boton,toast):null;
                    cerrarDetalleListo();
                    if(!panel.children.length){
                        const contenido=nodo(null,'div','haku-libro-auto__detalle-contenido');
                        mostrarDetalleListo(contenido,grupo);
                        panel.appendChild(contenido);
                    }
                    if(posicion)posicionarDetalleListo(panel,posicion);
                    panel.hidden=false;
                    boton.setAttribute('aria-expanded','true');
                    vistaLista={boton,panel,flotante:Boolean(posicion),origen,fijado:false};
                };
                fila.addEventListener('pointerenter',e=>{
                    if(e.pointerType!=='mouse')return;
                    cancelarAperturaDetalle();
                    if(vistaLista?.boton===boton){
                        if(vistaLista.retraso)root.clearTimeout(vistaLista.retraso);
                        return;
                    }
                    // Un cruce rápido o un desplazamiento no abre la vista previa.
                    aperturaDetalle={boton,timer:root.setTimeout(()=>abrir('mouse'),32)};
                });
                fila.addEventListener('pointerleave',e=>{
                    if(e.pointerType!=='mouse')return;
                    cancelarAperturaDetalle(boton);
                    if(vistaLista?.boton!==boton||vistaLista.fijado)return;
                    if(vistaLista.flotante)vistaLista.retraso=root.setTimeout(cerrarDetalleListo,180);
                    else cerrarDetalleListo();
                });
                boton.addEventListener('focus',()=>{if(boton.matches?.(':focus-visible'))abrir('teclado');});
                boton.addEventListener('blur',()=>{
                    if(vistaLista?.boton===boton&&vistaLista.origen==='teclado'&&!vistaLista.fijado)cerrarDetalleListo();
                });
                boton.addEventListener('click',e=>{
                    if(vistaLista?.boton===boton&&(vistaLista.fijado||vistaLista.origen!=='mouse'||!e.detail)){
                        cerrarDetalleListo();return;
                    }
                    abrir(e.pointerType==='touch'?'toque':'mouse');
                    vistaLista.fijado=true;
                });
            }
            function mostrarMovimientos(padre,movimientos,etiqueta) {
                const cabana=fila=>String(fila.cabana??'').replace(/^(?:CAB|Cabaña)\s+/i,'');
                const mostrar=(seccion,filas)=>{
                    const movimientos=nodo(null,'ul','haku-libro-auto__movimientos');
                    for(const grupo of filas){
                        const fila=nodo(movimientos,'li','haku-libro-auto__movimiento');
                        const cabanas=[...new Set(grupo.map(cabana).filter(Boolean))];
                        const unica=cabanas.length===1?cabanas[0]:'';
                        const reserva=notaBreve([grupo[0].titular||'Reserva',unica&&'CAB '+unica].filter(Boolean).join(' · '),90);
                        if(etiqueta&&grupo.some(x=>x.vista)){adjuntarDetalleListo(fila,grupo,reserva);continue;}
                        nodo(fila,'strong','',reserva);
                        const estadias=grupo.filter(x=>['reservas','estadias'].includes(x.grupo));
                        const periodo=estadias[0]?.periodo;
                        const mismoPeriodo=periodo&&cabanas.length>1&&estadias.length>1&&estadias.every(x=>x.periodo===periodo&&cabana(x));
                        if(mismoPeriodo){
                            const principal=estadias.find(x=>x.grupo==='reservas');
                            const adicionales=[...new Set(estadias.filter(x=>x!==principal).map(cabana))];
                            nodo(fila,'span','',periodo);
                            const ubicaciones=nodo(fila,'div','haku-libro-auto__cabanas-guardadas');
                            if(principal)nodo(ubicaciones,'span','',`Principal · CAB ${cabana(principal)}`);
                            const numeros=formatoListaAviso.format(adicionales);
                            nodo(ubicaciones,'span','',`${adicionales.length===1?'Añadida':'Añadidas'} · CAB ${numeros}`);
                        }
                        for(const x of grupo){
                            if(mismoPeriodo&&estadias.includes(x))continue;
                            const ubicacion=cabana(x)&&!unica?`CAB ${cabana(x)}`:null;
                            const detalles=lista(x.detalles).map(detalle=>[ubicacion,...lista(detalle)]);
                            for(const detalle of detalles){
                                const texto=detalle.map(d=>/^\d{4}-\d{2}-\d{2}$/.test(d||'')?fechaCorta(d):notaBreve(d,90));
                                if(texto.some(Boolean))nodo(fila,'span','',texto.filter(Boolean).join(' · '));
                            }
                        }
                    }
                    seccion.appendChild(movimientos);
                };
                const filas=agruparMovimientos(movimientos,Boolean(etiqueta));
                const limite=etiqueta?2:filas.length;
                mostrar(padre,filas.slice(0,limite));
                if(filas.length>limite){
                    const mas=nodo(padre,'details','haku-libro-auto__desplegable');
                    nodo(mas,'summary','',`${etiqueta} (${filas.length-limite})`);
                    mas.addEventListener('toggle',()=>{
                        if(mas.open){
                            if(mas.children.length===1)mostrar(mas,filas.slice(limite));
                            return;
                        }
                        if(aperturaDetalle&&mas.contains(aperturaDetalle.boton))cancelarAperturaDetalle();
                        if(vistaLista&&mas.contains(vistaLista.boton))cerrarDetalleListo();
                    });
                }
            }
            function presentarPendientes(contenedor,pendientes){
                vistaPendientes?.retirar();
                vistaPendientes=adaptarPendientes=null;
                if(!pendientes.length)return;
                const revisar=api?.puedeCompletarPendientes?.(resultado,pendientes)?()=>{
                    if(guardando||consultando())return;
                    api.revisarDesdeAviso(resultado,pendientes);root.HAIKU_ASISTENTE?.abrir?.();cerrarAviso();
                }:null;
                vistaPendientes=crearVistaPendientes({toast,aviso:vistaAviso,cuerpoAviso,contenedor,pendientes,generadoEn:resultado?.generado_en,nodo,botonInforme,
                    id:'haku-casos-pendientes-'+(++numeroAviso),cerrar:cerrarAviso,posicionar:posicionarAviso,revisar,
                    abrirPendientes:()=>{
                        if(guardando)return false;
                        cerrarVistaLista();
                        avisoProtegido=true;
                        return true;
                    }});
                adaptarPendientes=vistaPendientes.adaptar;
            }
            if(burbuja?.operativos?.length){
                const avisos=nodo(cuerpoAviso,'details','haku-libro-auto__desplegable haku-libro-auto__operativos');
                nodo(avisos,'summary','',burbuja.operativos.map(x=>x.rotulo).join(' · '));
                const contenido=nodo(avisos,'div','haku-libro-auto__filtrado');
                avisos.addEventListener('toggle',()=>{
                    if(!avisos.open||contenido.children.length)return;
                    const casos=nodo(contenido,'div','haku-libro-auto__categoria');
                    for(const grupo of burbuja.operativos)for(const caso of grupo.casos)mostrarCaso(casos,caso);
                });
            }
            const vistaCambios=nodo(cuerpoAviso,'div','haku-libro-auto__cambios');
            let vistaFechas;
            const soloAlertas=alertas.length===novedades.length&&!lista(resultado?.cancelaciones_confirmadas).length&&
                !lista(resultado?.ya_no_aparecen).length&&!lista(resultado?.abonos).length;
            const revisionesAviso=alertas.map(x=>({
                item:x,
                titular:x.actual.titular,cabana:x.actual.cabana,entrada:x.actual.fecha_checkin,salida:x.actual.fecha_checkout,
                detalle:x.motivoBurbuja||x.alertaOcupacion||x.alertaSalida||x.alertaCloudbeds||x.alertaMemoria||x.alertaServicio
            }));
            const visibles=api?.agruparConfirmaciones?.(revisionesAviso)??revisionesAviso;
            const explicarAlertas=soloAlertas&&(visibles.length<alertas.length||alertas.some(x=>x.alertaServicio));
            const revisiones=datos?lista(datos.revisar):(listos.length||explicarAlertas)?visibles:[];
            function elegirFicha(fila,indice,agregar){
                if(!botonComprobar)return;
                const boton=nodo(nodo(fila,'div',''),'button','haku-libro-auto__revisar-salida',agregar?'Pasar a listos':'Deshacer');
                boton.type='button';
                const mensaje=nodo(fila,'span','haku-libro-auto__aviso');
                mensaje.setAttribute('role','status');
                actualizarSalidas.push(()=>{boton.disabled=comprobando;mensaje.textContent='';});
                boton.addEventListener('click',()=>{
                    if(toast!==actual||boton.disabled||comprobando||guardando||consultando()||avisoProtegido)return;
                    const vigente=agregar?datos.revisar[indice]?.usarFichaActual:datos.listos[indice]?.deshacerFichaActual;
                    if(!vigente?.()){
                        mensaje.textContent='Vuelve a comprobar el Libro antes de elegir la ficha.';
                        return;
                    }
                    botonComprobar.click();
                });
            }
            if (burbuja) {
                const resumido=listos.length||pendientesIniciales.length||revisiones.length;
                const resumen=nodo(vistaCambios,'div','haku-libro-auto__resumen');
                if(listos.length){
                    const rotulo=api?.puedeIncorporar?.(resultado)?'Listos para incorporar':'Cambios completos';
                    nodo(resumen,'strong','haku-libro-auto__titulo',`${rotulo} (${listos.length})`);
                    mostrarMovimientos(resumen,listos,'Ver más casos listos');
                    for(const [indice,r] of lista(datos?.listos).entries()){
                        if(typeof r.deshacerFichaActual!=='function')continue;
                        const fila=nodo(resumen,'div','haku-libro-auto__movimiento');
                        nodo(fila,'span','haku-libro-auto__aviso',notaBreve(r.titular)+' · CAB '+r.cabana+' · Ficha actual en el lote');
                        elegirFicha(fila,indice,false);
                    }
                }else if(!resumido){
                    if(burbuja.titulo)nodo(resumen,'strong','haku-libro-auto__titulo',burbuja.titulo);
                    for(const caso of burbuja.casos)mostrarCaso(resumen,caso);
                    if(burbuja.restantes)nodo(resumen,'p','haku-libro-auto__aviso',`${burbuja.restantes} ${burbuja.restantes===1?'cambio':'cambios'} más en el informe.`);
                    if(burbuja.detalle)nodo(resumen,'p','haku-libro-auto__aviso',burbuja.detalle);
                }else if(!listos.length&&lista(resultado?.abonos).length){
                    nodo(resumen,'p','haku-libro-auto__aviso','Hay abonos detectados. Revisa a qué reserva corresponden.');
                }
                if(burbuja.avisos.length)nodo(resumen,'p','haku-libro-auto__aviso',burbuja.avisos.join(' '));
                if(burbuja.prioridades.length&&(!resumido||burbuja.prioridades.some(p=>p.total))){
                    const fechaVista=resumido?nodo(vistaCambios,'details','haku-libro-auto__desplegable'):vistaCambios;
                    if(resumido){
                        vistaFechas=fechaVista;
                        nodo(fechaVista,'summary','','Cambios detectados por fecha');
                    }
                    const franja=nodo(fechaVista,'div','haku-libro-auto__prioridades');franja.setAttribute('role','group');franja.setAttribute('aria-label','Cambios y avisos por fecha');
                    const contenido=nodo(fechaVista,'div','haku-libro-auto__filtrado');
                    contenido.id='haku-aviso-categoria-'+(++numeroAviso);contenido.hidden=true;contenido.setAttribute('role','region');
                    let seleccion=null;
                    for(const p of burbuja.prioridades){
                        const item=nodo(franja,'button','haku-libro-auto__prioridad');item.type='button';
                        item.setAttribute('title',p.clave==='proximos'?'Próximos 2 a 7 días':p.clave==='informativos'?'Informativos, incluidos casos sin fecha':p.nombre);
                        item.setAttribute('aria-controls',contenido.id);item.setAttribute('aria-expanded','false');
                        nodo(item,'span','',p.nombre);nodo(item,'strong','',String(p.total));
                        let casos;
                        item.addEventListener('click',()=>{
                            const mostrar=seleccion!==item;
                            if(seleccion)seleccion.setAttribute('aria-expanded','false');
                            if(mostrar){
                                if(!casos){
                                    casos=nodo(null,'div','haku-libro-auto__categoria');
                                    for(const caso of p.casos)mostrarCaso(casos,caso);
                                    if(!p.total)nodo(casos,'p','haku-libro-auto__aviso','No hay cambios ni avisos en esta categoría.');
                                }
                                contenido.replaceChildren(casos);
                                item.setAttribute('aria-expanded','true');
                                contenido.setAttribute('aria-label',p.nombre+' · '+p.total);
                            }else contenido.replaceChildren();
                            seleccion=mostrar?item:null;
                            contenido.hidden=!mostrar;
                            if(!resumido)resumen.hidden=mostrar;
                        });
                    }
                }
            } else if(texto)nodo(vistaCambios,'p','haku-libro-auto__aviso',texto);
            if(revisiones.length){
                const detalle=nodo(vistaCambios,'details','haku-libro-auto__desplegable haku-libro-auto__por-revisar');
                detalle.open=!listos.length||revisiones.length<=2;
                nodo(detalle,'summary','',(revisiones.length===1?'Requiere revisión':'Requieren revisión')+' ('+revisiones.length+')');
                const filas=nodo(detalle,'ul','haku-libro-auto__movimientos');
                for(const [indice,r] of revisiones.entries()){
                    const fila=nodo(filas,'li','haku-libro-auto__movimiento');
                    const fechas=[...new Set([r.entrada,r.salida].filter(Boolean))].map(d=>fechaCorta(d)).join(' → ');
                    const titulo=nodo(fila,'strong','',[notaBreve(r.titular||'Reserva'),r.cabana&&'CAB '+r.cabana,fechas].filter(Boolean).join(' · '));
                    const ingreso=aviso.ingresos?.get(r);
                    if(ingreso)nodo(fila,'span','haku-libro-auto__aviso',
                        ingreso==='Incluido en «Incorporar»'?'Ingreso incluido en el lote.':'Ingreso · '+ingreso);
                    nodo(fila,'span','',ocultarDatosAviso(r.detalle));
                    if(r.fichaActual)nodo(fila,'strong','',ocultarDatosAviso(r.fichaActual));
                    if(typeof r.usarFichaActual==='function'){
                        nodo(fila,'span','haku-libro-auto__aviso','Usar la ficha actual en este lote. Se guarda al incorporar.');
                        elegirFicha(fila,indice,true);
                    }
                    if(typeof r.verReserva!=='function')continue;
                    const boton=nodo(nodo(fila,'div',''),'button','haku-libro-auto__revisar-salida','Revisar salida');
                    boton.type='button';
                    titulo.id='haku-revision-'+(++numeroAviso);
                    boton.setAttribute('aria-describedby',titulo.id);
                    const mensaje=nodo(fila,'span','');
                    mensaje.setAttribute('role','status');
                    let abriendo=false;
                    actualizarSalidas.push(()=>{
                        boton.disabled=comprobando||abriendo;
                        mensaje.textContent='';
                    });
                    boton.addEventListener('click',async()=>{
                        if(toast!==actual||boton.disabled||comprobando||guardando||consultando())return;
                        // Una lectura con la misma presentación renueva la acción sin recrear el botón.
                        const vigente=datos?datos.revisar[indice]:r;
                        abriendo=boton.disabled=true;
                        mensaje.textContent='';
                        let abierta=false;
                        try{abierta=await vigente.verReserva(boton)!==false;}catch(_){}
                        abriendo=false;
                        boton.disabled=comprobando;
                        if(!abierta&&toast===actual&&!comprobando&&(!datos||vigente===datos.revisar[indice]))
                            mensaje.textContent='Vuelve a comprobar los pendientes.';
                    });
                }
            }
            if(aviso.advertencia)nodo(vistaCambios,'p','haku-libro-auto__aviso',aviso.advertencia);
            const bloquePendientes=nodo(cuerpoAviso,'div','haku-libro-auto__pendientes');
            bloquePendientes.hidden=!pendientesIniciales.length;
            if(vistaFechas)cuerpoAviso.appendChild(vistaFechas);
            const conservarConsulta=!consulta&&(resultado?.desdeMemoria||consultaVisible());
            if (conservarConsulta) {
                const aviso=doc.createElement('p');estadoConsulta=aviso;aviso.className='haku-libro-auto__aviso';
                aviso.textContent=consultando()?'Tu consulta sigue en proceso.':'Tu consulta y revisión se conservan.';
                cuerpoAviso.appendChild(aviso);
            }
            let insertado=false,mensajeInforme=null,abriendoInforme=false;
            function botonInforme(contenedor) {
                const boton=doc.createElement('button');boton.type='button';
                boton.textContent=typeof root.HAIKU_ASISTENTE?.abrir==='function'?'Ver informe':'Abre Haku para ver el informe';
                boton.disabled=consultando();
                boton.addEventListener('click',async()=>{
                    if (boton.disabled || consultando() || abriendoInforme || comprobando) return;
                    if(!insertado&&(resultado?.desdeMemoria||datos)){
                        const visible=()=>boton.isConnected&&!guardando&&!consultando();
                        abriendoInforme=true;boton.disabled=true;
                        try{
                            if(!await (resultado?resultado.verInformeCompleto(visible):datos.verInforme(visible)))throw Error();
                            insertado=true;
                        }catch(_){
                            if(visible()){
                                if(!estadoGuardado)estadoGuardado=nodo(cuerpoAviso,'p','haku-libro-auto__resultado');
                                estadoGuardado.textContent='No se pudo abrir el informe. Revisa la copia del Libro y vuelve a intentarlo.';
                            }
                            return;
                        }finally{
                            abriendoInforme=false;
                            if(visible())boton.disabled=false;
                        }
                    }
                    if (!insertado) {root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1.mostrarResultado(resultado);insertado=true;}
                    root.HAIKU_ASISTENTE?.abrir?.();
                    mensajeInforme?.remove();mensajeInforme=null;
                    cerrarAviso();
                });
                contenedor.appendChild(boton);acciones.push(boton);
                return boton;
            }
            function mensajeCompacto(mensaje) {
                const nuevas=lista(resultado.nuevas).length,modificadas=lista(resultado.modificadas).length;
                const ausentes=lista(resultado.ya_no_aparecen).length,canceladas=lista(resultado.cancelaciones_confirmadas).length;
                const abonos=lista(resultado.abonos), total=nuevas+modificadas+ausentes+canceladas+abonos.filter(a=>!a.nueva).length;
                if(!total && !burbuja.avisos.length)return false;
                mensaje.className+=' haku-libro-resumen';
                const cabecera=nodo(mensaje,'div','haku-libro-resumen__cabecera');
                const encabezado=nodo(cabecera,'div','haku-libro-resumen__encabezado');
                const parcial=['parcial','no_comparable'].includes(resultado.estado);
                nodo(encabezado,'strong','haku-libro-resumen__titulo',parcial?'Lectura parcial del Libro':total?`${total} ${total===1?'cambio':'cambios'} en el Libro`:'Actualización por revisar');
                // Este sello pertenece al mensaje emitido, no a la detección del cambio en el Libro.
                const emision=horaAviso(new Date().toISOString(),'Informe emitido por Haku');
                const hora=nodo(encabezado,'time','haku-libro-auto__hora haku-libro-resumen__hora',emision.texto);
                hora.setAttribute('datetime',emision.iso);
                hora.setAttribute('title',emision.descripcion);
                hora.setAttribute('aria-label',emision.descripcion);
                const informe=botonInforme(cabecera);informe.className='haku-libro-resumen__informe';informe.avisoCompacto=true;
                const cifras=nodo(mensaje,'div','haku-libro-resumen__cifras');
                for(const [cantidad,uno,varios] of [[nuevas,'agregada','agregadas'],[modificadas,'modificada','modificadas'],[ausentes,'no aparece','no aparecen'],...(canceladas?[[canceladas,'cancelada en el Libro','canceladas en el Libro']]:[])]) {
                    if (abonos.length && !cantidad) continue;
                    nodo(cifras,'span',cantidad?'':'haku-libro-resumen__cero',`${cantidad} ${cantidad===1?uno:varios}`);
                }
                if (abonos.length) nodo(cifras,'span','',`${abonos.length} ${abonos.length===1?'abono':'abonos'}`);
                let casoPrincipal=null,seleccion=null,botonDatos=null;
                const controles=[];
                if(total===1 && burbuja.casos[0] && !pendientesIniciales.length){
                    casoPrincipal=nodo(mensaje,'div','haku-libro-resumen__caso');mostrarCaso(casoPrincipal,burbuja.casos[0]);
                }
                const contenido=nodo(mensaje,'div','haku-libro-auto__filtrado');
                contenido.id='haku-resumen-categoria-'+(++numeroAviso);contenido.hidden=true;contenido.setAttribute('role','region');
                const cantidadDatos=burbuja.datosPorRevisar.length;
                const etiquetaDatos=`${cantidadDatos} ${cantidadDatos===1?'dato por':'datos por'} revisar`;
                function alternarDetalle(clave,nombre,casos){
                    seleccion=seleccion===clave?null:clave;
                    for(const control of controles)control.boton.setAttribute('aria-expanded',String(seleccion===control.clave));
                    if(casoPrincipal)casoPrincipal.hidden=seleccion!==null;
                    contenido.replaceChildren();contenido.hidden=seleccion===null;
                    if(botonDatos)botonDatos.textContent=seleccion==='revision'?'Volver al resumen':etiquetaDatos;
                    if(seleccion!==null){
                        contenido.setAttribute('aria-label',nombre+' · '+casos.length);
                        for(const caso of casos)mostrarCaso(contenido,caso);
                        if(!casos.length)nodo(contenido,'p','haku-libro-auto__aviso','No hay cambios ni avisos en esta categoría.');
                    }
                }
                const avisos=[...burbuja.avisos,...burbuja.operativos
                    .filter(x=>!['cancelacion','reservaAusente'].includes(x.tipo)).map(x=>x.rotulo)];
                if(canceladas)avisos.push('Cancelación en el Libro pendiente de confirmar en Proyecto H.');
                if(avisos.length){
                    const aviso=nodo(mensaje,'div','haku-libro-resumen__aviso');
                    nodo(aviso,'span','','!').setAttribute('aria-hidden','true');
                    const textos=nodo(aviso,'span','haku-libro-resumen__avisos-texto');
                    for(const texto of avisos){
                        if(cantidadDatos && texto===etiquetaDatos+'.'){
                            botonDatos=nodo(textos,'button','haku-libro-resumen__ver-datos',etiquetaDatos);botonDatos.type='button';
                            botonDatos.setAttribute('aria-controls',contenido.id);botonDatos.setAttribute('aria-expanded','false');
                            controles.push({boton:botonDatos,clave:'revision'});
                            // Sólo muestra la instantánea del aviso, incluso cuando el informe ya es anterior.
                            botonDatos.addEventListener('click',()=>alternarDetalle('revision','Datos por revisar',burbuja.datosPorRevisar));
                        }else nodo(textos,'span','',texto.replace(/\.$/,''));
                    }
                }
                if(burbuja.prioridades.length){
                    const franja=nodo(mensaje,'div','haku-libro-resumen__prioridades');
                    franja.setAttribute('role','group');franja.setAttribute('aria-label','Cambios y avisos por fecha');
                    for(const p of burbuja.prioridades){
                        const item=nodo(franja,'button','haku-libro-resumen__prioridad');item.type='button';item.prioridadLocal=true;
                        item.setAttribute('title',p.clave==='proximos'?'Próximos 2 a 7 días':p.clave==='informativos'?'Informativos, incluidos casos sin fecha':p.nombre);
                        item.setAttribute('aria-controls',contenido.id);item.setAttribute('aria-expanded','false');
                        controles.push({boton:item,clave:p.clave});
                        for(const tema of ['claro','oscuro']){
                            const icono=nodo(item,'img','haku-libro-resumen__punto haku-libro-resumen__punto--'+tema);
                            icono.src=`assets/icons/haku-libro-resumen/${p.clave}-${tema}.svg`;icono.alt='';icono.width=6;icono.height=6;
                        }
                        nodo(item,'span','',p.nombre);nodo(item,'strong','',String(p.total));
                        item.addEventListener('click',()=>{
                            if(item.disabled || consultando())return;
                            alternarDetalle(p.clave,p.nombre,p.casos);
                        });
                        acciones.push(item);
                    }
                }
                return true;
            }
            const tiposGuardados=[
                ['reservas_creadas','reserva','reservas'],['estadias_agregadas','estadía añadida','estadías añadidas'],
                ['actualizaciones','actualización','actualizaciones'],['servicios_creados','servicio','servicios'],['notas_creadas','nota','notas']
            ];
            const resumenGuardado=fin=>tiposGuardados.filter(([k])=>fin?.[k]>0).map(([k,uno,varios])=>`${fin[k]} ${fin[k]===1?uno:varios}`).join(' · ');
            function mostrarRecibo(fin,resumen,titulo='Incorporado') {
                const anterior=estadoGuardado.querySelector('details');
                const abierto=anterior?.open===true;
                const foco=anterior&&doc.activeElement===anterior.querySelector('summary');
                estadoGuardado.textContent='';
                const filas=lista(fin.confirmados);
                const total=tiposGuardados.reduce((s,[k])=>s+(fin[k]||0),0);
                const recibo=nodo(estadoGuardado,'details','haku-libro-auto__recibo');
                const cabecera=nodo(recibo,'summary','haku-libro-auto__recibo-cabecera');
                nodo(cabecera,'span','haku-libro-casos__icono haku-libro-casos__icono--confirmado').setAttribute('aria-hidden','true');
                const rotulo=nodo(cabecera,'span','haku-libro-auto__recibo-rotulo');
                nodo(rotulo,'strong','',titulo);
                nodo(rotulo,'span','haku-libro-auto__recibo-total',resumen);
                nodo(cabecera,'span','haku-libro-casos__icono haku-libro-casos__icono--siguiente').setAttribute('aria-hidden','true');
                const detalle=nodo(recibo,'div','haku-libro-auto__recibo-detalle');
                recibo.addEventListener('toggle',()=>{
                    if(!recibo.open||detalle.children.length)return;
                    if(filas.length)mostrarMovimientos(detalle,filas);
                    if(filas.length<total)nodo(detalle,'p','haku-libro-auto__aviso',
                        filas.length?'Parte del detalle por reserva no está disponible.':'El detalle por reserva no está disponible.');
                });
                if(abierto)recibo.open=true;
                if(foco)cabecera.focus?.({preventScroll:true});
            }
            function seguirPendientesRecibo(){
                // fin.pendientes corresponde al lote seleccionado. Las revisiones
                // excluidas y los estados del PDF se concilian en la lectura
                // compartida que programa la memoria al terminar de guardar.
                if(toast!==actual||!avisoProtegido)return;
                const espera='Pendientes del Libro · Aún sin verificar.';
                const seguimiento=nodo(estadoGuardado,'p','haku-libro-auto__aviso',espera);
                recibirLectura=({estado,datos})=>{
                    if(toast!==actual||!finalizado||!avisoProtegido)return;
                    const sync=datos?.sincronizacion;
                    if(estado!=='listo'||datos?.incompleto||sync?.estado!=='cuenta'||sync.sinCoincidencia>0||
                        !Array.isArray(datos.listos)||!Array.isArray(datos.revisar)||root.navigator?.onLine===false){
                        seguimiento.textContent=estado==='revisando'?espera:'Vuelve a abrir la burbuja para comprobar los pendientes.';
                        return;
                    }
                    const revisar=datos.revisar.length, listos=datos.listos.length;
                    seguimiento.textContent=revisar||listos?
                        'Pendientes del Libro · '+revisar+' por revisar · '+listos+(listos===1?' listo':' listos')+' para incorporar':
                        'Sin pendientes en la copia revisada.';
                };
            }
            const pasosIncorporacion={
                comprobar:'Comprobando cambios del Libro…',
                preparar:'Preparando la incorporación en Proyecto H…',
                reservas:'Guardando reservas y cambios en Proyecto H…',
                servicios:'Revisando servicios y notas…',
                estados:'Registrando los cambios de estado…',
                cierre:'Revisando los cambios restantes…',
                pendientes:'Actualizando ingresos pendientes…'
            };
            function mostrarProgreso({fase,incorporado}){
                const texto=pasosIncorporacion[fase];
                const resumen=resumenGuardado(incorporado);
                if(resumen){
                    vistaCambios.hidden=true;bloquePendientes.hidden=true;
                    if(vistaFechas)vistaFechas.hidden=true;
                    mostrarRecibo(incorporado,resumen,fase==='pendientes'?'Incorporado':'Guardado hasta ahora');
                    nodo(estadoGuardado,'p','haku-libro-auto__aviso',texto);
                }else estadoGuardado.textContent=texto;
                if(fase==='cierre'||fase==='pendientes')for(const b of botonesIncorporar)b.textContent='Revisando…';
                posicionarAviso();
            }
            function botonIncorporar(contenedor){
                if(!api?.puedeIncorporar?.(resultado))return;
                const contar=resultado?.desdeMemoria;
                const boton=doc.createElement('button');boton.type='button';boton.textContent=contar?'Incorporar ('+listos.length+')':'Incorporar';
                boton.className='haku-libro-auto__incorporar';boton.title='Guardar los cambios completos de este aviso en Proyecto H';boton.disabled=consultando();
                botonesIncorporar.push(boton);
                boton.addEventListener('click',async()=>{
                    if(boton.disabled||consultando()||guardando||finalizado||comprobando||boton.isConnected===false)return;
                    guardando=true;avisoProtegido=true;cerrarVistaLista();
                    recibirLectura=null;
                    if(botonComprobar)botonComprobar.hidden=true;
                    if(!estadoGuardado){
                        estadoGuardado=nodo(cuerpoAviso,'div','haku-libro-auto__resultado');
                        estadoGuardado.setAttribute('role','status');
                        estadoGuardado.tabIndex=-1;
                        cuerpoAviso.insertBefore(estadoGuardado,bloquePendientes);
                    }
                    estadoGuardado.textContent=pasosIncorporacion.comprobar;
                    bloquePendientes.hidden=true;
                    for(const b of acciones){b.disabled=true;b.incorporacionBloqueada=true;}
                    cerrar.disabled=true;
                    for(const b of botonesIncorporar){b.textContent='Incorporando…';b.setAttribute('aria-busy','true');}
                    try{
                        const fin=await api.incorporarDesdeAviso(resultado,mostrarProgreso),resumen=resumenGuardado(fin);
                        // El recibo del aviso automático no debe volver a desplegar la
                        // lista de ingresos. Los casos siguen disponibles en el informe.
                        const restantes=lista(fin?.pendientes);
                        const pendientes=resultado?.soloNovedades?[]:restantes;finalizado=true;
                        vistaCambios.hidden=true;
                        if(vistaFechas)vistaFechas.hidden=true;
                        if(resumen)mostrarRecibo(fin,resumen);
                        else estadoGuardado.textContent=pendientes.length?'Quedan cambios por revisar.':resultado?.soloNovedades?'Revisión terminada sin nuevos cambios guardados.':'Ingresos de este aviso revisados.';
                        if(resultado?.desdeMemoria)seguirPendientesRecibo();
                        else if(resultado?.soloNovedades&&restantes.length){
                            const aviso=restantes.length===1?'Queda 1 caso por revisar.':`Quedan ${restantes.length} casos por revisar.`;
                            nodo(estadoGuardado,'p','haku-libro-auto__aviso',aviso+' Abre «Ver informe» para revisarlo'+(restantes.length===1?'':'s')+'.');
                        }
                        bloquePendientes.hidden=!pendientes.length;
                        presentarPendientes(bloquePendientes,pendientes);
                        posicionarAviso();cuerpoAviso.scrollTop=0;
                        for(const b of botonesIncorporar){
                            b.textContent=resumen?'Incorporado':pendientes.length?'Pendiente':'Ya incorporado';
                            if(doc.activeElement===b){
                                const destino=estadoGuardado.querySelector('summary')||bloquePendientes.querySelector('button')||estadoGuardado;
                                destino.focus?.({preventScroll:true});
                            }
                            b.hidden=true;
                        }
                    }catch(error){
                        const confirmado=resumenGuardado(error?.incorporado);
                        const motivo=notaBreve(error?.message||'No pude confirmar el guardado. Reintenta para comprobarlo sin duplicar.',320);
                        const requiereRevision=error?.haikuConflictoDatos===true;
                        if(confirmado){
                            vistaCambios.hidden=true;bloquePendientes.hidden=true;
                            if(vistaFechas)vistaFechas.hidden=true;
                            mostrarRecibo(error.incorporado,confirmado);
                            nodo(estadoGuardado,'p','haku-libro-auto__aviso',motivo);
                        }else estadoGuardado.textContent=motivo;
                        if(requiereRevision){
                            finalizado=true;
                            vistaCambios.hidden=true;
                            bloquePendientes.hidden=true;
                            if(vistaFechas)vistaFechas.hidden=true;
                            nodo(estadoGuardado,'p','haku-libro-auto__aviso','Abre «Ver informe» para revisar los casos antes de confirmar de nuevo.');
                            for(const b of botonesIncorporar)b.hidden=true;
                        }else{
                            if(!confirmado)bloquePendientes.hidden=!pendientesIniciales.length;
                            for(const b of botonesIncorporar)b.textContent='Reintentar';
                        }
                    }finally{
                        if(finalizado&&avisoCancelaciones)avisoCancelaciones.hidden=true;
                        guardando=false;cerrar.disabled=false;
                        for(const b of acciones){b.incorporacionBloqueada=finalizado&&botonesIncorporar.includes(b);b.disabled=b.incorporacionBloqueada||consultando();}
                        for(const b of botonesIncorporar)b.removeAttribute('aria-busy');
                        if(avisoDiferido&&!avisoSiguiente)
                            avisoSiguiente=nodo(cuerpoAviso,'p','haku-libro-auto__aviso','Hay otro aviso disponible al cerrar este.');
                    }
                });
                contenedor.appendChild(boton);acciones.push(boton);
            }
            const pie=nodo(vistaAviso,'div','haku-libro-auto__acciones');
            let avisoCancelaciones;
            const cancelaciones=listos.filter(x=>x.cancelacionExplicita);
            if(cancelaciones.length){
                const rotulo=cancelaciones.length===1?'1 cancelación':cancelaciones.length+' cancelaciones';
                const texto='Incluye '+rotulo+' · CAB '+cancelaciones.map(x=>x.cabana).join(', ');
                const alerta=nodo(pie,'strong','haku-libro-auto__aviso',texto);
                avisoCancelaciones=alerta;
                alerta.style.flexBasis='100%';
                alerta.setAttribute('role','note');
            }
            if(resultado)botonIncorporar(pie);
            if (resultado && api?.puedeRevisarAbonos?.(resultado)) {
                const boton = nodo(pie,'button','','Revisar abonos');
                boton.type = 'button'; boton.disabled = consultando(); acciones.push(boton);
                boton.addEventListener('click',()=>{
                    if (boton.disabled || consultando() || !api.revisarAbonosDesdeAviso(resultado)) return;
                    root.HAIKU_ASISTENTE?.abrir?.();
                    mensajeInforme?.remove();
                    cerrarAviso();
                });
            }
            if (resultado||datos) informeBurbuja=botonInforme(pie);
            const cerrar=doc.createElement('button');cerrar.type='button';cerrar.textContent=conservarConsulta?'Seguir con mi consulta':'Cerrar';
            cerrar.addEventListener('click',()=>{
                if(guardando)return;
                if(pendiente)control.invalidar();
                else cerrarAviso();
            });
            pie.appendChild(cerrar);
            if(pendientesIniciales.length)presentarPendientes(bloquePendientes,pendientesIniciales);
            doc.body.appendChild(toast);
            posicionarAviso();
            // Un aviso de fondo no inserta respuestas ni desplaza una consulta abierta.
            if (!consulta && !pendiente && !conservarConsulta) {
                const mensajes=doc.getElementById('haiku-asistente-mensajes');
                if (mensajes) {
                    const mensaje=doc.createElement('div');mensaje.className='haiku-asistente-mensaje haiku-asistente-mensaje--asistente';
                    if(!resultado || !burbuja || !mensajeCompacto(mensaje)){
                        mensaje.textContent=texto;
                        if (resultado) botonInforme(mensaje);
                    }
                    mensajes.appendChild(mensaje);
                    if (resultado) mensajeInforme=mensaje;
                }
            }
        }
        const control=crearControlador({generacion:()=>root.HAIKU_LIBRO_RESERVA_V1?.estado().generacion,
            obtener:(alDetectar,{soloCambiosNuevos})=>{
                const api=root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1;
                const opciones={alDetectar,soloCambiosNuevos,soloBurbuja:true};
                return api.obtenerResultadoAviso?.(opciones) ?? api.obtenerResultado(opciones);
            },
            // Si ya se están viendo todos los pendientes, la lectura del
            // Libro incluye esta versión y evita un segundo aviso intermedio.
            mostrar:aviso=>{
                if(recibirLectura)return;
                // Evitar un aviso fugaz antes de validar si queda una novedad.
                // Los mensajes de demora y de error siguen disponibles.
                if(aviso.pendiente&&aviso.soloCambiosNuevos&&puedeConsultar())return;
                mostrar(aviso);
            },
            limpiar:()=>{if(!recibirLectura)limpiar();}});
        root.addEventListener('haiku:libro-version-cargada',e=>{void control.cargar(e.detail);});
        abrirBurbuja=()=>{
            // Nunca reemplazar el aviso real ni interrumpir una confirmación.
            if(toast||avisoProtegido){
                if(toast){toast.tabIndex=-1;toast.focus({preventScroll:true});}
                return;
            }
            consultarBurbuja(true);
        };
        previsualizarMemoria=resultado=>{
            if(avisoProtegido||consultando()||!resultado?.desdeMemoria||!resultado.incorporacion?.listos?.length)return false;
            mostrar({...resumir(resultado),resultado});
            return true;
        };
        // La lectura compartida actualiza el aviso abierto. Las vistas de
        // una selección puntual caducan si cambia el PDF o la memoria.
        const invalidarSeleccion=()=>{
            if(toast&&!avisoProtegido&&!recibirLectura)limpiar();
        };
        root.addEventListener('haiku:memoria-informe',invalidarSeleccion);
        root.addEventListener('haiku:memoria-actualizada',invalidarSeleccion);
        root.addEventListener('haiku:memoria-fin-sesion',()=>{
            recibirLectura=null;avisoProtegido=false;control.invalidar();
        });
        // Las novedades solo se muestran al recibir una actualización real.
        root.addEventListener('haiku:libro-cambio',()=>{
            recibirLectura?.({estado:'revisando'});
            control.invalidar();
        });
    }
    root.HAIKU_ASISTENTE_LIBRO_AUTO_V1=Object.freeze({resumir,crearControlador,
        abrir:()=>abrirBurbuja?.(),lectura:estado=>recibirLectura?.(estado),
        consultandoMemoria:()=>Boolean(recibirLectura),previsualizar:aviso=>previsualizarMemoria?.(aviso)===true});
    if (typeof module!=='undefined') module.exports=root.HAIKU_ASISTENTE_LIBRO_AUTO_V1;
    if (root.document) instalar();
})(typeof window!=='undefined'?window:globalThis);

