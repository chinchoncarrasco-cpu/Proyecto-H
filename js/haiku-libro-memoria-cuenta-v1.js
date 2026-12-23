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
            r.estado_confirmacion,r.adultos,r.ninos,r.huespedes_total,r.huespedes_grupo,r.mascotas,
            r.rut_documento,r.notas_importantes,r.servicios,r.menciones_servicio,r.advertencias);
        return {clave,huella,desde:id[2],hasta:id[3]};
    }
    function clasificar(item,base,S){
        if(['retiro','cancelacion'].includes(item.tipo))return [{...base,tipo:item.tipo,campos:0}];
        // No se comparte el informe. Sólo se conserva la advertencia para
        // esta versión exacta de la ficha, incluso tras recargar la página.
        if(item.alertaCloudbeds)return [{...base,tipo:'revision',campos:CONFLICTO_INFORME}];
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
    function motivoCuenta(refs,cotejo){
        if(refs.some(x=>x.tipo==='revision'&&x.campos===CONFLICTO_INFORME)&&cotejo?.estado!=='coincide')
            return cotejo?.motivo||'Un informe anterior mostró una diferencia. Carga el informe actualizado para comprobarla.';
        if(refs.some(x=>x.tipo==='revision'&&x.campos===0)){
            // Una diferencia comprobada aporta el motivo que faltaba. Sin el
            // historial original ni siquiera una coincidencia permite crear.
            if(cotejo?.estado==='conflicto'&&cotejo.motivo)return cotejo.motivo;
            return 'Falta el detalle del cambio original. Revisa la ficha del Libro antes de incorporarlo.';
        }
        return '';
    }
    const bloquear=alertaMemoria=>({alertaMemoria,requiereInformeCompleto:true,accionable:false});
    function reconstruir(refs,r,S,cotejo){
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
        const alertaMemoria=motivoCuenta(refs,cotejo);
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
        return indice;
    }
    // No persistir en IndexedDB los casos de otra sesión. Reutilizar únicamente
    // dentro de la generación, cuenta y vista que los verificaron.
    function combinar(locales,extras,cerrados){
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
            if(nuevos.length||extra.alertaMemoria)resultado[i]={...local,cambios:[...lista(local.cambios),...nuevos],
                ...(extra.alertaMemoria?bloquear(extra.alertaMemoria):{})};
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
    async function consultarRevisiones(w,cuenta,items){
        const activas=items.filter(i=>i.actual&&i.fuente_vigente?.estado==='verificada');
        if(!activas.length)return new Map();
        const {referencias,parcial}=await intercambiar(w,cuenta,[]);
        if(parcial||cuenta!==w.haikuSesion?.auth?.id)throw Error('Falta comprobar las revisiones de tu cuenta.');
        const porClave=agrupar(referencias.filter(x=>x.tipo==='revision'));
        const alertas=new Map(), hash=firma(w,cuenta);
        if(!porClave.size)return alertas;
        for(const i of activas){
            const r=i.actual,base=await referencia(r,hash);
            if(!base)continue;
            const refs=lista(porClave.get(base.clave)).filter(x=>x.huella===base.huella&&
                x.desde===base.desde&&x.hasta===base.hasta);
            if(!refs.length)continue;
            const motivo=motivoCuenta(refs,w.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(r));
            if(motivo)alertas.set(r.id,motivo);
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
        const enviar=[],locales=new Map(),cierres=new Set();
        for(const item of items){
            const r=item.actual||item.anterior;
            if(!r||item.tipo!=='cancelacion'&&item.fuente_vigente?.estado!==(item.tipo==='retiro'?'ausencia_verificada':'verificada'))continue;
            const ref=await referencia(r,hash);
            if(!ref)continue;
            locales.set(ref.clave,r);
            enviar.push(...clasificar(item,ref,S));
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
            if(!local)buscar.set(k,activas);
        }
        const encontradas=buscar.size?await buscarFichas(libro,S,buscar,hash,comprobar):new Map();
        for(const [k,refs] of grupos){
            if(!locales.has(k)&&!buscar.has(k))continue;
            const r=locales.get(k)||encontradas.get(k);
            if(!r){omitidas.add(k);continue;}
            const base=await referencia(r,hash);
            const coinciden=refs.filter(x=>x.huella===base?.huella&&x.tipo!=='cierre'&&x.desde===r.fecha_checkin&&x.hasta===r.fecha_checkout);
            // Un dato que no se puede transmitir con seguridad tampoco debe
            // figurar como listo aquí si el control final exige revisarlo.
            if(locales.has(k)&&coinciden.every(x=>x.tipo!=='revision'&&
                unicos.some(y=>y.clave===k&&x.huella===y.huella&&x.tipo===y.tipo&&x.campos===y.campos)))continue;
            const cotejo=w.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(r);
            // El alta puede existir únicamente en la memoria de otro equipo.
            if(cotejo?.estado==='conflicto'&&coinciden.some(x=>x.tipo==='alta')&&
                !coinciden.some(x=>x.tipo==='revision'&&x.campos===CONFLICTO_INFORME))
                avisosInforme.push({...base,tipo:'revision',campos:CONFLICTO_INFORME});
            const recuperada=coinciden.length&&reconstruir(coinciden,r,S,cotejo);
            if(!recuperada){if(!locales.has(k))omitidas.add(k);continue;}
            extras.push(recuperada);
        }
        comprobar();
        const ctx=w.HAIKU_LIBRO_CONTEXTO_V1;
        const revisadas=extras.length?await ctx.actualizarDesdeLibro(extras,libro,{ventana}):[];
        const verificadas=revisadas.filter(x=>x.fuente_vigente?.estado==='verificada'&&
            extras.some(y=>y.id===x.id&&fila(y.actual)===fila(x.actual)&&y.actual.id===x.actual.id));
        let parcial=respuesta.parcial||verificadas.length!==extras.length;
        const confirmadas=avisosInforme.filter(x=>verificadas.some(y=>y.id==='cuenta:'+x.huella));
        for(let i=0;i<confirmadas.length;i+=500){
            comprobar();
            try{if((await intercambiar(w,cuenta,confirmadas.slice(i,i+500))).parcial)parcial=true;}
            catch(_){parcial=true;}
        }
        comprobar();
        return {estado:parcial?'parcial':'cuenta',sinCoincidencia:omitidas.size,
            integrar:verificadas.length||cierres.size?xs=>combinar(xs,verificadas,cierres):null};
    }
    const api=Object.freeze({sincronizar,consultarRevisiones});
    if(typeof module!=='undefined')module.exports=api;
    else root.HAIKU_LIBRO_MEMORIA_CUENTA_V1=api;
})(typeof window!=='undefined'?window:globalThis);
