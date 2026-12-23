// Compartir indicios de cambios, nunca una orden para incorporar ni el texto del Libro.
// Cada equipo debe identificar una única ficha local y contrastarla de nuevo con Proyecto H.
(function(root){
    'use strict';
    const lista=v=>Array.isArray(v)?v:[];
    const fecha=v=>/^20\d\d-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
    const hex=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
    const tipos=['alta','cambio','revision','cierre','retiro','cancelacion'];
    const campos=['estado_confirmacion','estado_operativo','servicios','notas_importantes','huespedes_total','huespedes_grupo'];
    const OPERACIONES=64, CONFLICTO_INFORME=128, FRAGMENTO=32768;
    const normal=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
    const identidad=r=>[normal(r?.titular),Number(r?.cabana),r?.fecha_checkin,r?.fecha_checkout];
    const valida=([t,n,a,b])=>!!t&&Number.isInteger(n)&&n>0&&fecha(a)&&fecha(b)&&b>=a;
    const fila=r=>JSON.stringify(identidad(r));
    function segmento(r,S){
        return [...new Set([r.texto_original,...lista(r.notas_importantes),...lista(r.servicios).map(x=>x.texto_original)]
            .filter(Boolean).flatMap(x=>S.separarCampos(x)).filter(Boolean))];
    }
    function firma(w,cuenta){
        const encoder=new TextEncoder();
        return async (...datos)=>{
            const bytes=encoder.encode(JSON.stringify(['haku-pendientes-v1',cuenta,...datos]));
            const digest=await w.crypto.subtle.digest('SHA-256',bytes);
            return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
        };
    }
    async function referencia(r,hash){
        const id=identidad(r);
        if(!valida(id))return null;
        const clave=await hash('estadia',id);
        // Una edición de otra celda no cambia la identidad de esta ficha.
        const huella=await hash('ficha',clave,r.tipo_estadia,r.texto_original,r.estado_operativo,
            // La lectura nueva de «1perro» ya está cubierta por texto_original.
            // No invalidar los avisos anteriores al actualizar solo el lector.
            r.estado_confirmacion,r.adultos,r.ninos,r.huespedes_total,r.huespedes_grupo,
            r.mascotas_por_perro===true?null:r.mascotas,
            r.rut_documento,r.notas_importantes,r.servicios,r.menciones_servicio,r.advertencias);
        return {clave,huella,desde:id[2],hasta:id[3]};
    }
    // Una revisión sin detalle no basta. Exigimos las dos versiones de la
    // misma ficha y reproducimos el antiguo error con sus tramos de color.
    async function rotuloFullDayCorregido(refs,r,S,hash,base){
        if(r.tipo_estadia!=='full_day'||r.fecha_checkin!==r.fecha_checkout||!base||
            refs.length!==2||refs.some(x=>x.tipo!=='revision'||x.campos!==0||
                x.desde!==base.desde||x.hasta!==base.hasta||x.clave!==base.clave)||
            !refs.some(x=>x.huella===base.huella)||!S?.releerNotasFullDay||
            !Array.isArray(r.notas_importantes)||r.notas_importantes.length||
            !Array.isArray(r.formato?.notas)||r.formato.notas.length)return false;
        const notas=lista(r.formato.fragmentos).filter(x=>x?.color==='FF0000')
            .map(x=>String(x.texto??'').trim()).filter(Boolean);
        if(notas.length<2||!/^full\s*day$/i.test(notas.join('')))return false;
        const previa={...r,formato:{...r.formato,notas},notas_importantes:notas};
        if(S.releerNotasFullDay(previa).notas_importantes.length)return false;
        const original=await referencia(previa,hash);
        return original.huella!==base.huella&&refs.some(x=>x.huella===original.huella);
    }
    function clasificar(item,base,S,cotejo){
        if(['retiro','cancelacion'].includes(item.tipo))return [{...base,tipo:item.tipo,campos:0}];
        if(item.alertaCloudbeds)return [avisoInforme(base,cotejo)];
        if(item.alertaSalida)return [{...base,tipo:'cambio',campos:1<<campos.indexOf('estado_operativo')}];
        // Comprobar otra vez el total con el sistema. Ni el número ni las
        // edades viajan a la cuenta, y la marca jamás pide crear una reserva.
        if(item.alertaOcupacion)return [{...base,tipo:'cambio',campos:1<<campos.indexOf('huespedes_total')}];
        const revisar=()=>[{...base,tipo:'revision',campos:0}];
        if((item.requiereInformeCompleto&&!item.alertaServicio)||item.requiereConfirmarEstadia||item.retirosServicios?.length)return revisar();
        const tipo=item.tipo==='nueva'?'alta':'cambio';
        let mascara=0;
        const fragmentos=[];
        for(const c of lista(item.cambios)){
            // Una retirada requiere el historial original de ese equipo.
            if(c.campo==='observaciones_libro'||c.campo==='notas_importantes'){
                if(lista(c.antes).some(x=>!lista(c.ahora).some(y=>normal(x)===normal(y))))return revisar();
                if(c.campo==='observaciones_libro'){
                    const piezas=segmento(item.actual,S);
                    for(const parte of lista(c.ahora)){
                        const pos=piezas.indexOf(parte);
                        if(pos<0||pos>=FRAGMENTO||!parte||normal(parte)===normal(item.actual.titular))return revisar();
                        fragmentos.push({...base,tipo:'cambio',campos:FRAGMENTO+pos});
                    }
                    continue;
                }
            }
            const bit=campos.indexOf(c.campo);
            if(bit<0)return revisar();
            mascara|=1<<bit;
            if(c.campo==='servicios'&&c.operacionesAlta)mascara|=OPERACIONES;
        }
        if(tipo==='alta'||mascara)fragmentos.unshift({...base,tipo,campos:mascara});
        return fragmentos.length?fragmentos:revisar();
    }
    function agrupar(referencias){
        const grupos=new Map();
        for(const x of referencias){
            if(!grupos.has(x.clave))grupos.set(x.clave,[]);
            grupos.get(x.clave).push(x);
        }
        return grupos;
    }
    const esAlerta=x=>x.tipo==='revision'&&x.campos===CONFLICTO_INFORME;
    // Los valores del informe se copian por lista blanca. Nunca transmitir el
    // mensaje, el nombre del huésped, el archivo, texto de celdas o contactos.
    const fuentes={pdf:'Cloudbeds PDF',resumen:'Resumen de reservas',listado:'Listado de reservas'};
    const par=a=>Array.isArray(a)&&a.length===2&&a[0]!==a[1];
    const diaISO=v=>fecha(v)&&new Date(v).toISOString().slice(0,10)===v;
    function detalleSeguro(d){
        if(!d||typeof d.fuente!=='string'||!Object.hasOwn(fuentes,d.fuente))return null;
        const datos={fuente:d.fuente};
        if(d.personas!==undefined){
            if(!par(d.personas)||!d.personas.every(n=>Number.isInteger(n)&&n>0&&n<=999))return null;
            datos.personas=[...d.personas];
        }
        if(d.confirmacion!==undefined){
            if(!par(d.confirmacion)||!d.confirmacion.every(x=>['confirmada','pendiente'].includes(x)))return null;
            datos.confirmacion=[...d.confirmacion];
        }
        if(d.fechas!==undefined){
            if(!par(d.fechas)||!d.fechas.every(diaISO)||d.fechas[0]>=d.fechas[1])return null;
            datos.fechas=[...d.fechas];
        }
        if(d.grupo!==undefined){
            const grupo=lista(d.grupo);
            if(grupo.length<2||grupo.length>11||grupo.some(n=>!Number.isInteger(n)||n<1||n>11)||
                new Set(grupo).size!==grupo.length)return null;
            datos.grupo=grupo.slice().sort((x,y)=>x-y);
        }
        return datos.personas||datos.fechas||datos.confirmacion?datos:null;
    }
    // Una pestaña con el informe todavía abierto no debe reenviar el detalle
    // antiguo sobre una alerta nueva de otro equipo en cada refresco.
    const compartidos=new WeakSet();
    function avisoInforme(base,cotejo){
        const ref={...base,tipo:'revision',campos:CONFLICTO_INFORME};
        if(cotejo?.estado==='conflicto'&&!compartidos.has(cotejo)){
            const d=detalleSeguro(cotejo.detalle);
            if(d&&(!d.fechas||d.fechas[0]!==base.desde||d.fechas[1]!==base.hasta))ref.detalle=d;
        }
        return ref;
    }
    const instante=x=>Date.parse(x.detectado_en)||0;
    const intervalo=(a,b)=>[a,b].map(d=>d.split('-').reverse().join('-')).join(' → ');
    function recordar(alertas,r,S){
        const ref=alertas.filter(x=>detalleSeguro(x.detalle)).sort((a,b)=>instante(b)-instante(a))[0];
        if(!ref)return 'Un informe anterior mostró una diferencia. Carga el informe actualizado para comprobarla.';
        const d=detalleSeguro(ref.detalle),avisos=[];
        if(d.fechas)avisos.push('Fechas distintas. Libro '+intervalo(ref.desde,ref.hasta)+' · Cloudbeds '+intervalo(...d.fechas));
        if(d.personas)avisos.push('Huéspedes distintos. Libro '+d.personas[0]+' · Cloudbeds '+d.personas[1]);
        if(d.confirmacion)avisos.push('Confirmación distinta. Libro '+d.confirmacion[0]+' · Cloudbeds '+d.confirmacion[1]);
        const grupo=d.grupo?'Grupo de cabañas '+d.grupo.join(', ')+' · ':'';
        let texto=grupo+avisos.join(' · ');
        if(instante(ref)){
            const fecha=new Intl.DateTimeFormat('es-CL',{timeZone:'America/Santiago',day:'2-digit',month:'2-digit',year:'numeric',
                hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(instante(ref));
            const t=Object.fromEntries(fecha.map(x=>[x.type,x.value]));
            texto+=' · Detectado el '+t.day+'/'+t.month+'/'+t.year+' a las '+t.hour+':'+t.minute+' ('+fuentes[d.fuente]+')';
        }else texto+=' · Informe anterior ('+fuentes[d.fuente]+')';
        // No presentar un valor histórico como si fuera la lectura actual.
        const personas=d.grupo?r.huespedes_grupo:S?.totalPersonas?.(r);
        const estado=(r.estado_confirmacion||'').replace(/_por_color$/,'');
        const ahora=[];
        if(d.personas&&d.personas[0]!==personas)ahora.push(personas?personas+' huéspedes':'ocupación sin determinar');
        if(d.confirmacion&&d.confirmacion[0]!==estado)ahora.push(['confirmada','pendiente'].includes(estado)?estado:'confirmación sin determinar');
        if(ahora.length)texto+=' · Libro actual '+ahora.join(', ')+'. Vuelve a comparar.';
        return texto;
    }
    // El bloqueo pertenece a la estadía (misma cuenta, titular, cabaña y fechas).
    // Una nota no lo levanta. Ningún permiso, alta ni nota cruza entre versiones.
    const confirmado=(x,cotejo)=>cotejo?.estado==='coincide'&&(!instante(x)||
        (cotejo.pdf?cotejo.leido>instante(x):cotejo.leido>=instante(x)));
    function vigentes(refs,base,cotejo){
        if(!base)return [];
        return refs.filter(x=>x.clave===base.clave&&x.desde===base.desde&&x.hasta===base.hasta&&x.tipo!=='cierre'&&
            (x.huella===base.huella || (esAlerta(x)&&!confirmado(x,cotejo))));
    }
    // La memoria no contiene el texto de una nota anterior. Explicar lo que
    // sí consta en la ficha vigente, sin copiar datos libres ni agendar.
    function motivoFullDay(r,S){
        const [nota]=lista(r.notas_importantes);
        if(r.fecha_checkin===r.fecha_checkout&&r.geometria_inequivoca&&!r.advertencias?.length&&
            r.notas_importantes?.length===1&&r.formato?.notas?.length===1&&r.formato.notas[0]===nota&&
            S?.separarCampos?.(r.texto_original||'').includes(nota)){
            const hora=normal(nota).match(/^tina(?:ja)?\s*(?:a las\s*)?([01]?\d|2[0-3]):([0-5]\d)\s+(?:de\s+)?cortesia$/);
            if(hora)return 'Full Day · El Libro indica tina de cortesía a las '+hora[1].padStart(2,'0')+':'+hora[2]+
                '. Verifica el tipo de tina y si está agendada.';
        }
        if(r.notas_importantes?.length)return 'Full Day · Compara las notas de la ficha vigente con las de Proyecto H. Falta el texto anterior.';
        return 'Full Day · La memoria no permite identificar el cambio anterior. Compara la ficha con el Libro.';
    }
    function motivoCuenta(refs,cotejo,r,S,base){
        // Un PDF local posterior puede aclarar solo la confirmación de la
        // misma ficha. La cifra de personas no viaja en la memoria de cuenta.
        const aclaraConfirmacion=x=>{
            const d=detalleSeguro(x.detalle);
            return d?.fuente==='pdf'&&d.confirmacion&&!d.personas&&!d.fechas&&!d.grupo&&
                x.huella===base.huella&&instante(x)>0&&cotejo?.pdf&&cotejo.idReserva&&
                cotejo.estado==='revisar'&&Number.isSafeInteger(cotejo.totalSugerido)&&cotejo.totalSugerido>0&&
                cotejo.leido>instante(x)&&(!x.pdf||x.pdf.emitido<=cotejo.leido)&&
                vigentePDF(cotejo.leido,diaChile.format(Date.now()))&&
                r.estado_confirmacion===d.confirmacion[0]+'_por_color'&&!r.reparto_grupo&&!r.huespedes_grupo&&
                r.adultos==null&&r.ninos==null&&r.huespedes_total==null;
        };
        const alertas=refs.filter(x=>esAlerta(x)&&!confirmado(x,cotejo)&&!aclaraConfirmacion(x));
        if(cotejo?.estado==='conflicto'&&cotejo.identidadEnConflicto&&cotejo.motivo)return cotejo.motivo;
        if(alertas.length&&cotejo?.pdf){
            if(alertas.some(x=>instante(x)>cotejo.leido))
                return 'La alerta es posterior al PDF. Comprueba la reserva con un informe más reciente.';
            if(cotejo.estado==='revisar')return 'El PDF no permite verificar esta reserva con certeza. Revisa la ficha en Cloudbeds.';
            if(cotejo.estado==='sin_fila'){
                const previo=alertas.some(x=>detalleSeguro(x.detalle))?recordar(alertas,r,S)+' · ':'';
                return previo+'Esta reserva no aparece en el PDF. Revisa los filtros de Cloudbeds.';
            }
        }
        if(alertas.length)return cotejo?.estado==='conflicto'&&cotejo.motivo||recordar(alertas,r,S);
        if(refs.some(x=>x.tipo==='revision'&&x.campos===0)){
            // Una diferencia comprobada aporta el motivo que faltaba. Sin el
            // historial original ni siquiera una coincidencia permite crear.
            if(cotejo?.estado==='conflicto'&&cotejo.motivo)return cotejo.motivo;
            if(cotejo?.pdf&&cotejo.estado==='coincide')
                return 'Las fechas, los huéspedes y la confirmación coinciden. Falta el detalle de otro cambio. Revisa la ficha del Libro.';
            if(r?.tipo_estadia==='full_day')return motivoFullDay(r,S);
            return 'Falta el detalle del cambio original. Revisa la ficha del Libro antes de incorporarlo.';
        }
        return '';
    }
    const bloquear=alertaMemoria=>({alertaMemoria,requiereInformeCompleto:true,accionable:false});
    // La marca genérica conserva el historial, pero no invalida la evidencia
    // independiente de estado. Nunca extenderla a otros campos ni a una baja.
    const bitEstado=1<<campos.indexOf('estado_operativo');
    const camposSalida=bitEstado|(1<<campos.indexOf('estado_confirmacion'))|
        (1<<campos.indexOf('servicios'))|(1<<campos.indexOf('notas_importantes'));
    function permiteContrastarSalida(refs,r,base){
        return r.estado_operativo==='checked_out'&&refs.some(x=>x.tipo==='cambio'&&(x.campos&bitEstado))&&
            refs.every(x=>x.huella===base.huella&&x.desde===base.desde&&x.hasta===base.hasta&&
                (x.tipo==='revision'&&x.campos===0||x.tipo==='cambio'&&x.campos>0&&!(x.campos&~camposSalida)));
    }
    function reconstruir(refs,r,S,cotejo,base){
        const informe=refs.some(x=>x.tipo==='revision'&&x.campos===CONFLICTO_INFORME);
        const alta=informe||refs.some(x=>x.tipo==='alta');
        const regulares=refs.filter(x=>x.tipo!=='revision'&&x.campos<FRAGMENTO);
        if(refs.some(x=>x.tipo==='revision'?![0,CONFLICTO_INFORME].includes(x.campos):
            !['alta','cambio'].includes(x.tipo)||x.campos>=128&&x.campos<FRAGMENTO))return null;
        const mascara=regulares.reduce((m,x)=>m|x.campos,0);
        const cambios=[];
        for(let i=0;i<campos.length;i++)if(mascara&(1<<i)){
            const campo=campos[i];
            cambios.push({campo,ahora:r[campo],antes:['servicios','notas_importantes'].includes(campo)?[]:null,
                ...(campo==='servicios'&&mascara&OPERACIONES?{operacionesAlta:true}:{})});
        }
        const partes=refs.filter(x=>x.campos>=FRAGMENTO);
        if(partes.length){
            const piezas=segmento(r,S);
            const ahora=partes.map(x=>piezas[x.campos-FRAGMENTO]);
            if(ahora.some(x=>!x||normal(x)===normal(r.titular)))return null;
            cambios.push({campo:'observaciones_libro',antes:[],ahora,fragmentosCuenta:true});
        }
        // Una referencia antigua de revisión puede venir sola o junto a
        // cambios verificables. Nunca inventar el dato retirado o autorizarlo.
        const alertaMemoria=motivoCuenta(refs,cotejo,r,S,base);
        if(!alta&&!cambios.length&&!alertaMemoria)return null;
        // No inventar un texto anterior vacío: convertiría titular y PAX en notas.
        return {id:'cuenta:'+refs[0].huella,tipo:alta?'nueva':'modificacion',actual:r,
            anterior:alta?null:structuredClone(r),cambios,
            ...(alertaMemoria?bloquear(alertaMemoria):{})};
    }
    async function buscarFichas(libro,S,grupos,hash,comprobar){
        const lectura=await libro.crearLectura();comprobar();
        const hojas=lectura.listarHojas();
        const periodos=[...grupos.values()].map(([x])=>[x.desde.slice(0,7),x.hasta.slice(0,7)]);
        const meses=hojas.filter(h=>{
            const mes=S.mesHoja(h);
            return mes&&periodos.some(([a,b])=>a<=mes&&mes<=b);
        });
        const leer=async nombres=>{
            if(!nombres.length)return [];
            const lote=await lectura.consultarHojas(nombres,'actual');comprobar();
            if(lote.length!==nombres.length||lote.some(h=>h?.cobertura?.geometria!==true||!Array.isArray(h.reservas)))
                throw Error('Faltan hojas verificadas');
            return lote.flatMap(h=>h.reservas);
        };
        const datos=await leer(meses);
        const vecinas=S.hojasContiguasParaReservas(datos,hojas).filter(h=>!meses.includes(h));
        const actuales=S.consolidarEstadiasMensuales([...datos,...await leer(vecinas)]);
        const dias=new Set([...grupos.values()].map(([x])=>x.desde));
        const candidatas=actuales.filter(r=>dias.has(r.fecha_checkin));
        const indice=new Map();
        for(let i=0;i<candidatas.length;i+=50){
            comprobar();
            await Promise.all(candidatas.slice(i,i+50).map(async r=>{
                const key=await hash('estadia',identidad(r));
                if(!grupos.has(key))return;
                indice.set(key,indice.has(key)?null:r);
            }));
        }
        return {indice,actuales};
    }
    // Un recibo solo respalda una alerta previa. Cada dispositivo vuelve a
    // localizar la estadía en su Libro y comprueba el grupo como una unidad.
    const diaChile=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Santiago'});
    const vigentePDF=(ms,hoy)=>Number.isSafeInteger(ms)&&ms>0&&ms<=Date.now()&&diaChile.format(ms)===hoy;
    const soloAlertas=grupos=>new Map([...grupos].filter(([,refs])=>refs.some(esAlerta)));
    async function cotejarPDF(w,grupos,fichas,hash,comprobar,hoy){
        const resultados=new Map(),envios=[],participantes=new Map();
        for(const [k,refs] of soloAlertas(grupos)){
            const r=fichas.indice.get(k);
            if(!r)continue;
            const local=w.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(r);
            const avisos=refs.filter(esAlerta);
            if(avisos.length!==1||(!local?.pdf&&!avisos[0].pdf))continue;
            const aviso=avisos[0],base=await referencia(r,hash);
            if(!base||base.huella!==aviso.huella||base.desde!==aviso.desde||base.hasta!==aviso.hasta)continue;
            participantes.set(r,{base,aviso,local});
        }
        const resueltas=new Set();
        for(const [r,miembro] of participantes){
            if(resueltas.has(r))continue;
            const rep=r.reparto_grupo;
            const lote=rep?fichas.actuales.filter(x=>x.reparto_grupo?.clave===rep.clave).sort((a,b)=>a.cabana-b.cabana):[r];
            if(rep&&(!rep.clave||lote.length<2||new Set(lote.map(x=>x.cabana)).size!==lote.length||
                lote.some(x=>!participantes.has(x)||x.reparto_grupo.conflicto||x.reparto_grupo.implicito||
                    x.huespedes_grupo!==r.huespedes_grupo||x.fecha_checkin!==r.fecha_checkin||x.fecha_checkout!==r.fecha_checkout||
                    normal(x.titular)!==normal(r.titular)||lista(x.reparto_grupo.cabanas).length!==lote.length||
                    !lote.every(y=>x.reparto_grupo.cabanas.includes(y.cabana)))||
                lote.reduce((n,x)=>n+x.huespedes_total,0)!==r.huespedes_grupo))continue;
            if(lote.some(x=>!x.geometria_inequivoca||x.continuidad_mensual_por_revisar||x.ocupacion_contradictoria||
                x.tipo_estadia!=='alojamiento'||(!rep&&x.huespedes_grupo)||
                fichas.actuales.some(y=>y!==x&&y.cabana===x.cabana&&y.fecha_checkin<x.fecha_checkout&&
                    y.fecha_checkout>x.fecha_checkin&&!['cancelada','no_show'].includes(y.estado_operativo))))continue;
            const datos=lote.map(x=>participantes.get(x));
            lote.forEach(x=>resueltas.add(x));
            const prueba=await hash('pdf-v1',lote.map(x=>[participantes.get(x).base.huella,x.id,x.fecha_ingreso_libro,
                x.noches,x.noches_texto_efectivas,x.reparto_grupo?.clave]));
            const vigente=ms=>vigentePDF(ms,hoy)&&datos.every(d=>ms>instante(d.aviso));
            const reciente=miembro.local;
            const lectura=reciente?.pdf&&vigente(reciente.leido)&&datos.every(d=>
                d.local?.pdf&&d.local.leido===reciente.leido);
            // Un informe con cobertura desigual invalida el positivo del grupo entero.
            // El recibo no admite texto ni identificadores. Un conflicto
            // invalida un positivo previo también en los demás equipos.
            const estado=lectura&&['coincide','sin_fila'].includes(reciente.estado)&&
                datos.every(d=>d.local.estado===reciente.estado)?reciente.estado:'revisar';
            if(lectura&&datos.every(d=>!d.aviso.pdf||d.aviso.pdf.emitido<reciente.leido||
                d.aviso.pdf.emitido===reciente.leido&&d.aviso.pdf.estado==='coincide'&&estado!=='coincide')){
                const pdf={estado,emitido:reciente.leido,prueba};
                envios.push(datos.map(d=>({...d.base,tipo:'revision',campos:CONFLICTO_INFORME,pdf})));
            }
            const recibo=miembro.aviso.pdf;
            if(!recibo||!vigente(recibo.emitido)||!['coincide','sin_fila','revisar'].includes(recibo.estado)||
                !datos.every(d=>d.aviso.pdf?.prueba===prueba&&d.aviso.pdf.emitido===recibo.emitido&&
                    d.aviso.pdf.estado===recibo.estado))continue;
            // No usar una coincidencia remota frente a una advertencia local.
            if(datos.some(d=>d.local?.estado==='conflicto'||d.local?.pdf&&d.local.estado!=='coincide'))continue;
            for(const d of datos)resultados.set(d.base.clave,{huella:d.base.huella,estado:recibo.estado,leido:recibo.emitido,pdf:true});
        }
        comprobar();
        return {resultados,envios};
    }
    function cotejoVigente(w,r,base,recibos){
        const local=w.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(r),otro=recibos?.get(base.clave);
        if(!otro||otro.huella!==base.huella||local?.estado==='conflicto')return local;
        return local&&local.leido>otro.leido?local:otro;
    }

    // La revisión sin detalle sigue guardada. No autoriza parches, retiradas
    // ni sustituciones. Solo se puede preparar un alta independiente, desde
    // una ficha actual completa y sin operaciones ajenas a su preparación.
    const soloNotas=1<<campos.indexOf('notas_importantes');
    function altaDesdeFicha(r,refs,base,recibos,S){
        const pdf=recibos?.get(base.clave),hoy=diaChile.format(Date.now());
        if(!pdf||pdf.estado!=='coincide'||pdf.huella!==base.huella||!vigentePDF(pdf.leido,hoy)||
            !refs.some(esAlerta)||!refs.some(x=>x.tipo==='revision'&&x.campos===0)||
            refs.some(x=>x.huella!==base.huella||x.desde!==base.desde||x.hasta!==base.hasta||
                !(x.tipo==='revision'&&[0,CONFLICTO_INFORME].includes(x.campos)||x.tipo==='alta'&&x.campos===0||
                    ['alta','cambio'].includes(x.tipo)&&x.campos===soloNotas))||
            r.tipo_estadia!=='alojamiento'||r.fecha_checkin<hoy||r.estado_operativo!=='sin_checkin'||
            r.estado_confirmacion!=='confirmada_por_color'||r.analisis_titular?.estado!=='identificado'||
            !r.geometria_inequivoca||r.continuidad_mensual_por_revisar||r.noches_extension_ambigua||
            !fecha(r.fecha_ingreso_libro)||r.fecha_ingreso_libro>hoy||r.noches!==r.noches_texto_efectivas||
            !(r.noches>0)||r.reparto_grupo||r.huespedes_grupo||r.ocupacion_contradictoria||!S?.totalPersonas?.(r)||
            [r.advertencias,r.servicios,r.menciones_servicio,r.pagos_pendientes,r.pagos_sin_asociacion].some(v=>lista(v).length)||
            !S.soloPreparacionAlojamiento?.(r.notas_importantes))return false;
        const lectura=S.preparacionAlojamiento(r.notas_importantes);
        return lectura.mascotas===(r.mascotas??null)&&lectura.camas_adicionales===r.camas_adicionales;
    }

    // Un alta puede acumular la nota de preparación después de la primera
    // lectura. La ficha vigente ya la contiene. Nunca absorber una retirada.
    function soloAgregaPreparacion(local,extra){
        const [c]=lista(local.cambios),r=local.actual,a=local.anterior;
        if(local.cambios?.length!==1||c.campo!=='notas_importantes'||!Array.isArray(c.antes)||
            c.antes.length||JSON.stringify(c.ahora)!==JSON.stringify(r.notas_importantes)||
            JSON.stringify(r)!==JSON.stringify(extra.actual))return false;
        if(local.tipo==='nueva')return !a;
        return local.tipo==='modificacion'&&a?.id===r.id&&fila(a)===fila(r)&&
            Array.isArray(a.notas_importantes)&&!a.notas_importantes.length&&
            ['tipo_estadia','estado_operativo','estado_confirmacion','adultos','ninos','huespedes_total',
                'rut_documento','correo','telefono','servicios','menciones_servicio','pagos_pendientes'].every(
                k=>JSON.stringify(a[k])===JSON.stringify(r[k]));
    }
    // Un alta aún pendiente puede haber sumado noches y una nota de
    // preparación. Sólo admitir la extensión exacta de la misma estadía.
    // La fecha anterior permite excluir también una cancelación en H.
    function salidaConPreparacion(local,extra,S,examinarHistorial=false){
        const r=local.actual,a=local.anterior,cs=lista(local.cambios);
        // El alta aún no existe en H. Solo la ficha íntegra ya validada por
        // altaDesdeFicha y el PDF puede incluir la confirmación de la extensión.
        const confirmacion=cs.find(c=>c.campo==='estado_confirmacion');
        if(cs.length!==(confirmacion?4:3)||JSON.stringify(r)!==JSON.stringify(extra.actual)||r.tramos_mensuales?.length)return;
        if(confirmacion&&(confirmacion.antes!=='pendiente_por_color'||confirmacion.ahora!=='confirmada_por_color'||
            r.estado_confirmacion!==confirmacion.ahora||a&&a.estado_confirmacion!==confirmacion.antes))return;
        const salida=cs.find(c=>c.campo==='fecha_checkout'),noches=cs.find(c=>c.campo==='noches');
        const nota=cs.find(c=>c.campo==='notas_importantes');
        if(!fecha(salida?.antes)||salida.ahora!==r.fecha_checkout||!noches||!Array.isArray(nota?.ahora)||
            !(r.fecha_checkin<salida.antes&&salida.antes<salida.ahora)||
            noches?.ahora!==r.noches||noches.antes!==(Date.parse(salida.antes)-Date.parse(r.fecha_checkin))/86400000||
            noches.ahora!==(Date.parse(salida.ahora)-Date.parse(r.fecha_checkin))/86400000||
            !Array.isArray(nota?.antes)||nota.antes.length&&(!examinarHistorial||!S.conservaPreparacion?.(nota.antes,nota.ahora))||
            JSON.stringify(nota.ahora)!==JSON.stringify(r.notas_importantes))return;
        const actual=S.separarCampos(r.texto_original||'');
        const notas=nota.ahora.flatMap(x=>S.separarCampos(x));
        if(!notas.length||JSON.stringify(actual.slice(-notas.length))!==JSON.stringify(notas))return;
        if(local.tipo==='nueva'&&!a){
            if(examinarHistorial||local.ampliacionComprobada===true&&!local.fuente_vigente?.actualizada)return salida.antes;
            return;
        }
        if(local.tipo!=='modificacion'||!a||a.fecha_checkout!==salida.antes||a.noches!==noches.antes||
            !confirmacion&&a.estado_confirmacion!==r.estado_confirmacion||
            JSON.stringify(a.notas_importantes)!==JSON.stringify(nota.antes)||a.advertencias?.length||
            !['id','cabana','fecha_checkin','titular','tipo_estadia','estado_operativo',
                'adultos','ninos','huespedes_total','huespedes_grupo','rut_documento','correo','telefono',
                'servicios','menciones_servicio','pagos_pendientes','pagos_sin_asociacion'].every(
                k=>JSON.stringify(a[k])===JSON.stringify(r[k])))return;
        // Un cambio tipado puede ocultar una glosa del mismo movimiento.
        // Comprobar el resto de la celda sin descartar texto libre.
        const anterior=S.separarCampos(a.texto_original||'');
        const previas=nota.antes.flatMap(x=>S.separarCampos(x));
        if(previas.length&&JSON.stringify(anterior.splice(-previas.length))!==JSON.stringify(previas))return;
        const resto=(xs,n)=>xs.filter(x=>!new RegExp('^'+n+'\\s*noches?$','i').test(x));
        if(!anterior.length||JSON.stringify(resto(anterior,a.noches))!==JSON.stringify(resto(actual.slice(0,-notas.length),r.noches)))return;
        return salida.antes;
    }
    // Comprobar la glosa mientras aún existen ambas versiones. Solo se guarda
    // el resultado local. La reserva y el PDF se vuelven a verificar al leer.
    function comprobarAmpliacion(cambio,S){
        return Boolean(S?.separarCampos&&cambio.tipo==='modificacion'&&cambio.anterior&&cambio.actual&&
            salidaConPreparacion(cambio,cambio,S));
    }
    // Antes de guardar el control de ampliación, el historial de un alta
    // fusionada conservaba los ids de origen y perdía la celda anterior.
    // Una comprobación fallida explícita nunca es un caso antiguo.
    const antigua=x=>x.tipo==='nueva'&&!x.anterior&&!Object.hasOwn(x,'ampliacionComprobada')&&
        lista(x.ids_detectados).length>=2&&new Set(x.ids_detectados).size===x.ids_detectados.length&&
        x.ids_detectados.every(id=>typeof id==='string'&&/^cambio:[a-z0-9]+$/.test(id))&&
        (!x.fuente_vigente?.actualizada||x.fuente_vigente.mismaFichaReleida===true)&&
        x.fuente_vigente?.estado==='verificada'&&!x.requiereConfirmarEstadia&&!x.requiereInformeCompleto&&
        !x.retirosServicios?.length&&!x.alertaMemoria&&!x.alertaServicio&&!x.alertaOcupacion&&!x.alertaCloudbeds&&!x.alertaSalida;
    // Dos lectores intermedios incluían en el id la cantidad de perros
    // inferida del texto. Reconocer ese formato solo para revisión manual.
    // Conservar siempre el id original para revalidar y cerrar el mismo aviso.
    function idAnteriorConPerro(extraer,r,cambios,id,S){
        if(r.mascotas_por_perro!==true||!(r.mascotas>0)||
            S.preparacionAlojamiento(S.separarCampos(r.texto_original)).mascotas!==r.mascotas)return false;
        const copia={...r,mascotas_por_perro:false};
        return extraer({nuevas:[{actual:copia,cambios}]})[0].id===id;
    }
    const firmaAlta=x=>JSON.stringify([x.id,x.ids_detectados,x.cambios,x.fuente_vigente?.soloEleccionManual===true]);
    async function contrastarAnteriores(w,libro,items,extras,S,comprobar){
        const controles=new Map(),hojas=new Map();
        const extraer=w.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1?.extraerCambiosDetectados;
        for(const extra of extras){
            if(!extra.altaDesdeFicha)continue;
            const r=extra.actual,coinciden=items.filter(x=>x.actual?.id===r.id);
            const [x]=coinciden;
            if(!x)continue;
            const aviso=motivo=>controles.set(r.id,{motivo});
            if(coinciden.length!==1){aviso('Hay varios avisos para la misma ficha. Comprueba si corresponden a una sola estadía.');continue;}
            if(!antigua(x)){
                aviso(x.ampliacionComprobada===false?'La ampliación anterior no pasó la comprobación. Compara ambas versiones de la reserva.':
                    x.fuente_vigente?.actualizada&&!x.fuente_vigente.mismaFichaReleida?
                        'Hay diferencias entre la copia de este equipo y el Libro. Revisa '+(x.fuente_vigente.diferenciasAlta||'la ficha de origen')+'.':
                    'El historial de este equipo está incompleto o tiene otra alerta. Revisa la ampliación en el Libro.');
                continue;
            }
            const nota=lista(x.cambios).find(c=>c.campo==='notas_importantes');
            if(nota?.antes?.length&&!S.conservaPreparacion?.(nota.antes,nota.ahora)){
                aviso(S.soloPreparacionAlojamiento(nota.antes)?
                    'Cambió la cantidad de perros o camas adicionales. Revisa la preparación en el Libro.':
                    'La nota anterior tenía otra indicación. Comprueba si todavía corresponde antes de crear la reserva.');
                continue;
            }
            if(!salidaConPreparacion(x,extra,S,true)){
                aviso('No se pudo verificar la ampliación completa. Compara las fechas, la confirmación y las notas del Libro.');
                continue;
            }
            if(!extraer||!libro.consultarHoja||!r.hoja){aviso('No se pudo abrir el historial del Libro. Vuelve a comprobar.');continue;}
            const ids=x.ids_detectados,cambios=x.cambios;
            const id=extraer({nuevas:[{actual:r,cambios}]})[0].id;
            if(x.id!==id&&!idAnteriorConPerro(extraer,r,cambios,x.id,S)){
                aviso('No se pudo vincular el aviso guardado con esta ficha. Comprueba la ampliación en el Libro.');continue;
            }
            if(!hojas.has(r.hoja)){
                let hoja;
                try{hoja=await libro.consultarHoja(r.hoja,'anterior','semantica');}
                catch(error){
                    if(/no hay un Libro anterior/i.test(error?.message||''))hoja=null;
                }
                comprobar();
                hojas.set(r.hoja,hoja);
            }
            const hoja=hojas.get(r.hoja);
            if(hoja!==null&&(!hoja?.cobertura?.geometria||!Array.isArray(hoja.reservas))){
                aviso('La copia anterior no se pudo leer completa. Vuelve a comprobar.');continue;
            }
            const previas=lista(hoja?.reservas).filter(a=>a.id===r.id||
                Number(a.cabana)===Number(r.cabana)&&a.fecha_checkin===r.fecha_checkin);
            const [a]=previas;
            if(previas.length>1||a&&a.id!==r.id){aviso('La copia anterior no identifica una única ficha para esa cabaña y fecha. Comprueba el titular.');continue;}
            const firma=firmaAlta(x);
            const misma=w.HAIKU_LIBRO_CONTEXTO_V1?.mismaFichaDeAlta;
            if(!a||misma?.(a,r)||misma?.(S.consolidarEstadiasMensuales?.([a])?.[0],r)){
                // El archivo anterior ya puede contener la ampliación.
                // Solo ofrecer la ficha para una decisión explícita en la burbuja.
                controles.set(r.id,{firma,accion:'elegir'});
                continue;
            }
            const cambio={tipo:'modificacion',actual:r,anterior:a,cambios};
            if(ids.length!==2||!salidaConPreparacion(cambio,cambio,S,true)){
                aviso('La copia anterior contiene diferencias adicionales. Compara las dos fichas del Libro.');continue;
            }
            const alta=extraer({nuevas:[{actual:a}]})[0],edicion=extraer({modificadas:[cambio]})[0];
            if(x.id===id&&ids[0]===alta.id&&ids[1]===edicion.id)
                controles.set(r.id,{firma,accion:nota.antes.length||x.fuente_vigente.soloEleccionManual?'elegir':'verificada'});
            else aviso('La copia anterior no corresponde a la secuencia de cambios guardada. Revisa la ampliación en el Libro.');
        }
        return controles;
    }
    function motivoHistorialLocal(local,extra,control){
        if(!extra.altaDesdeFicha)return extra.alertaMemoria;
        // La burbuja se ve fuera del chat. Mostrar solo fechas y cantidades
        // acotadas. Los textos, contactos e identificadores quedan en la ficha.
        const campos=new Map(lista(local.cambios).map(c=>[c.campo,c]));
        const pendientes=new Set(),dia=d=>d.split('-').reverse().join('/');
        for(const [k,nombre] of [['fecha_checkin','la entrada'],['fecha_checkout','la salida']]){
            const c=campos.get(k);
            if(!c)continue;
            const validas=typeof c.antes==='string'&&typeof c.ahora==='string'&&fecha(c.antes)&&fecha(c.ahora)&&
                c.ahora===extra.actual[k]&&c.antes!==c.ahora;
            pendientes.add(validas?nombre+' del '+dia(c.antes)+' al '+dia(c.ahora):nombre);
            campos.delete(k);
        }
        const noches=campos.get('noches');
        if(noches){
            const valido=n=>Number.isInteger(n)&&n>0&&n<=366;
            pendientes.add(valido(noches.antes)&&valido(noches.ahora)&&noches.ahora===extra.actual.noches&&
                noches.antes!==noches.ahora?'el cambio de '+noches.antes+' a '+noches.ahora+(noches.ahora===1?' noche':' noches'):'el número de noches');
            campos.delete('noches');
        }
        for(const [ks,nombre] of [
            [['cabana'],'la cabaña'],[['tipo_estadia'],'el tipo de estadía'],
            [['estado_confirmacion'],'la confirmación'],[['estado_operativo'],'el estado de la estadía'],
            [['titular','rut_documento','correo','telefono'],'la identificación del titular'],
            [['adultos','ninos','huespedes_total','huespedes_grupo'],'la ocupación'],
            [['operador'],'el operador'],[['pagos_pendientes'],'los pagos pendientes'],[['servicios'],'los servicios'],
            [['mascotas'],'las mascotas'],[['notas_importantes'],'las notas de preparación'],[['observaciones_libro'],'las observaciones']
        ])for(const k of ks)if(campos.delete(k))pendientes.add(nombre);
        if(campos.size)pendientes.add('un cambio sin identificar');
        if(pendientes.size){
            const sinBase=local.tipo==='nueva'&&!local.anterior&&local.cambios?.some(c=>c.campo==='fecha_checkout')&&
                local.ampliacionComprobada!==true;
            if(sinBase&&control?.motivo)return 'El PDF coincide. '+control.motivo;
            if(sinBase&&control?.accion)return 'El PDF coincide. No se pudo unir el historial con una sola ficha en esta revisión. Vuelve a comprobar.';
            return (sinBase?'El PDF coincide. Falta comprobar la ficha anterior.':'El PDF coincide.')+
                ' Revisa en el historial '+new Intl.ListFormat('es').format(pendientes)+'.';
        }
        return 'El PDF coincide. Hay avisos de la misma ficha que Haku no pudo unir. Revisa el historial del Libro.';
    }
    // No persistir en IndexedDB los casos de otra sesión. Reutilizar únicamente
    // dentro de la generación, cuenta y vista que los verificaron.
    function combinar(locales,extras,cerrados,S,controles,probarFicha){
        const resultado=locales.filter(x=>x.tipo!=='cancelacion'||!cerrados.has(fila(x.anterior)));
        const posiciones=new Map(resultado.map((x,i)=>[fila(x.actual||x.anterior),i]));
        for(const extra of extras){
            const key=fila(extra.actual);
            const i=posiciones.get(key);
            if(i==null){resultado.push(extra);continue;}
            const local=resultado[i];
            if(local.fuente_vigente?.estado!=='verificada'||local.actual?.id!==extra.actual?.id||
                !['nueva','modificacion'].includes(local.tipo))continue;
            const conocidos=new Set(lista(local.cambios).map(c=>c.campo));
            const nuevos=extra.cambios.filter(c=>!conocidos.has(c.campo));
            const control=extra.altaDesdeFicha&&controles.get(extra.actual.id);
            const evidencia=control?.accion&&antigua(local)&&control.firma===firmaAlta(local)&&control.accion;
            const opcional=evidencia==='elegir'&&probarFicha===true;
            const salidaAnteriorAlta=extra.altaDesdeFicha&&salidaConPreparacion(local,extra,S,evidencia==='verificada'||opcional);
            if(extra.altaDesdeFicha&&resultado.filter(x=>x.actual?.id===extra.actual.id).length===1&&
                (local.tipo==='nueva'&&!local.anterior&&!lista(local.cambios).length||soloAgregaPreparacion(local,extra)||salidaAnteriorAlta)&&
                !local.requiereInformeCompleto&&!local.requiereConfirmarEstadia&&!local.retirosServicios?.length&&
                !local.alertaMemoria&&!local.alertaServicio&&!local.alertaCloudbeds&&!local.alertaOcupacion&&!local.alertaSalida){
                resultado[i]={...local,...bloquear(extra.alertaMemoria),altaDesdeFicha:extra.altaDesdeFicha,
                    ...(salidaAnteriorAlta?{salidaAnteriorAlta}:{}),
                    ...(opcional&&salidaAnteriorAlta?{fichaActualOpcional:true,
                        conservaNotasPrevias:lista(local.cambios).some(c=>c.campo==='notas_importantes'&&c.antes?.length)}:{})};
                continue;
            }
            // La cuenta solo acredita el rótulo de la ficha actual. Preservar
            // todo el historial del PC hasta cotejarlo con la estadía en H.
            const rotulo=extra.rotuloFullDayVerificado&&!nuevos.length&&
                JSON.stringify(local.actual)===JSON.stringify(extra.actual);
            if(nuevos.length||extra.alertaMemoria)resultado[i]={...local,cambios:[...lista(local.cambios),...nuevos],
                ...(rotulo?{rotuloFullDayVerificado:true,fuente_vigente:extra.fuente_vigente}:{}),
                ...(extra.alertaMemoria?bloquear(motivoHistorialLocal(local,extra,control)):{}),
                ...(extra.salidaPorContrastar&&!local.alertaMemoria&&!local.requiereInformeCompleto?{salidaPorContrastar:true}:{})};
        }
        return resultado;
    }
    async function intercambiar(w,cuenta,enviar){
        const abort=new AbortController();
        let reloj;
        try{
            const req=w.haikuSupabase.rpc('haiku_libro_memoria_cuenta_v1',{p_cuenta:cuenta,p_enviar:enviar});
            const plazo=new Promise((_,rechazar)=>{
                reloj=setTimeout(()=>{abort.abort();rechazar(Error('Tiempo de sincronización agotado'));},4500);
            });
            const {data,error}=await Promise.race([req.abortSignal?req.abortSignal(abort.signal):req,plazo]);
            if(error||!Array.isArray(data?.referencias)||typeof data.parcial!=='boolean')throw Error('Sin sincronizar');
            return data;
        }finally{clearTimeout(reloj);}
    }
    // La novedad automática y el clic final no deben ampliar el lote al
    // consultar la cuenta. Sólo se comprueban alertas de las fichas elegidas.
    async function consultarRevisiones(w,cuenta,items,rotulos,altas){
        const activas=items.filter(i=>i.actual&&i.fuente_vigente?.estado==='verificada');
        if(!activas.length)return new Map();
        const {referencias,parcial}=await intercambiar(w,cuenta,[]);
        if(parcial||cuenta!==w.haikuSesion?.auth?.id)throw Error('Falta comprobar las revisiones de tu cuenta.');
        const porClave=agrupar(referencias);
        const alertas=new Map(), hash=firma(w,cuenta);
        if(!porClave.size&&!altas?.size)return alertas;
        let recibos;
        if(referencias.some(x=>esAlerta(x)&&x.pdf)){
            const libro=w.HAIKU_LIBRO_RESERVA_V1,estado=libro.estado();
            const comprobar=()=>{
                if(w.haikuSesion?.auth?.id!==cuenta||libro.estado().generacion!==estado.generacion||
                    libro.estado().version!==estado.version)throw Error('El Libro cambió. Vuelve a comprobar.');
            };
            const fichas=await buscarFichas(libro,w.HAIKU_LIBRO_SEMANTICA,soloAlertas(porClave),hash,comprobar);
            ({resultados:recibos}=await cotejarPDF(w,porClave,fichas,hash,comprobar,diaChile.format(Date.now())));
        }
        for(const i of activas){
            const r=i.actual,base=await referencia(r,hash);
            if(!base)continue;
            const cotejo=cotejoVigente(w,r,base,recibos);
            const todas=lista(porClave.get(base.clave));
            if(i.salidaLibro){
                if(todas.some(x=>x.tipo==='retiro'||x.tipo==='cancelacion'||esAlerta(x))){
                    alertas.set(r.id,'Hay otra alerta para esta estadía. Revisa su salida.');
                    continue;
                }
                if(i.accionable&&i.cambios?.length===1&&i.cambios[0].campo==='estado_operativo'&&
                    permiteContrastarSalida(todas,r,base))continue;
            }
            if(altas?.has(r.id)){
                if(i.tipo==='nueva'&&i.altaSinCoincidencia&&i.accionable&&!i.sistema&&!lista(i.cambios).length&&
                    altas.get(r.id)===base.huella&&altaDesdeFicha(r,todas,base,recibos,w.HAIKU_LIBRO_SEMANTICA))continue;
                alertas.set(r.id,'La ficha o su comprobación cambió. Vuelve a revisar la reserva.');
                continue;
            }
            const refs=vigentes(todas.filter(x=>x.tipo==='revision'),base,cotejo);
            if(!refs.length)continue;
            const motivo=motivoCuenta(refs,cotejo,r,w.HAIKU_LIBRO_SEMANTICA,base);
            if(motivo)alertas.set(r.id,motivo);
            if(motivo&&rotulos&&!cotejo&&await rotuloFullDayCorregido(todas,r,w.HAIKU_LIBRO_SEMANTICA,hash,base))
                rotulos.add(i);
        }
        return alertas;
    }
    async function sincronizar(w,{cuenta,libro,hoy,ventana,vigente,items}){
        const S=w.HAIKU_LIBRO_SEMANTICA;
        const comprobar=()=>{
            if(!vigente()||w.haikuSesion?.auth?.id!==cuenta)throw Object.assign(Error('Cambió la sesión o el Libro'),{lecturaCambiada:true});
        };
        const hash=firma(w,cuenta);
        comprobar();
        const enviar=[],locales=new Map(),cierres=new Set(),informes=new Map();
        for(const item of items){
            const r=item.actual||item.anterior;
            if(!r||item.tipo!=='cancelacion'&&item.fuente_vigente?.estado!==(item.tipo==='retiro'?'ausencia_verificada':'verificada'))continue;
            const ref=await referencia(r,hash);
            if(!ref)continue;
            locales.set(ref.clave,r);
            const cotejo=w.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(r);
            const grupo=clasificar(item,ref,S,cotejo);
            if(grupo.some(x=>x.detalle))informes.set(ref.clave,cotejo);
            enviar.push(...grupo);
        }
        for(const x of lista(await libro.leerAvisosCancelacionCerrados?.())){
            let id;try{id=JSON.parse(x);}catch(_){continue;}
            if(!Array.isArray(id)||id.length!==4||!valida(id)||id[3]<ventana.desde||id[2]>ventana.hasta)continue;
            const clave=await hash('estadia',id);
            enviar.push({clave,huella:clave,tipo:'cierre',campos:0,desde:id[2],hasta:id[3]});
        }
        comprobar();
        const unicos=[...new Map(enviar.map(x=>[JSON.stringify(x),x])).values()];
        // Hacer la unión en el servidor. Nunca sustituir la lista de otro equipo.
        let respuesta;
        for(let i=0;i<Math.max(unicos.length,1);i+=500){
            comprobar();
            respuesta=await intercambiar(w,cuenta,unicos.slice(i,i+500));
            comprobar();
        }
        const validas=respuesta.referencias.filter(x=>x&&hex(x.clave)&&hex(x.huella)&&fecha(x.desde)&&fecha(x.hasta)&&
            x.hasta>=(ventana.desde||hoy)&&x.desde<=ventana.hasta&&x.hasta>=x.desde&&tipos.includes(x.tipo)&&Number.isInteger(x.campos)&&x.campos>=0&&x.campos<=65535);
        const grupos=agrupar(validas),buscar=new Map(),extras=[],omitidas=new Set();
        const avisosInforme=[];
        for(const [k,refs] of grupos){
            const local=locales.get(k);
            if(refs.some(x=>x.tipo==='cierre')&&local)cierres.add(fila(local));
            const activas=refs.filter(x=>!['cierre','cancelacion','retiro'].includes(x.tipo));
            if(!activas.length){
                if(!local&&!refs.some(x=>x.tipo==='cierre'))omitidas.add(k);
                continue;
            }
            if(!local||activas.some(x=>esAlerta(x)&&(x.pdf||w.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(local)?.pdf)))buscar.set(k,activas);
        }
        const fichas=buscar.size?await buscarFichas(libro,S,buscar,hash,comprobar):{indice:new Map(),actuales:[]};
        const encontradas=fichas.indice;
        let recibos,falloPDF=false;
        if(!respuesta.parcial){
            const {resultados,envios}=await cotejarPDF(w,grupos,fichas,hash,comprobar,hoy);
            recibos=resultados;
            // Lote separado y acotado. No se crean revisiones ni se mezclan con
            // las escrituras de pendientes. Una lectura repetida no vuelve a enviar.
            if(envios.length){
                const lote=envios.flat();
                try{
                    if(lote.length>500)throw Error('Demasiadas alertas para una sola comprobación.');
                    const actualizado=await intercambiar(w,cuenta,lote);
                    comprobar();
                    if(actualizado.parcial)throw Error('Comprobación parcial.');
                    const actuales=agrupar(actualizado.referencias);
                    for(const {clave} of lote)if(actuales.has(clave))grupos.set(clave,actuales.get(clave));
                    const nuevo=await cotejarPDF(w,grupos,fichas,hash,comprobar,hoy);
                    recibos=nuevo.resultados;
                    falloPDF=nuevo.envios.length>0;
                }catch(_){falloPDF=true;}
                comprobar();
            }
        }
        for(const [k,refs] of grupos){
            if(!locales.has(k)&&!buscar.has(k))continue;
            const r=locales.get(k)||encontradas.get(k);
            if(!r){omitidas.add(k);continue;}
            const base=await referencia(r,hash);
            const cotejo=cotejoVigente(w,r,base,recibos);
            const coinciden=vigentes(refs,base,cotejo);
            const enviado=informes.get(k);
            if(enviado&&coinciden.some(x=>esAlerta(x)&&x.huella===base.huella&&x.detalle))compartidos.add(enviado);
            // Un dato que no se puede transmitir con seguridad tampoco debe
            // figurar como listo aquí si el control final exige revisarlo.
            if(locales.has(k)&&coinciden.every(x=>x.tipo!=='revision'&&
                unicos.some(y=>y.clave===k&&x.huella===y.huella&&x.tipo===y.tipo&&x.campos===y.campos)))continue;
            // El alta puede existir únicamente en otro equipo. También es
            // posible que el informe aclare una revisión antigua sin detalle.
            const recuperada=coinciden.length&&reconstruir(coinciden,r,S,cotejo,base);
            if(recuperada&&recuperada.alertaMemoria&&!respuesta.parcial&&permiteContrastarSalida(refs,r,base))
                recuperada.salidaPorContrastar=true;
            if(recuperada?.tipo==='nueva'&&recuperada.alertaMemoria&&!falloPDF&&altaDesdeFicha(r,refs,base,recibos,S))
                recuperada.altaDesdeFicha=base.huella;
            if(recuperada&&!respuesta.parcial&&!cotejo&&await rotuloFullDayCorregido(refs,r,S,hash,base))
                recuperada.rotuloFullDayVerificado=true;
            if(recuperada&&cotejo?.estado==='conflicto'&&!enviado&&
                coinciden.some(x=>x.tipo==='alta'||x.tipo==='revision')){
                const aviso=avisoInforme(base,cotejo);
                if(aviso.detalle||!coinciden.some(esAlerta))
                    avisosInforme.push({aviso,cotejo,id:recuperada.id});
            }
            if(!recuperada){if(!locales.has(k))omitidas.add(k);continue;}
            extras.push(recuperada);
        }
        comprobar();
        const ctx=w.HAIKU_LIBRO_CONTEXTO_V1;
        const revisadas=extras.length?await ctx.actualizarDesdeLibro(extras,libro,{ventana}):[];
        const verificadas=revisadas.filter(x=>x.fuente_vigente?.estado==='verificada'&&
            extras.some(y=>y.id===x.id&&fila(y.actual)===fila(x.actual)&&y.actual.id===x.actual.id));
        let parcial=falloPDF||respuesta.parcial||verificadas.length!==extras.length;
        const confirmadas=avisosInforme.filter(x=>verificadas.some(y=>y.id===x.id));
        for(let i=0;i<confirmadas.length;i+=500){
            comprobar();
            const grupo=confirmadas.slice(i,i+500);
            try{
                const guardado=await intercambiar(w,cuenta,grupo.map(x=>x.aviso));
                if(guardado.parcial)parcial=true;
                for(const x of grupo)if(x.aviso.detalle)compartidos.add(x.cotejo);
            }catch(_){parcial=true;}
            comprobar();
        }
        comprobar();
        const controles=parcial?new Map(verificadas.filter(x=>x.altaDesdeFicha).map(x=>[x.actual.id,
            {motivo:'La sincronización quedó incompleta. Vuelve a comprobar antes de elegir la ficha.'}])):
            await contrastarAnteriores(w,libro,items,verificadas,S,comprobar);
        comprobar();
        return {estado:parcial?'parcial':'cuenta',sinCoincidencia:omitidas.size,comparacionesGuardadas:Boolean(recibos?.size),
            integrar:verificadas.length||cierres.size?(xs,probarFicha=false)=>combinar(xs,verificadas,cierres,S,controles,probarFicha):null};
    }
    const api=Object.freeze({sincronizar,consultarRevisiones,comprobarAmpliacion});
    if(typeof module!=='undefined')module.exports=api;
    else root.HAIKU_LIBRO_MEMORIA_CUENTA_V1=api;
})(typeof window!=='undefined'?window:globalThis);
