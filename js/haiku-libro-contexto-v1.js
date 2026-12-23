/* Contexto del informe: lecturas agrupadas, sin escrituras ni llamadas a IA. */
(function(root){
    'use strict';
    const lista=x=>Array.isArray(x)?x:[];
    const texto=x=>String(x??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
    const fecha=x=>/^\d{4}-\d{2}-\d{2}$/.test(x||'')?x.split('-').reverse().join('-'):String(x||'sin fecha');
    const pesos=x=>'$'+Number(x).toLocaleString('es-CL');
    const fechas=new Set(['fecha_checkin','fecha_checkout','tipo_estadia','cabana']);
    const camposDB={fecha_checkin:'fecha_ingreso',fecha_checkout:'fecha_salida',cabana:'cabana_id',estado_operativo:'estado_estadia'};
    const dinero=x=>x!==null&&x!==undefined&&x!==''&&Number.isSafeInteger(Number(x))&&Number(x)>=0;
    const keys=x=>new Set(lista(x.cambios).map(c=>c.campo));
    const hoja=r=>r?.hoja||r?.coordenadas_origen?.hoja||String(r?.id||'').split('!').slice(0,-1).join('!');
    function evidenciaCalendario(reserva,data){
        // Las fechas resueltas desde el texto no acreditan celdas ocupadas.
        if(reserva.geometria_inequivoca!==true||reserva.geometria_resuelta_texto||reserva.tipo_estadia==='full_day')return null;
        const dias=lista(reserva.fechas_ocupadas),src=reserva.coordenadas_origen;
        if(!dias.length||!src?.celda||dias.length!==Number(reserva.noches))return null;
        const direccion=(r,c)=>{let col='';for(let n=c+1;n>0;n=Math.floor((n-1)/26))col=String.fromCharCode(65+(n-1)%26)+col;return col+(r+1);};
        const fin=src.merge?.e,libres=lista(data?.espacios).filter(x=>Number(x.cabana)===Number(reserva.cabana)&&
            x.fecha===reserva.fecha_checkout&&x.estado==='libre_explicito');
        return {hoja:hoja(reserva),rango:fin?`${src.celda}:${direccion(fin.r,fin.c)}`:src.celda,
            noches:[...dias],salida:reserva.fecha_checkout,
            siguiente_libre:libres.length===1?{fecha:libres[0].fecha,celda:libres[0].origen?.celda}:null};
    }
    function fraseCalendario(e){
        if(!e)return '';
        const dias=e.noches;
        return `Las celdas cubren ${dias.length===1?`la noche del ${fecha(dias[0])}`:`${dias.length} noches del ${fecha(dias[0])} al ${fecha(dias.at(-1))}`}.`+
            (e.siguiente_libre?` El ${fecha(e.siguiente_libre.fecha)} figura «LIBRE».`:'');
    }
    function mismaPersona(a,b){
        const S=root.HAIKU_LIBRO_SEMANTICA;
        const doc=x=>S?.documentoCanon?S.documentoCanon(x.rut_documento,x.tipo_documento):texto(x.rut_documento).replace(/[.\s-]/g,'');
        const da=doc(a),db=doc(b);
        if(da&&db&&da!==db)return false;
        const nombre=S?.mismaPersona?.(a.titular,b.titular) ?? Boolean(texto(a.titular)&&texto(a.titular)===texto(b.titular));
        return Boolean(da&&da===db||nombre);
    }
    // Excel puede fragmentar una frase sin cambiar su contenido ni su color.
    // No equiparar una nota roja con texto común ni un fondo pendiente con
    // uno confirmado. Los campos leídos, incluidas las alertas, se cotejan aparte.
    function formatoComparable(r){
        const f=r.formato;
        if(!f||!Array.isArray(f.fragmentos)||f.fragmentos.some(x=>typeof x?.texto!=='string'||
            Object.keys(x).some(k=>k!=='texto'&&k!=='color'))||
            f.fragmentos.map(x=>x.texto).join('')!==r.texto_original)return f;
        const fragmentos=[];
        for(const {texto,color} of f.fragmentos){
            const ultimo=fragmentos.at(-1);
            if(ultimo&&ultimo.color===color)ultimo.texto+=texto;
            else fragmentos.push({texto,color});
        }
        const fondo=r.estado_confirmacion==='confirmada_por_color'&&['B4A7D6','D9D2E9'].includes(f.fondo)?'B4A7D6':f.fondo;
        return {...f,fondo,fragmentos};
    }
    function mismaFichaDeAlta(a,b){
        if(!a||!b||Object.keys(a).length!==Object.keys(b).length)return false;
        const valor=(r,k)=>JSON.stringify(k==='formato'?formatoComparable(r):r[k]);
        return Object.keys(a).every(k=>Object.hasOwn(b,k)&&valor(a,k)===valor(b,k));
    }
    // Reproducir las dos lecturas de la misma celda, sin cambiar el registro
    // guardado. Solo se completan datos derivados que el lector anterior no
    // guardaba. La comparación completa de la ficha se hace después.
    function releerAltaLocal(a,b,S){
        if(!a||a.tipo_estadia!=='alojamiento'||a.id!==b.id||!a.texto_original||
            a.texto_original!==b.texto_original||!a.titular||a.titular!==b.titular)return a;
        const r={...a};
        if(a.analisis_titular?.version===1&&b.analisis_titular?.version===2&&S?.analizarTitular){
            const comprobar=(ficha,titularAlInicio)=>{
                const {candidatos,...analisis}=S.analizarTitular(a.texto_original,true,true,{titularAlInicio});
                return analisis.estado==='identificado'&&!analisis.motivos?.length&&candidatos?.length===1&&
                    candidatos[0].texto===a.titular&&JSON.stringify(analisis)===JSON.stringify(ficha.analisis_titular);
            };
            if(comprobar(a,false)&&comprobar(b,true))r.analisis_titular=b.analisis_titular;
        }
        const derivados=['huespedes_total','huespedes_grupo','ocupacion_contradictoria'];
        if(derivados.every(k=>!Object.hasOwn(a,k))&&S?.leerOcupacion){
            const ocupacion=S.leerOcupacion(a.texto_original);
            if(!ocupacion.ocupacion_contradictoria&&!ocupacion.huespedes_grupo&&ocupacion.huespedes_total>0&&
                ['adultos','ninos'].every(k=>a[k]===ocupacion[k]&&b[k]===ocupacion[k])&&
                derivados.every(k=>b[k]===ocupacion[k])){
                for(const k of derivados)r[k]=ocupacion[k];
            }
        }
        // El worker antiguo podía devolver el comprobante antes de aplicar
        // la clasificación del Libro. Reproducirla sobre una copia y exigir
        // el mismo comprobante íntegro. Nunca ocultar una baja o un importe.
        const canon=root.HAIKU_LIBRO_PAGOS_CANON_V1,lenguaje=root.HAIKU_LIBRO_LENGUAJE_NATURAL_V1;
        if(Array.isArray(a.pagos)&&a.pagos.length===1&&Array.isArray(b.pagos)&&b.pagos.length===1&&
            canon?.corregirResultado&&lenguaje?.ajustarResultadoPagos){
            const p=a.pagos[0],q=b.pagos[0];
            if(p?.pago_recibido===null&&p.estado_pago==='por_confirmar'&&!Object.hasOwn(p,'clasificacion_financiera')&&
                q?.tipo_movimiento==='alojamiento'&&q.clasificacion_financiera==='pago_real'&&q.pago_recibido===true&&
                q.estado_pago==='registrado_en_libro'&&q.webpay_por_confirmar===true&&q.identificador_pago&&
                p.texto_original&&p.texto_original===q.texto_original&&p.monto===q.monto&&q.monto>0&&p.moneda===q.moneda&&
                q.cabana===b.cabana&&q.fecha_bloque===b.fecha_checkin&&S.mismaPersona(q.titular,b.titular)&&
                Object.keys(p).every(k=>['estado_pago','pago_recibido'].includes(k)||JSON.stringify(p[k])===JSON.stringify(q[k]))){
                const copia=canon.corregirResultado({pagos:a.pagos});
                const pagos=lenguaje.ajustarResultadoPagos(copia).pagos;
                if(JSON.stringify(pagos)===JSON.stringify(b.pagos))r.pagos=pagos;
            }
        }
        return r;
    }
    // Nunca llevar al aviso el texto de la celda, el contacto, los documentos
    // ni datos de un comprobante. Enumerar solo las categorías que difieren.
    function diferenciasDeAlta(a,b){
        if(!a)return 'la ficha de origen';
        const campos=new Set([...Object.keys(a),...Object.keys(b)].filter(k=>
            Object.hasOwn(a,k)!==Object.hasOwn(b,k)||JSON.stringify(a[k])!==JSON.stringify(b[k])));
        // Si cambió la celda, no presentar los metadatos de otra versión
        // como una diferencia de huésped o de cantidad.
        if(campos.has('texto_original')){
            if(a.analisis_titular?.estado==='identificado'&&b.analisis_titular?.estado==='identificado')
                campos.delete('analisis_titular');
            for(const k of ['huespedes_total','huespedes_grupo','ocupacion_contradictoria'])
                if(!Object.hasOwn(a,k))campos.delete(k);
        }
        const diferencias=[];
        for(const [nombre,claves] of [
            ['la cabaña o la ubicación en el Libro',['id','hoja','coordenadas_origen','cabana']],
            ['las fechas o las noches',['fecha_checkin','fecha_checkout','fechas_ocupadas','noches','noches_texto','noches_texto_efectivas']],
            ['el titular',['titular','analisis_titular']],['los datos de contacto o identificación',['rut_documento','correo','telefono']],
            ['la ocupación',['adultos','ninos','huespedes_total','huespedes_grupo','ocupacion_contradictoria','reparto_grupo']],
            ['el estado',['estado_confirmacion','estado_operativo']],['el tipo de estadía',['tipo_estadia']],
            ['las notas de preparación',['notas_importantes','mascotas','mascotas_por_perro','camas_adicionales']],
            ['los servicios',['servicios','menciones_servicio']],['los pagos pendientes',['pagos_pendientes']],
            ['los comprobantes',['pagos','pagos_sin_asociacion','cobertura_pagos']],['el operador',['operador']],
            ['las advertencias del Libro',['advertencias','advertencias_validacion','advertencias_informativas']]
        ])if(claves.some(k=>campos.has(k)))diferencias.push(nombre);
        if(!diferencias.length&&campos.has('texto_original'))return 'el texto de la celda';
        if(!diferencias.length&&campos.has('formato'))return 'las marcas de color del Libro';
        return diferencias.length?new Intl.ListFormat('es').format(diferencias):'otros datos de la ficha';
    }
    // El lector antiguo podía guardar otra alta de la misma celda al reconocer
    // el perro. Comparar los originales antes de que la ficha vigente los iguale.
    function unirAltasDeLectores(originales,actualizados,S){
        if(!S?.consolidarEstadiasMensuales)return actualizados;
        const indices=new Map();
        for(const [i,x] of actualizados.entries()){
            const id=(x.actual||x.anterior)?.id;
            if(!id)continue;
            if(!indices.has(id))indices.set(id,[]);
            indices.get(id).push(i);
        }
        const pura=x=>x.tipo==='nueva'&&x.id&&x.anterior===null&&Array.isArray(x.cambios)&&!x.cambios.length&&
            Object.keys(x).every(k=>['tipo','id','anterior','actual','cambios','detectado_en','detectado_generacion'].includes(k));
        const iguales=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(k=>
            Object.hasOwn(b,k)&&JSON.stringify(a[k])===JSON.stringify(b[k]));
        for(const par of indices.values()){
            if(par.length!==2||!par.every(i=>pura(originales[i])&&actualizados[i].fuente_vigente?.estado==='verificada'))continue;
            const [i,j]=par,[a,b]=par.map(k=>originales[k].actual);
            const [antes,ahora]=a?.mascotas_por_perro===true?[b,a]:[a,b];
            if(originales[i].id===originales[j].id||antes?.mascotas!==null||ahora?.mascotas_por_perro!==true||
                ahora.reparto_grupo||ahora.huespedes_grupo||ahora.tramos_mensuales?.length)continue;
            const [releida]=S.consolidarEstadiasMensuales([antes]);
            if(!releida||!iguales(releida,ahora)||!par.every(k=>iguales(ahora,actualizados[k].actual)))continue;
            actualizados[i]={...actualizados[i],ids_origen:[originales[i].id,originales[j].id]};
            actualizados[j]=null;
        }
        return actualizados.filter(Boolean);
    }
    function actualizarCambiosDelLibro(registro,actual,calendario){
        const cambios=lista(registro.cambios).map(c=>{
            let ahora=actual[c.campo];
            if(c.campo==='observaciones_libro'){
                const separar=root.HAIKU_LIBRO_SEMANTICA.separarCampos;
                ahora=separar(actual.texto_original||'');
                if(c.fragmentosCuenta){
                    // La referencia identifica fragmentos concretos de la celda.
                    // Releerlos sin ampliar una nota al nombre, PAX u otros datos.
                    const vigentes=new Set([...ahora,...lista(actual.notas_importantes).flatMap(separar),
                        ...lista(actual.servicios).flatMap(s=>separar(s.texto_original||''))]);
                    ahora=lista(c.ahora).filter(x=>vigentes.has(x));
                }
            }
            return {...c,ahora:structuredClone(ahora)};
        });
        const anterior=registro.anterior;
        const nochesAnteriores=calendario?.noches.indexOf(anterior?.fecha_checkout);
        // Si ya existía un aviso por otra edición, conservar también la
        // extensión demostrada por las celdas de la misma estadía.
        if(registro.tipo==='modificacion'&&nochesAnteriores>0&&
            registro.actual?.id===actual.id&&anterior.tipo_estadia==='alojamiento'&&
            anterior.fecha_checkin===actual.fecha_checkin&&Number(anterior.cabana)===Number(actual.cabana)&&
            mismaPersona(anterior,actual)){
            const extension=[
                {campo:'fecha_checkout',antes:anterior.fecha_checkout,ahora:actual.fecha_checkout},
                {campo:'noches',antes:nochesAnteriores,ahora:actual.noches}
            ];
            return [...extension.filter(c=>!cambios.some(x=>x.campo===c.campo)),...cambios];
        }
        return cambios;
    }
    async function actualizarDesdeLibro(registros,libro=root.HAIKU_LIBRO_RESERVA_V1,{periodo,ventana}={}){
        if(!registros.length)return [];
        const sinFuente=x=>({...x,fuente_vigente:{estado:'no_disponible',motivo:
            `No pude leer de forma completa la hoja ${hoja(x.actual||x.anterior)||'de esta reserva'}. Conserva el caso para revisión.`}});
        if(!libro?.crearLectura)return registros.map(sinFuente);
        let lectura;
        try{lectura=await libro.crearLectura();}catch(_){return registros.map(sinFuente);}
        const referencias=registros.filter(x=>x.tipo!=='cancelacion').map(x=>x.actual||x.anterior).filter(Boolean);
        const hojas=[...new Set(referencias.map(hoja).filter(Boolean))];
        const disponibles=new Set(lectura.listarHojas()),resultados=new Map(),cancelaciones=new Map(),datosHojas=new Map();
        const guardarHoja=(h,data)=>{
            resultados.set(h,data?.cobertura?.geometria===true&&Array.isArray(data.reservas)?data.reservas:null);
            if(!data)return;
            datosHojas.set(h,data);
            cancelaciones.set(h,lista(data.cancelaciones));
        };
        const leerHojas=async nombres=>{
            const seleccion=nombres.filter(h=>!resultados.has(h)&&disponibles.has(h));
            for(let i=0;i<seleccion.length;i+=8){
                const nombresLote=seleccion.slice(i,i+8);
                if(typeof lectura.consultarHojas==='function'){
                    try{
                        for(const data of await lectura.consultarHojas(nombresLote))
                            if(nombresLote.includes(data?.hoja))guardarHoja(data.hoja,data);
                    }catch(_){ /* Aislar las hojas fallidas sin descartar el lote completo. */ }
                }
                for(const h of nombresLote.filter(h=>!resultados.has(h))){
                    try{guardarHoja(h,await lectura.consultarHoja(h,'actual','semantica'));}
                    catch(_){guardarHoja(h,null);}
                }
            }
        };
        const S=root.HAIKU_LIBRO_SEMANTICA;
        await leerHojas([...new Set([...hojas,...(S?.hojasContiguasParaReservas?.(referencias,[...disponibles])||[])])]);
        // Ante una ausencia, buscar continuidad en las demás hojas mensuales.
        // Se leen una vez por lote; una hoja fallida impide acreditar el retiro.
        const sinUbicacion=registros.some(registro=>{
            const r=registro.actual||registro.anterior,rows=resultados.get(hoja(r));
            return registro.tipo!=='cancelacion'&&rows&&!rows.some(x=>mismaPersona(r,x)&&
                (x.id===r.id||Number(x.cabana)===Number(r.cabana)&&
                    (x.fecha_checkin===r.fecha_checkin||x.fecha_checkout===r.fecha_checkout)));
        });
        if(sinUbicacion){
            const meses=ventana?{desde:ventana.desde.slice(0,7),hasta:ventana.hasta.slice(0,7)}:periodo;
            const otras=[...disponibles].filter(h=>{
                if(!meses)return /^(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\s*\d{2,4}$/i.test(h);
                const mes=root.HAIKU_LIBRO_DIFERENCIAS_V1?.mesHoja(h);
                return mes&&mes>=meses.desde&&mes<=meses.hasta;
            });
            await leerHojas(otras);
        }
        const leidas=[...resultados.values()].flatMap(lista);
        const reservas=S?.consolidarEstadiasMensuales?.(leidas)??leidas;
        const porHoja=new Map();
        for(const reserva of reservas)for(const h of new Set([hoja(reserva),...lista(reserva.tramos_mensuales).map(t=>t.hoja)])){
            if(!porHoja.has(h))porHoja.set(h,[]);
            porHoja.get(h).push(reserva);
        }
        const actualizados=registros.map(registro=>{
            if(registro.tipo==='cancelacion')return registro;
            const r=registro.actual||registro.anterior,rows=resultados.get(hoja(r));
            if(!rows)return sinFuente(registro);
            let candidatos=lista(porHoja.get(hoja(r))).filter(x=>mismaPersona(r,x)&&
                (x.id===r.id||Number(x.cabana)===Number(r.cabana)&&
                    (x.fecha_checkin===r.fecha_checkin||x.fecha_checkout===r.fecha_checkout||
                        lista(x.tramos_mensuales).some(t=>t.hoja===hoja(r)&&(t.id===r.id||
                            t.fecha_checkin===r.fecha_checkin&&t.fecha_checkout===r.fecha_checkout)))));
            if(!candidatos.length){
                candidatos=reservas.filter(x=>mismaPersona(r,x)&&
                    Number(x.cabana)===Number(r.cabana)&&x.fecha_checkin===r.fecha_checkin&&x.fecha_checkout===r.fecha_checkout);
            }
            if(!candidatos.length){
                const D=root.HAIKU_LIBRO_DIFERENCIAS_V1;
                if(D?.comparar){
                    const hojas=[...datosHojas.values()],anterior={hoja:hoja(r),reservas:[r],fechas:datosHojas.get(hoja(r))?.fechas||[r.fecha_checkin],cobertura:{geometria:true}};
                    // La ausencia se decide abajo con cobertura completa. Aquí
                    // sólo reutilizamos el matcher de continuidad, sin declarar bajas.
                    const diferencias=D.comparar([anterior],hojas);
                    // El matcher de dos copias dispone de todos los segmentos.
                    // Aquí partimos de una sola ficha: compartir persona/documento
                    // no permite tomar otra visita histórica como continuidad.
                    candidatos=diferencias.modificadas.filter(x=>x.anterior.id===r.id&&
                        (x.actual.fecha_checkin===r.fecha_checkin||x.actual.fecha_checkout===r.fecha_checkout)).map(x=>x.actual);
                }
            }
            const canceladas=lista(cancelaciones.get(hoja(r))).filter(c=>root.HAIKU_LIBRO_DIFERENCIAS_V1?.evidenciaCancelacion(r,c)===true);
            if(!candidatos.length&&canceladas.length===1)return {...registro,fuente_vigente:{estado:'cancelada',generacion:lectura.estado().generacion},
                evidencia_cancelacion:canceladas[0]};
            if(candidatos.length!==1){
                const parcial=[...resultados.values()].some(x=>!x);
                const dudosa=[...datosHojas.values()].some(h=>lista(h.anotaciones).some(a=>
                    (a.tipo==='reserva_por_identificar'||a.lectura==='contenido_no_interpretado'||!a.tipo)&&
                    (h.hoja===hoja(r)&&Number(a.cabana)===Number(r.cabana)&&
                        (a.origen?.celda&&a.origen.celda===r.coordenadas_origen?.celda||
                            [a.fecha,...lista(a.fechas_ocupadas)].some(d=>d>=r.fecha_checkin&&d<=(r.fecha_checkout||r.fecha_checkin)))||
                        a.titulares_posibles?.some(t=>mismaPersona(r,{titular:t})))));
                const otras=reservas.filter(x=>mismaPersona(r,x));
                const destino=periodo&&registro.tipo==='retiro'&&!parcial&&!candidatos.length&&otras.length===1&&
                    !otras[0].advertencias?.length&&otras[0].coordenadas_origen?.hoja?otras[0]:null;
                const fechas=new Set([...datosHojas.values()].flatMap(h=>lista(h.fechas))),dias=[];
                const fechaValida=f=>/^\d{4}-\d{2}-\d{2}$/.test(f||'')&&Number.isFinite(Date.parse(f))&&new Date(f).toISOString().slice(0,10)===f;
                if(fechaValida(r.fecha_checkin)&&fechaValida(r.fecha_checkout)&&r.fecha_checkout>=r.fecha_checkin){
                    if(r.tipo_estadia==='full_day'&&r.fecha_checkout===r.fecha_checkin)dias.push(r.fecha_checkin);
                    else for(let d=r.fecha_checkin,i=0;d<r.fecha_checkout&&i<366;d=new Date(Date.parse(d+'T12:00:00Z')+86400000).toISOString().slice(0,10),i++)dias.push(d);
                }
                const finCubierto=dias.length>0&&(r.tipo_estadia==='full_day'?r.fecha_checkout===r.fecha_checkin:
                    new Date(Date.parse(dias.at(-1)+'T12:00:00Z')+86400000).toISOString().slice(0,10)===r.fecha_checkout);
                const coberturaTemporal=finCubierto&&dias.every(d=>fechas.has(d));
                const regionLeida=dias.length>0&&dias.every(d=>[...datosHojas.values()].some(h=>
                    lista(h.espacios).some(e=>Number(e.cabana)===Number(r.cabana)&&e.fecha===d&&
                        (e.lectura==='vacia_confirmada'||e.estado==='libre_explicito'))||
                    lista(h.reservas).some(x=>Number(x.cabana)===Number(r.cabana)&&!x.advertencias?.length&&
                        x.fecha_checkin<=d&&(x.tipo_estadia==='full_day'?x.fecha_checkin===d:x.fecha_checkout>d))));
                const retiro=!candidatos.length&&!parcial&&!dudosa&&!otras.length&&coberturaTemporal&&regionLeida&&!r.advertencias?.length;
                return {...registro,...(retiro?{tipo:'retiro',anterior:registro.anterior||r,actual:null}:{}),
                    ...(destino?{destino_posible:structuredClone(destino)}:{}),
                    fuente_vigente:{estado:retiro?'ausencia_verificada':candidatos.length||otras.length?'ambigua':parcial||dudosa?'lectura_incompleta':'no_encontrada',generacion:lectura.estado().generacion,
                        motivo:retiro?(periodo?'Ya no aparece en las hojas revisadas. Se buscó continuidad en el período consultado y los meses contiguos.':
                            'Ya no aparece en el Libro. Se buscó continuidad en las hojas mensuales.'):
                            dudosa?'La celda no pudo interpretarse; no está confirmada como vacía.':
                            parcial?'Falta lectura segura de: '+[...resultados].filter(([,v])=>!v).map(([h])=>h).slice(0,5).join(', ')+'. Se conserva pendiente.':otras.length?
                                'Hay posibles continuidades: '+otras.slice(0,5).map(x=>`${hoja(x)} · CAB ${x.cabana} · ${x.fecha_checkin} → ${x.fecha_checkout}`).join('; ')+
                                '. Compartir titular o documento no acredita la misma estadía. Requiere revisión.':
                                'La cobertura de la cabaña y sus fechas no acredita la ausencia. Requiere revisión.'}};
            }
            const actual=structuredClone(candidatos[0]);
            const calendario=evidenciaCalendario(actual,datosHojas.get(hoja(actual)));
            // Un rótulo de Full Day corregido no supone que recepción retiró
            // una nota. Sólo reemplazar el valor previo si coincide con su copia.
            const anterior=S?.releerNotasFullDay?.(registro.anterior);
            if(anterior&&anterior!==registro.anterior){
                const originales=JSON.stringify(registro.anterior.notas_importantes);
                registro={...registro,anterior,cambios:lista(registro.cambios).map(c=>
                    c.campo==='notas_importantes'&&JSON.stringify(c.antes)===originales?
                        {...c,antes:anterior.notas_importantes}:c)};
            }
            const actualizada=JSON.stringify(actual)!==JSON.stringify(registro.actual);
            let contraste={};
            if(actualizada&&registro.tipo==='nueva'&&registro.ids_detectados?.length&&registro.actual&&
                lista(registro.cambios).some(c=>c.campo==='fecha_checkout')&&
                !Object.hasOwn(registro,'ampliacionComprobada')&&S?.consolidarEstadiasMensuales){
                // La actualización puede encontrar una reserva que cambió de
                // cabaña o titular. Distinguirla de la misma celda releída.
                const [previa]=S.consolidarEstadiasMensuales([registro.actual]);
                if(mismaFichaDeAlta(previa,actual))contraste={mismaFichaReleida:true};
                else{
                    const comparable=releerAltaLocal(previa,actual,S);
                    contraste=mismaFichaDeAlta(comparable,actual)?
                        {mismaFichaReleida:true,soloEleccionManual:true}:
                        {diferenciasAlta:diferenciasDeAlta(comparable,actual)};
                }
            }
            return {...registro,actual,fuente_vigente:{estado:'verificada',generacion:lectura.estado().generacion,
                motivo:hoja(actual)!==hoja(r)||actual.cabana!==r.cabana||actual.fecha_checkin!==r.fecha_checkin||actual.fecha_checkout!==r.fecha_checkout?
                    'Encontré continuidad en otra ubicación del Libro. Revisa el cambio; no es una baja.':undefined,
                actualizada,...contraste,
                calendario},
                cambios:actualizarCambiosDelLibro(registro,actual,calendario)};
        });
        // Dos avisos de la misma ficha y la misma versión son un caso. Se
        // conservan todos sus campos e IDs para retirar sólo los avisos resueltos.
        const grupos=new Map(),salida=[];
        for(const registro of unirAltasDeLectores(registros,actualizados,S)){
            const altaConsolidada=registro.tipo==='nueva'&&registro.actual?.tramos_mensuales?.length;
            if((registro.tipo!=='modificacion'&&!altaConsolidada)||registro.fuente_vigente?.estado!=='verificada'){salida.push(registro);continue;}
            const key=JSON.stringify([registro.tipo,hoja(registro.actual),registro.actual.id]);
            const previo=grupos.get(key);
            if(!previo){const nuevo={...registro,ids_origen:[registro.id]};grupos.set(key,nuevo);salida.push(nuevo);}
            else{
                previo.ids_origen.push(registro.id);
                const campos=new Map(previo.cambios.map(c=>[c.campo,c]));
                for(const c of registro.cambios)if(!campos.has(c.campo))campos.set(c.campo,c);
                previo.cambios=[...campos.values()];
            }
        }
        return salida;
    }
    async function leer(cliente,tabla,columnas,campo,ids,signal,limite,orden='id'){
        let q=cliente.from(tabla).select(columnas).in(campo,ids).order(orden,{ascending:false}).limit(limite);
        if(typeof q.abortSignal==='function')q=q.abortSignal(signal);
        const {data,error}=await q;
        if(error||!Array.isArray(data)||data.length>=limite)throw Error('Contexto incompleto');
        return data;
    }
    // Una sola lectura por tabla para todo el informe. Al vencer el plazo, el
    // informe termina con la limitación explícita; nunca interpreta un error como cero.
    async function cargar(items,cliente,{plazoMs=2200,puedeVerPagos=root.haikuTienePermiso?.('pagos.ver')===true}={}){
        const identificados=items.filter(x=>x.sistema?.reserva_id&&x.sistema?.id);
        const ids=[...new Set(identificados.map(x=>x.sistema.reserva_id))];
        const conFechas=identificados.filter(x=>[...keys(x)].some(k=>fechas.has(k)));
        const estadias=[...new Set(conFechas.map(x=>x.sistema.id))];
        if(!ids.length||!cliente?.from)return {};
        if(ids.length>100)return {historial:{disponible:false},finanzas:{disponible:false}};
        const control=new AbortController(),resultado={};let timer;
        const tarea=(nombre,trabajo)=>Promise.resolve().then(trabajo).then(rows=>{resultado[nombre]={disponible:true,rows};},()=>{resultado[nombre]={disponible:false};});
        const trabajos=[tarea('historial',()=>leer(cliente,'eventos_auditoria','id,reserva_id,estadia_id,entidad_tipo,tipo_evento,creado_en,cambios','reserva_id',ids,control.signal,300,'creado_en'))];
        if(estadias.length&&puedeVerPagos){
            trabajos.push(tarea('cargos',()=>leer(cliente,'vista_estado_cargos','cargo_id,reserva_id,estadia_id,estadia_noche_id,tipo_cargo,estado,monto,monto_ajustado,aplicado_neto,saldo_cargo','estadia_id',estadias,control.signal,500,'cargo_id')));
            trabajos.push(tarea('noches',()=>leer(cliente,'estadia_noches','id,estadia_id,fecha','estadia_id',estadias,control.signal,500)));
        }
        try{await Promise.race([Promise.all(trabajos),new Promise(resolve=>{timer=setTimeout(()=>{control.abort();resolve();},plazoMs);})]);}
        finally{clearTimeout(timer);}
        // Copia cerrada: una respuesta tardía no modifica el informe que ya se mostró.
        return {historial:resultado.historial||{disponible:false},
            finanzas:{disponible:resultado.cargos?.disponible===true&&resultado.noches?.disponible===true,
                cargos:resultado.cargos?.rows||[],noches:resultado.noches?.rows||[]}};
    }
    function construir(item,datos={}){
        const campos=keys(item),s=item.sistema,r=item.actual||item.anterior||{};
        const contexto={version:1,hechos:[],avisos:[],historial:null,finanzas:null};
        if(item.fuente_vigente?.estado==='cancelada'){
            contexto.avisos.push({codigo:'cancelada_en_libro',texto:'El Libro actual la incluye en Cancelaciones, pero hay una reserva compatible vigente en Proyecto H. Falta comprobar si también debe cancelarse allí.'});
            return contexto;
        }
        if(item.fuente_vigente&&item.fuente_vigente.estado!=='verificada')contexto.avisos.push({codigo:'libro_no_verificado',texto:
            item.fuente_vigente.estado==='no_encontrada'?'Esta reserva ya no aparece en su ubicación del Libro actual. Eso no demuestra que esté cancelada.':
            item.fuente_vigente.estado==='ambigua'?'Hay varias coincidencias en el Libro actual. Falta identificar cuál corresponde.':
            'No pude leer esta reserva en el Libro actual. Conservé el pendiente anterior sin darlo por vigente.'});
        if(!s)return contexto;
        const diferentes=lista(item.cambios).filter(c=>!['servicios','notas_importantes','observaciones_libro','pagos_pendientes','noches','operador','estado_confirmacion','estado_operativo'].includes(c.campo)&&
            c.proyecto!=null&&c.antes!=null&&texto(c.proyecto)!==texto(c.antes)&&texto(c.proyecto)!==texto(c.ahora));
        if(diferentes.length)contexto.avisos.push({codigo:'cambio_en_ambas_fuentes',texto:'Proyecto H tiene otro valor, distinto de las dos versiones del Libro. Hay que decidir cuál conservar.'});
        const eventos=lista(datos.historial?.rows).filter(e=>e.reserva_id===s.reserva_id&&(!e.estadia_id||e.estadia_id===s.id));
        const relevantes=eventos.flatMap(e=>lista(e.cambios).filter(c=>[...campos].some(k=>(camposDB[k]||k)===c.campo))
            .map(c=>({campo:c.campo,antes:c.anterior,ahora:c.nuevo,fecha:e.creado_en}))).sort((a,b)=>String(b.fecha).localeCompare(String(a.fecha)));
        if(relevantes.length)contexto.historial=relevantes[0];
        if(s.estado_operativo==='checked_out')contexto.hechos.push('Esta estadía ya terminó.');
        if([...campos].some(k=>fechas.has(k))){
            const calendario=item.fuente_vigente?.estado==='verificada'?item.fuente_vigente.calendario:null;
            const nochesTexto=r.noches_texto_efectivas??r.noches_texto,frase=fraseCalendario(calendario);
            if(calendario)contexto.calendario=calendario;
            if(nochesTexto!=null&&Number(nochesTexto)!==Number(r.noches))contexto.avisos.push({codigo:'noches_contradictorias',texto:
                `El texto dice ${nochesTexto} noche${Number(nochesTexto)===1?'':'s'}. ${frase
                    ?frase+' Se usa la duración de las celdas.'
                    :`Las fechas del Libro abarcan ${r.noches} noche${Number(r.noches)===1?'':'s'}. Falta comprobar la salida.`}`});
            else if(frase)contexto.hechos.push(frase);
            const fin=datos.finanzas;
            const cargos=lista(fin?.cargos).filter(c=>c.estadia_id===s.id&&c.tipo_cargo==='alojamiento'&&c.estado==='activo');
            const noches=new Map(lista(fin?.noches).filter(n=>n.estadia_id===s.id).map(n=>[n.id,n.fecha]));
            const valido=fin?.disponible===true&&cargos.length>0&&cargos.every(c=>dinero(c.monto_ajustado)&&dinero(c.aplicado_neto)&&dinero(c.saldo_cargo));
            if(!valido)contexto.avisos.push({codigo:'cobros_no_comprobados',texto:'No pude comprobar el precio y los pagos aplicados al alojamiento. No se puede asegurar que corregir las fechas conserve el cobro.'});
            else{
                const total=cargos.reduce((n,c)=>n+Number(c.monto_ajustado),0),aplicado=cargos.reduce((n,c)=>n+Number(c.aplicado_neto),0);
                const cambioTipo=campos.has('tipo_estadia');
                const fuera=cargos.filter(c=>cambioTipo||noches.has(c.estadia_noche_id)&&(noches.get(c.estadia_noche_id)<r.fecha_checkin||noches.get(c.estadia_noche_id)>=r.fecha_checkout));
                const retirado=fuera.reduce((n,c)=>n+Number(c.monto_ajustado),0),pagadoRetirado=fuera.reduce((n,c)=>n+Number(c.aplicado_neto),0);
                contexto.finanzas={total,aplicado,retirado,pagadoRetirado};
                contexto.hechos.push(`Alojamiento: ${pesos(total)}. Pagos aplicados: ${pesos(aplicado)}.`);
                if(retirado>0)contexto.avisos.push({codigo:'noche_con_cobro',texto:`La noche que se quitaría tiene ${pesos(retirado)} de cobro${pagadoRetirado>0?` y ${pesos(pagadoRetirado)} de pagos aplicados`:''}.`});
                contexto.hechos.push('Corregir las fechas debe conservar el precio acordado y los pagos, salvo un cambio de monto indicado expresamente.');
            }
            if(/segunda\s+noche/.test(texto(r.texto_original))&&Number(r.noches)===1)
                contexto.avisos.push({codigo:'promocion_segunda_noche',texto:'El texto también menciona «segunda noche». Comprueba si esa promoción explica la diferencia de fechas.'});
        }
        if(campos.has('servicios')){
            const servicios=lista(datos.servicios).filter(x=>x.sistema?.reserva_id===s.reserva_id||x.reserva?.id===r.id);
            const notas=lista(datos.notas).filter(x=>x.reserva?.id===r.id);
            contexto.servicios=servicios.map(x=>({estado:x.estado,razon:x.razon||'',
                concepto:x.lectura?.nombre||x.servicio?.nombre||x.servicio?.concepto||x.concepto||'Servicio',
                tipo:x.servicio?.concepto, texto:x.servicio?.fragmento_original||x.servicio?.texto_original||'',
                fecha:x.estado==='en_sistema'?x.sistema?.fecha_servicio||x.lectura?.fecha:x.lectura?.fecha,
                hora:(x.estado==='en_sistema'?x.sistema?.hora_inicio:null)||x.lectura?.hora||x.servicio?.hora_inicio||x.servicio?.hora||'',
                turnos:x.servicio?.unidad_servicio?.turnos_explicitos?x.servicio.unidad_servicio.turnos_masaje:undefined,
                cantidad:(x.estado==='en_sistema'?x.sistema?.cantidad:null)||x.lectura?.cantidad||x.servicio?.cantidad,
                razones:x.lectura?.razones||[]}));
            contexto.notas=notas.map(x=>({estado:x.estado,texto:x.texto||''}));
        }
        return contexto;
    }
    async function enriquecer(items,cliente,opciones={}){
        const datos=opciones.consultarHistorialYFinanzas===false?{}:await cargar(items,cliente,opciones);
        datos.servicios=opciones.comparacion?.serviciosDetalle;datos.notas=opciones.comparacion?.notasDetalle;
        return items.map(item=>({...item,contexto:construir(item,datos)}));
    }
    function fraseHistorial(h){
        if(!h||!['fecha_ingreso','fecha_salida'].includes(h.campo))return '';
        return `Historial de Proyecto H: ${h.campo==='fecha_ingreso'?'entrada':'salida'} ${fecha(h.antes)} → ${fecha(h.ahora)}.`;
    }
    const api=Object.freeze({actualizarDesdeLibro,cargar,construir,enriquecer,fraseHistorial,mismaFichaDeAlta});
    root.HAIKU_LIBRO_CONTEXTO_V1=api;
    if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
