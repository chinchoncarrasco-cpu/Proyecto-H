/* Haku · Comparación de Informes Cloudbeds y revisión de pagos. */
(function (root) {
    "use strict";

    const doc = root.document;
    const informes = root.HAIKU_CLOUDBEDS_INFORMES_V1;
    if (!doc || !informes) return;
    const modulo = new URL(doc.currentScript.src);
    const workerUrl = new URL("supabase-libro-reserva-worker-v1.js", modulo);
    workerUrl.search = modulo.search;
    const estilosUrl = new URL("../css/haku-cloudbeds-informes-v1.css", modulo);
    estilosUrl.search = modulo.search;

    let estilos;
    function cargarEstilos() {
        estilos ||= root.fetch(estilosUrl).then(async respuesta => {
            if (!respuesta.ok) throw new Error("No pude cargar la vista del informe.");
            const css = await respuesta.text();
            if (typeof root.CSSStyleSheet?.prototype.replaceSync !== "function" ||
                !("adoptedStyleSheets" in root.ShadowRoot.prototype)) return css;
            const hoja = new root.CSSStyleSheet();
            hoja.replaceSync(css);
            return hoja;
        }).catch(error => {
            estilos = null;
            throw error;
        });
        return estilos;
    }

    const listas = Object.freeze({ reservas: "Reservas", transacciones: "Transacciones", cancelaciones: "Cancelaciones", notas: "Notas" });
    const estados = Object.freeze({
        coincide: "Coincide", dato_distinto: "Dato distinto", por_verificar: "Por verificar",
        falta: "Falta", informativo: "Informativo"
    });
    const formato = new Intl.NumberFormat("es-CL");
    const cantidad = (n, singular, plural = singular + "s") => formato.format(n) + " " + (n === 1 ? singular : plural);
    const lista = v => Array.isArray(v) ? v : [];
    const unico = v => [...new Set(v.filter(Boolean))];

    function leerXLSX(buffer) {
        return new Promise((resolve, reject) => {
            const worker = new Worker(workerUrl);
            const timer = setTimeout(() => terminar(null, "El XLSX tardó demasiado."), 30000);
            function terminar(data, error) {
                clearTimeout(timer);
                worker.terminate();
                if (error) reject(new Error(error)); else resolve(data);
            }
            worker.onmessage = ({ data }) => terminar(data?.resultado, data?.ok ? null : data?.error || "No pude leer el XLSX.");
            worker.onerror = () => terminar(null, "No pude iniciar el lector de Excel.");
            worker.postMessage({ id: 1, tipo: "cloudbeds_tablas", buffer }, [buffer]);
        });
    }

    async function leerArchivo(file, tipo) {
        const bytes = await file.arrayBuffer();
        if (tipo === "xlsx") return informes.parsearXLSX(await leerXLSX(bytes), file.name);
        const paginas = await root.HAIKU_CLOUDBEDS_PDF_V1.leerPaginasPDF(bytes);
        return informes.parsearPDF(paginas, file.name);
    }

    async function paginas(consulta, signal, campo = "id") {
        const filas = [];
        for (let inicio = 0; inicio < 10000; inicio += 500) {
            if (signal.aborted) throw new Error("Consulta interrumpida.");
            let q = consulta().order(campo).range(inicio, inicio + 499);
            if (typeof q.abortSignal === "function") q = q.abortSignal(signal);
            const { data, error } = await q;
            if (error || !Array.isArray(data)) throw new Error("Lectura incompleta.");
            filas.push(...data);
            if (data.length < 500) return filas;
        }
        throw new Error("La consulta supera el límite de lectura.");
    }

    async function porIds(cliente, tabla, campos, campo, ids, signal, orden = "id") {
        const todas = [...ids], filas = [];
        for (let i = 0; i < todas.length; i += 100) {
            const lote = todas.slice(i, i + 100);
            filas.push(...await paginas(() => cliente.from(tabla).select(campos).in(campo, lote), signal, orden));
        }
        return filas;
    }

    function agrupar(filas, transformar) {
        const mapa = new Map();
        for (const fila of filas) {
            const id = fila.reserva_id;
            if (!mapa.has(id)) mapa.set(id, []);
            mapa.get(id).push(transformar(fila));
        }
        return mapa;
    }

    const camposEstadia = "id,reserva_id,fecha_ingreso,fecha_salida,estado_estadia,tipo_estadia,checkin_realizado_en,checkout_realizado_en,adultos,ninos,huespedes_total,cabanas(numero)";
    const camposReserva = "id,cloudbeds_id,titular_nombre,estado_reserva,grupo_reserva_id,observaciones";

    function estadiaProyecto(e, r) {
        const reserva = informes.estado(r.estado_reserva), estadia = informes.estado(e.estado_estadia);
        const estado = reserva === "cancelada" || estadia === "cancelada" ? "cancelada" : estadia || reserva;
        return {
            reservaId: r.id, estadiaId: e.id, cloudbedsId: informes.idCloudbeds(r.cloudbeds_id), titular: r.titular_nombre,
            estado, confirmacion: reserva, observaciones: r.observaciones, grupo_reserva_id:r.grupo_reserva_id,
            checkin_realizado_en:e.checkin_realizado_en, checkout_realizado_en:e.checkout_realizado_en,
            adultos:e.adultos, ninos:e.ninos, huespedes_total:e.huespedes_total,
            cabana: Number(e.cabanas?.numero) || null, entrada: e.fecha_ingreso, salida: e.fecha_salida,
            fullDay: ["full_day","fullday"].includes(e.tipo_estadia)
        };
    }

    async function cargarProyecto(filas, cliente, { verReservas, verPagos }, signal) {
        if (!verReservas) return { disponible: false };
        const fechas = unico(filas.flatMap(f => [f.entrada, f.salida])).sort();
        const ids = unico(filas.flatMap(f => [f.id, f.idAlterno]));
        const [porFecha, porIdentificador] = await Promise.all([
            fechas.length ? paginas(() => cliente.from("reserva_estadias").select(`${camposEstadia},reservas(${camposReserva})`)
                .gte("fecha_salida", fechas[0]).lte("fecha_ingreso", fechas.at(-1)), signal) : [],
            porIds(cliente, "reservas", `${camposReserva},reserva_estadias(${camposEstadia})`, "cloudbeds_id", ids, signal)
        ]);
        if (porFecha.some(e => !e.reservas?.id)) throw new Error("Proyecto H devolvió estadías sin reserva visible.");
        const estadias = new Map(porFecha.map(e => [e.id, estadiaProyecto(e, e.reservas)]));
        for (const r of porIdentificador) {
            const deReserva = lista(r.reserva_estadias);
            for (const e of deReserva) estadias.set(e.id, estadiaProyecto(e, r));
            if (!deReserva.length) estadias.set("reserva:" + r.id, estadiaProyecto({}, r));
        }
        const reservas = [...estadias.values()];
        const destinos = informes.destinosProyecto(filas, reservas);
        const compararTotales = filas.some(f => f.resumenReservas) && verPagos;
        const [notas, pagos, servicios, totales] = await Promise.allSettled([
            porIds(cliente, "notas", "id,reserva_id,texto", "reserva_id", destinos.notas, signal),
            verPagos ? porIds(cliente, "pagos", "id,reserva_id,monto,moneda,estado,fecha_pago,tipo_movimiento,medio_pago,folio,codigo_autorizacion,datos_origen",
                "reserva_id", destinos.pagos, signal) : Promise.reject(new Error("Sin permiso para leer pagos.")),
            verPagos ? porIds(cliente, "servicios", "id,reserva_id,estadia_id,fecha_servicio,total,estado_servicio,catalogo_servicios(nombre)",
                "reserva_id", destinos.servicios, signal) : [],
            compararTotales ? porIds(cliente,"vista_saldos_alojamiento_reserva","reserva_id,total_alojamiento,pagado_alojamiento,saldo_alojamiento",
                "reserva_id",unico(reservas.map(r=>r.reservaId)),signal,"reserva_id") : []
        ]);
        return {
            disponible: true, reservas, totales:new Map((totales.value || []).map(t=>[t.reserva_id,t])),
            notasDisponibles: notas.status === "fulfilled", notas: agrupar(notas.value || [], n => n.texto),
            pagosDisponibles: pagos.status === "fulfilled", pagos: agrupar(pagos.value || [], p => p),
            servicios: agrupar((servicios.value || []).filter(s => !/cancelad|anulad|no_show/i.test(s.estado_servicio)), s => ({
                estadiaId: s.estadia_id, concepto: s.catalogo_servicios?.nombre, fecha: s.fecha_servicio,
                monto: s.total == null ? null : Number(s.total)
            }))
        };
    }

    function mesesDe(filas) {
        const fechas = filas.flatMap(f => [f.entrada, f.salida, f.registradoEn, f.servicioEn, f.canceladaEn, f.comprobante?.fecha]);
        const meses = root.HAIKU_LIBRO_SEMANTICA?.meses || [];
        return new Set(unico(fechas).map(s => meses[Number(s.slice(5, 7)) - 1] + s.slice(2, 4)));
    }

    async function cargarLibro(filas, libro, finanzas) {
        if (!libro?.crearLectura) return { hojas: [] };
        const lectura = await libro.crearLectura();
        const meses = mesesDe(filas);
        const seleccion = lectura.listarHojas().filter(h => meses.has(informes.normalizar(h).replace(/\s/g, "")));
        if (!seleccion.length) return { hojas: [] };
        const hojas = (await lectura.consultarHojas(seleccion)).filter(Boolean);
        for (let ronda = 0; ronda < 2; ronda++) {
            const relevantes = hojas.flatMap(h => lista(h.reservas)).filter(r => filas.some(f =>
                f.entrada && f.salida && [f.cabana,...lista(f.cabanas)].map(Number).includes(Number(r.cabana)) &&
                r.fecha_checkin <= f.salida && r.fecha_checkout >= f.entrada &&
                root.HAIKU_LIBRO_SEMANTICA?.mismaPersona?.(r.titular,f.titular)));
            const vecinas = root.HAIKU_LIBRO_SEMANTICA?.hojasContiguasParaReservas?.(relevantes, lectura.listarHojas()) || [];
            const nuevas = vecinas.filter(nombre => !hojas.some(h => h.hoja === nombre));
            if (!nuevas.length) break;
            try { hojas.push(...(await lectura.consultarHojas(nuevas)).filter(Boolean)); }
            catch (_) { break; } // La continuidad queda por revisar, conservando el tramo ya leído.
        }
        return { hojas, finanzas, estado: lectura.estado?.() };
    }

    function permisos() {
        return { verReservas: root.haikuTienePermiso?.("reservas.ver") === true, verPagos: root.haikuTienePermiso?.("pagos.ver") === true };
    }

    async function usuario(cliente) {
        const { data, error } = await cliente.auth.getSession();
        if (error || !data?.session?.user?.id) throw new Error("Inicia sesión en Proyecto H para comparar.");
        return data.session.user.id;
    }

    // Referencias de esta pestaña para las altas del Libro. No conservar las
    // filas, nombres, identificadores del informe ni el contenido de las celdas.
    const cotejos = new Map();
    const diaChile = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Santiago"});
    const pdfDeHoy = (emitido, ahora) => Number.isFinite(emitido) && emitido <= ahora &&
        diaChile.format(emitido) === diaChile.format(ahora);
    let alcance, revision = 0, secuencia = 0, sesion = 0;
    // La sesión conserva la última lectura local para poder revalidarla. La
    // vista del informe puede cerrarse o desmontarse sin perder el lote.
    // No retener el archivo, el panel, las fichas de H ni el modelo de la vista.
    const recarga=root.HAIKU_CLOUDBEDS_SESION_V1;
    let pdfActivo, publicacion, cuentaSesion=0, enCurso, restauracion;
    function conservarLectura(cliente,ref){
        if(!recarga)return;
        if(!ref||!autorizada(ref.autor))return recarga.limpiar();
        return recarga.guardar(cliente,ref,()=>ref===pdfActivo&&autorizada(ref.autor)&&ref.pagos===permisos().verPagos);
    }
    // El resumen de la cuenta nunca se convierte en un documento local.
    // Recuperar solamente lo adjuntado en esta sesión, sin destinos ni
    // selecciones. Las opciones se calculan después, con el Libro y H actuales.
    async function recuperarLectura(cliente){
        const autor=root.haikuSesion?.auth?.id;
        if(!recarga||pdfActivo||!cliente||!autorizada(autor))return;
        if(restauracion)return restauracion;
        const inicio=cuentaSesion,pagos=permisos().verPagos;
        restauracion=recarga.recuperar(cliente,autor,pagos).then(ref=>{
            if(!ref||inicio!==cuentaSesion||pdfActivo||!autorizada(autor)||pagos!==permisos().verPagos)return;
            if(cuentaVigente()?.hasta>ref.emision)return recarga.limpiar();
            if(pdfVigente(ref.documentos[0].filas,Date.now())===ref.emision)pdfActivo=ref;
        });
        return restauracion;
    }
    function olvidarPDF(){
        cuentaSesion++;
        restauracion=undefined;
        recarga?.limpiar();
        publicacion?.terminar();
        publicacion=undefined;
        pdfActivo=enCurso=cuentaPDF=consultaCuenta=undefined;
        descartarCotejos();
    }
    function descartarCotejos() {
        sesion++;
        if (cotejos.size) revision++;
        cotejos.clear();
        alcance = null;
    }
    root.addEventListener?.("haiku:memoria-fin-sesion", olvidarPDF);
    root.addEventListener?.("haiku:libro-cambio", descartarCotejos);
    root.addEventListener?.("haiku:libro-vista-actualizada",e=>{
        if(e.detail?.cargado===false)olvidarPDF();
    });

    function vigenteCotejo(autor, fuente) {
        const actual = root.HAIKU_LIBRO_RESERVA_V1?.estado?.();
        return autor && autor === root.haikuSesion?.auth?.id && root.haikuSesion.usuario?.activo === true &&
            permisos().verReservas && fuente?.cargado && fuente.version && actual?.cargado &&
            fuente.version === actual.version && Number.isInteger(fuente.generacion) && fuente.generacion === actual.generacion;
    }
    // Discriminador local adicional a la versión, coordenadas y estadía.
    function marca(texto) {
        let n = 2166136261;
        for (const c of String(texto)) n = Math.imul(n ^ c.codePointAt(0), 16777619);
        return n;
    }
    const celda = origen => origen?.hoja && origen.celda ? origen.hoja + "!" + origen.celda : null;
    function claveCotejo(r) {
        const id = celda(r?.coordenadas_origen);
        if (!id || r.id && r.id !== id || !r.titular || !r.cabana || !r.fecha_checkin || !r.fecha_checkout ||
            !r.geometria_inequivoca || r.continuidad_mensual_por_revisar || r.ocupacion_contradictoria ||
            r.reparto_grupo?.conflicto || ["full_day", "fullday"].includes(r.tipo_estadia) ||
            ["cancelada", "no_show"].includes(informes.estado(r.estado_operativo))) return null;
        return JSON.stringify([id, r.cabana, r.fecha_checkin, r.fecha_checkout,
            root.HAIKU_LIBRO_SEMANTICA.totalPersonas(r), marca(informes.normalizar(r.titular)),
            informes.estado(r.estado_confirmacion), informes.estado(r.estado_operativo),
            r.huespedes_grupo, r.reparto_grupo?.clave && marca(r.reparto_grupo.clave), r.fecha_ingreso_libro]);
    }
    function consultar(reservaLibro) {
        if (!alcance) return null;
        if (!vigenteCotejo(alcance.autor, alcance)) {
            descartarCotejos();
            return null;
        }
        const actual = cotejos.get(claveCotejo(reservaLibro))?.resultado;
        if (actual?.pdf && !pdfDeHoy(actual.leido, Date.now())) return null;
        return actual || null;
    }
    const horaChile=new Intl.DateTimeFormat("es-CL",{timeZone:"America/Santiago",hour:"2-digit",minute:"2-digit",hourCycle:"h23"});
    function fuentePDF(comparacionesGuardadas=false){
        const ref=pdfActivo,cuenta=cuentaVigente();
        const ms=ref?.vetos&&vigenteCotejo(ref.autor,ref.fuente)?ref.emision:
            alcance&&vigenteCotejo(alcance.autor,alcance)?alcance.ultimaEmision:null;
        if(cuenta&&(!ms||cuenta.hasta>ms))return "Libro · PDF de tu cuenta · "+horaChile.format(cuenta.hasta)+" · Solo lectura";
        if(ms&&pdfDeHoy(ms,Date.now()))
            return "Libro + PDF de hoy · "+horaChile.format(ms)+(pdfActivo?.soloLocal?" · Solo en este equipo":"");
        if(ref&&pdfDeHoy(ref.emision,Date.now())&&ref.autor===root.haikuSesion?.auth?.id)
            return "PDF sin verificar · Vuelve a comprobar";
        return comparacionesGuardadas?"Libro · Comparaciones guardadas. Adjunta el PDF para verificar cambios de estado.":
            "Libro · Sin PDF vigente en esta pestaña";
    }
    function pdfVigente(filas,ahora){
        const ms=filas[0]?.pdfCanal?.emitido;
        return pdfDeHoy(ms,ahora)&&filas.every(f=>f.soloLectura&&f.resumenReservas&&
            f.pdfCanal?.emitido===ms&&f.origenes?.length===2)?ms:null;
    }
    // Al adjuntar dos versiones juntas, distinguirlas de dos listados
    // complementarios. Solo la última edición se coteja con el Libro y H.
    function parDeInformes(documentos, ahora) {
        if(documentos.length!==2)return null;
        const [a,b]=documentos.map(doc=>({doc,ms:pdfVigente(lista(doc.filas),ahora)})).sort((a,b)=>a.ms-b.ms);
        if(!a.ms||!b.ms||a.ms===b.ms||a.doc.filas.length!==b.doc.filas.length)return null;
        const ids=new Set(a.doc.filas.map(f=>f.id));
        if(ids.size!==a.doc.filas.length||!b.doc.filas.every(f=>f.id&&ids.delete(f.id)))return null;
        return {anterior:a.doc,actual:b.doc,desde:a.ms};
    }
    function compararEdiciones(modelo,emision,par,acceso) {
        if(!acceso.verReservas||!emision)return;
        const previa=pdfActivo?.autor===modelo.autor&&pdfActivo;
        const actual=modelo.documentos[0].filas;
        if(par)return {desde:par.desde,cambios:informes.cambiosEntrePDF(par.anterior.filas,actual,acceso.verPagos)};
        if(!previa||previa.documentos.length!==1||!pdfDeHoy(pdfActivo.emision,emision))return;
        const antes=previa.documentos[0].filas;
        if(pdfActivo.emision===emision){
            // Un reenvío idéntico conserva el resumen sin sumar los pagos otra vez.
            const igual=antes.length===actual.length&&antes.every((f,i)=>f.id===actual[i].id&&
                f.estado===actual[i].estado&&f.pagado===actual[i].pagado&&f.saldo===actual[i].saldo&&
                f.total===actual[i].total&&f.titular===actual[i].titular&&f.entrada===actual[i].entrada&&
                f.salida===actual[i].salida&&f.cabanas.join()===actual[i].cabanas.join()&&
                f.personas===actual[i].personas&&f.pdfCanal?.registro===actual[i].pdfCanal?.registro&&
                f.fullDay===actual[i].fullDay&&f.cantidadCabanas===actual[i].cantidadCabanas);
            if(igual&&pdfActivo.pagos===acceso.verPagos)return pdfActivo.comparacion;
            return;
        }
        return {desde:pdfActivo.emision,cambios:informes.cambiosEntrePDF(antes,actual,pdfActivo.pagos&&acceso.verPagos)};
    }
    // Solo el adjunto explícito alimenta esta memoria. El sondeo del Libro
    // pide los cambios de la cuenta, sin volver a enviar el documento.
    let cuentaPDF, consultaCuenta;
    function autorizada(autor){
        return autor&&root.haikuSesion?.auth?.id===autor&&root.haikuSesion.usuario?.activo===true&&
            permisos().verReservas&&root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1?.permisoMemoria?.()===true;
    }
    function cuentaVigente(){
        return cuentaPDF&&autorizada(cuentaPDF.autor)&&pdfDeHoy(cuentaPDF.hasta,Date.now())?cuentaPDF:null;
    }
    async function huellaPDF(autor,...datos){
        const bytes=new root.TextEncoder().encode(JSON.stringify(["edicion-pdf-v1",autor,...datos]));
        const hash=await root.crypto.subtle.digest("SHA-256",bytes);
        return Array.from(new Uint8Array(hash),n=>n.toString(16).padStart(2,"0")).join("");
    }
    const huellaTitular=(autor,nombre)=>huellaPDF(autor,"titular",informes.normalizar(nombre).replace(/[^a-z0-9]+/g,""));
    async function edicionCuenta(autor,doc,pagos){
        const emitido=pdfVigente(doc.filas,Date.now()), porId=new Map();
        if(!emitido||doc.filas.length>500)return null;
        for(const [indice,f] of doc.filas.entries()){
            const id=informes.idCloudbeds(f.id);
            if(!id)continue;
            const segura=!porId.has(id)&&f.titular&&f.pdfCanal.registro&&f.entrada&&f.salida&&f.estado&&
                !f.repetida&&!f.conflicto&&!f.identidadCompartida&&f.cabanas?.length===f.cantidadCabanas&&
                f.cabanas.length&&f.cabanas.every(n=>Number.isInteger(n)&&n>=1&&n<=11)&&new Set(f.cabanas).size===f.cabanas.length;
            porId.set(id,segura?{f,id,indice}:null);
        }
        const indices=new Map(),filas=await Promise.all([...porId.values()].filter(Boolean).map(async({f,id,indice})=>{
            const [clave,huella]=await Promise.all([huellaPDF(autor,"reserva",id,f.pdfCanal.registro,f.salida),
                huellaTitular(autor,f.titular)]);
            const conPago=pagos&&[f.total,f.pagado,f.saldo].every(n=>Number.isSafeInteger(n)&&n>=0&&n<=999999999999)&&
                f.total===f.pagado+f.saldo;
            indices.set(clave,indice);
            return {clave,huella,entrada:f.entrada,cabanas:[...f.cabanas].sort((a,b)=>a-b),estado:f.estado,
                ...(conPago?{total:f.total,pagado:f.pagado}:{})};
        }));
        return filas.length?{datos:{emitido,filas},indices}:null;
    }
    // Resolver los nombres en el Libro del propio equipo solo si coinciden
    // la huella, la fecha y todas las cabañas. No enviar datos personales.
    async function nombresCuenta(autor,cambios){
        if(!cambios.length)return;
        const libro=await cargarLibro(cambios,root.HAIKU_LIBRO_RESERVA_V1,false);
        if(!vigenteCotejo(autor,libro.estado))return;
        const reservas=libro.hojas.flatMap(h=>lista(h.reservas));
        await Promise.all(cambios.map(async c=>{
            const candidatas=c.cabanas.map(n=>reservas.filter(r=>r.cabana===n&&r.fecha_checkin===c.entrada&&r.titular));
            if(!candidatas.every(rs=>rs.length===1))return;
            const firmas=await Promise.all(candidatas.map(([r])=>huellaTitular(autor,r.titular)));
            if(firmas.every(h=>h===c.huella))c.titular=candidatas[0][0].titular;
        }));
    }
    async function sincronizarEdiciones(cliente,autor,docs,ref){
        if(!autorizada(autor)||!cliente?.rpc||!root.crypto?.subtle||!root.TextEncoder)return false;
        const inicio=cuentaSesion,pagos=permisos().verPagos,control=new AbortController();
        const vigente=()=>inicio===cuentaSesion&&autorizada(autor)&&pagos===permisos().verPagos&&
            (!ref||publicacion?.candidato===ref)&&!control.signal.aborted;
        let timer;
        try{
            const ediciones=await Promise.all(docs.map(doc=>edicionCuenta(autor,doc,pagos)));
            if(!vigente()||ediciones.some(x=>!x))return false;
            let solicitud=cliente.rpc("haiku_libro_novedades_pdf_v1",{p_cuenta:autor,p_ediciones:ediciones.map(e=>e.datos)});
            if(solicitud.abortSignal)solicitud=solicitud.abortSignal(control.signal);
            const {data,error}=await Promise.race([solicitud,new Promise(resolve=>{
                timer=setTimeout(()=>{control.abort();resolve({error:true});},docs.length?5000:2200);
            })]);
            clearTimeout(timer);
            if(!vigente()||error||!Array.isArray(data?.cambios))return false;
            if(!data.hasta)return !docs.length&&!cuentaVigente();
            if(!pdfDeHoy(data.hasta,Date.now())||data.desde!=null&&(!pdfDeHoy(data.desde,data.hasta)||data.desde>=data.hasta)||
                cuentaVigente()?.hasta>data.hasta)return false;
            const actual=ediciones.at(-1);
            // Si la primera edición se leyó en otro PC, vincular cada cambio
            // al PDF recién cargado aquí. Ninguna huella remota es un destino.
            if(actual&&ref&&data.desde&&actual.datos.emitido===data.hasta&&
                (!ref.comparacion||ref.comparacion.desde<data.desde)){
                const cambios=[];
                for(const c of data.cambios){
                    const f=actual.datos.filas.find(x=>x.clave===c.clave);
                    if(!f||f.huella!==c.huella||c.estado!==f.estado||c.entrada!==f.entrada||c.cabanas.join()!==f.cabanas.join())continue;
                    const pago=pagos&&c.pago>0&&c.pago<=f.pagado&&c.saldo===f.total-f.pagado;
                    if(c.estadoAnterior!==f.estado||pago)cambios.push({indice:actual.indices.get(c.clave),
                        estadoAnterior:c.estadoAnterior,...(pago?{pago:c.pago}:{})});
                }
                ref.comparacion={desde:data.desde,cambios};
            }
            const anterior=cuentaVigente();
            const cambios=data.cambios.map(c=>({...c}));
            if(anterior?.hasta===data.hasta&&anterior.desde===data.desde&&anterior.version===root.HAIKU_LIBRO_RESERVA_V1?.estado?.()?.version){
                for(const c of cambios)c.titular=anterior.cambios.find(x=>x.clave===c.clave&&x.huella===c.huella)?.titular;
            }else{
                try{await nombresCuenta(autor,cambios);}catch(_){/* Mostrar solo cabañas y fechas. */}
            }
            if(!vigente()||cuentaVigente()?.hasta>data.hasta)return false;
            cuentaPDF={autor,desde:data.desde,hasta:data.hasta,cambios,version:root.HAIKU_LIBRO_RESERVA_V1?.estado?.()?.version};
            if(alcance?.ultimaEmision&&alcance.ultimaEmision<data.hasta)descartarCotejos();
            return true;
        }catch(_){return false;}
        finally{clearTimeout(timer);}
    }
    function novedadesCuenta(cuenta,acceso){
        if(!cuenta?.desde)return null;
        const cambios=[];
        for(const c of cuenta.cambios){
            const pago=acceso.verPagos&&c.pago>0;
            if(c.estadoAnterior!==c.estado||pago)cambios.push({titular:c.titular,entrada:c.entrada,cabanas:[...c.cabanas],
                estadoAnterior:c.estadoAnterior,estado:c.estado,...(pago?{pago:c.pago,saldo:c.saldo}:{})});
        }
        return {desde:cuenta.desde,hasta:cuenta.hasta,cambios,remoto:true};
    }

    // El resumen del PDF es de lectura. Solo un adjunto de esta sesión
    // puede proponer cambios de estado al lote de incorporación.
    const motivosPDF=new WeakMap(), enEnvio=new WeakSet();
    function prepararOpciones(ref,modelo,libro,proyecto){
        const previas=vigenteCotejo(ref.autor,ref.fuente)?ref.opciones:null;
        ref.opciones=new Map();
        ref.fuente=libro?.estado;
        ref.vetos=ref.cruces=null;
        ref.gruposNuevos=new Map();
        if(!vigenteCotejo(ref.autor,ref.fuente)||!proyecto?.disponible)return;
        // Un ID que apunta a otra ficha sigue siendo un veto aunque el
        // comparador no haya podido atribuir la fila a esa ficha.
        const ids=new Set(modelo.filas.filter(f=>f.estado!=="cancelada"||f.identidadEnConflicto||
            f.conflicto||f.repetida||f.identidadCompartida).map(f=>f.id));
        ref.vetos=new Set(proyecto.reservas.filter(r=>r.cloudbedsId&&ids.has(r.cloudbedsId)).map(r=>r.reservaId));
        // El veto de cancelaciones también debe sobrevivir al cierre del
        // informe. Solo requiere estos datos, sin el detalle de cada ficha.
        ref.cruces=modelo.filas.map(f=>({cabana:f.cabana,cabanas:f.cabanas,titular:f.titular,
            entrada:f.entrada,salida:f.salida,reservaId:f.destino?.reservaId,estadiaId:f.destino?.estadiaId,
            cancelada:f.estado==="cancelada"&&!f.conflicto&&!f.repetida&&!f.identidadCompartida&&
                !f.identidadEnConflicto&&!!f.pdfCanal?.registro&&!f.multiple}));
        // Una sola fila de la edición local debe cubrir todas las cabañas.
        // El cotejo por celda valida también el registro del titular, incluso
        // cuando el informe repite el último apellido del grupo.
        for(const f of modelo.filas){
            if(!f.altasGrupo||!f.multiple||!f.id||f.identidadEnConflicto||f.identidadCompartida||f.conflicto||f.repetida||
                f.libro?.estado!=="informativo"||f.libro.origenesGrupo?.length!==f.cantidadCabanas||
                f.cabanas.length!==f.cantidadCabanas||new Set(f.cabanas).size!==f.cantidadCabanas||
                modelo.filas.some(otra=>otra!==f&&otra.id===f.id)||
                proyecto.reservas.some(r=>r.cloudbedsId===f.id||f.cabanas.includes(r.cabana)&&r.estado!=="cancelada"&&
                    r.entrada<f.salida&&(r.entrada===f.entrada||r.salida>f.entrada)))continue;
            ref.gruposNuevos.set(f.id,{cabanas:[...f.cabanas],personas:f.personas});
        }
        if(!ref.comparacion)return;
        for(const {indice,estadoAnterior} of ref.comparacion.cambios){
            const fila=modelo.documentos[0].filas[indice];
            if(!fila||fila.estado===estadoAnterior||ref.aplicadas?.has(indice))continue;
            const opcion=informes.propuestaEstadoPDF({fila,anterior:estadoAnterior,actual:fila.estado,
                proyecto,libro,comparacion:modelo.filas});
            if(!opcion)continue;
            if(opcion.destino){
                opcion.anterior=estadoAnterior;
                Object.freeze(opcion.destino.cabanas);
                Object.freeze(opcion.destino.reservas);
                Object.freeze(opcion.destino);
            }
            // Un sondeo sin cambios no invalida una selección ya abierta.
            const previa=previas?.get(indice);
            ref.opciones.set(indice,previa&&JSON.stringify(previa)===JSON.stringify(opcion)?
                previa:Object.freeze(opcion));
        }
    }
    // Es solo un veto adicional. El Libro y el servidor siguen siendo
    // responsables de acreditar la cancelación y de autorizarla.
    function permiteCancelacion(destino){
        if(publicacion)return false;
        const ref=pdfActivo,cuenta=cuentaVigente();
        if(!ref||!pdfDeHoy(ref.emision,Date.now()))return !cuenta;
        const cabana=Number(destino?.cabanas?.numero);
        if(!ref.cruces||!ref.vetos||!vigenteCotejo(ref.autor,ref.fuente)||cuenta?.hasta>ref.emision||
            !destino?.reserva_id||!destino.id||!cabana||!destino.fecha_ingreso||ref.vetos.has(destino.reserva_id))return false;
        return !ref.cruces.some(f=>{
            const mismaFicha=f.reservaId===destino.reserva_id||f.estadiaId===destino.id;
            const mismaEntrada=f.entrada===destino.fecha_ingreso;
            const mismaCabana=f.cabana===cabana||lista(f.cabanas).includes(cabana);
            const mismoTitular=root.HAIKU_LIBRO_SEMANTICA?.mismaPersona?.(f.titular,destino.reservas?.titular_nombre);
            if(!mismaFicha&&!(mismaEntrada&&(mismaCabana||mismoTitular)))return false;
            return !f.cancelada||!mismaCabana||!mismaEntrada||!mismoTitular||
                f.salida!==destino.fecha_salida||f.reservaId&&f.reservaId!==destino.reserva_id;
        });
    }
    const editable=()=>root.haikuTienePermiso?.("reservas.editar")===true&&
        typeof root.HAIKU_ASISTENTE_OPERACIONES_SUPABASE_V1?.preparar==="function";
    function vigenteAccion(ref){
        return Boolean(!publicacion&&ref&&ref===pdfActivo&&vigenteCotejo(ref.autor,ref.fuente)&&
            pdfDeHoy(ref.emision,Date.now())&&ref.pagos===permisos().verPagos&&
            !(cuentaVigente()?.hasta>ref.emision)&&editable());
    }
    function estadosParaLote(){
        const ref=pdfActivo;
        if(!vigenteAccion(ref)||!ref.opciones)return [];
        return [...ref.opciones.values()].filter(o=>o.destino&&!enEnvio.has(o));
    }
    // La memoria de cuenta, las coincidencias individuales y los grupos
    // incompletos no autorizan una reserva multicabaña.
    function verificarGrupoNuevo(reservas){
        const ref=pdfActivo,primera=reservas?.[0],clave=primera?.reparto_grupo?.clave;
        if(!ref?.gruposNuevos?.size||publicacion||enCurso||!autorizada(ref.autor)||
            root.haikuTienePermiso?.("reservas.crear")!==true||!vigenteCotejo(ref.autor,ref.fuente)||
            ref.pagos!==permisos().verPagos||!pdfDeHoy(ref.emision,Date.now())||
            alcance?.ultimaEmision!==ref.emision||cuentaVigente()?.hasta>ref.emision||
            !Array.isArray(reservas)||reservas.length<2||!clave||primera.fecha_checkin<diaChile.format(Date.now()))return false;
        const id=consultar(primera)?.idReserva,grupo=ref.gruposNuevos.get(id);
        if(!grupo||grupo.cabanas.length!==reservas.length)return false;
        const pendientes=new Set(grupo.cabanas);
        let suma=0;
        for(const r of reservas){
            const g=r?.reparto_grupo,total=r&&root.HAIKU_LIBRO_SEMANTICA.totalPersonas(r);
            if(!g||g.clave!==clave||g.implicito||g.conflicto||!pendientes.delete(r.cabana)||
                !Array.isArray(g.cabanas)||g.cabanas.length!==reservas.length||!grupo.cabanas.every(c=>g.cabanas.includes(c))||
                r.tipo_estadia!=="alojamiento"||r.estado_operativo!=="sin_checkin"||
                r.huespedes_grupo!==grupo.personas||!Number.isSafeInteger(total)||total<=0)return false;
            const prueba=consultar(r);
            if(!prueba?.pdf||prueba.estado!=="coincide"||prueba.idReserva!==id||prueba.leido!==ref.emision)return false;
            suma+=total;
        }
        return suma===grupo.personas;
    }
    async function prepararEstadosLote(propuestas){
        const cliente=root.haikuSupabase,ref=pdfActivo;
        const disponibles=new Set(estadosParaLote()), seleccion=[...lista(propuestas)];
        if(!cliente||!seleccion.length||seleccion.some(p=>!disponibles.has(p))||
            new Set(seleccion.map(p=>p.destino.id)).size!==seleccion.length||
            new Set(seleccion.map(p=>p.destino.reserva_id)).size!==seleccion.length)
            throw Error("La selección de estados cambió o contiene duplicados. Vuelve a comprobar.");
        const indices=new Map([...ref.opciones].map(([indice,opcion])=>[opcion,indice]));
        const documentos=ref.documentos;
        const usadas=new Set(),guardadas=new Set();
        const vigente=()=>cliente===root.haikuSupabase&&vigenteAccion(ref)&&seleccion.every(o=>
            guardadas.has(o)||ref.opciones.get(indices.get(o))===o);
        function comprobar(){
            if(!vigente())throw Error("Cambió el informe, el Libro o la sesión. Vuelve a comprobar.");
        }
        if(autorizada(ref.autor)&&cliente.rpc&&!await sincronizarEdiciones(cliente,ref.autor,[]))
            throw Error("No pude comprobar el último PDF de tu cuenta. Vuelve a intentarlo.");
        comprobar();
        // Una sola relectura del informe y sus fuentes para toda la selección.
        const actual=await analizar([],cliente,null,documentos,false,true);
        comprobar();
        if(actual.autor!==ref.autor||!vigenteCotejo(ref.autor,actual.fuenteLibro)||!actual.proyectoDisponible||
            pdfVigente(actual.filas,Date.now())!==ref.emision||actual.errores.length)
            throw Error("No pude comprobar las reservas. Vuelve a revisar el informe.");
        prepararOpciones(ref,actual,actual.libroParaCotejo,actual.proyectoParaCotejo);
        comprobar();
        async function verificarFicha(opcion){
            comprobar();
            const fila=documentos[0].filas[indices.get(opcion)];
            const preparada=await root.HAIKU_ASISTENTE_OPERACIONES_SUPABASE_V1.preparar(
                {accion:"estadoReserva",estado:opcion.estado,desdeNovedadPDF:true,personasPDF:fila.personas},
                async()=>[opcion.destino]);
            comprobar();
            if(!preparada?.guardar)throw Error(preparada?.detalle||"Revisa la ficha de la reserva.");
            return preparada;
        }
        const detalle=p=>partes(p.identidad,p.filas?.[0]?.[1],p.detalle);
        const iniciales=await Promise.all(seleccion.map(async o=>detalle(await verificarFicha(o))));
        comprobar();
        return {vigente,async guardar(indice){
            comprobar();
            const opcion=Number.isInteger(indice)&&seleccion[indice];
            if(!opcion||usadas.has(opcion)||enEnvio.has(opcion))
                throw Error("Vuelve a comprobar el estado de esta reserva.");
            usadas.add(opcion);
            enEnvio.add(opcion);
            try{
                if(await usuario(cliente)!==ref.autor)throw Error("Cambió la sesión. Vuelve a comprobar.");
                const final=await verificarFicha(opcion);
                comprobar();
                if(detalle(final)!==iniciales[indice])throw Error("El cambio ya no es el mismo. Vuelve a comprobar.");
                const mensaje=await final.guardar();
                guardadas.add(opcion);
                (ref.aplicadas??=new Set()).add(indices.get(opcion));
                ref.opciones.delete(indices.get(opcion));
                if(ref===pdfActivo)await conservarLectura(cliente,ref);
                return mensaje;
            }finally{enEnvio.delete(opcion);}
        }};
    }

    // Los importes y el contenido de la memoria remota son informativos.
    function motivoDelLote(ref,indice,incluidoEnLote,motivoEstado){
        const opcion=ref.opciones?.get(indice);
        if(ref.aplicadas?.has(indice))return "Estado registrado en Proyecto H.";
        if(!vigenteCotejo(ref.autor,ref.fuente)||!ref.vetos)
            return "Falta comprobar el Libro y Proyecto H. Vuelve a comprobar.";
        if(opcion?.motivo)return opcion.motivo;
        if(!opcion?.destino||typeof incluidoEnLote!=="function")return;
        if(root.haikuTienePermiso?.("reservas.editar")!==true)return "Tu cuenta necesita permiso para editar reservas.";
        if(!editable())return "No se cargó la función de cambio de estado. Recarga Proyecto H.";
        if(!vigenteAccion(ref))return "El informe o la sesión cambiaron. Vuelve a comprobar.";
        if(incluidoEnLote(opcion))return "Incluido en «Incorporar»";
        if(typeof motivoEstado==="function")
            return motivoEstado(opcion)||"La lista cambió. Vuelve a comprobar el lote.";
    }
    function novedadesPDF(incluidoEnLote,motivoEstado) {
        const ref=pdfActivo,acceso=permisos();
        const cuenta=cuentaVigente();
        if(cuenta&&(!ref||!ref.comparacion||ref.emision<cuenta.hasta)&&!(ref?.emision>cuenta.hasta))
            return novedadesCuenta(cuenta,acceso);
        if(!ref||!ref.comparacion||!acceso.verReservas||ref.autor!==root.haikuSesion?.auth?.id||
            root.haikuSesion?.usuario?.activo!==true||!pdfDeHoy(ref.emision,Date.now()))return null;
        const cambios=[];
        for(const {indice,estadoAnterior,pago} of ref.comparacion.cambios){
            const f=ref.documentos[0].filas[indice];
            const conPago=ref.pagos&&acceso.verPagos&&pago>0;
            if(!conPago&&estadoAnterior===f.estado)continue;
            const dato={titular:f.titular,cabanas:[...f.cabanas].sort((a,b)=>a-b),entrada:f.entrada,
                estadoAnterior,estado:f.estado,...(conPago?{pago,saldo:f.saldo}:{})};
            const motivo=estadoAnterior!==f.estado&&motivoDelLote(ref,indice,incluidoEnLote,motivoEstado);
            if(motivo)motivosPDF.set(dato,motivo);
            cambios.push(dato);
        }
        return {desde:ref.comparacion.desde,hasta:ref.emision,cambios};
    }
    async function revalidarPDF(cliente){
        // Esperar también un reenvío que haya sustituido al primero durante
        // la consulta. La vista no debe leer una comparación a medio publicar.
        while(publicacion)await publicacion.lista;
        await revalidarAbierto(cliente);
        while(publicacion)await publicacion.lista;
    }
    async function revalidarAbierto(cliente){
        const autor=root.haikuSesion?.auth?.id;
        if(!pdfActivo&&recarga)await recuperarLectura(cliente);
        if(pdfActivo&&(pdfActivo.autor!==autor||!pdfDeHoy(pdfActivo.emision,Date.now())||
            !permisos().verReservas||root.haikuSesion?.usuario?.activo!==true))olvidarPDF();
        if(autorizada(autor)){
            if(!consultaCuenta||consultaCuenta.autor!==autor){
                const lectura=sincronizarEdiciones(cliente,autor,[]);
                consultaCuenta={autor,lectura};
                lectura.finally(()=>{if(consultaCuenta?.lectura===lectura)consultaCuenta=null;});
            }
            await consultaCuenta.lectura;
        }
        if(cuentaVigente()?.hasta>pdfActivo?.emision)recarga?.limpiar();
        if(publicacion||cuentaVigente()?.hasta>pdfActivo?.emision)return;
        const ref=pdfActivo;
        if(!cliente||!ref||!pdfDeHoy(ref.emision,Date.now()))return;
        const actual=root.HAIKU_LIBRO_RESERVA_V1?.estado?.();
        // Una ficha que no se pudo identificar en la lectura anterior puede
        // estar completa ahora. No convertir una lista vacía en un veto permanente.
        const revisarEstados=ref.comparacion?.cambios.some(({indice,estadoAnterior})=>
            !ref.aplicadas?.has(indice)&&ref.documentos[0].filas[indice]?.estado!==estadoAnterior);
        if(!vigenteCotejo(ref.autor,actual)||ref.pagos!==permisos().verPagos||
            alcance?.ultimaEmision===ref.emision&&vigenteCotejo(ref.autor,alcance)&&!revisarEstados)return;
        if(enCurso?.ref===ref&&enCurso.g===actual.generacion&&enCurso.version===actual.version)
            return enCurso.lectura;
        // Una actualización de Drive invalida las coincidencias aunque el
        // PDF siga vigente. Volver a leer ambas fuentes sin cambiar el panel.
        const inicio=sesion,turno=++secuencia;
        const lectura=(async()=>{
            try{
                const nuevo=await analizar([],cliente,null,ref.documentos,false,true);
                if(publicacion||pdfActivo!==ref||inicio!==sesion||ref.autor!==nuevo.autor||ref.pagos!==permisos().verPagos||
                    !vigenteCotejo(ref.autor,actual)||!nuevo.proyectoDisponible||nuevo.errores.length||
                    pdfVigente(nuevo.filas,Date.now())!==ref.emision)return;
                prepararOpciones(ref,nuevo,nuevo.libroParaCotejo,nuevo.proyectoParaCotejo);
                registrarCotejos(nuevo.filas,nuevo.libroParaCotejo,ref.autor,turno,Date.now());
            }catch(_){ /* El Libro sigue funcionando sin acreditar el PDF. */ }
        })();
        enCurso={ref,g:actual.generacion,version:actual.version,lectura};
        try{await lectura;}finally{if(enCurso?.lectura===lectura)enCurso=undefined;}
    }
    root.HAIKU_CLOUDBEDS_COTEJO_V1 = Object.freeze({ consultar, revision: () => revision, revalidarPDF, fuentePDF, novedadesPDF, resumenPDF,
        estadosParaLote, prepararEstadosLote, permiteCancelacion, verificarGrupoNuevo });

    function avisoConfirmacion(f) {
        const d = lista(f.libro?.diferencias).find(d => d.campo === "estado");
        if (!d || ![d.cloudbeds,d.fuente].every(e => e === "confirmada" || e === "pendiente")) return "";
        const grupo = f.multiple ? "Grupo de cabañas " + [...f.cabanas].sort((a,b)=>a-b).join(", ") + " · " : "";
        return grupo + "Confirmación distinta. Libro " + d.fuente + " · Cloudbeds " + d.cloudbeds;
    }
    // Persistir sólo los campos comparados. La leyenda de pantalla, los nombres,
    // el nombre del archivo y las referencias de reserva no salen de esta pestaña.
    function conflictoInforme(f,motivo,pares={}){
        const detalle={fuente:f.soloLectura?"pdf":f.resumenReservas?"resumen":"listado",...pares};
        const estado=lista(f.libro?.diferencias).find(d=>d.campo==="estado");
        if(avisoConfirmacion(f))detalle.confirmacion=[estado.fuente,estado.cloudbeds];
        if(f.multiple)detalle.grupo=[...f.cabanas].sort((a,b)=>a-b);
        return {estado:"conflicto",motivo,detalle:Object.freeze(detalle)};
    }
    function evaluarCotejo(f, r, pdfVerificado) {
        const semantica = root.HAIKU_LIBRO_SEMANTICA;
        // El PDF solo corrobora la salida. La propuesta se construye desde
        // la estadía verificada del Libro y requiere confirmación.
        const salida = informes.estado(r.estado_operativo) === "checked_out";
        const mismaFicha = pdfVerificado && !f.multiple && f.cantidadCabanas === 1 && !f.continuidadLibroPendiente &&
            !r.huespedes_grupo && !r.reparto_grupo && r.tipo_estadia === "alojamiento" &&
            f.cabana === r.cabana && f.entrada === r.fecha_checkin && f.salida === r.fecha_checkout &&
            semantica.mismaPersona(f.titular,r.titular) && r.fecha_ingreso_libro === f.pdfCanal.registro &&
            Number.isSafeInteger(f.personas) && f.personas > 0 && f.personas <= 32767;
        const individual = mismaFicha && f.libro?.estado === "coincide" && !lista(f.libro.diferencias).length;
        if (salida || f.estado === "checked_out") {
            return individual && salida && f.estado === "checked_out" && semantica.totalPersonas(r) === f.personas
                ? {estado:"revisar",pdf:true,salidaVerificada:true} : null;
        }
        if(pdfVerificado&&f.identidadEnConflicto)return {estado:"conflicto",pdf:true,identidadEnConflicto:true,
            motivo:"El ID de Cloudbeds ya figura en otra reserva de Proyecto H. Revisa el vínculo antes de incorporar."};
        const alta = f.multiple ? f.altasGrupo && f.cabanas.includes(r.cabana)
            : f.proyecto?.estado === "falta" && !r.huespedes_grupo && !r.reparto_grupo && f.cabana === r.cabana;
        if (!alta || f.continuidadLibroPendiente || !["dato_distinto", "coincide", "informativo"].includes(f.libro?.estado)) return null;
        if (f.multiple && f.libro.soloAvisoGrupo) {
            const motivo = avisoConfirmacion(f);
            return motivo ? conflictoInforme(f,motivo) : null;
        }
        if (!semantica.mismaPersona(f.titular, r.titular) &&
            !(pdfVerificado && f.multiple && f.libro.registroGrupoPDF)) return null;
        const diferencias = lista(f.libro.diferencias);
        const fechas = diferencias.find(d => d.campo === "fechas");
        if (fechas) return conflictoInforme(f,"Fechas distintas. Libro " + fechas.fuente + " · Cloudbeds " + fechas.cloudbeds,
            {fechas:[f.entrada,f.salida]});
        // El PDF solo aporta un total cuando el Libro no contiene ninguna
        // cifra de ocupación. No inferir edades ni resolver una alerta anterior.
        if (mismaFicha && r.estado_operativo === "sin_checkin" && ["confirmada","pendiente"].includes(f.estado) &&
            r.fecha_checkin >= diaChile.format(Date.now()) && r.fecha_ingreso_libro <= diaChile.format(Date.now()) &&
            r.analisis_titular?.estado === "identificado" &&
            !r.advertencias?.length && !r.ocupacion_contradictoria && r.adultos == null && r.ninos == null &&
            r.huespedes_total == null && !r.resolucion_manual && !r.noches_extension_ambigua) {
            // Un estado distinto impide el alta. La cifra solo explica lo que
            // leyó el PDF y nunca se convierte en una propuesta de ocupación.
            const distinto = avisoConfirmacion(f);
            if (distinto && diferencias.every(d=>d.campo==="estado")) {
                const totalPDF = f.personas + (f.personas===1 ? " huésped" : " huéspedes");
                const mascotas = Number.isSafeInteger(r.mascotas)&&r.mascotas>0 ?
                    r.mascotas+(r.mascotas===1 ? " mascota" : " mascotas")+" en el Libro" : "";
                const motivo=partes(distinto,totalPDF+" según PDF",mascotas,"Sin cantidad de huéspedes en el Libro");
                return {...conflictoInforme(f,motivo),pdf:true};
            }
            if (individual && informes.estado(r.estado_confirmacion) === f.estado)
                return {estado:"revisar",pdf:true,totalSugerido:f.personas};
        }
        const total = f.multiple ? r.huespedes_grupo : semantica.totalPersonas(r);
        if (!Number.isSafeInteger(total) || total < 1 || !Number.isSafeInteger(f.personas) || f.personas < 1 ||
            f.entrada !== r.fecha_checkin || f.salida !== r.fecha_checkout) return null;
        const avisos = [];
        if (total !== f.personas) {
            if (!diferencias.some(d => d.campo === "huéspedes")) return null;
            avisos.push("Huéspedes distintos. Libro " + total + " · Cloudbeds " + f.personas);
        }
        const confirmacion = avisoConfirmacion(f);
        if (confirmacion) avisos.push(confirmacion);
        if (avisos.length) return conflictoInforme(f,avisos.join(" · "),
            total!==f.personas?{personas:[total,f.personas]}:{});
        // Contrastar una alerta del Libro no autoriza escribir desde el PDF.
        if (pdfVerificado && !diferencias.length && r.tipo_estadia === "alojamiento" &&
            informes.estado(r.estado_operativo) !== "hospedada" && r.fecha_ingreso_libro === f.pdfCanal.registro &&
            ["confirmada","pendiente"].includes(f.estado) && informes.estado(r.estado_confirmacion) === f.estado &&
            (f.multiple ? f.libro.estado === "informativo" && !r.reparto_grupo?.implicito : f.libro.estado === "coincide"))
            return {estado:"coincide", pdf:true};
        return !f.soloLectura && f.resumenReservas && !diferencias.some(d => d.campo === "estado")
            ? {estado:"coincide"} : null;
    }
    function registrarCotejos(filas, libro, autor, turno, leido) {
        const fuente = libro?.estado, semantica = root.HAIKU_LIBRO_SEMANTICA;
        if (!filas.some(f => f.desdeListado && (f.tipo === "reserva" || f.pdfCanal)) || !semantica?.totalPersonas ||
            !semantica.consolidarEstadiasMensuales || !semantica.mismaPersona ||
            !vigenteCotejo(autor, fuente)) return;
        const reservas = libro.hojas.flatMap(h => lista(h.reservas));
        const porCelda = new Map(), nuevos = new Map();
        const emision = filas[0]?.pdfCanal?.emitido;
        const pdfActual = Boolean(pdfVigente(filas,leido));
        if (alcance && !vigenteCotejo(alcance.autor, alcance)) descartarCotejos();
        // Reabrir un archivo no vuelve más reciente su contenido.
        if (pdfActual && alcance?.ultimaEmision > emision) return;
        const ocupa = (f, cabana, desde, hasta) => (f.cabana === cabana || f.cabanas?.includes(cabana)) &&
            (f.entrada === desde || f.entrada < hasta && desde < f.salida);
        const estadias = semantica.consolidarEstadiasMensuales(reservas);
        for (const r of estadias) {
            const id = celda(r.coordenadas_origen);
            if (id) porCelda.set(id, porCelda.has(id) ? null : r);
        }
        for (const f of filas) {
            if (f.tipo !== "reserva" || !f.desdeListado || !informes.idCloudbeds(f.id) || !f.entrada || !f.salida ||
                f.fullDay || !["confirmada","pendiente","hospedada","checked_out"].includes(f.estado)) continue;
            if (f.identidadCompartida || f.conflicto || f.repetida) {
                // El comparador no asigna una celda si hay varias referencias.
                // Localizar solo los posibles positivos que dejan de ser seguros.
                for (const posible of porCelda.values()) {
                    if (!posible || !(f.multiple ? f.cabanas.includes(posible.cabana) : posible.cabana === f.cabana) ||
                        (posible.fecha_checkin !== f.entrada && posible.fecha_checkout !== f.salida) ||
                        !semantica.mismaPersona(f.titular, posible.titular)) continue;
                    const clave = claveCotejo(posible);
                    if (clave) nuevos.set(clave, null);
                }
                continue;
            }
            const origenes = f.multiple ? lista(f.libro?.origenesGrupo) : [f.libro?.origen];
            const pdfVerificado = pdfActual && Boolean(f.pdfCanal.registro) && f.salida > f.entrada &&
                f.cabanas.length === f.cantidadCabanas &&
                f.cabanas.every(c => estadias.filter(r => r.cabana === c && r.fecha_checkin < f.salida &&
                    r.fecha_checkout > f.entrada && !["cancelada","no_show"].includes(informes.estado(r.estado_operativo))).length === 1) &&
                !filas.some(otra => otra !== f && f.cabanas.some(c => ocupa(otra,c,f.entrada,f.salida)));
            const lote = origenes.map(origen => {
                const r = porCelda.get(celda(origen));
                const clave = r && claveCotejo(r);
                return {clave, resultado:clave && evaluarCotejo(f, r, pdfVerificado)};
            });
            if (!lote.length || lote.some(x=>!x.resultado) || new Set(lote.map(x=>x.clave)).size !== lote.length) continue;
            const instante = pdfActual ? emision : leido;
            // Conservar la alerta del grupo entero si una cabaña ya tiene
            // una referencia incompatible o una advertencia más reciente.
            if (lote[0].resultado.pdf && lote.some(({clave}) => {
                const previo = cotejos.get(clave);
                return previo?.turno > turno || previo?.referencia != null &&
                    (previo.referencia !== marca(f.id) || previo.resultado.leido > instante ||
                        previo.resultado.estado === "conflicto" && previo.resultado.leido === instante);
            })) continue;
            // Dos filas distintas para la misma estadía no desempatan por orden.
            for (const {clave,resultado} of lote){
                const datos={...resultado,leido:instante};
                if(pdfVerificado&&resultado.pdf)Object.defineProperty(datos,"idReserva",{value:f.id});
                nuevos.set(clave, nuevos.has(clave) ? null : {referencia: marca(f.id), resultado: Object.freeze(datos)});
            }
        }
        // Un informe filtrado puede excluir reservas. Esto solo explica una
        // alerta ya existente. No genera una cancelación ni otro pendiente.
        if (pdfActual) for (const r of porCelda.values()) {
            const clave = r && claveCotejo(r);
            if (!clave || nuevos.get(clave)) continue;
            if (informes.estado(r.estado_operativo) === "checked_out") {
                // Una fila contradictoria no debe interpretarse como si el
                // operador no hubiese cargado ningún informe.
                if (filas.some(f=>ocupa(f,r.cabana,r.fecha_checkin,r.fecha_checkout)))
                    nuevos.set(clave,{resultado:Object.freeze({estado:'revisar',pdf:true,salidaEnDuda:true,leido:emision})});
                else if (cotejos.get(clave)?.resultado?.pdf) nuevos.set(clave,null);
                continue;
            }
            // También invalidar un positivo guardado en otro dispositivo ante
            // una fila ahora cancelada, ambigua o sin respaldo suficiente.
            const estado = filas.some(f => ocupa(f,r.cabana,r.fecha_checkin,r.fecha_checkout)) ? "revisar" : "sin_fila";
            nuevos.set(clave, {resultado:Object.freeze({estado,pdf:true,leido:emision})});
        }
        if (!nuevos.size) return;
        let cambio = false;
        for (const [clave, nuevo] of nuevos) {
            const previo = cotejos.get(clave);
            if (previo?.turno > turno) continue;
            if (nuevo?.resultado.pdf && nuevo.resultado.estado !== "coincide" && previo?.resultado?.estado === "conflicto") {
                // La ocupación del Libro sigue vacía. Solo una edición posterior
                // de la misma reserva que ya coincida en estado puede sustituir
                // esta discrepancia concreta. Mantener los demás bloqueos.
                const antes=previo.resultado,d=antes.detalle,ahora=nuevo.resultado;
                const resuelta=antes.pdf&&antes.idReserva&&antes.idReserva===ahora.idReserva&&
                    d?.fuente==="pdf"&&d.confirmacion&&!d.fechas&&!d.personas&&!d.grupo&&
                    ahora.leido>antes.leido&&ahora.estado==="revisar"&&ahora.totalSugerido>0;
                if(!resuelta)continue;
            }
            let siguiente = nuevo;
            if (!nuevo || previo?.referencia != null && nuevo.referencia != null && previo.referencia !== nuevo.referencia) {
                // Una referencia distinta no resuelve una advertencia. Si hay
                // ambigüedad, invalidar el positivo y no revivirlo con una lectura tardía.
                siguiente = previo?.resultado?.estado === "conflicto" ? previo :
                    nuevo?.resultado.estado === "conflicto" ? nuevo : null;
            }
            // Preservar la detección inicial salvo si hay otra emisión fechada.
            if (previo?.resultado?.estado === "conflicto" && siguiente?.resultado?.motivo === previo.resultado.motivo &&
                !pdfActual)
                siguiente = previo;
            cotejos.set(clave, {...siguiente, turno});
            if (previo?.resultado?.estado !== siguiente?.resultado.estado || previo?.resultado?.motivo !== siguiente?.resultado.motivo ||
                previo?.resultado?.totalSugerido !== siguiente?.resultado.totalSugerido ||
                previo?.resultado?.salidaVerificada !== siguiente?.resultado.salidaVerificada ||
                previo?.resultado?.salidaEnDuda !== siguiente?.resultado.salidaEnDuda ||
                (siguiente?.resultado.pdf || siguiente?.resultado.estado === "coincide") &&
                    previo?.resultado?.leido !== siguiente.resultado.leido) cambio = true;
        }
        alcance = {autor, generacion: fuente.generacion, version: fuente.version, cargado: true,
            ultimaEmision: pdfActual ? emision : alcance?.ultimaEmision};
        if (cambio) revision++;
    }

    // Mantener la última lectura completa mientras llega la nueva. Bloquear
    // las decisiones durante la carga y avisar una vez, ya fuera de la espera.
    async function analizarAdjunto(archivos,cliente,avance,documentos){
        const carga={};
        carga.lista=new Promise(resolve=>{carga.terminar=resolve;});
        publicacion?.terminar();
        publicacion=carga;
        try{
            if(!pdfActivo&&recarga)await recuperarLectura(cliente);
            return await analizar(archivos,cliente,avance,documentos,carga);
        }finally{
            carga.terminar();
            if(publicacion===carga){
                publicacion=undefined;
                if(carga.avisar)try{root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.({informeCloudbeds:true});}catch(_){}
            }
        }
    }

    async function analizar(archivos, cliente, avance, documentos = [], nuevoInforme = false, relectura=false) {
        const turno = ++secuencia, inicio = sesion, cuentaInicial=cuentaSesion, leido = Date.now();
        void cargarEstilos().catch(() => {});
        const autor = await usuario(cliente);
        const acceso = permisos();
        const errores = [];
        for (const { file, tipo } of archivos) {
            try { documentos.push(await leerArchivo(file, tipo)); }
            catch (error) { errores.push({ archivo: file.name, motivo: error?.message || "No pude leer el archivo." }); }
        }
        const par=nuevoInforme&&!errores.length?parDeInformes(documentos,leido):null;
        if(par)documentos=[par.actual];
        const filas = informes.preparar(documentos);
        avance?.();
        let libro, proyecto;
        if (filas.length) {
            const control = new AbortController();
            let timer;
            const plazo = new Promise((_, reject) => {
                timer = setTimeout(() => {
                    control.abort();
                    reject(new Error("La fuente tardó demasiado."));
                }, 30000);
            });
            try {
                const [ph, lr] = await Promise.allSettled([
                    Promise.race([cargarProyecto(filas, cliente, acceso, control.signal), plazo]),
                    Promise.race([cargarLibro(filas, root.HAIKU_LIBRO_RESERVA_V1, acceso.verReservas && acceso.verPagos), plazo])
                ]);
                proyecto = ph.value;
                libro = lr.value;
            } finally {
                clearTimeout(timer);
                control.abort();
            }
        }
        const vigente = permisos();
        if (autor !== await usuario(cliente) || acceso.verReservas !== vigente.verReservas || acceso.verPagos !== vigente.verPagos) {
            throw new Error("Cambió la sesión o los permisos. Vuelve a adjuntar los informes.");
        }
        const comparadas = informes.comparar(filas, { proyecto, libro });
        for(const f of comparadas){
            if(f.soloLectura&&f.pdfCanal&&f.id&&!f.multiple&&f.proyecto?.estado==="falta"&&
                proyecto?.reservas?.some(r=>r.cloudbedsId===f.id))f.identidadEnConflicto=true;
        }
        for (const fila of comparadas) {
            if (fila.propuestaReserva?.tipo !== "tarifa") continue;
            try { await previsualizarTarifa(cliente, fila.propuestaReserva.datos); }
            catch (error) {
                fila.revisionTarifa = error?.message || "Falta verificar la tarifa vigente.";
                fila.propuestaReserva = null;
            }
        }
        let preparacionPagosLibro;
        for(const f of comparadas){f.pagosLibroPreparados=[];f.revisionPagosLibro=[];f.pagosLibroRegistrados=false;}
        const conComprobantes=comparadas.filter(f=>f.resumenReservas&&!f.soloLectura&&!avisoHuespedes(f)&&!f.cobroAirbnb&&!f.multiple&&!f.conflicto&&!f.repetida&&
            f.comprobantesLibro?.reservaLibro&&f.proyecto.estado!=="coincide");
        if(conComprobantes.length){
            try{
                const preparar=root.HAIKU_LIBRO_CONSULTAS?.prepararPagosInformeCloudbeds;
                if(typeof preparar!=="function")throw Error("Recarga Haku para preparar los pagos dentro del informe.");
                preparacionPagosLibro=await preparar({reservas:conComprobantes.map(f=>f.comprobantesLibro.reservaLibro),generacion:libro?.estado?.generacion},cliente);
                if(!Array.isArray(preparacionPagosLibro?.pagos)||typeof preparacionPagosLibro.confirmar!=="function")throw Error("No pude completar la preparación de pagos. Vuelve a generar el informe.");
                for(const f of conComprobantes){f.pagosLibroPreparados=[];f.revisionPagosLibro=[];}
                for(const pago of preparacionPagosLibro.pagos){
                    const candidatas=conComprobantes.filter(f=>f.comprobantesLibro.comprobantes.some(p=>
                        p.origen?.hoja===pago.origen?.hoja&&p.origen?.celda===pago.origen?.celda));
                    if(candidatas.length!==1){for(const f of candidatas)f.revisionPagosLibro.push("Comprobante compartido entre varias reservas; requiere revisar la distribución.");continue;}
                    const f=candidatas[0];
                    if(pago.estado==="listo")f.pagosLibroPreparados.push(pago);
                    else if(pago.estado==="registrado")f.pagosLibroRegistrados=true;
                    else f.revisionPagosLibro.push(pago.motivo||"El comprobante requiere revisión.");
                }
                for(const f of conComprobantes){
                    if(!f.pagosLibroPreparados.length&&!f.revisionPagosLibro.length&&!f.pagosLibroRegistrados)f.revisionPagosLibro.push("No se pudo vincular un pago preparado a este comprobante del Libro.");
                }
            }catch(error){for(const f of conComprobantes){f.pagosLibroPreparados=[];f.revisionPagosLibro=[error?.message||"No se pudo preparar el pago con el Libro."];}}
        }
        const modelo={ documentos, errores, filas: comparadas, preparacionPagosLibro,
            proyectoDisponible: proyecto?.disponible === true, hojas: (libro?.hojas || []).map(h => h.hoja),
            autor, fuenteLibro: libro?.estado };
        if(par)modelo.pdfAnterior={archivo:par.anterior.archivo,desde:par.desde};
        if(relectura)return {...modelo,libroParaCotejo:libro,proyectoParaCotejo:proyecto};
        if(nuevoInforme&&publicacion===nuevoInforme&&cuentaInicial===cuentaSesion&&!errores.length){
            const revisionAntes=revision, previo=pdfActivo;
            const emision=pdfVigente(comparadas,leido);
            if(emision&&Math.max(pdfActivo?.emision||0,alcance?.ultimaEmision||0)>emision)return modelo;
            const listado=comparadas.some(f=>f.desdeListado&&(f.tipo==="reserva"||f.pdfCanal));
            if(listado&&emision){
                const comparacion=documentos.length===1?compararEdiciones(modelo,emision,par,acceso):undefined;
                nuevoInforme.candidato={documentos:documentos.map(d=>({filas:d.filas})),
                    autor,emision,pagos:acceso.verPagos,comparacion};
            }
            const ref=nuevoInforme.candidato;
            if(ref&&documentos.length===1){
                const compartido=await sincronizarEdiciones(cliente,autor,par?[par.anterior,par.actual]:documentos,ref);
                ref.soloLocal=autorizada(autor)&&!compartido;
                if(publicacion!==nuevoInforme||cuentaInicial!==cuentaSesion||!permisos().verReservas||
                    autor!==root.haikuSesion?.auth?.id)return modelo;
                if(cuentaVigente()?.hasta>emision){
                    nuevoInforme.avisar=true;
                    return modelo;
                }
                prepararOpciones(ref,modelo,libro,proyecto);
            }
            if(listado){
                pdfActivo=ref;
                if(recarga)await conservarLectura(cliente,ref);
                if(publicacion!==nuevoInforme||cuentaInicial!==cuentaSesion||!permisos().verReservas||
                    autor!==root.haikuSesion?.auth?.id)return modelo;
            }
            if(emision&&(inicio!==sesion||!modelo.proyectoDisponible||!vigenteCotejo(autor,libro?.estado))){
                // Si una fuente falló al adjuntar el PDF, los totales y salidas
                // anteriores ya no sirven. Conservar las diferencias pendientes.
                for(const [k,v] of cotejos)if(v.resultado?.estado!=="conflicto")cotejos.delete(k);
                if(alcance)alcance.ultimaEmision=undefined;
                revision++;
            }else if(inicio===sesion)registrarCotejos(comparadas,libro,autor,turno,leido);
            // Incluso al reenviar el mismo archivo las opciones pertenecen
            // a otra lectura. Ninguna selección anterior puede reutilizarse.
            if(revision===revisionAntes&&previo!==pdfActivo&&
                (previo?.comparacion?.cambios.length||pdfActivo?.comparacion?.cambios.length))revision++;
            nuevoInforme.avisar=revision!==revisionAntes;
        }
        return modelo;
    }

    function elemento(tag, clase, texto) {
        const e = doc.createElement(tag);
        if (clase) e.className = clase;
        if (texto) e.textContent = texto;
        return e;
    }

    const partes = (...datos) => datos.filter(Boolean).join(" · ");
    function resumenPDF(datos) {
        if(!datos?.cambios.length||!permisos().verReservas)return null;
        const nombres={hospedada:"Ingreso registrado",checked_out:"Salida registrada",confirmada:"Confirmada",
            pendiente:"Por confirmar",cancelada:"Cancelada",no_show:"No se presentó"};
        const mostrarPagos=permisos().verPagos;
        const filas=[];
        let total=0;
        for(const c of datos.cambios){
            const estado=c.estado!==c.estadoAnterior&&nombres[c.estado];
            const pago=mostrarPagos&&c.pago>0;
            if(!estado&&!pago)continue;
            if(pago)total+=c.pago;
            const fecha=informes.dia(c.entrada).slice(0,5).replace("-","/");
            const fila={titulo:partes(c.titular,"CAB "+c.cabanas.join(", "),fecha),
                detalle:partes(estado&&estado+" en Cloudbeds",pago&&(c.saldo===0?"Pago +$":"Abono +$")+formato.format(c.pago),
                    pago&&"Saldo\u00a0$"+formato.format(c.saldo))};
            if(motivosPDF.has(c))fila.motivo=motivosPDF.get(c);
            filas.push(fila);
        }
        if(!filas.length)return null;
        return {titulo:(datos.remoto?"Novedades de tu cuenta (":"Novedades del PDF (")+filas.length+")",
            periodo:horaChile.format(datos.desde)+" → "+horaChile.format(datos.hasta),
            resumen:partes(total>0&&"Pagos +$"+formato.format(total),"Solo lectura"),filas};
    }
    function origen(o) {
        return partes(o.archivo, o.hoja, o.pagina && `pág. ${o.pagina}`, o.celda || o.fila && `fila ${o.fila}`);
    }

    function etiqueta(fuente, r) {
        return r.estado === "falta" ? `Falta en ${fuente}` : estados[r.estado];
    }

    function resumenFila(f) {
        if (f.tipo === "nota") return partes(informes.dia(f.creadaEn), f.horaNota, f.estadoNota);
        if (f.tipo === "cancelacion") return f.canceladaEn ? `Cancelada el ${informes.dia(f.canceladaEn)}` : "Cancelada en el listado";
        if (informes.gruposMovimiento.has(f.tipo)) {
            return partes(f.descripcion, informes.pesos(f.credito || f.debito), informes.dia(f.registradoEn));
        }
        return informes.datoEstadia({ entrada: f.entrada, salida: f.salida, estado: f.estado });
    }

    function bloqueFuente(nombre, r) {
        const bloque = elemento("div", "haku-cloudbeds-informes__fuente");
        bloque.append(elemento("strong", "", nombre), elemento("span", `haku-cloudbeds-informes__estado is-${r.estado}`, etiqueta(nombre, r)),
            elemento("p", "", r.detalle));
        if (r.dato) bloque.append(elemento("p", "", r.dato));
        if (r.diferencias?.length) {
            const lista = elemento("ul", "haku-cloudbeds-informes__diferencias");
            for (const d of r.diferencias) {
                const campo = elemento("li");
                campo.append(elemento("strong", "", d.campo + " · "), "Cloudbeds ",
                    elemento("span", "haku-cloudbeds-informes__valor-diferente", d.cloudbeds), " · " + nombre + " ",
                    elemento("span", "haku-cloudbeds-informes__valor-diferente", d.fuente));
                lista.append(campo);
            }
            bloque.append(lista);
        }
        if (r.origen) bloque.append(elemento("small", "", origen(r.origen)));
        return bloque;
    }

    function comparacionReserva(nombre, resultado, fila) {
        const bloque = elemento("section", "haku-cloudbeds-informes__comparacion-reserva");
        const cambios = [...(resultado.diferencias || [])];
        const tarifa = nombre === "Proyecto H" && fila.propuestaReserva?.tipo === "tarifa" ? fila.propuestaReserva.datos : null;
        if (tarifa && !cambios.some(d => d.campo === "total")) cambios.unshift({campo:"total", fuente:informes.pesos(tarifa.total_actual_esperado), cloudbeds:informes.pesos(tarifa.total_objetivo)});
        if (cambios.length) {
            const tabla = elemento("table", "haku-cloudbeds-informes__comparacion");
            tabla.setAttribute("aria-label", `Cambios entre ${nombre} y Cloudbeds`);
            const cabecera = elemento("thead"), encabezado = elemento("tr");
            for (const texto of [nombre === "Proyecto H" ? "Actual en Haku" : "En el Libro", "Según Cloudbeds"]) {
                const celda = elemento("th", "", texto); celda.scope = "col"; encabezado.append(celda);
            }
            cabecera.append(encabezado);
            const cuerpo = elemento("tbody");
            const campos = {"huéspedes":"Huéspedes", total:"Total", pagado:"Pagado", saldo:"Saldo", estado:"Estado", titular:"Titular", entrada:"Entrada", salida:"Salida", cabana:"Cabaña"};
            for (const cambio of cambios) {
                const titulo = elemento("tr", "haku-cloudbeds-informes__campo-comparado");
                const campo = elemento("th", "", campos[cambio.campo] || cambio.campo);
                campo.colSpan = 2; campo.scope = "rowgroup"; titulo.append(campo);
                const renglon = elemento("tr", "haku-cloudbeds-informes__valores-comparados");
                renglon.append(elemento("td", "", cambio.fuente), elemento("td", "haku-cloudbeds-informes__valor-diferente", cambio.cloudbeds));
                cuerpo.append(titulo, renglon);
            }
            tabla.append(cabecera, cuerpo); bloque.append(tabla);
        } else bloque.append(elemento("p", "", resultado.detalle));
        return bloque;
    }

    const seleccionReserva = f => ({ estadiaId: f.estadiaId, numeroCabana: String(f.cabana), fecha: f.fecha });

    function abrirReserva(fila, acciones, aviso) {
        const accion = elemento("button", "", "Ver reserva");
        accion.type = "button";
        accion.addEventListener("click", async () => {
            accion.disabled = true;
            const f = fila.destino;
            const seleccion = seleccionReserva(f);
            try {
                const inspector = root.HAIKU_INSPECTOR_V1;
                const abierta = inspector?.abrirReserva ? await inspector.abrirReserva(f.reservaId, accion, seleccion) :
                    await root.HAIKU_RESUMEN_RESERVA_SITES_V1?.abrirPorId?.(f.reservaId, accion, seleccion);
                if (!abierta) aviso.textContent = "No pude abrir la reserva. Vuelve a consultar.";
            } catch (_) { aviso.textContent = "No pude abrir la reserva. Vuelve a consultar."; }
            finally { accion.disabled = false; }
        });
        acciones.append(accion);
        return accion;
    }

    const rotulosReserva = {crear:"Incorporar reserva",tarifa:"Ajustar tarifa",confirmar:"Confirmar reserva"};
    function permiteAplicarReserva({tipo, datos}) {
        const permite = permiso => root.haikuTienePermiso?.(permiso) === true;
        if (tipo === "crear") return permite("reservas.crear") && (datos.estado_reserva !== "confirmada" || permite("reservas.editar"));
        return permite("reservas.editar") && (tipo !== "tarifa" || permite("pagos.ver") && permite("pagos.registrar"));
    }

    function tienePagosPreparados(fila) {
        return Boolean(fila.pagosLibroPreparados?.length && root.haikuTienePermiso?.("pagos.registrar")===true);
    }
    function accionPreparada(fila) {
        const p=fila.propuestaReserva;
        const acciones=[];
        if(p)acciones.push(p.tipo==="tarifa" ? `Tarifa ${informes.pesos(p.datos.total_actual_esperado)} → ${informes.pesos(p.datos.total_objetivo)}` : rotulosReserva[p.tipo]);
        for(const pago of fila.pagosLibroPreparados||[])acciones.push(partes("Pago",informes.pesos(pago.monto),pago.medio,informes.dia(pago.fecha),pago.concepto));
        for(const dep of new Map((fila.pagosLibroPreparados||[]).flatMap(p=>(p.dependencias||[]).map(d=>[d.id,d]))).values())acciones.push(dep.texto);
        return acciones.join("; ");
    }

    function notaCobroAirbnb(fila) {
        const pago = informes.pesos(fila.pagado);
        const cobro = fila.cobraHotel === false ? `Airbnb cobró al huésped ${pago} según Cloudbeds.` :
            `Cloudbeds informa ${pago} pagados. Verifica quién realizó el cobro.`;
        const saldo = fila.saldo === 0 ? " Saldo del huésped $0 según el informe." : "";
        const respaldo = " Verifica el monto y la fecha de la liquidación en el comprobante de Airbnb antes de registrarla en Haku.";
        return cobro + saldo + respaldo;
    }

    function avisoHuespedes(fila) {
        const cambio = fuente => fuente.diferencias?.find(d => d.campo === "huéspedes");
        const libro = cambio(fila.libro), proyecto = cambio(fila.proyecto);
        if (!libro && !proyecto) return "";
        return partes("Huéspedes", libro && `Libro ${libro.fuente}`, proyecto && `Haku ${proyecto.fuente}`,
            `Cloudbeds ${(libro || proyecto).cloudbeds}`);
    }

    function motivoRevisionReserva(fila) {
        if (avisoHuespedes(fila)) return "Confirma cuántas personas se hospedan antes de modificar la reserva.";
        const confirmacion = avisoConfirmacion(fila);
        if (confirmacion) return confirmacion;
        if (fila.cobroAirbnb && !fila.conflicto && !fila.repetida) return notaCobroAirbnb(fila);
        if(fila.revisionPagosLibro?.length)return unico(fila.revisionPagosLibro).join(" · ");
        if(fila.pagosLibroRegistrados&&!fila.propuestaReserva)return "Los comprobantes ya están registrados. La diferencia pendiente corresponde a " +
            ((fila.proyecto.diferencias||[]).map(d=>d.campo).join(", ")||"los datos de la reserva") + ".";
        if (fila.revisionTarifa) return fila.revisionTarifa;
        if (fila.continuidadLibroPendiente) return "Falta verificar la continuidad con la hoja del mes siguiente. El comprobante puede estar en el bloque del check-in; no se ha concluido que falte.";
        if (fila.propuestaReserva && !permiteAplicarReserva(fila.propuestaReserva)) return "Tu usuario no tiene permiso para aplicar este cambio.";
        if (fila.proyecto.estado === "coincide") return "Proyecto H ya coincide con Cloudbeds. La diferencia pertenece al Libro.";
        if (fila.conflicto || fila.repetida) return "El archivo contiene datos contradictorios o repetidos. Revisa las filas de origen antes de incorporar.";
        if (fila.multiple) return "La reserva reúne varias cabañas y el informe trae montos del grupo. Revisa el desglose por cabaña.";
        if (fila.comprobantesLibro) {
            const r = fila.comprobantesLibro;
            const faltantes = unico(r.comprobantes.flatMap(p => p.pendientes));
            const contexto = fila.proyecto.estado === "falta" ? "La reserva falta en Proyecto H. " : "";
            return contexto + (faltantes.length ? "Libro: " + faltantes.join(" · ") + ". " : "Comprobante localizado con fecha, medio y monto. ") +
                "Falta completar el respaldo antes de incorporar este comprobante.";
        }
        if (["hospedada", "checked_out", "cancelada", "no_show"].includes(fila.estado)) return "Revisa el estado en Ver reserva. El listado no confirma automáticamente ingresos, salidas ni cancelaciones.";
        const campos = (fila.proyecto.diferencias || []).map(d => d.campo);
        if (campos.includes("pagado") || campos.includes("saldo") || fila.proyecto.estado === "falta" && fila.pagado > 0) {
            return "El listado trae el total pagado, pero no los comprobantes. Para incorporar abonos, adjunta también el informe de transacciones con su detalle.";
        }
        if (fila.fullDay) return "Revisa la fecha y los datos de Full Day en Ver reserva antes de aplicar esta diferencia.";
        return fila.proyecto.detalle || "Falta comprobar la identidad, las fechas o el respaldo del cambio. Abre el detalle de la reserva.";
    }

    function resumenCambioReserva(fila) {
        const propuesta = fila.propuestaReserva;
        const listo = propuesta && permiteAplicarReserva(propuesta);
        const bloque = elemento("span", "haku-cloudbeds-informes__cambio");
        bloque.classList.toggle("is-lista", Boolean(listo));
        const ocupacion = avisoHuespedes(fila);
        if (ocupacion) {
            bloque.append(elemento("strong", "", ocupacion));
        } else if(tienePagosPreparados(fila)){
            bloque.classList.add("is-lista");
            bloque.append(elemento("span","",`${cantidad(fila.pagosLibroPreparados.length,"pago")} listo${fila.pagosLibroPreparados.length===1?"":"s"} para incorporar`));
        } else if (listo && propuesta.tipo === "tarifa") {
            bloque.append(elemento("span", "", "Lista · Ajustar tarifa"));
        } else if (listo) {
            bloque.append(elemento("span", "", propuesta.tipo === "crear" ? "Lista para incorporar reserva" : "Lista para confirmar reserva"));
        } else if (fila.proyecto.estado !== "coincide") {
            let motivo = "Revisar identidad y respaldo";
            const campos = (fila.proyecto.diferencias || []).map(d => d.campo);
            if (avisoConfirmacion(fila)) motivo = "Revisar confirmación";
            else if (fila.cobroAirbnb && !fila.conflicto && !fila.repetida) motivo = "Revisar liquidación de Airbnb";
            else if (fila.revisionPagosLibro?.length) motivo = fila.revisionPagosLibro[0];
            else if (fila.continuidadLibroPendiente) motivo = "Revisar continuidad entre meses";
            else if (fila.revisionTarifa) motivo = "Revisar tarifa: " + fila.revisionTarifa;
            else if (propuesta) motivo = "Falta permiso para aplicar el cambio";
            else if (fila.conflicto || fila.repetida) motivo = "Revisar filas contradictorias o repetidas";
            else if (fila.multiple) motivo = "Revisar desglose por cabaña";
            else if (campos.includes("estado")) motivo = "Revisar diferencia de estado";
            else if (campos.includes("pagado") || campos.includes("saldo") || fila.proyecto.estado === "falta" && fila.pagado > 0) motivo = fila.comprobantesLibro
                ? "Comprobantes localizados en el Libro · Revisar detalle" : "Falta el detalle de los comprobantes";
            else if (fila.fullDay) motivo = "Revisar datos de Full Day";
            bloque.append(elemento("span", "", motivo));
        }
        return bloque;
    }

    async function previsualizarTarifa(cliente, datos) {
        const {data,error}=await cliente.rpc("haiku_previsualizar_tarifa_cloudbeds_v1",{
            p_reserva_id:datos.reserva_id,p_estadia_id:datos.estadia_id,p_total_objetivo:datos.total_objetivo
        });
        if(error) throw error;
        if (data?.elegible !== true) throw new Error(data?.motivo_bloqueo || "La tarifa requiere revisión en Proyecto H.");
        if (data.solo_lectura !== true || data.version !== "cloudbeds_writer_w1_preview_v1" ||
            !["total1_financiero_v31", "total1_financiero_v32"].includes(data.autoridad_financiera_version) ||
            data.reserva_id !== datos.reserva_id || data.estadia_id !== datos.estadia_id ||
            Number(data.total_objetivo) !== datos.total_objetivo) throw new Error("La verificación de tarifa no corresponde a esta reserva y monto. Vuelve a comparar.");
        if (Number(data.total_actual) !== datos.total_actual_esperado) throw new Error("La tarifa actual cambió en Proyecto H. Vuelve a comparar antes de ajustar.");
        if (data.firma_iva !== undefined && (typeof data.firma_iva !== "string" || !data.firma_iva.trim())) throw new Error("La verificación del IVA no es válida. Revisa la tarifa.");
        // El backend sólo emite firma_iva cuando conserva una exención activa.
        return data.firma_iva ?? null;
    }

    function aplicarDesdeListado(fila, acciones, aviso, modelo, cliente, actualizar, bloquearCierre) {
        const propuesta=fila.propuestaReserva;
        if (!propuesta || !permiteAplicarReserva(propuesta)) return;
        const boton=elemento("button","haku-cloudbeds-informes__principal",rotulosReserva[propuesta.tipo]);
        boton.type="button";
        acciones.append(boton);
        let preparada=false, guardada=false, firmaPreparada=null;
        const resumen=() => {
            if (propuesta.tipo==="confirmar") return "La reserva quedará confirmada según Cloudbeds y el Libro.";
            if (propuesta.tipo==="tarifa") return `Tarifa de alojamiento: ${informes.pesos(propuesta.datos.total_actual_esperado)} → ${informes.pesos(propuesta.datos.total_objetivo)}.`;
            return `Cloudbeds #${propuesta.datos.cloudbeds_id} · ${fila.personas} huéspedes · ${informes.pesos(fila.total)} sin abono.` +
                (propuesta.soloCloudbeds ? " La reserva figura en Cloudbeds y falta en el Libro." : "") +
                (propuesta.sinDesglose ? " Se guardará el total sin asignar edades." : "");
        };
        const mismaFila = f=>f.resumenReservas && f.id===fila.id && f.cabana===fila.cabana && f.entrada===fila.entrada;
        const leerVigente = async()=> {
            const vigente=await analizar([],cliente,null,modelo.documentos);
            if (vigente.autor!==modelo.autor || !permiteAplicarReserva(propuesta)) throw new Error("Cambió la sesión o los permisos.");
            return vigente.filas.find(mismaFila);
        };
        boton.addEventListener("click", async()=>{
            if (guardada) return;
            boton.disabled=true;
            bloquearCierre(true);
            try {
                const actual=(await leerVigente())?.propuestaReserva;
                if (JSON.stringify(actual)!==JSON.stringify(propuesta)) throw new Error("La reserva o su evidencia cambió. Vuelve a comparar los archivos.");
                const datos=actual.datos;
                const firma=actual.tipo==="tarifa" ? await previsualizarTarifa(cliente, datos) : null;
                if (!preparada) {
                    preparada=true;
                    firmaPreparada=firma;
                    aviso.textContent=resumen();
                    boton.textContent=actual.tipo==="confirmar"?"Aplicar confirmación":actual.tipo==="tarifa"?"Confirmar ajuste de tarifa":"Confirmar incorporación";
                    return;
                }
                if (firmaPreparada !== firma) throw new Error("Cambió el cálculo de la tarifa. Revisa el ajuste de nuevo.");
                const respuesta = actual.tipo==="crear"
                    ? await cliente.rpc("haiku_crear_lote_listado_cloudbeds_asistente_v2",{p_reservas:[datos]})
                    : actual.tipo==="confirmar"
                        ? await cliente.rpc("haiku_cambiar_estado_estadia",{...datos,p_hora:new Date().toISOString()})
                        : await cliente.rpc("haiku_aplicar_tarifas_cloudbeds_v1",{p_operaciones:[{...datos,...(firma !== null ? {firma_iva:firma} : {})}]});
                if (respuesta?.error) throw respuesta.error;
                if (actual.tipo==="crear" && Number(respuesta?.data?.cantidad_reservas)!==1 ||
                    actual.tipo==="tarifa" && respuesta?.data?.ok!==true) throw new Error("Proyecto H devolvió un resultado sin confirmar. Reabre el informe antes de volver a intentar.");
                guardada=true;
                root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
                boton.textContent="Aplicado";
                aviso.textContent="Cambio guardado en Proyecto H.";
                try {
                    const despues=await leerVigente();
                    if (despues) actualizar(despues);
                    void Promise.resolve(root.haikuSincronizarReservasSupabase?.()).catch(()=>{});
                } catch {
                    aviso.textContent+=" Vuelve a abrir el informe para actualizar la comparación.";
                }
            } catch(error) {
                preparada=false;
                boton.textContent=rotulosReserva[propuesta.tipo];
                aviso.textContent=error?.message || "No se pudo completar la operación.";
            } finally {
                boton.disabled=guardada;
                bloquearCierre(false);
            }
        });
    }

    const puedeIncorporarPago = (f, modelo) => Boolean(f.pagoIncorporable && Number.isSafeInteger(modelo.fuenteLibro?.generacion) &&
        root.haikuTienePermiso?.("pagos.registrar") === true && root.HAIKU_LIBRO_CONSULTAS?.prepararPagoInformeCloudbeds);

    function incorporarPago(fila, acciones, aviso, revision, verReserva, modelo, cliente, conciliar, bloquearCierre) {
        if (!puedeIncorporarPago(fila, modelo)) return;
        const libro = root.HAIKU_LIBRO_CONSULTAS;
        const {autor, fuenteLibro} = modelo;
        const incorporar = elemento("button", "haku-cloudbeds-informes__principal", "Incorporar pago");
        incorporar.type = "button";
        incorporar.setAttribute("aria-expanded", "false");
        acciones.prepend(incorporar);
        const limpiarRevision = () => {
            revision.replaceChildren();
            revision.hidden = true;
            incorporar.setAttribute("aria-expanded", "false");
            incorporar.disabled = false;
        };
        const registrarResultado = creado => {
            bloquearCierre(false);
            limpiarRevision();
            incorporar.remove();
            fila.pagoIncorporable = null;
            const mensaje = creado ? "Pago incorporado en Proyecto H." : "El pago ya está registrado en Proyecto H.";
            fila.proyecto = { estado: "coincide", detalle: mensaje };
            conciliar();
            aviso.textContent = mensaje;
            verReserva.focus({ preventScroll: true });
        };
        incorporar.addEventListener("click", async () => {
            incorporar.disabled = true;
            aviso.textContent = "Verificando comprobante y destino…";
            try {
                const preparacion = await libro.prepararPagoInformeCloudbeds({
                    ...fila.pagoIncorporable, ...fuenteLibro, autor
                }, cliente);
                if (preparacion.registrado) { registrarResultado(false); return; }
                const importe = informes.pesos(fila.credito);
                const datos = elemento("div", "haku-cloudbeds-informes__pago-datos");
                if (fila.redondeosLibro?.length) datos.append(elemento("small", "", "Se usa el importe del comprobante del Libro. Cloudbeds: " + informes.pesos(fila.redondeosLibro[0].cloudbeds) + "."));
                datos.append(elemento("strong", "", importe), elemento("small", "",
                    partes(preparacion.medio || informes.medioComprobante(fila), informes.dia(fila.comprobante.fecha))));
                const destinos = elemento("ul", "haku-cloudbeds-informes__pago-destinos");
                for (const d of preparacion.destinos) {
                    const nombre = Number(d.cantidad) > 1 ? `${d.cantidad} × ${d.nombre}` : d.nombre;
                    destinos.append(elemento("li", "", partes(nombre, informes.dia(d.fecha), d.hora,
                        d.saldo != null && `Saldo después ${informes.pesos(d.saldo - fila.credito)}`,
                        preparacion.destinos.length > 1 && informes.pesos(d.monto))));
                }
                const controles = elemento("div", "haku-cloudbeds-informes__acciones");
                const confirmar = elemento("button", "haku-cloudbeds-informes__principal", "Confirmar pago");
                const cancelar = elemento("button", "", "Cancelar");
                confirmar.type = cancelar.type = "button";
                cancelar.addEventListener("click", () => {
                    limpiarRevision();
                    aviso.textContent = "";
                    incorporar.focus({ preventScroll: true });
                });
                confirmar.addEventListener("click", async () => {
                    confirmar.disabled = cancelar.disabled = true;
                    bloquearCierre(true);
                    aviso.textContent = "Confirmando pago…";
                    try {
                        const resultado = await preparacion.confirmar();
                        registrarResultado(resultado.creado);
                        void Promise.allSettled([
                            Promise.resolve().then(() => root.haikuCargarAbonosSupabase?.()),
                            Promise.resolve().then(() => root.haikuCargarSaldosCheckinSupabase?.()),
                            Promise.resolve().then(() => root.HAIKU_PAGOS_REFRESH_V1?.escrituraConfirmada("pago de Informes Cloudbeds")),
                            Promise.resolve().then(() => {
                                const inspector = root.HAIKU_INSPECTOR_V1?.estado?.();
                                const {reservaId} = fila.destino;
                                if (inspector?.reservaAbierta && inspector.entidadInspector === reservaId) {
                                    return root.HAIKU_RESUMEN_RESERVA_SITES_V1?.abrirPorId?.(reservaId, verReserva,
                                        inspector.seleccionInspector || seleccionReserva(fila.destino));
                                }
                            })
                        ]);
                    } catch (error) {
                        bloquearCierre(!!error.pagoInformePendiente);
                        confirmar.disabled = !error.pagoInformePendiente;
                        confirmar.textContent = error.pagoInformePendiente ? "Reintentar confirmación" : "Confirmar pago";
                        cancelar.disabled = !!error.pagoInformePendiente;
                        aviso.textContent = error.pagoInformePendiente
                            ? "La confirmación está pendiente. Reintenta desde aquí."
                            : error?.message || "Proyecto H no confirmó el pago.";
                    }
                });
                controles.append(confirmar, cancelar);
                const aplicacion = elemento("div");
                aplicacion.append(elemento("strong", "", "Aplicar pago a"), destinos);
                const resumenPago = elemento("div", "haku-cloudbeds-informes__pago-resumen");
                resumenPago.append(aplicacion, datos);
                revision.append(resumenPago, controles);
                revision.hidden = false;
                incorporar.setAttribute("aria-expanded", "true");
                aviso.textContent = "";
                confirmar.focus();
            } catch (error) {
                aviso.textContent = error?.message || "No pude preparar el pago.";
                incorporar.disabled = false;
            }
        });
    }

    function montarFila(fila, modelo, cliente, actualizarConteo, bloquearCierre, enGrupo) {
        const detalle = elemento("details", "haku-cloudbeds-informes__fila");
        if (fila.resumenReservas) detalle.classList.add("haku-cloudbeds-informes__tarjeta-reserva");
        const resumen = elemento("summary", "");
        const identidad = elemento("span", "haku-cloudbeds-informes__identidad");
        identidad.append(elemento("strong", "", enGrupo ? partes(informes.titulos[fila.tipo], informes.pesos(fila.credito || fila.debito)) :
            partes(fila.resumenReservas ? null : informes.titulos[fila.tipo], fila.titular || (fila.id ? `#${fila.id}` : "Sin reserva"),
            informes.cab(fila.cabana) || fila.cabanas?.map(informes.cab).join(", "))),
            elemento("small", "", enGrupo ? partes(informes.dia(fila.comprobante.fecha || fila.registradoEn),
                informes.medioComprobante(fila)) : partes(fila.tipo !== "reserva" && fila.entrada && `IN ${informes.dia(fila.entrada)}`, resumenFila(fila))));
        const indicadores = elemento("span", "haku-cloudbeds-informes__indicadores");
        resumen.append(identidad, indicadores);
        let cambio;
        if (fila.resumenReservas) {
            cambio = resumenCambioReserva(fila);
            resumen.append(cambio);
        }
        const actualizarIndicadores = () => {
            if (cambio) { const nuevo = resumenCambioReserva(fila); cambio.replaceWith(nuevo); cambio = nuevo; }
            indicadores.replaceChildren(...[["Proyecto H", fila.proyecto], ["Libro", fila.libro]].map(([nombre, r]) => {
            const corto = nombre === "Proyecto H" ? "H" : "Libro";
            const rotulo = nombre === "Proyecto H" && puedeIncorporarPago(fila, modelo) ? "Por incorporar" : etiqueta(nombre, r);
            return elemento("span", `haku-cloudbeds-informes__indicador is-${r.estado}`,
                r.estado === "falta" ? rotulo : `${corto} · ${rotulo}`);
        }));
        };
        actualizarIndicadores();
        detalle.append(resumen);
        function mostrarDetalle() {
            if (detalle.childElementCount > 1) return;
            const cuerpo = elemento("div", "haku-cloudbeds-informes__detalle");
            if (fila.redondeosLibro?.length) {
                const aviso = elemento("p", "haku-cloudbeds-informes__redondeo");
                aviso.textContent = "Importe corregido según el Libro (hasta $1 por noche): " + fila.redondeosLibro.map(c =>
                    `${c.campo} · Cloudbeds ${informes.pesos(c.cloudbeds)} · Se usará ${informes.pesos(c.libro)}`).join("; ") + ".";
                cuerpo.append(aviso);
            }
            if(fila.pagosLibroPreparados?.length){
                const preparada=elemento("section","haku-cloudbeds-informes__revision-pago");
                preparada.append(elemento("strong","","Se incorporará al confirmar"));
                for(const pago of fila.pagosLibroPreparados)preparada.append(elemento("p","",partes(informes.pesos(pago.monto),pago.medio,informes.dia(pago.fecha),pago.concepto)));
                for(const dep of new Map(fila.pagosLibroPreparados.flatMap(p=>(p.dependencias||[]).map(d=>[d.id,d]))).values())preparada.append(elemento("small","",dep.texto));
                cuerpo.append(preparada);
            }
            const evidencia = elemento("div", "haku-cloudbeds-informes__evidencia");
            const fechas = [informes.dia(fila.entrada), informes.dia(fila.salida)].filter(Boolean).join(" → ");
            evidencia.append(elemento("strong", "", partes("Cloudbeds", fila.id && `Reserva #${fila.id}`, fechas)));
            for (const o of unico(fila.origenes.map(origen))) evidencia.append(elemento("small", "", o));
            if (fila.contextoCloudbeds && fila.tipo === "nota") {
                evidencia.append(elemento("small", "", "Titular cotejado con " + origen(fila.contextoCloudbeds)));
            }
            if (fila.tipo === "nota") {
                if (fila.nota) evidencia.append(elemento("p", "", fila.nota));
                if (fila.autor) evidencia.append(elemento("small", "", "Nota escrita por " + fila.autor));
            }
            if (informes.gruposMovimiento.has(fila.tipo)) {
                const c = fila.comprobante;
                evidencia.append(elemento("p", "", partes(fila.codigo && `Código ${fila.codigo}`, fila.medio,
                    fila.medioNota && fila.medioNota !== fila.medio && `Medio en nota: ${fila.medioNota}`,
                    fila.registradoEn && `Registro ${partes(informes.dia(fila.registradoEn), fila.horaRegistro)}`,
                    fila.servicioEn && `Servicio ${informes.dia(fila.servicioEn)}`, c.fecha && `Comprobante ${informes.dia(c.fecha)}`)));
                const comprobante = partes(c.folio && `Folio ${c.folio}`, c.autorizacion && `Autorización ${c.autorizacion}`, c.bove && `BOVE ${c.bove}`);
                if (comprobante) evidencia.append(elemento("small", "", comprobante));
            }
            if (fila.resumenReservas) {
                evidencia.append(elemento("small","",partes(fila.canal, fila.referenciaCanal && `Ref. del canal ${fila.referenciaCanal}`,
                    fila.personas && `${fila.personas} huéspedes`,fila.cabanas?.map(informes.cab).join(", "),fila.fullDay && "Full Day")));
                if (fila.cobroAirbnb && !fila.conflicto && !fila.repetida && !fila.liquidacionAirbnb && fila.proyecto.estado === "coincide") {
                    evidencia.append(elemento("small","",fila.cobraHotel === false
                        ? "Cobro del huésped gestionado por Airbnb." : "Verifica quién gestionó el cobro de Airbnb."));
                }
                evidencia.append(elemento("small","",partes(
                    fila.total!=null && `Total ${informes.pesos(fila.total)}`,fila.pagado!=null && `Pagado ${informes.pesos(fila.pagado)}`,
                    fila.saldo!=null && `Saldo ${informes.pesos(fila.saldo)}`,fila.devolucion>0 && `Reembolso ${informes.pesos(fila.devolucion)}`)));
            } else if (fila.tipo === "reserva" && fila.total != null) {
                evidencia.append(elemento("small", "", "Precio total del listado · " + informes.pesos(fila.total)));
            }
            const fuentes = elemento("div", "haku-cloudbeds-informes__fuentes");
            const originales = elemento("div");
            function actualizarFuentes() {
                const comparaciones = [["Proyecto H", fila.proyecto], ["Libro", fila.libro]];
                fuentes.replaceChildren(...comparaciones.filter(([nombre, r]) => !fila.resumenReservas || r.estado !== "coincide" &&
                    (r.diferencias?.length || nombre === "Proyecto H" && fila.propuestaReserva?.tipo === "tarifa")).map(([nombre, r]) =>
                    fila.resumenReservas ? comparacionReserva(nombre, r, fila) : bloqueFuente(nombre, r)));
                if (fila.resumenReservas) {
                    originales.replaceChildren();
                    for (const [nombre, r] of [["Proyecto H", fila.proyecto], ["Libro", fila.libro]]) {
                        if (r.estado === "coincide") continue;
                        const original = elemento("div", "haku-cloudbeds-informes__original");
                        original.append(elemento("strong", "", nombre));
                        if (r.detalle) original.append(elemento("p", "", r.detalle));
                        if (r.dato) original.append(elemento("p", "", r.dato));
                        if (r.origen) original.append(elemento("small", "", origen(r.origen)));
                        originales.append(original);
                    }
                }
            }
            actualizarFuentes();
            if (fila.resumenReservas) {
                const respaldo = elemento("details", "haku-cloudbeds-informes__respaldo");
                respaldo.append(elemento("summary", "", "Respaldo y origen"), evidencia, originales);
                cuerpo.append(fuentes, respaldo);
                if (fila.comprobantesLibro && fila.proyecto.estado !== "coincide") {
                    const consulta = elemento("details", "haku-cloudbeds-informes__respaldo");
                    consulta.append(elemento("summary", "", `Comprobantes del Libro (${fila.comprobantesLibro.comprobantes.length})`));
                    for (const p of fila.comprobantesLibro.comprobantes) {
                        const comprobante = elemento("div", "haku-cloudbeds-informes__original");
                        comprobante.append(elemento("strong", "", partes(informes.pesos(p.monto), p.concepto)),
                            elemento("p", "", partes(informes.dia(p.fecha), p.medio || "Medio sin especificar")),
                            elemento("small", "", partes(p.folio && `Folio ${p.folio}`, p.autorizacion && `Autorización ${p.autorizacion}`, p.bove && `BOVE ${p.bove}`, origen(p.origen || {}))));
                        if (p.pendientes.length) comprobante.append(elemento("p", "", p.pendientes.join(" · ")));
                        consulta.append(comprobante);
                    }
                    consulta.append(elemento("small", "", fila.comprobantesLibro.coincidePagado
                        ? "La suma coincide con lo pagado en Cloudbeds. Incluye revisar qué corresponde a alojamiento y qué a servicios."
                        : "La suma del Libro difiere de lo pagado en Cloudbeds. Revisa el respaldo antes de incorporar."));
                    cuerpo.append(consulta);
                }
            } else cuerpo.append(evidencia, fuentes);
            if (fila.destino || fila.propuestaReserva || fila.comprobantesLibro) {
                const acciones = elemento("div", "haku-cloudbeds-informes__acciones");
                const revision = elemento("section", "haku-cloudbeds-informes__revision-pago");
                revision.hidden = true;
                const aviso = elemento("small", "haku-cloudbeds-informes__aviso");
                aviso.setAttribute("role", "status");
                const avisoReserva = elemento("small", "haku-cloudbeds-informes__aviso");
                avisoReserva.setAttribute("role", "status");
                const verReserva = fila.destino ? abrirReserva(fila, acciones, avisoReserva) : null;
                incorporarPago(fila, acciones, aviso, revision, verReserva, modelo, cliente, () => {
                    actualizarFuentes();
                    actualizarIndicadores();
                    actualizarConteo();
                }, bloquearCierre);
                aplicarDesdeListado(fila, acciones, aviso, modelo, cliente, despues => {
                    const teniaDestino=Boolean(fila.destino);
                    Object.assign(fila,despues);
                    actualizarFuentes();
                    if (!teniaDestino && fila.destino) abrirReserva(fila,acciones,avisoReserva);
                    actualizarIndicadores();
                    actualizarConteo();
                },bloquearCierre);
                cuerpo.append(acciones, revision, aviso, avisoReserva);
            }
            if (fila.resumenReservas && !fila.propuestaReserva && (diferencias(fila) || dudas(fila))) {
                cuerpo.append(elemento("p", "", motivoRevisionReserva(fila)));
            }
            detalle.append(cuerpo);
        }
        // Montar el contenido en el mismo evento de apertura, antes del primer
        // repintado. toggle también cubre la apertura hecha por el navegador.
        resumen.addEventListener("click", () => { if (!detalle.open) mostrarDetalle(); });
        detalle.addEventListener("toggle", () => { if (detalle.open) mostrarDetalle(); });
        if (fila.resumenReservas) detalle.addEventListener("click", evento => {
            if (evento.defaultPrevented || evento.target.closest?.("summary, button, input, select, textarea, a, label, [role='button'], [contenteditable='true']")) return;
            if (root.getSelection?.()?.isCollapsed === false) return;
            if (!detalle.open) mostrarDetalle();
            detalle.open = !detalle.open;
        });
        return detalle;
    }

    const categorias = {
        todos: "Todos los tipos", reserva: "Reservas", cancelacion: "Cancelaciones", nota: "Notas",
        pago: "Pagos", reversas: "Anulaciones y reembolsos", contable: "Cargos, impuestos y ajustes"
    };
    const porCategoria = (f, tipo) => tipo === "todos" || tipo === f.tipo ||
        tipo === "reversas" && ["anulacion", "reembolso"].includes(f.tipo) ||
        tipo === "contable" && ["cargo", "impuesto", "ajuste", "movimiento"].includes(f.tipo);
    const diferencias = f => [f.proyecto.estado, f.libro.estado].some(e => e === "falta" || e === "dato_distinto");
    const dudas = f => [f.proyecto.estado, f.libro.estado].includes("por_verificar");
    const porEstado = (f, estado) => estado === "todos" || estado === "ocupacion" && avisoHuespedes(f) || estado === "diferencias" && diferencias(f) ||
        estado === "dudas" && dudas(f) || estado === "coinciden" && f.proyecto.estado === "coincide" && f.libro.estado === "coincide";

    function selector(label, opciones) {
        const campo = elemento("select");
        campo.setAttribute("aria-label", label);
        for (const [valor, texto] of Object.entries(opciones)) {
            const opcion = elemento("option", "", texto);
            opcion.value = valor;
            campo.append(opcion);
        }
        return campo;
    }

    async function montar(contenedor, modelo, cliente = root.haikuSupabase) {
        const hoja = await cargarEstilos();
        const { documentos, errores, filas, proyectoDisponible, hojas } = modelo;
        const anfitrion = elemento("article", "haku-cloudbeds-informes-anfitrion");
        anfitrion.dataset.cloudbedsInformes = "";
        // Los cambios del informe no necesitan recalcular los estilos ni activar
        // los observadores del resto de la conversación y del panel.
        const vista = anfitrion.attachShadow({ mode: "open" });
        if (typeof hoja === "string") vista.append(elemento("style", "", hoja));
        else vista.adoptedStyleSheets = [hoja];
        const articulo = elemento("div", "haku-cloudbeds-informes");
        const cabecera = elemento("header", "");
        const titulo = elemento("div", "");
        const soloLectura = filas.length && filas.every(f => f.soloLectura);
        const cobertura=modelo.pdfAnterior
            ? partes("2 PDF comparados",cantidad(filas.length,"registro")+" del más reciente")
            : partes(cantidad(documentos.length,"archivo"),cantidad(filas.length,"registro"));
        titulo.append(elemento("h2", "", filas.some(f => f.resumenReservas) ? "Cambios en reservas" : "Informes Cloudbeds"),
            elemento("small", "", partes(cobertura, soloLectura && "Solo lectura")));
        const cerrar = elemento("button", "", "×");
        cerrar.type = "button";
        cerrar.setAttribute("aria-label", "Cerrar informe Cloudbeds");
        cerrar.addEventListener("click", () => contenedor.remove());
        cabecera.append(titulo, cerrar);
        articulo.append(cabecera);

        const novedades=pdfActivo&&pdfActivo.documentos[0]?.filas===documentos[0]?.filas&&resumenPDF(novedadesPDF());
        if(novedades){
            const bloque=elemento("details","haku-cloudbeds-informes__archivos");
            bloque.append(elemento("summary","",partes(novedades.titulo,novedades.periodo)));
            const lista=elemento("ul");
            for(const fila of novedades.filas){
                const item=elemento("li","",fila.titulo);
                item.append(elemento("small","",fila.detalle));
                lista.append(item);
            }
            lista.append(elemento("li","",novedades.resumen));
            bloque.append(lista);
            bloque.open=novedades.filas.length<=3;
            articulo.append(bloque);
        }
        const archivos = elemento("details", "haku-cloudbeds-informes__archivos");
        archivos.open = errores.length > 0;
        archivos.append(elemento("summary", "", errores.length ? `Archivos y cobertura · ${errores.length} por revisar` : "Archivos y cobertura"));
        const listaArchivos = elemento("ul");
        if(modelo.pdfAnterior)listaArchivos.append(elemento("li","",partes(
            "PDF anterior",horaChile.format(modelo.pdfAnterior.desde),modelo.pdfAnterior.archivo,"Solo para comparar")));
        for (const f of documentos) {
            const r = elemento("li", "", partes(f.tipos.map(t => listas[t]).join(", "), f.archivo, cantidad(f.filas.length, "fila")));
            for (const filtro of f.filtros) r.append(elemento("small", "", filtro));
            listaArchivos.append(r);
        }
        for (const e of errores) listaArchivos.append(elemento("li", "", partes(e.archivo, e.motivo)));
        listaArchivos.append(elemento("li", "", partes(proyectoDisponible ? "Proyecto H consultado" : "Proyecto H sin lectura",
            hojas.length ? "Libro · " + hojas.join(", ") : "Libro sin hojas disponibles para estas fechas")));
        archivos.append(listaArchivos);
        articulo.append(archivos);

        if (filas.length) {
            const grupos = informes.agruparPagos(filas);
            const bloques = [...new Set(filas.map(f => grupos.get(f) || f))];
            const controles = elemento("div", "haku-cloudbeds-informes__controles");
            const tipos = selector("Tipo de registro", Object.fromEntries(Object.entries(categorias).flatMap(([k, label]) => {
                const total = filas.filter(f => porCategoria(f, k)).length;
                return total ? [[k, `${label} (${formato.format(total)})`]] : [];
            })));
            const ocupaciones = filas.filter(avisoHuespedes).length;
            const filtros = selector("Resultado de comparación", { todos: "Todos los resultados",
                ...(ocupaciones ? {ocupacion:`Diferencias de huéspedes (${ocupaciones})`} : {}),
                diferencias: "Diferencias", dudas: "Por verificar", coinciden: "Coinciden en ambas fuentes" });
            const conteo = elemento("small", "");
            conteo.setAttribute("role", "status");
            const resultados = elemento("div", "haku-cloudbeds-informes__resultados");
            const mas = elemento("button", "haku-cloudbeds-informes__mas", "Mostrar más");
            mas.type = "button";
            const incorporarTodas = elemento("button", "haku-cloudbeds-informes__principal", "Revisar incorporación (0)");
            const seleccionarTodas = elemento("button", "", "Seleccionar todas las diferencias");
            seleccionarTodas.type = "button";
            const desmarcarTodas = elemento("button", "", "Desmarcar todas");
            desmarcarTodas.type = "button";
            const estadoSeleccion = elemento("small");
            estadoSeleccion.setAttribute("role", "status");
            incorporarTodas.type = "button";
            const lote = elemento("section", "haku-cloudbeds-informes__lote");
            lote.hidden = true;
            const estadoLote = elemento("p");
            estadoLote.setAttribute("role", "status");
            const listaLote = elemento("ul");
            const confirmarLote = elemento("button", "haku-cloudbeds-informes__principal", "Confirmar incorporación");
            confirmarLote.type = "button";
            lote.append(estadoLote, listaLote, confirmarLote);
            const hayReservas = filas.some(f => f.resumenReservas);
            if (hayReservas) {
                controles.classList.add("haku-cloudbeds-informes__controles--reservas");
                articulo.classList.add("haku-cloudbeds-informes--compacto");
                tipos.hidden = filas.every(f => f.resumenReservas);
                if (!soloLectura) controles.append(seleccionarTodas, desmarcarTodas);
            }
            controles.append(tipos, filtros, conteo);
            const pieSeleccion = elemento("div", "haku-cloudbeds-informes__pie-seleccion");
            if (hayReservas) pieSeleccion.append(estadoSeleccion, incorporarTodas);
            articulo.append(controles, resultados, mas, lote);
            if (hayReservas && !soloLectura) articulo.append(pieSeleccion);

            let visibles = [], desde = 0;
            const filasDe = bloque => Array.isArray(bloque) ? bloque : [bloque];
            const puedeIncorporar = f => puedeIncorporarPago(f, modelo);
            const mostradas = new Map();
            let montadas = new WeakMap(), gruposMontados = new WeakMap();
            const confirmaciones = new Set(), seleccionadas = new Set(), casillas = new Map();
            const elegible = f => Boolean(f.propuestaReserva && permiteAplicarReserva(f.propuestaReserva) || tienePagosPreparados(f));
            let vistaReserva = "todos";
            const pendiente = f => f.resumenReservas && !elegible(f) && (diferencias(f) || dudas(f));
            const porVista = f => vistaReserva === "todos" || (vistaReserva === "listas" ? elegible(f) : pendiente(f));
            const pestanas = elemento("div", "haku-cloudbeds-informes__pestanas");
            const botonesVista = new Map();
            if (hayReservas && !soloLectura) {
                pestanas.setAttribute("role", "group");
                pestanas.setAttribute("aria-label", "Estado de incorporación");
                for (const [valor, nombre] of [["todos", "Todas"], ["listas", "Listas"], ["revision", "Por revisar"]]) {
                    const boton = elemento("button");
                    boton.type = "button";
                    boton.addEventListener("click", () => { vistaReserva = valor; filtrar(); });
                    botonesVista.set(valor, {boton, nombre});
                    pestanas.append(boton);
                }
                controles.before(pestanas);
            }
            const seleccionable = f => Boolean(f.resumenReservas && !f.soloLectura && (f.propuestaReserva || ["dato_distinto", "falta", "por_verificar"].includes(f.proyecto.estado)));
            function actualizarSeleccion() {
                for (const f of seleccionadas) if (!seleccionable(f)) seleccionadas.delete(f);
                for (const [f, input] of casillas) {
                    input.checked = seleccionadas.has(f);
                    input.disabled = !seleccionable(f) || confirmaciones.size > 0;
                }
                const disponibles = filas.filter(elegible).length;
                incorporarTodas.textContent = `Revisar incorporación (${seleccionadas.size})`;
                for (const [valor, {boton, nombre}] of botonesVista) {
                    const cuenta = filas.filter(f => valor === "todos" || (valor === "listas" ? elegible(f) : pendiente(f))).length;
                    boton.textContent = `${nombre} · ${cuenta}`;
                    boton.setAttribute("aria-pressed", String(vistaReserva === valor));
                    boton.disabled = confirmaciones.size > 0;
                }
                incorporarTodas.disabled = !seleccionadas.size || confirmaciones.size > 0;
                desmarcarTodas.disabled = !seleccionadas.size || confirmaciones.size > 0;
                seleccionarTodas.disabled = !filas.some(seleccionable) || confirmaciones.size > 0;
                const listas = [...seleccionadas].filter(elegible).length;
                const pendientes = seleccionadas.size - listas;
                estadoSeleccion.textContent = seleccionadas.size
                    ? `${cantidad(seleccionadas.size, "reserva")} seleccionada${seleccionadas.size === 1 ? "" : "s"} · ${listas} lista${listas === 1 ? "" : "s"} para incorporar · ${pendientes} por revisar.`
                    : `${disponibles} listas para incorporar · Marca las reservas que quieras revisar.`;
            }
            function cambiarSeleccion() {
                seleccionLote = [];
                lote.hidden = true;
                actualizarSeleccion();
            }
            seleccionarTodas.addEventListener("click", () => {
                for (const f of filas) if (seleccionable(f) && porCategoria(f, tipos.value) && porEstado(f, filtros.value) && porVista(f)) seleccionadas.add(f);
                cambiarSeleccion();
            });
            desmarcarTodas.addEventListener("click", () => { seleccionadas.clear(); cambiarSeleccion(); });
            const actualizarConteo = () => {
                const cantidadVisible = visibles.reduce((n,b) => n + mostradas.get(b).length, 0);
                const cantidadMontada = visibles.slice(0, desde).reduce((n,b) => n + mostradas.get(b).length, 0);
                const conDiferencias = visibles.reduce((n,b) => n + mostradas.get(b).filter(diferencias).length, 0);
                conteo.textContent = `${cantidadMontada} de ${cantidadVisible} · ${conDiferencias} con diferencias`;
                actualizarSeleccion();
            };
            const bloquearCierre = (fila, ocupado) => {
                if (ocupado) confirmaciones.add(fila);
                else confirmaciones.delete(fila);
                cerrar.disabled = tipos.disabled = filtros.disabled = confirmaciones.size > 0;
                actualizarSeleccion();
                for (const control of resultados.querySelectorAll("button:not([disabled])")) {
                    if (fila === lote && ocupado) { control.disabled = true; control.dataset.bloqueadoPorLote = ""; }
                }
                if (fila === lote && !ocupado) {
                    for (const control of resultados.querySelectorAll("[data-bloqueado-por-lote]")) {
                        control.disabled = false;
                        delete control.dataset.bloqueadoPorLote;
                    }
                }
            };
            const montarRegistro = (fila, actualizar, enGrupo = false) => {
                if (!montadas.has(fila)) {
                    const registro = montarFila(fila, modelo, cliente, actualizar,
                        ocupado => bloquearCierre(fila, ocupado), enGrupo);
                    if (fila.resumenReservas) {
                        const resumen = registro.querySelector("summary");
                        resumen.classList.add("haku-cloudbeds-informes__reserva-seleccion");
                        const input = elemento("input", "haku-cloudbeds-informes__casilla");
                        input.type = "checkbox";
                        input.setAttribute("aria-label", `Seleccionar reserva de ${fila.titular || fila.id} · ${informes.cab(fila.cabana) || fila.cabanas?.map(informes.cab).join(", ")}`);
                        input.title = elegible(fila) ? "Seleccionar para incorporar" : seleccionable(fila)
                            ? "Seleccionar para revisar e incorporar" : motivoRevisionReserva(fila);
                        input.addEventListener("click", e => e.stopPropagation());
                        input.addEventListener("change", () => {
                            if (input.checked && seleccionable(fila)) seleccionadas.add(fila);
                            else seleccionadas.delete(fila);
                            cambiarSeleccion();
                        });
                        if (fila.soloLectura) resumen.style.paddingInlineStart = "8px";
                        else {
                            resumen.prepend(input);
                            casillas.set(fila, input);
                        }
                        actualizarSeleccion();
                    }
                    montadas.set(fila, registro);
                }
                return montadas.get(fila);
            };
            function montarGrupo(grupo) {
                if (!gruposMontados.has(grupo)) {
                    const primera = grupo[0];
                    const detalle = elemento("details", "haku-cloudbeds-informes__grupo");
                    const resumen = elemento("summary");
                    const identidad = elemento("span", "haku-cloudbeds-informes__identidad");
                    const fechas = [primera.entrada, primera.salida].filter(Boolean).map(informes.dia).join(" → ");
                    identidad.append(elemento("strong", "", partes(primera.titular || `#${primera.id}`, informes.cab(primera.cabana))),
                        elemento("small", "", fechas));
                    const estado = elemento("small", "haku-cloudbeds-informes__grupo-estado");
                    resumen.append(identidad, estado);
                    const contenido = elemento("div", "haku-cloudbeds-informes__grupo-pagos");
                    detalle.append(resumen, contenido);
                    let filasMontadas = [];
                    const actualizarGrupo = (filas = mostradas.get(grupo) || []) => {
                        const pendientes = filas.filter(puedeIncorporar).length;
                        const revisar = filas.filter(f => !puedeIncorporar(f) && (dudas(f) || diferencias(f))).length;
                        const soloPagos = filas.every(f => f.tipo === "pago");
                        const texto = partes(cantidad(filas.length, soloPagos ? "pago" : "movimiento"),
                            pendientes && `${pendientes} por incorporar`, revisar && `${revisar} por revisar`);
                        if (estado.textContent !== texto) estado.textContent = texto;
                    };
                    const actualizar = () => {
                        actualizarGrupo();
                        actualizarConteo();
                    };
                    const mostrarPagos = (filas = mostradas.get(grupo)) => {
                        if (!filas || filas.length === filasMontadas.length && filas.every((f, i) => f === filasMontadas[i])) return;
                        contenido.replaceChildren(...filas.map(f => montarRegistro(f, actualizar, true)));
                        filasMontadas = filas;
                    };
                    resumen.addEventListener("click", () => { if (!detalle.open) mostrarPagos(); });
                    detalle.addEventListener("toggle", () => { if (detalle.open) mostrarPagos(); });
                    gruposMontados.set(grupo, { detalle, actualizarGrupo, mostrarPagos });
                }
                const vista = gruposMontados.get(grupo);
                vista.actualizarGrupo();
                if (vista.detalle.open) vista.mostrarPagos();
                return vista.detalle;
            }
            function mostrarMas() {
                const lote = visibles.slice(desde, desde + 20);
                resultados.append(...lote.map(b => Array.isArray(b) ? montarGrupo(b) : montarRegistro(b, actualizarConteo)));
                desde += lote.length;
                mas.hidden = desde >= visibles.length;
                actualizarConteo();
            }
            function filtrar() {
                mostradas.clear();
                visibles = bloques.filter(b => {
                    const coinciden = filasDe(b).filter(f => porCategoria(f, tipos.value) && porEstado(f, filtros.value) && porVista(f));
                    if (!coinciden.length) return false;
                    mostradas.set(b, coinciden);
                    return true;
                });
                const hoy = new Intl.DateTimeFormat("sv-SE", {timeZone:"America/Santiago"}).format(new Date());
                const prioridad = b => mostradas.get(b).some(f => f.salida >= hoy && avisoHuespedes(f)) ? -1 :
                    mostradas.get(b).some(f => puedeIncorporar(f) || elegible(f)) ? 0 :
                    mostradas.get(b).some(diferencias) ? 1 : mostradas.get(b).some(dudas) ? 2 : 3;
                visibles.sort((a, b) => prioridad(a) - prioridad(b));
                desde = 0;
                resultados.replaceChildren();
                mostrarMas();
                if (!visibles.length) resultados.append(elemento("p", "haku-cloudbeds-informes__vacio", "No hay registros con esos filtros."));
            }
            let seleccionLote = [];
            const elegibles = () => filas.filter(f => seleccionadas.has(f) && elegible(f));
            const claveLote = f => JSON.stringify([f.id, f.cabana, f.entrada, f.propuestaReserva, (f.pagosLibroPreparados||[]).map(p=>[p.id,p.firma])]);
            incorporarTodas.addEventListener("click", () => {
                seleccionLote = elegibles();
                lote.hidden = false;
                confirmarLote.hidden = !seleccionLote.length;
                const pendientes = filas.filter(f => seleccionadas.has(f) && !elegible(f));
                listaLote.replaceChildren(...seleccionLote.map(f => {
                    const item = elemento("li", "", partes(f.titular, informes.cab(f.cabana), accionPreparada(f)));
                    if(f.revisionPagosLibro?.length)item.append(elemento("small","","Quedará pendiente: "+unico(f.revisionPagosLibro).join(" · ")));
                    if (f.redondeosLibro?.length) item.append(elemento("small", "", "Importe según Libro: " + f.redondeosLibro.map(c =>
                        `${c.campo} ${informes.pesos(c.cloudbeds)} → ${informes.pesos(c.libro)}`).join("; ")));
                    return item;
                }));
                for (const f of pendientes) {
                    const item = elemento("li", "haku-cloudbeds-informes__pendiente");
                    item.append(elemento("strong", "", partes(f.titular, informes.cab(f.cabana) || f.cabanas?.map(informes.cab).join(", "), "Requiere revisión")),
                        elemento("p", "", motivoRevisionReserva(f)));
                    listaLote.append(item);
                }
                confirmarLote.textContent = `Confirmar incorporación de ${cantidad(seleccionLote.length, "cambio")}`;
                estadoLote.textContent = seleccionLote.length
                    ? `${cantidad(seleccionLote.length, "cambio")} con respaldo para aplicar en Proyecto H.` + (pendientes.length ? ` ${cantidad(pendientes.length, "reserva")} requiere${pendientes.length === 1 ? "" : "n"} revisión y no se aplicará${pendientes.length === 1 ? "" : "n"} en esta confirmación.` : "")
                    : "Las reservas marcadas requieren revisión antes de incorporarse. Revisa el motivo de cada una:";
            });
            const volver = elemento("button", "", "Volver a la revisión");
            volver.type = "button";
            volver.addEventListener("click", () => { if (!confirmaciones.size) { lote.hidden = true; incorporarTodas.focus(); } });
            lote.append(volver);
            incorporarTodas.addEventListener("click", () => lote.scrollIntoView({block: "nearest"}));
            confirmarLote.addEventListener("click", async () => {
                if (!seleccionLote.length || confirmaciones.size) return;
                bloquearCierre(lote, true);
                confirmarLote.disabled = true;
                const aplicados = [], filasAplicadas = new Set();
                const descripciones = new Map(seleccionLote.map(f=>[f,partes(f.titular,informes.cab(f.cabana),accionPreparada(f))]));
                let recargado = false;
                try {
                    const vigente = await analizar([], cliente, null, modelo.documentos);
                    if (vigente.autor !== modelo.autor) throw new Error("Cambió la sesión. Vuelve a comparar.");
                    const nuevos = new Map(vigente.filas.filter(elegible).map(f => [claveLote(f), f]));
                    if (seleccionLote.some(f => !nuevos.has(claveLote(f)) || !elegible(f))) {
                        throw new Error("Cambió una reserva o su respaldo. Vuelve a comparar antes de incorporar.");
                    }
                    const propuestas = seleccionLote.map(f => f.propuestaReserva).filter(Boolean);
                    const datos = tipo => propuestas.filter(p => p.tipo === tipo).map(p => p.datos);
                    const tarifas = await Promise.all(datos("tarifa").map(async d => { const firma = await previsualizarTarifa(cliente, d); return {...d,...(firma !== null ? {firma_iva:firma} : {})}; }));
                    const crear = datos("crear");
                    if (crear.length) {
                        const {data,error} = await cliente.rpc("haiku_crear_lote_listado_cloudbeds_asistente_v2", {p_reservas:crear});
                        if (error) throw error;
                        if (Number(data?.cantidad_reservas) !== crear.length) throw new Error("No se pudo confirmar el resultado de las reservas nuevas.");
                        aplicados.push(...crear);
                        seleccionLote.filter(f => f.propuestaReserva?.tipo === "crear").forEach(f => filasAplicadas.add(f));
                    }
                    if (tarifas.length) {
                        const {data,error} = await cliente.rpc("haiku_aplicar_tarifas_cloudbeds_v1", {p_operaciones:tarifas});
                        if (error) throw error;
                        if (data?.ok !== true) throw new Error("No se pudo confirmar el ajuste de tarifas.");
                        aplicados.push(...tarifas);
                        seleccionLote.filter(f => f.propuestaReserva?.tipo === "tarifa").forEach(f => filasAplicadas.add(f));
                    }
                    for (const d of datos("confirmar")) {
                        const {error} = await cliente.rpc("haiku_cambiar_estado_estadia", {...d, p_hora:new Date().toISOString()});
                        if (error) throw error;
                        aplicados.push(d);
                        filasAplicadas.add(seleccionLote.find(f => f.propuestaReserva?.datos === d));
                    }
                    const conPagos=seleccionLote.filter(f=>tienePagosPreparados(f));
                    if(conPagos.length){
                        if(!modelo.preparacionPagosLibro?.confirmar)throw Error("La preparación de pagos ya no está disponible. Vuelve a generar el informe.");
                        const ids=conPagos.flatMap(f=>f.pagosLibroPreparados.map(p=>p.id));
                        const resultado=await modelo.preparacionPagosLibro.confirmar(ids);
                        const confirmados=new Set(resultado.ids||[]);
                        for(const f of conPagos)if(f.pagosLibroPreparados.every(p=>confirmados.has(p.id))){
                            if(!filasAplicadas.has(f))aplicados.push(f);
                            filasAplicadas.add(f);
                        }
                    }
                    estadoLote.textContent = `${cantidad(aplicados.length, "cambio")} aplicado${aplicados.length === 1 ? "" : "s"} en Proyecto H.`;
                } catch (error) {
                    estadoLote.textContent = partes(aplicados.length && `${aplicados.length} cambios aplicados`,
                        error?.message || "No se pudo completar la incorporación.");
                } finally {
                    if (aplicados.length) root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
                    for (const f of filasAplicadas) seleccionadas.delete(f);
                    if (filasAplicadas.size) {
                        listaLote.replaceChildren(...[...filasAplicadas].filter(Boolean).map(f => elemento("li", "haku-cloudbeds-informes__aplicado", "Aplicado · " + descripciones.get(f))));
                        const pendientes = filas.filter(f => seleccionadas.has(f));
                        if (pendientes.length) {
                            const resto = elemento("li", "", `${cantidad(pendientes.length,"reserva")} pendiente${pendientes.length === 1 ? "" : "s"}; no se modificaron.`);
                            listaLote.append(resto);
                        }
                    }
                    try {
                        const despues = await analizar([], cliente, null, modelo.documentos);
                        if (despues.autor !== modelo.autor) throw new Error();
                        for (let i = 0; i < filas.length; ++i) Object.assign(filas[i], despues.filas[i]);
                        if(!modelo.preparacionPagosLibro?.pendiente?.())modelo.preparacionPagosLibro=despues.preparacionPagosLibro;
                        montadas = new WeakMap();
                        gruposMontados = new WeakMap();
                        casillas.clear();
                        filtrar();
                        recargado = true;
                    } catch (_) {}
                    if (aplicados.length) void Promise.resolve(root.haikuSincronizarReservasSupabase?.()).catch(()=>{});
                    if (!recargado) estadoLote.textContent += " Reabre el informe para consultar el resultado actual.";
                    seleccionLote = [];
                    confirmarLote.hidden = true;
                    confirmarLote.disabled = false;
                    bloquearCierre(lote, false);
                }
            });
            tipos.addEventListener("change", filtrar);
            filtros.addEventListener("change", filtrar);
            mas.addEventListener("click", mostrarMas);
            filtrar();
        } else if (!errores.length) articulo.append(elemento("p", "haku-cloudbeds-informes__vacio", "Los archivos reconocidos no contienen filas en el período exportado."));
        vista.append(articulo);
        contenedor.replaceChildren(anfitrion);
    }

    // Las revalidaciones internas de informes abiertos no deben sustituir un
    // listado más reciente ni trasladar un cotejo a otra cuenta o copia del Libro.
    root.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1 = Object.freeze({
        analizar: analizarAdjunto,
        montar
    });
})(window);
