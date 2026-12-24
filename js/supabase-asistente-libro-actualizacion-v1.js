/* ETAPA 2: informe solicitado, sólo lectura. ETAPA 1 es la única fuente. */
(function(root) {
    'use strict';
    if (root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1) return;
    const generacionesResultado = new WeakMap();
    const generacionInforme = resultado => resultado?.libro_actual?.generacion ?? generacionesResultado.get(resultado);
    let ocupado = false;
    const normalizar = v => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase()
        .replace(/^\s*haku\b[\s,;:!¡¿?—-]*/,'').replace(/[¿?¡!.,;:]/g,'').replace(/\s+/g,' ').trim();
    function esConsulta(texto) {
        const t = normalizar(texto).replace(/^(?:dame|muestrame)\s+(?:el\s+|los\s+)?/,'').replace(/\s+por favor$/,'');
        return /^(?:informe de actualizacion(?: del libro)?|que cambio en el libro|cambios del libro|cambios de la ultima actualizacion(?: del libro)?|ultima actualizacion del libro|que cambio desde la ultima carga)$/.test(t);
    }
    const escapar = v => String(v ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
    const lista = v => Array.isArray(v) ? v : [];
    const esAdministrador=()=>root.haikuSesion?.usuario?.activo===true&&lista(root.haikuSesion.roles).some(r=>
        /^(administrador|admin)$/.test(normalizar(typeof r==='string'?r:r?.codigo||r?.nombre)));
    const fecha = v => /^\d{4}-\d{2}-\d{2}$/.test(v || '') ? v.split('-').reverse().join('-') : (v || 'Sin fecha indicada');
    const formatearMonto = new Intl.NumberFormat('es-CL');
    function detalleAbono(abono) {
        const p = abono.pago, destino = abono.reservas.length === 1 ? abono.reservas[0] : null;
        const titulo = {registrado:'Abono ya registrado', asociado:'Abono nuevo', reserva_nueva:'Abono asociado'}[abono.estado] || 'Pago por vincular';
        const monto = (p.moneda && p.moneda !== 'CLP' ? `${p.moneda} ` : '$') + formatearMonto.format(p.monto);
        const reserva = [destino?.titular, `CAB ${destino?.cabana ?? p.cabana ?? '—'}`].filter(Boolean).join(' · ');
        const detalles = [{etiqueta:'Monto',texto:monto}];
        if (p.fecha_comprobante) detalles.push({etiqueta:'Fecha de pago',texto:fecha(p.fecha_comprobante)});
        return {titulo,monto,reserva,detalles,fechaIngreso:destino?.fecha_checkin};
    }
    const etiquetas = {cabana:'Cabaña',fecha_checkin:'Entrada',fecha_checkout:'Salida',noches:'Noches',titular:'Titular',adultos:'Adultos',ninos:'Niños',huespedes_total:'Huéspedes',huespedes_grupo:'Huéspedes del grupo',mascotas:'Mascotas',estado_confirmacion:'Confirmación',estado_operativo:'Estado de la estadía',operador:'Responsable de la reserva',telefono:'Teléfono',correo:'Correo',rut_documento:'RUT o documento',notas_importantes:'Notas',observaciones_libro:'Detalles del Libro',pagos_pendientes:'Pagos pendientes',servicios:'Servicios',tipo_estadia:'Tipo de estadía'};
    const estados = {sin_checkin:'Aún no ingresa',hospedada:'Huéspedes alojados',checked_in:'Huéspedes alojados',checked_out:'Huéspedes ya salieron',check_out:'Huéspedes ya salieron',confirmada:'Confirmada',pendiente:'Pendiente de confirmar',confirmada_por_color:'Confirmada según el color del Libro',pendiente_por_color:'Pendiente según el color del Libro',cancelada:'Cancelada',no_show:'No se presentó',alojamiento:'Alojamiento',full_day:'Full Day'};
    // Traducciones de presentación: conservar las decisiones y los motivos originales.
    const explicaciones = {
        'Geometría no reconocida o lectura incompleta.':'No pude leer todas las reservas o sus fechas en esta hoja.',
        'La cobertura de fechas cambió entre versiones.':'Las dos versiones del Libro no incluyen las mismas fechas.',
        'Cobertura incompleta: no se concluye alta o desaparición.':'Falta información para saber si se agregó o se quitó esta reserva.',
        'Identidad no concluyente o múltiples candidatos.':'Hay que revisar cuáles reservas corresponden a la misma persona.',
        'Campo no determinado en ambas versiones.':'Falta este dato en una de las versiones del Libro.',
        'Se requieren arrays de hojas semánticas.':'No pude leer las hojas del Libro. Vuelve a cargarlo e intenta de nuevo.',
        'Las noches escritas no coinciden con las fechas combinadas; confirmar ingreso/salida.':'La cantidad de noches escrita no coincide con las fechas del Libro. Revisa la entrada y la salida.',
        'No se pudo asociar de forma segura':'No pude identificar con certeza la reserva en Proyecto H.',
        'No se pudo asociar de forma única':'Hay que revisar a qué reserva corresponde.',
        'Requiere la revisión operativa de servicios y notas; la comparación preliminar no acredita un faltante.':'Abre «Revisar servicios y notas» para comprobar si ya están registrados.',
        'El operador no tiene un campo propio de actualización; falta verificar su código en la glosa del Libro.':'Revisa si el código del responsable ya está anotado en los comentarios de la reserva.',
        'Aún no contiene la información detectada':'Falta guardar esta información',
        'Ya contiene la información':'Esta información ya está guardada',
        'No se puede comprobar automáticamente':'Este dato necesita una revisión manual'
    };
    const explicar = v => Object.hasOwn(explicaciones,v) ? explicaciones[v] : v;
    function valor(v, campo) {
        if (v == null || v === '' || v === 'no_determinado') return 'Sin dato';
        if (campo === 'fecha_checkin' || campo === 'fecha_checkout') return fecha(v);
        if (Array.isArray(v)) return v.length ? v.map(x=>valor(x,campo)).join(' · ') : 'Ninguno';
        if (typeof v === 'object') return [v.concepto,v.hora,v.estado,v.pendiente === true ? 'Pago pendiente' : v.pendiente === false ? 'Sin pago pendiente' : null,v.cortesia ? 'Cortesía' : null,v.monto != null ? `${v.monto} CLP` : null].filter(x=>x != null && x !== '').join(' · ') || 'Sin detalle disponible';
        if (typeof v === 'boolean') return v ? 'Sí' : 'No';
        if (['estado_operativo','estado_confirmacion','tipo_estadia'].includes(campo) && Object.hasOwn(estados,v)) return estados[v];
        return String(explicar(v)).replace(/_/g,' ');
    }
    function reserva(r = {}) {
        return `<strong>${escapar(r.titular || 'Nombre no indicado')}</strong><p>CAB ${escapar(r.cabana ?? '—')} · Entrada: ${escapar(fecha(r.fecha_checkin))} · Salida: ${escapar(fecha(r.fecha_checkout))}${r.noches != null ? ` · ${escapar(r.noches)} ${Number(r.noches) === 1 ? 'noche' : 'noches'}` : ''}${r.tipo_estadia === 'full_day' ? ' · Full Day' : ''}</p>`;
    }
    function detalleTitularAmbiguo(aviso) {
        if (aviso?.tipo !== 'titular_ambiguo') return null;
        const version={anterior:'Versión anterior',actual:'Versión actual',ambas:'Ambas versiones'}[aviso.version];
        const reserva=[aviso.hoja,aviso.celda,aviso.cabana!=null?`CAB ${aviso.cabana}`:null,version].filter(Boolean).join(' · ');
        const nombres=lista(aviso.titulares_posibles).map(nombre=>`«${nombre}»`).join(' · ');
        return {titulo:'Titular por confirmar',reserva,fechaIngreso:aviso.fecha_ingreso,detalles:[
            {etiqueta:'Posibles',texto:nombres},
            {etiqueta:'Revisar',texto:'Haku leyó estos fragmentos como nombres en la misma celda. Confirma cuál es el titular.'}
        ]};
    }
    function detalleAviso(aviso) {
        if (typeof aviso === 'string') return explicar(aviso);
        if (!aviso || typeof aviso !== 'object') return 'Sin detalle disponible.';
        const titular=detalleTitularAmbiguo(aviso);
        if (titular) {
            const ubicacion=[titular.reserva,titular.fechaIngreso?`IN ${fecha(titular.fechaIngreso).replaceAll('-','/')}`:null].filter(Boolean).join(' · ');
            return [ubicacion,...titular.detalles.map(d=>d.texto)].filter(Boolean).join('. ');
        }
        const nombres = {
            advertencia_de_origen_conservada:'Este dato sigue necesitando revisión',
            hoja_historica_modificada:'Cambió una hoja de fechas anteriores',
            huella_no_disponible:'No pude comprobar si cambió esta hoja',
            fechas_no_validas:'Revisa las fechas de la reserva',
            checkout_anterior_al_checkin:'La salida figura antes de la entrada',
            full_day_inconsistente:'Revisa las fechas: un Full Day empieza y termina el mismo día, sin noches',
            alojamiento_sin_noche:'La entrada y la salida son el mismo día, pero la reserva figura como alojamiento'
        };
        const texto = v => typeof v === 'string' && v.trim() ? v.trim() : null;
        // Usar sólo contexto explícito del aviso; no buscar ni deducir titulares.
        const contexto = [...new Set([
            texto(aviso.hoja), texto(aviso.origen?.hoja), texto(aviso.titular),
            texto(aviso.segmento), texto(aviso.anterior), texto(aviso.actual),
            texto(aviso.campo) ? etiquetas[aviso.campo] || aviso.campo : null
        ].filter(Boolean))];
        const tipo = texto(aviso.tipo) || texto(aviso.codigo);
        if (tipo) contexto.push(nombres[tipo] || tipo.replace(/_/g,' '));
        const detalles = [explicar(texto(aviso.motivo)),
            ...lista(aviso.detalles).map(detalleAviso),
            ...lista(aviso.validacion).map(detalleAviso)].filter(Boolean);
        return [contexto.join(' · '), detalles.join(' · ')].filter(Boolean).join(': ') || 'Sin detalle disponible.';
    }
    function renderizar(r) {
        let html = '<article class="haku-libro-actualizacion haiku-asistente-preview haku-actualizacion-sites">' +
            '<header class="haku-actualizacion-sites__head"><div><span>LIBRO · ACTUALIZACIÓN</span><strong>Informe de actualización</strong></div>' +
            '<div class="haku-actualizacion-sites__head-actions"><span class="haku-actualizacion-sites__chip">Solo lectura</span><button type="button" class="haku-actualizacion-sites__cerrar" data-haku-cerrar-actualizacion aria-label="Cerrar Haku">×</button></div></header>';
        const resumenReal = root.HAIKU_ASISTENTE_LIBRO_AUTO_V1?.resumir?.(r)?.texto?.split(' Para organizar la revisión:')[0];
        if (resumenReal) html += `<div class="haku-actualizacion-sites__mensaje">${escapar(resumenReal)}</div>`;
        html += '<section class="haku-actualizacion-sites__tarjeta"><header class="haku-actualizacion-sites__tarjeta-head"><div><span>LIBRO · ACTUALIZACIÓN</span><strong>Qué cambió en el Libro</strong></div><span class="haku-actualizacion-sites__chip">Sin guardar cambios</span></header>';
        const aviso = text => {html += `<p class="haku-libro-aviso">${escapar(text)}</p>`;};
        if (r.ventana) aviso(`Período revisado del ${fecha(r.ventana.desde)} al ${fecha(r.ventana.hasta)}.`);
        if (r.estado === 'sin_linea_base') {
            aviso('Esta es la primera versión del Libro que reviso. Cuando llegue una nueva actualización, podré mostrarte qué cambió.');
            return html + '</section></article>';
        }
        if (['parcial','no_comparable'].includes(r.estado)) aviso('No pude revisar todo el Libro. Más abajo puedes ver qué datos necesitan revisión.');
        if (!['ok','sin_cambios','parcial','no_comparable'].includes(r.estado)) {
            aviso('No pude completar la comparación del Libro. Puedes volver a intentarlo.');
            return html + '</section></article>';
        }
        const seccion = (titulo, items) => {
            const clase = {'Agregadas al Libro':'nuevas','Reservas con cambios':'modificadas','Ya no aparecen':'ausentes','Necesitan revisión':'revision','Canceladas en el Libro':'cancelaciones','Abonos detectados':'modificadas'}[titulo];
            if(items.length) html += `<details class="haku-actualizacion-sites__grupo haku-actualizacion-sites__grupo--${clase}"><summary><span>${titulo} (${items.length})</span><span aria-hidden="true">⌄</span></summary><div class="haku-actualizacion-sites__grupo-contenido">${items.join('')}</div></details>`;
        };
        if (root.HAIKU_ASISTENTE_LIBRO_PRIORIDAD_V1) {
            html += root.HAIKU_ASISTENTE_LIBRO_PRIORIDAD_V1.renderizar(r,{formatearAviso:detalleAviso});
        }
        if (r.estado === 'sin_cambios') html += '<p class="haku-actualizacion-sites__sin-cambios"><strong>Sin cambios nuevos</strong> No encontré cambios en las reservas entre estas dos versiones del Libro. Aún pueden quedar cambios anteriores por guardar en Proyecto H.</p>';
        html += '<div class="haku-libro-contadores haku-actualizacion-sites__metricas">' + [['nuevas','Agregadas al Libro'],['modificadas','Con cambios'],['ya_no_aparecen','Ya no aparecen'],['ambiguas','Por revisar']].map(([k,t])=>`<div><strong>${lista(r[k]).length}</strong><span>${t}</span></div>`).join('') + '</div>';
        seccion('Agregadas al Libro',lista(r.nuevas).map(x=>`<div class="haku-libro-item"><small>AGREGADA AL LIBRO</small>${reserva(x.actual)}</div>`));
        seccion('Abonos detectados',lista(r.abonos).map(abono => {
            const d = detalleAbono(abono), p = abono.pago;
            const origen = [p.origen?.hoja, p.origen?.celda].filter(Boolean).join(' · ');
            return `<div class="haku-libro-item"><strong>${escapar(d.titulo)} · ${escapar(d.monto)}</strong><p>${escapar(d.reserva)}${p.fecha_comprobante ? ` · ${escapar(fecha(p.fecha_comprobante))}` : ''}</p>${origen ? `<small>${escapar(origen)}</small>` : ''}</div>`;
        }));
        if (puedeRevisarAbonos(r)) html += '<div class="haku-actualizacion-sites__historial-acciones"><button type="button" class="haku-actualizacion-sites__boton haku-actualizacion-sites__boton--primario" data-haku-revisar-abonos>Revisar abonos</button></div>';
        seccion('Reservas con cambios',lista(r.modificadas).map(x=>`<details class="haku-libro-item haku-pregunta-caso"><summary><small>CON CAMBIOS · CAB ${escapar(x.actual?.cabana ?? '—')}</small><strong>${escapar(x.actual?.titular || 'Nombre no indicado')}</strong></summary><dl>${lista(x.cambios).map(c=>`<dt>${escapar(etiquetas[c.campo] || 'Otro dato')}</dt><dd>${['rut_documento','telefono','correo'].includes(c.campo) ? 'Este dato cambió en el Libro. No se muestra aquí por privacidad.' : `Antes: ${escapar(valor(c.antes,c.campo))}<br>Ahora: ${escapar(valor(c.ahora,c.campo))}`}</dd>`).join('')}</dl></details>`));
        seccion('Ya no aparecen',lista(r.ya_no_aparecen).map(x=>`<div class="haku-libro-item"><small>YA NO APARECE</small>${reserva(x.anterior)}<p>Esta reserva estaba en la versión anterior y no aparece en la actual.</p></div>`));
        seccion('Canceladas en el Libro',lista(r.cancelaciones_confirmadas).map(x=>`<div class="haku-libro-item"><small>CANCELADA EN EL LIBRO</small>${reserva(x.anterior)}<p>Cancelaciones · ${escapar(x.evidencia?.origen?.hoja)} · ${escapar(x.evidencia?.origen?.celda)}</p></div>`));
        seccion('Necesitan revisión',lista(r.ambiguas).map(x=>`<div class="haku-libro-item"><strong>Necesita revisión</strong><p>${escapar(explicar(x.motivo) || 'No puedo confirmar cuáles reservas corresponden al mismo caso. Revisa los datos de ambas versiones.')}</p>${[['anteriores','Versión anterior'],['actuales','Versión actual']].map(([k,t])=>`<details><summary>${t} · ${lista(x[k]).length} reservas por revisar</summary>${lista(x[k]).map(reserva).join('')}</details>`).join('')}</div>`));
        const inicioAvisos = html.length;
        const especiales = new Set([...lista(r.diagnostico?.hojas_especiales_modificadas),...lista(r.advertencias).filter(a=>a.tipo === 'hoja_especial_modificada').map(a=>a.hoja)]);
        for (const hoja of especiales) aviso(`También cambió la hoja ${hoja}. Haku todavía no puede revisar su contenido en detalle; ábrela en el Libro para revisarla.`);
        const otras = lista(r.advertencias).filter(a=>a.tipo !== 'hoja_especial_modificada');
        if (otras.length) {
            aviso(otras.length === 1 ? 'Hay 1 aviso sobre datos que no pude leer o comparar bien.' : `Hay ${otras.length} avisos sobre datos que no pude leer o comparar bien.`);
            for (const item of otras) html += `<p>${escapar(detalleAviso(item))}</p>`;
        }
        if (lista(r.no_comparables).length) {
            aviso('No pude revisar por completo algunas hojas. En esos casos no puedo confirmar si se agregaron o quitaron reservas.');
            for (const item of r.no_comparables) html += `<p>${escapar(detalleAviso(item))}</p>`;
        }
        const cantidadAvisos = especiales.size + otras.length + lista(r.no_comparables).length;
        if (cantidadAvisos) html = html.slice(0,inicioAvisos) + `<details class="haku-actualizacion-sites__grupo haku-actualizacion-sites__grupo--revision"><summary><span>Datos del Libro por revisar (${cantidadAvisos})</span><span aria-hidden="true">⌄</span></summary><div class="haku-actualizacion-sites__grupo-contenido">${html.slice(inicioAvisos)}</div></details>`;
        return html + '</section></article>';
    }
    const sensible = campo => /rut|documento|correo|tel[eé]fono/i.test(String(campo || ''));
    const resumenNota=v=>String(v||'').replace(/[\w.+-]+@[\w.-]+\.[a-z]{2,}/gi,'[correo oculto]').replace(/\+?\d[\d .()-]{7,}/g,'[dato personal oculto]').slice(0,180);
    const hash=texto=>{let h=2166136261;for(const c of texto){h^=c.charCodeAt(0);h=Math.imul(h,16777619);}return (h>>>0).toString(36);};
    // Igual que en la cuenta, el perro inferido ya está en el texto de la celda.
    // Una cantidad explícita de mascotas conserva su valor en la firma.
    const firmaReservaCambio=r=>{
        const S=root.HAIKU_LIBRO_SEMANTICA;
        const inferida=r?.mascotas_por_perro===true&&r.mascotas>0&&r.tipo_estadia==='alojamiento'&&
            !r.reparto_grupo&&!r.huespedes_grupo&&!r.tramos_mensuales?.length&&
            S?.preparacionAlojamiento?.(S.separarCampos(r.texto_original)).mascotas===r.mascotas;
        return JSON.stringify(['titular','rut_documento','correo','telefono','cabana','fecha_checkin','fecha_checkout','tipo_estadia','adultos','ninos','mascotas','estado_operativo','texto_original','notas_importantes','pagos_pendientes','servicios']
            .map(k=>k==='mascotas'&&inferida?null:r?.[k]??null));
    };
    const idCambio=x=>'cambio:'+hash(JSON.stringify([x.tipo,firmaReservaCambio(x.anterior),firmaReservaCambio(x.actual),x.cambios||[],x.evidencia||null]));
    function firmaAvisoCancelacion(item){
        if(item?.tipo!=='cancelacion')return null;
        const r=item.anterior;
        const nombre=String(r?.titular||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
        const cabana=Number(r?.cabana);
        if(!nombre||!Number.isInteger(cabana)||cabana<1||!r.fecha_checkin||!r.fecha_checkout)return item.id||null;
        return JSON.stringify([nombre,cabana,r.fecha_checkin,r.fecha_checkout]);
    }
    async function leerCierresCancelacion(){
        return new Set(lista(await root.HAIKU_LIBRO_RESERVA_V1?.leerAvisosCancelacionCerrados?.()));
    }
    const sinAvisosCerrados=(cambios,cierres)=>cambios.filter(x=>!cierres.has(firmaAvisoCancelacion(x)));
    function extraerCambiosDetectados(resultado={},generacion=null){
        const detectado=resultado.generado_en||new Date().toISOString();
        const meta=x=>({detectado_generacion:x.detectado_generacion??generacion,detectado_en:x.detectado_en||detectado});
        return [
            ...lista(resultado.modificadas).map(x=>({...meta(x),tipo:'modificacion',anterior:structuredClone(x.anterior),actual:structuredClone(x.actual),cambios:structuredClone(x.cambios)})),
            ...lista(resultado.nuevas).map(x=>({...meta(x),tipo:'nueva',anterior:null,actual:structuredClone(x.actual),cambios:structuredClone(lista(x.cambios))})),
            ...lista(resultado.ya_no_aparecen).map(x=>({...meta(x),tipo:'retiro',anterior:structuredClone(x.anterior),actual:null,cambios:[]})),
            ...lista(resultado.cancelaciones_confirmadas).map(x=>({...meta(x),tipo:'cancelacion',anterior:structuredClone(x.anterior),actual:null,cambios:[],evidencia:structuredClone(x.evidencia)}))
        ].map(x=>({...x,id:idCambio(x)}));
    }
    function mismaInstantanea(a,b){return firmaReservaCambio(a)===firmaReservaCambio(b);}
    function fusionarHistorialCambios(registro,resultado,generacion){
        const cambios=lista(registro?.cambios).map(x=>structuredClone(x)),nuevos=extraerCambiosDetectados(resultado,generacion);
        const previos=new Set(cambios);
        for(const nuevo of nuevos){
            if(cambios.some(x=>x.id===nuevo.id||lista(x.ids_detectados).includes(nuevo.id)))continue;
            // También puede estar guardada solo la lectura intermedia, con el
            // perro ya reconocido y el id calculado antes de estabilizarlo.
            if(nuevo.tipo==='nueva'&&!nuevo.cambios.length&&nuevo.actual?.mascotas_por_perro===true&&
                cambios.some(x=>x.tipo==='nueva'&&!x.anterior&&!lista(x.cambios).length&&
                    x.actual?.mascotas_por_perro===true&&JSON.stringify(x.actual)===JSON.stringify(nuevo.actual)))continue;
            const candidatos=cambios.filter(x=>previos.has(x)&&x.actual&&nuevo.anterior&&mismaInstantanea(x.actual,nuevo.anterior));
            if(candidatos.length!==1){cambios.push(nuevo);continue;}
            const [anterior]=candidatos,indice=cambios.indexOf(anterior);
            previos.delete(anterior);
            // Abrir otra vez el informe de una versión ya fusionada no repite su cambio.
            const ids_detectados=[...new Set([anterior.id,...lista(anterior.ids_detectados),nuevo.id])];
            if(['cancelacion','retiro'].includes(nuevo.tipo)){cambios[indice]={...nuevo,ids_detectados};continue;}
            const deteccion={detectado_en:nuevo.detectado_en,detectado_generacion:nuevo.detectado_generacion,ids_detectados};
            const porCampo=new Map(lista(anterior.cambios).map(x=>[x.campo,structuredClone(x)]));
            for(const cambio of lista(nuevo.cambios)){
                const previo=porCampo.get(cambio.campo);
                porCampo.set(cambio.campo,previo?{...cambio,antes:previo.antes}:structuredClone(cambio));
            }
            const fusion={...anterior,...deteccion,actual:nuevo.actual,cambios:[...porCampo.values()]};
            if(fusion.tipo==='nueva'&&porCampo.has('fecha_checkout')&&porCampo.has('notas_importantes')){
                // Se pierde la versión previa al fusionar un alta. Comprobar
                // antes si la ampliación suprimió alguna indicación de recepción.
                const node=typeof module!=='undefined'&&module.exports&&typeof require==='function';
                const memoria=root.HAIKU_LIBRO_MEMORIA_CUENTA_V1||(node&&require('./haiku-libro-memoria-cuenta-v1.js'));
                const semantica=root.HAIKU_LIBRO_SEMANTICA||(node&&require('./haiku-libro-semantica-v1.js'));
                fusion.ampliacionComprobada=!lista(anterior.cambios).length&&!anterior.ids_detectados?.length&&
                    memoria?.comprobarAmpliacion?.(nuevo,semantica)===true;
            }
            fusion.id=idCambio(fusion);cambios[indice]=fusion;
        }
        return {version:1,actualizado_en:new Date().toISOString(),cambios,
            ...(registro?.ultima_lectura?{ultima_lectura:registro.ultima_lectura}:{})};
    }
    function cambioPendiente(cambio={},vigente=true){
        const campo=cambio.campo||'Dato',antes=cambio.antes,ahora=cambio.ahora;
        const etiqueta=etiquetas[campo]||campo.replace(/_/g,' ');
        const actual=vigente?'Ahora en el Libro':'Última lectura guardada';
        if(/notas|observaciones_libro|pagos_pendientes|servicios/i.test(campo)){
            const d=root.HAIKU_LIBRO_DIFERENCIAS_V1?.detallarCambio?.(cambio);
            return `<dt>${escapar(etiqueta)}</dt><dd>Antes en el Libro: ${escapar(resumenNota(valor(antes)))}<br>${actual}: ${escapar(resumenNota(valor(ahora)))}${d?`<br>Agregado: ${escapar(resumenNota(valor(d.agregados)))}<br>Retirado: ${escapar(resumenNota(valor(d.retirados)))}`:''}<br>En Proyecto H: ${escapar(resumenNota(explicar(cambio.proyecto)))}</dd>`;
        }
        return `<dt>${escapar(etiqueta)}</dt><dd>${sensible(campo)?'Este dato cambió en el Libro. No se muestra aquí por privacidad.':`Antes en el Libro: ${escapar(valor(antes,campo))}<br>${actual}: ${escapar(valor(ahora,campo))}<br>En Proyecto H: ${escapar(valor(cambio.proyecto,campo))}`}</dd>`;
    }
    function comparacionEstadiaPendiente(item){
        const {anterior,actual,sistema}=item;
        if(!actual)return '';
        const candidatos=lista(item.revision?.candidatos);
        const posible=!sistema&&candidatos.length===1?candidatos[0]:null;
        const fechasDistintas=(a,b)=>a&&b&&a.fecha_checkin&&a.fecha_checkout&&b.fecha_checkin&&b.fecha_checkout&&
            (a.fecha_checkin!==b.fecha_checkin||a.fecha_checkout!==b.fecha_checkout);
        const cambioLibro=fechasDistintas(anterior,actual)&&lista(item.cambios).some(c=>['fecha_checkin','fecha_checkout'].includes(c.campo));
        if(!cambioLibro&&!fechasDistintas(posible,actual))return '';
        const fila=(etiqueta,r)=>{
            const noches=(Date.parse(r.fecha_checkout)-Date.parse(r.fecha_checkin))/86400000;
            const duracion=r.tipo_estadia==='full_day'?' · Full Day':Number.isInteger(noches)&&noches>0
                ?` · ${noches} noche${noches===1?'':'s'}`:'';
            const titular=r===posible&&normalizar(r.titular)!==normalizar(actual.titular)&&r.titular?`${r.titular} · `:'';
            return `<p><strong>${etiqueta}</strong><br>${escapar(`${titular}CAB ${r.cabana??'—'} · ${fecha(r.fecha_checkin)} → ${fecha(r.fecha_checkout)}${duracion}`)}</p>`;
        };
        const fuente=item.fuente_vigente&&item.fuente_vigente.estado!=='verificada'
            ?'Última lectura del Libro':cambioLibro?'Ahora en el Libro':'En el Libro';
        return '<div class="haku-pendiente-contexto">'+(cambioLibro?fila('Antes en el Libro',anterior):'')+
            fila(fuente,actual)+(posible?fila('Posible coincidencia en Proyecto H',posible)
                :sistema?.fecha_checkin&&sistema?.fecha_checkout?fila('En Proyecto H',sistema):'')+'</div>';
    }
    function explicarPendiente(item,generacion,fechasVisibles=false){
        const cambios=lista(item.cambios),r=item.actual||item.anterior||{};
        const motivos=lista(item.revision?.motivos).filter(x=>x!=='Elige cómo tratar esta reserva en la comparación.').map(explicar);
        const candidatos=lista(item.revision?.candidatos);
        const contexto=item.proyecto&&!['sin_coincidencia','sin coincidencia','ambigua'].includes(item.proyecto)?explicar(item.proyecto):'';
        const manual=esAdministrador()&&(item.preparacion||revisionServiciosPendiente(item,generacion));
        if(item.tipo==='retiro')return {encontro:item.fuente_vigente?.estado==='ausencia_verificada'?'Ya no aparece en el Libro.':'Posible retiro del Libro por revisar.',
            motivo:contexto||item.fuente_vigente?.motivo||'Falta verificar la cobertura y la continuidad.',
            paso:item.sistema?'Abre «Ver reserva» y resuelve el caso mediante el flujo manual autorizado. No se cancelará automáticamente.':
                'Conserva la revisión hasta acreditar la ausencia. No se incorporará una propuesta obsoleta.'};
        if(item.tipo==='cancelacion')return {
            encontro:'La reserva figura cancelada en el Libro.',
            motivo:`En Proyecto H: ${valor(item.proyecto,'estado_operativo').replace(/\.+$/,'')}. La cancelación aún necesita confirmación.`,
            paso:esAdministrador()&&revisionCancelacionPendiente(item,generacion)
                ?'Abre «Aprobación manual» para revisar la reserva y confirmar la cancelación.'
                :'Revisa la reserva en Proyecto H antes de confirmar su cancelación.'
        };
        if(item.tipo==='nueva'&&item.accionable)return {
            encontro:'Falta incorporar esta reserva en Proyecto H.',motivo:'Los datos permiten preparar su registro.',
            paso:'Pulsa «Revisar cambios» al final del informe para revisarla y confirmar su incorporación.'
        };
        if(item.revision?.conflictoRutAlta)return {
            encontro:item.revision.conflictoRutAlta,
            paso:'Después de comprobar los datos, pulsa «Volver a revisar».'
        };
        if(!item.sistema){
            const candidato=candidatos.length===1?candidatos[0]:null;
            const mismasFechas=candidato&&r.fecha_checkin===candidato.fecha_checkin&&r.fecha_checkout===candidato.fecha_checkout;
            const mismaUbicacion=mismasFechas&&Number(r.cabana)===Number(candidato.cabana);
            const encontro=contexto|| (mismaUbicacion
                ?item.revision?.categoria==='modificacion_titular'
                    ?'Hay otra reserva con la misma cabaña y fechas, pero los datos del huésped no coinciden.'
                    :'Encontré una reserva con la misma cabaña y fechas, pero hay datos del Libro por aclarar.'
                :candidato?`Encontré una posible reserva en Proyecto H con ${mismasFechas?'otra cabaña':'fechas distintas'}.`
                :candidatos.length>1?'Encontré varias reservas posibles. No puedo elegir una sin tu revisión.'
                :item.proyecto==='sin_coincidencia'?'No encontré esta reserva en Proyecto H, pero faltan datos válidos para incorporarla.'
                :'No pude identificar con certeza esta reserva en Proyecto H.');
            const detalle=candidato&&!fechasVisibles?`${candidato.titular||'Sin nombre'} · CAB ${candidato.cabana??'—'} · ${fecha(candidato.fecha_checkin)} al ${fecha(candidato.fecha_checkout)}.`:'';
            return {encontro,motivo:[detalle,...motivos].filter(Boolean).join(' ')||'La incorporación queda detenida hasta aclarar este caso.',
                paso:candidatos.length||contexto?'Busca esta reserva en «Reservas» y comprueba si corresponde. Después pulsa «Volver a revisar».':'Revisa los datos indicados en el Libro y pulsa «Volver a revisar».'};
        }
        const frases=[];
        for(const c of cambios){
            if(fechasVisibles&&['fecha_checkin','fecha_checkout','noches'].includes(c.campo))continue;
            if(['fecha_checkin','fecha_checkout'].includes(c.campo))frases.push(`La ${c.campo==='fecha_checkin'?'entrada':'salida'} cambió del ${fecha(c.antes)} al ${fecha(c.ahora)}.`);
            else if(c.campo==='noches'&&cambios.some(x=>['fecha_checkin','fecha_checkout'].includes(x.campo)))frases.push(`Pasa de ${valor(c.antes)} noche${Number(c.antes)===1?'':'s'} a ${valor(c.ahora)}.`);
            else if(c.campo==='servicios')frases.push('Hay cambios en los servicios o sus notas.');
            else if(['notas_importantes','observaciones_libro'].includes(c.campo))frases.push('Cambió una nota de la reserva.');
            else if(c.campo==='pagos_pendientes')frases.push('Cambió una nota sobre pagos pendientes.');
            else if(sensible(c.campo))frases.push(`Cambió el dato «${etiquetas[c.campo]||c.campo}».`);
            else frases.push(`${etiquetas[c.campo]||c.campo}: ${valor(c.antes,c.campo)} → ${valor(c.ahora,c.campo)}.`);
        }
        let motivo,paso;
        if(item.requiereConfirmarEstadia){
            motivo='La estadía existente requiere confirmación para aplicar el cambio del Libro.';
            paso=manual?'Abre «Aprobación manual» y revisa el origen y el destino.':'Abre «Ver reserva» y comprueba la estadía con el Libro.';
        }else if(item.accionable){
            motivo='Este cambio todavía no está guardado en Proyecto H.';
            paso=manual?'Falta tu confirmación. Abre «Aprobación manual» para revisar y guardar el cambio.':'Pulsa «Revisar cambios» al final del informe para revisar y confirmar el cambio.';
        }else if(revisionServiciosPendiente(item,generacion)){
            motivo=cambios.filter(c=>c.campo==='servicios').map(c=>explicar(c.proyecto)).filter(Boolean).join(' ')||'Falta comprobar qué servicios o notas deben guardarse.';
            paso=manual?'Abre «Aprobación manual» para revisar solo los servicios y notas de esta reserva.':'Abre «Ver reserva» para comprobar sus servicios y notas.';
        }else{
            motivo=motivos.join(' ')||cambios.filter(c=>!c.accionable).map(c=>explicar(c.proyecto)).filter(x=>typeof x==='string').join(' ')||'No puedo preparar este cambio con los datos disponibles.';
            if(cambios.some(c=>c.campo==='noches'&&!c.accionable))motivo='La cantidad de noches no coincide con las fechas o falta un cambio de entrada o salida que la explique.';
            paso='Abre «Ver reserva», comprueba estos datos con el Libro y pulsa «Volver a revisar».';
        }
        return {encontro:(frases.slice(0,2).join(' ')||(fechasVisibles?'El Libro cambió las fechas de la estadía.':''))+(frases.length>2?` Hay ${frases.length-2} cambio${frases.length===3?'':'s'} más en el detalle.`:''),motivo,paso};
    }
    function detallePendiente(item,generacion,fechasVisibles){
        if(item.alertaSalida)return '<p><strong>'+escapar(motivoRevision(item))+'</strong></p><p>Comprueba la salida en la ficha y vuelve a revisar el Libro.</p>';
        if(item.alertaOcupacion)return '<p><strong>'+escapar(item.alertaOcupacion)+'</strong></p><p>Revisa la ocupación en la ficha y vuelve a comprobar el Libro. Los demás cambios se conservan.</p>';
        if(item.alertaMemoria)return '<p><strong>'+escapar(item.alertaMemoria)+'</strong></p>';
        const e=explicarPendiente(item,generacion,fechasVisibles);
        const c=item.contexto,avisos=lista(c?.avisos),hechos=lista(c?.hechos);
        const pendienteFuente=avisos.find(x=>['libro_no_verificado','cancelada_en_libro'].includes(x.codigo));
        const contradiccion=avisos.find(x=>['noches_contradictorias','cambio_en_ambas_fuentes','promocion_segunda_noche'].includes(x.codigo));
        const financiero=avisos.find(x=>['noche_con_cobro','cobros_no_comprobados'].includes(x.codigo));
        const historia=root.HAIKU_LIBRO_CONTEXTO_V1?.fraseHistorial(c?.historial);
        if(pendienteFuente){e.encontro=pendienteFuente.codigo==='cancelada_en_libro'?'El Libro actual la muestra cancelada.':'Hay un aviso anterior de esta reserva.';e.motivo=pendienteFuente.texto;e.paso='Comprueba dónde está esta reserva en el Libro actual y pulsa «Volver a revisar».';}
        else if(contradiccion){e.motivo=contradiccion.texto;e.paso='Aclara ese dato en el Libro antes de incorporar el cambio.';}
        else if(financiero){e.motivo=financiero.texto;e.paso='El cambio de fechas debe conservar el precio acordado. Revisa su efecto en los cobros antes de confirmarlo.';}
        const servicios=lista(c?.servicios).filter(x=>x.estado!=='en_sistema');
        const detallesServicios=servicios.slice(0,2).map(x=>`${x.concepto}${x.hora?' · '+x.hora:''}: ${x.estado==='faltante'?'falta registrar.':resumenNota(explicar(x.razon))||'falta aclarar sus datos.'}`);
        if(servicios.length>2)detallesServicios.push(`${servicios.length-2} servicio${servicios.length===3?'':'s'} más en la comparación.`);
        const principal=pendienteFuente||contradiccion||financiero;
        // Servicios, notas y la columna de cobros pueden describir la misma
        // prestación. Mostrar una sola conclusión por elemento comprobado.
        if(!principal&&!item.revision?.conflictoRutAlta&&(lista(c?.servicios).length||lista(c?.notas).length))
            return detalleOperativo(item,generacion,historia,fechasVisibles);
        if(!principal&&detallesServicios.length&&lista(item.cambios).every(x=>x.campo==='servicios'))e.motivo='';
        const contexto=[...hechos.filter(x=>!x.startsWith('Corregir las fechas')),...detallesServicios,historia,
            ...avisos.filter(x=>x!==principal).map(x=>x.texto)].filter(Boolean);
        return `<div class="haku-pendiente-explicacion"><p><strong>${escapar(e.encontro)}</strong></p>`+
            (contexto.length?`<div class="haku-pendiente-contexto">${contexto.map(x=>`<p>${escapar(x)}</p>`).join('')}</div>`:'')+
            (e.motivo?`<p>${escapar(e.motivo)}</p>`:'')+`<p class="haku-pendiente-estado">${escapar(e.paso)}</p></div>`+
            (item.tipo==='modificacion'?`<details class="haku-pendiente-comparacion"><summary>${pendienteFuente?'Ver última comparación guardada':'Ver comparación de datos'} (${lista(item.cambios).length})</summary><dl>${lista(item.cambios).map(cambio=>cambioPendiente(cambio,!pendienteFuente)).join('')}</dl>${c?.calendario?`<p>Celdas revisadas: ${escapar(c.calendario.hoja)} · ${escapar(c.calendario.rango)}${c.calendario.siguiente_libre?.celda?`. LIBRE: ${escapar(c.calendario.siguiente_libre.celda)}`:''}.</p>`:''}</details>`:'');
    }
    const razonesServicio=s=>[...new Set([...String(s.razon||'').split(' · '),...lista(s.razones)])].filter(Boolean);
    function motivoServicio(s){
        if(s.estado==='en_sistema')return 'Ya registrado.';
        if(s.estado==='faltante')return 'Falta agregarlo a Proyecto H.';
        const motivos=razonesServicio(s);
        const sinFecha=motivos.some(x=>/^Falta una fecha inequívoca del servicio/.test(x));
        const breves=motivos.map(x=>{
            if(/^Falta una fecha inequívoca del servicio/.test(x))return 'Falta indicar el día.';
            if(x==='Falta fecha u hora para comprobar el servicio existente sin adivinar.')return sinFecha?'Falta indicar el día.':
                s.hora?'Falta indicar el día.':s.fecha?'Falta indicar la hora.':'Faltan el día y la hora.';
            return explicar(x);
        }).filter(Boolean);
        return [...new Set(breves)].join(' ')||'Falta aclarar sus datos.';
    }
    function detalleOperativo(item,generacion,historia,fechasVisibles){
        const c=item.contexto,servicios=lista(c.servicios),notas=lista(c.notas);
        const operativos=new Set(['servicios','notas_importantes','observaciones_libro','pagos_pendientes']);
        const otros=lista(item.cambios).filter(x=>!operativos.has(x.campo));
        const tituloServicio=s=>[String(s.concepto||'Servicio').replace(/^./,x=>x.toUpperCase())+
            (/masaje/i.test(s.tipo||s.concepto)&&Number(s.cantidad)>1?` ×${s.cantidad}`:''),
            s.fecha?fecha(s.fecha):'',lista(s.turnos).join(' y ')||String(s.hora||'').slice(0,5)].filter(Boolean).join(' · ');
        const bloques=servicios.map(s=>`<p><strong>${escapar(tituloServicio(s))}</strong><br>${escapar(motivoServicio(s))}</p>`);
        for(const n of notas)bloques.push(`<p><strong>Nota · ${n.estado==='en_sistema'?'ya guardada':n.estado==='faltante'?'falta guardar':'por revisar'}</strong><br>${escapar(resumenNota(n.texto))}</p>`);
        // Conservar las notas independientes. La glosa de cobro no acredita un
        // pago: si ya está desglosada como servicio, no es otro pendiente.
        const canon=t=>normalizar(t).replace(/[^a-z0-9]/g,'');
        const evidencias=[...servicios.map(s=>s.texto),...notas.map(n=>n.texto)].filter(Boolean).map(canon);
        const textos=new Set();
        for(const cambio of lista(item.cambios).filter(x=>operativos.has(x.campo)&&x.campo!=='servicios')){
            for(const raw of lista(Array.isArray(cambio.ahora)?cambio.ahora:[cambio.ahora])){
                if(typeof raw!=='string'||!raw.trim())continue;
                for(const fragmento of raw.split(/\s*\/\/\s*/).filter(Boolean)){
                    const key=canon(fragmento);
                    if(!key||textos.has(key)||evidencias.some(x=>x.includes(key)||key===x))continue;
                    textos.add(key);
                    bloques.push(`<p><strong>${cambio.campo==='pagos_pendientes'?'Nota de cobro':'Nota'} · por revisar</strong><br>${escapar(resumenNota(fragmento))}</p>`);
                }
            }
        }
        const extra=[...lista(c.hechos),historia,...lista(c.avisos).map(x=>x.texto)].filter(Boolean);
        const explicacion=otros.length?explicarPendiente({...item,cambios:otros},generacion,fechasVisibles).encontro:'';
        const accion=esAdministrador()&&(item.requiereConfirmarEstadia&&item.preparacion||revisionServiciosPendiente(item,generacion))
            ?'Revisa estos datos en «Aprobación manual».' : 'Revisa estos datos en «Ver reserva».';
        // El detalle conserva la evidencia original una sola vez, sin repetir
        // diagnósticos, columnas vacías ni llamar pagos a las notas de cobro.
        const fuentes=[...new Set([...servicios.map(s=>s.texto),...notas.map(n=>n.texto),
            ...lista(item.cambios).filter(x=>operativos.has(x.campo)&&x.campo!=='servicios')
                .flatMap(x=>Array.isArray(x.ahora)?x.ahora:[x.ahora])]
            .filter(x=>typeof x==='string'&&x.trim()).flatMap(x=>x.split(/\s*\/\/\s*/)).filter(Boolean))];
        return '<div class="haku-pendiente-explicacion">'+
            (explicacion?`<p><strong>${escapar(explicacion)}</strong></p>`:'')+
            `<div class="haku-pendiente-contexto">${bloques.join('')}${extra.map(x=>`<p>${escapar(x)}</p>`).join('')}</div>`+
            `<p class="haku-pendiente-estado">${escapar(accion)}</p></div>`+
            (fuentes.length||otros.length?`<details class="haku-pendiente-comparacion"><summary>Ver detalle del Libro</summary>${fuentes.map(x=>`<p>${escapar(resumenNota(x))}</p>`).join('')}${otros.length?`<dl>${otros.map(x=>cambioPendiente(x)).join('')}</dl>`:''}</details>`:'');
    }
    function revisionServiciosPendiente(item,generacion){
        if(generacion==null||item?.tipo!=='modificacion'||item.requiereConfirmarEstadia||!item.actual||!item.sistema?.reserva_id||
            !lista(item.cambios).some(c=>c.campo==='servicios'))return null;
        // Abrir sólo esta ficha con el lector y la confirmación de servicios existentes.
        return {reservas:[item.actual],generacion,idsIngreso:item.idsIngreso};
    }
    function revisionCancelacionPendiente(item,generacion){
        return item?.tipo==='cancelacion'&&Boolean(item.anterior)&&generacion!=null&&item.fuente_vigente?.estado!=='no_disponible';
    }
    const claveCaso=item=>String(item?.id||JSON.stringify([item?.tipo,item?.actual?.id,item?.actual?.titular,
        item?.actual?.cabana,item?.actual?.fecha_checkin,item?.actual?.fecha_checkout,item?.anterior?.id]));
    // La presentación agrupa avisos, sin tocar sus índices, identidad,
    // comprobantes ni la lista que se volverá a validar antes de confirmar.
    function agruparRevisiones(items){
        const grupos=new Map(), resultado=[];
        for (const [indice,item] of items.entries()) {
            const r=item.actual, clave=item.tipo==='nueva' && !item.accionable && !item.sistema &&
                !item.alertaOcupacion && item.altaSinCoincidencia && !r?.huespedes_total &&
                r?.huespedes_grupo && !r.ocupacion_contradictoria && r.reparto_grupo?.clave;
            const bloque=clave && grupos.get(clave);
            if(bloque)bloque.push([indice,item]);
            else {
                const nuevo=[[indice,item]];resultado.push(nuevo);if(clave)grupos.set(clave,nuevo);
            }
        }
        return resultado;
    }
    function renderizarPendientes(pendientes={}){
        const items=lista(pendientes.items),accionables=items.filter(x=>x.accionable).length;
        const grupos=agruparRevisiones(items);
        let html='<section class="haku-libro-pendientes haku-pendientes-compactos haku-actualizacion-sites__historial" aria-label="Qué falta resolver en Proyecto H"><header class="haku-actualizacion-sites__historial-head"><div><span>DEL LIBRO A PROYECTO H</span><strong>Qué falta resolver en Proyecto H</strong></div><span class="haku-actualizacion-sites__chip">'+(pendientes.sinVerificar?'Por comprobar':'Revisado en Proyecto H')+'</span></header>';
        if(pendientes.sinVerificar)html+='<p class="haku-libro-pendientes-error">Conservé los pendientes. Falta comprobarlos en Proyecto H.</p>';
        if(!items.length)html+='<p class="haku-libro-sin-pendientes"><strong>No quedan cambios pendientes en este informe.</strong></p>';
        else{
            html+=`<div class="haku-actualizacion-sites__historial-metricas"><div><span>Casos pendientes</span><strong>${grupos.length}</strong></div><div><span>Listos para tu revisión</span><strong>${accionables}</strong></div></div>`;
            html+=`<p class="haku-pendientes-resumen">Hay ${grupos.length} caso${grupos.length===1?'':'s'} por resolver. ${accionables?`Puedes revisar ${accionables} con «Revisar cambios» antes de guardarlos.`:'Revisa los detalles de cada caso.'} Nada se guarda sin tu confirmación.${pendientes.revisionServicios?.reservas?.length?' Para los servicios y las notas, pulsa «Revisar servicios y notas».':''}</p>`;
            // Mantener todas las acciones por índice. Los cierres no desaparecen
            // y las diferencias que requieren una decisión se ven primero.
            const secciones = [
                ['Requieren revisión', []], ['Listos para revisar en conjunto', []], ['Estadías terminadas', []]
            ];
            for(const grupo of grupos){
                const item=grupo[0][1];
                const finalizada=item.sistema?.estado_operativo==='checked_out' && !item.alertaOcupacion &&
                    !['cancelacion','retiro'].includes(item.tipo);
                secciones[finalizada?2:item.accionable?1:0][1].push(grupo);
            }
            for(const [titulo,filas] of secciones){
              if(!filas.length)continue;
              const plegable=grupos.length>4;
              if(plegable)html+='<details class="haiku-pendientes-seccion" '+(filas===secciones[0][1]?'open':'')+'><summary>'+titulo+' ('+filas.length+')</summary>';
              for(const grupo of filas){
              if(grupo.length>1){
                const r=grupo[0][1].actual;
                html+='<details class="haku-pendiente-item haiku-reparto-grupo" data-haku-caso="'+escapar('grupo-'+r.reparto_grupo.clave)+'"><summary>'+
                    escapar(r.titular)+' · '+escapar(r.huespedes_grupo)+' huéspedes · Cabañas '+escapar(grupo.map(([,i])=>i.actual.cabana).join(', '))+
                    '</summary><p>'+escapar(fecha(r.fecha_checkin))+' · Un solo grupo. Falta indicar cuántas personas van a cada cabaña.</p>';
              }
              for(const [indice,registro] of grupo){
                const item=registro.tipo==='modificacion'&&registro.proyecto&&!registro.sistema?
                    {...registro,cambios:lista(registro.cambios).map(c=>({...c,proyecto:registro.proyecto}))}:registro;
                const r=item.actual||item.anterior||{};
                const revisionManual=item.preparacion||revisionServiciosPendiente(item,pendientes.generacion)||
                    revisionCancelacionPendiente(item,pendientes.generacion);
                const etiqueta=item.detectado_generacion===pendientes.generacion?'DE ESTA ACTUALIZACIÓN':'PENDIENTE DE UNA ACTUALIZACIÓN ANTERIOR';
                const comparacionEstadia=comparacionEstadiaPendiente(item);
                const estadia=comparacionEstadia||`<p>Entrada: ${escapar(fecha(r.fecha_checkin))} · Salida: ${escapar(fecha(r.fecha_checkout))}${r.tipo_estadia==='full_day'?' · Full Day':''}</p>`;
                html+=`<details class="haku-pendiente-item haku-actualizacion-sites__pendiente ${item.accionable?'':'haku-actualizacion-sites__pendiente--revision'}" data-haku-caso="${escapar(claveCaso(item))}"><summary><span>CAB ${escapar(r.cabana??'—')} · ${escapar(r.titular||'Nombre no indicado')}${item.alertaOcupacion?' · Revisar huéspedes':''}</span><span aria-hidden="true">⌄</span></summary><div class="haku-pendiente-detalle" data-haku-detalle="${indice}"><small>${etiqueta}</small>${estadia}${detallePendiente(item,pendientes.generacion,Boolean(comparacionEstadia))}<div class="haku-actualizacion-sites__historial-acciones" style="padding:0;border:0">${item.sistema?.reserva_id?`<button type="button" class="haku-actualizacion-sites__boton" data-haku-ver-reserva="${indice}">Ver reserva</button>`:''}${esAdministrador()&&revisionManual?`<button type="button" class="haku-actualizacion-sites__boton haiku-incorporacion-manual-accion" data-haku-aprobar-pendiente="${indice}">Aprobación manual</button>`:''}</div></div></details>`;
              }
              if(grupo.length>1)html+='</details>';
              }
              if(plegable)html+='</details>';
            }
        }
        const resueltos=lista(pendientes.resueltosDetalle);
        if(resueltos.length)html+=`<details class="haku-pendientes-resueltos"><summary>Ya resueltos (${resueltos.length})</summary>`;
        for(const [indice,item] of resueltos.entries()){
            const r=item.actual||item.anterior||{};
            html+=`<details class="haku-pendiente-item haku-actualizacion-sites__pendiente" data-haku-caso="${escapar(claveCaso(item))}"><summary><span>CAB ${escapar(r.cabana??'—')} · ${escapar(r.titular||'Nombre no indicado')}</span><span aria-hidden="true">⌄</span></summary><div class="haku-pendiente-detalle">`;
            if(item.motivo==='propuesta_retirada'){
                html+='<small>PROPUESTA RETIRADA</small><p>Ya no aparece en el Libro y no existe una estadía asociable en Proyecto H. Se retiró el alta obsoleta sin modificar reservas ni cobros.</p></div></details>';continue;
            }
            if(item.motivo==='reserva_reaparecida'){
                html+='<small>AVISO DE RETIRO CERRADO</small><p>La fuente vigente confirma que la misma reserva reapareció. Se cerró el retiro obsoleto; esto no incorpora ni modifica la reserva en Proyecto H.</p></div></details>';continue;
            }
            if(item.motivo==='aviso_cancelacion_cerrado'){
                html+=`<small>AVISO CERRADO</small><p>Reserva nunca ingresada en Proyecto H.</p><p>Entrada: ${escapar(fecha(r.fecha_checkin))} · Salida: ${escapar(fecha(r.fecha_checkout))}</p></div></details>`;
                continue;
            }
            const noShow=/no[\s_-]*show/i.test(`${item.sistema?.estado_reserva} ${item.sistema?.estado_operativo}`);
            const coincide=item.motivo==='ya_coincide',canceladaLibro=item.motivo==='cancelada_en_libro';
            html+=`<small>YA COMPROBADA EN PROYECTO H</small><p><strong>${canceladaLibro?'Cancelada en el Libro. No corresponde incorporarla.':coincide?'El Libro actual y Proyecto H ya coinciden.':noShow?'Ya registrada como «No se presentó».':'Ya registrada y cancelada.'}</strong></p><p>${canceladaLibro?'La encontré en Cancelaciones y no hay una estadía vigente compatible en Proyecto H.':coincide?`Entrada ${escapar(fecha(r.fecha_checkin))} · Salida ${escapar(fecha(r.fecha_checkout))}. El aviso anterior ya no requiere cambios.`:'Coinciden el huésped, la cabaña y las fechas. No hace falta incorporarla otra vez.'}</p>${coincide?'':`<p class="haku-pendiente-estado">${canceladaLibro?'Pendiente cerrado sin modificar la reserva ni sus cobros.':'Se conserva su estado. No necesitas aprobar nada para este aviso.'}</p>`}${item.sistema?.reserva_id?`<div class="haku-actualizacion-sites__historial-acciones" style="padding:0;border:0"><button type="button" class="haku-actualizacion-sites__boton" data-haku-ver-resuelta="${indice}">Ver reserva</button></div>`:''}</div></details>`;
        }
        if(resueltos.length)html+='</details>';
        html+='<div class="haku-libro-pendientes-acciones haku-actualizacion-sites__historial-acciones"><button type="button" class="haku-libro-revalidar haku-actualizacion-sites__boton" data-haku-revalidar-proyecto>Volver a revisar</button>';
        if(items.some(x=>x.accionable)&&pendientes.preparacion?.reservas?.length)html+='<button type="button" class="haku-libro-preparar haku-actualizacion-sites__boton haku-actualizacion-sites__boton--primario" data-haku-preparar-pendientes>Revisar cambios</button>';
        if(pendientes.revisionServicios?.reservas?.length)html+='<button type="button" class="haku-actualizacion-sites__boton" data-haku-revisar-servicios>Revisar servicios y notas</button>';
        return html+'</div></section>';
    }
    function crearCache(comparar, generacion, diaActual = () => undefined) {
        let cache, pendiente, pendienteGeneracion, pendienteRevision, pendienteDia, revision = 0;
        return {
            invalidar() { revision++; cache = undefined; },
            async obtener() {
                const g = generacion(), rev = revision, dia = diaActual();
                if (pendiente) {
                    if (pendienteGeneracion === g && pendienteRevision === rev && pendienteDia === dia) return pendiente;
                    // Una generación nueva espera la anterior, pero nunca reutiliza su resultado.
                    try { await pendiente; } catch (_) {}
                    return this.obtener();
                }
                if (g != null && cache?.generacion === g && cache.dia === dia) return cache.resultado;
                pendienteGeneracion = g; pendienteRevision = rev; pendienteDia = dia;
                pendiente = Promise.resolve().then(()=>comparar(dia)).then(resultado => {
                    const origen = resultado.libro_actual?.generacion ?? g;
                    generacionesResultado.set(resultado, origen);
                    // El solicitante termina su lectura; una versión antigua nunca
                    // se reutiliza como vigente ni habilita las acciones de escritura.
                    if (rev === revision && origen === generacion() && dia === diaActual() && origen != null && ['ok','sin_cambios','sin_linea_base','parcial'].includes(resultado.estado)) cache = {generacion:origen,dia,resultado};
                    return resultado;
                });
                try { return await pendiente; } finally { pendiente = undefined; }
            }
        };
    }
    function cambiosEnVentana(cambios, ventana) {
        if (!ventana) return cambios;
        const enRango = root.HAIKU_LIBRO_DIFERENCIAS_V1.reservaEnVentana;
        return cambios.filter(x=>enRango(x.actual,ventana)||enRango(x.anterior,ventana));
    }
    function crearCachePendientes(dependencias = {}) {
        let cache, fuente, pendiente, revision = 0;
        const soloAviso=dependencias.soloAviso===true;
        const memoria=dependencias.memoria===true;
        const generacionActual = dependencias.generacion || (()=>root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion);
        const leer = dependencias.leer || (()=>root.HAIKU_LIBRO_RESERVA_V1?.leerCambiosDetectados?.());
        const guardar = dependencias.guardar || ((registro,previo)=>root.HAIKU_LIBRO_RESERVA_V1?.guardarCambiosDetectados?.(registro,previo));
        const revalidarCambios = dependencias.revalidarCambios || ((cambios,opciones)=>root.HAIKU_LIBRO_CONSULTAS?.revalidarCambiosDetectados?.(cambios,root.haikuSupabase,opciones));
        const contextoActual = () => dependencias.contexto || root.HAIKU_LIBRO_CONTEXTO_V1;
        const validar = g => {
            if (g == null) throw new Error('No puedo comprobar a qué versión del Libro corresponde este informe. Pide uno nuevo.');
            if (generacionActual?.() !== g) throw Object.assign(new Error('Llegaron datos nuevos mientras comprobaba los pendientes. El informe se conserva.'),{lecturaCambiada:true});
        };
        return {
            invalidar() { revision++; cache = undefined; fuente = undefined; },
            async obtener(resultado,{revalidar=false,reintento=false}={}) {
                const origen=generacionInforme(resultado);
                if(origen==null)throw new Error('No puedo comprobar la versión de origen de este informe. Pide uno nuevo.');
                await root.HAIKU_LIBRO_RESERVA_V1?.listo?.();
                const g=generacionActual(),rev=revision; validar(g);
                const contexto=contextoActual();
                if(origen!==g&&!contexto?.actualizarDesdeLibro)throw new Error('El Libro cambió y no pude comprobar sus datos actuales. Conservé el informe; vuelve a revisar.');
                if (!revalidar && cache?.generacion===g && cache.informe===resultado) return cache.resultado;
                if (pendiente) {
                    try { await pendiente; } catch (_) {}
                    return this.obtener(resultado,{revalidar,reintento});
                }
                const cuenta=root.haikuSesion?.auth?.id;
                const comprobar=()=>{
                    validar(g);
                    if(rev!==revision||cuenta!==root.haikuSesion?.auth?.id||dependencias.vigente?.()===false)
                        throw Object.assign(new Error('Cambió la sesión o el informe.'),{lecturaCambiada:true});
                };
                const tarea=(async()=>{
                    const previo=soloAviso?{version:1,cambios:[]}:await leer()||{version:1,cambios:[]};
                    const cierres=await leerCierresCancelacion();
                    validar(g);
                    // La memoria lee la cola ya registrada. Nunca vuelve a insertar el
                    // último par de versiones al abrir o al comprobar un guardado.
                    comprobar();
                    let registro=memoria?{...previo,cambios:lista(previo.cambios)}:fusionarHistorialCambios(previo,resultado,origen);
                    let base=previo;
                    const ventana=resultado.ventana;
                    const cerrados=cambiosEnVentana(registro.cambios.filter(x=>cierres.has(firmaAvisoCancelacion(x))),ventana);
                    registro.cambios=sinAvisosCerrados(registro.cambios,cierres);
                    if(!soloAviso&&JSON.stringify(registro.cambios)!==JSON.stringify(lista(previo.cambios))){
                        await guardar(registro,previo);
                        base=registro;
                    }
                    validar(g);
                    // Las etapas del mismo aviso comparten las celdas ya cotejadas.
                    // Los resultados de Proyecto H se vuelven a comprobar tras cada guardado.
                    const enVentana=cambiosEnVentana(registro.cambios,ventana);
                    // No recortar los campos de una modificación mixta hasta haberla
                    // contrastado completa. Nunca descartar por estar fuera del período.
                    const cambios=memoria?enVentana.filter(x=>esCandidatoMemoria(x,resultado.hoy)):enVentana;
                    const version=dependencias.reutilizarFuente&&root.HAIKU_LIBRO_RESERVA_V1?.estado?.().version;
                    const firma=version&&contexto?JSON.stringify([cambios,ventana]):null;
                    let vigentes;
                    if(firma&&fuente?.contexto===contexto&&fuente.generacion===g&&fuente.version===version&&fuente.firma===firma){
                        vigentes=structuredClone(fuente.vigentes);
                    }else{
                        vigentes=contexto?await contexto.actualizarDesdeLibro(cambios,undefined,{ventana}):cambios;
                        vigentes=cambiosEnVentana(vigentes,ventana);
                        validar(g);
                        if(firma&&rev===revision&&root.HAIKU_LIBRO_RESERVA_V1?.estado?.().version===version){
                            fuente={contexto,generacion:g,version,firma,vigentes:structuredClone(vigentes)};
                        }
                    }
                    validar(g);
                    // Las referencias recuperadas de la cuenta sólo participan
                    // en esta verificación, nunca se copian al historial local.
                    if(dependencias.integrarCuenta)vigentes=dependencias.integrarCuenta(vigentes);
                    // La proyección de una reserva nueva ya no tiene el cambio
                    // de fechas. Volver a descartar coincidencias en la anterior.
                    if(soloAviso&&dependencias.ampliaciones?.size)vigentes=vigentes.map(i=>{
                        const control=i.tipo==='nueva'&&dependencias.ampliaciones.get(i.actual?.id);
                        return control?{...i,...control}:i;
                    });
                    if(soloAviso&&dependencias.prepararRotulos&&vigentes.some(x=>x.actual?.tipo_estadia==='full_day')){
                        vigentes=await dependencias.prepararRotulos(vigentes);
                        comprobar();
                    }
                    const resultadoPendientes=memoria&&!vigentes.length?{items:[],resueltos:[]}:
                        await revalidarCambios(vigentes,{generacion:g,desdeBurbuja:memoria||soloAviso});
                    if(!resultadoPendientes)throw new Error('No pude revalidar los cambios detectados contra Proyecto H.');
                    if(contexto){
                        resultadoPendientes.items=await contexto.enriquecer(lista(resultadoPendientes.items),root.haikuSupabase,{
                            consultarHistorialYFinanzas:dependencias.consultarHistorialYFinanzas,
                            comparacion:{serviciosDetalle:resultadoPendientes.serviciosContexto,notasDetalle:resultadoPendientes.notasContexto}});
                        const porId=new Map(vigentes.map(x=>[x.id,x]));
                        resultadoPendientes.resueltos=[...new Set((resultadoPendientes.resueltos||[]).flatMap(id=>porId.get(id)?.ids_origen||[id]))];
                    }
                    validar(g);
                    const resueltos=new Set(lista(resultadoPendientes.resueltos));
                    const reemplazos=lista(resultadoPendientes.reemplazos).filter(x=>!resueltos.has(x.id));
                    if(resueltos.size||reemplazos.length){
                        registro={...registro,actualizado_en:new Date().toISOString(),cambios:[...new Map([
                            ...registro.cambios.filter(x=>!resueltos.has(x.id)),...reemplazos].map(x=>[x.id,x])).values()]};
                        comprobar();
                        if(!soloAviso)await guardar(registro,base);
                    }
                    if(cerrados.length){
                        resultadoPendientes.resueltos=[...resueltos,...cerrados.map(x=>x.id)];
                        resultadoPendientes.resueltosDetalle=[...lista(resultadoPendientes.resueltosDetalle),
                            ...cerrados.map(x=>({...x,motivo:'aviso_cancelacion_cerrado'}))];
                    }
                    const porId=new Map(lista(resultadoPendientes.items).map(x=>[x.id,x]));
                    Object.defineProperty(resultadoPendientes,'registrosAviso',{configurable:true,value:cambiosEnVentana([...vigentes,...reemplazos],ventana)
                        .filter(x=>!resueltos.has(x.id)).map(x=>porId.get(x.id)||x)});
                    resultadoPendientes.generacion=g;
                    if(resultadoPendientes.reservas?.length)Object.defineProperty(resultadoPendientes,'preparacion',{value:{
                        reservas:resultadoPendientes.reservas,comparacion:resultadoPendientes.comparacion,generacion:g,q:resultadoPendientes.q
                    },enumerable:false});
                    validar(g);
                    if (rev!==revision) throw Object.assign(new Error('La lectura se actualizó; el informe se conserva.'),{lecturaCambiada:true});
                    cache={generacion:g,informe:resultado,resultado:resultadoPendientes};
                    return resultadoPendientes;
                })();
                pendiente=tarea;
                try{return await tarea;}catch(error){
                    if(error.lecturaCambiada&&!reintento&&(!memoria||rev===revision)&&cuenta===root.haikuSesion?.auth?.id&&dependencias.vigente?.()!==false){
                        if(pendiente===tarea)pendiente=undefined;
                        return this.obtener(resultado,{revalidar:true,reintento:true});
                    }
                    throw error;
                }finally{if(pendiente===tarea)pendiente=undefined;}
            }
        };
    }
    let instalado = false, cacheCompartida, cachePendientesCompartida, observarDeteccion, insertarResultado, insertarIncorporacion, insertarRevisionAbonos;
    const origenAvisos = new WeakMap(), registroLeido = new WeakMap();
    const alcancesIncorporacion = new WeakMap(), alcancesPendientes = new WeakMap();
    function proyectarPendientesAviso(resultado,registros,{resueltos=false,sinVerificar=false}={}) {
        const aviso={...resultado,nuevas:[],modificadas:[],cancelaciones_confirmadas:[],ya_no_aparecen:[],
            pendientesResueltos:resueltos,pendientesSinVerificar:sinVerificar&&registros.length>0};
        const secciones={nueva:aviso.nuevas,modificacion:aviso.modificadas,cancelacion:aviso.cancelaciones_confirmadas,retiro:aviso.ya_no_aparecen};
        for(const x of registros)secciones[x.tipo]?.push(x);
        const altas=new Set(aviso.nuevas.map(x=>x.actual?.id));
        // El abono puede seguir pendiente aunque su reserva ya esté en Proyecto H.
        aviso.abonos=lista(resultado.abonos).map(x=>x.nueva&&!altas.has(x.nueva)?{...x,nueva:null}:x);
        origenAvisos.set(aviso,resultado);
        return aviso;
    }
    function puedeRevisarAbonos(resultado) {
        return esAdministrador() && lista(resultado?.abonos).some(x => !x.revisar && x.reservas.length) &&
            typeof root.HAIKU_LIBRO_CONSULTAS?.compararAbonosAviso === 'function';
    }
    function revisarAbonosDesdeAviso(resultado) {
        if (puedeRevisarAbonos(resultado) && instalar()) return insertarRevisionAbonos(resultado);
    }
    function puedeRevisarDesdeAviso(resultado){
        return esAdministrador()&&['ok','sin_cambios','parcial'].includes(resultado?.estado)&&
            Boolean(lista(resultado?.nuevas).length||lista(resultado?.modificadas).length||lista(resultado?.cancelaciones_confirmadas).length||lista(resultado?.ya_no_aparecen).length);
    }
    function puedeIncorporar(resultado){
        return puedeRevisarDesdeAviso(resultado)&&lista(resultado.incorporacion?.listos).length>0;
    }
    function puedeCompletarPendientes(resultado,pendientes){
        return puedeRevisarDesdeAviso(resultado)&&alcancesPendientes.has(pendientes);
    }
    function revisarDesdeAviso(resultado,pendientes=resultado?.incorporacion?.pendientes){
        if(!puedeCompletarPendientes(resultado,pendientes))throw new Error('La revisión requiere una sesión de administrador y pendientes comprobados.');
        if(!instalar())throw new Error('Haku todavía no está disponible.');
        return insertarIncorporacion(alcancesPendientes.get(pendientes));
    }
    function pendienteParaAviso(item,operaciones,ingresoReserva) {
        const r=item.actual;
        const cambios=ingresoReserva?lista(item.cambios).filter(c=>c.campo!=='servicios'):[];
        const salida=cambios.find(c=>c.campo==='fecha_checkout');
        const noches=cambios.find(c=>c.campo==='noches');
        const extension=salida?.antes<salida?.ahora&&Number.isInteger(noches?.antes)&&noches.ahora>noches.antes
            ? {salidaAntes:salida.antes,salidaLibro:salida.ahora,nochesAntes:noches.antes,nochesLibro:noches.ahora} : null;
        const motivoOperacion=({tipo,detalle:x,listo})=>x.estado==='faltante'&&!listo
            ? (tipo==='nota'?'Tu sesión requiere permiso para guardar esta nota.':'Tu sesión requiere permiso para agregar este servicio.')
            : x.razon;
        const servicios=operaciones.filter(x=>x.tipo==='servicio').map(operacion=>{
            const x=operacion.detalle;
            const s={estado:x.estado,concepto:x.lectura?.nombre||x.servicio?.concepto,
                fecha:x.lectura?.fecha,hora:x.lectura?.hora||x.servicio?.hora,
                turnos:x.servicio?.unidad_servicio?.turnos_explicitos?x.servicio.unidad_servicio.turnos_masaje:undefined,
                texto:x.servicio?.fragmento_original||x.servicio?.texto_original,
                razon:motivoOperacion(operacion),razones:x.lectura?.razones};
            const motivos=razonesServicio(s);
            return {nombre:s.concepto,fecha:s.fecha,hora:s.hora,turnos:s.turnos,texto:s.texto,
                motivos:motivos.length?motivos:[motivoServicio(s)]};
        });
        const notas=operaciones.filter(x=>x.tipo==='nota').map(x=>motivoOperacion(x)||'Falta guardar una nota.');
        const motivosReserva=ingresoReserva?[...lista(item.revision?.motivos),
            ...cambios.map(c=>c.proyecto),item.proyecto].filter(x=>typeof x==='string'&&x!=='sin_coincidencia'):[];
        return {
            reserva:`${r.titular||'Reserva'} · CAB ${r.cabana??'—'}`,
            titular:r.titular,cabana:r.cabana,fechaIngreso:r.fecha_checkin,detectadoEn:item.detectado_en,
            tipo:servicios.length?'servicio':ingresoReserva?'reserva':'nota',
            ...(extension?{extension}:{}),
            origen:r.coordenadas_origen,
            servicios,
            motivos:[...new Set([...motivosReserva,...notas].filter(Boolean))]
        };
    }
    const claveReservaAviso=r=>JSON.stringify([r?.id,normalizar(r?.titular),normalizar(r?.rut_documento),
        Number(r?.cabana),r?.fecha_checkin,r?.fecha_checkout]);
    const operacionLista=(x,permiso)=>x.estado==='faltante'&&x.ingresoPendiente&&x.canonico&&
        Boolean(x.item_id)&&root.haikuTienePermiso?.(permiso)===true;
    const repartoAlta=g=>g.cabanas.map((n,i)=>'CAB '+n+' · '+g.personas[i]+(g.personas[i]===1?' persona':' personas')).join(' / ');
    // Conservar una referencia por ficha para la memoria y la validación. En
    // pantalla el alta tiene una sola selección, incluido el aviso automático.
    function agruparMovimientosAlta(grupos,porFicha,listos){
        for(const g of grupos||[]){
            const filas=g.ids.map(id=>porFicha.get(id));
            if(!filas.every(Boolean))continue;
            const primera=filas[0];
            const notas=filas.flatMap(f=>lista(f.vista.notasReserva?.añadidas));
            const unido={...primera,cabana:g.cabanas.join(', '),resumen:['Reserva de grupo',repartoAlta(g)],
                vista:{...primera.vista,accion:'Crear una reserva de grupo',
                    campos:filas.flatMap((f,i)=>f.vista.campos.map(c=>({...c,etiqueta:'CAB '+g.cabanas[i]+' · '+c.etiqueta}))),
                    notasReserva:{añadidas:[...new Set(notas)],retiradas:[]},
                    revisarServiciosAlta:filas.some(f=>f.vista.revisarServiciosAlta)}};
            const indice=listos.findIndex(f=>filas.includes(f));
            listos.splice(indice,1,unido);
            for(const f of filas)if(listos.includes(f))listos.splice(listos.indexOf(f),1);
        }
    }
    function clasificarIncorporacionAviso(pendientes,{incluirListos=false}={}) {
        const porFicha=new Map();
        const listos=[],porRevisar=[],operacionesListas=[],reservasListas=[];
        const seleccion=new Set();
        const ambitoServicios=new Set(lista(pendientes.revisionServicios?.reservas).map(claveReservaAviso));
        const operaciones=new Map();
        for(const [tipo,contexto,permiso] of [
            ['servicio',pendientes.serviciosContexto,'servicios.crear'],
            ['nota',pendientes.notasContexto,'notas.gestionar']
        ]){
            for(const x of lista(contexto)){
                if(!x.ingresoPendiente||!x.reserva?.id||!x.canonico)continue;
                const firma=claveReservaAviso(x.reserva);
                if(!operaciones.has(firma))operaciones.set(firma,[]);
                operaciones.get(firma).push({tipo,detalle:x,listo:operacionLista(x,permiso)});
            }
        }
        for(const item of lista(pendientes.items)){
            const r=item.actual, cambios=lista(item.cambios);
            const clave=claveReservaAviso(r||item.anterior);
            const verificado=r?.id&&!motivoRevision(item)&&!item.requiereInformeCompleto&&['nueva','modificacion'].includes(item.tipo)&&
                (!item.fuente_vigente||item.fuente_vigente.estado==='verificada');
            const puedeGuardarReserva=verificado&&item.accionable===true&&
                root.haikuTienePermiso?.(item.tipo==='nueva'?'reservas.crear':'reservas.editar')!==false;
            const operativo=verificado&&ambitoServicios.has(clave)&&cambios.some(c=>c.campo==='servicios')
                ? operaciones.get(clave)||[] : [];
            const preparados=operativo.filter(x=>x.listo);
            if(puedeGuardarReserva||preparados.length){
                seleccion.add(clave);
                const alta=puedeGuardarReserva&&item.tipo==='nueva';
                const reserva=puedeGuardarReserva?item.vistaIncorporacion:null;
                const servicios=preparados.filter(x=>x.tipo==='servicio').map(({detalle:x})=>({
                    nombre:x.lectura?.nombre||x.servicio?.concepto||'Servicio',fecha:x.lectura?.fecha,
                    hora:x.lectura?.hora?.slice(0,5),cantidad:x.lectura?.cantidad,
                    cortesia:x.lectura?.cortesia===true
                }));
                const notas=preparados.filter(x=>x.tipo==='nota').map(({detalle:x})=>x.texto).filter(Boolean);
                const accionReserva=item.salidaLibro?'Registrar salida':alta?'Reserva nueva':'Actualizar reserva';
                const totalPDF=alta&&lista(reserva?.campos).find(c=>c.etiqueta==='Huéspedes (PDF)')?.propuesto;
                const resumen=[...(puedeGuardarReserva?[accionReserva]:[]),
                    ...(totalPDF?[totalPDF+(String(totalPDF)==='1'?' persona':' personas')+' según PDF']:[]),
                    ...(alta&&r.mascotas_por_perro&&r.mascotas?[r.mascotas+(r.mascotas===1?' perro':' perros')]:[]),
                    ...(alta&&r.camas_adicionales?[r.camas_adicionales+(r.camas_adicionales===1?' cama adicional':' camas adicionales')]:[]),
                    ...(item.salidaLibro?[item.salidaLibro==='libro_pdf'?'Libro y Cloudbeds':'Según el Libro']:
                        !alta?lista(reserva?.campos).map(c=>c.etiqueta):[]),
                    ...(!alta&&(lista(reserva?.notas?.añadidas).length||lista(reserva?.notas?.retiradas).length)?['Notas']:[]),
                    ...(servicios.length?[`${servicios.length} ${servicios.length===1?'servicio':'servicios'}`]:[]),
                    ...(notas.length?[`${notas.length} ${notas.length===1?'nota':'notas'}`]:[])];
                listos.push({titular:r.titular,cabana:r.cabana,fechaIngreso:r.fecha_checkin,fechaSalida:r.fecha_checkout,
                    resumen:[...new Set(resumen)],
                    vista:{accion:alta?'Crear reserva':puedeGuardarReserva?accionReserva:'Añadir a la reserva',
                        campos:lista(reserva?.campos),notasReserva:reserva?.notas,servicios,notas,
                        revisarServiciosAlta:alta&&tieneServiciosAviso(r)}});
                for(const {detalle} of preparados)operacionesListas.push({id:detalle.item_id,reserva:r.id});
                if(puedeGuardarReserva)reservasListas.push(r.id);
                if(alta)porFicha.set(r.id,listos.at(-1));
            }
            const revisar=operativo.filter(x=>incluirListos||!x.listo);
            const ingresoReserva=verificado&&(incluirListos&&puedeGuardarReserva||
                item.tipo==='nueva'&&item.altaSinCoincidencia&&!puedeGuardarReserva);
            if(ingresoReserva||revisar.length)porRevisar.push({clave,item,ingresoReserva,revisar,
                caso:pendienteParaAviso(item,revisar,ingresoReserva)});
        }
        agruparMovimientosAlta(pendientes.gruposAlta,porFicha,listos);
        return {incorporacion:{listos,operacionesListas,reservasListas},seleccion,porRevisar};
    }
    function listarPendientesIngreso(resultado,casos){
        const pendientes=casos.map(x=>x.caso);
        if(pendientes.length){
            const registros=casos.map(({item,ingresoReserva})=>ingresoReserva?item:
                {...item,cambios:lista(item.cambios).filter(c=>c.campo==='servicios')});
            const informe=proyectarPendientesAviso(resultado,registros);
            const idsIngreso=new Set(casos.flatMap(x=>x.revisar.map(y=>y.detalle.item_id)));
            alcancesPendientes.set(pendientes,{informe,idsIngreso});
        }
        return pendientes;
    }
    function acotarRevisionIngreso(pendientes,idsIngreso){
        const puedeIngresar=x=>x.ingresoPendiente&&idsIngreso.has(x.item_id);
        const serviciosContexto=lista(pendientes.serviciosContexto).filter(puedeIngresar);
        const notasContexto=lista(pendientes.notasContexto).filter(puedeIngresar);
        const {porRevisar}=clasificarIncorporacionAviso({...pendientes,serviciosContexto,notasContexto},{incluirListos:true});
        const fichas=porRevisar.filter(x=>x.revisar.length);
        const items=porRevisar.map(({item,ingresoReserva,revisar})=>{
            const acotado={...item,retirosServicios:[],idsIngreso:revisar.map(x=>x.detalle.item_id),
                cambios:lista(item.cambios).filter(c=>ingresoReserva||c.campo==='servicios')};
            acotado.contexto=root.HAIKU_LIBRO_CONTEXTO_V1?.construir?.(acotado,{servicios:serviciosContexto,notas:notasContexto});
            return acotado;
        });
        return {...pendientes,items,serviciosContexto,notasContexto,preparacion:pendientes.preparacion,
            revisionServicios:{...pendientes.revisionServicios,reservas:[...new Set(fichas.map(x=>x.item.actual))],idsIngreso}};
    }
    const tieneServiciosAviso=r=>lista(r?.servicios).length>0||lista(r?.menciones_servicio).length>0;
    function reciboReservas(fin) {
        // Si el recibo desglosa las estadías, cada fila lleva solo su cabaña.
        // Mantener el rótulo conjunto cuando la respuesta solo trae el alta.
        const adicionales=lista(fin.detalle?.estadias);
        const desglosadas=new Set(adicionales.length===fin.resultado.estadias_agregadas
            ? adicionales.map(x=>x.identidad?.reservaId).filter(Boolean) : []);
        const confirmados=[['reservas','reservas_creadas','Reserva incorporada'],
            ['estadias','estadias_agregadas','Estadía añadida'],['actualizaciones','actualizaciones','Reserva actualizada']]
            .flatMap(([grupo,total,accion])=>{
                const filas=lista(fin.detalle?.[grupo]);
                if(filas.length!==fin.resultado[total])return [];
                return filas.map(x=>{
                    const reservaId=x.identidad?.reservaId;
                    const conjunta=x.cabanasGrupo?.length&&!desglosadas.has(reservaId);
                    const etiqueta=conjunta?'Reserva de grupo incorporada':
                        grupo==='reservas'&&x.conEstadiasAdicionales?'Estadía principal':accion;
                    return {titular:x.titular,cabana:conjunta?'CAB '+x.cabanasGrupo.join(', '):x.cabana,
                        reservaId,periodo:x.periodo,grupo,fechaIngreso:x.fechaIngreso,detalles:[[etiqueta,x.periodo]]};
                });
            });
        return {...fin.resultado,confirmados};
    }
    // Fijar el destino mostrado antes de confirmar. Una ficha reemplazada
    // puede tener el mismo titular, las mismas fechas y la misma cabaña.
    const salidasSeleccionadas=items=>items.filter(x=>x.salidaLibro&&x.accionable).map(x=>({
        ficha:x.actual.id,reserva:x.sistema.reserva_id,estadia:x.sistema.id,fuente:x.salidaLibro
    })).sort((a,b)=>a.ficha.localeCompare(b.ficha));
    function validarPlanSalidas(salidas,plan){
        for(const {reserva,estadia} of salidas||[]){
            const cambios=lista(plan?.items).filter(x=>x.seleccionado&&
                (x.payload?.estadia_id===estadia||x.payload?.reserva_id===reserva));
            const p=cambios[0]?.payload;
            if(cambios.length!==1||p.tipo!=='reserva_actualizar'||p.estadia_id!==estadia||p.reserva_id!==reserva||
                Object.keys(p.reserva?.despues||{}).length||Object.keys(p.estadia?.despues||{}).length!==1||
                p.estadia.antes?.estado_estadia!=='hospedada'||p.estadia.despues.estado_estadia!=='checked_out')
                throw Object.assign(Error('Cambió la estadía o su salida. Vuelve a comprobar el Libro.'),{haikuConflictoDatos:true});
        }
    }
    // Las acciones de estado se muestran junto al Libro. Sus destinos solo
    // existen durante esta lectura. No se serializan en el historial ni se
    // envían como altas, notas o modificaciones inventadas por el lector.
    const accionesEstado=new WeakMap();
    const nombreEstado={pendiente:'Pendiente',confirmada:'Confirmada',hospedada:'Hospedada',cancelada:'Cancelada'};
    function filaEstado(propuesta,origen){
        const {destino:d,estado,anterior,etiqueta}=propuesta;
        const titular=d.reservas.titular_nombre,cabana=Number(d.cabanas.numero);
        const entrada=d.fecha_ingreso,salida=d.fecha_salida;
        const cancelada=estado==='cancelada';
        const item=cancelada?origen:{tipo:'modificacion',estadoInforme:estado,
            actual:{titular,cabana,fecha_checkin:entrada,fecha_checkout:salida},
            cambios:[{campo:estado==='confirmada'?'estado_confirmacion':'estado_operativo',antes:anterior,ahora:estado}]};
        const resumen=[etiqueta,cancelada?'Libro':'Cloudbeds'];
        const vista={accion:etiqueta,campos:[{etiqueta:'Estado',anterior:nombreEstado[anterior],propuesto:nombreEstado[estado]}]};
        const movimiento={titular,cabana,fechaIngreso:entrada,fechaSalida:salida,resumen,vista,
            ...(cancelada?{cancelacionExplicita:true}:{})};
        accionesEstado.set(item,{propuesta,movimiento});
        return {item,titular,cabana,entrada,salida,detalle:resumen.join(' · ')};
    }
    function coincideDestino(item,d){
        const r=item.actual||item.anterior;
        return item.sistema?.reserva_id===d.reserva_id||item.sistema?.id===d.id||
            Number(r?.cabana)===Number(d.cabanas.numero)&&r.fecha_checkin===d.fecha_ingreso;
    }
    // Al cruzar el alta local con la memoria de cuenta, varias referencias
    // pueden quedar como modificaciones de la misma ficha. La revisión de
    // servicio se muestra una vez, independientemente del orden de llegada.
    function revisionSeparada(item,d,revisar){
        const r=item.actual;
        if(!r?.id||item.tipo!=='modificacion'||item.fuente_vigente?.estado!=='verificada'||
            Number(r.cabana)!==Number(d.cabanas.numero)||r.fecha_checkin!==d.fecha_ingreso||r.fecha_checkout!==d.fecha_salida)
            return false;
        const clave=claveReservaAviso(r);
        return revisar.some(({item:x})=>x.tipo==='modificacion'&&x.fuente_vigente?.estado==='verificada'&&
            x.sistema?.reserva_id===d.reserva_id&&x.sistema?.id===d.id&&x.actual?.tipo_estadia===r.tipo_estadia&&
            claveReservaAviso(x.actual)===clave&&(x.alertaServicio||
                x.alertaMemoria&&x.actual.tipo_estadia==='full_day'&&x.actual.notas_importantes?.length));
    }
    function obstaculoEstado(item,d,revisar){
        if(item.tipo==='cancelacion'||item.tipo==='retiro'||item.alertaSalida)
            return 'Hay una salida, cancelación o retiro por comprobar.';
        if(item.alertaOcupacion)return 'Revisa la ocupación de la estadía.';
        if(item.alertaCloudbeds||item.requiereConfirmarEstadia||item.sistema?.reserva_id!==d.reserva_id||item.sistema?.id!==d.id)
            return 'El historial del Libro no identifica la misma ficha de Proyecto H.';
        const campos=lista(item.cambios).map(c=>c.campo);
        // Se examina cada registro original, incluso si la interfaz los agrupa.
        // El lote de estados no recibe estos campos ni autoriza su escritura.
        if(campos.length&&campos.every(c=>['servicios','notas_importantes','observaciones_libro',
            'operador','mascotas','pagos_pendientes'].includes(c))&&revisionSeparada(item,d,revisar))return '';
        if(campos.some(k=>['estado_operativo','estado_confirmacion'].includes(k)))
            return 'El Libro tiene otro cambio de estado para esa ficha.';
        if(campos.some(k=>['huespedes_grupo','huespedes_total','adultos','ninos'].includes(k)))
            return 'Revisa el cambio de ocupación del Libro.';
        if(campos.some(k=>['titular','rut_documento','correo','telefono'].includes(k)))
            return 'Revisa el cambio de titular o de sus datos de contacto en el Libro.';
        if(campos.some(k=>['cabana','fecha_checkin','fecha_checkout','noches','tipo_estadia'].includes(k)))
            return 'Revisa el cambio de cabaña, fechas o tipo de estadía en el Libro.';
        if(item.fuente_vigente?.estado!=='verificada')return 'Falta comprobar una versión anterior de la ficha del Libro.';
        if(item.tipo==='nueva')return 'Revisa el alta del Libro que figura para esta misma estadía.';
        if(campos.some(c=>['servicios','notas_importantes','observaciones_libro'].includes(c)))
            return 'No pude vincular todas las notas y servicios con esta misma ficha.';
        return 'El historial contiene un cambio sin identificar. Revisa la ficha del Libro.';
    }
    async function agregarEstados(resumen,pendientes,generacion){
        const cotejo=root.HAIKU_CLOUDBEDS_COTEJO_V1, api=root.HAIKU_LIBRO_CANCELACIONES_V1;
        const propuestas=lista(cotejo?.estadosParaLote?.());
        const verificados=[],motivos=new Map();
        for(const p of propuestas){
            if(!p.destino?.id||!p.destino.reserva_id||!['confirmada','hospedada'].includes(p.estado))continue;
            if(propuestas.some(q=>q!==p&&q.destino?.reserva_id===p.destino.reserva_id)){
                motivos.set(p,'Hay más de un cambio de estado para la misma ficha.');
                continue;
            }
            // Una actualización de estado que ya entra por el Libro tiene
            // prioridad. Una duda exclusiva de servicio conserva su propia fila.
            const otros=lista(pendientes.items).filter(i=>coincideDestino(i,p.destino));
            const bloqueo=otros.map(i=>obstaculoEstado(i,p.destino,resumen.revisar)).find(Boolean);
            if(bloqueo){
                motivos.set(p,bloqueo);
                continue;
            }
            verificados.push(filaEstado(p));
        }
        if(api?.cancelacionParaLote&&cotejo?.permiteCancelacion){
            const aptas=new Set();
            for(const fila of resumen.revisar){
                const i=fila.item;
                if(i.tipo!=='cancelacion'||i.estado!=='pendiente'||motivoRevision(i)||!i.sistema?.reserva_id)continue;
                const d={id:i.sistema.id,reserva_id:i.sistema.reserva_id,cabanas:{numero:i.anterior.cabana},fecha_ingreso:i.anterior.fecha_checkin};
                if(lista(pendientes.items).filter(x=>coincideDestino(x,d)).length!==1||
                    propuestas.some(p=>p.destino.reserva_id===d.reserva_id))continue;
                const p=await api.cancelacionParaLote(i,generacion);
                if(!p||p.estado!=='cancelada'||p.destino.id!==d.id||p.destino.reserva_id!==d.reserva_id||
                    !cotejo.permiteCancelacion(p.destino))continue;
                aptas.add(fila);
                verificados.push(filaEstado(p,i));
            }
            resumen.revisar=resumen.revisar.filter(x=>!aptas.has(x));
        }
        resumen.listos.push(...verificados);
        return motivos;
    }
    const cambioDeEstado=texto=>Object.assign(Error(texto||'Los estados cambiaron. Vuelve a comprobar el lote.'),{haikuConflictoDatos:true});
    function validarCoberturaLote(entrada,plan,ids){
        const error=()=>cambioDeEstado('El plan ya no incluye todas las reservas del lote. Vuelve a comprobar antes de incorporar.');
        const seleccion=lista(plan?.items).filter(x=>x.seleccionado);
        if(entrada.reservas.length!==ids.size||seleccion.reduce((n,x)=>
            n+(x.categoria==='nuevas'?x.payload?.estadias?.length??1:1),0)!==ids.size)throw error();
        for(const g of entrada.gruposAlta||[]){
            const altas=seleccion.filter(x=>x.categoria==='nuevas'&&x.id==='reserva:'+g.clave);
            const estadias=lista(altas[0]?.payload?.estadias);
            if(altas.length!==1||estadias.length!==g.ids.length||g.ids.some((id,i)=>{
                const r=entrada.reservas.find(r=>r.id===id);
                const datos=estadias.find(e=>e.cabana_numero===g.cabanas[i])?.datos;
                return !r||!datos||datos.fecha_ingreso!==r.fecha_checkin||datos.fecha_salida!==r.fecha_checkout||
                    (datos.huespedes_total??((datos.adultos||0)+(datos.ninos||0)))!==g.personas[i];
            }))throw error();
        }
    }
    async function prepararEstados(acciones,generacion){
        const cotejo=root.HAIKU_CLOUDBEDS_COTEJO_V1;
        const pdf=acciones.filter(x=>x.propuesta.estado!=='cancelada');
        const cancelaciones=acciones.filter(x=>x.propuesta.estado==='cancelada');
        const vigentes=()=>root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion===generacion&&
            cancelaciones.every(x=>cotejo?.permiteCancelacion?.(x.propuesta.destino)&&root.haikuTienePermiso?.('reservas.cancelar')===true);
        if(!vigentes())throw cambioDeEstado();
        const lote=pdf.length?await cotejo.prepararEstadosLote(pdf.map(x=>x.propuesta)):null;
        const pasos=pdf.map((x,i)=>({...x,guardar:()=>lote.guardar(i)}));
        for(const x of cancelaciones){
            const preparada=await x.propuesta.preparar();
            if(!preparada?.guardar)throw cambioDeEstado();
            pasos.push({...x,guardar:()=>preparada.guardar()});
        }
        const comprobar=()=>{
            if(!vigentes()||pdf.length&&!lote?.vigente())throw cambioDeEstado();
        };
        comprobar();
        return {pasos,comprobar};
    }
    const operacionesAviso=new WeakMap();
    function incorporarDesdeAviso(resultado, alProgreso){
        if(!puedeRevisarDesdeAviso(resultado))return Promise.reject(new Error('Necesitas una sesión de administrador para incorporar estos cambios.'));
        if(!puedeIncorporar(resultado))return Promise.reject(new Error('Este aviso no contiene cambios completos para incorporar. Revisa los pendientes.'));
        let estado=operacionesAviso.get(resultado);
        if(!estado){
            estado={cache:crearCachePendientes({soloAviso:true,reutilizarFuente:true,consultarHistorialYFinanzas:false,
                    ampliaciones:alcancesIncorporacion.get(resultado)?.ampliaciones}),
                decisiones:new Map(),aprobados:new Set(),recibos:[]};
            operacionesAviso.set(resultado,estado);
        }
        if(estado.terminado)return Promise.resolve(estado.terminado);
        if(estado.fallo)return Promise.reject(estado.fallo);
        if(estado.promesa)return estado.promesa;
        const alcance=alcancesIncorporacion.get(resultado);
        const informe=alcance?.informe||resultado;
        const validarSesion=async()=>{
            if(!estado.reservasTerminadas&&alcance?.eleccionVigente&&!alcance.eleccionVigente())throw cambioDeEstado();
            if(alcance?.firmaSeleccion&&alcance.firmaSeleccion!==JSON.stringify(resultado.incorporacion))throw cambioDeEstado();
            if(!puedeIncorporar(resultado))throw Error('Necesitas una sesión de administrador para incorporar estos cambios.');
            const auth=await root.haikuSupabase?.auth?.getUser?.(),id=auth?.data?.user?.id;
            if(auth?.error||!id||estado.usuario&&estado.usuario!==id)throw Error('La sesión cambió. Revisa el aviso con tu sesión actual.');
            if(alcance?.cuenta){
                const registro=await root.HAIKU_LIBRO_RESERVA_V1.leerCambiosDetectados({comprobarCopia:true});
                const libro=root.HAIKU_LIBRO_RESERVA_V1?.estado?.();
                if(id!==alcance.cuenta||id!==root.haikuSesion?.auth?.id||!permisoMemoria()||libro?.generacion!==alcance.generacion||
                    (registro?.ultima_lectura&&registro.ultima_lectura.version!==alcance.version)||
                    libro.version!==alcance.version||root.HAIKU_LIBRO_DIFERENCIAS_V1.hoyChile()!==alcance.hoy)
                    throw Object.assign(Error('Los datos cambiaron. Abre de nuevo los pendientes del Libro.'),{haikuConflictoDatos:true});
            }
            if(alcance?.autor&&(id!==alcance.autor||id!==root.haikuSesion?.auth?.id))
                throw Object.assign(Error('La cuenta cambió. Revisa los pendientes del Libro.'),{haikuConflictoDatos:true});
            if(alcance?.revisionCotejo!==undefined && alcance.revisionCotejo!==revisionCotejo())
                throw Object.assign(Error('Cambió el informe de Cloudbeds. Revisa los pendientes del Libro.'),{haikuConflictoDatos:true});
            estado.usuario=id;
        };
        const totales=()=>{
            const confirmados=estado.recibos.flatMap(r=>lista(r.confirmados));
            return estado.recibos.reduce((s,r)=>{
                for(const k of ['reservas_creadas','estadias_agregadas','actualizaciones','servicios_creados','notas_creadas'])s[k]=(s[k]||0)+(r[k]||0);
                return s;
            },{confirmados});
        };
        const informar=fase=>{
            // La presentación no cambia el resultado de una operación confirmada.
            try{alProgreso?.({fase,incorporado:totales()});}catch(_){}
        };
        const ejecutar=async()=>{
            try{
                await validarSesion();
                informar('comprobar');
                const api=root.HAIKU_LIBRO_CONSULTAS;
                const extras=alcance?.estados?.length?await prepararEstados(alcance.estados,alcance.generacion):null;
                const terminar=async pendientes=>{
                    if(extras){
                        await validarSesion();
                        informar('estados');
                        for(const {propuesta,movimiento,guardar} of extras.pasos){
                            if(estado.usuario!==root.haikuSesion?.auth?.id||!permisoMemoria()||
                                alcance.revisionCotejo!==revisionCotejo()||alcance.hoy!==root.HAIKU_LIBRO_DIFERENCIAS_V1.hoyChile())
                                throw cambioDeEstado();
                            extras.comprobar();
                            const respuesta=await guardar();
                            if(respuesta==='ya_coincide')continue;
                            (estado.idsEstados??=new Set()).add(propuesta.destino.reserva_id);
                            const {titular,cabana,fechaIngreso,vista}=movimiento;
                            estado.recibos.push({actualizaciones:1,confirmados:[{titular,cabana,fechaIngreso,
                                reservaId:propuesta.destino.reserva_id,grupo:'actualizaciones',
                                detalles:[['Estado',vista.campos[0].propuesto]]}]});
                            informar('estados');
                        }
                    }
                    estado.terminado={...totales(),pendientes};
                    root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
                    return estado.terminado;
                };
                if(alcance?.soloEstados)return await terminar([]);
                if(!estado.inicial)estado.inicial=await estado.cache.obtener(informe,{revalidar:true});
                if((alcance?.cuenta||alcance?.automatico)&&!estado.reservasTerminadas&&!estado.plan&&!estado.recibos.length){
                    const cuenta=alcance.cuenta||alcance.autor;
                    let alertas;
                    try{
                        alertas=await revisionesCuenta(cuenta,estado.inicial,undefined,alcance.altasReleidas);
                        if(alcance.altasReleidas?.size&&!alertas)throw Error('Sin comprobación de la cuenta.');
                    }catch(_){
                        throw Object.assign(Error('No pude comprobar los pendientes de tu cuenta. Vuelve a comprobar el Libro.'),{haikuConflictoDatos:true});
                    }
                    if(alertas)await validarSesion();
                    const items=registrosBurbuja(lista(estado.inicial.items),estado.inicial,alertas);
                    const {incorporacion}=clasificarIncorporacionAviso({...estado.inicial,items});
                    // La misma selección puede volver en otro orden. Nunca ampliar
                    // ni reducir en silencio lo que la persona acaba de confirmar.
                    const firma=x=>JSON.stringify([x.listos,x.operacionesListas,x.reservasListas]
                        .map(filas=>lista(filas).map(f=>JSON.stringify(f)).sort()));
                    if(items.some(i=>((alcance.cuenta||i.fuente_vigente)&&i.fuente_vigente?.estado!=='verificada')||
                        i.requiereConfirmarEstadia||motivoRevision(i))||
                        JSON.stringify(salidasSeleccionadas(items))!==JSON.stringify(alcance.salidas||[])||
                        firma(incorporacion)!==firma(alcance.incorporacionLibro||resultado.incorporacion)){
                        root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
                        throw Object.assign(Error('La selección cambió. Vuelve a abrir los pendientes del Libro.'),{haikuConflictoDatos:true});
                    }
                }
                const idsAutorizados=new Set(resultado.incorporacion.reservasListas);
                const idsOperaciones=new Set(lista(resultado.incorporacion?.operacionesListas).map(x=>x.reserva));
                const limitarPreparacion=(preparacion,cierre=false)=>{
                    if(!preparacion)return preparacion;
                    // La salida se envía una sola vez. La segunda pasada solo
                    // completa notas vinculadas a operaciones de servicio.
                    const reservas=preparacion.reservas.filter(r=>
                        !(cierre&&alcance?.salidas?.some(s=>s.ficha===r.id))&&
                        (idsAutorizados.has(r.id)||cierre&&idsOperaciones.has(r.id)));
                    return {...preparacion,reservas,...(!cierre&&alcance?.salidas?.length?{salidasLibro:alcance.salidas}:{})};
                };
                if(!estado.reservasTerminadas){
                    const entrada=limitarPreparacion(estado.inicial.preparacion);
                    if((alcance?.cuenta||alcance?.automatico)&&idsAutorizados.size&&!entrada?.reservas.length)
                        throw cambioDeEstado('Faltan reservas en el lote. Vuelve a comprobar el Libro.');
                    if(!estado.plan&&entrada?.reservas.length){
                        informar('preparar');
                        if(alcance?.cuenta||alcance?.automatico){
                            const grupos=lista(estado.inicial.gruposAlta).filter(g=>g.ids.some(id=>idsAutorizados.has(id)));
                            if(grupos.length){
                                if(grupos.some(g=>!g.ids.every(id=>idsAutorizados.has(id))))throw cambioDeEstado();
                                entrada.gruposAlta=grupos;
                                for(const g of grupos)estado.decisiones.set(g.clave,{valor:'nueva'});
                            }
                        }
                        estado.entrada=entrada;
                        estado.plan=await api.prepararIncorporacion(estado.entrada,estado.decisiones,estado.aprobados);
                        // Los avisos de «pagos pendientes» son notas. Este acceso
                        // no confirma cobros ni decisiones manuales de pagos.
                        for(const item of estado.plan.items)item.seleccionado=Boolean(item.seleccionado&&
                            (['nuevas','estadias'].includes(item.categoria)||item.payload?.tipo==='reserva_actualizar'));
                    }
                    validarPlanSalidas(alcance?.salidas,estado.plan);
                    if(idsAutorizados.size&&(alcance?.cuenta||alcance?.automatico))
                        validarCoberturaLote(estado.entrada,estado.plan,idsAutorizados);
                    if(estado.plan?.items.some(x=>x.seleccionado)){
                        await validarSesion();
                        informar('reservas');
                        extras?.comprobar();
                        const fin=await api.confirmarIncorporacion(estado.entrada,estado.decisiones,estado.aprobados,estado.plan);
                        if(fin?.resultado?.ok!==true)throw Error('Proyecto H no confirmó la incorporación.');
                        estado.recibos.push(reciboReservas(fin));
                    }
                    estado.reservasTerminadas=true;
                }
                if(!estado.serviciosTerminados){
                    const operaciones=lista(resultado.incorporacion.operacionesListas);
                    const anteriores=lista(estado.inicial.revisionServicios?.reservas)
                        .filter(r=>idsOperaciones.has(r.id));
                    const nuevas=lista(estado.inicial.items).filter(x=>x.tipo==='nueva'&&x.accionable&&tieneServiciosAviso(x.actual)&&
                        idsAutorizados.has(x.actual.id)).map(x=>x.actual);
                    const scope={generacion:estado.inicial.generacion,reservas:[...new Map([...anteriores,...nuevas]
                        .map(r=>[JSON.stringify([r.titular,r.cabana,r.fecha_checkin,r.fecha_checkout]),r])).values()],
                        seleccionAviso:{ids:operaciones.map(x=>x.id),nuevas}};
                    if(scope.reservas.length){
                        informar('servicios');
                        if(!estado.guardarServicios){
                            const guard=root.HAIKU_LIBRO_CONFIRM_CANCEL_FIX_V4;
                            if(!guard?.crearIncorporacionAviso)throw Error('La incorporación de servicios todavía no está disponible.');
                            estado.guardarServicios=guard.crearIncorporacionAviso(scope);
                        }
                        await validarSesion();
                        estado.recibos.push(await estado.guardarServicios());
                    }
                    estado.serviciosTerminados=true;
                }
                informar(estado.cierreTerminado?'pendientes':'cierre');
                let pendientes=estado.recibos.length
                    ? await estado.cache.obtener(informe,{revalidar:true}) : estado.inicial;
                // Una lectura atrasada no autoriza volver a enviar un alta.
                // El informe también admite un primer plan que solo se pudo
                // preparar después de confirmar el servicio pendiente.
                const entradaFinal=estado.guardarServicios&&limitarPreparacion(pendientes.preparacion,true);
                if(!estado.cierreTerminado&&(estado.planFinal?.solicitudPendiente||entradaFinal?.reservas.length)){
                    if(!estado.planFinal){
                        estado.entradaFinal=entradaFinal;
                        estado.planFinal=await api.prepararIncorporacion(estado.entradaFinal,estado.decisiones,estado.aprobados);
                        const primerPlan=!estado.plan&&!alcance?.cuenta&&!alcance?.automatico;
                        for(const item of estado.planFinal.items)item.seleccionado=Boolean(item.seleccionado&&
                            (item.payload?.tipo==='reserva_actualizar'||primerPlan&&['nuevas','estadias'].includes(item.categoria)));
                    }
                    const guardarCierre=estado.planFinal.items.some(x=>x.seleccionado);
                    if(guardarCierre){
                        await validarSesion();
                        informar('reservas');
                        const fin=await api.confirmarIncorporacion(estado.entradaFinal,estado.decisiones,estado.aprobados,estado.planFinal);
                        if(fin?.resultado?.ok!==true)throw Error('Proyecto H no confirmó la incorporación.');
                        estado.recibos.push(reciboReservas(fin));
                    }
                    estado.cierreTerminado=true;
                    if(guardarCierre){
                        informar('pendientes');
                        pendientes=await estado.cache.obtener(informe,{revalidar:true});
                    }
                }
                const {porRevisar}=clasificarIncorporacionAviso(pendientes,{incluirListos:true});
                return await terminar(listarPendientesIngreso(resultado,[...porRevisar,...(alcance?.pendientesFuera||[])]));
            }catch(error){
                estado.cache.invalidar();
                if(alcance?.estados?.length){
                    const fallo=Object.assign(cambioDeEstado(error?.message),{incorporado:totales()});
                    estado.fallo=fallo;
                    root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
                    throw fallo;
                }
                // Un rechazo anterior al envío permite preparar datos vigentes.
                // Una solicitud enviada conserva su identidad para el reintento.
                if(!estado.reservasTerminadas&&!estado.plan?.solicitudPendiente){estado.plan=null;estado.inicial=null;}
                if(!estado.cierreTerminado&&!estado.planFinal?.solicitudPendiente)estado.planFinal=null;
                throw Object.assign(error instanceof Error?error:new Error(error?.message||'No pude confirmar la incorporación.'),{incorporado:totales()});
            }
        };
        estado.promesa=ejecutar().finally(()=>{
            if(estado.idsEstados?.size&&estado.usuario===root.haikuSesion?.auth?.id){
                try{root.HAIKU_ASISTENTE_OPERACIONES_SUPABASE_V1?.refrescarEstadosLote?.([...estado.idsEstados]);}catch(_){}
            }
            if(estado.recibos.length||estado.terminado)cachePendientesCompartida?.invalidar();
            estado.promesa=null;
        });return estado.promesa;
    }
    function tieneCambiosDelLibro(resultado) {
        return ['nuevas','modificadas','cancelaciones_confirmadas','ya_no_aparecen','abonos']
            .some(tipo => lista(resultado[tipo]).length > 0);
    }
    async function leerResultado({alDetectar, soloCambiosNuevos = false} = {}) {
        if (!instalar()) throw new Error('Haku todavía no está disponible.');
        const dejarDeObservar = typeof alDetectar === 'function' ? observarDeteccion(alDetectar, soloCambiosNuevos) : null;
        try { return await cacheCompartida.obtener(); }
        finally { dejarDeObservar?.(); }
    }
    const comprobacionesAbonos=new WeakMap();
    function comprobarAbonos(resultado){
        if(!puedeRevisarAbonos(resultado))return;
        if(!comprobacionesAbonos.has(resultado)){
            const tarea=Promise.resolve().then(async()=>{
                const generacion=resultado.libro_actual?.generacion;
                const estados=await root.HAIKU_LIBRO_CONSULTAS.compararAbonosAviso(resultado.abonos,generacion);
                if(generacion!==root.HAIKU_LIBRO_RESERVA_V1?.estado().generacion)return;
                resultado.abonos.forEach((abono,i)=>{if(estados[i])abono.estado=estados[i];});
            }).catch(()=>{comprobacionesAbonos.delete(resultado);});
            comprobacionesAbonos.set(resultado,tarea);
        }
        return comprobacionesAbonos.get(resultado);
    }
    async function obtenerResultado(opciones){
        const resultado=await leerResultado(opciones);
        await comprobarAbonos(resultado);
        return resultado;
    }
    async function conservarRegistros(resultado){
        const origen=generacionInforme(resultado);
        try{
            const cierres=await leerCierresCancelacion();
            if(registroLeido.has(resultado))return cambiosEnVentana(sinAvisosCerrados(registroLeido.get(resultado),cierres),resultado.ventana);
            const registro=await root.HAIKU_LIBRO_RESERVA_V1?.leerCambiosDetectados?.();
            return cambiosEnVentana(sinAvisosCerrados(fusionarHistorialCambios(registro,resultado,origen).cambios,cierres),resultado.ventana);
        }catch(_){return extraerCambiosDetectados(resultado,origen);}
    }
    const camposBurbuja = new Set([
        'estado_confirmacion', 'estado_operativo', 'servicios', 'notas_importantes', 'observaciones_libro', 'huespedes_total', 'huespedes_grupo'
    ]);
    const visibleEnBurbuja = cambio => camposBurbuja.has(cambio.campo);
    function hayCambiosBurbuja(resultado) {
        return ['nuevas', 'cancelaciones_confirmadas', 'ya_no_aparecen'].some(k => lista(resultado[k]).length)
            || lista(resultado.modificadas).some(item => lista(item.cambios).some(visibleEnBurbuja));
    }
    const revisionCotejo=()=>root.HAIKU_CLOUDBEDS_COTEJO_V1?.revision?.()??0;
    const fuentesAviso=new WeakMap();
    const motivoRevision=item=>[item.alertaSalida,item.alertaOcupacion,item.alertaCloudbeds,
        !item.alertaSalida&&!item.alertaCloudbeds&&item.alertaMemoria,item.alertaServicio,item.alertaGrupo].filter(Boolean).join(' ');
    function cotejarAlta(item){
        if((item.tipo!=='nueva'&&!item.alertaSalida)||!item.actual||!permisoMemoria())return item;
        let cotejo;
        try{cotejo=root.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(item.actual);}catch(_){}
        if(item.alertaSalida){
            if(cotejo?.salidaEnDuda)return {...item,accionable:false,
                alertaSalida:'El Libro marca salida, pero el PDF no la confirma para esta estadía. Revisa Cloudbeds.'};
            if(!cotejo?.pdf||!cotejo.salidaVerificada||item.actual.estado_operativo!=='checked_out'||
                item.sistema?.estado_operativo!=='hospedada'||!item.sistema.reserva_id)return item;
            return {...item,accionable:false,salidaCotejada:true,
                alertaSalida:'El Libro y Cloudbeds registran la salida. Sigue hospedado en Proyecto H.'};
        }
        if(cotejo?.estado==='conflicto')return {...item,alertaCloudbeds:cotejo.motivo||'El Libro y Cloudbeds difieren.'};
        return item;
    }
    function revisionesCuenta(cuenta,pendientes,rotulos,altas){
        if(cuenta&&permisoMemoria())return root.HAIKU_LIBRO_MEMORIA_CUENTA_V1?.consultarRevisiones?.(root,cuenta,lista(pendientes.items),rotulos,altas);
    }
    function listasDeServicios(detalles){
        const listos=new Map();
        for(const x of lista(detalles)){
            if(!x.reserva?.id||!x.servicio?.concepto||!operacionLista(x,'servicios.crear'))continue;
            const clave=claveReservaAviso(x.reserva);
            if(!listos.has(clave))listos.set(clave,[]);
            listos.get(clave).push(x);
        }
        return listos;
    }
    // Explicar solo los datos que el comparador operativo marcó como dudosos.
    // No usar la fecha de entrada, el texto de la celda ni la ocupación como sustitutos.
    const datosPorConfirmar=new Intl.ListFormat('es-CL');
    function avisoOperativo(x,esServicio){
        if(!esServicio)return x.estado==='diferente'?'La nota difiere de la registrada.':'Revisar la nota del Libro.';
        const etiquetas={tonel:'Tonel de madera',jacuzzi:'Jacuzzi',tinaja:'Tinaja',masaje:'Masaje',lateout:'Salida tardía'};
        const tipo=normalizar(x.servicio?.concepto);
        const nombre=Object.hasOwn(etiquetas,tipo)?etiquetas[tipo]:'Servicio';
        const lectura=x.lectura||{}, razones=razonesServicio({razon:x.razon,razones:lectura.razones});
        const sinHorario=razones.some(r=>/^Falta (un horario inequívoco del servicio|horario del masaje)/.test(r));
        const horario=lectura.hora||x.servicio?.hora;
        const hora=!sinHorario&&typeof horario==='string'&&/^([01]?\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/.test(horario)?
            horario.split(':').slice(0,2).join(':').padStart(5,'0'):'';
        const titulo=[nombre,hora].filter(Boolean).join(' · ');
        if(/^La asociación de la reserva/.test(x.razon))return titulo+' · Confirma a qué reserva corresponde.';
        if(x.estado==='diferente')return titulo+' · Compara con el servicio ya registrado.';
        const confirmar=[];
        const fechaOHora=razones.includes('Falta fecha u hora para comprobar el servicio existente sin adivinar.');
        if(!lectura.fecha&&(fechaOHora||razones.some(r=>/^Falta (una fecha inequívoca del servicio|la fecha del masaje)/.test(r))))confirmar.push('el día');
        if(!hora&&(sinHorario||fechaOHora))confirmar.push('la hora');
        if(razones.some(r=>/^Falta indicar cuántas personas/.test(r)))confirmar.push('la cantidad de personas');
        if(razones.some(r=>/^Falta definir si el servicio es cobrable/.test(r)))confirmar.push('si es de cortesía');
        if(confirmar.length)return titulo+' · Confirma '+datosPorConfirmar.format(confirmar)+'.';
        return tipo?titulo+' · Revisa los datos del servicio.':'Servicio o nota por revisar';
    }
    function registrosBurbuja(registros,pendientes={},alertas) {
        // Una operación que exige revisión puede carecer de ingresoPendiente
        // precisamente porque ya existe un servicio con datos distintos.
        const ambito=new Set(lista(pendientes.revisionServicios?.reservas).map(claveReservaAviso));
        const dudas=new Map();
        // Conservar la incorporación parcial de prestaciones independientes.
        // Un jacuzzi completo puede registrarse si falta agendar otro servicio.
        // Una nota sola jamás habilita esa excepción, ni se aplica a diferencias
        // con servicios ya registrados.
        const servicios=listasDeServicios(pendientes.serviciosContexto);
        for(const [detalles,permiso] of [[pendientes.serviciosContexto,'servicios.crear'],[pendientes.notasContexto,'notas.gestionar']]){
            for(const x of lista(detalles)){
                if(!x.canonico||!x.reserva?.id||x.estado==='en_sistema')continue;
                const clave=claveReservaAviso(x.reserva);
                if(!ambito.has(clave)||operacionLista(x,permiso))continue;
                const concepto=normalizar(x.servicio?.concepto);
                if(permiso==='servicios.crear'&&x.estado==='revisar'&&x.ingresoPendiente&&concepto&&
                    servicios.get(clave)?.every(y=>y.item_id!==x.item_id&&normalizar(y.servicio?.concepto)!==concepto))continue;
                if(!dudas.has(clave))dudas.set(clave,new Set());
                dudas.get(clave).add(avisoOperativo(x,permiso==='servicios.crear'));
            }
        }
        const items=lista(registros).map(cotejarAlta).map(item=>{
            const alertaMemoria=alertas?.get(item.actual?.id);
            // Para el Full Day ya se leyó esta misma alerta antes de comparar.
            // Conservar el motivo específico obtenido con la ficha de H.
            if(alertaMemoria)return item.rotuloFullDayVerificado&&item.alertaMemoria?item:{...item,alertaMemoria};
            if(item.retirosServicios?.length)return {...item,alertaServicio:'Verificar cambio de servicio'};
            const motivos=dudas.get(claveReservaAviso(item.actual));
            if(motivos)return {...item,alertaServicio:[...motivos].join(' ')};
            return item;
        });
        // Una nota y un alta de la misma estadía no deben eludir una alerta.
        const bloqueadas=new Set(items.filter(motivoRevision).map(i=>claveReservaAviso(i.actual||i.anterior)));
        for(const g of pendientes.gruposAlta||[]){
            const miembros=items.filter(i=>g.ids.includes(i.actual?.id));
            if(miembros.length!==g.ids.length||miembros.some(motivoRevision))
                for(const i of miembros)bloqueadas.add(claveReservaAviso(i.actual));
        }
        return items.flatMap(item => {
            if (bloqueadas.has(claveReservaAviso(item.actual||item.anterior))) return [{...item,accionable:false,requiereInformeCompleto:true}];
            if (item.tipo !== 'modificacion') return [item];
            const originales = lista(item.cambios);
            const cambios = originales.filter(visibleEnBurbuja);
            if (!cambios.length) return [];
            // Las modificaciones mixtas se revisan en el informe completo para
            // evitar que Incorporar aplique campos que la burbuja no muestra.
            return cambios.length === originales.length ? [item] : [{...item, cambios, accionable:false, requiereInformeCompleto:true}];
        });
    }
    function proyectarBurbuja(resultado, registros, opciones, pendientes, alertas) {
        const visibles = registrosBurbuja(registros,pendientes,alertas);
        if (!visibles.length) return null;
        const aviso = proyectarPendientesAviso(resultado, visibles.map(item=>({...item})), opciones);
        aviso.soloNovedades = true;
        aviso.abonos = [];
        aviso.advertencias = [];
        aviso.ambiguas = [];
        aviso.no_comparables = [];
        return aviso;
    }
    // Una novedad y un pendiente son cosas distintas. Cerrar el aviso no
    // elimina la evidencia, y recuperar el historial no amplía el aviso nuevo.
    function esCandidatoMemoria(item,hoy){
        const r=item.actual||item.anterior;
        if(!r)return false;
        // Las salidas de hoy todavía se atienden. El historial completo sigue
        // en el informe, incluyendo las estadías terminadas y datos financieros.
        if((r.fecha_checkout||r.fecha_checkin)<hoy && !item.alertaSalida && r.estado_operativo!=='checked_out' && !lista(item.cambios).some(c=>
            c.campo==='estado_operativo'&&c.ahora==='checked_out'))return false;
        return item.tipo!=='modificacion'||lista(item.cambios).some(visibleEnBurbuja)||Boolean(motivoRevision(item));
    }
    const admiteMemoria = libro => libro?.memoriaPersistente || libro?.memoriaDeSesion;
    function permisoMemoria(){
        return Boolean(admiteMemoria(root.HAIKU_LIBRO_RESERVA_V1)&&root.haikuSesion?.auth?.id&&
            esAdministrador()&&root.haikuTienePermiso?.('reservas.ver')===true);
    }
    // Agrupación exclusivamente visual. La cuenta, la comparación por fecha
    // y la validación de las acciones conservan cada cabaña por separado.
    function agruparConfirmaciones(filas){
        const grupos=new Map(),resultado=filas.slice();
        for(const [indice,fila] of filas.entries()){
            const {item,detalle}=fila,r=item.actual,g=r?.reparto_grupo;
            if(!g?.clave||g.conflicto||!r.titular||!r.fecha_checkin||!r.fecha_checkout||
                !r.huespedes_grupo||!r.huespedes_total||r.ocupacion_contradictoria||
                item.tipo!=='nueva'||item.sistema||item.alertaOcupacion||item.alertaSalida||item.alertaServicio||
                item.requiereConfirmarEstadia||item.revision?.conflictoRutAlta)continue;
            const cabanas=lista(g.cabanas).slice().sort((a,b)=>a-b);
            if(cabanas.length<2||!cabanas.includes(r.cabana)||new Set(cabanas).size!==cabanas.length)continue;
            const prefijo='Grupo de cabañas '+cabanas.join(', ')+' · ';
            if(!detalle?.startsWith(prefijo)||detalle!==(item.alertaCloudbeds||item.alertaMemoria))continue;
            const motivo=detalle.slice(prefijo.length);
            const cambio=motivo.match(/^Confirmación distinta\. Libro (confirmada|pendiente) · Cloudbeds (pendiente|confirmada)(?: · (?:Informe del|Detectado el) [^·]+)?$/);
            if(!cambio||cambio[1]===cambio[2])continue;
            const clave=JSON.stringify([g.clave,r.titular,r.fecha_checkin,r.fecha_checkout,r.huespedes_grupo,cabanas,motivo]);
            if(!grupos.has(clave))grupos.set(clave,{cabanas,motivo,indices:[]});
            grupos.get(clave).indices.push(indice);
        }
        for(const {cabanas,motivo,indices} of grupos.values()){
            // Una fila ausente, duplicada o con otro motivo impide agrupar.
            const presentes=new Set(indices.map(i=>filas[i].cabana));
            if(indices.length!==cabanas.length||!cabanas.every(c=>presentes.has(c)))continue;
            const [primera,...resto]=indices;
            resultado[primera]={...filas[primera],cabana:cabanas.join(', '),detalle:motivo};
            for(const i of resto)resultado[i]=null;
        }
        return resultado.filter(Boolean);
    }
    function resumenMemoria(pendientes,hoy){
        const registros=registrosBurbuja(lista(pendientes.items),pendientes);
        const listos=[],revisar=[],grupos=new Set(),posibles=new Map();
        let incompleto=false;
        for(const item of registros){
            const r=item.actual||item.anterior;
            if(!r||!esCandidatoMemoria(item,hoy))continue;
            const fin=r.fecha_checkout||r.fecha_checkin;
            if(item.sistema?.estado_operativo==='checked_out'||
                (fin<hoy&&item.sistema?.estado_operativo!=='hospedada'))continue;
            const fuente=item.fuente_vigente?.estado;
            if(!['cancelacion','retiro'].includes(item.tipo)&&fuente!=='verificada'){
                if(!fuente||['no_disponible','lectura_incompleta'].includes(fuente))incompleto=true;
                continue;
            }
            // La celda sola no identifica una estadía. Si una alta y una
            // modificación siguen apuntando a ella, verificar el caso en conjunto.
            const id=claveReservaAviso(r);
            if(!posibles.has(id))posibles.set(id,[]);
            posibles.get(id).push(item);
        }
        for(const lote of posibles.values()){
            const item=lote.find(motivoRevision)||lote[0],r=item.actual||item.anterior;
            const grupo=r.reparto_grupo?.clave;
            const fila={titular:r.titular,cabana:r.cabana,entrada:r.fecha_checkin,salida:r.fecha_checkout};
            const {incorporacion,porRevisar}=clasificarIncorporacionAviso({...pendientes,items:lote});
            const listo=incorporacion.listos[0];
            if(lote.length===1&&listo&&!item.requiereConfirmarEstadia&&!item.requiereInformeCompleto&&!motivoRevision(item)){
                listos.push({...fila,detalle:listo.resumen.join(' · '),item});
                continue;
            }
            const motivo=motivoRevision(item)||
                (item.tipo==='cancelacion'&&item.estado==='pendiente'&&'Cancelación pendiente de confirmar')||
                (item.tipo==='retiro'&&item.sistema&&item.fuente_vigente?.estado==='ausencia_verificada'&&'La reserva ya no figura en el Libro')||
                (item.requiereConfirmarEstadia&&'Confirmar el cambio de estadía')||
                (item.retirosServicios?.length&&'Verificar cambio de servicio')||
                (porRevisar.some(x=>x.revisar.length)&&'Servicio o nota por revisar')||
                (item.revision?.conflictoRutAlta&&'Revisar identidad de la reserva')||
                (grupo&&r.huespedes_grupo&&!r.huespedes_total&&'Revisar la distribución del grupo')||
                (item.altaSinCoincidencia&&!r.huespedes_total&&!r.huespedes_grupo&&!r.adultos&&!r.ninos&&'Falta la cantidad de huéspedes')||
                (item.altaSinCoincidencia&&'Reserva pendiente de completar')||
                (item.sistema&&item.cambios?.some(c=>c.campo==='estado_confirmacion'||c.campo==='estado_operativo')&&'Revisar el estado de la reserva')||
                (lote.length>1&&'Revisar cambios de la misma estadía')||
                (item.requiereInformeCompleto&&'Revisar los cambios de esta reserva en conjunto');
            if(!motivo)continue;
            if(item.cabanasRevision?.length&&motivo===item.alertaGrupo){
                const clave=JSON.stringify([r.titular,r.fecha_checkin,r.fecha_checkout,item.cabanasRevision,motivo]);
                if(grupos.has(clave))continue;
                grupos.add(clave);
                fila.cabana=item.cabanasRevision.join(', ');
            }else if(grupo&&r.huespedes_grupo&&!r.huespedes_total){
                if(grupos.has(grupo))continue;
                grupos.add(grupo);
                fila.cabana=r.reparto_grupo.cabanas?.join(', ')||fila.cabana;
            }
            revisar.push({...fila,detalle:motivo,item});
        }
        const porFecha=(a,b)=>String(a.entrada).localeCompare(String(b.entrada))||Number(a.cabana)-Number(b.cabana);
        return {listos:listos.sort(porFecha),revisar:revisar.sort(porFecha),incompleto};
    }
    // Una elección de la ficha vigente pertenece a este lote, nunca al
    // historial ni a otra versión de las fuentes. Al retirarla caduca el lote.
    let eleccionActual;
    root.addEventListener?.('haiku:memoria-fin-sesion',()=>{eleccionActual=undefined;});
    function separarFichasActuales(resumen,eleccion,actual,sincronizacion){
        const vigentes=new Set();
        const puedeElegir=()=>actual()&&esAdministrador()&&sincronizacion?.estado==='cuenta';
        resumen.listos=resumen.listos.filter(f=>{
            const i=f.item,r=i.actual;
            if(!i.fichaActualOpcional){
                if(i.tipo!=='nueva'||i.ampliacionComprobada===true||!i.ids_detectados?.length||
                    !lista(i.cambios).some(c=>c.campo==='fecha_checkout')||
                    !lista(i.cambios).some(c=>c.campo==='notas_importantes'))return true;
                const detalle='Falta comprobar la ampliación y las notas con el Libro y el PDF.';
                resumen.revisar.push({...f,detalle,item:{...i,accionable:false,alertaMemoria:detalle,requiereInformeCompleto:true}});
                return false;
            }
            const clave=claveEleccion(i);
            vigentes.add(clave);
            const cambiar=incluir=>{
                if(!puedeElegir()||!eleccion.vigentes.has(clave)||eleccion.claves.has(clave)===incluir)return false;
                if(incluir)eleccion.claves.add(clave);
                else eleccion.claves.delete(clave);
                eleccion.revision++;
                return true;
            };
            if(puedeElegir()&&eleccion.claves.has(clave)){
                f.deshacerFichaActual=()=>cambiar(false);
                return true;
            }
            const fecha=d=>d.split('-').reverse().join('/');
            const total=root.HAIKU_LIBRO_SEMANTICA.totalPersonas(r);
            const actuales=['Confirmada',r.noches+' noches',total+(total===1?' huésped':' huéspedes')];
            if(r.mascotas)actuales.push(r.mascotas+(r.mascotas===1?' perro':' perros'));
            if(r.camas_adicionales)actuales.push(r.camas_adicionales+(r.camas_adicionales===1?' cama adicional':' camas adicionales'));
            const detalle='Libro y PDF coinciden. La salida pasó del '+fecha(i.salidaAnteriorAlta)+' al '+fecha(r.fecha_checkout)+
                (i.conservaNotasPrevias?'. La nota actual conserva los pedidos anteriores.':'. No se pueden comparar las notas anteriores.');
            resumen.revisar.push({...f,item:{...i,accionable:false,alertaMemoria:detalle,requiereInformeCompleto:true},
                detalle,fichaActual:actuales.join(' · '),...(puedeElegir()?{usarFichaActual:()=>cambiar(true)}:{})});
            return false;
        });
        eleccion.vigentes=vigentes;
        for(const k of eleccion.claves)if(!vigentes.has(k))eleccion.claves.delete(k);
        if(vigentes.size)resumen.revisar.sort((a,b)=>String(a.entrada).localeCompare(String(b.entrada))||Number(a.cabana)-Number(b.cabana));
    }
    const claveEleccion=i=>JSON.stringify([i.altaDesdeFicha,i.id,i.ids_detectados,i.salidaAnteriorAlta]);
    async function obtenerMemoria(vigente=()=>true){
        const libro=root.HAIKU_LIBRO_RESERVA_V1, d=root.HAIKU_LIBRO_DIFERENCIAS_V1;
        if(!permisoMemoria()||!d||!instalar())throw Error('No se puede comprobar el Libro en esta sesión.');
        await libro.listo();
        const autor=root.haikuSesion?.auth?.id;
        if(!vigente()||!permisoMemoria())throw Error('La sesión cambió.');
        await root.HAIKU_CLOUDBEDS_COTEJO_V1?.revalidarPDF?.(root.haikuSupabase);
        if(autor!==root.haikuSesion?.auth?.id)throw Error('La sesión cambió.');
        const {generacion,version,cargado}=libro.estado(),cuenta=root.haikuSesion?.auth?.id;
        const hoy=d.hoyChile(),ventana=d.ventanaActualizacion(hoy),revisionInforme=revisionCotejo();
        const fuente=JSON.stringify([cuenta,generacion,version,hoy,revisionInforme]);
        if(eleccionActual?.fuente!==fuente)eleccionActual={fuente,claves:new Set(),revision:0};
        const eleccion=eleccionActual,revisionEleccion=eleccion.revision;
        const mismaFuente=()=>eleccionActual===eleccion&&eleccion.revision===revisionEleccion&&permisoMemoria()&&cuenta===root.haikuSesion?.auth?.id&&
            libro.estado().generacion===generacion&&libro.estado().version===version&&d.hoyChile()===hoy&&revisionCotejo()===revisionInforme;
        const actual=()=>vigente()&&mismaFuente();
        if(!cargado||!actual())throw Error('El Libro cambió.');
        // Si se cerró la pestaña justo al llegar el archivo o se saltó la
        // notificación, recuperar el par guardado una vez. No descargar Drive.
        const inicio=Date.now();
        const previa=await libro.leerCambiosDetectados({comprobarCopia:true});
        if(!actual())throw Error('La sesión cambió.');
        const pendienteLectura=!version||previa?.ultima_lectura?.version!==version||previa?.ultima_lectura?.dia!==hoy;
        let parcial=false;
        if(pendienteLectura){
            const comparado=await leerResultado();
            if(!actual()||generacionInforme(comparado)!==generacion)throw Error('La lectura cambió.');
            parcial=!['ok','sin_cambios','sin_linea_base'].includes(comparado.estado);
            if(version&&!parcial){
                const registro=await libro.leerCambiosDetectados();
                if(registro?.ultima_lectura?.version!==version||registro?.ultima_lectura?.dia!==hoy){
                    cacheCompartida.invalidar();
                    throw Error('No se pudo conservar la lectura en este navegador.');
                }
            }
        }
        if(!actual())throw Error('La sesión cambió.');
        const informe={estado:'ok',libro_actual:{generacion},ventana,hoy,generado_en:new Date().toISOString()};
        const opcionesCache={memoria:true,consultarHistorialYFinanzas:false,vigente:actual};
        let pendientes=await crearCachePendientes(opcionesCache).obtener(informe);
        if(Date.now()-inicio>=1000)await libro.leerCambiosDetectados({comprobarCopia:true});
        if(!actual())throw Error('Los datos cambiaron.');
        let resumen=resumenMemoria(pendientes,hoy),sincronizacion,integrarCuenta;
        const nube=root.HAIKU_LIBRO_MEMORIA_CUENTA_V1;
        if(nube){
            try{
                const datos=await nube.sincronizar(root,{cuenta,libro,hoy,ventana,vigente:actual,
                    items:[...resumen.listos,...resumen.revisar].map(x=>x.item)});
                if(datos.integrar){
                    // Si el segundo equipo tiene otros casos, revalidar también
                    // el lote conjunto. Las aprobaciones de otro equipo no viajan.
                    const cache=crearCachePendientes({...opcionesCache,integrarCuenta:xs=>datos.integrar(xs,true),
                        guardar:async()=>{}});
                    const juntos=await cache.obtener(informe);
                    if(!actual())throw Error('Cambió la sesión.');
                    resumen=resumenMemoria(juntos,hoy);
                    pendientes=juntos;
                    integrarCuenta=datos.integrar;
                }
                sincronizacion={estado:datos.estado,sinCoincidencia:datos.sinCoincidencia,
                    ...(datos.comparacionesGuardadas?{comparacionesGuardadas:true}:{})};
            }catch(error){
                if(!actual()||error?.lecturaCambiada)throw error;
                sincronizacion={estado:'local'};
            }
            if(!actual())throw Error('Los datos cambiaron.');
            if(Date.now()-inicio>=1000)await libro.leerCambiosDetectados({comprobarCopia:true});
            if(!actual())throw Error('Los datos cambiaron.');
        }
        separarFichasActuales(resumen,eleccion,actual,sincronizacion);
        const motivosEstado=await agregarEstados(resumen,pendientes,generacion);
        if(!actual())throw Error('Cambió la sesión o la lectura del Libro.');
        const {listos,incompleto}=resumen;
        const revisionesVisibles=agruparConfirmaciones(resumen.revisar);
        const revisar=revisionesVisibles.map(({item,...fila})=>{
            if(item.salidaCotejada){
                // El acceso solo abre la ficha. La salida conserva su flujo,
                // permisos y confirmación y jamás forma parte del lote.
                fila.verReserva=boton=>{
                    const panel=root.HAIKU_INSPECTOR_V1||root.HAIKU_PANELES_V1;
                    if(!actual()||!panel?.abrirReserva||
                        !root.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(item.actual)?.salidaVerificada)return false;
                    return panel.abrirReserva(item.sistema.reserva_id,boton);
                };
            }
            return fila;
        });
        const opciones=new Map();
        const representados=new Set();
        const filas=listos.flatMap(({item,...r},i)=>{
            const clave='l'+i;
            const grupo=item.tipo==='nueva'&&pendientes.gruposAlta?.find(g=>g.ids.includes(item.actual.id));
            if(grupo){
                if(representados.has(grupo))return [];
                representados.add(grupo);
                const miembros=grupo.ids.map(id=>listos.find(f=>f.item.tipo==='nueva'&&f.item.actual.id===id)?.item);
                if(!miembros.every(Boolean)){
                    revisar.push({...r,cabana:grupo.cabanas.join(', '),detalle:'Revisa el grupo completo en el Libro.'});
                    return [];
                }
                opciones.set(clave,miembros);
                return {...r,cabana:grupo.cabanas.join(', '),detalle:'Reserva de grupo · '+repartoAlta(grupo),clave};
            }
            opciones.set(clave,[item]);
            return {...r,clave};
        });
        // Una sola fila también en el desglose por día y el contador anterior.
        // Solo se agrupa la vista. La cuenta conserva cada coordenada original.
        const visibles=filas.map(f=>{
            const miembros=opciones.get(f.clave),item=miembros[0];
            return {item:miembros.length===1?item:{...item,actual:{...item.actual,cabana:f.cabana}}};
        });
        async function verInforme(visible){
            // El resumen de memoria puede reunir varias versiones. El informe
            // debe salir del comparador, nunca de la selección recortada.
            if(!mismaFuente()||!visible())return false;
            const completo=await cacheCompartida.obtener();
            await libro.leerCambiosDetectados({comprobarCopia:true});
            if(!mismaFuente()||!visible())return false;
            cachePendientesCompartida.invalidar();
            if(integrarCuenta){
                const ampliado=crearCachePendientes({integrarCuenta,consultarHistorialYFinanzas:false,
                    vigente:mismaFuente,guardar:async()=>{}});
                insertarResultado(completo,ampliado);
            }else mostrarResultado(completo);
            return true;
        }
        // Contar por estadía, sin exponer filas, nombres ni claves al aviso.
        // Una reserva puede llegar del otro PC con otro id de historial.
        function anteriores(aviso){
            const fuente=fuentesAviso.get(aviso);
            if(!actual()||!fuente||fuente.cuenta!==cuenta||fuente.version!==version||
                fuente.revisionCotejo!==revisionInforme||generacionInforme(aviso)!==generacion)return null;
            const claves=r=>{
                if(!r)return [];
                const k=[JSON.stringify([normalizar(r.titular),Number(r.cabana),r.fecha_checkin,r.fecha_checkout])];
                if(r.reparto_grupo?.clave)k.push('grupo:'+r.reparto_grupo.clave);
                return k;
            };
            const actuales=new Set(['nuevas','modificadas','cancelaciones_confirmadas','ya_no_aparecen']
                .flatMap(c=>lista(aviso[c])).flatMap(x=>[...claves(x.actual),...claves(x.anterior)]));
            const anterior=({item})=>!claves(item.actual||item.anterior).some(k=>actuales.has(k));
            return {revisar:agruparConfirmaciones(resumen.revisar.filter(anterior)).length,
                listos:filas.filter(f=>opciones.get(f.clave).every(item=>anterior({item}))).length};
        }
        return {listos:filas,revisar,anteriores,incompleto:incompleto||parcial,sincronizacion,
            fuentePDF:root.HAIKU_CLOUDBEDS_COTEJO_V1?.fuentePDF?.(sincronizacion?.comparacionesGuardadas),
            incluyeEstadoPDF:propuesta=>actual()&&listos.some(f=>accionesEstado.get(f.item)?.propuesta===propuesta),
            motivoEstadoPDF:propuesta=>actual()&&motivosEstado.get(propuesta),
            // Las categorías por fecha y los avisos de servicios incluyen
            // también los casos en revisión. Esta proyección es solo visual.
            vistaBurbuja(){
                if(!actual())return null;
                return proyectarBurbuja(informe,[...visibles,...resumen.revisar].map(f=>f.item));
            },
            seleccionar(claves){
                if(!actual()||!Array.isArray(claves)||!claves.length)return null;
                const items=[...new Set(claves)].flatMap(k=>opciones.get(k));
                if(items.some(x=>!x))return null;
                const estados=items.map(i=>accionesEstado.get(i)).filter(Boolean);
                const delLibro=items.filter(i=>!accionesEstado.has(i));
                const {incorporacion}=clasificarIncorporacionAviso({...pendientes,items:delLibro});
                if(incorporacion.listos.length+estados.length!==new Set(claves).size)return null;
                const aviso=proyectarBurbuja(informe,items);
                if(!aviso)return null;
                aviso.desdeMemoria=true;
                Object.defineProperty(aviso,'verInformeCompleto',{value:verInforme});
                aviso.incorporacion={...incorporacion,pendientes:[],listos:[
                    ...incorporacion.listos,...estados.map(x=>x.movimiento)]};
                // El mismo flujo de confirmación de siempre, acotado al conjunto
                // seleccionado y sin autorizar datos del resto del historial.
                const altasReleidas=new Map(items.filter(i=>i.altaDesdeFicha).map(i=>[i.actual.id,i.altaDesdeFicha]));
                const elegidas=items.filter(i=>i.fichaActualOpcional).map(claveEleccion);
                const eleccionVigente=()=>mismaFuente()&&elegidas.every(k=>eleccion.claves.has(k));
                if(elegidas.length&&!eleccionVigente())return null;
                const ampliaciones=new Map(items.filter(i=>i.altaDesdeFicha&&i.salidaAnteriorAlta)
                    .map(i=>[i.actual.id,{salidaAnteriorAlta:i.salidaAnteriorAlta,altaDesdeFicha:i.altaDesdeFicha}]));
                const base=estados.length?proyectarBurbuja(informe,delLibro):aviso;
                alcancesIncorporacion.set(aviso,{informe:base,pendientesFuera:[],cuenta,version,generacion,hoy,
                    ampliaciones,...(elegidas.length?{eleccionVigente}:{}),
                    estados,soloEstados:!delLibro.length,incorporacionLibro:estados.length?incorporacion:null,
                    firmaSeleccion:estados.length?JSON.stringify(aviso.incorporacion):null,
                    revisionCotejo:revisionInforme,altasReleidas,salidas:salidasSeleccionadas(delLibro)});
                return aviso;
            },
            verInforme:(visible=()=>true)=>verInforme(()=>vigente()&&visible())};
    }
    async function obtenerResultadoAviso(opciones) {
        const burbuja = opciones?.soloBurbuja === true;
        const cuenta=root.haikuSesion?.auth?.id;
        const resultado=await leerResultado(opciones);
        if (burbuja && (!hayCambiosBurbuja(resultado) || resultado.estado === 'sin_linea_base' ||
            generacionInforme(resultado) !== root.HAIKU_LIBRO_RESERVA_V1?.estado().generacion)) return null;
        if (opciones?.soloCambiosNuevos) {
            if (generacionInforme(resultado) !== root.HAIKU_LIBRO_RESERVA_V1?.estado().generacion || resultado.estado === 'sin_linea_base') return null;
            if (!tieneCambiosDelLibro(resultado)) {
                // Un aviso de lectura puede presentarse sin volver a contrastar el historial.
                return resultado.estado === 'sin_cambios' && !lista(resultado.advertencias).length ? null : resultado;
            }
        }
        const proyectar = burbuja ? proyectarBurbuja : proyectarPendientesAviso;
        const comprobacionAbonos=comprobarAbonos(resultado);
        try{
            // La burbuja compara sólo las dos últimas versiones. El informe conserva su historial.
            // Si aparece un Full Day, consultar sus marcas antes de comparar
            // con H. Reutilizar esa única lectura sin sumar casos al aviso.
            let anticipadas;
            const prepararRotulos=async items=>{
                const rotulos=new Set();
                anticipadas=await revisionesCuenta(cuenta,{items},rotulos);
                return items.map(x=>rotulos.has(x)?{...x,rotuloFullDayVerificado:true,
                    alertaMemoria:anticipadas.get(x.actual.id)}:x);
            };
            const cache = burbuja ? crearCachePendientes({soloAviso:true,consultarHistorialYFinanzas:false,prepararRotulos}) : cachePendientesCompartida;
            const [pendientes]=await Promise.all([cache.obtener(resultado),comprobacionAbonos]);
            if (!burbuja) registroLeido.set(resultado,pendientes.registrosAviso);
            const alertas=burbuja?anticipadas??await revisionesCuenta(cuenta,pendientes):null;
            const aviso=proyectar(resultado,pendientes.registrosAviso,{resueltos:lista(pendientes.resueltos).length>0},pendientes,alertas);
            if (!aviso) return null;
            if(burbuja&&cuenta!==root.haikuSesion?.auth?.id)return null;
            const fuente={cuenta,version:root.HAIKU_LIBRO_RESERVA_V1?.estado?.().version,revisionCotejo:revisionCotejo()};
            if(burbuja&&permisoMemoria())fuentesAviso.set(aviso,fuente);
            const alcance = burbuja ? {...pendientes, items:registrosBurbuja(pendientes.items,pendientes,alertas)} : pendientes;
            const {incorporacion,seleccion,porRevisar}=clasificarIncorporacionAviso(alcance);
            incorporacion.pendientes=burbuja ? [] : listarPendientesIngreso(resultado,porRevisar);
            if(burbuja){
                // La burbuja no debe sugerir que el botón aplica también a casos bloqueados.
                for(const item of [...aviso.nuevas,...aviso.modificadas]){
                    if(seleccion.has(claveReservaAviso(item.actual||item.anterior)))continue;
                    if(!esAdministrador())item.motivoBurbuja='Se requiere una sesión de administrador.';
                    else if(motivoRevision(item))item.motivoBurbuja=motivoRevision(item);
                    else if(item.requiereInformeCompleto)item.motivoBurbuja='Hay otros cambios en esta reserva. Revísalos en el informe completo.';
                    else if(item.fuente_vigente && item.fuente_vigente.estado!=='verificada')item.motivoBurbuja='Falta verificar la reserva en el Libro vigente.';
                    else if(item.requiereConfirmarEstadia)item.motivoBurbuja='Confirma la estadía en el informe antes de actualizarla.';
                    else if(item.accionable && root.haikuTienePermiso?.(item.tipo==='nueva'?'reservas.crear':'reservas.editar')===false)item.motivoBurbuja='Tu cuenta no tiene permiso para guardar este cambio.';
                    else if(item.tipo==='modificacion'&&!item.sistema)item.motivoBurbuja='No se pudo vincular la estadía con seguridad. Revisa el informe.';
                    else item.motivoBurbuja='El cambio necesita revisión en el informe antes de incorporarlo.';
                }
            }
            aviso.incorporacion=incorporacion;
            if(seleccion.size){
                // El guardado comprueba las estadías elegidas. La lista conserva
                // los ingresos pendientes de las demás estadías ya cotejadas.
                const informe={generado_en:aviso.generado_en,ventana:aviso.ventana,libro_actual:{...aviso.libro_actual,generacion:generacionInforme(resultado)}};
                for(const campo of ['nuevas','modificadas','cancelaciones_confirmadas','ya_no_aparecen'])
                    informe[campo]=aviso[campo].filter(x=>seleccion.has(claveReservaAviso(x.actual||x.anterior)));
                alcancesIncorporacion.set(aviso,{informe,pendientesFuera:porRevisar.filter(x=>!seleccion.has(x.clave)),
                    ...(burbuja?{automatico:true,revisionCotejo:fuente.revisionCotejo,autor:cuenta,
                        salidas:salidasSeleccionadas(alcance.items.filter(i=>i.actual&&seleccion.has(claveReservaAviso(i.actual))))}:{})});
            }
            return aviso;
        }catch(_){
            if (burbuja) {
                const cierres=await leerCierresCancelacion();
                const actuales=extraerCambiosDetectados(resultado,generacionInforme(resultado));
                return proyectarBurbuja(resultado,cambiosEnVentana(sinAvisosCerrados(actuales,cierres),resultado.ventana),{sinVerificar:true});
            }
            const [registros]=await Promise.all([conservarRegistros(resultado),comprobacionAbonos]);
            const aviso=proyectar(resultado,registros,{sinVerificar:true});
            if (!aviso) return null;
            aviso.incorporacion={listos:[],pendientes:[]};
            return aviso;
        }
    }
    function mostrarResultado(resultado) {
        if (!instalar()) throw new Error('Haku todavía no está disponible.');
        return insertarResultado(origenAvisos.get(resultado)||resultado);
    }
    function instalar() {
        if (instalado || !root.document) return instalado;
        const doc = root.document, campo = doc.getElementById('haiku-asistente-texto'), enviar = doc.getElementById('haiku-asistente-enviar'), mensajes = doc.getElementById('haiku-asistente-mensajes');
        if (!campo || !enviar || !mensajes) return false;
        instalado = true;
        const generacion = () => root.HAIKU_LIBRO_RESERVA_V1?.estado().generacion;
        const diaActual = () => root.HAIKU_LIBRO_DIFERENCIAS_V1?.hoyChile?.();
        const observadores = new Set(), observadoresCambios = new Set();
        let generacionDetectada, generacionConCambios, diaDetectado;
        observarDeteccion = (informar, soloCambiosNuevos) => {
            const avisar = () => { try { informar(); } catch (_) { /* El aviso visual es independiente de la lectura. */ } };
            const grupo = soloCambiosNuevos ? observadoresCambios : observadores;
            const detectada = soloCambiosNuevos ? generacionConCambios : generacionDetectada;
            grupo.add(avisar);
            if (detectada != null && detectada === generacion() && diaDetectado === diaActual()) avisar();
            return () => grupo.delete(avisar);
        };
        const cache = crearCache(async fechaReferencia=> {
            const cuenta=root.haikuSesion?.auth?.id;
            if (!root.HAIKU_LIBRO_DIFERENCIAS_V1) throw new Error('El comparador del Libro todavía no está disponible.');
            if (diaDetectado !== fechaReferencia) {
                diaDetectado = fechaReferencia;
                generacionDetectada = generacionConCambios = undefined;
            }
            const resultado=await root.HAIKU_LIBRO_DIFERENCIAS_V1.compararUltimasVersiones({fechaReferencia,ventanaOperativa:true,alDetectar(g) {
                if (g !== generacion() || g === generacionDetectada) return;
                generacionDetectada = g;
                for (const avisar of observadores) avisar();
            }});
            if(cuenta!==root.haikuSesion?.auth?.id)throw Error('Cambió la sesión durante la lectura.');
            const gLeida = resultado.libro_actual?.generacion;
            if (gLeida != null && gLeida === generacion() && hayCambiosBurbuja(resultado)) {
                generacionConCambios = gLeida;
                for (const avisar of observadoresCambios) avisar();
            }
            try{
                const libro=root.HAIKU_LIBRO_RESERVA_V1,g=libro?.estado?.().generacion;
                if(libro?.leerCambiosDetectados&&libro?.guardarCambiosDetectados&&resultado.libro_actual?.generacion===g){
                    const previo=await libro.leerCambiosDetectados()||{version:1,cambios:[]};
                    const fusion=fusionarHistorialCambios(previo,resultado,g);
                    fusion.cambios=sinAvisosCerrados(fusion.cambios,await leerCierresCancelacion());
                    registroLeido.set(resultado,fusion.cambios);
                    const version=libro.estado().version;
                    if(admiteMemoria(libro)&&version&&['ok','sin_cambios','sin_linea_base'].includes(resultado.estado)){
                        fusion.ultima_lectura={version,dia:fechaReferencia};
                    }
                    if(cuenta===root.haikuSesion?.auth?.id&&libro.estado().generacion===g&&(JSON.stringify(fusion.cambios)!==JSON.stringify(lista(previo.cambios))||
                        JSON.stringify(fusion.ultima_lectura)!==JSON.stringify(previo.ultima_lectura)))await libro.guardarCambiosDetectados(fusion,previo);
                }
            }catch(error){console.warn('HAIKU · No se pudo conservar el historial local de cambios:',error);}
            return resultado;
        },generacion,diaActual);
        cacheCompartida = cache;
        const cachePendientes=cachePendientesCompartida=crearCachePendientes({consultarHistorialYFinanzas:false,reutilizarFuente:true});
        function invalidarLectura(){
            generacionDetectada=generacionConCambios=undefined;
            cache.invalidar();cachePendientes.invalidar();
        }
        root.addEventListener('haiku:libro-cambio',invalidarLectura);
        root.addEventListener('haiku:memoria-fin-sesion',invalidarLectura);
        root.addEventListener('haiku:libro-incorporado',()=>cachePendientes.invalidar());
        function mensaje(tipo,texto) {
            const el = doc.createElement('div'); el.className = `haiku-asistente-mensaje haiku-asistente-mensaje--${tipo}`; el.textContent = texto; mensajes.appendChild(el); mensajes.scrollTop = mensajes.scrollHeight; return el;
        }
        function enlazarCabecera(contenedor, resultado) {
            const cerrar=contenedor.querySelector?.('[data-haku-cerrar-actualizacion]');
            cerrar?.addEventListener?.('click',()=>doc.getElementById('haiku-asistente-cerrar')?.click());
            contenedor.querySelector?.('[data-haku-revisar-abonos]')?.addEventListener('click',()=>revisarAbonosDesdeAviso(resultado));
        }
        function adjuntarPendientes(contenedor,resultado,cacheActual=cachePendientes) {
            const zona=doc.createElement('div');zona.className='haku-libro-pendientes-zona';
            (contenedor.querySelector?.('.haku-actualizacion-sites__tarjeta')||contenedor).appendChild(zona);
            let revisionVista=0;
            const casos=()=>new Map([...zona.querySelectorAll('[data-haku-caso]')].map(caso=>[caso.dataset.hakuCaso,caso]));
            const cerrarRevision=(vista,clave)=>{
                vista.remove();
                const caso=casos().get(clave);
                (caso?.querySelector('[data-haku-aprobar-pendiente]:enabled')||caso?.querySelector('summary')||
                    zona.querySelector('[data-haku-revalidar-proyecto]'))?.focus?.({preventScroll:true});
            };
            const renderizarConVista=(pendientes,referencia)=>{
                const secciones=()=>new Map([...zona.querySelectorAll('.haiku-pendientes-seccion')].map(d=>[d.firstElementChild.textContent.split(' (')[0],d]));
                const abiertas=secciones();
                const anteriores=casos(),grupoAbierto=zona.querySelector('.haku-pendientes-resueltos')?.open;
                const paneles=[...zona.children].filter(n=>n.matches('.haku-libro-preparacion-zona, .haku-libro-revision-servicios-zona'));
                const foco=doc.activeElement,scroll=mensajes.scrollTop,top=referencia?.getBoundingClientRect().top;
                zona.innerHTML=renderizarPendientes(pendientes);
                const actuales=casos(),grupo=zona.querySelector('.haku-pendientes-resueltos');
                if(grupo)grupo.open=Boolean(grupoAbierto);
                for(const [titulo,seccion] of secciones())if(abiertas.has(titulo))seccion.open=abiertas.get(titulo).open;
                for(const [clave,anterior] of anteriores){
                    const actual=actuales.get(clave),vista=anterior.classList.contains('haiku-reparto-grupo')?null:anterior.querySelector('.haku-libro-preparacion-zona');
                    if(actual){
                        actual.open=anterior.open;
                        const detalle=actual.querySelector('.haku-pendiente-comparacion');
                        if(detalle)detalle.open=anterior.querySelector('.haku-pendiente-comparacion')?.open===true;
                    }
                    if(!vista)continue;
                    if(actual?.closest('.haku-pendientes-resueltos')){
                        if(!vista.dataset.hakuGuardado)continue;
                        grupo.open=true;
                    }
                    if(actual)actual.querySelector('.haku-pendiente-detalle').appendChild(vista);
                    else if(vista.dataset.hakuGuardado)paneles.push(vista);
                }
                zona.append(...paneles);
                if(foco?.isConnected&&zona.contains(foco))foco.focus({preventScroll:true});
                mensajes.scrollTop=scroll;
                if(referencia?.isConnected&&Number.isFinite(top))
                    mensajes.scrollTop+=referencia.getBoundingClientRect().top-top;
            };
            const actualizarTrasGuardar=vista=>{
                root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
                cacheActual.invalidar();
                if(cacheActual!==cachePendientes)cachePendientes.invalidar();
                if(zona.isConnected===false)return;
                vista.dataset.hakuGuardado='1';
                const detalle=vista.closest('.haku-pendiente-detalle');
                if(detalle){
                    const estado=detalle.querySelector(':scope > small');
                    if(estado)estado.textContent='INCORPORACIÓN GUARDADA';
                    const explicacion=detalle.querySelector('.haku-pendiente-explicacion');
                    if(explicacion)explicacion.hidden=true;
                    const aprobar=detalle.querySelector('[data-haku-aprobar-pendiente]');
                    if(aprobar)aprobar.disabled=true;
                }
                return cargar(true,true,vista);
            };
            const cargar=async(revalidar,conservarVista=false,referencia=null)=>{
                const revision=++revisionVista;
                if(!conservarVista)zona.innerHTML='<section class="haku-libro-pendientes"><p>Revisando qué falta guardar en Proyecto H…</p></section>';
                try{
                    const pendientes=await cacheActual.obtener(resultado,{revalidar});
                    if(revision!==revisionVista||zona.isConnected===false)return;
                    if(cacheActual===cachePendientes)registroLeido.set(resultado,pendientes.registrosAviso);
                    const contexto=root.HAIKU_LIBRO_CONTEXTO_V1;
                    const presentacion=cacheActual===cachePendientes&&contexto?.enriquecer
                        ? {...pendientes,preparacion:pendientes.preparacion,
                            items:await contexto.enriquecer(lista(pendientes.items),root.haikuSupabase,{comparacion:{
                            serviciosDetalle:pendientes.serviciosContexto,notasDetalle:pendientes.notasContexto}})}
                        : pendientes;
                    if(revision!==revisionVista||zona.isConnected===false)return;
                    if(conservarVista)renderizarConVista(presentacion,referencia);
                    else zona.innerHTML=renderizarPendientes(presentacion);
                    for(const [indice,item]of lista(pendientes.items).entries())if(item.retirosServicios?.length){
                        const card=zona.querySelector?.('[data-haku-detalle="'+indice+'"]');
                        if(card)root.HAIKU_LIBRO_CONSULTAS?.renderizarCambiosLibro?.(card,item.retirosServicios);
                    }
                    const pendientesVigentes=async()=>{
                        await root.HAIKU_LIBRO_RESERVA_V1?.listo?.();
                        return pendientes.generacion===root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion
                            ? pendientes : cacheActual.obtener(resultado,{revalidar:true});
                    };
                    for(const ver of zona.querySelectorAll?.('[data-haku-ver-reserva]')||[]){
                        ver.addEventListener('click',()=>{
                            const item=pendientes.items[Number(ver.dataset.hakuVerReserva)];
                            if(item?.sistema?.reserva_id)(root.HAIKU_INSPECTOR_V1||root.HAIKU_PANELES_V1)?.abrirReserva?.(item.sistema.reserva_id,ver);
                        });
                    }
                    for(const ver of zona.querySelectorAll?.('[data-haku-ver-resuelta]')||[]){
                        ver.addEventListener('click',()=>{
                            const item=pendientes.resueltosDetalle?.[Number(ver.dataset.hakuVerResuelta)];
                            if(item?.sistema?.reserva_id)(root.HAIKU_INSPECTOR_V1||root.HAIKU_PANELES_V1)?.abrirReserva?.(item.sistema.reserva_id,ver);
                        });
                    }
                    for(const manual of zona.querySelectorAll?.('[data-haku-aprobar-pendiente]')||[]){
                        manual.addEventListener('click',async()=>{
                            if(manual.disabled)return;
                            let item=pendientes.items[Number(manual.dataset.hakuAprobarPendiente)];
                            let revisionServicios=revisionServiciosPendiente(item,pendientes.generacion);
                            let revisionCancelacion=revisionCancelacionPendiente(item,pendientes.generacion);
                            if(!esAdministrador()||(!item?.preparacion&&!revisionServicios&&!revisionCancelacion))return;
                            manual.disabled=true;manual.setAttribute?.('aria-busy','true');
                            const destino=manual.closest('.haku-pendiente-detalle');
                            destino.querySelector?.('.haku-libro-preparacion-zona')?.remove?.();
                            const vista=doc.createElement('div');vista.className='haku-libro-preparacion-zona';
                            if(revisionCancelacion){
                                vista.className+=' haku-libro-preparacion-zona--cancelacion';vista.setAttribute?.('role','status');
                            }
                            vista.textContent=revisionCancelacion?'Comprobando la cancelación…':'Comprobando este cambio antes de pedir tu confirmación…';
                            destino.appendChild(vista);
                            let cancelacionAbierta=false;
                            try{
                                const actuales=await pendientesVigentes();
                                if(actuales!==pendientes){
                                    item=actuales.items.find(x=>claveCaso(x)===claveCaso(item));
                                    revisionServicios=revisionServiciosPendiente(item,actuales.generacion);
                                    revisionCancelacion=revisionCancelacionPendiente(item,actuales.generacion);
                                    if(!item?.preparacion&&!revisionServicios&&!revisionCancelacion){await cargar(true);return;}
                                }
                                if(revisionCancelacion){
                                    const api=root.HAIKU_LIBRO_CANCELACIONES_V1;
                                    if(!api?.abrirRevisionHistorial)throw Error('No está disponible la revisión de cancelaciones. Recarga Proyecto H.');
                                    const libro=root.HAIKU_LIBRO_RESERVA_V1,firma=firmaAvisoCancelacion(item);
                                    const cerrarAviso=firma&&typeof libro?.cerrarAvisoCancelacion==='function'?async()=>{
                                        if(!esAdministrador())throw Error('Inicia sesión como administrador para cerrar este aviso.');
                                        if(libro.estado().generacion!==actuales.generacion)throw Error('El Libro cambió. Vuelve a revisar la cancelación.');
                                        await libro.cerrarAvisoCancelacion(firma);
                                        root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
                                        cacheActual.invalidar();
                                        if(cacheActual!==cachePendientes)cachePendientes.invalidar();
                                    }:undefined;
                                    vista.textContent='';vista.removeAttribute?.('role');
                                    await api.abrirRevisionHistorial(vista,item,actuales.generacion,resuelta=>{
                                        vista.remove();
                                        if(resuelta)return cargar(true);
                                        manual.disabled=false;manual.focus?.({preventScroll:true});
                                    },cerrarAviso);
                                    cancelacionAbierta=true;
                                }else if(item.preparacion){
                                    if(!root.HAIKU_LIBRO_CONSULTAS?.abrirPreparacionComparacion)throw Error('Recarga Proyecto H para abrir la revisión.');
                                    await root.HAIKU_LIBRO_CONSULTAS.abrirPreparacionComparacion(vista,item.preparacion);
                                }else{
                                    const api=root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2;
                                    if(!api?.abrirRevisionHistorial)throw Error('No está disponible la revisión de servicios y notas. Recarga Proyecto H.');
                                    const card=doc.createElement('div');vista.textContent='';vista.appendChild(card);
                                    const clave=claveCaso(item);
                                    await api.abrirRevisionHistorial(card,{...revisionServicios,aprobacionManual:true,
                                        alGuardar:()=>actualizarTrasGuardar(vista),alVolver:()=>cerrarRevision(vista,clave)});
                                }
                                vista.scrollIntoView?.({block:'nearest'});
                            }catch(error){
                                if(error?.haikuSinCambiosPreparables){await cargar(true);return;}
                                vista.textContent=error?.message||'No se pudo abrir la revisión.';vista.setAttribute?.('role','alert');
                            }finally{if(!cancelacionAbierta)manual.disabled=false;manual.removeAttribute?.('aria-busy');}
                        });
                    }
                    const boton=zona.querySelector?.('[data-haku-revalidar-proyecto]');
                    boton?.addEventListener?.('click',async()=>{
                        if(boton.disabled)return;
                        boton.disabled=true;boton.setAttribute?.('aria-busy','true');boton.textContent='Revisando…';
                        const guardado=zona.querySelector('[data-haku-guardado]');
                        await cargar(true,Boolean(guardado),guardado);
                        if(boton.isConnected){
                            boton.disabled=false;boton.removeAttribute('aria-busy');boton.textContent='Volver a revisar';
                        }
                    });
                    const preparar=zona.querySelector?.('[data-haku-preparar-pendientes]');
                    const servicios=zona.querySelector?.('[data-haku-revisar-servicios]');
                    servicios?.addEventListener?.('click',async()=>{
                        if(servicios.disabled)return;servicios.disabled=true;servicios.setAttribute?.('aria-busy','true');
                        zona.querySelector?.('.haku-libro-revision-servicios-zona')?.remove?.();
                        const vista=doc.createElement('div');vista.className='haku-libro-revision-servicios-zona';
                        const card=doc.createElement('div');card.textContent='Revisando los servicios y las notas en el Libro y en Proyecto H…';vista.appendChild(card);zona.appendChild(vista);
                        try{
                            const api=root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2;
                            if(!api?.abrirRevisionHistorial)throw Error('No está disponible la revisión de servicios y notas. Recarga Proyecto H.');
                            const actuales=await pendientesVigentes();
                            if(!actuales.revisionServicios?.reservas?.length){await cargar(true);return;}
                            await api.abrirRevisionHistorial(card,{...actuales.revisionServicios,
                                alGuardar:()=>actualizarTrasGuardar(vista),alVolver:()=>cerrarRevision(vista)});
                            vista.scrollIntoView?.({block:'nearest'});
                        }catch(error){card.textContent=error?.message||'No se pudo revisar servicios y notas.';card.setAttribute?.('role','alert');}
                        finally{servicios.disabled=false;servicios.removeAttribute?.('aria-busy');}
                    });
                    preparar?.addEventListener?.('click',async()=>{
                        preparar.disabled=true;
                        preparar.setAttribute?.('aria-busy','true');
                        const anterior=zona.querySelector?.('.haku-libro-preparacion-zona');anterior?.remove?.();
                        const vista=doc.createElement('div');vista.className='haku-libro-preparacion-zona';vista.textContent='Comprobando los datos y preparando los cambios para tu revisión…';zona.appendChild(vista);
                        vista.scrollIntoView?.({block:'nearest'});
                        try{
                            if(!root.HAIKU_LIBRO_CONSULTAS?.abrirPreparacionComparacion)throw new Error('No pude abrir la revisión de cambios. Recarga Proyecto H e inténtalo de nuevo.');
                            const actuales=await pendientesVigentes();
                            if(!actuales.preparacion?.reservas?.length){await cargar(true);return;}
                            await root.HAIKU_LIBRO_CONSULTAS.abrirPreparacionComparacion(vista,actuales.preparacion);
                            vista.scrollIntoView?.({block:'nearest'});
                        }catch(error){
                            if(error?.haikuSinCambiosPreparables){await cargar(true);return;}
                            vista.classList?.add?.('haku-libro-pendientes-error');vista.textContent=error?.message||'No se pudo preparar la incorporación.';preparar.disabled=false;
                        }
                        finally{preparar.removeAttribute?.('aria-busy');mensajes.scrollTop=mensajes.scrollHeight;}
                    });
                }catch(error){
                    if(revision!==revisionVista||zona.isConnected===false)return;
                    if(conservarVista){
                        const chip=zona.querySelector('.haku-actualizacion-sites__historial-head .haku-actualizacion-sites__chip');
                        if(chip)chip.textContent='Por comprobar';
                        zona.querySelector('[data-haku-revision-guardado]')?.remove();
                        const aviso=doc.createElement('p');aviso.className='haku-libro-pendientes-error';
                        aviso.dataset.hakuRevisionGuardado='1';aviso.setAttribute('role','status');
                        aviso.textContent='El guardado está confirmado. Pulsa «Volver a revisar» para actualizar los pendientes.';
                        zona.prepend(aviso);
                        return;
                    }
                    const guardados=cacheActual===cachePendientes?await conservarRegistros(resultado):[];
                    if(revision!==revisionVista||zona.isConnected===false)return;
                    if(guardados.length){
                        const items=guardados.map(x=>({...x,accionable:false,estado:'revision',preparacion:null,sistema:null,
                            fuente_vigente:{estado:'no_disponible'}}));
                        zona.innerHTML=renderizarPendientes({items,generacion:root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion,sinVerificar:true});
                        zona.querySelector?.('[data-haku-revalidar-proyecto]')?.addEventListener('click',()=>{void cargar(true);});
                        return;
                    }
                    zona.innerHTML=`<section class="haku-libro-pendientes"><header class="haiku-asistente-preview-cabecera"><div><span>DEL LIBRO A PROYECTO H</span><strong>Qué falta resolver en Proyecto H</strong></div></header><p class="haku-libro-pendientes-error">No pude comprobar qué cambios siguen pendientes en Proyecto H.${error?.message ? ` ${escapar(error.message)}` : ''}</p></section>`;
                    const boton=doc.createElement('button');boton.type='button';boton.className='haku-libro-revalidar';boton.textContent='Volver a revisar';
                    boton.addEventListener?.('click',async()=>{boton.disabled=true;await cargar(true);});zona.appendChild(boton);
                }
                if(!conservarVista)mensajes.scrollTop=mensajes.scrollHeight;
            };
            void cargar(false);
            return zona;
        }
        const incorporaciones=new WeakMap();
        insertarIncorporacion=({informe:resultado,idsIngreso})=>{
            const existente=incorporaciones.get(resultado);
            if(existente&&existente.el.isConnected!==false){
                existente.el.scrollIntoView?.({block:'nearest'});return existente.el;
            }
            const el=mensaje('asistente',''),estado={el};incorporaciones.set(resultado,estado);
            el.classList.add('haku-incorporacion-aviso');
            el.innerHTML='<strong>Revisar cambios del aviso</strong><div class="haku-incorporacion-aviso__contenido"></div>';
            const contenido=el.querySelector('.haku-incorporacion-aviso__contenido');
            // Este acceso trabaja sólo con el aviso pulsado; el historial general
            // conserva sus otros pendientes y sus resoluciones.
            const cache=crearCachePendientes({soloAviso:true});
            const cacheAviso={invalidar:()=>cache.invalidar(),obtener:async(...args)=>
                acotarRevisionIngreso(await cache.obtener(...args),idsIngreso)};
            const ejecutar=async()=>{
                if(estado.ocupado)return;estado.ocupado=true;
                contenido.textContent='Comprobando estos cambios en Proyecto H…';
                contenido.setAttribute('aria-busy','true');
                try{
                    if(!puedeRevisarDesdeAviso(resultado))throw new Error('Inicia sesión como administrador para revisar estos cambios.');
                    const pendientes=await cacheAviso.obtener(resultado,{revalidar:true});
                    if(!puedeRevisarDesdeAviso(resultado))throw new Error('Inicia sesión como administrador para revisar estos cambios.');
                    contenido.textContent='';
                    if(!pendientes.items?.length){contenido.textContent='Estos cambios ya están resueltos en Proyecto H.';return;}
                    let preparadas=false,servicios=false;
                    if(pendientes.preparacion?.reservas?.length){
                        if(!root.HAIKU_LIBRO_CONSULTAS?.abrirPreparacionComparacion)throw new Error('La preparación de reservas todavía no está disponible.');
                        const vista=doc.createElement('div');vista.className='haku-libro-preparacion-zona';contenido.appendChild(vista);
                        await root.HAIKU_LIBRO_CONSULTAS.abrirPreparacionComparacion(vista,pendientes.preparacion);preparadas=true;
                    }
                    if(pendientes.revisionServicios?.reservas?.length){
                        if(!root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2?.abrirRevisionHistorial)throw new Error('La preparación de servicios y notas todavía no está disponible.');
                        const vista=doc.createElement('div');vista.className='haku-libro-revision-servicios-zona';contenido.appendChild(vista);
                        const card=doc.createElement('div');vista.appendChild(card);
                        await root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2.abrirRevisionHistorial(card,pendientes.revisionServicios);servicios=true;
                    }
                    if(!preparadas&&!servicios)adjuntarPendientes(contenido,resultado,cacheAviso);
                    else if(pendientes.items.some(x=>!(preparadas&&x.accionable)&&!(servicios&&revisionServiciosPendiente(x,pendientes.generacion)&&
                        lista(x.cambios).length&&lista(x.cambios).every(c=>['notas_importantes','observaciones_libro','pagos_pendientes','servicios'].includes(c.campo))))){
                        adjuntarPendientes(contenido,resultado,cacheAviso);
                    }
                }catch(error){
                    if(error?.haikuSinCambiosPreparables){contenido.textContent='';adjuntarPendientes(contenido,resultado,cacheAviso);return;}
                    const aviso=doc.createElement('p');aviso.setAttribute('role','alert');aviso.textContent=error?.message||'No pude preparar estos cambios.';contenido.appendChild(aviso);
                    const reintentar=doc.createElement('button');reintentar.type='button';reintentar.textContent='Reintentar';
                    reintentar.addEventListener('click',()=>{void ejecutar();});contenido.appendChild(reintentar);
                }finally{estado.ocupado=false;contenido.removeAttribute('aria-busy');el.scrollIntoView?.({block:'nearest'});}
            };
            void ejecutar();return el;
        };
        const revisionesAbonos = new WeakMap();
        insertarRevisionAbonos = resultado => {
            const anterior = revisionesAbonos.get(resultado);
            if (anterior?.isConnected) { anterior.scrollIntoView?.({block:'nearest'}); return anterior; }
            const el = mensaje('asistente','');
            revisionesAbonos.set(resultado, el);
            const contenido = doc.createElement('div');
            el.appendChild(contenido);
            const revisar = async () => {
                const generacion = generacionInforme(resultado);
                contenido.textContent = 'Comprobando los abonos en Proyecto H…';
                contenido.setAttribute('aria-busy','true');
                try {
                    if (!puedeRevisarAbonos(resultado)) throw new Error('Necesitas una sesión de administrador para revisar estos abonos.');
                    if (generacion !== root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion) {
                        contenido.textContent = 'Hay una versión más reciente del Libro. Abre el aviso actual o usa Comparar Libro para comprobar los abonos.';
                        return;
                    }
                    await root.HAIKU_LIBRO_CONSULTAS.compararAbonosAviso(resultado.abonos, generacion, contenido);
                } catch (error) {
                    contenido.textContent = error?.message || 'No pude revisar los abonos.';
                    const boton = doc.createElement('button');
                    boton.type = 'button'; boton.className = 'libro-reserva-boton secundario'; boton.textContent = 'Volver a revisar';
                    boton.addEventListener('click', revisar); contenido.appendChild(boton);
                } finally {
                    contenido.removeAttribute('aria-busy'); el.scrollIntoView?.({block:'nearest'});
                }
            };
            void revisar();
            return el;
        };
        insertarResultado = (resultado,cacheVista) => {
            const el = mensaje('asistente','');
            el.innerHTML = renderizar(resultado);
            enlazarCabecera(el, resultado);
            root.HAIKU_ASISTENTE_LIBRO_INCORPORACION_V1?.adjuntar(el, resultado, generacionInforme(resultado));
            adjuntarPendientes(el,resultado,cacheVista);
            mensajes.scrollTop = mensajes.scrollHeight;
            return el;
        };
        async function procesar(texto) {
            if (ocupado || root.HAIKU_ASISTENTE?.procesando?.()) return;
            ocupado = true;
            let espera;
            try {
                campo.value = ''; campo.dispatchEvent(new root.Event('input',{bubbles:true}));
                mensaje('usuario',texto);
                espera = mensaje('asistente','Comparando la última actualización del Libro…');
                const resultado = await obtenerResultado();
                espera.innerHTML = renderizar(resultado);
                enlazarCabecera(espera, resultado);
                root.HAIKU_ASISTENTE_LIBRO_INCORPORACION_V1?.adjuntar(espera, resultado, generacionInforme(resultado));
                adjuntarPendientes(espera,resultado);
                mensajes.scrollTop = mensajes.scrollHeight;
            } catch (e) {
                if (espera) espera.textContent = e?.message || 'No pude comparar el Libro. Puedes volver a intentarlo.';
            } finally { ocupado = false; campo.dispatchEvent(new root.Event('input',{bubbles:true})); }
        }
        function interceptar(e) {
            if (e.type === 'click' ? !e.target?.closest?.('#haiku-asistente-enviar') : e.target !== campo) return;
            if (e.type === 'keydown' && (e.key !== 'Enter' || e.shiftKey || e.isComposing)) return;
            if (doc.getElementById('haiku-asistente-adjuntos')?.querySelector('.haiku-asistente-adjunto')) return;
            const texto = campo.value.trim();
            if (!esConsulta(texto)) return;
            e.preventDefault(); e.stopImmediatePropagation(); void procesar(texto);
        }
        // Antes del interceptor general de consultas del Libro, también en window capture.
        root.addEventListener('click',interceptar,true);
        root.addEventListener('keydown',interceptar,true);
        return true;
    }
    const api = Object.freeze({esConsulta,renderizar,renderizarPendientes,detalleAviso,detalleTitularAmbiguo,detalleAbono,extraerCambiosDetectados,fusionarHistorialCambios,
        crearCache,crearCachePendientes,instalar,obtenerMemoria,agruparConfirmaciones,permisoMemoria,obtenerResultado,obtenerResultadoAviso,mostrarResultado,puedeIncorporar,puedeRevisarDesdeAviso,puedeCompletarPendientes,incorporarDesdeAviso,revisarDesdeAviso,
        puedeRevisarAbonos,revisarAbonosDesdeAviso,procesando:()=>ocupado});
    root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1 = api;
    if (typeof module !== 'undefined') module.exports = api;
    if (root.document && !instalar()) {
        const observer = new root.MutationObserver(()=>{if(instalar()) observer.disconnect();});
        observer.observe(root.document.documentElement,{childList:true,subtree:true});
        root.addEventListener('load',()=>{if(instalar()) observer.disconnect();},{once:true});
    }
})(typeof window !== 'undefined' ? window : globalThis);
