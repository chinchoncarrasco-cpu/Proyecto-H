// ========================================
// HAKU · SERVICIOS + NOTAS DEL LIBRO V2
// - Separa servicios reales de notas operativas.
// - Puede inferir fecha/personas sólo cuando la operación lo hace inequívoco.
// - Nunca adivina tipo de tinaja ni fecha en estadías de varias noches.
// - Servicios y notas se revalidan y se guardan en una sola transacción.
// ========================================
(function (root) {
    "use strict";

    if (!root.document || root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2) return;

    const MESES = Object.freeze({
        enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6,
        julio: 7, agosto: 8, septiembre: 9, setiembre: 9, octubre: 10,
        noviembre: 11, diciembre: 12
    });
    const DIAS = Object.freeze({ domingo: 0, dom: 0, lunes: 1, lun: 1, martes: 2, mar: 2, miercoles: 3, mie: 3, jueves: 4, jue: 4, viernes: 5, vie: 5, sabado: 6, sab: 6 });
    const PREFIJOS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
    let ocupado = false;
    const nochesPorVista = new WeakMap();
    const estadosPorVista = new WeakMap();
    const CODIGOS_MANUALES = Object.freeze(['tinajaTonel', 'tinajaJacuzzi', 'masajeTerapeutico30',
        'masajeTerapeutico60', 'masajeDescontracturante30', 'masajeDescontracturante60', 'lateCheckout']);
    const motivoCortesiaLate = 'Cortesía indicada en el Libro.';

    function normalizar(valor) {
        return String(valor || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/\s+/g, " ")
            .trim();
    }

    const promocionReserva = reserva => root.HAIKU_LIBRO_SEMANTICA?.promocionReserva?.(reserva?.texto_original) || null;
    const descripcionPromo = 'Promo Haku: 10% de descuento y 1 hora de tinaja caliente de cortesía, Jacuzzi o Tonel. El descuento se verifica sobre la tarifa registrada; no se aplica por segunda vez.';

    function iso(y, m, d) {
        const yy = Number(y), mm = Number(m), dd = Number(d);
        const fecha = new Date(Date.UTC(yy, mm - 1, dd));
        if (fecha.getUTCFullYear() !== yy || fecha.getUTCMonth() !== mm - 1 || fecha.getUTCDate() !== dd) return null;
        return `${String(yy).padStart(4, "0")}-${String(mm).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
    }

    function sumarDias(fecha, dias) {
        const d = new Date(`${fecha}T12:00:00Z`);
        d.setUTCDate(d.getUTCDate() + dias);
        return d.toISOString().slice(0, 10);
    }

    function diferenciaDias(inicio, fin) {
        if (!inicio || !fin) return null;
        const a = Date.parse(`${inicio}T12:00:00Z`), b = Date.parse(`${fin}T12:00:00Z`);
        if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
        return Math.round((b - a) / 86400000);
    }

    function rangoDesdeTexto(texto) {
        const t = normalizar(texto);
        const fechas = [...t.matchAll(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/g)].map(m => {
            let y = Number(m[3]);
            if (y < 100) y += 2000;
            return iso(y, Number(m[2]), Number(m[1]));
        }).filter(Boolean);
        if (fechas.length >= 2) return { desde: fechas[0], hasta: fechas[1] };
        if (fechas.length === 1) return { desde: fechas[0], hasta: fechas[0] };
        const mes = t.match(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+(?:de\s+)?(20\d{2})\b/);
        if (!mes) return null;
        const numero = MESES[mes[1]], year = Number(mes[2]);
        const ultimo = new Date(Date.UTC(year, numero, 0)).getUTCDate();
        return { desde: iso(year, numero, 1), hasta: iso(year, numero, ultimo) };
    }

    function esConsultaServicios(texto) {
        const t = normalizar(texto);
        if (!/\blibro\b/.test(t)) return false;
        if (!/\bservicios?\b|\btinajas?\b|\bjacuzzi\b|\bmasajes?\b|\blate[\s-]*(?:check[\s-]*)?out\b|\bcamas?\s+adicional(?:es)?\b|\bcunas?\b/.test(t)) return false;
        return /\brevisa|revisar|busca|buscar|lista|listar|muestra|mostrar|compara|comparar|pasa|pasar|agrega|agregar|incorpora|incorporar|registra|registrar|servicios?\b/.test(t);
    }

    function quiereIncorporar(texto) {
        return /\b(?:pasa|pasar|pasalos|pasalas|agrega|agregar|agregalos|agregalas|incorpora|incorporar|incorporalos|incorporalas|registra|registrar|registralos|registralas)\b/.test(normalizar(texto));
    }

    function hojasDelRango(nombres, desde, hasta) {
        const hojas = [];
        let cursor = `${desde.slice(0, 7)}-01`;
        const fin = `${hasta.slice(0, 7)}-01`;
        while (cursor <= fin) {
            const mes = Number(cursor.slice(5, 7)), yy = cursor.slice(2, 4), clave = `${PREFIJOS[mes - 1]}${yy}`;
            const hoja = nombres.find(h => normalizar(h).replace(/\s/g, "") === clave);
            if (!hoja) throw new Error(`No encuentro la hoja ${clave} en el Libro cargado.`);
            hojas.push(hoja);
            const d = new Date(`${cursor}T12:00:00Z`); d.setUTCMonth(d.getUTCMonth() + 1);
            cursor = d.toISOString().slice(0, 7) + "-01";
        }
        return [...new Set(hojas)];
    }

    function solapa(reserva, desde, hasta) {
        return Boolean(reserva?.fecha_checkin && reserva?.fecha_checkout && reserva.fecha_checkin <= hasta && reserva.fecha_checkout >= desde);
    }

    function hashCorto(texto) {
        let h = 2166136261;
        for (const ch of String(texto || "")) { h ^= ch.codePointAt(0); h = Math.imul(h, 16777619); }
        return (h >>> 0).toString(36);
    }

    function claveServicio(reserva, servicio) {
        const identidadReserva = [reserva?.titular, reserva?.rut_documento, reserva?.cabana,
            reserva?.fecha_checkin, reserva?.fecha_checkout].map(normalizar).join(":");
        const grupo = servicio?.grupo_masaje_v1;
        if (grupo?.agrupado || grupo?.ocurrencia_repetida) {
            const origen = grupo.origen || reserva?.coordenadas_origen || {};
            const evidencia = JSON.stringify([origen.hoja || '', origen.celda || '', origen.merge || null,
                grupo.fragmentos.map(f => [f.texto, f.inicio, f.fin, f.separador_anterior])]);
            return `srv:${hashCorto(`${identidadReserva}:masaje:grupo-v1:${evidencia}`)}`;
        }
        return `srv:${hashCorto(`${identidadReserva}:${servicio?.concepto || "servicio"}:${normalizar(servicio?.texto_original)}`)}`;
    }

    function claveNota(reserva, texto) {
        const origen = reserva?.coordenadas_origen || {};
        return `nota:${hashCorto(`${origen.hoja || reserva?.hoja || "libro"}:${origen.celda || reserva?.id || "fila"}:${normalizar(texto)}`)}`;
    }

    function depurarServicios(reserva) {
        const grupos = new Map(), semantica = root.HAIKU_LIBRO_SEMANTICA;
        const candidatos = [
            ...(Array.isArray(reserva?.servicios) ? reserva.servicios : []),
            ...(Array.isArray(reserva?.menciones_servicio) ? reserva.menciones_servicio : [])
        ].map(s=>{
            if (s?.concepto === 'masaje' && s.semantica !== 'NO_SERVICIO' && (s.conceptos?.length ?? 1) === 1 &&
                semantica?.esNotaPrecaucionMasaje?.(s.fragmento_original || s.texto_original))
                return { ...s, semantica:'NO_SERVICIO', clasificacion:'nota', intencion_operativa:false };
            // El historial puede conservar la clasificación anterior de una
            // solicitud de cuna. Releer su evidencia antes de exigir aprobación.
            if(s?.semantica==='AMBIGUO'&&s.concepto==='cuna'&&
                (s.monto==null||Number(s.monto)===0)&&s.intencion_cobro!=='cobrable'&&
                (s.origen_campo||s.evidencia_origen?.origen_campo||'notas_reserva')!=='servicios'){
                const canon=semantica?.clasificarFragmentoServicio?.(s.fragmento_original||s.texto_original||'',{origen_campo:'notas_reserva'});
                if(canon?.semantica==='NO_SERVICIO')return {...s,semantica:'NO_SERVICIO',clasificacion:'nota',intencion_operativa:false};
            }
            return s;
        });
        for (const original of candidatos) {
            const texto = original?.fragmento_original || original?.texto_original || "";
            let expandidos = [original];
            if (!original?.semantica && typeof semantica?.clasificarFragmentoServicio === "function") {
                const contexto = {
                    origen_campo: original?.origen_campo || original?.evidencia_origen?.origen_campo || "notas_reserva",
                    estado_reserva: reserva?.estado_reserva,
                    cancelada: reserva?.cancelada === true,
                    coordenadas_origen: reserva?.coordenadas_origen
                };
                const canon = semantica.clasificarFragmentoServicio(texto, contexto);
                if (canon.conceptos.length === 1 && canon.conceptos[0] === 'masaje' && typeof semantica.servicios === 'function') {
                    expandidos = semantica.servicios(texto, contexto).map(s => ({ ...original, ...s }));
                } else {
                const unidades = canon.unidadesServicio.length ? canon.unidadesServicio : [{ concepto: canon.conceptos[0] || original?.concepto,
                    texto, cantidad: 1, hora: original?.hora || null, hora_fin: original?.hora_fin || null, intencion_financiera: "NO_DETERMINADA" }];
                expandidos = unidades.map((unidad, indice) => ({ ...original, concepto: unidad.concepto, conceptos: canon.conceptos,
                    texto_original: unidad.texto || texto, fragmento_original: texto, semantica: canon.semantica,
                    evidencias_semanticas: canon.evidencias, unidad_indice: indice, cantidad: unidad.cantidad,
                    hora: unidad.hora || original?.hora || null, hora_fin: unidad.hora_fin || original?.hora_fin || null,
                    tipo: unidad.tipo ?? null, duracion_minutos: unidad.duracion_minutos ?? null,
                    simultaneo: unidad.simultaneo === true,
                    profesionales: Array.isArray(unidad.profesionales) ? [...unidad.profesionales] : [],
                    asignacion_profesional: unidad.asignacion_profesional ?? null,
                    marcadores_distribucion: Array.isArray(unidad.marcadores_distribucion) ? [...unidad.marcadores_distribucion] : [],
                    modalidad_horario: unidad.modalidad_horario ?? null,
                    texto_fuente_completo: unidad.texto_fuente_completo || texto, unidad_servicio: unidad,
                    intencion_cobro: ({ CORTESIA: "cortesia", COBRABLE: "cobrable", NO_DETERMINADA: "no_determinada" })[unidad.intencion_financiera] || original?.intencion_cobro || "no_determinada" }));
                }
            }
            for (const servicio of expandidos) {
                const key = [normalizar(servicio?.fragmento_original || servicio?.texto_original), servicio?.concepto || "", servicio?.unidad_indice ?? "",
                    servicio?.hora || "", servicio?.hora_fin || "", servicio?.semantica || ""].join("|");
                if (!grupos.has(key)) grupos.set(key, servicio);
            }
        }
        return [...grupos.values()];
    }

    // Agrupa las tres evidencias de UNA tinaja: 1h cortesía, reserva de
    // 2h continuas y 1h extra por pagar $30.000. Si falta algo, no agrupar.
    function agruparTinajaPromoMixta(reserva, candidatos) {
        const esTinaja = s => s?.semantica === 'SERVICIO_REAL' &&
            ['tinaja','tonel','jacuzzi'].includes(normalizar(s.concepto));
        const tinajas = candidatos.filter(esTinaja);
        if (tinajas.length !== 3 || candidatos.some(s =>
            ['tinaja','tonel','jacuzzi'].includes(normalizar(s?.concepto)) && !esTinaja(s))) return candidatos;
        const cortesia = tinajas.filter(s => s.intencion_cobro === 'cortesia' &&
            /\b(?:1|una)\s*(?:hora|hr|hra?s?)\b/.test(normalizar(s.texto_original)));
        const pagados = tinajas.filter(s => s.intencion_cobro === 'cobrable' &&
            /\b(?:x|por)\s+(?:pagar|cobrar)\b/.test(normalizar(s.texto_original)));
        const horarios = tinajas.filter(s => s.intencion_cobro === 'no_determinada' &&
            /^\d{2}:\d{2}$/.test(s.hora || '') && /^\d{2}:\d{2}$/.test(s.hora_fin || ''));
        if (cortesia.length !== 1 || pagados.length !== 1 || horarios.length !== 1 ||
            new Set([cortesia[0],pagados[0],horarios[0]]).size !== 3) return candidatos;
        const [regalada,cobro,horario] = [cortesia[0],pagados[0],horarios[0]];
        if (minutosHora(horario.hora_fin)-minutosHora(horario.hora) !== 120 ||
            !/\b(?:dos|2)\s*(?:horas?|hra?s?)\b/.test(normalizar(horario.texto_original))) return candidatos;
        const importes = [...normalizar(cobro.texto_original)
            .matchAll(/\b(?:clp\s*\$?\s*|\$\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{4,6})\b/g)]
            .map(m=>Number(m[1].replace(/[.,]/g,'')));
        if (importes.length !== 1 || importes[0] !== 30000) return candidatos;
        if (tinajas.some(s => s.cantidad !== 1 || s.monto != null && s.monto !== 0 ||
            s.hora && s !== horario && s.hora !== horario.hora ||
            s.hora_fin && s !== horario && s.hora_fin !== horario.hora_fin)) return candidatos;
        const tipos = new Set(tinajas.map(s=>normalizar(s.concepto)).filter(c=>c!=='tinaja'));
        if (tipos.size > 1) return candidatos;
        const partes = [regalada.texto_original,horario.texto_original,cobro.texto_original];
        const tipo = tipos.size ? [...tipos][0] : 'tinaja';
        const agregado = {
            ...horario,concepto:tipo,conceptos:[tipo],texto_original:partes.join(' // '),
            fragmento_original:partes.join(' // '),texto_fuente_completo:partes.join(' // '),
            cantidad:2,monto:30000,intencion_cobro:'cobrable',pendiente:true,cortesia:false,
            evidencia_origen:{...horario.evidencia_origen,pendiente_pago:true,cortesia:false},
            promoTinajaMixta:Object.freeze({version:1,horas_cortesia:1,horas_cobrables:1,
                total:30000,inicio:horario.hora,fin:horario.hora_fin,fragmentos:partes,
                promo_haiku:Boolean(promocionReserva(reserva))})
        };
        const result=[],first=candidatos.indexOf(regalada);
        for(let i=0;i<candidatos.length;i++){
            if (i===first) result.push(agregado);
            if (!tinajas.includes(candidatos[i])) result.push(candidatos[i]);
        }
        return result;
    }

    function fragmentosReserva(texto) {
        const campos = root.HAIKU_LIBRO_SEMANTICA?.separarCampos?.(texto) ||
            String(texto || "").split(/\s*\/+\s*|\r?\n/).map(x => x.trim()).filter(Boolean);
        return campos.flatMap(x => x.split(';').map(y => y.trim()).filter(Boolean));
    }

    // Una compensación sin agenda y el único horario de tinaja de las mismas
    // notas describen una prestación. Con dos agendas o duración extra, revisar.
    function agruparCortesiaConHorario(candidatos){
        const tinajas=candidatos.filter(s=>s.semantica==='SERVICIO_REAL'&&esTinajaServicio(s));
        if(tinajas.length!==2||tinajas.some(s=>s.origen_campo!=='notas_reserva'||Number(s.cantidad)!==1))return candidatos;
        const regalo=tinajas.find(s=>s.intencion_cobro==='cortesia'&&!s.hora&&!s.hora_fin&&
            !/\b(?:coordinar|pendiente|confirmar|extra|adicional)\b/.test(normalizar(s.texto_original)));
        const agenda=tinajas.find(s=>s!==regalo&&s.intencion_cobro==='no_determinada'&&s.hora&&!s.hora_fin&&
            /^(?:jacuzzi|tonel|tinaja)(?:\s+de\s+madera)?\s+(?:a\s+las\s+)?(?:[01]?\d|2[0-3])[:.,][0-5]\d(?:\s*hra?s?)?\.?$/.test(normalizar(s.texto_original)));
        if(!regalo||!agenda||[regalo,agenda].some(s=>s.monto!=null&&Number(s.monto)>0)||
            regalo.concepto!=='tinaja'&&regalo.concepto!==agenda.concepto)return candidatos;
        const texto=[regalo.texto_original,agenda.texto_original].join(' // ');
        const unica={...agenda,texto_original:texto,fragmento_original:texto,cortesia:true,intencion_cobro:'cortesia',
            evidencia_origen:{...agenda.evidencia_origen,cortesia:true}};
        return candidatos.filter(s=>s!==regalo).map(s=>s===agenda?unica:s);
    }

    function textoNotaBatas(fragmento) {
        const m = String(fragmento || "").match(/\b(?:dejar\s+(?:(?:[1-9]\d?|una|dos|tres|cuatro)\s+)?batas?(?:\s+en\s+(?:la\s+)?caba(?:n|ñ)a(?:s)?)?|batas?\s+entregadas?)\b/i);
        return m ? m[0].replace(/^./, x => x.toUpperCase()) : null;
    }

    function esNotaConocida(fragmento) {
        const t = normalizar(fragmento);
        return /lista\s+arcoiris|huesped\s+frecuente|trato\s+especial|iva\s+descontad|solicita?r?\s+factura|promo\s+(?:haiku|haku)|voucher\s+regalo|pedir.{0,30}(?:documento|pasaporte|dni|rut)|presentar.{0,30}(?:documento|pasaporte|dni|rut)|solicitar.{0,30}(?:documento|pasaporte|dni|rut)|\bno\s+mover\b|sacacorchos?|juegos?\s+de\s+mesa|articulos?\s+de\s+asado|cenicero|paraguas|trapero|prest(?:a|ado|ados|ada|adas)|batas\s+en\s+caba/.test(t) ||
            /^(?:pedir|solicitar)\s+(?:(?:el|la)\s+)?(?:telefono|tlf|correo|e-?mail)\b|^cortesia\s+(?:de\s+)?(?:espumante|chocolates?|desayuno)\b|^aseo\s+express\s+realizado\b|\b(?:entreg(?:a|ado|ada)|carbon\s+entregado)\b[^/]*\bcarbon\b|^(\d+\s+)?carbon\s+entregado\b/.test(t);
    }

    function notaImportante(texto) {
        const t = normalizar(texto);
        return /lista\s+arcoiris|huesped\s+frecuente|trato\s+especial|dejar\s+batas|documento|pasaporte|\bdni\b|\brut\b|factura|\bno\s+mover\b|sacacorchos|juegos?\s+de\s+mesa|articulos?\s+de\s+asado|cenicero|paraguas|trapero|prest/.test(t);
    }

    function intencionCobroServicio(servicio) {
        if (["cortesia", "cobrable", "no_determinada"].includes(servicio?.intencion_cobro)) return servicio.intencion_cobro;
        const analizar = root.HAIKU_LIBRO_SEMANTICA?.clasificarIntencionFinanciera;
        const canon = typeof analizar === "function" ? analizar(servicio?.fragmento_original || servicio?.texto_original) : null;
        return ({ CORTESIA: "cortesia", COBRABLE: "cobrable", NO_DETERMINADA: "no_determinada" })[canon?.intencion] || "no_determinada";
    }

    function extraerNotasReserva(reserva, servicios) {
        const notas = [];
        const fragmentosServicio = new Set((servicios || []).flatMap(s => [s?.fragmento_original, s?.texto_original]).map(normalizar).filter(Boolean));
        for (const frag of fragmentosReserva(reserva?.texto_original)) {
            const batas = textoNotaBatas(frag);
            if (batas) notas.push(batas);
            if (fragmentosServicio.has(normalizar(frag))) continue;
            if (esNotaConocida(frag)) notas.push(frag);
        }
        const unicas = new Map();
        for (const texto of notas.map(x => String(x || "").trim()).filter(Boolean)) {
            const k = normalizar(texto);
            if (!unicas.has(k)) unicas.set(k, texto);
        }
        return [...unicas.values()];
    }

    const entradasHistorial=new WeakMap(),fuentesPorVista=new WeakMap();
    const claveFicha=r=>[normalizar(r?.titular),Number(r?.cabana),r?.fecha_checkin,r?.fecha_checkout].join('|');
    async function leerLibro(texto, conservarConsulta = false) {
        let libro = root.HAIKU_LIBRO_RESERVA_V1;
        if (!libro) throw new Error("Abre Libro de Reserva y carga un XLSX primero.");
        const focal=entradasHistorial.get(texto);
        // Cada lectura focal usa una copia coherente. Una nueva versión del
        // archivo no invalida el formulario: al confirmar se relee ESTA ficha.
        if ((conservarConsulta || focal) && libro.crearLectura) libro = await libro.crearLectura();
        await libro.listo();
        const estado = libro.estado();
        if (!estado?.cargado) throw new Error("Carga primero un XLSX en Libro de Reserva.");
        const rango = rangoDesdeTexto(focal?.descripcion||texto);
        if (!rango) throw new Error("Indica un mes con año o una fecha para revisar los servicios del Libro.");
        const hojas = hojasDelRango(libro.listarHojas(), rango.desde, rango.hasta);
        const reservas = [];
        for (const hoja of hojas) {
            const data = await libro.consultarHoja(hoja);
            for (const r of Array.isArray(data?.reservas) ? data.reservas : []) if (solapa(r, rango.desde, rango.hasta)) reservas.push(r);
        }
        const reservasMesAnterior = new Set();
        if (!focal) {
            const anterior = sumarDias(rango.desde.slice(0, 7) + '-01', -1);
            for (const r of reservas) if (r.fecha_checkin <= anterior) reservasMesAnterior.add(r);
            const clave = PREFIJOS[Number(anterior.slice(5, 7)) - 1] + anterior.slice(2, 4);
            const hoja = libro.listarHojas().find(h => normalizar(h).replace(/\s/g, '') === clave);
            if (hoja) {
                const vistas = new Set(reservas.map(claveFicha));
                const data = await libro.consultarHoja(hoja);
                for (const r of data?.reservas || []) {
                    const identidad = claveFicha(r);
                    if (!solapa(r, rango.desde, rango.hasta) || vistas.has(identidad)) continue;
                    vistas.add(identidad); reservasMesAnterior.add(r); reservas.push(r);
                }
                hojas.unshift(hoja);
            }
        }
        if(focal){
            if(libro.estado().generacion!==estado.generacion)throw Error('Esta lectura del Libro cambió. Tus datos siguen aquí; vuelve a confirmar para comprobar esta reserva.');
            const seleccion=[];
            for(const clave of focal.claves){
                const matches=reservas.filter(r=>claveFicha(r)===clave);
                if(matches.length!==1)throw Error('Esta reserva cambió de fechas, ya no aparece o no es única en el Libro. Conservé tu revisión; comprueba esta reserva antes de guardar.');
                seleccion.push(matches[0]);
            }
            reservas.splice(0,reservas.length,...seleccion);
        }
        return { ...rango, hojas, reservas, reservasMesAnterior, archivo: estado.nombre, generacion: estado.generacion, version_libro: estado.version || null, revision_focal:Boolean(focal) };
    }

    function fuenteHistorial({reservas,generacion,aprobacionManual=false,alVolver,alGuardar,idsIngreso}={}){
        if(!Array.isArray(reservas)||!reservas.length||generacion==null)throw Error('No hay fichas identificadas para revisar servicios.');
        if(aprobacionManual && (!esAdministrador() || reservas.length!==1))throw Error('La aprobación manual requiere un administrador y una sola reserva.');
        const fechas=reservas.flatMap(r=>[r.fecha_checkin,r.fecha_checkout]).filter(f=>/^\d{4}-\d{2}-\d{2}$/.test(f||'')).sort();
        if(!fechas.length)throw Error('No hay fechas verificables para revisar servicios.');
        const formato=f=>f.split('-').reverse().join('/');
        const descripcion=`Libro: compara servicios del ${formato(fechas[0])} al ${formato(fechas.at(-1))}`;
        const fuente=Object.freeze({descripcion});
        entradasHistorial.set(fuente,{descripcion,generacion,aprobacionManual,alVolver,alGuardar,
            claves:[...new Set(reservas.map(claveFicha))],idsIngreso:idsIngreso&&new Set(idsIngreso)});
        return fuente;
    }
    function notificarGuardadoHistorial(fuente){
        const alGuardar=entradasHistorial.get(fuente)?.alGuardar;
        if(alGuardar)void Promise.resolve().then(alGuardar).catch(error=>{
            console.warn('HAIKU · No pude actualizar los pendientes después del guardado:',error);
        });
    }
    async function prepararHistorial(scope){
        return construir(fuenteHistorial(scope));
    }
    async function prepararServicioEnLinea(scope,id,estadiaId,{paraLote=false}={}){
        const fuente=fuenteHistorial(scope),cliente=root.haikuSupabase;
        const permiso=()=>root.haikuTienePermiso?.('servicios.crear')===true;
        const vigente=()=>root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion===scope.generacion;
        const leer=async()=>{
            if(!permiso())throw Error('No tienes permiso para incorporar servicios.');
            if(!vigente())throw Error('El Libro cambió. Vuelve a comparar.');
            const plan=await construir(fuente);
            const item=plan.items.find(x=>x.item_id===id&&x.payload?.estadia_id===estadiaId);
            if(!vigente())throw Error('El Libro cambió. Vuelve a comparar.');
            return item;
        };
        const listo=x=>x?.kind==='servicio'&&x.estado==='listo'&&x.semantica==='SERVICIO_REAL'&&x.completitud==='COMPLETO'&&x.payload;
        const inicial=await leer();
        if(!listo(inicial))throw Error('El servicio ya existe o sus datos requieren revisión.');
        const firma=firmaConfirmacionServicio(inicial),operacion=uuid();
        let enviada=false;
        const total=inicial.precio?.total;
        return {firma,texto:[inicial.mapa?.nombre,inicial.hora,total!=null?`$${Number(total).toLocaleString('es-CL')}`:null].filter(Boolean).join(' · '),guardar:async()=>{
            if(!enviada){
                const actual=await leer();
                if(!listo(actual)||firmaConfirmacionServicio(actual)!==firma)throw Error('El servicio cambió. Vuelve a comparar.');
            }
            if(!permiso())throw Error('No tienes permiso para incorporar servicios.');
            if(!vigente())throw Error('El Libro cambió. Vuelve a comparar.');
            enviada=true;
            const {data,error}=await cliente.rpc('haiku_importar_libro_operaciones_v2',{
                p_operacion_id:operacion,p_servicios:[inicial.payload],p_notas:[]});
            if(error)throw Error(mensajeErrorIncorporacion(error));
            if(!data?.ok)throw Error('Proyecto H no confirmó la incorporación del servicio.');
            if (paraLote) {
                if (![0,1].includes(data.servicios_creados)) throw Error('Proyecto H no confirmó el resultado del servicio.');
                return data.servicios_creados===1 ? 'incorporado' : 'ya_coincide';
            }
            return data.servicios_creados===1?'Servicio incorporado en Proyecto H.':'Servicio ya registrado en Proyecto H.';
        }};
    }
    async function abrirRevisionHistorial(out,scope={}){
        if(!out)throw Error('No hay una vista para revisar servicios.');
        const fuente=fuenteHistorial(scope);
        const plan=await construir(fuente);await renderizar(plan,out,fuente);return plan;
    }

    function canonDocumento(v) { return normalizar(v).replace(/[^a-z0-9]/g, "").replace(/^0+/, ""); }
    function canonTelefono(v) { return String(v || "").replace(/\D/g, "").slice(-8); }

    function mismaPersona(libro, sistema) {
        const nombre = root.HAIKU_LIBRO_SEMANTICA?.mismaPersona?.(libro?.titular,sistema?.titular_nombre) ??
            normalizar(libro?.titular) === normalizar(sistema?.titular_nombre);
        const docA = canonDocumento(libro?.rut_documento), docB = canonDocumento(sistema?.titular_numero_documento);
        const mailA = normalizar(libro?.correo), mailB = normalizar(sistema?.correo_contacto);
        const telA = canonTelefono(libro?.telefono), telB = canonTelefono(sistema?.telefono_contacto);
        const fuerte = Boolean((docA && docB && docA === docB) || (mailA && mailB && mailA === mailB) || (telA.length >= 8 && telB.length >= 8 && telA === telB));
        return { nombre, fuerte, compatible: nombre || fuerte, documentoDifiere: Boolean(docA && docB && docA !== docB) };
    }

    async function cargarSistema(desde, hasta, cliente) {
        const { data: estadias, error: e1 } = await cliente.from("reserva_estadias")
            .select("id,reserva_id,cabana_id,fecha_ingreso,fecha_salida,tipo_estadia,estado_estadia")
            .lte("fecha_ingreso", hasta).gte("fecha_salida", desde);
        if (e1) throw e1;
        const activas = (estadias || []).filter(e => !/cancelad|no_show/i.test(String(e.estado_estadia || "")));
        const reservaIds = [...new Set(activas.map(e => e.reserva_id).filter(Boolean))];
        const cabanaIds = [...new Set(activas.map(e => e.cabana_id).filter(Boolean))];
        const [reservasResp, cabanasResp] = await Promise.all([
            reservaIds.length ? cliente.from("reservas").select("id,titular_nombre,titular_numero_documento,correo_contacto,telefono_contacto,estado_reserva").in("id", reservaIds) : Promise.resolve({ data: [], error: null }),
            cabanaIds.length ? cliente.from("cabanas").select("id,numero").in("id", cabanaIds) : Promise.resolve({ data: [], error: null })
        ]);
        if (reservasResp.error) throw reservasResp.error;
        if (cabanasResp.error) throw cabanasResp.error;
        const reservas = new Map((reservasResp.data || []).filter(r => !/cancelad|no_show/i.test(String(r.estado_reserva || ""))).map(r => [r.id, r]));
        const cabanas = new Map((cabanasResp.data || []).map(c => [c.id, c.numero]));
        // Mantener el ID de estadía: el ID de reserva ya está en reserva_id.
        return activas.map(e => ({ ...(reservas.get(e.reserva_id) || {}), ...e, cabana_numero: cabanas.get(e.cabana_id) })).filter(e => reservas.has(e.reserva_id));
    }

    function asociarReserva(libro, sistema) {
        const exactas = sistema.filter(s => Number(s.cabana_numero) === Number(libro.cabana) && s.fecha_ingreso === libro.fecha_checkin && s.fecha_salida === libro.fecha_checkout);
        const compatibles = exactas.filter(s => mismaPersona(libro, s).compatible);
        if (compatibles.length === 1) {
            const persona = mismaPersona(libro, compatibles[0]);
            return { estado: "asociada", sistema: compatibles[0], nota: persona.documentoDifiere ? "Asociada por nombre + CAB + fechas; el documento difiere, pero no se crea otra reserva." : null };
        }
        if (compatibles.length > 1) return { estado: "revisar", motivo: "Hay más de una reserva compatible con el mismo huésped, CAB y fechas." };
        if (exactas.length === 1) return { estado: "revisar", motivo: "Coinciden CAB y fechas, pero la identidad no permite asociarla con seguridad." };
        if (exactas.length > 1) return { estado: "revisar", motivo: "Hay varias reservas en Proyecto H con la misma CAB y fechas." };
        return { estado: "revisar", motivo: "No encontré una reserva de Proyecto H con la misma CAB y fechas." };
    }

    function textoSinHorasParaFecha(texto) {
        // Un reloj declarado por contexto o sufijo no es una fecha dd.mm.
        const quitarHoras = root.HAIKU_LIBRO_SEMANTICA?.textoSinHorasParaFecha;
        if (quitarHoras) return quitarHoras(texto);
        return normalizar(texto)
            .replace(/[\u2010-\u2015\u2212\uFE63\uFF0D]/g, "-")
            .replace(/\b(?:a|desde|hasta)\s+las?\s+(?:[01]?\d|2[0-3])[:.,][0-5]\d\b|\b(?:1[0-2]|0?[1-9])[:.,][0-5]\d\s*(?:am|pm)\b|\b(?:[01]?\d|2[0-3])[:.,][0-5]\d\s*(?:hra?s?|hs|h)\b/g, " ");
    }

    function fechaExplicita(texto, reserva) {
        const t = textoSinHorasParaFecha(texto);
        const completa = t.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})\b/);
        if (completa) {
            let y = Number(completa[3]); if (y < 100) y += 2000;
            return iso(y, Number(completa[2]), Number(completa[1]));
        }
        const parcial = t.match(/\b(\d{1,2})[-/.](\d{1,2})(?![-/.]\d)\b/);
        if (parcial) return /^\d{4}-\d{2}-\d{2}$/.test(reserva.fecha_checkin || "")
            ? iso(Number(reserva.fecha_checkin.slice(0, 4)), Number(parcial[2]), Number(parcial[1])) : null;
        const dia = Object.keys(DIAS).find(nombre => new RegExp(`\\b${nombre}\\b`).test(t));
        if (!dia || !reserva.fecha_checkin || !reserva.fecha_checkout) return null;
        const candidatas = [];
        for (let d = reserva.fecha_checkin; d <= reserva.fecha_checkout; d = sumarDias(d, 1)) if (new Date(`${d}T12:00:00Z`).getUTCDay() === DIAS[dia]) candidatas.push(d);
        return candidatas.length === 1 ? candidatas[0] : null;
    }

    function fechaExplicitaServicio(servicio, reserva) {
        if (servicio?.concepto === 'masaje') {
            const contextual = fechaDiaMasaje(servicio, reserva);
            if (contextual) return contextual.fecha;
        }
        const propia = fechaExplicita(servicio?.texto_original, reserva);
        if (propia) return propia;
        const fuenteCompleta = servicio?.texto_fuente_completo || servicio?.unidad_servicio?.texto_fuente_completo;
        if (!fuenteCompleta || normalizar(fuenteCompleta) === normalizar(servicio?.texto_original)) return null;
        const t = textoSinHorasParaFecha(fuenteCompleta);
        const candidatas = [], agregar = token => {
            const fecha = fechaExplicita(token, reserva);
            if (fecha) candidatas.push(fecha);
        };
        const sinCompletas = t.replace(/\b\d{1,2}[-/.]\d{1,2}[-/.](?:\d{2}|\d{4})\b/g, token => { agregar(token); return " "; });
        for (const m of sinCompletas.matchAll(/\b\d{1,2}[-/.]\d{1,2}(?![-/.]\d)\b/g)) agregar(m[0]);
        for (const m of t.matchAll(/\b(?:domingo|dom|lunes|lun|martes|mar|miercoles|mie|jueves|jue|viernes|vie|sabado|sab)\b/g)) agregar(m[0]);
        const unicas = [...new Set(candidatas)];
        return unicas.length === 1 ? unicas[0] : null;
    }

    function fechaContextualTinaja(servicio, reserva) {
        if (!esTinajaServicio(servicio) ||
            (servicio?.origen_campo || servicio?.evidencia_origen?.origen_campo) !== 'notas_reserva') return null;
        const bloques = root.HAIKU_LIBRO_SEMANTICA?.separarCampos?.(reserva?.texto_original) || [];
        const evidencia = [], propio = normalizar(servicio?.texto_original);
        // El punto y coma conserva el contexto de UNA tinaja y sus batas.
        // Slashes, saltos de línea y otras tareas no prestan fechas al servicio.
        for (const bloque of bloques) {
            const partes = bloque.split(';').map(x => x.trim()).filter(Boolean);
            if (partes.length !== 2) continue;
            const indice = partes.findIndex(x => normalizar(x) === propio);
            if (indice < 0) continue;
            const nota = textoSinHorasParaFecha(partes[1 - indice]);
            const fecha = nota.match(/^(?:(?:entregar|dejar)\s+)?batas(?:\s+ok)?\s+(\d{1,2}[-/.]\d{1,2}(?:[-/.](?:\d{4}|\d{2}))?)[.!]?$/);
            if (fecha) evidencia.push({ fecha:fechaExplicita(fecha[1],reserva), texto:partes[1 - indice] });
        }
        if (!evidencia.length) return null;
        const fechas = [...new Set(evidencia.map(x => x.fecha))], inicio = reserva?.fecha_checkin, fin = reserva?.fecha_checkout;
        if (fechas.length !== 1 || !fechas[0] ||
            ![inicio,fin].every(f => /^\d{4}-\d{2}-\d{2}$/.test(f || '') && iso(...f.split('-')) === f) ||
            fechas[0] < inicio || fechas[0] > fin)
            return { fecha:null, conflicto:true, detalle:'La fecha del bloque de tinaja y batas es contradictoria, inválida o está fuera de la estadía; revisa ese bloque del Libro.' };
        return { fecha:fechas[0], inferida:true,
            detalle:`Fecha por contexto del mismo bloque de tinaja y batas: ${fechas[0]} (${evidencia[0].texto}).` };
    }

    function fechaDiaMasaje(servicio, reserva, fechaConfirmada = null) {
        // El día suelto sólo se resuelve dentro de una estadía válida. Una
        // expresión no resuelta impide recurrir a la inferencia por horario.
        const texto = textoSinHorasParaFecha(servicio?.texto_original);
        const dias = [...texto.matchAll(/\bpara\s+el\s+(\d{1,2})(?!\d|[-/.])\b/g)].map(m => Number(m[1]));
        if (!dias.length) return null;
        const pendientes = { fecha: null, dia: dias[0], inferida: false, detalle: 'La fecha indicada como día del mes no es inequívoca dentro de la estadía.' };
        const inicio = reserva?.fecha_checkin, fin = reserva?.fecha_checkout;
        if (![inicio, fin].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && iso(...d.split('-')) === d) ||
            fin < inicio) return pendientes;
        if (new Set(dias).size !== 1) return { ...pendientes, contradiccion: true };
        const candidatas = [];
        // Iterar meses evita recorrer una estadía larga día a día.
        for (let mes = inicio.slice(0, 7) + '-01'; mes <= fin; mes = iso(Number(mes.slice(0, 4)) + (mes.slice(5, 7) === '12' ? 1 : 0), Number(mes.slice(5, 7)) % 12 + 1, 1)) {
            const fecha = iso(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), dias[0]);
            if (fecha && fecha >= inicio && fecha <= fin) candidatas.push(fecha);
        }
        const elegidas = fechaConfirmada ? candidatas.filter(d => d === fechaConfirmada) : candidatas;
        if (elegidas.length !== 1) return pendientes;
        const fecha = elegidas[0], otras = [];
        const sinCompletas = texto.replace(/\b\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2})\b/g, token => { otras.push(fechaExplicita(token, reserva)); return ' '; });
        for (const m of sinCompletas.matchAll(/\b\d{1,2}[-/.]\d{1,2}(?![-/.]\d)\b|\b(?:domingo|dom|lunes|lun|martes|mar|miercoles|mie|jueves|jue|viernes|vie|sabado|sab)\b/g)) otras.push(fechaExplicita(m[0], reserva));
        if (otras.some(d => d !== fecha)) return { ...pendientes, contradiccion: true };
        return { fecha, inferida: false, detalle: `Fecha explícita contextual: para el ${dias[0]} corresponde a ${fecha}.` };
    }

    function textoSinFechaNumerica(texto, reserva) {
        const original = String(texto || ""), fecha = fechaExplicita(original, reserva);
        if (!fecha) return original;
        const [year, month, day] = fecha.split("-").map(Number);
        return original
            .replace(/\b\d{1,2}[-/.]\d{1,2}[-/.](?:\d{2}|\d{4})\b/g, " ")
            .replace(/\b(\d{1,2})[-/.](\d{1,2})(?![-/.]\d)\b/g, (valor, d, m) =>
                Number(d) === day && Number(m) === month && year === Number(reserva?.fecha_checkin?.slice(0, 4)) ? " " : valor);
    }

    function horaTexto(texto, preferirHasta = false) {
        const t = normalizar(texto);
        const extraer = root.HAIKU_LIBRO_SEMANTICA?.horasDeServicio;
        if (typeof extraer === 'function') {
            if (preferirHasta) {
                const hasta = t.match(/\bhasta\s+(?:las?\s+)?(\d{1,2}(?:\s*[:.,]\s*\d{2})?(?:\s*(?:am|pm|hra?s?|hs|h))?)\b(?!\s*[-/.:,]\s*\d)/);
                if (!hasta) return null;
                return extraer(hasta[1])[0] || (/^\d{1,2}$/.test(hasta[1]) && Number(hasta[1]) < 24
                    ? hasta[1].padStart(2, '0') + ':00' : null);
            }
            return extraer(t)[0] || null;
        }
        const patrones = preferirHasta
            ? [/hasta\s+(?:las?\s+)?([0-2]?\d)[:.,]([0-5]\d)\b(?![-/.]\d)/, /hasta\s+(?:las?\s+)?([0-2]?\d)\s*(?:h|hra?s?|hs)\b/]
            : [/\b([0-2]?\d)[:.,]([0-5]\d)\b(?![-/.]\d)/, /\b([0-2]?\d)\s*(?:h|hra?s?|hs)\b/];
        for (const re of patrones) {
            const m = t.match(re); if (!m) continue;
            const hh = Number(m[1]), mm = m[2] === undefined ? 0 : Number(m[2]);
            if (hh <= 23 && mm <= 59) return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
        }
        return null;
    }

    function horaFinTexto(texto) {
        const extraer = root.HAIKU_LIBRO_SEMANTICA?.horasDeServicio;
        if (typeof extraer === 'function') return extraer(texto)[1] || null;
        const horas = [...normalizar(texto).matchAll(/\b([0-2]?\d)[:.,]([0-5]\d)\b(?![-/.]\d)/g)]
            .map(m => `${String(Number(m[1])).padStart(2, "0")}:${m[2]}`)
            .filter(h => Number(h.slice(0, 2)) <= 23);
        return horas.length > 1 ? horas[1] : null;
    }

    function minutosHora(hora) {
        if (!hora || !/^\d{2}:\d{2}$/.test(hora)) return null;
        const [h, m] = hora.split(":").map(Number);
        return h * 60 + m;
    }

    function horasDeclaradasServicio(texto) {
        const t = normalizar(texto);
        const cantidades = new Set([...t.matchAll(/(?<![\d:.,])\b(\d+)\s*horas?\b/g)]
            .filter(m => !/\b(?:a|desde|hasta)\s+(?:las?\s+)?$/.test(t.slice(0, m.index)))
            .map(m => Number(m[1])));
        return cantidades.size === 1 ? [...cantidades][0] : null;
    }

    function nochesValidas(reserva, hora) {
        const { fecha_checkin: inicio, fecha_checkout: fin } = reserva || {};
        if (![inicio, fin].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d || '') && iso(...d.split('-')) === d)) return [];
        const n = diferenciaDias(inicio, fin), mins = minutosHora(hora);
        if (!Number.isInteger(n) || n < 1 || /full.?day/.test(normalizar(reserva.tipo_estadia)) ||
            (reserva.noches != null && Number(reserva.noches) !== n) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hora || '') || !Number.isInteger(mins) || (mins > 720 && mins < 900)) return [];
        // Misma convención que una estadía de una noche: tarde en ingreso, mañana en salida.
        return Array.from({ length: n }, (_, i) => ({ noche_indice: i + 1, fecha: sumarDias(inicio, i + (mins <= 720 ? 1 : 0)) }));
    }

    function nocheOrdinal(texto) {
        const t = normalizar(texto), valores = [];
        const palabras = { primera: 1, segunda: 2, tercera: 3, cuarta: 4, quinta: 5, sexta: 6, septima: 7, octava: 8, novena: 9, decima: 10 };
        for (const m of t.matchAll(/\b(primera|segunda|tercera|cuarta|quinta|sexta|septima|octava|novena|decima|\d+(?:ra|era|da|ta|ma|a|ª|º)?)\s+noche\b|\bnoche\s+(\d+)\b/g)) {
            valores.push(m[2] ? Number(m[2]) : palabras[m[1]] || Number(m[1].match(/^\d+/)?.[0]));
        }
        return valores.length ? [...new Set(valores)] : null;
    }

    function inferirFechaServicio(reserva, servicio, hora) {
        if (servicio?.concepto === 'masaje') {
            const contextual = fechaDiaMasaje(servicio, reserva);
            if (contextual) {
                const ordinales = nocheOrdinal(servicio?.texto_original);
                if (ordinales && (!contextual.fecha || ordinales.length !== 1 || nochesValidas(reserva, hora).find(n => n.noche_indice === ordinales[0])?.fecha !== contextual.fecha))
                    return { fecha: null, conflicto: true, detalle: 'La noche indicada es contradictoria con el día del mes del masaje.' };
                return contextual;
            }
        }
        const declarada = fechaExplicitaServicio(servicio, reserva);
        const contextual = declarada ? null : fechaContextualTinaja(servicio, reserva);
        if (contextual?.conflicto) return contextual;
        const explicita = declarada || contextual?.fecha;
        const ordinales = nocheOrdinal(servicio?.texto_original);
        if (ordinales) {
            const noche = ordinales.length === 1 && nochesValidas(reserva, hora).find(n => n.noche_indice === ordinales[0]);
            if (!noche || (explicita && explicita !== noche.fecha)) return { fecha: null, inferida: false, conflicto: true,
                detalle: 'La noche indicada es contradictoria, no existe en la estadía o no permite derivar una fecha segura.' };
            return { fecha: noche.fecha, inferida: true, detalle: `Fecha por Noche ${noche.noche_indice}: ${noche.fecha}.` };
        }
        if (explicita) return contextual || { fecha: explicita, inferida: false, detalle: null };
        const texto = normalizar(servicio?.texto_original), tipo = normalizar(reserva?.tipo_estadia);
        const mins = minutosHora(hora);
        if (tipo === "full_day" || tipo === "fullday" || reserva?.fecha_checkin === reserva?.fecha_checkout) {
            if (reserva?.fecha_checkin) return { fecha: reserva.fecha_checkin, inferida: true, detalle: "Fecha inferida: en un Full Day el servicio corresponde al mismo día (09:30–21:30)." };
        }
        const noches = Number.isInteger(reserva?.noches) ? reserva.noches : diferenciaDias(reserva?.fecha_checkin, reserva?.fecha_checkout);
        if (noches !== 1) return { fecha: null, inferida: false, detalle: null };
        if (Number.isInteger(mins)) {
            if (mins >= 15 * 60 && mins <= 23 * 60 + 15) return { fecha: reserva.fecha_checkin, inferida: true, detalle: `Fecha inferida por estadía de 1 noche: ${hora} está entre 15:00 y 23:15, por lo que corresponde al día de ingreso.` };
            if (mins >= 8 * 60 && mins < 15 * 60) return { fecha: reserva.fecha_checkout, inferida: true, detalle: `Fecha inferida por estadía de 1 noche: ${hora} está entre 08:00 y 14:59, por lo que corresponde al día de salida.` };
            return { fecha: null, inferida: false, detalle: "El horario queda fuera de las franjas seguras 08:00–14:59 y 15:00–23:15; no se infiere la fecha." };
        }
        if (/\btarde\b|\bnoche\b/.test(texto)) return { fecha: reserva.fecha_checkin, inferida: true, detalle: "Fecha inferida por estadía de 1 noche: al indicar tarde/noche corresponde al día de ingreso." };
        if (/\bmanana\b/.test(texto)) return { fecha: reserva.fecha_checkout, inferida: true, detalle: "Fecha inferida por estadía de 1 noche: al indicar mañana corresponde al día de salida." };
        return { fecha: null, inferida: false, detalle: null };
    }

    function personasTexto(texto) {
        const m = normalizar(texto).match(/\b(\d+)\s*(?:personas?|pax)\b/);
        return m ? Number(m[1]) : null;
    }

    function mapearConcepto(servicio) {
        return root.HAIKU_LIBRO_SEMANTICA.mapearConceptoServicio(servicio);
    }


    // La hora de tinaja está incluida en Full Day. No usar la ausencia
    // aparente de pago sin comprobar el registro financiero de Proyecto H.
    function esFullDay(tipo) {
        return ['fullday','full_day'].includes(normalizar(tipo).replace(/\s+/g,'_'));
    }

    function esTinajaServicio(servicio) {
        return ['tinaja','tonel','jacuzzi'].includes(normalizar(servicio?.concepto));
    }

    function pagoEspecificoTinaja(p) {
        if (!p || Number(p.monto) <= 0) return false;
        const origen = p.datos_origen || {};
        const texto = [p.concepto,p.referencia_externa,p.observaciones,p.texto_original,
            origen.concepto,origen.evidencia_libro?.concepto,
            JSON.stringify(origen.aplicaciones_servicio_v1?.aplicaciones || [])].filter(Boolean).join(' ');
        const normalizado = normalizar(texto).replace(/[_-]/g,' ');
        // Un abono del paquete Full Day que menciona la tinaja incluida no
        // demuestra un segundo pago por ese servicio.
        const incluidoEnPaquete = /\b(?:full\s*day|fullday)\b/.test(normalizado) &&
            /\b(?:incluid[oa]s?|incluye|cortesia)\b/.test(normalizado) &&
            !/\b(?:adicional|extra|separad[oa]|abono\s+tinaja|pago\s+tinaja)\b/.test(normalizado) &&
            p.tipo_movimiento !== 'servicio' &&
            !(origen.aplicaciones_servicio_v1?.aplicaciones||[]).length;
        return !incluidoEnPaquete &&
            /\b(?:tinajas?|tonel(?:es)?|jacuzzis?|jacusi|hot\s*tub)\b/.test(normalizado);
    }

    async function finanzasFullDay(cliente, ids) {
        // Con RLS, no ver pagos podría significar falta de permiso, no cero pagos.
        if (!ids.length || root.haikuTienePermiso?.('pagos.ver') !== true) return new Map();
        const cargar = async (tabla, columnas, orden) => {
            const todos = [];
            for (let pagina = 0; pagina < 20; pagina++) {
                let q = cliente.from(tabla).select(columnas).in('reserva_id',ids);
                if (typeof q.order === 'function') q = q.order(orden);
                const paginado = typeof q.range === 'function';
                const respuesta = await (paginado ? q.range(pagina*500,pagina*500+499) : q);
                if (respuesta?.error || !Array.isArray(respuesta?.data))
                    throw respuesta?.error || Error('Lectura financiera incompleta');
                todos.push(...respuesta.data);
                if (!paginado || respuesta.data.length < 500) return todos;
            }
            throw Error('La lectura financiera supera el límite verificable');
        };
        try {
            const [pagos,cargos] = await Promise.all([
                cargar('pagos','id,reserva_id,monto,tipo_movimiento,estado,referencia_externa,observaciones,datos_origen','id'),
                cargar('vista_estado_cargos','cargo_id,reserva_id,servicio_id,tipo_cargo,aplicado_neto,estado','cargo_id')
            ]);
            return new Map(ids.map(id=>[id,{
                pagos:pagos.filter(p=>p.reserva_id===id && p.tipo_movimiento==='pago' && p.estado==='confirmado'),
                cargos:cargos.filter(c=>c.reserva_id===id)
            }]));
        } catch (_) {
            return new Map(); // Lectura fallida: conservar la revisión manual anterior.
        }
    }

    function reglaTinajaIncluidaFullDay(item, items, existentes, finanzas) {
        const e = item?.asociacion?.sistema, r = item?.reserva, s = item?.servicio;
        if (item?.kind !== 'servicio' || item.semantica !== 'SERVICIO_REAL' ||
            !esTinajaServicio(s) || item.intencion_cobro !== 'no_determinada' ||
            item.asociacion?.estado !== 'asociada' || !e?.reserva_id || !e?.id ||
            !esFullDay(r?.tipo_estadia) || !esFullDay(e.tipo_estadia) ||
            r.fecha_checkin !== r.fecha_checkout || e.fecha_ingreso !== e.fecha_salida ||
            e.fecha_ingreso !== r.fecha_checkin || !finanzas?.has(e.reserva_id) ||
            !Number.isInteger(Number(s.cantidad)) || Number(s.cantidad)!==1 ||
            (s.monto != null && Number(s.monto)>0) ||
            (item.personas != null && item.personas > 3)) return null;

        const texto = normalizar(s.texto_original);
        if (/\b(?:adicional|extra|extension|extender|segunda|segundo)\b/.test(texto)) return null;
        // "12hrs tonel" designa las 12:00, no 12 horas contratadas.
        // Sólo descontar un marcador horario si coincide con la hora ya
        // reconocida por el lector. Las duraciones reales siguen bloqueadas.
        const inicioRegistrado = minutosHora(item.hora);
        const sinRelojConMinutos = texto.replace(
            /\b([01]?\d|2[0-3])[:.,]([0-5]\d)\s*(?:hra?s?|hr|h)\b/g,
            (valor, hh, mm) => Number(hh)*60+Number(mm) === inicioRegistrado ? ' ' : valor);
        const horas = [...sinRelojConMinutos.matchAll(
            /\b(\d+(?:[.,]\d+)?)\s*(horas?|hra?s?|hr\b|h\b)/g)]
            .filter(m => {
                const numero = Number(m[1].replace(',','.'));
                if (/^horas?$/.test(m[2])) return true; // Duración expresa, nunca hora de reloj.
                const prefijo = sinRelojConMinutos.slice(Math.max(0,m.index-28),m.index);
                const sufijo = sinRelojConMinutos.slice(m.index+m[0].length,m.index+m[0].length+22);
                const esHoraDelDia = Number.isInteger(numero) && numero>=9 && numero<=20 &&
                    inicioRegistrado===numero*60 &&
                    !/\b(?:por|durante|duracion|cantidad|extension|de|x)\s*$/.test(prefijo) &&
                    !/^\s+de\s+(?:tinaja|tonel|jacuzzi|horas?)\b/.test(sufijo);
                return !esHoraDelDia;
            })
            .map(x=>Number(x[1].replace(',','.')));
        const minutos = [...texto.matchAll(/\b(\d+)\s*(?:minutos?|mins?|min\b)/g)].map(x=>Number(x[1]));
        if (horas.some(n=>n!==1) || minutos.some(n=>n!==60)) return null;
        const inicio = minutosHora(item.hora), fin = minutosHora(item.hora_fin);
        if (inicio!==null && (inicio<570 || inicio>1230 || fin!==null && fin!==inicio+60)) return null;
        if (fin!==null && inicio===null) return null;

        const mismaEstadia = otro=>otro?.asociacion?.sistema?.id===e.id;
        if (items.filter(otro=>otro.kind==='servicio' && mismaEstadia(otro) &&
            esTinajaServicio(otro.servicio)).length!==1) return null;
        const existentesTinaja = existentes.servicios.filter(x=>x.reserva_id===e.reserva_id &&
            (!x.estadia_id || x.estadia_id===e.id) &&
            !/cancelad|no_show|anulad/i.test(String(x.estado_servicio||'')) &&
            ['tinajaTonel','tinajaJacuzzi'].includes(codigoExistente(x)));
        if (existentesTinaja.length>1 || existentesTinaja.some(x=>
            Number(x.cantidad)!==1 || x.fecha_servicio!==r.fecha_checkin)) return null;
        let cambioHorario = null;
        const existente = existentesTinaja[0];
        if (existente && ((item.hora && horaCorta(existente.hora_inicio)!==item.hora) ||
            (item.hora_fin && horaCorta(existente.hora_fin)!==item.hora_fin))) {
            // La cortesía ya está acreditada. Un horario distinto requiere
            // confirmar si se reprogramó ESTA tinaja, nunca regalar otra.
            const inicioAnterior = minutosHora(horaCorta(existente.hora_inicio));
            const finAnterior = minutosHora(horaCorta(existente.hora_fin));
            if (existente.tipo_cobro !== 'cortesia' || Number(existente.total)!==0 ||
                existente.estado_servicio !== 'programado' || existente.estadia_id !== e.id ||
                !existente.catalogo_servicio_id || !existente.actualizado_en ||
                codigoExistente(existente) !== item.mapa?.codigo ||
                Number(existente.personas) !== item.personas ||
                inicio===null || inicioAnterior===null || finAnterior!==inicioAnterior+60 ||
                inicioAnterior<570 || finAnterior>1290) return null;
            const campos = ['id','reserva_id','estadia_id','catalogo_servicio_id','fecha_servicio',
                'hora_inicio','hora_fin','cantidad','personas','tipo_cobro','total','estado_servicio','actualizado_en'];
            cambioHorario = Object.freeze({ servicioId:existente.id,
                anterior:`${horaCorta(existente.hora_inicio)}–${horaCorta(existente.hora_fin)}`,
                hora:item.hora, fin:`${String(Math.floor((inicio+60)/60)).padStart(2,'0')}:${String((inicio+60)%60).padStart(2,'0')}`,
                esperado:Object.fromEntries(campos.map(c=>[c,existente[c]])) });
        }

        const pagosLibro = [...(r.pagos||[]),...(r.pagos_sin_asociacion||[])];
        const fiscal = finanzas.get(e.reserva_id);
        const pagoRelacionado = p=>(p.datos_origen?.aplicaciones_servicio_v1?.aplicaciones||[])
            .some(a=>existentesTinaja.some(srv=>srv.id===a.servicio_id));
        if (pagosLibro.some(pagoEspecificoTinaja) ||
            fiscal.pagos.some(p=>pagoEspecificoTinaja(p) || pagoRelacionado(p)) ||
            fiscal.cargos.some(c=>existentesTinaja.some(srv=>srv.id===c.servicio_id) &&
                Number(c.aplicado_neto)>0)) return null;

        return Object.freeze({version:1,origen:'full_day_una_hora_tinaja',
            reservaId:e.reserva_id,estadiaId:e.id,fecha:r.fecha_checkin,
            pagosRevisados:true, ...(cambioHorario ? {cambioHorario} : {})});
    }

    function reglaTinajaIncluidaPromo(item, items, existentes, finanzas) {
        const r=item?.reserva,s=item?.servicio,e=item?.asociacion?.sistema;
        if (!promocionReserva(r) || item.kind!=='servicio' || item.semantica!=='SERVICIO_REAL' ||
            !esTinajaServicio(s) || item.intencion_cobro!=='no_determinada' ||
            item.asociacion?.estado!=='asociada' || !e?.reserva_id || !e?.id ||
            !item.fecha || !finanzas.has(e.reserva_id) || Number(s.cantidad)!==1 ||
            s.monto!=null && Number(s.monto)>0 || !Number.isInteger(item.personas) || item.personas<1 || item.personas>3)
            return null;
        const inicio=minutosHora(item.hora),fin=minutosHora(item.hora_fin),texto=normalizar(s.texto_original);
        // Un inicio sin duración usa la hora incluida. Una duración mayor o una
        // extensión explícita nunca convierte todo el servicio en cortesía.
        if (inicio===null || inicio+60>=1440 || fin!==null && fin!==inicio+60 ||
            /\b(?:adicional|extra|extension|extender|segunda|segundo)\b/.test(texto)) return null;
        // "1 hr de tinaja" es una duración, no una cita a la 01:00.
        if (!/\b(?:[01]?\d|2[0-3])[:.,][0-5]\d\b|\b(?:a\s+las|desde(?:\s+las)?)\s+(?:[01]?\d|2[0-3])\b|\b(?:0?9|1\d|2[0-3])\s*(?:hra?s?|h)\b/.test(texto)) return null;
        const sinReloj=texto.replace(/\b([01]?\d|2[0-3])(?::([0-5]\d))?\s*(?:hra?s?|h)\b/g,
            (valor,hh,mm)=>Number(hh)*60+Number(mm||0)===inicio ? ' ' : valor);
        if ([...sinReloj.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(horas?|hra?s?|h\b|minutos?|mins?|min\b)/g)]
            .some(m=>Number(m[1].replace(',','.'))!==(/^min/.test(m[2])?60:1))) return null;
        const mismaEstadia=otro=>otro?.asociacion?.sistema?.id===e.id;
        if(items.filter(otro=>otro.kind==='servicio' && mismaEstadia(otro) && esTinajaServicio(otro.servicio)).length!==1 ||
            existentes.servicios.some(x=>x.reserva_id===e.reserva_id && (!x.estadia_id || x.estadia_id===e.id) &&
                !/cancelad|no_show|anulad/i.test(x.estado_servicio||'') && ['tinajaTonel','tinajaJacuzzi'].includes(codigoExistente(x)))) return null;
        const fiscal=finanzas.get(e.reserva_id);
        if ([...(r.pagos||[]),...(r.pagos_sin_asociacion||[]),...fiscal.pagos].some(pagoEspecificoTinaja)) return null;
        return Object.freeze({version:1,origen:'promo_haku_una_hora_tinaja',reservaId:e.reserva_id,
            estadiaId:e.id,fecha:item.fecha,pagosRevisados:true});
    }

    function prepararServicio(reserva, servicio, asociacion, nocheManual = null, resueltos = {}, reglaFullDay = null, reglaPromo = null) {
        const razones = [], inferencias = [];
        const promocion=promocionReserva(reserva),reglaIncluida=reglaFullDay||reglaPromo;
        if(promocion && esTinajaServicio(servicio))inferencias.push(descripcionPromo);
        if (servicio?.semantica !== "SERVICIO_REAL") throw new Error("prepararServicio sólo acepta unidades clasificadas canónicamente como SERVICIO_REAL.");
        const semantica = servicio.semantica, intencion_operativa = true;
        if (servicio.evidencia_origen?.cobro_color?.regla === 'LETRA_AMARILLA_COBRABLE')
            inferencias.push('Cobrable por letra amarilla del Libro. El pago actual se comprueba en Proyecto H.');
        if (servicio.evidencia_origen?.cobro_color?.regla === 'LETRA_ROJA_CORTESIA')
            inferencias.push('Tinaja de cortesía por letra roja del Libro. No genera un cobro nuevo; se comprueba el servicio ya registrado en Proyecto H.');
        const intencionOriginal = intencionCobroServicio(servicio);
        const intencion_cobro = reglaIncluida && intencionOriginal === 'no_determinada'
            ? 'cortesia' : intencionOriginal === 'no_determinada' && resueltos.tipo_cobro
            ? (resueltos.tipo_cobro === 'cortesia' ? 'cortesia' : 'cobrable') : intencionOriginal;
        if (reglaFullDay && intencionOriginal === 'no_determinada')
            inferencias.push('Full Day incluye una hora de tinaja de cortesía; en Pagos no hay un cobro específico identificado.');
        if(reglaPromo)inferencias.push('Hora incluida en la promoción: duración de 60 minutos y sin pago específico de tinaja.');
        if (asociacion.estado !== "asociada") razones.push(asociacion.motivo);
        const efectivo = { ...servicio };
        if (resueltos.codigo_servicio === 'tinajaTonel') efectivo.concepto = 'tonel';
        if (resueltos.codigo_servicio === 'tinajaJacuzzi') efectivo.concepto = 'jacuzzi';
        if (resueltos.tipo) efectivo.tipo = resueltos.tipo;
        if (resueltos.duracion_minutos) efectivo.duracion_minutos = resueltos.duracion_minutos;
        const mapa = mapearConcepto(efectivo);
        if (!mapa.codigo) razones.push(...(Array.isArray(mapa.motivos) ? mapa.motivos : [mapa.motivo]));
        if (servicio.promoTinajaMixta?.version === 1 && resueltos.precio_decision !== 'libro')
            razones.push('Confirma el importe promocional: una hora de cortesía y una hora adicional por pagar $30.000.');
        const esLate = servicio.concepto === "lateout" || mapa.codigo === "lateCheckout";
        const requiereHorario = Boolean(mapa.requiereHorario || ["tinaja", "jacuzzi", "tonel", "masaje", "lateout"].includes(servicio.concepto));
        const fechaDeclarada = fechaExplicitaServicio(servicio, reserva), textoHorario = textoSinFechaNumerica(servicio.texto_original, reserva);
        const horaConfundidaConFecha = fechaDeclarada && servicio.hora === `${fechaDeclarada.slice(8, 10)}:${fechaDeclarada.slice(5, 7)}`;
        const horaFinConfundidaConFecha = fechaDeclarada && servicio.hora_fin === `${fechaDeclarada.slice(8, 10)}:${fechaDeclarada.slice(5, 7)}`;
        const horaEstructurada = horaConfundidaConFecha ? null : servicio.hora;
        const horaFinEstructurada = horaFinConfundidaConFecha ? null : servicio.hora_fin;
        const horaSalidaLibro = esLate ? horaTexto(textoHorario, true) || horaFinEstructurada || null : null;
        // El grupo canónico ya excluyó la duración del masaje del horario.
        // Su ausencia de hora/término también es un resultado válido; no releer "1 H" como reloj.
        const horarioCanonicoMasaje = servicio.concepto === 'masaje' && servicio.grupo_masaje_v1;
        const hora = requiereHorario ? (resueltos.hora || (esLate ? (horaFinEstructurada && horaEstructurada || horaSalidaLibro || horaEstructurada || horaTexto(textoHorario)) :
            (horaEstructurada || (!horarioCanonicoMasaje && horaTexto(textoHorario)) || null))) : null;
        const hora_fin = requiereHorario && !esLate ? (horaFinEstructurada || (!horarioCanonicoMasaje && horaFinTexto(textoHorario)) || null) : null;
        if (requiereHorario && !hora) razones.push(servicio.concepto === "masaje" ? "Falta horario del masaje." : "Falta un horario inequívoco del servicio.");
        const inicioSecuencia = servicio.unidad_servicio?.inicio_secuencia_masaje;
        const turnosMasaje = servicio.unidad_servicio?.turnos_masaje;
        if (inicioSecuencia) inferencias.push(`Masajes consecutivos desde las ${inicioSecuencia}, según la duración de cada turno.`);
        if (turnosMasaje?.length) inferencias.push(`Inicio de cada masaje: ${turnosMasaje.join(' · ')}.`);
        const fechaInfo = esLate ? { fecha: reserva.fecha_checkout, inferida: false, detalle: null } : inferirFechaServicio(reserva, servicio, inicioSecuencia || hora);
        if (!fechaInfo.fecha && !fechaInfo.conflicto && resueltos.fecha) {
            const diaMasaje = servicio.concepto === 'masaje' && fechaDiaMasaje(servicio, reserva, resueltos.fecha);
            if (diaMasaje && (!diaMasaje.fecha || diaMasaje.contradiccion))
                razones.push('La fecha elegida contradice el día del mes indicado para el masaje.');
            else fechaInfo.fecha = resueltos.fecha;
        }
        const opcionesNoches = nochesValidas(reserva, hora).filter(n =>
            servicio.concepto !== 'masaje' || !fechaDiaMasaje(servicio, reserva) || fechaDiaMasaje(servicio, reserva, n.fecha).fecha === n.fecha);
        if (nocheManual != null && !fechaInfo.fecha && !fechaInfo.conflicto) {
            const noche = opcionesNoches.find(n => n.noche_indice === nocheManual);
            if (noche) { fechaInfo.fecha = noche.fecha; fechaInfo.detalle = `Fecha confirmada: Noche ${nocheManual} · ${noche.fecha.split('-').reverse().join('/')}`; }
        }
        if (fechaInfo.conflicto) razones.push(fechaInfo.detalle);
        const fecha = fechaInfo.fecha;
        const fechaFueraEstadia = Boolean(fecha && reserva.fecha_checkin && reserva.fecha_checkout &&
            (fecha < reserva.fecha_checkin || fecha > reserva.fecha_checkout));
        if (fechaFueraEstadia) razones.push('La fecha del servicio queda fuera de la estadía.');
        if (fechaInfo.detalle) inferencias.push(fechaInfo.detalle);
        if (!fecha) razones.push("Falta una fecha inequívoca del servicio; con estas noches/horario no se puede inferir sin adivinar.");

        const mins = minutosHora(hora);
        if ((normalizar(reserva.tipo_estadia) === "full_day" || reserva.fecha_checkin === reserva.fecha_checkout) && Number.isInteger(mins) && (mins < 570 || mins > 1290)) razones.push("El horario queda fuera del Full Day (09:30–21:30).");

        const personasExplicitas = mapa.requierePersonas ? personasTexto(servicio.texto_original) : null;
        let personas = mapa.requierePersonas ? personasExplicitas : (mapa.codigo?.startsWith("masaje") ? 1 : 0);
        let provenienciaPersonas = Number.isInteger(personasExplicitas) ? "EXPLICITO" : "AUSENTE";
        if (mapa.requierePersonas && !Number.isInteger(personas) && Number.isInteger(reserva?.adultos) && reserva.adultos > 0) {
            personas = reserva.adultos;
            provenienciaPersonas = "INFERIDO";
            inferencias.push(`Personas inferidas desde la ocupación de la reserva: ${reserva.adultos} adulto${reserva.adultos === 1 ? "" : "s"}.`);
        }
        if (mapa.requierePersonas && resueltos.personas != null && !Number.isInteger(personasExplicitas)) {
            personas = resueltos.personas;
            provenienciaPersonas = 'EXPLICITO';
        }
        if (mapa.requierePersonas && !Number.isInteger(personas)) razones.push("Falta indicar cuántas personas usarán la tinaja y la reserva no permite inferirlo.");
        if (mapa.codigo === "tinajaJacuzzi" && Number.isInteger(personas) && (personas < 1 || personas > 5)) razones.push("La cantidad de personas no es válida para Jacuzzi.");
        if (mapa.codigo === "tinajaTonel" && Number.isInteger(personas) && (personas < 1 || personas > 3)) razones.push("La cantidad de personas no es válida para Tonel de madera.");

        const cortesia = intencion_cobro === "cortesia";
        if (horaSalidaLibro && !resueltos.hora && !cortesia) razones.push('Confirma la hora de inicio del Late Check-out para calcular la extensión.');
        if (intencion_cobro === "no_determinada") razones.push(promocion && esTinajaServicio(servicio)
            ? 'La promoción incluye 1 hora de cortesía. Confirma el horario real y los pagos de las horas adicionales antes de incorporar.'
            : "Falta definir si el servicio es cobrable o cortesía; Haku no lo convertirá automáticamente en cobrable.");
        const cortesiaLatePermitida = esLate && resueltos.cortesia_late_checkout === true && intencionOriginal === 'cortesia';
        if (cortesia && mapa.codigo && !mapa.permiteCortesia && !cortesiaLatePermitida) razones.push(esLate && intencionOriginal === 'cortesia'
            ? motivoCortesiaLate : `Haku no puede preparar automáticamente una cortesía para ${mapa.nombre}; requiere revisión.`);
        const itemId = claveServicio(reserva, servicio);
        const razonesUnicas = [...new Set(razones.filter(Boolean))];
        const completitud = razonesUnicas.length ? "FALTAN_DATOS" : "COMPLETO";
        // Alias de presentación conservado temporalmente para la UI existente. No
        // participa en la semántica: deriva exclusivamente de la completitud.
        const clasificacion = completitud === "COMPLETO" ? "servicio_confirmado" : "servicio_por_confirmar";
        // El alta de servicios admite un solo inicio por registro. Los dos
        // horarios explícitos se comprueban juntos sin preparar otro cargo.
        const puedePreparar = completitud === "COMPLETO" && !servicio.unidad_servicio?.turnos_explicitos && ["cobrable", "cortesia"].includes(intencion_cobro) &&
            asociacion.estado === "asociada" && mapa.codigo && fecha;
        const proveniencia = Object.freeze({
            concepto: mapa.codigo ? "EXPLICITO" : "AUSENTE",
            fecha: fechaDeclarada ? "EXPLICITO" : fecha ? "INFERIDA_SEGURA" : "AUSENTE",
            hora_inicio: hora ? (inicioSecuencia && hora !== inicioSecuencia ? "INFERIDA_SEGURA" : "EXPLICITO") : "AUSENTE",
            hora_fin: hora_fin ? "EXPLICITO" : "AUSENTE",
            personas: provenienciaPersonas,
            cantidad: /\bx\s*\d+\b|\b\d+\s*(?:servicios?|tinajas?|jacuzzis?|toneles?|masajes?|camas?|cunas?)\b/.test(normalizar(servicio?.texto_original))
                ? "EXPLICITO" : Number.isInteger(servicio?.cantidad) ? "INFERIDO" : "AUSENTE",
            tipo_cobro: reglaIncluida && intencionOriginal === "no_determinada" ? (reglaPromo ? 'INFERIDO_PROMO_VERIFICADO' : "INFERIDO_FULLDAY_VERIFICADO") :
                ["cobrable", "cortesia"].includes(intencion_cobro) || servicio?.pendiente === true ||
                servicio?.cortesia === true || servicio?.evidencia_origen?.pendiente_pago === true ||
                servicio?.evidencia_origen?.cortesia === true ? "EXPLICITO" : "AUSENTE",
            monto: servicio?.monto != null && Number.isFinite(Number(servicio.monto)) ? "EXPLICITO" : "AUSENTE"
        });
        return {
            kind: "servicio", semantica, completitud, clasificacion, intencion_operativa, intencion_cobro,
            evidencia_origen: servicio?.evidencia_origen || null,
            item_id: itemId, reserva, servicio, asociacion, mapa, fecha, hora, hora_fin, personas, cortesia, proveniencia, reglaFullDay, reglaPromo, promocion,
            opcionesNoches, nocheManual, fechaFueraEstadia, horaSalidaLibro,
            puedeElegirNoche: !fecha && !fechaInfo.conflicto && razonesUnicas.length === 1 && razonesUnicas[0].startsWith('Falta una fecha inequívoca') && opcionesNoches.length > 0,
            inferencias: [...new Set(inferencias)], razones: razonesUnicas,
            payload: puedePreparar ? {
                item_id: itemId,
                reserva_id: asociacion.sistema.reserva_id,
                estadia_id: asociacion.sistema.id,
                codigo_servicio: mapa.codigo,
                fecha_servicio: fecha,
                hora: hora || null,
                cantidad: Number.isInteger(servicio?.cantidad) && servicio.cantidad > 0 ? servicio.cantidad : 1,
                personas: Number.isInteger(personas) ? personas : 0,
                tipo_cobro: intencion_cobro === "cortesia" ? "cortesia" : "normal",
                precio_manual: null,
                motivo_cortesia: reglaIncluida && intencionOriginal === 'no_determinada'
                    ? `${reglaPromo ? 'Promo Haku' : 'Full Day'}: 1 hora de tinaja incluida; pagos de tinaja verificados sin cobro específico.`
                    : cortesia ? `Cortesía indicada en el Libro: ${servicio.texto_original}` : null,
                observaciones: `Importado desde Libro de Reserva. ${servicio.texto_original}`
            } : null
        };
    }

    function prepararAmbiguo(reserva, servicio, asociacion) {
        const motivo = servicio?.evidencias_semanticas?.join("; ") || "El fragmento no permite decidir si existe una prestación concreta.";
        return {
            kind: "servicio", semantica: "AMBIGUO", completitud: null, identidad: null,
            clasificacion: "servicio_por_confirmar", intencion_operativa: false,
            intencion_cobro: intencionCobroServicio(servicio), item_id: claveServicio(reserva, servicio),
            reserva, servicio, asociacion, mapa: mapearConcepto(servicio), fecha: null, hora: servicio?.hora || null,
            hora_fin: servicio?.hora_fin || null, personas: null, cortesia: false, opcionesNoches: [], nocheManual: null,
            puedeElegirNoche: false, inferencias: [], razones: [`Semántica ambigua: ${motivo}`], payload: null, estado: "revisar"
        };
    }

    // Una hora incluida no es una tinaja agendada. El beneficio sin horario
    // sólo pasa a servicio si hay una prestación confirmada o ya registrada.
    function esBeneficioTinajaPorCoordinar(item) {
        const s = item?.servicio, t = normalizar(s?.texto_original);
        const beneficioPromo = item?.intencion_cobro === 'no_determinada' &&
            s?.origen_campo === 'notas_reserva' && Boolean(promocionReserva(item?.reserva)) &&
            /^\+\s*1\s*hora\s+de\s+(?:tinaja(?:\s+(?:caliente|tonel|de\s+madera))?|tonel|jacuzzi)\s*\.?$/.test(t);
        const beneficioSinAgenda=s?.origen_campo==='notas_reserva'&&/^(?:tinaja|jacuzzi|tonel)(?:\s+de\s+madera)?\s+(?:de\s+)?cortesia[.!]?$/.test(t);
        return item?.kind === 'servicio' && item.semantica === 'SERVICIO_REAL' &&
            (item.intencion_cobro === 'cortesia' || beneficioPromo) && esTinajaServicio(s) &&
            !s.promoTinajaMixta && !s.hora && !s.hora_fin &&
            (/\b(?:1|una)\s*(?:hora|hra?s?)\b/.test(t)||beneficioSinAgenda) &&
            !/\b(?:reservad[oa]s?|agendad[oa]s?|confirmad[oa]s?|reservo|agendo|confirmo|contrato)\b/.test(t);
    }

    function esMencionTinajaSinTipo(item) {
        const {servicio, reserva, asociacion} = item;
        if (item.kind !== 'servicio' || item.semantica !== 'SERVICIO_REAL' || servicio.concepto !== 'tinaja' ||
            item.mapa.codigo || !servicio.hora || !item.hora || asociacion.estado !== 'asociada' ||
            (servicio.origen_campo || servicio.evidencia_origen?.origen_campo) !== 'notas_reserva' ||
            item.promocion || esFullDay(reserva.tipo_estadia) || esFullDay(asociacion.sistema.tipo_estadia) ||
            item.intencion_cobro !== 'no_determinada' || servicio.pendiente || servicio.evidencia_origen?.pendiente_pago ||
            (servicio.monto != null && Number(servicio.monto) !== 0)) return false;
        const fuente = servicio.fragmento_original || servicio.texto_original;
        if (root.HAIKU_LIBRO_SEMANTICA?.clasificarIntencionFinanciera?.(fuente)?.evidencias?.length) return false;
        const texto = normalizar(fuente);
        return !/\b(?:reservad[oa]s?|agendad[oa]s?|confirmad[oa]s?|realizad[oa]s?|reservo|agendo|confirmo|contrato|solicito|pidio|uso|pagad[oa]s?)\b/.test(texto) &&
            ![...(reserva.pagos || []), ...(reserva.pagos_sin_asociacion || [])].some(pagoEspecificoTinaja);
    }

    function prepararNota(reserva, texto, asociacion, semantica = "NO_SERVICIO") {
        const razones = [];
        if (asociacion.estado !== "asociada") razones.push(asociacion.motivo);
        const itemId = claveNota(reserva, texto);
        return {
            kind: "nota", semantica, completitud: null, identidad: null, clasificacion: "nota", intencion_cobro: "no_determinada",
            item_id: itemId, reserva, texto, asociacion,
            inferencias: promocionReserva(reserva) && /^promo\s+(?:haiku|haku)\b/.test(normalizar(texto)) ? [descripcionPromo] : [], razones,
            payload: asociacion.estado === "asociada" ? {
                item_id: itemId,
                reserva_id: asociacion.sistema.reserva_id,
                estadia_id: asociacion.sistema.id,
                fecha_operacion: reserva.fecha_checkin || null,
                texto,
                importante: notaImportante(texto)
            } : null
        };
    }

    async function cargarExistentes(cliente, reservaIds) {
        if (!reservaIds.length) return { servicios: [], notas: [] };
        const [sr, nr] = await Promise.all([
            cliente.from("servicios").select("id,reserva_id,estadia_id,catalogo_servicio_id,recurso_id,fecha_servicio,hora_inicio,hora_fin,total,cantidad,personas,precio_unitario_aplicado,monto_adicional,tipo_cobro,estado_servicio,observaciones,actualizado_en,libro_revision_admin_v1,libro_resolucion_manual_v1,reprogramacion_revision_v1,catalogo_servicios(codigo,nombre)").in("reserva_id", reservaIds),
            cliente.from("notas").select("id,reserva_id,estadia_id,tipo,texto").in("reserva_id", reservaIds)
        ]);
        if (sr.error) throw sr.error;
        return { servicios: sr.data || [], notas: nr.error ? [] : (nr.data || []), notasSinVerificar: Boolean(nr.error) };
    }

    function codigoExistente(x) {
        const c = x?.catalogo_servicios;
        return Array.isArray(c) ? c[0]?.codigo || null : c?.codigo || null;
    }

    function nombreExistente(x) {
        const c = x?.catalogo_servicios;
        return (Array.isArray(c) ? c[0]?.nombre : c?.nombre) || codigoExistente(x) || "Servicio";
    }

    function horaCorta(valor) {
        return String(valor || "").match(/^(\d{1,2}):(\d{2})/)?.slice(1, 3).map((v, i) => i ? v : v.padStart(2, "0")).join(":") || "";
    }

    function fuenteServicioIncorporado(servicio) {
        return root.HAIKU_LIBRO_SEMANTICA.fuenteServicioIncorporado(servicio);
    }

    function fuenteTinajaIncorporada(item, servicio) {
        const fuente = fuenteServicioIncorporado(servicio);
        if (!fuente) return null;
        const unidades = root.HAIKU_LIBRO_SEMANTICA?.servicios?.(fuente.texto, {origen_campo:'notas_reserva'}) || [];
        if (unidades.length !== 1 || unidades[0].semantica !== 'SERVICIO_REAL' || !esTinajaServicio(unidades[0])) return null;
        const anterior = prepararServicio({...item.reserva, texto_original:fuente.texto}, unidades[0], item.asociacion);
        if (anterior.mapa.codigo !== codigoExistente(servicio) || anterior.fecha !== servicio.fecha_servicio ||
            anterior.hora !== horaCorta(servicio.hora_inicio) ||
            anterior.hora_fin && anterior.hora_fin !== horaCorta(servicio.hora_fin)) return null;
        return fuente;
    }

    function requiereCoordinarMasaje(servicio) {
        return servicio?.concepto === 'masaje' && servicio.semantica === 'NO_SERVICIO' &&
            servicio.evidencias_semanticas?.includes('servicio pendiente de coordinación o confirmación');
    }

    function cambioMasajeLibro(item, activos, porCoordinar = false) {
        const destino = item.asociacion?.sistema;
        if (item.servicio.concepto !== 'masaje' || !destino?.id || !item.fecha || !item.hora || !item.mapa.codigo) return [];
        const actual = normalizar(item.reserva.texto_original);
        if (!actual) return [];
        const preparados = depurarServicios(item.reserva)
            .filter(s => s.concepto === 'masaje' && (s.semantica === 'SERVICIO_REAL' || requiereCoordinarMasaje(s)))
            .map(s => prepararServicio(item.reserva, {...s,semantica:'SERVICIO_REAL'}, item.asociacion));
        const relacion = (lectura, s) => {
            const mismoDia = lectura.fecha === s.fecha_servicio;
            const mismaHora = lectura.hora === horaCorta(s.hora_inicio);
            return mismoDia && mismaHora || (mismoDia || mismaHora) && lectura.mapa.codigo === codigoExistente(s) &&
                Number(lectura.servicio.cantidad) === Number(s.cantidad);
        };
        const cambios = [];
        for (const s of activos) {
            if (s.reserva_id !== destino.reserva_id || s.estadia_id !== destino.id || /cancelad|no_show|anulad/i.test(s.estado_servicio || '') ||
                !/^masaje/.test(codigoExistente(s) || '') || !relacion(item,s) ||
                preparados.filter(a => relacion(a,s)).length !== 1) continue;
            const origen = fuenteServicioIncorporado(s);
            if (!origen || actual.includes(normalizar(origen.texto))) continue;
            const unidades = root.HAIKU_LIBRO_SEMANTICA?.servicios?.(origen.texto, {origen_campo:'notas_reserva'}) || [];
            if (unidades.length !== 1 || unidades[0].concepto !== 'masaje' || unidades[0].semantica !== 'SERVICIO_REAL') continue;
            const anterior = prepararServicio(item.reserva, unidades[0], item.asociacion);
            if (anterior.fecha !== s.fecha_servicio || anterior.hora !== horaCorta(s.hora_inicio) ||
                anterior.mapa.codigo !== codigoExistente(s) || Number(anterior.servicio.cantidad) !== Number(s.cantidad)) continue;
            const filas = diferenciasServicio(item, s);
            if (porCoordinar) filas.unshift({campo:'coordinacion',etiqueta:'Coordinación',
                libro:item.servicio.texto_original,proyecto:origen.texto});
            if (filas.length) cambios.push({ filas, servicio:s });
        }
        return cambios;
    }

    function cambioTinajaLibro(item, activos) {
        const destino = item.asociacion?.sistema;
        if (!esTinajaServicio(item.servicio) || !destino?.id || !item.fecha || !item.hora ||
            !['tinajaTonel','tinajaJacuzzi'].includes(item.mapa?.codigo)) return null;
        const registrados = activos.filter(s => s.estadia_id === destino.id && s.fecha_servicio === item.fecha &&
            ['tinajaTonel','tinajaJacuzzi'].includes(codigoExistente(s)));
        if (!registrados.length) return null;
        const actuales = depurarServicios(item.reserva).filter(s => esTinajaServicio(s)).map(s =>
            s.semantica === 'SERVICIO_REAL' ? prepararServicio(item.reserva,s,item.asociacion) : null);
        const mismoTurno = (a,s) => a && (revisionAdminValida(a,s) || a.fecha === s.fecha_servicio &&
            a.mapa.codigo === codigoExistente(s) && a.hora === horaCorta(s.hora_inicio) &&
            (!a.hora_fin || a.hora_fin === horaCorta(s.hora_fin)));
        const delDia = actuales.filter(a => a?.fecha === item.fecha);
        const nuevos = delDia.filter(a => !registrados.some(s => mismoTurno(a,s)));
        if (!nuevos.some(a => a.item_id === item.item_id)) return null;
        const retirados = registrados.filter(s => !actuales.some(a => mismoTurno(a,s)));
        if (!retirados.length) return {candidatos:[], reemplazo:null, adicional:true};
        // Un servicio agregado fuera del Libro no demuestra que se borró una
        // instrucción anterior; conserva su tratamiento como prestación distinta.
        if (!registrados.some(s => s.libro_revision_admin_v1 ||
            /\[HAKU-LIBRO-SERVICIO:srv:/.test(String(s.observaciones || '')))) return null;

        const fuente = retirados.length === 1 && nuevos.length === 1 &&
            actuales.every(a => a?.fecha && a.hora && a.mapa.codigo) &&
            fuenteTinajaIncorporada(item,retirados[0]);
        const textoActual = normalizar(item.reserva.texto_original);
        if (!fuente || !textoActual || textoActual.includes(normalizar(fuente.texto)))
            return {candidatos:retirados, reemplazo:null};

        const anterior = retirados[0], inicio = minutosHora(item.hora);
        const horas = normalizar(item.servicio.texto_original).match(/(?<![\d:.,])\b(\d+)\s*horas?\b/);
        const cantidad = horas ? Number(horas[1]) : Number(item.servicio.cantidad || 1);
        const fin = item.hora_fin || (Number.isInteger(inicio) && cantidad > 0 && inicio+cantidad*60 < 1440
            ? String(Math.floor((inicio+cantidad*60)/60)).padStart(2,'0') + ':' +
                String((inicio+cantidad*60)%60).padStart(2,'0') : null);
        const mismoCobro = item.intencion_cobro === (anterior.tipo_cobro === 'cortesia' ? 'cortesia' : 'cobrable');
        const monto = importeLibro(item.servicio), capacidad = item.mapa.codigo === 'tinajaJacuzzi' ? 5 : 3;
        const aplicable = item.completitud === 'COMPLETO' && anterior.estado_servicio === 'programado' &&
            cantidad === Number(anterior.cantidad) && item.personas === Number(anterior.personas) &&
            item.personas <= capacidad && mismoCobro && (monto == null || monto === Number(anterior.total)) &&
            fin && minutosHora(fin)-inicio === cantidad*60;
        return {candidatos:retirados, reemplazo:{
            servicio_id:anterior.id, fuente_anterior:fuente, codigo:item.mapa.codigo,
            hora:item.hora, fin, aplicable:Boolean(aplicable)
        }};
    }

    function codigosCompatibles(item) {
        if (item.resolucionManual && item.payload) return new Set([item.payload.codigo_servicio]);
        if (item.servicio?.concepto === "tinaja") return new Set(["tinajaJacuzzi", "tinajaTonel"]);
        if (item.mapa?.codigo) return new Set([item.mapa.codigo]);
        if (item.servicio?.concepto === "masaje") return new Set();
        return new Set();
    }

    // Explicar la diferencia entre fuentes sin exponer nombres de columnas.
    // Esta descripción no decide identidades ni autoriza cambios de cobro.
    function explicarDiferenciaCobro(item, candidatos, campos) {
        if (!campos.includes('tipo_cobro')) return null;
        const nombres = {hora_fin:'hora de término',personas:'personas',monto:'importe',total:'total',
            precio:'precio',cantidad:'cantidad',catalogo:'tipo de servicio',fecha:'fecha',horario:'horario'};
        const otros = [...new Set(campos.filter(x => x !== 'tipo_cobro').map(x => nombres[x] || 'otros datos'))];
        if (candidatos.length !== 1)
            return 'Hay varios servicios posibles en Proyecto H. Entre las diferencias está el cobro. Revisa cuál corresponde.' +
                (otros.length ? ` También difieren: ${otros.join(', ')}.` : '');
        const actual = candidatos[0], intencion = ['cortesia', 'cobrable'].includes(item.intencion_cobro)
            ? item.intencion_cobro : intencionCobroServicio(item.servicio);
        if (!['cortesia', 'cobrable'].includes(intencion))
            return 'El cobro del Libro no está claro y no coincide con Proyecto H. Revisa si corresponde cobrar o dar cortesía.' +
                (otros.length ? ` También difieren: ${otros.join(', ')}.` : '');
        const total = actual.total, importe = total != null && total !== '' && Number.isFinite(Number(total)) && Number(total) >= 0
            ? '$' + Number(total).toLocaleString('es-CL') : null;
        const registrado = actual.tipo_cobro === 'cortesia' ? 'cortesía' : actual.tipo_cobro === 'normal'
            ? importe ? `cobro de ${importe}` : 'con cobro, importe por verificar' : 'cobro por verificar';
        return `Libro: ${intencion === 'cortesia' ? 'cortesía' : 'con cobro'}. Proyecto H: ${registrado}. ` +
            (otros.length ? `También difieren: ${otros.join(', ')}. Revisa estos cambios.` : 'Falta actualizar el cobro.');
    }

    function diferenciasServicio(item, registrado) {
        const filas = [];
        const agregar = (campo, etiqueta, libro, proyecto, distinto = libro !== proyecto) => {
            if (libro != null && libro !== '' && distinto) filas.push({ campo, etiqueta, libro, proyecto: proyecto ?? 'Sin dato' });
        };
        const explicito = campo => item.proveniencia?.[campo] === 'EXPLICITO';
        const codigo = codigoExistente(registrado), tipo = item.mapa?.codigo;
        if (tipo && codigo && tipo !== codigo) agregar('catalogo', 'Servicio', item.mapa.nombre, nombreExistente(registrado), true);
        if (item.fechaFueraEstadia) agregar('fecha', 'Fecha', item.fecha + ' · fuera de la estadía', registrado.fecha_servicio, true);
        else if (explicito('fecha') || tipo === 'lateCheckout') agregar('fecha', 'Fecha', item.fecha, registrado.fecha_servicio);
        if (explicito('hora_inicio') && (!item.horaSalidaLibro || item.servicio.hora_fin))
            agregar('hora_inicio', 'Inicio', item.hora, horaCorta(registrado.hora_inicio) || null);
        const horaFin = item.horaSalidaLibro || item.hora_fin;
        if (item.horaSalidaLibro || explicito('hora_fin'))
            agregar('hora_fin', 'Término', horaFin, horaCorta(registrado.hora_fin) || null);
        const cantidad = item.servicio.concepto === 'masaje' && explicito('cantidad') ? item.servicio.cantidad
            : tipo === 'lateCheckout' || esTinajaServicio(item.servicio) ? horasDeclaradasServicio(item.servicio.texto_original) : null;
        if (cantidad != null && registrado.cantidad != null)
            agregar('cantidad', item.servicio.concepto === 'masaje' ? 'Cantidad' : 'Horas', cantidad, Number(registrado.cantidad));
        if (explicito('personas') && Number(registrado.personas) > 0)
            agregar('personas', 'Personas', item.personas, Number(registrado.personas));
        const importe = importeLibro(item.servicio), total = registrado.total != null ? Number(registrado.total) : null;
        if (importe != null && Number.isFinite(total)) agregar('monto', 'Importe indicado', '$' + importe.toLocaleString('es-CL'), '$' + total.toLocaleString('es-CL'));
        if (explicito('tipo_cobro') && ['cortesia','cobrable'].includes(item.intencion_cobro) &&
            ['cortesia','normal'].includes(registrado.tipo_cobro))
            agregar('tipo_cobro', 'Cobro', item.cortesia ? 'Cortesía' : 'Cobrable', registrado.tipo_cobro === 'cortesia' ? 'Cortesía' : 'Cobrable');
        const turnos = item.servicio.unidad_servicio?.turnos_masaje;
        if (!item.servicio.simultaneo && turnos?.length > 1 &&
            registrado.estadia_id === item.asociacion?.sistema?.id && fuenteServicioIncorporado(registrado)) {
            const ultimo = minutosHora(turnos.at(-1)), fin = minutosHora(horaCorta(registrado.hora_fin));
            if (ultimo != null && fin != null && fin < ultimo + item.servicio.duracion_minutos) {
                const registradoHora = [horaCorta(registrado.hora_inicio),horaCorta(registrado.hora_fin)].filter(Boolean).join('–');
                agregar('turnos', 'Turnos', turnos.join(' y '), registradoHora, true);
            }
        }
        return filas;
    }

    function resolucionManualVigente(item, registrado) {
        const d = registrado.libro_resolucion_manual_v1, guardado = d?.resuelto;
        if (d?.version !== 1 || d.item_id !== item.item_id || !guardado || item.fechaFueraEstadia) return false;
        const evidencia = evidenciaManual(item);
        if (!Object.keys(evidencia).every(k => evidencia[k] === d.evidencia_original?.[k])) return false;
        return guardado.estadia_id === registrado.estadia_id && guardado.reserva_id === registrado.reserva_id &&
            guardado.codigo_servicio === codigoExistente(registrado) && guardado.fecha_servicio === registrado.fecha_servicio &&
            guardado.hora === horaCorta(registrado.hora_inicio) && guardado.hora_fin === horaCorta(registrado.hora_fin) &&
            guardado.tipo_cobro === registrado.tipo_cobro && Number(guardado.total) === Number(registrado.total) &&
            Number(guardado.cantidad) === Number(registrado.cantidad) && Number(guardado.personas) === Number(registrado.personas);
    }

    function decisionServicioExistente(item, existentes) {
        const decision = resolverServicioExistente(item, existentes);
        const candidato = decision.candidato || (decision.candidatos?.length === 1 && decision.candidatos[0]);
        if (!candidato || decision.diferencia || decision.revision_admin || decision.reemplazo_libro || decision.cambio_horario_fullday ||
            decision.conflicto_tinaja_promo || resolucionManualVigente(item, candidato)) return decision;
        const filas = diferenciasServicio(item, candidato);
        if (!filas.length) return decision;
        return { ...decision, estado:'revisar', candidatos:[candidato],
            contradicciones:[...new Set([...(decision.contradicciones || []), ...filas.map(f => f.campo)])],
            diferencia:{ filas, servicio:candidato },
            motivo: decision.estado === 'existente' ? 'El servicio está registrado y hay diferencias por revisar.' : decision.motivo };
    }

    function compararTurnosMasaje(item, activos, estadiaId) {
        const turnos = item.servicio.unidad_servicio.turnos_masaje;
        const duracion = item.servicio.duracion_minutos;
        const revisar = motivo => ({ estado:'revisar', motivo });
        if (!item.fecha || item.fechaFueraEstadia || !item.mapa?.codigo || !estadiaId)
            return revisar('Falta comprobar la fecha, el tipo o la estadía de los dos turnos.');
        const [primero, segundo] = turnos.map(minutosHora);
        if (item.servicio.simultaneo || primero + duracion > segundo || segundo + duracion >= 1440)
            return revisar('Revisa el orden, la duración y el día de los dos turnos indicados en el Libro.');

        const inicio = s => minutosHora(horaCorta(s.hora_inicio));
        const fin = s => minutosHora(horaCorta(s.hora_fin));
        const inicios = [primero, segundo];
        const candidatos = activos.filter(s => s.fecha_servicio === item.fecha && /^masaje/i.test(codigoExistente(s) || '') &&
            inicio(s) != null && inicios.some(t => inicio(s) < t + duracion && (fin(s) ?? inicio(s) + 1) > t));
        const corresponde = s => s.estadia_id === estadiaId && codigoExistente(s) === item.mapa.codigo;
        const coincide = (s, desde, hasta, cantidad) => corresponde(s) &&
            inicio(s) === desde && fin(s) === hasta && Number(s.cantidad) === cantidad &&
            item.intencion_cobro === 'cobrable' && s.tipo_cobro === 'normal';
        const unico = candidatos.length === 1 ? candidatos[0] : undefined;
        if (unico && primero + duracion === segundo && coincide(unico, primero, segundo + duracion, 2))
            return { estado:'existente', candidatos, candidato:unico, motivo:'El registro abarca ambos turnos.' };
        const importe = importeLibro(item.servicio);
        if (candidatos.length === 2 && inicios.every(t => candidatos.some(s => coincide(s, t, t + duracion, 1))) &&
            (importe == null || candidatos.every(s => s.total != null) && candidatos.reduce((n, s) => n + Number(s.total), 0) === importe))
            return { estado:'existente', candidatos, motivo:'Ambos turnos están registrados.' };

        const faltantes = turnos.filter((_, i) => !candidatos.some(s => corresponde(s) &&
            inicio(s) <= inicios[i] && fin(s) != null && fin(s) >= inicios[i] + duracion));
        const horarios = candidatos.map(s => [horaCorta(s.hora_inicio), horaCorta(s.hora_fin)].filter(Boolean).join('–'));
        const cantidadYaRegistrada = unico && corresponde(unico) && Number(unico.cantidad) === turnos.length;
        return {
            estado:'revisar', candidatos,
            motivo: faltantes.length === 1 && cantidadYaRegistrada
                ? `Los dos masajes figuran en el horario ${horarios[0]}. Revisa cómo distribuirlos entre las ${turnos.join(' y ')} en la agenda.`
                : faltantes.length === 1 ? `Falta el turno de las ${faltantes[0]} en la agenda de Proyecto H.`
                : faltantes.length === 2 ? 'Falta comprobar ambos turnos en la agenda de Proyecto H.'
                : 'Revisa los registros de ambos turnos en la agenda de Proyecto H.',
            diferencia:{ servicio:unico, filas:[{ campo:'turnos', etiqueta:'Turnos', libro:turnos.join(' y '),
                proyecto:horarios.join(' · ') || 'Sin horario registrado' }] }
        };
    }

    function resolverServicioExistente(item, existentes) {
        if (item?.semantica !== "SERVICIO_REAL") return { estado: "no_aplica", motivo: "La identidad sólo se resuelve para SERVICIO_REAL." };
        const reservaId = item.payload?.reserva_id || (item.asociacion?.estado === 'asociada' ? item.asociacion.sistema.reserva_id : null);
        if (!reservaId) return { estado: "revisar", motivo: "Falta la reserva destino para comprobar el servicio." };
        const estadiaId = item.payload?.estadia_id || item.asociacion?.sistema?.id || null;
        const activos = existentes.filter(x => x.reserva_id === reservaId && !/cancelad|no_show|anulad/i.test(String(x.estado_servicio || "")) &&
            (!estadiaId || !x.estadia_id || x.estadia_id === estadiaId));
        const pendientesReprogramacion=activos.filter(s=>root.HAIKU_REPROGRAMACION_V1?.revisionServicio(s)&&
            codigoExistente(s)===item.mapa?.codigo&&(['lateCheckout','earlyCheckin'].includes(codigoExistente(s))||s.fecha_servicio===item.fecha));
        if(pendientesReprogramacion.length)return {estado:'revisar',candidatos:pendientesReprogramacion,
            motivo:'El servicio requiere revisión después de reprogramar la estadía. No está confirmado para el nuevo destino.'};
        if (item.servicio?.unidad_servicio?.turnos_explicitos) return compararTurnosMasaje(item, activos, estadiaId);
        const revisados = activos.filter(s => revisionAdminValida(item,s));
        if (revisados.length === 1) return { estado:'existente',candidato:revisados[0],revision_admin:true,
            motivo:`Revisión del administrador: ${revisados[0].libro_revision_admin_v1.motivo}.` };
        const cambioLibro = cambioTinajaLibro(item,activos);
        if (cambioLibro?.reemplazo) return {
            estado:'revisar', candidatos:cambioLibro.candidatos, conflicto_tinaja_existente:true,
            reemplazo_libro:cambioLibro.reemplazo, contradicciones:['tipo_u_horario'],
            motivo:'Tinaja modificada en el Libro: la información anterior fue retirada y reemplazada por ' +
                item.mapa.nombre + ' a las ' + item.hora + '. Se actualizará el mismo servicio, sin crear otro.' +
                (cambioLibro.reemplazo.aplicable ? '' : ' Revisa también las diferencias de estado, duración, personas o cobro.')
        };
        if (item.reglaFullDay?.cambioHorario) {
            const cambio = item.reglaFullDay.cambioHorario;
            return { estado:'revisar', candidatos:activos.filter(x=>x.id===cambio.servicioId),
                cambio_horario_fullday:true, contradicciones:['horario'],
                motivo:`Ya existe la hora de tinaja de cortesía (${cambio.anterior}). El Libro indica ${cambio.hora}–${cambio.fin}. Confirma si se modificó el horario de la misma tinaja.` };
        }
        if (item.promocion && esTinajaServicio(item.servicio) && item.hora &&
            intencionCobroServicio(item.servicio)==='no_determinada') {
            const tinajas=activos.filter(x=>['tinajaTonel','tinajaJacuzzi'].includes(codigoExistente(x)) && x.fecha_servicio===item.fecha);
            if(tinajas.length && !tinajas.some(x=>(!item.mapa?.codigo || codigoExistente(x)===item.mapa.codigo) &&
                horaCorta(x.hora_inicio)===item.hora && (!item.hora_fin || horaCorta(x.hora_fin)===item.hora_fin)))
                return {estado:'revisar',candidatos:tinajas,conflicto_tinaja_promo:true,motivo:
                    `Ya existe ${nombreExistente(tinajas[0])} ${horaCorta(tinajas[0].hora_inicio)}–${horaCorta(tinajas[0].hora_fin)}. El Libro indica otro tipo u horario de tinaja. ¿Se modificó la tinaja registrada? El administrador puede resolverlo desde Aprobación manual.`};
        }
        const contradiccionesManual = x => {
            const p = item.resolucionManual && item.payload, campos = [];
            if (!p) return campos;
            if (codigoExistente(x) !== p.codigo_servicio) campos.push('catalogo');
            if (x.tipo_cobro !== p.tipo_cobro) campos.push('tipo_cobro');
            if (Number(x.total) !== item.precio.total) campos.push('precio');
            if (Number(x.cantidad) !== p.cantidad) campos.push('cantidad');
            const coincideHora = (valor, esperado) => horaCorta(valor) === esperado &&
                /^\d{1,2}:\d{2}(?::00(?:\.0+)?)?$/.test(String(valor || ''));
            if (x.fecha_servicio !== p.fecha_servicio) campos.push('fecha');
            if (!coincideHora(x.hora_inicio, p.hora) || !coincideHora(x.hora_fin, item.hora_fin)) campos.push('horario');
            if (p.codigo_servicio !== 'lateCheckout' && Number(x.personas) !== p.personas) campos.push('personas');
            return campos;
        };
        const marca = `[HAKU-LIBRO-SERVICIO:${item.item_id}]`, porOrigen = activos.filter(x => String(x.observaciones || "").includes(marca));
        if (porOrigen.length === 1) {
            const x = porOrigen[0];
            // El identificador depende del texto, no de su color. Una edición
            // de amarillo a rojo no puede ocultar un cobro que ya existe.
            if (esTinajaServicio(item.servicio) && item.evidencia_origen?.cobro_color &&
                ['cortesia','cobrable'].includes(item.intencion_cobro) &&
                (item.intencion_cobro === 'cortesia') !== (x.tipo_cobro === 'cortesia'))
                return { estado:'revisar', candidatos:porOrigen, contradicciones:['tipo_cobro'],
                    motivo:explicarDiferenciaCobro(item,porOrigen,['tipo_cobro']) };
            if (item.reglaFullDay && x.tipo_cobro !== 'cortesia')
                return { estado:'revisar', candidatos:porOrigen, contradicciones:['tipo_cobro'],
                    motivo:'La tinaja del mismo origen aún figura cobrable; Full Day incluye una hora de cortesía.' };
            if (contradiccionesManual(x).length)
                return { estado: 'revisar', candidatos: porOrigen, motivo: 'El servicio del mismo origen contradice los datos confirmados; no se creará otro.' };
            return { estado: "existente", candidato: x, candidatos: porOrigen, motivo: "Mismo origen estable." };
        }
        if (porOrigen.length > 1) return { estado: "revisar", candidato: null, candidatos: porOrigen, motivo: "El mismo origen identifica varios servicios activos." };

        const esExplicito = campo => item?.proveniencia?.[campo]
            ? item.proveniencia[campo] === "EXPLICITO"
            : true;
        const contradiccionesExplicitas = (candidato, horaFin) => {
            const campos = [];
            if (esExplicito("hora_fin") && horaFin && horaCorta(candidato.hora_fin) !== horaFin) campos.push("hora_fin");
            if (esExplicito("personas") && Number.isInteger(item.personas) && item.personas > 0 &&
                Number(candidato.personas) > 0 && Number(candidato.personas) !== item.personas) campos.push("personas");
            if (esExplicito("monto") && item.servicio?.monto != null && candidato.total != null &&
                Number.isFinite(Number(item.servicio.monto)) && Number(candidato.total) !== Number(item.servicio.monto)) campos.push("monto");
            return campos;
        };
        if (item.servicio?.promoTinajaMixta?.version === 1) {
            const coincidentes = activos.filter(x =>
                ['tinajaTonel','tinajaJacuzzi'].includes(codigoExistente(x)) &&
                x.fecha_servicio === item.fecha);
            if (coincidentes.length) return { estado:'revisar',candidatos:coincidentes,
                motivo:'Ya existe una tinaja en la misma estadía y fecha. No se creará otra; revisa el servicio existente.' };
        }
        const codigos = codigosCompatibles(item), hora = horaCorta(item.hora), horaFin = horaCorta(item.hora_fin);
        if (item.horaSalidaLibro && !item.resolucionManual) {
            const lates = activos.filter(x => x.estadia_id === estadiaId && codigoExistente(x) === 'lateCheckout');
            if (lates.length === 1) return { estado:'existente', candidato:lates[0], candidatos:lates,
                motivo:'Late Check-out único de la estadía.' };
            if (lates.length > 1) return { estado:'revisar', candidatos:lates,
                motivo:'Hay varios Late Check-out registrados para esta estadía.' };
        }
        if (item.resolucionManual && item.mapa.codigo === 'lateCheckout') {
            const lates = activos.filter(x => codigoExistente(x) === 'lateCheckout');
            if (lates.length === 1 && contradiccionesManual(lates[0]).length)
                return { estado: 'revisar', candidatos: lates, motivo: 'El Late Check-out existente contradice la fecha, horario, cobro, cantidad o precio confirmado.' };
        }
        // Ausencia de hora en el Libro no contradice una hora ya registrada.
        // Sin hora, exigir estadía exacta y un único candidato ANTES de comparar importes.
        // Fecha y cobro explícitos pueden distinguir una tinaja cobrable de una cortesía.
        if (codigos.size && (hora || estadiaId && !item.resolucionManual)) {
            let mismoHechoBase = activos.filter(x => codigos.has(codigoExistente(x)) &&
                (!item.fecha || x.fecha_servicio === item.fecha) &&
                (hora ? horaCorta(x.hora_inicio) === hora : x.estadia_id === estadiaId));
            const textoOrigen = normalizar(`${item.servicio?.texto_original || ""} ${item.servicio?.texto_fuente_completo || ""}`);
            const cortesiaExplicita = Boolean(item.reglaFullDay || item.reglaPromo) ||
                esExplicito("tipo_cobro") && Boolean(item.evidencia_origen?.cortesia || item.servicio?.cortesia || /\bcortesia\b|\bregalo\b/.test(textoOrigen));
            const cobroExplicito = esExplicito("tipo_cobro") && Boolean(item.evidencia_origen?.pendiente_pago || item.servicio?.pendiente ||
                /\b(?:x|por)\s+(?:cobrar|pagar)\b|\bpendiente\s+(?:(?:de|por)\s+)?(?:pago|pagar|cobro|cobrar)\b|\b(?:pago|cobro)\s+pendiente\b/.test(textoOrigen));
            const contradiccionesFinancieras = candidato => {
                const campos = [];
                if (cortesiaExplicita && candidato.tipo_cobro !== "cortesia") campos.push("tipo_cobro");
                if (cortesiaExplicita && candidato.tipo_cobro === "cortesia" && candidato.total != null &&
                    Number.isFinite(Number(candidato.total)) && Number(candidato.total) !== 0) campos.push("total");
                if (cobroExplicito && candidato.tipo_cobro === "cortesia") campos.push("tipo_cobro");
                return campos;
            };
            if (!hora && mismoHechoBase.length > 1) {
                const porCobro = item.fecha && (cortesiaExplicita || cobroExplicito)
                    ? mismoHechoBase.filter(candidato => !contradiccionesFinancieras(candidato).length) : [];
                if (porCobro.length === 1) mismoHechoBase = porCobro;
                else return { estado:'revisar', candidatos:mismoHechoBase,
                    motivo:'Hay varios servicios del mismo tipo en la estadía; falta un horario que los distinga.' };
            }
            const contradiccionesSinHora = candidato => {
                if (hora) return [];
                const campos = [], monto = importeLibro(item.servicio);
                const importes = importesTexto(item.servicio);
                if (importes.some(x => x == null) || new Set(importes).size > 1 ||
                    monto != null && Number(candidato.total) !== monto) campos.push('monto');
                // Sólo cantidades escritas: no comparar contra el 1 predeterminado del lector.
                const cantidad = normalizar(item.servicio?.texto_original).match(
                    /\b(\d+)\s*(?:horas?|servicios?|tinajas?|jacuzzis?|toneles?|masajes?)\b/);
                if (cantidad && Number(candidato.cantidad) !== Number(cantidad[1])) campos.push('cantidad');
                return campos;
            };
            const evaluados = mismoHechoBase.map(candidato => ({ candidato,
                contradicciones: [...new Set([...contradiccionesExplicitas(candidato, horaFin), ...contradiccionesFinancieras(candidato), ...contradiccionesManual(candidato), ...contradiccionesSinHora(candidato)])] }));
            const compatibles = evaluados.filter(x => !x.contradicciones.length).map(x => x.candidato);
            if (compatibles.length === 1) return { estado: "existente", candidato: compatibles[0], candidatos: compatibles,
                motivo: !hora ? "Servicio único por reserva, estadía y tipo; horario recuperado de Proyecto H." :
                    item.fecha ? "Servicio equivalente único en Proyecto H." : "Servicio equivalente único por reserva, hora e intención financiera; la fecha ausente no se inventa." };
            if (compatibles.length > 1) return { estado: "revisar", candidato: null, candidatos: compatibles, motivo: "Hay más de un servicio existente compatible; no se elige automáticamente." };
            if (mismoHechoBase.length) {
                const contradicciones = [...new Set(evaluados.flatMap(x => x.contradicciones))];
                return { estado: "revisar", candidato: null, candidatos: mismoHechoBase, contradicciones,
                    motivo: item.reglaFullDay ? "Full Day incluye una hora de cortesía; el servicio existente figura como cobrable." :
                        explicarDiferenciaCobro(item,mismoHechoBase,contradicciones) ||
                        `El servicio existente contradice datos explícitos del Libro: ${contradicciones.join(", ")}.` };
            }
        }
        if (cambioLibro?.candidatos.length) return {
            estado:'revisar', candidatos:cambioLibro.candidatos, conflicto_tinaja_existente:true,
            motivo:'Hay tinajas registradas que no coinciden con el Libro actual. Falta una correspondencia única con la información anterior; revisa el servicio existente antes de agregar otro.'
        };
        // Tonel y Jacuzzi son alternativas de la misma prestación. Antes de
        // proponer un alta, buscar también el otro tipo en la misma estadía,
        // fecha y franja horaria. El precio no distingue estas identidades.
        if (esTinajaServicio(item.servicio) && estadiaId && item.fecha && hora && !cambioLibro?.adicional &&
            ['tinajaTonel','tinajaJacuzzi'].includes(item.mapa?.codigo)) {
            const inicio = minutosHora(hora);
            // HRS junto a 19:15 es la unidad del reloj, no quince horas.
            const horasEscritas = Number(normalizar(item.servicio.texto_original).match(/(?<![\d:.,])\b(\d+)\s*horas?\b/)?.[1]);
            const fin = minutosHora(horaFin) ?? (horasEscritas > 0 && inicio + horasEscritas * 60 <= 1440 ? inicio + horasEscritas * 60 : null);
            const candidatos = activos.filter(x => (!x.estadia_id || x.estadia_id === estadiaId) &&
                x.fecha_servicio === item.fecha && ['tinajaTonel','tinajaJacuzzi'].includes(codigoExistente(x)) &&
                codigoExistente(x) !== item.mapa.codigo && (() => {
                    const a = minutosHora(horaCorta(x.hora_inicio)), b = minutosHora(horaCorta(x.hora_fin));
                    return a === inicio || Number.isInteger(a) && Number.isInteger(b) && b > a &&
                        (Number.isInteger(fin) && fin > inicio ? inicio < b && a < fin : inicio >= a && inicio < b);
                })());
            if (candidatos.length) return { estado:'revisar', candidatos, conflicto_tinaja_existente:true,
                contradicciones:['tipo_tinaja'], motivo:candidatos.length === 1
                    ? `Posible modificación: ya existe ${nombreExistente(candidatos[0])} el ${item.fecha} a las ${horaCorta(candidatos[0].hora_inicio)}. El Libro indica ${item.mapa.nombre} a las ${hora}. Revisa si se trasladó la misma tinaja; no se añadirá una segunda.`
                    : 'Hay varias tinajas registradas en esa fecha y franja horaria. Revisa cuál fue modificada; no se añadirá otra ni se elegirá una automáticamente.' };
        }
        // Mismo grupo de masajes ya registrado, pero otro subtipo: no crear
        // uno nuevo ni cambiar un servicio cobrado. Mostrar la discrepancia.
        if (item.servicio?.concepto === 'masaje' && item.fecha && hora &&
            /^masaje(?:Terapeutico|Descontracturante)(30|60)$/.test(item.mapa?.codigo || '') &&
            (item.reserva.servicios || []).filter(s => s.concepto === 'masaje' && s.hora === hora).length === 1) {
            const duracion = item.servicio.duracion_minutos;
            const otrosTipos = activos.filter(x => x.estadia_id === estadiaId &&
                x.fecha_servicio === item.fecha && horaCorta(x.hora_inicio) === hora &&
                /^masaje(?:Terapeutico|Descontracturante)(30|60)$/.test(codigoExistente(x) || '') &&
                codigoExistente(x).endsWith(String(duracion)) && !codigos.has(codigoExistente(x)));
            if (otrosTipos.length) return { estado:'revisar', candidatos:otrosTipos,
                conflicto_tipo_masaje:true, contradicciones:['tipo_masaje'],
                motivo:'Ya hay masajes registrados en esa fecha y hora, pero el tipo difiere del Libro. No se crearán otros ni se modificará el cobro.' };
        }
        const masajesModificados = cambioMasajeLibro(item, activos);
        if (masajesModificados.length) return { estado:'revisar', candidatos:masajesModificados.map(x => x.servicio),
            diferencia:masajesModificados.length === 1 ? masajesModificados[0] : null, posibleCambio:true,
            motivo:masajesModificados.length === 1 ? 'Posible cambio de un masaje ya incorporado desde el Libro.'
                : 'Hay varios masajes registrados que podrían corresponder a esta modificación.' };
        const identidad = root.HAIKU_SERVICIOS_IDENTIDAD_V1;
        if (identidad?.resolverServicio && item.payload) {
            return identidad.resolverServicio({
                ...item.payload,
                total: item.servicio?.monto,
                item_id: item.item_id
            }, existentes);
        }
        if (!item.fecha || (codigos.size && !hora)) return { estado: "revisar", candidato: null, candidatos: [], motivo: "Falta fecha u hora para comprobar el servicio existente sin adivinar." };
        return { estado: "nuevo", candidato: null, candidatos: [], motivo: "No existe un servicio operativo compatible." };
    }

    // Sólo el servicio único ya existente: la única discrepancia del Libro
    // debe ser tipo_cobro. No autoriza crear otro servicio ni aceptar cambios extra.
    function cambioCortesiaExistente(item, decision) {
        const candidatos = decision?.candidatos || [], actual = candidatos[0];
        const codigo = codigoExistente(actual), esperado = item?.payload;
        const destino = item?.asociacion?.sistema;
        // El Libro puede indicar sólo el inicio. Cambiar el cobro conserva el
        // término verificado del servicio; no calcula ni cambia su horario.
        const fin = item?.hora_fin || horaCorta(actual?.hora_fin);
        if (!item?.hora_fin) {
            if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(fin || '')) return null;
            const duracion = (minutosHora(fin) - minutosHora(item?.hora) + 1440) % 1440;
            if (!duracion || duracion !== Number(actual?.cantidad) * 60) return null;
            const texto = normalizar(item?.servicio?.texto_original).replace(
                /\b([01]?\d|2[0-3])[:.,]([0-5]\d)\s*(?:horas?|hra?s?|hr|h)\b/g,
                (valor, hh, mm) => Number(hh)*60+Number(mm) === minutosHora(item?.hora) ? ' ' : valor);
            const duraciones = [...texto.matchAll(/\b(\d+(?:[.,]\d+)?)\s*(horas?|hra?s?|hr\b|h\b|minutos?|mins?|min\b)/g)];
            if (/\b(?:media\s+hora|hora\s+y\s+media|adicional|extension)\b/.test(texto) ||
                duraciones.some(m => Number(m[1].replace(',','.')) * (/^min/.test(m[2]) ? 1 : 60) !== duracion)) return null;
        }
        if (decision?.estado !== 'revisar' || candidatos.length !== 1 ||
            decision.contradicciones?.length !== 1 || decision.contradicciones[0] !== 'tipo_cobro' ||
            item?.semantica !== 'SERVICIO_REAL' || item.completitud !== 'COMPLETO' ||
            item.intencion_cobro !== 'cortesia' ||
            !['EXPLICITO','INFERIDO_FULLDAY_VERIFICADO'].includes(item.proveniencia?.tipo_cobro) ||
            item.resolucionManual || item.asociacion?.estado !== 'asociada' ||
            esperado?.tipo_cobro !== 'cortesia' ||
            !['tinajaTonel','tinajaJacuzzi'].includes(codigo) || codigo !== esperado.codigo_servicio ||
            !actual?.id || !destino?.id || !destino?.reserva_id ||
            actual.reserva_id !== destino.reserva_id || actual.estadia_id !== destino.id ||
            actual.tipo_cobro !== 'normal' || !Number.isSafeInteger(Number(actual.total)) ||
            Number(actual.total) <= 0 || actual.fecha_servicio !== esperado.fecha_servicio ||
            !fin || horaCorta(actual.hora_inicio) !== esperado.hora ||
            horaCorta(actual.hora_fin) !== fin ||
            Number(actual.cantidad) !== Number(esperado.cantidad) ||
            Number(actual.personas) !== Number(esperado.personas)) return null;
        return Object.freeze({ servicioId:actual.id, reservaId:destino.reserva_id,
            estadiaId:destino.id, codigo, fecha:actual.fecha_servicio,
            hora:esperado.hora, fin, personas:Number(actual.personas),
            cantidad:Number(actual.cantidad), total:Number(actual.total) });
    }

    function aplicarServicioExistente(item, decision) {
        const existente = decision.candidato, codigo = codigoExistente(existente);
        item.estado = "existente";
        item.identidad = "YA_EXISTE";
        item.decision_identidad = "existente";
        item.servicio_existente = existente;
        item.intencion_cobro = existente?.tipo_cobro === "cortesia" ? "cortesia" : "cobrable";
        item.cortesia = item.intencion_cobro === "cortesia";
        item.fecha = item.fecha || existente?.fecha_servicio || null;
        item.hora = item.hora || horaCorta(existente?.hora_inicio) || null;
        item.hora_fin = item.hora_fin || horaCorta(existente?.hora_fin) || null;
        if (item.horaSalidaLibro) item.hora = horaCorta(existente?.hora_inicio) || null;
        if (item.resolucionManual || decision.revision_admin) {
            item.fecha = existente.fecha_servicio; item.hora = horaCorta(existente.hora_inicio);
            item.hora_fin = horaCorta(existente.hora_fin); item.personas = Number(existente.personas);
        }
        if ((!Number.isInteger(item.personas) || item.personas <= 0) && Number(existente?.personas) > 0) item.personas = Number(existente.personas);
        item.payload = null;
        item.razones = [];
        if (codigo) item.mapa = { ...item.mapa, codigo, nombre: nombreExistente(existente) };
        item.inferencias = [...new Set([...(item.inferencias || []), `${decision.motivo} Proyecto H conserva la autoridad sobre este servicio${item.cortesia ? " de cortesía" : ""}.`])];
        return item;
    }

    // Leer el estado del cargo de CADA servicio existente, no el saldo total
    // de la reserva ni un antiguo texto del Libro que diga "por pagar".
    async function anexarFinanzasServiciosRegistrados(items, cliente) {
        const registrados = items.filter(i => (i.estado === 'existente' || i.conflicto_tipo_masaje || i.conflicto_tinaja_promo || i.conflicto_tinaja_existente) && i.servicio_existente?.id);
        const desconocido = () => ({ estado:'por_verificar', etiqueta:'Pago por verificar' });
        for (const item of registrados) item.finanzas_existente = { ...desconocido(),
            etiqueta: item.cortesia ? 'cortesía · finanzas por verificar' : 'Pago por verificar' };
        if (!registrados.length || root.haikuTienePermiso?.('pagos.ver') !== true) return;
        const ids = [...new Set(registrados.map(i => i.servicio_existente.id))];
        let cargos = [];
        try {
            for (let pagina = 0; pagina < 20; pagina++) {
                let q = cliente.from('vista_estado_cargos').select(
                    'cargo_id,reserva_id,estadia_id,servicio_id,monto,monto_ajustado,aplicado_neto,saldo_cargo,estado,estado_pago'
                ).in('servicio_id', ids);
                if (typeof q.order === 'function') q = q.order('cargo_id');
                const paginado = typeof q.range === 'function';
                const r = await (paginado ? q.range(pagina * 500, pagina * 500 + 499) : q);
                if (r?.error || !Array.isArray(r?.data)) throw Error('No se pudo leer el saldo del servicio');
                cargos.push(...r.data);
                if (!paginado || r.data.length < 500) break;
                if (pagina === 19) throw Error('Lectura financiera incompleta');
            }
            if (cargos.some(c => !c.cargo_id) || new Set(cargos.map(c => c.cargo_id)).size !== cargos.length)
                throw Error('Lectura financiera duplicada o incompleta');
        } catch (_) { return; } // Sin lectura nunca anunciar pagado ni pendiente cero.
        const entero = v => v != null && String(v).trim() !== '' &&
            Number.isSafeInteger(Number(v)) && Number(v) >= 0;
        const dinero = n => '$' + n.toLocaleString('es-CL');
        for (const item of registrados) {
            const s = item.servicio_existente;
            const filas = cargos.filter(c => c.servicio_id === s.id);
            if (filas.some(c => c.reserva_id !== s.reserva_id ||
                s.estadia_id && c.estadia_id !== s.estadia_id ||
                !['activo','anulado'].includes(c.estado))) continue;
            const activos = filas.filter(c => c.estado === 'activo');
            if (!activos.length) {
                item.finanzas_existente = s.tipo_cobro === 'cortesia' && Number(s.total) === 0
                    ? { estado:'cortesia', etiqueta:'Cortesía · sin cobro', saldo:0 }
                    : { estado:'sin_cargo_activo', etiqueta:'Sin cargo activo · revisar finanzas' };
                continue;
            }
            if (activos.length !== 1) continue; // No ocultar cargos duplicados o incoherentes.
            const c = activos[0];
            if (![c.monto,c.monto_ajustado,c.aplicado_neto,c.saldo_cargo].every(entero) ||
                Number(c.monto) !== Number(s.total)) continue;
            const total = Number(c.monto_ajustado), aplicado = Number(c.aplicado_neto), saldo = Number(c.saldo_cargo);
            if (aplicado > total || saldo !== total - aplicado) continue;
            const base = { cargo_id:c.cargo_id, total, aplicado, saldo };
            if (s.tipo_cobro === 'cortesia' && Number(s.total) === 0 && saldo === 0)
                item.finanzas_existente = { ...base, estado:'cortesia', etiqueta:'Cortesía · sin cobro' };
            else if (total === 0)
                item.finanzas_existente = { ...base, estado:'sin_saldo_ajustado', etiqueta:'Sin saldo · cargo ajustado' };
            else if (saldo === 0)
                item.finanzas_existente = { ...base, estado:'pagado', etiqueta:'Pagado ' + dinero(aplicado) + ' · saldo $0' };
            else if (aplicado > 0)
                item.finanzas_existente = { ...base, estado:'parcial', etiqueta:'Pago parcial · pendiente ' + dinero(saldo) };
            else
                item.finanzas_existente = { ...base, estado:'pendiente', etiqueta:'Pendiente ' + dinero(saldo) };
        }
    }

    function servicioYaExiste(item, existentes) {
        return decisionServicioExistente(item, existentes).estado === "existente";
    }

    function notaYaExiste(item, existentes) {
        if (!item.payload) return false;
        const tipo = `libro_reserva:${item.item_id}`, texto = normalizar(item.payload.texto);
        return existentes.some(x => x.reserva_id === item.payload.reserva_id && (x.tipo === tipo || normalizar(x.texto) === texto));
    }

    const formaNota = texto => normalizar(texto).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    const estructuraNota = texto => formaNota(texto)
        .replace(/\b(?:\d+|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez)\b/g, ' ')
        .replace(/\b(cenicero|sacacorcho|bata|toalla|bolsa|cama|cuna|vaso|utensilio)s\b/g, '$1')
        .replace(/\s+/g, ' ').trim();

    function revisarNota(item, items, existentes) {
        item.estado = item.payload ? 'listo' : 'revisar';
        if (!item.payload) return;
        if (existentes.notasSinVerificar) {
            item.estado = 'revisar'; item.payload = null;
            item.razones.push('Falta comprobar las notas registradas en Proyecto H.');
            return;
        }
        if (notaYaExiste(item, existentes.notas)) { item.estado = 'existente'; return; }
        const destino = item.asociacion.sistema, actual = formaNota(item.texto), estructura = estructuraNota(item.texto);
        if (!estructura) return;
        const notasLibro = items.filter(n => n.kind === 'nota' && n.asociacion?.sistema?.id === destino.id);
        const candidatos = existentes.notas.filter(n =>
            n.reserva_id === destino.reserva_id &&
            (n.tipo === 'operativa_resumen' || String(n.tipo || '').startsWith('libro_reserva:nota:')) &&
            (n.estadia_id ? n.estadia_id === destino.id : n.tipo === 'libro_reserva:' + claveNota(item.reserva,n.texto)) &&
            estructuraNota(n.texto) === estructura);
        if (candidatos.some(n => formaNota(n.texto) === actual)) { item.estado = 'existente'; return; }
        const retiradas = candidatos.filter(n => !notasLibro.some(l => formaNota(l.texto) === formaNota(n.texto)));
        if (!retiradas.length) return;
        item.estado = 'revisar'; item.payload = null;
        if (retiradas.length === 1 && notasLibro.filter(n => estructuraNota(n.texto) === estructura).length === 1) {
            item.diferenciaRegistrada = { filas:[{campo:'nota',etiqueta:'Nota',libro:item.texto,proyecto:retiradas[0].texto}] };
            item.razones.push('La instrucción del Libro difiere de la nota registrada.');
        } else item.razones.push('Hay varias notas relacionadas. Revisa cuál corresponde al cambio.');
    }

    function aplicarNocheManual(item, overrides) {
        const eleccion = overrides.get(item.item_id);
        if (!eleccion) return item;
        if (eleccion.invalidada || eleccion.firma !== item.firmaNoche || !item.puedeElegirNoche ||
            !item.opcionesNoches.some(n => n.noche_indice === eleccion.noche_indice)) {
            // La vista obsoleta no puede volver a habilitarse en un segundo intento.
            overrides.set(item.item_id, { ...eleccion, invalidada: true });
            item.razones.push('La confirmación de noche quedó invalidada; vuelve a revisar.');
            item.puedeElegirNoche = false;
            return item;
        }
        return { ...prepararServicio(item.reserva, item.servicio, item.asociacion, eleccion.noche_indice), firmaNoche: item.firmaNoche };
    }

    function catalogoEsperado(c) {
        return Object.fromEntries(['id', 'codigo', 'activo', 'unidad', 'precio_base', 'duracion_minutos',
            'capacidad_incluida', 'capacidad_maxima', 'precio_persona_adicional', 'permite_cortesia', 'requiere_horario']
            .map(k => [k, c[k] ?? null]));
    }

    async function cargarContratoManual() {
        const cliente = root.haikuSupabase;
        const [sesion, capacidad, catalogo] = await Promise.all([
            cliente.auth.getUser(), cliente.rpc('haiku_libro_servicio_manual_capacidad_v1'),
            cliente.from('catalogo_servicios').select('id,codigo,nombre,activo,unidad,precio_base,duracion_minutos,capacidad_incluida,capacidad_maxima,precio_persona_adicional,permite_cortesia,requiere_horario').in('codigo', CODIGOS_MANUALES)
        ]);
        if (sesion.error || !sesion.data?.user?.id) throw new Error('Vuelve a iniciar sesión para resolver servicios.');
        if (capacidad.error || capacidad.data?.version !== 1 || capacidad.data?.auditoria !== true)
            throw new Error('La resolución manual de servicios requiere actualizar su contrato en Proyecto H.');
        if (catalogo.error) throw catalogo.error;
        return { usuario: sesion.data.user.id, catalogo: catalogo.data || [] };
    }

    function evidenciaManual(item) {
        const s = item.servicio;
        return { semantica: s.semantica, concepto: s.concepto, texto: s.texto_original,
            tipo: s.tipo ?? null, duracion_minutos: s.duracion_minutos ?? null, cantidad: s.cantidad ?? 1,
            hora: s.hora ?? null, hora_fin: s.hora_fin ?? null, intencion_cobro: intencionCobroServicio(s),
            monto: importeLibro(s), origen_campo: s.origen_campo || 'notas_reserva' };
    }

    function importeLibro(s) {
        if (s.monto != null) return Number.isSafeInteger(Number(s.monto)) ? Number(s.monto) : null;
        const valores = importesTexto(s);
        return valores.length && valores.every(v => v != null) && new Set(valores).size === 1 ? valores[0] : null;
    }

    function importesTexto(s) {
        return [...String(s.texto_original || '').matchAll(/(?:CLP\s*\$?\s*|\$\s*)(-?\d(?:[\d.,]*\d)?)(?![\p{L}\d])/giu)]
            .map(m => {
                const n = Number(m[1].replace(/[.,]/g, ''));
                return /^(?:\d+|\d{1,3}(?:,\d{3})+|\d{1,3}(?:\.\d{3})+)$/.test(m[1]) && Number.isSafeInteger(n) ? n : null;
            });
    }

    function destinoEsperado(item) {
        const s = item.asociacion.sistema || {};
        return Object.fromEntries(['reserva_id', 'id', 'cabana_id', 'fecha_ingreso', 'fecha_salida', 'tipo_estadia', 'estado_estadia', 'estado_reserva']
            .map(k => [k === 'id' ? 'estadia_id' : k, s[k] ?? null]));
    }

    function firmaManualServicio(item, libro) {
        const r = item.reserva;
        // La unidad original y su destino, nunca otras glosas de la reserva ni otras reservas.
        return JSON.stringify([item.item_id, evidenciaManual(item), r.coordenadas_origen || null,
            r.adultos ?? null, r.noches, r.fecha_checkin, r.fecha_checkout, r.tipo_estadia,
            item.asociacion.estado, destinoEsperado(item), libro.archivo,
            ...(libro.revision_focal ? [] : [libro.generacion, libro.version_libro]),
            item.reglaFullDay || item.reglaPromo || null]);
    }

    function codigosManual(item) {
        const s = item.servicio, m = mapearConcepto(s);
        if (s.concepto === 'tinaja') return ['tinajaTonel', 'tinajaJacuzzi'];
        if (s.concepto === 'masaje') {
            const tipos = s.tipo ? [m.tipo || s.tipo] : ['terapeutico', 'descontracturante'];
            const duraciones = Number.isInteger(s.duracion_minutos) ? [s.duracion_minutos] : [30, 60];
            return tipos.flatMap(t => duraciones.map(d => `masaje${t === 'terapeutico' ? 'Terapeutico' : t === 'descontracturante' ? 'Descontracturante' : 'NoCompatible'}${d}`)).filter(c => CODIGOS_MANUALES.includes(c));
        }
        return CODIGOS_MANUALES.includes(m.codigo) ? [m.codigo] : [];
    }

    function calcularManual(base, campos, contrato) {
        const opciones = codigosManual(base).filter(c => contrato.catalogo.some(x => x.codigo === c && x.activo));
        const codigo = campos.codigo_servicio || (opciones.length === 1 ? opciones[0] : base.mapa.codigo);
        const c = contrato.catalogo.find(x => x.codigo === codigo && x.activo);
        const datos = { ...campos };
        const razonesExtra = [];
        if (codigo && !codigosManual(base).includes(codigo)) throw new Error('El catálogo elegido no corresponde a la prestación original.');
        if (/^masaje/.test(codigo || '')) {
            datos.tipo = /Terapeutico/.test(codigo) ? 'terapeutico' : 'descontracturante';
            datos.duracion_minutos = Number(codigo.match(/(30|60)$/)[1]);
        }
        datos.codigo_servicio = codigo;
        const inicioLateEditable = base.horaSalidaLibro && !base.servicio.hora_fin;
        if (base.hora && !inicioLateEditable && datos.hora && datos.hora !== base.hora)
            throw new Error('La hora explícita del Libro no se puede sustituir.');
        if (datos.hora && !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(datos.hora)) throw new Error('Indica una hora de inicio válida.');
        if (datos.fecha && (!/^\d{4}-\d{2}-\d{2}$/.test(datos.fecha) || iso(...datos.fecha.split('-')) !== datos.fecha)) throw new Error('Indica una fecha válida.');
        let horasCortesiaLate = null, salidaCortesiaLate = null;
        if (codigo === 'lateCheckout' && base.intencion_cobro === 'cortesia' && c?.permite_cortesia) {
            const hasta = base.servicio.hora_fin || base.hora;
            const horas = (minutosHora(hasta) - 12 * 60) / 60;
            const texto = normalizar(base.servicio.texto_original);
            const declaradas = [...texto.matchAll(/(?<![.,:\d])\b(\d+)\s+horas?\b/g)]
                .filter(m => !/\b(?:a|hasta)\s+las?\s*$/.test(texto.slice(0, m.index)))
                .map(m => Number(m[1]));
            if (!Number.isInteger(horas) || horas < 1 || base.reserva.fecha_checkin >= base.reserva.fecha_checkout ||
                (base.servicio.hora_fin && base.servicio.hora !== '12:00') ||
                /\b(?:no(?:\s+es)?|sin)\s+(?:co+rtesia|regalo)\b/.test(texto) ||
                (importeLibro(base.servicio) ?? 0) !== 0 || declaradas.some(n => n !== horas)) {
                razonesExtra.push('La cortesía requiere una hora de salida explícita y una extensión en horas completas desde las 12:00.');
            } else {
                datos.hora = '12:00';
                datos.cortesia_late_checkout = true;
                horasCortesiaLate = horas;
                salidaCortesiaLate = hasta;
            }
        }
        if (base.horaSalidaLibro && base.servicio.hora_fin && base.hora) datos.hora = base.hora;
        const item = prepararServicio(base.reserva, base.servicio, base.asociacion, null, datos, base.reglaFullDay, base.reglaPromo);
        if (!c) razonesExtra.push('El servicio elegido no está activo en el catálogo actual.');
        const horas = base.servicio.concepto === 'lateout' || /^tinaja/.test(codigo || '')
            ? horasDeclaradasServicio(base.servicio.texto_original) : null;
        const horasLate = base.horaSalidaLibro && datos.hora ? (minutosHora(base.horaSalidaLibro) - minutosHora(datos.hora)) / 60 : null;
        const cantidad = horasCortesiaLate ?? horasLate ?? (base.servicio.promoTinajaMixta?.version === 1 ? 2 : horas ?? base.servicio.cantidad ?? 1);
        if (!Number.isSafeInteger(cantidad) || cantidad < 1) razonesExtra.push('La cantidad contractual debe ser un entero positivo.');
        if (horasLate != null && horas != null && horas !== horasLate) razonesExtra.push('La duración indicada no coincide con la extensión hasta la hora de salida del Libro.');
        if (c && /^tinaja|lateCheckout$/.test(codigo || '') && c.unidad !== 'hora') razonesExtra.push('La unidad del catálogo no coincide con las horas del Libro.');
        if (c && /^masaje/.test(codigo || '') && Number(c.duracion_minutos) !== datos.duracion_minutos) razonesExtra.push('La duración del catálogo cambió; requiere revisión.');
        if (c && item.cortesia && !c.permite_cortesia) razonesExtra.push('El catálogo actual no permite esta cortesía.');
        if (c && c.capacidad_maxima != null && item.personas > Number(c.capacidad_maxima)) razonesExtra.push('La cantidad de personas supera la capacidad actual del catálogo.');
        if (datos.fecha && item.fecha !== datos.fecha) razonesExtra.push('La fecha elegida contradice la fecha conocida del servicio.');
        const minutos = c?.duracion_minutos != null ? Number(c.duracion_minutos) : c?.unidad === 'hora' ? cantidad * 60 : 60;
        if (c && /^tinaja|lateCheckout$/.test(codigo || '') && minutos !== cantidad * 60) razonesExtra.push('La duración del catálogo no coincide con las horas contratadas.');
        const inicio = minutosHora(item.hora), fin = Number.isInteger(inicio) ? inicio + minutos : null;
        if (fin != null && fin >= 1440) razonesExtra.push('El término del servicio debe quedar en el mismo día.');
        if (fin != null) item.hora_fin = `${String(Math.floor(fin / 60)).padStart(2, '0')}:${String(fin % 60).padStart(2, '0')}`;
        if (base.hora_fin && item.hora_fin && base.hora_fin !== item.hora_fin) razonesExtra.push('El término calculado contradice el horario explícito del Libro.');
        const salidaLate = salidaCortesiaLate || base.horaSalidaLibro;
        if (salidaLate && item.hora_fin && item.hora_fin !== salidaLate) razonesExtra.push('El término calculado contradice la hora de salida indicada en el Libro.');
        if ((normalizar(base.reserva.tipo_estadia) === 'full_day' || base.reserva.fecha_checkin === base.reserva.fecha_checkout) && fin != null && fin > 1290) razonesExtra.push('El término queda fuera del Full Day (09:30–21:30).');
        const adicional = c && c.precio_persona_adicional != null && c.capacidad_incluida != null
            ? Math.max(0, item.personas - Number(c.capacidad_incluida)) * Number(c.precio_persona_adicional) : 0;
        const monto = importeLibro(base.servicio);
        const importes = importesTexto(base.servicio);
        if (importes.some(v => v == null) || new Set(importes).size > 1 || /\b(?:usd|eur)\b/i.test(base.servicio.texto_original) ||
            (/(?:\bclp\b|\$)/i.test(base.servicio.texto_original) && !importes.length && base.servicio.monto == null)) razonesExtra.push('El importe del Libro no es un valor CLP inequívoco; revisa la evidencia original.');
        const precioCatalogo = Number(c?.precio_base || 0) * cantidad + adicional;
        const puedePrecioLibro = monto > 0 && adicional === 0 && monto % cantidad === 0;
        const distinto = !item.cortesia && monto != null && monto !== precioCatalogo;
        if (base.servicio.promoTinajaMixta?.version === 1 && datos.precio_decision !== 'libro')
            razonesExtra.push('Esta promoción exige confirmar el importe exacto del Libro; no se pueden cobrar ambas horas.');
        if (distinto && !['catalogo', 'libro'].includes(datos.precio_decision)) razonesExtra.push('El precio del Libro difiere del catálogo; confirma explícitamente cuál corresponde.');
        if (datos.precio_decision === 'libro' && !puedePrecioLibro) razonesExtra.push('El importe del Libro no permite derivar un precio unitario seguro.');
        const precioManual = datos.precio_decision === 'libro' && puedePrecioLibro ? monto / cantidad : null;
        const total = item.cortesia ? 0 : precioManual != null ? precioManual * cantidad : precioCatalogo;
        if (!Number.isSafeInteger(total) || (!item.cortesia && total <= 0)) razonesExtra.push('El precio contractual no permite preparar un cobro válido.');
        item.item_id = base.item_id; // El servicio efectivo nunca reemplaza la identidad de la evidencia.
        item.razones = [...new Set([...item.razones, ...razonesExtra])];
        item.completitud = item.razones.length ? 'FALTAN_DATOS' : 'COMPLETO';
        if (item.payload && !item.razones.length) Object.assign(item.payload, { item_id: base.item_id, cantidad, precio_manual: precioManual });
        else item.payload = null;
        item.precio = { total, precio_catalogo: precioCatalogo, monto_libro: monto, distinto, puedePrecioLibro, precio_unitario: precioManual ?? Number(c?.precio_base || 0) };
        // La comparación debe ver también el precio contractual confirmado, no sólo la glosa sin monto.
        item.servicio = { ...base.servicio, monto: total };
        item.proveniencia = { ...item.proveniencia, monto: 'EXPLICITO' };
        return { item, catalogo: c, opciones, cantidad, datos, total };
    }

    function aplicarManualServicio(base, decision, contrato, libro) {
        if (decision.invalidada || decision.firma !== base.firmaManual || decision.usuario !== contrato.usuario ||
            JSON.stringify(decision.catalogo) !== JSON.stringify(catalogoEsperado(contrato.catalogo.find(c => c.codigo === decision.codigo) || {}))) {
            decision.invalidada = true;
            base.razones.push('La resolución manual quedó obsoleta; vuelve a confirmar los datos de este servicio.');
            base.payload = null; base.completitud = 'FALTAN_DATOS';
            return base;
        }
        const calculo = calcularManual(base, decision.campos, contrato), item = calculo.item;
        item.manual_base = base; item.firmaManual = base.firmaManual; item.resolucionManual = decision;
        if (item.payload) item.payload.servicio_manual_v1 = {
            version: 1, item_id: base.item_id, usuario: decision.usuario, elegido_en: decision.elegido_en,
            origen: base.reserva.coordenadas_origen || { hoja: base.reserva.hoja, celda: base.reserva.id },
            evidencia_original: evidenciaManual(base),
            libro: { archivo: libro.archivo, generacion: libro.generacion, version: libro.version_libro },
            catalogo_esperado: decision.catalogo, destino_esperado: destinoEsperado(base),
            precio_decision: decision.campos.precio_decision || 'catalogo',
            resuelto: { ...item.payload, total: calculo.total, hora_fin: item.hora_fin }
        };
        return item;
    }

    async function confirmarServicioManual(texto, itemId, campos, manuales, firma, overrides = new Map()) {
        const actual = await construir(texto, overrides), base = actual.items.find(i => i.item_id === itemId);
        if (!base || actual.items.filter(i => i.item_id === itemId).length !== 1 || base.semantica !== 'SERVICIO_REAL' || base.estado === 'existente' || base.firmaManual !== firma)
            throw new Error('La evidencia o el destino cambiaron; vuelve a abrir la revisión de este servicio.');
        if (base.servicio.unidad_servicio?.turnos_explicitos) throw new Error('Revisa los dos horarios en la agenda de la reserva.');
        if (soloVerRegistro(base)) throw new Error('La ficha ya tiene un registro relacionado. Revisa la diferencia en Proyecto H.');
        if (base.cambioHorarioExistente) throw new Error('Confirma el cambio de horario de la tinaja existente desde Revisar horario.');
        if (base.cambioCortesiaExistente) throw new Error('Esta tinaja ya existe. Abre Aprobación manual para confirmar el cambio a cortesía.');
        if (base.conflicto_tinaja_promo) throw new Error('Revisa el cambio de tipo u horario de la tinaja registrada desde Ver reserva.');
        if (base.conflicto_tinaja_existente) throw new Error('Revisa la modificación de la tinaja existente desde Aprobación manual; no corresponde preparar un servicio nuevo.');
        const contrato = await cargarContratoManual(), calculo = calcularManual(base, campos, contrato);
        if (!calculo.catalogo || !calculo.opciones.includes(calculo.catalogo.codigo)) throw new Error('No hay una equivalencia activa compatible.');
        const decision = { firma, usuario: contrato.usuario, codigo: calculo.catalogo.codigo,
            catalogo: catalogoEsperado(calculo.catalogo), campos: { ...campos }, elegido_en: new Date().toISOString() };
        const anterior = manuales.get(itemId); manuales.set(itemId, decision);
        try { return await construir(texto, overrides, manuales); }
        catch (e) { anterior ? manuales.set(itemId, anterior) : manuales.delete(itemId); throw e; }
    }

    // Compara lo que el usuario vio y confirmó; la versión general del Libro
    // puede avanzar por otra reserva sin cambiar estos datos de la prestación.
    function firmaConfirmacionServicio(item) {
        const { servicio_manual_v1, ...payload } = item.payload || {};
        return JSON.stringify([payload, item.hora_fin, item.precio?.total]);
    }

    async function construir(texto, overrides = new Map(), manuales = new Map(), conservarConsulta = false) {
        const cliente = root.haikuSupabase;
        if (!cliente) throw new Error("No está disponible la conexión con Proyecto H.");
        const plan = await construirPlan(await leerLibro(texto, conservarConsulta), cliente, texto, overrides, manuales);
        const idsIngreso = entradasHistorial.get(texto)?.idsIngreso;
        if (idsIngreso) plan.items = plan.items.filter(item => idsIngreso.has(item.item_id) &&
            (item.estado === 'existente' || esOperacionPorIngresar(item)));
        return plan;
    }

    function esOperacionPorIngresar(item) {
        if (item.kind === 'nota') return item.estado === 'listo';
        return item.semantica === 'SERVICIO_REAL' && ['listo','revisar'].includes(item.estado) &&
            !item.servicio_existente && !item.candidatosRevision?.length;
    }

    // La comparación mensual consume el mismo plan, con las filas ya leídas
    // de SU consulta. No vuelve a abrir otro XLSX ni usa resultados anteriores.
    async function compararReservas(reservas, rango, cliente = root.haikuSupabase, sistemaLectura = null) {
        if (!cliente || !Array.isArray(reservas) || !rango?.desde || !rango?.hasta)
            throw new Error('No hay una lectura completa para comparar servicios y notas.');
        return construirPlan({ reservas, desde:rango.desde, hasta:rango.hasta,
            archivo:rango.archivo || null, generacion:rango.generacion,
            version_libro:rango.version_libro || null }, cliente, '', new Map(), new Map(), sistemaLectura);
    }

    async function construirPlan(libro, cliente, texto, overrides, manuales, sistemaLectura = null) {
        // Sólo compararReservas recibe la lectura que acaba de hacer el informe.
        // Preparar/confirmar escrituras siguen consultando nuevamente Proyecto H.
        const sistema = Array.isArray(sistemaLectura) ? sistemaLectura : await cargarSistema(libro.desde, libro.hasta, cliente), items = [];
        const coordinaciones = [];
        const contrato = manuales.size ? await cargarContratoManual() : null;
        for (const reserva of libro.reservas) {
            const asociacion = asociarReserva(reserva, sistema), candidatos = agruparCortesiaConHorario(agruparTinajaPromoMixta(reserva, depurarServicios(reserva))), notasCanonicas = new Map();
            for (const candidato of candidatos) {
                if (candidato.semantica === "SERVICIO_REAL") items.push(prepararServicio(reserva, candidato, asociacion));
                else if (candidato.semantica === "AMBIGUO") items.push(prepararAmbiguo(reserva, candidato, asociacion));
                else {
                    const nota = candidato.fragmento_original || candidato.texto_original || "";
                    if (nota && !notasCanonicas.has(normalizar(nota))) notasCanonicas.set(normalizar(nota), prepararNota(reserva, nota, asociacion, candidato.semantica || "NO_SERVICIO"));
                    if (requiereCoordinarMasaje(candidato) && asociacion.estado === 'asociada')
                        coordinaciones.push(prepararServicio(reserva, {...candidato,semantica:'SERVICIO_REAL'}, asociacion));
                }
            }
            for (const nota of extraerNotasReserva(reserva, candidatos)) {
                if (!notasCanonicas.has(normalizar(nota))) notasCanonicas.set(normalizar(nota), prepararNota(reserva, nota, asociacion, "NO_SERVICIO"));
            }
            items.push(...notasCanonicas.values());
        }
        // Comparar cobros después de leer los servicios, antes de cualquier
        // firma o decisión manual. La autoridad del Libro no se reescribe.
        const reservaIds = [...new Set(items.map(x => x.payload?.reserva_id ||
            (x.asociacion.estado === 'asociada' ? x.asociacion.sistema.reserva_id : null)).filter(Boolean))];
        const existentes = await cargarExistentes(cliente, reservaIds);
        for (const item of coordinaciones) {
            const cambios = cambioMasajeLibro(item, existentes.servicios, true);
            if (!cambios.length) continue;
            items.push({ ...item, semantica:'AMBIGUO', completitud:null, estado:'revisar', payload:null,
                posibleCambioRegistrado:true,
                diferenciaRegistrada:cambios.length === 1 ? cambios[0] : null,
                servicio_existente:cambios.length === 1 ? cambios[0].servicio : null,
                candidatosRevision:cambios.map(x => x.servicio),
                razones:['El Libro indica coordinación pendiente para un masaje que figura programado.'] });
        }
        const posiblesFullDay = [...new Set(items.filter(item =>
            item.kind === 'servicio' && item.intencion_cobro === 'no_determinada' &&
            esTinajaServicio(item.servicio) && (promocionReserva(item.reserva) ||
                esFullDay(item.reserva?.tipo_estadia) && esFullDay(item.asociacion?.sistema?.tipo_estadia)) &&
            item.asociacion?.estado === 'asociada'
        ).map(item => item.asociacion.sistema.reserva_id))];
        const verificacionFullDay = await finanzasFullDay(cliente, posiblesFullDay);
        for (let i = 0; i < items.length; i++) {
            const item = items[i], regla = reglaTinajaIncluidaFullDay(item, items, existentes, verificacionFullDay);
            const promo = !regla && reglaTinajaIncluidaPromo(item,items,existentes,verificacionFullDay);
            if (regla || promo) items[i] = prepararServicio(item.reserva, item.servicio, item.asociacion,
                item.nocheManual, {}, regla, promo || null);
        }

        // Conservar como notas los beneficios sin agenda y las menciones de
        // tinaja sin tipo. Primero comprobar las prestaciones ya registradas.
        for (let i = 0; i < items.length; i++) {
            const item = items[i], beneficio = esBeneficioTinajaPorCoordinar(item);
            if (!beneficio && !esMencionTinajaSinTipo(item)) continue;
            const decision = decisionServicioExistente(item, existentes.servicios);
            const nota = prepararNota(item.reserva,
                item.servicio.texto_original || item.servicio.fragmento_original,
                item.asociacion);
            // Una nota exacta ya guardada demuestra cómo se incorporó el
            // beneficio sin agenda. Otras tinajas no lo convierten en un alta
            // ambigua; la prestación única ya identificada conserva autoridad.
            if (decision.estado === 'existente' ||
                decision.candidatos?.length && (!beneficio || !notaYaExiste(nota, existentes.notas))) continue;
            if (beneficio) nota.inferencias.push(`${item.intencion_cobro === 'cortesia' ? 'Cortesía incluida' : 'Beneficio de la promoción'} pendiente de coordinar: nota de la reserva, sin agendar tinaja ni generar cargo.`);
            else {
                if (item.fecha && nota.payload) nota.payload.fecha_operacion = item.fecha;
                nota.inferencias.push('Tinaja sin tipo confirmado. Se conserva la indicación como nota de la reserva.');
            }
            nota.convertidaDesdeServicio = true;
            // La misma evidencia puede venir también en menciones/Notas: una sola nota.
            const duplicada = items.find(x => x.kind === 'nota' && x.item_id === nota.item_id);
            if (duplicada) {
                duplicada.convertidaDesdeServicio = true;
                items.splice(i--, 1);
            } else items[i] = nota;
        }

        // Firma exacta, sin persistencia: incluye todos los datos leídos del Libro y la asociación actual.
        const firmaLibro = JSON.stringify([libro.archivo, ...(libro.revision_focal ? [] : [libro.generacion]), libro.reservas]);
        for (let i = 0; i < items.length; i++) {
            const item = items[i];
            item.firmaNoche = JSON.stringify([firmaLibro, item.item_id, item.servicio, item.asociacion]);
            if (item.kind === 'servicio') {
                item.firmaManual = firmaManualServicio(item, libro);
                items[i] = manuales.has(item.item_id) && item.semantica === 'SERVICIO_REAL'
                    ? aplicarManualServicio(item, manuales.get(item.item_id), contrato, libro) : aplicarNocheManual(item, overrides);
            }
        }
        for (const [id, eleccion] of overrides) if (!items.some(x => x.item_id === id)) overrides.set(id, { ...eleccion, invalidada: true });
        for (const [id, decision] of manuales) if (!items.some(x => x.item_id === id)) decision.invalidada = true;

        for (let indice = 0; indice < items.length; indice++) {
            const item = items[indice];
            if (item.kind === "nota") {
                revisarNota(item, items, existentes);
                continue;
            }
            if (item.semantica === "AMBIGUO") {
                item.estado = "revisar";
                continue;
            }
            item.firmaRevisionOrigen = firmaRevisionAdmin(item);
            const decision = decisionServicioExistente(item, existentes.servicios);
            if (decision.estado === "existente") {
                aplicarServicioExistente(item, decision);
                continue;
            }
            // Una prestación histórica sin agenda puede quedar documentada en
            // una nota de revisión de esa estadía, sin crear un turno ficticio.
            const destino = item.asociacion?.sistema;
            const original = item.servicio?.texto_original?.trim();
            if (!decision.candidatos?.length && !item.fechaFueraEstadia && destino?.estado_estadia === 'checked_out' &&
                (!item.fecha || !item.hora) && original) {
                const nota = existentes.notas.find(n => n.reserva_id === destino.reserva_id &&
                    n.estadia_id === destino.id && n.tipo === `libro_revision_historica:${item.item_id}` &&
                    n.texto?.endsWith(`\n\nTexto del Libro:\n${original}`));
                if (nota) {
                    items[indice] = { ...prepararNota(item.reserva, nota.texto, item.asociacion),
                        estado:'existente', payload:null };
                    continue;
                }
            }
            item.identidad = decision.reemplazo_libro ? 'MISMO_SERVICIO_MODIFICADO' :
                decision.estado === "nuevo" ? "NO_EXISTE" : "IDENTIDAD_AMBIGUA";
            item.decision_identidad = decision.reemplazo_libro ? 'modificado' : decision.estado;
            if (decision.estado === "revisar") {
                item.candidatosRevision = decision.candidatos || [];
                item.posibleCambioRegistrado = decision.posibleCambio === true;
                if (decision.diferencia) {
                    item.diferenciaRegistrada = decision.diferencia;
                    item.servicio_existente = decision.diferencia.servicio;
                    item.puedeElegirNoche = false;
                }
                item.cambioCortesiaExistente = cambioCortesiaExistente(item, decision);
                if (decision.cambio_horario_fullday) item.cambioHorarioExistente = item.reglaFullDay.cambioHorario;
                if (decision.conflicto_tinaja_promo) {
                    item.conflicto_tinaja_promo = true;
                    if (decision.candidatos.length === 1) item.servicio_existente = decision.candidatos[0];
                }
                if (decision.conflicto_tinaja_existente) {
                    item.conflicto_tinaja_existente = true;
                    if (decision.reemplazo_libro) item.reemplazoLibro = decision.reemplazo_libro;
                    if (decision.candidatos.length === 1 && decision.candidatos[0].estadia_id === item.asociacion?.sistema?.id)
                        item.servicio_existente = decision.candidatos[0];
                }
                if (decision.conflicto_tipo_masaje && decision.candidatos?.length === 1) {
                    item.conflicto_tipo_masaje = true;
                    item.servicio_existente = decision.candidatos[0]; // Referencia de revisión, no identidad aceptada.
                }
                item.razones.push(decision.motivo);
                item.payload = null;
            }
            item.razones = [...new Set(item.razones.filter(Boolean))];
            item.estado = item.identidad === "NO_EXISTE" && item.completitud === "COMPLETO" && item.payload ? "listo" : "revisar";
        }
        const visibles = items.filter(item => !libro.reservasMesAnterior?.has(item.reserva) ||
            item.kind === 'servicio' && item.fecha >= libro.desde && item.fecha <= libro.hasta);
        await anexarFinanzasServiciosRegistrados(visibles, cliente);
        return { ...libro, items: visibles, quiereIncorporar: quiereIncorporar(texto) };
    }

    function mensaje(tipo, texto) {
        const wrap = document.getElementById("haiku-asistente-mensajes");
        if (!wrap) return null;
        const el = document.createElement("div");
        el.className = `haiku-asistente-mensaje haiku-asistente-mensaje--${tipo}`;
        el.dataset.haikuLibroRespuesta = "1";
        el.textContent = texto; wrap.appendChild(el); return el;
    }

    function instalarEstilos() {
        // La misma base visual de aprobaciones de Pagos, sin duplicar su CSS.
        if (!document.getElementById('haiku-libro-pagos-ui-v1-css')) {
            const link = document.createElement('link'); link.id = 'haiku-libro-pagos-ui-v1-css';
            link.rel = 'stylesheet'; link.href = 'css/haiku-libro-pagos-ui-v1.css?v=7'; document.head.appendChild(link);
        }
        if (document.getElementById("haku-libro-servicios-estilos-v2")) return;
        const style = document.createElement("style"); style.id = "haku-libro-servicios-estilos-v2";
        style.textContent = `
          .haku-libro-servicios{width:100%;max-width:none;min-width:0;margin:0;padding:0;border:1px solid #d5e2db;border-radius:0;background:#fbfdfb;box-shadow:none;display:flex;flex-direction:column;gap:0;overflow:visible;box-sizing:border-box;color:#26372c;font-size:12px;line-height:1.4}.haiku-asistente-panel .haku-libro-servicios.haku-comparacion-compacta{gap:0!important;row-gap:0!important}
          .haku-libro-servicios__head{width:100%;display:flex;justify-content:space-between;gap:10px;align-items:flex-start;padding:10px 12px;border-bottom:1px solid #dfe9e2;box-sizing:border-box}.haku-libro-servicios__head>div{min-width:0}
          .haku-libro-servicios__kicker{font-size:9px;font-weight:900;letter-spacing:.11em;text-transform:uppercase;color:#26704c}.haku-libro-servicios__title{font-size:16px;font-weight:800;line-height:1.25;color:#17261d;margin-top:2px;overflow-wrap:anywhere}
          .haku-libro-servicios__chip{flex:0 0 auto;font-size:9px;font-weight:750;padding:4px 7px;border:1px solid #d8e7de;border-radius:2px;background:#edf7f0;color:#326b4c;white-space:nowrap}
          .haku-libro-servicios__stats{width:100%;display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:0;margin:0;border-bottom:1px solid #dfe8e2;background:#f8fbf9}.haku-libro-servicios__stat{min-width:0;margin:0;padding:7px 8px;border:0;border-right:1px solid #dfe8e2;border-radius:0;background:transparent;box-sizing:border-box}.haku-libro-servicios__stat:last-child{border-right:0}.haku-libro-servicios__stat span{display:block;font-size:7.5px;line-height:1.25;text-transform:uppercase;letter-spacing:.06em;color:#6f7d74;overflow-wrap:anywhere}.haku-libro-servicios__stat strong{display:block;font-size:15px;line-height:1.2;margin-top:2px;color:#25352b}
          .haiku-asistente-panel .haku-libro-servicios.haku-comparacion-compacta>.haku-libro-servicios__seccion{width:100%;min-width:0;margin:3px 0 0!important;padding:0!important;border:0!important;border-bottom:1px solid #d9e4de!important;border-radius:0!important;background:#fff;box-shadow:none;overflow:visible;box-sizing:border-box}.haku-libro-servicios__seccion--notas{--franja-fondo:#edf4f0;--franja-acento:#6f9180}.haku-libro-servicios__seccion--existentes{--franja-fondo:#e8f2ec;--franja-acento:#598c74}
          .haku-libro-servicios>.haku-libro-servicios__seccion>summary{position:relative;cursor:pointer;display:flex;align-items:center;gap:8px;min-height:34px;padding:5px 38px 5px 44px;border-left:3px solid var(--franja-acento,#428165);background:var(--franja-fondo,#e2efe8);font-size:12px;font-weight:650;line-height:1.4;color:#293f35;list-style:none;box-sizing:border-box;overflow-wrap:anywhere}.haku-libro-servicios>.haku-libro-servicios__seccion>summary span{min-width:0}.haku-libro-servicios>.haku-libro-servicios__seccion>summary strong{margin-left:auto;font-size:12px}.haku-libro-servicios summary::-webkit-details-marker{display:none}
          .haiku-asistente-panel .haku-libro-servicios.haiku-asistente-preview>.haku-libro-servicios__seccion>.haku-libro-servicios__lista{display:block;width:100%;max-width:none;max-height:none;margin:0!important;padding:0!important;border:0!important;border-radius:0!important;background:transparent!important;box-shadow:none!important;overflow:visible;box-sizing:border-box}.haku-libro-servicios__item{width:100%;margin:0;padding:8px 12px;border:0;border-bottom:1px solid #e3eae5;border-radius:0;box-shadow:none;display:grid;grid-template-columns:auto minmax(0,1fr);gap:8px;background:#fff;box-sizing:border-box}.haku-libro-servicios__item:last-child{border-bottom:0}.haku-libro-servicios__item--revisar{border-color:#ead9b4;background:#fffaf0}.haku-libro-servicios__item--existente{background:#f7faf8;color:#526158}.haku-libro-servicios__item--nota{background:#f5faf7}
          .haku-libro-servicios__check{margin:2px 0 0}.haku-libro-servicios__nombre{font-size:11px;font-weight:800;color:#203127;white-space:normal;overflow:visible;text-overflow:clip;overflow-wrap:anywhere}.haku-libro-servicios__meta{font-size:9px;color:#6d796f;margin-top:2px;line-height:1.35}.haku-libro-servicios__texto{font-size:10px;color:#39473e;margin-top:4px;line-height:1.35;overflow-wrap:anywhere}.haku-libro-servicios__razones{margin:4px 0 0;padding-left:16px;font-size:9px;color:#805e23;line-height:1.4}.haku-libro-servicios__inferencias{margin:4px 0 0;padding-left:16px;font-size:9px;color:#347052;line-height:1.4}.haku-libro-servicios__nota{font-size:9px;color:#657369;margin:0;padding:8px 12px}
          .haku-libro-servicios__acciones{display:flex;gap:7px;align-items:center;margin:0;padding:7px 12px;border-top:1px solid #e2e9e4}.haku-libro-servicios__boton{border:0;border-radius:2px;padding:8px 11px;background:#1f7650;color:#fff;font:inherit;font-size:10px;font-weight:800;cursor:pointer}.haku-libro-servicios__boton:disabled{opacity:.45;cursor:not-allowed}.haku-libro-servicios__pie{width:100%;font-size:9px;line-height:1.4;color:#738078;margin:0;padding:8px 12px;border-top:1px solid #e2e9e4;box-sizing:border-box}
          .haku-libro-servicios__noche{display:flex;align-items:center;gap:5px;flex-wrap:wrap;margin-top:4px;font-size:9px;min-width:0}.haku-libro-servicios__noche label{display:flex;align-items:center;gap:5px;min-width:0;flex:1}.haku-libro-servicios__noche select{min-width:0;max-width:100%;flex:1;padding:3px;font:inherit;height:28px}.haku-libro-servicios__noche button{padding:4px 7px;font-size:9px;height:28px}
          .haku-libro-servicios:has(.haku-libro-servicio-admin)>.haku-libro-servicios__acciones{display:none}
          @media(max-width:440px){.haku-libro-servicios__head{padding:9px 10px;flex-wrap:wrap}.haku-libro-servicios__chip{margin-left:0}.haku-libro-servicios__stat{padding:6px 4px}.haku-libro-servicios__stat span{font-size:7px;letter-spacing:.03em}.haku-libro-servicios>.haku-libro-servicios__seccion>summary{padding-right:34px;padding-left:42px;font-size:11px}.haku-libro-servicios__item{padding:8px 10px}}
        `;
        document.head.appendChild(style);
    }

    function stat(etiqueta, valor) {
        const box = document.createElement("div"); box.className = "haku-libro-servicios__stat";
        const s = document.createElement("span"); s.textContent = etiqueta; const strong = document.createElement("strong"); strong.textContent = String(valor); box.append(strong, s); return box;
    }

    function nombreItem(item) {
        if (item.kind === "nota") return `CAB ${item.reserva.cabana} · ${item.reserva.titular} · NOTA PARA RESUMEN`;
        return `CAB ${item.reserva.cabana} · ${item.reserva.titular} · ${item.mapa.nombre || item.servicio.concepto}`;
    }

    function textoIngresoReserva(item) {
        const fecha = /^(\d{4})-(\d{2})-(\d{2})$/.exec(item.reserva?.fecha_checkin || '');
        return fecha ? `IN: ${fecha[3]}.${fecha[2]}.${fecha[1].slice(-2)}` : 'IN: por definir';
    }

    function esAdministrador() {
        const sesion = root.haikuSesion;
        return sesion?.usuario?.activo === true && Array.isArray(sesion.roles) &&
            sesion.roles.some(r => /^(?:administrador|admin)$/.test(normalizar(typeof r === 'string' ? r : r?.codigo || r?.nombre)));
    }

    function firmaRevisionAdmin(item) {
        return item.firmaRevisionOrigen || JSON.stringify([1,item.item_id,evidenciaManual(item),
            item.reserva.cabana,item.reserva.fecha_checkin,item.reserva.fecha_checkout,item.reserva.adultos,
            item.fecha,item.hora,item.hora_fin,item.personas,item.promocion?.codigo || null]);
    }

    function estadoRevisionAdmin(s) {
        return { id:s.id,reserva_id:s.reserva_id,estadia_id:s.estadia_id,catalogo_servicio_id:s.catalogo_servicio_id,
            recurso_id:s.recurso_id || null,fecha_servicio:s.fecha_servicio,hora_inicio:horaCorta(s.hora_inicio),
            hora_fin:horaCorta(s.hora_fin),cantidad:Number(s.cantidad),personas:Number(s.personas),
            total:Number(s.total),precio_unitario_aplicado:Number(s.precio_unitario_aplicado),
            monto_adicional:Number(s.monto_adicional),tipo_cobro:s.tipo_cobro,estado_servicio:s.estado_servicio };
    }

    function revisionAdminValida(item,s) {
        const d=s.libro_revision_admin_v1;
        return d?.version===1 && d.item_id===item.item_id && d.firma===firmaRevisionAdmin(item) &&
            Object.entries(estadoRevisionAdmin(s)).every(([k,v])=>d.estado?.[k]===v);
    }

    function guardarComprobanteRevisionAdmin(estado,item,revision,fuente,nombre) {
        if (!revision?.operacion_id || !['conservar','actualizar'].includes(revision.modo)) return;
        estado.comprobantesAdmin ||= new Map();
        estado.comprobantesAdmin.set(revision.operacion_id,{
            revision:JSON.parse(JSON.stringify(revision)),fuente,nombre,
            reserva:{titular:item.reserva.titular,cabana:item.reserva.cabana,fecha_checkin:item.reserva.fecha_checkin},libro:item.servicio?.texto_original || '',
            pago:item.finanzas_existente?.etiqueta || 'Pagos conservados'
        });
    }

    function mostrarComprobantesRevisionAdmin(out,estado,fuente) {
        out.querySelectorAll('.haku-libro-revision-admin-resultado').forEach(n=>n.remove());
        const recibos=[...(estado.comprobantesAdmin?.values() || [])].filter(r=>r.fuente===fuente);
        if (!recibos.length) return;
        const crear=(tag,clase,texto)=>{const n=document.createElement(tag);n.className=clase;if(texto!=null)n.textContent=texto;return n;};
        const recibo=crear('section','haku-libro-resultado-sites haku-libro-revision-admin-resultado');
        recibo.setAttribute('aria-label','Comprobante de aprobación manual');
        const cabecera=crear('header','haku-libro-resultado-sites__cabecera');
        cabecera.append(crear('strong','haku-libro-resultado-sites__titulo','Revisión de servicios'),
            crear('span','haku-libro-resultado-sites__chip','Guardado'));
        const tarjeta=crear('div','haku-libro-resultado-sites__tarjeta'),mensaje=crear('div','haku-libro-resultado-sites__mensaje');
        const marca=crear('span','haku-libro-resultado-sites__marca','✓');marca.setAttribute('aria-hidden','true');
        const texto=crear('div','haku-libro-resultado-sites__mensaje-texto');texto.setAttribute('role','status');
        texto.append(crear('strong','haku-libro-resultado-sites__exito',recibos.length===1?'Aprobación guardada':'Aprobaciones guardadas'),
            crear('p','haku-libro-resultado-sites__descripcion',recibos.length===1?'La decisión quedó registrada sobre el servicio existente.':'Las decisiones quedaron registradas sobre los servicios existentes.'));
        mensaje.append(marca,texto);
        const metricas=crear('div','haku-libro-resultado-sites__metricas');
        for(const [etiqueta,valor] of [['Decisiones',recibos.length],['Servicios nuevos',0],['Cobros nuevos','$0']]){
            const m=crear('div','haku-libro-resultado-sites__metrica');m.append(crear('span','',etiqueta),crear('strong','',String(valor)));metricas.append(m);
        }
        const detalle=crear('details','haku-libro-resultado-sites__detalle'),summary=crear('summary','haku-libro-resultado-sites__detalle-cabecera');
        summary.append(crear('span','haku-libro-resultado-sites__detalle-icono','▤'),crear('span','','Ver detalle de lo confirmado'),
            crear('span','haku-libro-resultado-sites__flecha','⌄'));
        const contenido=crear('div','haku-libro-resultado-sites__detalle-contenido');
        for(const r of recibos){
            const d=r.revision,s=d.estado,fila=crear('div','haku-libro-resultado-sites__fila');
            const fecha=String(s.fecha_servicio || '').split('-').reverse().join('.');
            const confirmado=new Date(d.fecha),cuando=Number.isFinite(+confirmado)?new Intl.DateTimeFormat('es-CL',{
                timeZone:'America/Santiago',dateStyle:'short',timeStyle:'short'}).format(confirmado):'Fecha no disponible';
            fila.append(crear('strong','',`CAB ${r.reserva.cabana} · ${r.reserva.titular} · ${r.nombre}`),
                crear('p','haku-libro-resultado-sites__ingreso',textoIngresoReserva(r)),
                crear('span','haku-libro-resultado-sites__estado',d.modo==='conservar'?'Decisión: Conservar lo registrado':'Decisión: Corregir tipo y horario'),
                crear('p','',`Servicio confirmado: ${fecha} · ${s.hora_inicio}–${s.hora_fin} · ${s.personas} personas`),
                crear('p','',`Importe acordado: $${Number(s.total).toLocaleString('es-CL')} · ${r.pago}`),
                crear('p','',`Motivo: ${d.motivo}`),crear('p','',`Confirmado: ${cuando} (Chile)`));
            if(r.libro)fila.append(crear('p','',`Referencia del Libro: ${r.libro}`));
            contenido.append(fila);
        }
        detalle.append(summary,contenido);tarjeta.append(mensaje,metricas,detalle);recibo.append(cabecera,tarjeta);out.append(recibo);
    }

    async function abrirRevisionAdminExistente(item,out,texto,overrides,estado,fila) {
        if (!esAdministrador()) throw Error('La sesión de administrador cambió. Vuelve a iniciar sesión.');
        const s=item.servicio_existente, apertura=++estado.apertura;
        const cambioLibro = item.reemplazoLibro?.aplicable ? item.reemplazoLibro : null;
        const finLibro = item.reemplazoLibro?.fin || item.hora_fin;
        const vigente=()=>estado.apertura===apertura && fila.isConnected!==false;
        out.querySelector('.haku-libro-servicio-manual')?.remove();
        const crear=(tag,clase,valor)=>{const el=document.createElement(tag);if(clase)el.className=clase;if(valor!=null)el.textContent=valor;return el;};
        const panel=crear('section','haku-libro-servicio-manual haku-libro-servicio-admin haiku-incorporacion-manual-pago-panel');
        panel.style.gridColumn='1 / -1';panel.style.minWidth='0';panel.setAttribute('aria-label',cambioLibro ? 'Cambio de tinaja desde el Libro' : 'Aprobación manual del servicio existente');
        const contenido=crear('div','haiku-manual-contenido'),cabecera=crear('header','haiku-manual-cabecera');
        cabecera.append(crear('span','haiku-manual-badge haiku-manual-badge--revision','Administrador'),
            crear('h3','',cambioLibro ? 'Tinaja modificada en el Libro' : 'Aprobación manual · Servicio existente'),
            crear('p','haiku-manual-caption',`${item.reserva.titular} · CAB ${item.reserva.cabana} · ${textoIngresoReserva(item)}`));
        const comparacion=crear('div','haiku-manual-resumen');
        for(const [fuente,datos] of [['Registrado en Haku',`${nombreExistente(s)} · ${s.fecha_servicio} · ${horaCorta(s.hora_inicio)}–${horaCorta(s.hora_fin)}`],
            ['Indicado en el Libro',`${item.mapa.nombre || item.servicio.concepto} · ${item.fecha || 'Fecha por definir'} · ${item.hora || 'Hora por definir'}${finLibro?'–'+finLibro:''}`]]) {
            const linea=crear('p','haiku-manual-fila');linea.append(crear('span','',fuente),crear('strong','',datos));comparacion.append(linea);
        }
        const importe=Number(s.total).toLocaleString('es-CL');
        const pago=crear('p','haiku-manual-aviso haiku-manual-aviso--revision',
            `Valor acordado: $${importe} · ${s.cantidad} unidades registradas. ${item.finanzas_existente?.etiqueta || 'Pago por verificar'}. Se conserva este importe y sus pagos; esta revisión no recalcula el cobro.`);
        if (item.intencion_cobro === 'cortesia' && s.tipo_cobro !== 'cortesia')
            pago.textContent += ' El Libro indica cortesía, pero Proyecto H conserva un cobro previo. Esta decisión sólo corrige la agenda o conserva lo registrado. Para pasar a cortesía, usa la acción de cortesía del servicio y confirma su efecto sobre el cargo.';
        const campos=crear('div','haku-libro-servicio-manual__campos haiku-manual-dos-columnas');
        const campo=(clave,titulo,tipo,valor,opciones)=>{
            const label=crear('label','haiku-incorporacion-manual-campo',titulo),input=crear(opciones?'select':'input');input.dataset.revisionAdmin=clave;
            if(opciones)for(const [v,t] of opciones){const o=crear('option','',t);o.value=v;input.append(o);}else input.type=tipo;
            input.value=valor;label.append(input);campos.append(label);return input;
        };
        const modo=campo('modo','Decisión','text',cambioLibro ? 'actualizar' : 'conservar',[
            ['conservar','Conservar lo registrado'],['actualizar','Corregir tipo y horario']]);
        const codigo=campo('codigo','Tipo de tinaja','text',item.mapa.codigo || codigoExistente(s),[
            ['tinajaTonel','Tonel de madera'],['tinajaJacuzzi','Jacuzzi']]);
        const inicio=campo('inicio','Hora de inicio','time',item.hora || horaCorta(s.hora_inicio));
        const fin=campo('fin','Hora de término','time',finLibro || horaCorta(s.hora_fin));
        const motivo=campo('motivo','Motivo de la decisión','text',cambioLibro ?
            'El Libro retiró la tinaja anterior y la reemplazó por ' + item.servicio.texto_original + '. Se actualiza el mismo servicio conservando el importe y sus pagos.' : '');
        motivo.maxLength=1000;
        const label=crear('label','haiku-manual-caption'),aceptar=crear('input');aceptar.type='checkbox';aceptar.dataset.revisionAdmin='aceptar';
        label.append(aceptar,crear('span','',`Confirmo que es el mismo servicio y que el valor acordado se mantiene en $${importe}.`));
        if (cambioLibro) { campos.hidden=true; campos.style.display='none'; label.hidden=true; label.style.display='none'; aceptar.checked=true; }
        const aviso=crear('p','haiku-manual-validacion');aviso.setAttribute('role','status');
        const acciones=crear('footer','haku-libro-servicio-manual__acciones haiku-manual-pie');
        const cancelar=crear('button','haiku-incorporacion-manual-accion haiku-manual-secundario','Revisar después');cancelar.type='button';
        const confirmar=crear('button','haiku-incorporacion-manual-accion haiku-manual-primario',cambioLibro ? 'Aplicar cambio del Libro' : 'Confirmar decisión');confirmar.type='button';confirmar.dataset.hakuAccion='confirmar-revision-admin';
        let solicitud=null,confirmada=false;
        const actualizar=()=>{
            const cambia=modo.value==='actualizar';for(const el of [codigo,inicio,fin])el.disabled=Boolean(cambioLibro) || !cambia || estado.ocupado || Boolean(solicitud);
            const horario=/^\d{2}:\d{2}$/.test(inicio.value) && /^\d{2}:\d{2}$/.test(fin.value) && fin.value>inicio.value;
            confirmar.disabled=estado.ocupado || !esAdministrador() || root.haikuTienePermiso?.('servicios.editar')!==true ||
                (!solicitud && (!aceptar.checked || !motivo.value.trim() || cambia && !horario));
            if(root.haikuTienePermiso?.('servicios.editar')!==true)aviso.textContent='Necesitas permiso para editar servicios.';
        };
        for(const el of [modo,codigo,inicio,fin,motivo,aceptar]){el.addEventListener('change',actualizar);el.addEventListener('input',actualizar);}
        cancelar.addEventListener('click',()=>{if(!estado.ocupado){estado.apertura++;panel.remove();}});
        confirmar.addEventListener('click',async()=>{
            if(confirmar.disabled || estado.ocupado || !vigente())return;
            estado.ocupado=true;actualizar();cancelar.disabled=true;aviso.textContent=confirmada?'Actualizando revisión…':'Revalidando Libro, servicio y pagos…';
            try{
                if(!confirmada){
                    const actual=await construir(texto,overrides,estado.manuales);if(!vigente())return;
                    const observado=actual.items.find(x=>x.item_id===item.item_id);
                    if(!esAdministrador() || !observado || observado.firmaManual!==item.firmaManual || firmaRevisionAdmin(observado)!==firmaRevisionAdmin(item))throw Error('El Libro o la sesión cambió. Vuelve a abrir la aprobación manual.');
                    if(!solicitud){
                        if(cambioLibro && JSON.stringify(observado.reemplazoLibro)!==JSON.stringify(item.reemplazoLibro))
                            throw Error('La información anterior o su reemplazo cambió. Vuelve a revisar el cambio del Libro.');
                        const candidatos=[observado.servicio_existente,...(observado.candidatosRevision || [])].filter(Boolean);
                        const vigenteServicio=candidatos.find(x=>x.id===s.id);
                        if(!vigenteServicio || JSON.stringify(estadoRevisionAdmin(vigenteServicio))!==JSON.stringify(estadoRevisionAdmin(s)) ||
                            vigenteServicio.actualizado_en!==s.actualizado_en || JSON.stringify(observado.finanzas_existente)!==JSON.stringify(item.finanzas_existente))
                            throw Error('El servicio o sus pagos cambiaron. Vuelve a abrir la aprobación manual.');
                        solicitud={p_operacion_id:uuid(),p_servicio_id:s.id,p_item_id:item.item_id,p_firma:firmaRevisionAdmin(item),
                            p_esperado:{...estadoRevisionAdmin(s),actualizado_en:s.actualizado_en},p_modo:modo.value,
                            p_codigo:modo.value==='actualizar'?codigo.value:codigoExistente(s),p_inicio:modo.value==='actualizar'?inicio.value:horaCorta(s.hora_inicio),
                            p_fin:modo.value==='actualizar'?fin.value:horaCorta(s.hora_fin),p_motivo:motivo.value.trim(),p_conservar_importe:true};
                        for(const el of [modo,codigo,inicio,fin,motivo,aceptar])el.disabled=true;
                    }
                    const {data,error}=await root.haikuSupabase.rpc('haiku_libro_revision_servicio_admin_v1',solicitud);if(error)throw error;
                    const d=data?.revision;
                    if(!data?.ok || data.servicio_id!==s.id || Number(data.total)!==Number(s.total) || d?.version!==1 ||
                        d?.operacion_id!==solicitud.p_operacion_id || d.item_id!==item.item_id || d.firma!==solicitud.p_firma ||
                        d.modo!==solicitud.p_modo || d.estado?.id!==s.id || Number(d.estado?.total)!==Number(s.total))
                        throw Error('Proyecto H no confirmó la revisión administrativa.');
                    confirmada=true;
                    guardarComprobanteRevisionAdmin(estado,item,d,texto,solicitud.p_codigo==='tinajaJacuzzi'?'Tinaja Jacuzzi':'Tinaja Tonel de Madera');
                    if(vigente())mostrarComprobantesRevisionAdmin(out,estado,texto);
                }
                const actualizado=await construir(texto,overrides,estado.manuales);
                if(vigente()){
                    renderizar(actualizado,out,texto,overrides);
                }
                await Promise.allSettled([Promise.resolve().then(()=>root.haikuSincronizarServiciosDesdeSupabase?.()),
                    Promise.resolve().then(()=>root.HAIKU_RESUMEN_REFRESH_V1?.activo()?root.HAIKU_RESUMEN_REFRESH_V1.solicitar(undefined,{categoria:'Libro',evento:'revisión administrativa de servicio',tipo:'externo'}):undefined)]);
            }catch(e){if(vigente()){aviso.textContent=confirmada?'Aprobación guardada. Falta actualizar la lista; puedes reintentar la actualización.':e.message || 'No se pudo confirmar la revisión.';confirmar.textContent=confirmada?'Actualizar revisión':'Reintentar confirmación';}}
            finally{estado.ocupado=false;if(vigente()){cancelar.disabled=false;actualizar();}}
        });
        acciones.append(confirmar,cancelar);contenido.append(cabecera,comparacion,pago,campos,label,aviso);panel.append(contenido,acciones);fila.append(panel);actualizar();panel.scrollIntoView?.({block:'nearest'});
    }

    async function abrirRevisionAdminPendiente(item,out,texto,overrides,estado,fila) {
        if(!esAdministrador())throw Error('La sesión de administrador cambió.');
        const apertura=++estado.apertura;out.querySelector('.haku-libro-servicio-manual')?.remove();
        const panel=document.createElement('section');panel.className='haku-libro-servicio-manual haiku-incorporacion-manual-pago-panel';panel.style.gridColumn='1 / -1';panel.style.minWidth='0';
        const contenido=document.createElement('div');contenido.className='haiku-manual-contenido';
        const titulo=document.createElement('h3');titulo.textContent='Aprobación manual · Revisar evidencia';
        const original=document.createElement('pre');original.className='haiku-manual-evidencia';original.textContent=item.servicio?.texto_original || item.texto || '';
        const motivos=document.createElement('p');motivos.className='haiku-manual-aviso haiku-manual-aviso--revision';
        motivos.textContent=(item.razones || []).join(' ')+' Revisa la evidencia y corrige el dato en el Libro o en la reserva antes de revalidar.';
        const acciones=document.createElement('footer');acciones.className='haku-libro-servicio-manual__acciones haiku-manual-pie';
        for(const s of item.candidatosRevision || []){
            if(!['tinajaTonel','tinajaJacuzzi'].includes(codigoExistente(s)))continue;
            const elegir=document.createElement('button');elegir.type='button';elegir.className='haiku-incorporacion-manual-accion haiku-manual-secundario';
            elegir.textContent=`Revisar ${nombreExistente(s)} · ${s.fecha_servicio} · ${horaCorta(s.hora_inicio)}`;
            elegir.addEventListener('click',async()=>{if(!estado.ocupado)await abrirRevisionAdminExistente({...item,servicio_existente:s},out,texto,overrides,estado,fila);});
            acciones.append(elegir);
        }
        const revalidar=document.createElement('button');revalidar.type='button';revalidar.className='haiku-incorporacion-manual-accion haiku-manual-primario';revalidar.textContent='Revalidar ficha';
        revalidar.addEventListener('click',async()=>{if(estado.ocupado)return;estado.ocupado=true;revalidar.disabled=true;try{const p=await construir(texto,overrides,estado.manuales);if(estado.apertura===apertura)renderizar(p,out,texto,overrides);}catch(e){motivos.textContent=e.message;}finally{estado.ocupado=false;revalidar.disabled=false;}});
        const cerrar=document.createElement('button');cerrar.type='button';cerrar.className='haiku-incorporacion-manual-accion haiku-manual-secundario';cerrar.textContent='Revisar después';cerrar.addEventListener('click',()=>{if(!estado.ocupado){estado.apertura++;panel.remove();}});
        contenido.append(titulo,original,motivos);acciones.append(revalidar,cerrar);panel.append(contenido,acciones);fila.append(panel);panel.scrollIntoView?.({block:'nearest'});
    }

    // Reutiliza la RPC protegida normal→cortesía sin crear otra tinaja.
    async function abrirManualCortesiaExistente(item, out, texto, overrides, estado, fila) {
        const esperado = item.cambioCortesiaExistente;
        const api = root.HAIKU_ASISTENTE_SERVICIOS_CORTESIA_V1;
        if (!api?.preparar || !api?.confirmar || !api?.verificarEstado || !api?.renderizar)
            throw Error('El cambio seguro a cortesía no está disponible.');
        const apertura = ++estado.apertura, vigente = () => estado.apertura === apertura && fila.isConnected !== false;
        out.querySelector('.haku-libro-servicio-manual')?.remove();
        const panel = document.createElement('section');
        panel.className = 'haku-libro-servicio-manual haiku-incorporacion-manual-pago-panel haku-servicio-compacto';
        panel.setAttribute('aria-label', `Cambio a cortesía de ${item.reserva.titular}`);
        const ficha = fichaServicioManual(item);
        const origen = document.createElement('p'); origen.className = 'haiku-manual-caption';
        origen.textContent = fechaManualBreve(esperado.fecha) + ' · ' + esperado.hora + '–' + esperado.fin;
        const aviso = document.createElement('p'); aviso.className = 'haiku-manual-validacion';
        aviso.setAttribute('role','status'); aviso.textContent = 'Verificando servicio y saldo…';
        const contenido = document.createElement('div');
        const cuerpo = document.createElement('div'); cuerpo.className = 'haiku-manual-contenido';
        const acciones = document.createElement('footer'); acciones.className = 'haku-libro-servicio-manual__acciones haiku-manual-pie';
        const cancelar = document.createElement('button'); cancelar.type = 'button';
        cancelar.className = 'haiku-incorporacion-manual-accion haiku-manual-secundario';
        cancelar.textContent = 'Cancelar';
        cancelar.addEventListener('click', () => { estado.apertura++; panel.remove(); });
        panel.style.gridColumn = '1 / -1';
        panel.style.minWidth = '0';
        acciones.append(cancelar);
        cuerpo.append(ficha.cabecera,origen,contenido,ficha.evidencia,aviso);
        panel.append(cuerpo,acciones);fila.append(panel);
        panel.scrollIntoView?.({ block:'nearest' });
        const consulta = { intencion:'MODIFICAR_SERVICIO_EXISTENTE', accion:'NORMAL_A_CORTESIA',
            titular:item.reserva.titular, cabana:Number(item.reserva.cabana),
            concepto:esperado.codigo === 'tinajaTonel' ? 'tinaja tonel' : 'tinaja jacuzzi',
            codigo_servicio:esperado.codigo, codigos_servicio:[esperado.codigo],
            fecha:esperado.fecha,hora:esperado.hora,errores:[] };
        try {
            const p = await api.preparar(consulta);
            if (!vigente()) return;
            const s = p?.candidato;
            if (p?.estado !== 'propuesta' || s?.id !== esperado.servicioId ||
                s.reserva_id !== esperado.reservaId || s.estadia_id !== esperado.estadiaId ||
                s.catalogo?.codigo !== esperado.codigo || s.fecha_servicio !== esperado.fecha ||
                horaCorta(s.hora_inicio) !== esperado.hora || horaCorta(s.hora_fin) !== esperado.fin ||
                Number(s.cantidad) !== esperado.cantidad || Number(s.personas) !== esperado.personas ||
                Number(s.total) !== esperado.total) {
                const razones = p?.elegibilidad?.razones || [];
                aviso.textContent = razones.includes('Existen aplicaciones de pago históricas.')
                    ? 'Esta tinaja tiene pagos aplicados. Revisa esos pagos antes de anular el cobro.'
                    : razones.length ? razones.join(' ') : p?.mensaje || 'El servicio ya no coincide; vuelve a revisar.';
                return;
            }
            const comparacion = document.createElement('p'); comparacion.className = 'haku-servicio-compacto__resumen';
            comparacion.textContent = `Cobro $${esperado.total.toLocaleString('es-CL')} → Cortesía $0`;
            const efecto = document.createElement('p'); efecto.className = 'haiku-manual-caption';
            efecto.textContent = 'El Libro indica cortesía. Al confirmar se anulará el cargo pendiente de esta tinaja.';
            contenido.append(comparacion,efecto);
            const motivo = 'El Libro indica cortesía para esta tinaja. Se conserva el servicio y su horario.';
            const confirmar = document.createElement('button'); confirmar.type = 'button';
            confirmar.className = 'haiku-incorporacion-manual-accion haiku-manual-primario';
            confirmar.textContent = 'Confirmar cambio'; confirmar.disabled = false;
            acciones.append(confirmar);
            aviso.textContent = '';
            const resultado = async r => {
                if (!vigente()) return;
                if (r?.estado === 'realizado' || r?.estado === 'already_courtesy') {
                    const actualizado = await construir(texto,overrides,estado.manuales);
                    if (vigente()) {
                        await renderizar(actualizado,out,texto,overrides);
                        if (entradasHistorial.get(texto)?.aprobacionManual &&
                            !actualizado.items.some(x => x.kind === 'servicio' && x.estado !== 'existente')) out.textContent = '';
                        const guardado = document.createElement('p'); guardado.className = 'haiku-manual-validacion';
                        guardado.setAttribute('role','status'); guardado.textContent = 'Cambio a cortesía guardado. Se actualizó la tinaja existente.';
                        out.append(guardado);
                    }
                    return;
                }
                aviso.textContent = r?.mensaje || 'No se pudo verificar el cambio.';
                contenido.innerHTML = api.renderizar(r);
                contenido.querySelectorAll('[data-servicio-cortesia-reintentar]')
                    .forEach(b=>{b.hidden=true;});
                contenido.querySelector('[data-servicio-cortesia-releer]')?.addEventListener('click', async()=>{
                    if (estado.ocupado || !vigente()) return;
                    estado.ocupado=true;
                    try{await resultado(await api.verificarEstado(p));}
                    finally{estado.ocupado=false;}
                });
            };
            confirmar.addEventListener('click',async()=>{
                if(confirmar.disabled || estado.ocupado || !vigente()) return;
                estado.ocupado=true;confirmar.disabled=true;cancelar.disabled=true;
                let confirmacionEnviada = false;
                try {
                    const relectura=await construir(texto,overrides,estado.manuales);
                    if(!vigente())return;
                    const coincidencias=relectura.items.filter(x=>x.item_id===item.item_id);
                    if(coincidencias.length!==1 || coincidencias[0].firmaManual!==item.firmaManual ||
                        JSON.stringify(coincidencias[0].cambioCortesiaExistente)!==JSON.stringify(esperado))
                        throw Error('La evidencia o el servicio cambió. Vuelve a abrir la revisión.');
                    confirmacionEnviada = true;
                    await resultado(await api.confirmar(p,motivo,{
                        onEstado:mensaje=>{if(vigente())aviso.textContent=mensaje;}
                    }));
                }catch(e){
                    if(vigente()){
                        aviso.textContent=e.message||'No se pudo comprobar el resultado.';
                        // Una respuesta perdida nunca permite reintento automático.
                        if (confirmacionEnviada) await resultado(await api.verificarEstado(p));
                    }
                }finally{estado.ocupado=false;if(vigente())cancelar.disabled=false;}
            });
        } catch(e) {if(vigente())aviso.textContent=e.message||'No fue posible comprobar la tinaja.';}
    }

    async function abrirCambioHorarioExistente(item, out, texto, overrides, estado, fila) {
        const cambio = item.cambioHorarioExistente, apertura = ++estado.apertura;
        const vigente = () => estado.apertura === apertura && fila.isConnected !== false;
        out.querySelector('.haku-libro-servicio-manual')?.remove();
        const panel = document.createElement('section');
        panel.className = 'haku-libro-servicio-manual haiku-incorporacion-manual-pago-panel';
        panel.style.gridColumn = '1 / -1'; panel.style.minWidth = '0';
        panel.setAttribute('aria-label', `Cambio de horario de ${item.reserva.titular}`);
        const contenido = document.createElement('div'); contenido.className = 'haiku-manual-contenido';
        const cabecera = document.createElement('header'); cabecera.className = 'haiku-manual-cabecera';
        const titulo = document.createElement('h3'); titulo.textContent = 'Revisar cambio de horario';
        const contexto = document.createElement('p'); contexto.className = 'haiku-manual-caption';
        contexto.textContent = `${item.reserva.titular} · CAB ${item.reserva.cabana} · ${item.fecha}`;
        cabecera.append(titulo,contexto);
        const comparacion = document.createElement('div'); comparacion.className = 'haiku-manual-resumen';
        for (const [fuente,horario] of [['Registrado en Haku',cambio.anterior],['Horario del Libro',`${cambio.hora}–${cambio.fin}`]]) {
            const linea = document.createElement('p'); linea.className = 'haiku-manual-fila';
            const label = document.createElement('span'); label.textContent = fuente;
            const valor = document.createElement('strong'); valor.textContent = horario;
            linea.append(label,valor); comparacion.append(linea);
        }
        const pregunta = document.createElement('p'); pregunta.textContent = '¿Se modificó el horario de esta misma tinaja?';
        const detalle = document.createElement('p'); detalle.className = 'haiku-manual-aviso haiku-manual-aviso--revision';
        detalle.textContent = 'Se actualizará la tinaja ya registrada. Conserva 1 hora de cortesía, total $0. Si es una hora adicional, déjala pendiente para revisarla por separado.';
        const aviso = document.createElement('p'); aviso.className = 'haiku-manual-validacion'; aviso.setAttribute('role','status');
        const acciones = document.createElement('footer'); acciones.className = 'haku-libro-servicio-manual__acciones haiku-manual-pie';
        const cancelar = document.createElement('button'); cancelar.type = 'button'; cancelar.className = 'haiku-incorporacion-manual-accion haiku-manual-secundario';
        cancelar.textContent = 'Revisar después'; cancelar.addEventListener('click',()=>{ if (!estado.ocupado) {estado.apertura++;panel.remove();} });
        const confirmar = document.createElement('button'); confirmar.type = 'button'; confirmar.className = 'haiku-incorporacion-manual-accion haiku-manual-primario';
        confirmar.textContent = 'Sí, actualizar horario'; confirmar.dataset.hakuAccion = 'confirmar-cambio-horario';
        confirmar.disabled = root.haikuTienePermiso?.('servicios.editar') !== true;
        if (confirmar.disabled) aviso.textContent = 'Necesitas permiso para editar servicios.';
        const solicitud = {p_operacion_id:uuid(),p_servicio_id:cambio.servicioId,
            p_estado_esperado:cambio.esperado,p_hora_inicio:cambio.hora,p_hora_fin:cambio.fin};
        let enviada = false, confirmada = false, firmaLibroConfirmada;
        confirmar.addEventListener('click',async()=>{
            if (confirmar.disabled || estado.ocupado || !vigente()) return;
            estado.ocupado=true;confirmar.disabled=true;cancelar.disabled=true;
            aviso.textContent = confirmada ? 'Actualizando revisión…' : 'Comprobando el cambio de horario…';
            try {
                const actual = await construir(texto,overrides,estado.manuales);
                if (!vigente()) return;
                if (!confirmada) {
                    const coincidencias = actual.items.filter(x=>x.item_id===item.item_id), observado=coincidencias[0];
                    const firma = observado && firmaManualServicio({...observado,reglaFullDay:null},actual);
                    if (coincidencias.length!==1 || (!enviada && (observado.firmaManual!==item.firmaManual ||
                        JSON.stringify(observado.cambioHorarioExistente)!==JSON.stringify(cambio))) ||
                        (enviada && firma!==firmaLibroConfirmada))
                        throw Error('El Libro o la tinaja cambió; vuelve a abrir la revisión del horario.');
                    firmaLibroConfirmada=firma;enviada=true;
                    const {data,error} = await root.haikuSupabase.rpc('haiku_libro_reprogramar_tinaja_fullday_v1',solicitud);
                    if (error) throw error;
                    if (!data?.ok || data.servicio_id!==cambio.servicioId || data.tipo_cobro!=='cortesia' ||
                        Number(data.total)!==0 || horaCorta(data.hora_inicio)!==cambio.hora || horaCorta(data.hora_fin)!==cambio.fin)
                        throw Error('Proyecto H no confirmó el cambio de horario.');
                    confirmada=true;estado.manuales.delete(item.item_id);
                }
                const actualizado = await construir(texto,overrides,estado.manuales);
                if (vigente()) renderizar(actualizado,out,texto,overrides);
                await Promise.allSettled([
                    Promise.resolve().then(()=>root.haikuSincronizarServiciosDesdeSupabase?.()),
                    Promise.resolve().then(()=>root.HAIKU_RESUMEN_REFRESH_V1?.activo()
                        ? root.HAIKU_RESUMEN_REFRESH_V1.solicitar(undefined,{categoria:'Libro',evento:'cambio de horario de tinaja',tipo:'externo'}) : undefined)
                ]);
            } catch(e) {
                if (vigente()) {
                    aviso.textContent = confirmada ? 'Horario guardado. Falta actualizar la revisión.' : e.message || 'No se pudo confirmar el cambio.';
                    confirmar.textContent = confirmada ? 'Actualizar revisión' : 'Reintentar confirmación';
                }
            } finally {
                estado.ocupado=false;
                if (vigente()) {confirmar.disabled=root.haikuTienePermiso?.('servicios.editar')!==true;cancelar.disabled=false;}
            }
        });
        acciones.append(confirmar,cancelar);contenido.append(cabecera,comparacion,pregunta,detalle,aviso);panel.append(contenido,acciones);
        fila.append(panel);panel.scrollIntoView?.({block:'center'});
    }

    function fechaManualBreve(fecha) {
        const partes = String(fecha || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        return partes ? `${Number(partes[3])} ${PREFIJOS[Number(partes[2]) - 1]}. ${partes[1]}` : 'Por definir';
    }

    // Presentación compartida por la comparación, las consultas y el informe.
    // Los valores siempre vienen del cálculo existente, nunca del diseño de ejemplo.
    function fichaServicioManual(base) {
        const crear = (tag, clase, texto) => {
            const el = document.createElement(tag); el.className = clase;
            if (texto != null) el.textContent = texto;
            return el;
        };
        const cabecera = crear('header', 'haiku-manual-cabecera');
        const linea = crear('div', 'haku-servicio-compacto__titulo');
        const titulo = crear('h3', '', base.mapa.nombre || base.servicio.concepto);
        linea.append(titulo, crear('span', 'haku-servicio-compacto__cabana', `CAB ${base.reserva.cabana}`));
        const entrada = base.reserva.fecha_checkin, salida = base.reserva.fecha_checkout;
        const rango = entrada && salida && entrada.slice(0, 7) === salida.slice(0, 7)
            ? `${Number(entrada.slice(-2))}–${fechaManualBreve(salida)}`
            : `${fechaManualBreve(entrada)} → ${fechaManualBreve(salida)}`;
        cabecera.append(linea, crear('p', 'haku-servicio-compacto__titular', base.reserva.titular),
            crear('p', 'haiku-manual-caption', `Estadía · ${rango}`));
        const resumen = crear('div', 'haku-servicio-compacto__resumen');
        const horario = crear('strong', 'haku-servicio-compacto__horario');
        const total = crear('strong', 'haku-servicio-compacto__importe');
        const detalle = crear('span', 'haiku-manual-caption');
        const cobro = crear('span', 'haiku-manual-caption haku-servicio-compacto__cobro');
        resumen.append(horario, total, detalle, cobro);
        const evidencia = crear('details', 'haiku-manual-evidencia');
        evidencia.append(crear('summary', '', 'Ver texto del Libro'), crear('pre', '', base.servicio.texto_original));
        const actualizar = (actual, cantidad, catalogo, precioPendiente = false) => {
            const nombre = catalogo?.nombre || actual.mapa.nombre || base.mapa.nombre || base.servicio.concepto;
            titulo.textContent = ({ tinajaTonel: 'Tinaja Tonel', tinajaJacuzzi: 'Jacuzzi', lateCheckout: 'Late Out' })[catalogo?.codigo || actual.mapa.codigo] || nombre.charAt(0).toUpperCase() + nombre.slice(1);
            horario.textContent = actual.hora ? `${actual.hora}${actual.hora_fin ? `–${actual.hora_fin}` : ''}` : 'Hora por definir';
            total.textContent = precioPendiente || (!catalogo && !actual.cortesia)
                ? 'Precio por definir' : `$${actual.precio.total.toLocaleString('es-CL')}`;
            const minutos = catalogo?.duracion_minutos || base.servicio.duracion_minutos ||
                (catalogo?.unidad === 'hora' || ['tinaja', 'tonel', 'jacuzzi', 'lateout'].includes(base.servicio.concepto) ? cantidad * 60 : null);
            const duracion = minutos ? (minutos % 60 === 0 ? `${minutos / 60} ${minutos === 60 ? 'hora' : 'horas'}` : `${minutos} min`) : '';
            detalle.textContent = [duracion, cantidad > 1 && catalogo?.unidad !== 'hora' ? `${cantidad} servicios` : '',
                actual.personas > 0 ? `${actual.personas} ${actual.personas === 1 ? 'persona' : 'personas'}`
                    : esTinajaServicio(base.servicio) ? 'Personas por definir' : ''].filter(Boolean).join(' · ');
            cobro.textContent = actual.cortesia ? 'Cortesía' : actual.intencion_cobro === 'cobrable' ? 'Cobrable' : 'Cobro por definir';
        };
        return { cabecera, resumen, evidencia, actualizar };
    }

    async function abrirManual(item, out, texto, overrides, estado, fila) {
        if (item.cambioHorarioExistente) return abrirCambioHorarioExistente(item, out, texto, overrides, estado, fila);
        if (item.cambioCortesiaExistente) return abrirManualCortesiaExistente(item, out, texto, overrides, estado, fila);
        if (esAdministrador() && item.servicio_existente && esTinajaServicio(item.servicio))
            return abrirRevisionAdminExistente(item,out,texto,overrides,estado,fila);
        if (esAdministrador() && (item.semantica!=='SERVICIO_REAL' || !codigosManual(item.manual_base || item).length || item.conflicto_tinaja_promo || item.conflicto_tinaja_existente))
            return abrirRevisionAdminPendiente(item,out,texto,overrides,estado,fila);
        const base = item.manual_base || item;
        const apertura = ++estado.apertura;
        const contrato = await cargarContratoManual();
        if (apertura !== estado.apertura || fila.isConnected === false) return;
        out.querySelector('.haku-libro-servicio-manual')?.remove();
        const panel = document.createElement('section'); panel.className = 'haku-libro-servicio-manual haiku-incorporacion-manual-pago-panel haku-servicio-compacto';
        panel.setAttribute('aria-label', `Aprobación manual de ${base.reserva.titular}`);
        const contenido = document.createElement('div'); contenido.className = 'haiku-manual-contenido';
        const ficha = fichaServicioManual(base);
        const motivos = document.createElement('p'); motivos.className = 'haiku-manual-caption haku-libro-servicio-manual__motivos'; motivos.textContent = item.razones.join(' ');
        ficha.evidencia.append(motivos);
        const campos = document.createElement('div'); campos.className = 'haku-libro-servicio-manual__campos haiku-manual-dos-columnas';
        const fechaConocida = document.createElement('p'); fechaConocida.className = 'haku-servicio-compacto__fecha haiku-manual-caption';
        const aviso = document.createElement('p'); aviso.className = 'haiku-manual-validacion'; aviso.setAttribute('role', 'alert');
        const revalidacion = document.createElement('p'); revalidacion.className = 'haiku-manual-caption haku-servicio-compacto__ayuda';
        revalidacion.textContent = 'Completa los datos para confirmar este servicio.';
        const conflicto = document.createElement('p'); conflicto.className = 'haiku-manual-aviso haiku-manual-aviso--revision';
        // Las preguntas del formulario ya explican estos datos faltantes.
        // Los conflictos adicionales siguen visibles y la evidencia conserva todos los motivos.
        const motivoExtra = item.razones.find(r => r !== motivoCortesiaLate && !/^(?:Falta una fecha inequívoca del servicio;|Falta fecha u hora para comprobar el servicio existente|Falta un horario inequívoco del servicio\.|Falta horario del masaje\.|Falta tipo de masaje\.|No hay una equivalencia segura con el catálogo de servicios de Proyecto H\.)/.test(r));
        conflicto.textContent = item.conflicto_tipo_masaje ? detalleMasajeRegistrado(item) + ' Revisar aquí no cambia el servicio existente.'
            : base.asociacion.estado !== 'asociada' ? 'Primero hay que identificar la reserva de este servicio.' : motivoExtra || '';
        conflicto.hidden = !conflicto.textContent;
        const acciones = document.createElement('footer'); acciones.className = 'haku-libro-servicio-manual__acciones haiku-manual-pie';
        const confirmar = document.createElement('button'); confirmar.type = 'button'; confirmar.className = 'haiku-incorporacion-manual-accion haiku-manual-primario'; confirmar.textContent = 'Confirmar servicio';
        confirmar.dataset.hakuAccion = 'confirmar-servicio-manual';
        const cancelar = document.createElement('button'); cancelar.type = 'button'; cancelar.className = 'haiku-incorporacion-manual-accion haiku-manual-secundario'; cancelar.textContent = 'Cancelar';
        cancelar.addEventListener('click', () => { estado.apertura++; panel.remove(); });
        const borrador = { ...(estado.manuales.get(base.item_id)?.campos || {}) }; // Nunca modifica una decisión confirmada.
        const campo = (clave, etiqueta, tipo, opciones) => {
            const label = document.createElement('label'); label.className = 'haiku-incorporacion-manual-campo'; label.textContent = etiqueta;
            const input = document.createElement(opciones ? 'select' : 'input'); input.dataset.campoManual = clave;
            if (opciones) {
                const vacia = document.createElement('option'); vacia.value = ''; vacia.textContent = 'Seleccionar'; input.append(vacia);
                opciones.forEach(([valor, nombre]) => { const op = document.createElement('option'); op.value = valor; op.textContent = nombre; input.append(op); });
            } else input.type = tipo;
            input.value = borrador[clave] ?? ''; input.required = true;
            if (tipo === 'number') { input.min = '1'; input.step = '1'; }
            if (tipo === 'date') { input.min = base.reserva.fecha_checkin; input.max = base.reserva.fecha_checkout; }
            input.addEventListener('change', () => {
                borrador[clave] = tipo === 'number' ? Number(input.value) : input.value;
                // El campo nativo emite cambios entre dígitos. Conserva su edición y el foco.
                actualizar(tipo !== 'date');
            });
            label.append(input); campos.append(label);
        };
        const actualizar = (redibujarCampos = true) => {
            aviso.textContent = '';
            let calculo;
            try { calculo = calcularManual(base, borrador, contrato); } catch (e) { aviso.textContent = e.message; confirmar.disabled = true; return; }
            const actual = calculo.item;
            if (redibujarCampos) {
                campos.textContent = '';
                if (codigosManual(base).length > 1 || !base.mapa.codigo) campo('codigo_servicio', base.servicio.concepto === 'masaje' ? (base.servicio.duracion_minutos ? 'Tipo de masaje' : 'Tipo y duración del masaje') : 'Tipo de tinaja', 'text', calculo.opciones.map(c => [c, contrato.catalogo.find(x => x.codigo === c).nombre]));
                if (!base.hora || (base.horaSalidaLibro && !base.servicio.hora_fin && !calculo.datos.cortesia_late_checkout)) campo('hora', 'Hora de inicio', 'time');
                const sinOpcionales = calcularManual(base, { ...borrador, fecha: null, personas: undefined }, contrato).item;
                if (actual.hora && !sinOpcionales.fecha && !actual.razones.some(r => /noche indicada es contradictoria/.test(r))) campo('fecha', '¿Qué día será?', 'date');
                if (calculo.catalogo && /^tinaja/.test(calculo.catalogo.codigo) && (!Number.isInteger(sinOpcionales.personas) || sinOpcionales.personas < 1 || sinOpcionales.personas > Number(calculo.catalogo.capacidad_maxima || Infinity))) campo('personas', 'Personas', 'number');
                if (base.intencion_cobro === 'no_determinada') campo('tipo_cobro', 'Tipo de cobro', 'text', [['normal', 'Cobrable'], ...(calculo.catalogo?.permite_cortesia && /^tinaja/.test(calculo.catalogo.codigo) ? [['cortesia', 'Cortesía']] : [])]);
                if (actual.precio.distinto) {
                    const opcionesPrecio = [
                        ...(base.servicio.promoTinajaMixta?.version === 1 ? [] :
                            [['catalogo', `Usar catálogo: $${actual.precio.precio_catalogo.toLocaleString('es-CL')}`]]),
                        ...(actual.precio.puedePrecioLibro ?
                            [['libro', `Usar Libro: $${actual.precio.monto_libro.toLocaleString('es-CL')} · unitario técnico $${(actual.precio.monto_libro / calculo.cantidad).toLocaleString('es-CL')}`]] : [])
                    ];
                    campo('precio_decision','Confirmar precio contractual','text',opcionesPrecio);
                }
            }
            const tieneCampoFecha = [...campos.querySelectorAll('input')].some(x => x.dataset.campoManual === 'fecha');
            fechaConocida.textContent = actual.fecha && !tieneCampoFecha ? `Día del servicio · ${fechaManualBreve(actual.fecha)}` : '';
            fechaConocida.hidden = !fechaConocida.textContent;
            ficha.actualizar(actual, calculo.cantidad, calculo.catalogo, actual.precio.distinto && !borrador.precio_decision);
            const faltanCampos = [...campos.querySelectorAll('input,select')].some(x => !x.value);
            confirmar.disabled = !calculo.catalogo || base.asociacion.estado !== 'asociada' || faltanCampos || !actual.payload;
            revalidacion.textContent = !actual.payload ? 'Completa los datos para confirmar este servicio.' : actual.cortesia
                ? 'Se agregará como cortesía, sin cobro.' : `Se agregará un cargo de $${actual.precio.total.toLocaleString('es-CL')}.`;
            if (!faltanCampos && !actual.payload) aviso.textContent = actual.razones.join(' ');
        };
        confirmar.addEventListener('click', async () => {
            if (confirmar.disabled || estado.ocupado) return;
            estado.ocupado = true; confirmar.disabled = true; cancelar.disabled = true;
            const camposConfirmados = { ...borrador }, controles = [...campos.querySelectorAll('input,select')];
            controles.forEach(x => x.disabled = true);
            try {
                const guard = root.HAIKU_LIBRO_CONFIRM_CANCEL_FIX_V4;
                if (!guard?.confirmarServicioManual) throw new Error('La confirmación de servicios no está disponible. Actualiza la página.');
                const mostrado = calcularManual(base, camposConfirmados, contrato).item;
                const resultado = await confirmarServicioManual(texto, base.item_id, camposConfirmados, estado.manuales, base.firmaManual, overrides);
                const revisado = resultado.items.find(x => x.item_id === base.item_id);
                if (revisado?.estado !== 'listo' || !revisado.payload)
                    throw new Error(revisado?.estado === 'existente' ? 'Este servicio ya está registrado. No se agregó otro.'
                        : 'No se guardó el servicio. ' + (revisado?.razones || []).join(' '));
                if (firmaConfirmacionServicio(mostrado) !== firmaConfirmacionServicio(revisado))
                    throw new Error('Los datos o el importe cambiaron. Abre nuevamente esta ficha antes de confirmar.');
                aviso.textContent = 'Comprobando y guardando servicio…';
                await guard.confirmarServicioManual(out, texto, revisado);
            } catch (e) { aviso.textContent = e.message; confirmar.disabled = false; }
            finally { estado.ocupado = false; cancelar.disabled = false; controles.forEach(x => x.disabled = false); }
        });
        const explicacionPromo = base.servicio.promoTinajaMixta?.version === 1
            ? (() => { const x=document.createElement('p');
                x.className='haiku-manual-aviso haiku-manual-aviso--revision';
                x.textContent='Una sola tinaja de 2 horas: primera hora de cortesía ($0), segunda hora por pagar ($30.000). Total $30.000. El unitario $15.000 es sólo un promedio técnico para registrar un único servicio. Confirma el importe del Libro.';
                return [x]; })() : [];
        acciones.append(cancelar, confirmar);
        contenido.append(ficha.cabecera, ficha.resumen, conflicto, ...explicacionPromo, fechaConocida, campos, ficha.evidencia, aviso);
        panel.append(contenido, acciones, revalidacion);
        panel.style.gridColumn = '1 / -1';
        panel.style.minWidth = '0';
        fila.append(panel); actualizar(); panel.scrollIntoView?.({ block: 'nearest' });
    }

    function detalleMasajeRegistrado(item) {
        const s = item.servicio_existente;
        return `Proyecto H: ${nombreExistente(s)} · ${s.cantidad} unidades · ${s.fecha_servicio} · ${horaCorta(s.hora_inicio)} · ${item.finanzas_existente?.etiqueta || 'Pago por verificar'}. Libro: ${item.mapa.nombre}. El tipo no coincide. Revisa la ficha; no se volverá a cobrar.`;
    }

    function soloVerRegistro(item) {
        return item.servicio?.unidad_servicio?.turnos_explicitos ||
            (item.diferenciaRegistrada || item.posibleCambioRegistrado) && !item.cambioCortesiaExistente &&
            !item.cambioHorarioExistente && !item.conflicto_tinaja_existente && !item.conflicto_tipo_masaje;
    }

    function tablaDiferencias(filas) {
        const tabla = document.createElement('table'); tabla.className = 'haku-libro-servicios__diferencias';
        tabla.setAttribute('aria-label', 'Diferencias entre el Libro y Proyecto H');
        const cabecera = document.createElement('thead'), encabezados = document.createElement('tr');
        for (const etiqueta of ['Dato', 'En el Libro', 'En Proyecto H']) {
            const th = document.createElement('th'); th.setAttribute('scope','col'); th.textContent = etiqueta;
            encabezados.append(th);
        }
        cabecera.append(encabezados);
        const cuerpo = document.createElement('tbody');
        for (const {etiqueta,libro,proyecto} of filas) {
            const fila = document.createElement('tr'), campo = document.createElement('th');
            campo.setAttribute('scope','row'); campo.textContent = etiqueta; fila.append(campo);
            for (const valor of [libro,proyecto]) {
                const td = document.createElement('td'); td.textContent = String(valor); fila.append(td);
            }
            cuerpo.append(fila);
        }
        tabla.append(cabecera,cuerpo);
        return tabla;
    }

    function crearItem(item, seleccionados, confirmarNoche, opciones = {}) {
        const fila = document.createElement("div"); fila.className = `haku-libro-servicios__item haku-libro-servicios__item--${item.estado}${item.kind === "nota" ? " haku-libro-servicios__item--nota" : ""}`;
        const seleccionable = item.estado === "listo" && (item.kind === "nota" || (item.semantica === "SERVICIO_REAL" && item.completitud === "COMPLETO")) && Boolean(item.payload);
        const check = document.createElement("input"); check.type = "checkbox"; check.className = "haku-libro-servicios__check"; check.disabled = !seleccionable; check.checked = seleccionable && opciones.selecciones?.get(item.item_id) !== false;
        check.dataset.hakuItemId = item.item_id;
        if (check.checked) seleccionados.add(item.item_id); check.addEventListener("change", () => {
            opciones.selecciones?.set(item.item_id, check.checked);
            check.checked ? seleccionados.add(item.item_id) : seleccionados.delete(item.item_id);
        });
        const cuerpo = document.createElement("div"); cuerpo.className = 'haku-libro-servicios__cuerpo';
        const nombre = document.createElement("div"); nombre.className = "haku-libro-servicios__nombre"; nombre.textContent = nombreItem(item);
        if (item.kind === 'servicio' && item.estado === 'revisar') {
            const titular = document.createElement('strong'); titular.textContent = item.reserva.titular;
            const cab = document.createElement('span'); cab.className = 'haku-libro-servicios-sites__badge'; cab.textContent = `CAB ${item.reserva.cabana}`;
            nombre.textContent = ''; nombre.append(titular, cab);
        }
        const meta = document.createElement("div"); meta.className = "haku-libro-servicios__meta";
        const turnos = item.servicio?.unidad_servicio?.turnos_explicitos && item.servicio.unidad_servicio.turnos_masaje;
        const horaVisible = turnos ? turnos.join(' y ') : item.horaSalidaLibro && item.estado !== 'existente' && !item.resolucionManual && !item.servicio.hora_fin
            ? 'Hasta ' + item.horaSalidaLibro : [item.hora, item.hora_fin].filter(Boolean).join('–');
        if (item.kind === "nota") meta.textContent = `${item.payload?.importante ? "Nota importante" : "Nota"} · vinculada a la reserva, no genera servicio ni cargo${item.payload?.fecha_operacion ? ` · Fecha ${item.payload.fecha_operacion}` : ""}`;
        else if (item.estado === "existente" && item.servicio_existente) meta.textContent = `Ya existe en Proyecto H · ${item.fecha ? `Fecha ${item.fecha}` : "fecha registrada"}${horaVisible ? ` · ${horaVisible}` : ""} · ${item.finanzas_existente?.etiqueta || (item.cortesia ? "cortesía" : "Pago por verificar")} · omitido`;
        else if (item.estado === 'existente' && turnos) meta.textContent = `Ambos turnos registrados · ${item.fecha} · ${horaVisible}`;
        else {
            const estadoServicio = item.diferenciaRegistrada ? "Servicio registrado"
                : item.estado === "listo" ? "Servicio preparable"
                : item.semantica === "AMBIGUO" && !item.posibleCambioRegistrado ? "Fragmento ambiguo"
                : "Servicio que requiere revisión";
            meta.textContent = `${estadoServicio} · ${item.fecha ? `Fecha ${item.fecha}` : "Fecha por definir"}${horaVisible ? ` · ${horaVisible}` : ""}${Number.isInteger(item.servicio?.cantidad) && item.servicio.cantidad > 1 ? ` · ${item.servicio.cantidad} unidades` : ""}${Number.isInteger(item.personas) && item.personas > 0 ? ` · ${item.personas} pers.` : ""} · ${item.intencion_cobro === "cortesia" ? "cortesía" : item.intencion_cobro === "cobrable" ? "cobrable" : "cobro por definir"}`;
        }
        // La sección ya indica que requiere revisión; conservar aquí los datos secundarios.
        if (item.promocion && esTinajaServicio(item.servicio) && item.intencion_cobro === 'no_determinada')
            meta.textContent = meta.textContent.replace('cobro por definir', '1 hora incluida · adicionales por verificar');
        if (item.kind === 'servicio' && item.estado === 'revisar' && item.semantica !== 'AMBIGUO') meta.textContent = meta.textContent.replace(/^Servicio (?:que requiere revisión|preparable) · /, '');
        const texto = document.createElement("div"); texto.className = "haku-libro-servicios__texto"; texto.textContent = item.kind === "nota" ? item.texto : (item.servicio.texto_original || "Servicio indicado en el Libro");
        const ingreso = document.createElement('div'); ingreso.className = 'haku-libro-servicios__meta haku-libro-servicios__ingreso';
        ingreso.textContent = textoIngresoReserva(item); ingreso.title = 'Fecha de check-in de la reserva en el Libro';
        cuerpo.append(nombre, ingreso);
        if (item.kind === 'servicio' && item.estado === 'revisar') {
            const servicio = document.createElement('div'); servicio.className = 'haku-libro-servicios__servicio'; servicio.textContent = item.mapa.nombre || item.servicio.concepto;
            cuerpo.append(servicio);
        }
        cuerpo.append(meta);
        if (item.diferenciaRegistrada) {
            const origen = item.reserva.coordenadas_origen;
            if (origen?.hoja && origen?.celda) {
                const referencia = document.createElement('p'); referencia.className = 'haku-libro-servicios__meta';
                referencia.textContent = ['Libro', origen.hoja, origen.celda].join(' · ');
                cuerpo.append(referencia);
            }
            cuerpo.append(tablaDiferencias(item.diferenciaRegistrada.filas));
            if (!item.diferenciaRegistrada.filas.some(f => ['nota','coordinacion'].includes(f.campo))) {
                const evidencia = document.createElement('details'), resumen = document.createElement('summary');
                resumen.textContent = 'Texto del Libro';
                texto.textContent = item.servicio.texto_fuente_completo || item.servicio.texto_original;
                evidencia.append(resumen,texto); cuerpo.append(evidencia);
            }
        } else cuerpo.append(texto);
        if (item.servicio?.promoTinajaMixta?.version === 1) {
            const detalle = document.createElement('p');
            detalle.className = 'haku-libro-servicios__inferencias';
            detalle.textContent = 'Una sola tinaja · 2 horas: 1 hora cortesía + 1 hora por pagar $30.000. Requiere aprobación del precio.';
            cuerpo.append(detalle);
        }
        if (item.conflicto_tipo_masaje && item.servicio_existente) {
            const registrado = document.createElement('p'); registrado.className = 'haiku-manual-aviso haiku-manual-aviso--revision';
            registrado.textContent = detalleMasajeRegistrado(item); cuerpo.append(registrado);
        }
        if (item.conflicto_tinaja_promo && item.servicio_existente) {
            const registrado = document.createElement('p'); registrado.className = 'haku-libro-servicios__inferencias';
            registrado.textContent = `Tinaja registrada: ${item.finanzas_existente?.etiqueta || 'Pago por verificar'}. La promoción incluye 1 hora de cortesía; se conservan el servicio y sus pagos registrados.`;
            cuerpo.append(registrado);
        }
        if (item.conflicto_tinaja_existente && item.servicio_existente) {
            const registrado = document.createElement('p'); registrado.className = 'haku-libro-servicios__inferencias';
            const s = item.servicio_existente;
            registrado.textContent = `Registrado: ${nombreExistente(s)} · ${horaCorta(s.hora_inicio)}–${horaCorta(s.hora_fin)} · ${item.finanzas_existente?.etiqueta || 'Pago por verificar'}.`;
            if (item.intencion_cobro === 'cortesia' && s.tipo_cobro !== 'cortesia')
                registrado.textContent += ` El Libro indica cortesía y Proyecto H tiene un cobro previo de $${Number(s.total).toLocaleString('es-CL')}; requiere confirmar esa diferencia.`;
            cuerpo.append(registrado);
        }
        let accionesRevision = null;
        // Consultar la reserva no aprueba una prestación: también está disponible
        // para fragmentos ambiguos y notas, sin habilitar escrituras ambiguas.
        if (item.asociacion?.estado === 'asociada' || item.estado === 'revisar') {
            const acciones = document.createElement('div'); acciones.className = 'haku-libro-servicio-manual__acciones haku-libro-servicios__acciones-item';
            const ver = document.createElement('button'); ver.type = 'button'; ver.className = 'haiku-pago-ver-reserva'; ver.textContent = 'Ver reserva';
            ver.disabled = item.asociacion.estado !== 'asociada';
            ver.addEventListener('click', () => {
                if (!ver.disabled && item.asociacion?.sistema?.reserva_id)
                    (root.HAIKU_INSPECTOR_V1 || root.HAIKU_PANELES_V1)?.abrirReserva?.(item.asociacion.sistema.reserva_id, ver);
            });
            acciones.append(ver);
            if (opciones.abrirManual && item.kind === 'servicio' && !soloVerRegistro(item) && (esAdministrador() || !item.conflicto_tinaja_promo && !item.conflicto_tinaja_existente && item.semantica === 'SERVICIO_REAL' &&
                (item.estado === 'revisar' || item.resolucionManual) && codigosManual(item.manual_base || item).length)) {
                const manual = document.createElement('button'); manual.type = 'button'; manual.className = 'haiku-incorporacion-manual-accion'; manual.textContent = item.reemplazoLibro?.aplicable ? 'Ver cambio del Libro' : !esAdministrador() && item.cambioHorarioExistente ? 'Revisar horario' : 'Aprobación manual';
                manual.addEventListener('click', async () => {
                    manual.disabled = true;
                    try { await opciones.abrirManual(item, fila); }
                    catch (e) { const aviso = document.createElement('p'); aviso.textContent = e.message; aviso.setAttribute('role', 'alert'); cuerpo.append(aviso); }
                    finally { manual.disabled = false; }
                });
                acciones.append(manual);
            }
            accionesRevision = acciones;
        }
        if (item.nocheManual && item.estado === 'listo') meta.textContent += ' · Listo · fecha confirmada manualmente';
        if (item.estado === 'revisar' && item.puedeElegirNoche && confirmarNoche) {
            const linea = document.createElement('div'); linea.className = 'haku-libro-servicios__noche';
            const label = document.createElement('label'); label.textContent = 'Noche: ';
            const select = document.createElement('select'); select.setAttribute('aria-label', `Noche de servicio de ${item.reserva.titular}`);
            for (const noche of item.opcionesNoches) {
                const option = document.createElement('option'); option.value = String(noche.noche_indice);
                option.textContent = `Noche ${noche.noche_indice} · ${noche.fecha.slice(5).split('-').reverse().join('/')}`; select.append(option);
            }
            const boton = document.createElement('button'); boton.type = 'button'; boton.className = 'haku-libro-servicios__boton'; boton.textContent = 'Confirmar';
            boton.dataset.hakuAccion = 'confirmar-noche';
            boton.addEventListener('click', async event => {
                event.preventDefault(); event.stopPropagation();
                boton.disabled = true; select.disabled = true;
                try { await confirmarNoche(item, Number(select.value)); }
                catch (e) { const aviso = document.createElement('div'); aviso.className = 'haku-libro-servicios__razones'; aviso.textContent = e.message || 'No se pudo revalidar la noche.'; cuerpo.append(aviso); }
                finally { boton.disabled = false; select.disabled = false; }
            });
            label.append(select); linea.append(label, boton); cuerpo.append(linea);
        }
        if (item.asociacion.nota || item.asociacion.estado === "asociada") {
            const n = document.createElement("div"); n.className = "haku-libro-servicios__nota";
            n.textContent = item.asociacion.nota || "Reserva y estadía verificadas en Proyecto H."; cuerpo.append(n);
        }
        if (item.inferencias?.length) { const ul = document.createElement("ul"); ul.className = "haku-libro-servicios__inferencias"; item.inferencias.forEach(r => { const li = document.createElement("li"); li.textContent = r; ul.append(li); }); cuerpo.append(ul); }
        if (item.razones.length) {
            const motivos = document.createElement("div"); motivos.className = "haku-libro-servicios-sites__motivos";
            const titulo = document.createElement("strong"); titulo.textContent = "Antes de incorporar";
            const ul = document.createElement("ul"); ul.className = "haku-libro-servicios__razones";
            item.razones.forEach(r => { const li = document.createElement("li"); li.textContent = r; ul.append(li); });
            motivos.append(titulo, ul); cuerpo.append(motivos);
        }
        if (accionesRevision) cuerpo.append(accionesRevision);
        if (item.diferenciaRegistrada) cuerpo.style.gridColumn = '1 / -1';
        else fila.append(check);
        fila.append(cuerpo); return fila;
    }

    function seccion(titulo, items, seleccionados, clases, icono, confirmarNoche, opciones) {
        const details = document.createElement("details"); details.className = `haku-libro-servicios__seccion haku-libro-servicios-sites__seccion ${clases}`; details.open = false;
        const summary = document.createElement("summary"); summary.className = "haku-libro-servicios-sites__seccion-cabecera";
        const i = document.createElement("span"); i.className = "haku-libro-servicios-sites__icono"; i.textContent = icono;
        const s1 = document.createElement("span"); s1.className = "haku-libro-servicios-sites__seccion-titulo"; s1.textContent = titulo;
        const s2 = document.createElement("strong"); s2.className = "haku-libro-servicios-sites__badge"; s2.textContent = String(items.length);
        const flecha = document.createElement("span"); flecha.className = "haku-libro-servicios-sites__flecha"; flecha.textContent = "⌄";
        summary.append(i, s1, s2, flecha); details.append(summary);
        const lista = document.createElement("div"); lista.className = "haku-libro-servicios__lista";
        if (confirmarNoche) {
            const aviso = document.createElement("p"); aviso.className = "haku-libro-servicios-sites__revision-aviso";
            aviso.textContent = "Identifica el dato faltante o la asociación dudosa antes de aprobar cada caso en Proyecto H.";
            lista.append(aviso);
        }
        if (!items.length) { const p = document.createElement("div"); p.className = "haku-libro-servicios__nota"; p.textContent = "Sin elementos en esta categoría."; lista.append(p); }
        else items.forEach(i => lista.append(crearItem(i, seleccionados, confirmarNoche, opciones)));
        details.append(lista); return details;
    }

    function uuid() {
        if (root.crypto?.randomUUID) return root.crypto.randomUUID();
        return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16); });
    }

    function mensajeErrorIncorporacion(error) {
        const texto = String(error?.message || error || "").trim();
        if (/permission denied for table eventos_auditoria/i.test(texto)) {
            return "Proyecto H no pudo registrar la auditoría de la incorporación. No se guardó ningún servicio ni nota; vuelve a intentar después de actualizar la base.";
        }
        return texto || "No se pudo completar la incorporación.";
    }

    // El RPC y la última lectura revalidada son las autoridades del resultado.
    // La revisión anterior se conserva como datos, sin clonar controles del DOM.
    function renderizarResultadoServicios(card, data, revision, elegidos, textoOriginal) {
        if (!data?.ok) throw new Error("Proyecto H no confirmó la incorporación.");
        const historial = entradasHistorial.get(textoOriginal);
        const seleccionados = new Set(elegidos.map(item => item.item_id));
        const resultados = new Map([...(data.servicios || []), ...(data.notas || [])].map(item => [item.item_id, item]));
        const omitidos = Number(data.servicios_omitidos || 0) + Number(data.notas_omitidas || 0);
        const crear = (tag, clase, texto) => {
            const nodo = document.createElement(tag);
            if (clase) nodo.className = clase;
            if (texto !== undefined) nodo.textContent = String(texto);
            return nodo;
        };

        const cabecera = crear("header", "haku-libro-resultado-sites__cabecera");
        const avatar = crear("span", "haku-libro-resultado-sites__avatar", "H");
        avatar.setAttribute("aria-hidden", "true");
        const identificacion = crear("div", "haku-libro-resultado-sites__identificacion");
        identificacion.append(
            crear("strong", "haku-libro-resultado-sites__titulo", "Haku"),
            crear("span", "haku-libro-resultado-sites__kicker", "Asistente operativo")
        );
        const accionesCabecera = crear("div", "haku-libro-resultado-sites__cabecera-acciones");
        const cerrar = crear("button", "haku-libro-resultado-sites__cerrar");
        const icono = crear("span", "haiku-compacto-cerrar-icono");
        icono.setAttribute("aria-hidden", "true");
        cerrar.append(icono);
        cerrar.type = "button";
        cerrar.setAttribute("aria-label", "Cerrar confirmación");
        cerrar.addEventListener("click", () => {
            card.remove();
            historial?.alVolver?.();
        });
        accionesCabecera.append(cerrar);
        cabecera.append(avatar, identificacion, accionesCabecera);

        const tarjeta = crear("section", "haku-libro-resultado-sites__tarjeta");
        const mensaje = crear("div", "haku-libro-resultado-sites__mensaje");
        const texto = crear("div", "haku-libro-resultado-sites__mensaje-texto");
        texto.append(crear("strong", "haku-libro-resultado-sites__exito", "Incorporación completada"));
        mensaje.setAttribute("role", "status");
        mensaje.append(texto);

        const metricas = crear("div", "haku-libro-resultado-sites__metricas");
        for (const [etiqueta, cantidad] of [
            ["servicio", data.servicios_creados],
            ["nota", data.notas_creadas],
            ["omitido", omitidos]
        ]) {
            const metrica = crear("div", "haku-libro-resultado-sites__metrica");
            metrica.append(crear("strong", "", Number(cantidad || 0)), crear("span", "", etiqueta + (Number(cantidad) === 1 ? "" : "s")));
            metricas.append(metrica);
        }

        const detalle = crear("details", "haku-libro-resultado-sites__detalle");
        detalle.hidden = true;
        detalle.id = `haku-recibo-historial-${uuid()}`;
        const resumen = crear("summary", "haku-libro-resultado-sites__detalle-cabecera");
        resumen.append(
            crear("span", "haku-libro-resultado-sites__detalle-icono", "▤"),
            crear("span", "", "Revisión anterior"),
            crear("span", "haku-libro-resultado-sites__flecha", "⌄")
        );
        const contenido = crear("div", "haku-libro-resultado-sites__detalle-contenido");
        for (const item of revision?.items || []) {
            const fila = crear("div", "haku-libro-resultado-sites__fila");
            const resultado = resultados.get(item.item_id);
            const estado = resultado?.estado === "creado" || resultado?.estado === "creada" ? "Incorporado"
                : resultado?.estado === "ya_importado" || resultado?.estado === "ya_importada" ? "Ya incorporado · omitido"
                    : seleccionados.has(item.item_id) ? "Seleccionado para incorporar"
                        : item.estado === "revisar" ? "Requiere revisión"
                            : item.estado === "existente" ? "Ya existía en Proyecto H" : "No seleccionado";
            const cabana = item.reserva?.cabana ? `CAB ${item.reserva.cabana} · ` : "";
            const titulo = item.kind === "nota" ? "Nota para el resumen" : (item.mapa?.nombre || item.servicio?.concepto || "Servicio");
            fila.append(
                crear("strong", "", `${cabana}${item.reserva?.titular || "Reserva"} · ${titulo}`),
                crear("p", "haku-libro-resultado-sites__ingreso", textoIngresoReserva(item)),
                crear("span", "haku-libro-resultado-sites__estado", estado)
            );
            const descripcion = item.kind === "nota" ? item.texto : item.servicio?.texto_original;
            if (descripcion) fila.append(crear("p", "", descripcion));
            if (item.asociacion?.nota) fila.append(crear("p", "haku-libro-resultado-sites__asociacion", item.asociacion.nota));
            for (const razon of item.razones || []) fila.append(crear("p", "haku-libro-resultado-sites__razon", razon));
            contenido.append(fila);
        }
        detalle.append(resumen, contenido);

        const pie = crear("footer", "haku-libro-resultado-sites__pie");
        const descripcion = crear("p", "haku-libro-resultado-sites__descripcion", "Guardado en Proyecto H · Libro original sin cambios");
        const acciones = crear("div", "haku-libro-resultado-sites__acciones");
        const anterior = crear("button", "haku-libro-resultado-sites__anterior", "Ver revisión anterior");
        anterior.type = "button";
        anterior.setAttribute("aria-expanded", "false");
        anterior.setAttribute("aria-controls", detalle.id);
        anterior.addEventListener("click", () => {
            detalle.hidden = !detalle.hidden;
            detalle.open = !detalle.hidden;
            anterior.setAttribute("aria-expanded", String(!detalle.hidden));
        });
        detalle.addEventListener("toggle", () => {
            if (!detalle.open) detalle.hidden = true;
            anterior.setAttribute("aria-expanded", String(detalle.open));
        });
        acciones.append(anterior);
        if (!historial?.alGuardar) {
            const revisar = crear("button", "haku-libro-resultado-sites__revisar", "Revisar de nuevo");
            revisar.type = "button";
            revisar.disabled = !textoOriginal;
            revisar.addEventListener("click", () => {
                if (revisar.disabled || !textoOriginal) return;
                revisar.disabled = true;
                Promise.resolve(procesar(textoOriginal)).finally(() => {
                    if (revisar.isConnected) revisar.disabled = false;
                });
            });
            acciones.append(revisar);
        }
        pie.append(descripcion, acciones);
        tarjeta.append(mensaje, metricas, detalle, pie);

        card.className = "haiku-asistente-preview haku-incorporacion-resultado haku-incorporacion-resultado--servicios haku-libro-resultado-sites";
        card.replaceChildren(cabecera, tarjeta);
        notificarGuardadoHistorial(textoOriginal);
    }

    async function importarSeleccionados(seleccionados, card, textoOriginal, overrides = new Map()) {
        const ids = [...seleccionados]; if (!ids.length) return;
        const actual = await construir(textoOriginal, overrides, estadosPorVista.get(card)?.manuales), mapa = new Map(actual.items.filter(x => x.estado === "listo" && x.payload &&
            (x.kind === "nota" || (x.semantica === "SERVICIO_REAL" && x.completitud === "COMPLETO"))).map(x => [x.item_id, x]));
        const elegidos = ids.map(id => mapa.get(id)).filter(Boolean);
        if (elegidos.length !== ids.length) throw new Error("Uno o más elementos cambiaron desde la vista previa. Vuelve a revisar antes de guardar.");
        const servicios = elegidos.filter(x => x.kind === "servicio"), notas = elegidos.filter(x => x.kind === "nota");
        if (servicios.some(x => x.semantica !== "SERVICIO_REAL" || x.completitud !== "COMPLETO" || !x.payload)) throw new Error("Un servicio incompleto o ambiguo no puede incorporarse ni generar cargo.");
        const confirmar = (await root.HAIKU_DIALOGOS.confirmar(`Se incorporarán ${servicios.length} servicio${servicios.length === 1 ? "" : "s"} y ${notas.length} nota${notas.length === 1 ? "" : "s"} desde el Libro. Haku revalidó la información y la operación será atómica. ¿Confirmas?`, {"accion":"Incorporar selección","contexto":"Haku · Libro","peligro":false}));
        if (!confirmar) return;
        const botones = card.querySelectorAll("button,input[type=checkbox]"); botones.forEach(x => x.disabled = true);
        try {
            const { data, error } = await root.haikuSupabase.rpc("haiku_importar_libro_operaciones_v2", {
                p_operacion_id: uuid(), p_servicios: servicios.map(x => x.payload), p_notas: notas.map(x => x.payload)
            });
            if (error) throw error; if (!data?.ok) throw new Error("Proyecto H no confirmó la incorporación.");
            root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
            renderizarResultadoServicios(card, data, actual, elegidos, textoOriginal);
        } catch (error) {
            const aviso = document.createElement("div"); aviso.className = "haku-libro-servicios__razones"; aviso.textContent = mensajeErrorIncorporacion(error); card.append(aviso);
            botones.forEach(x => x.disabled = false);
        }
    }

    function revalidarVista(card, texto) {
        return construir(fuentesPorVista.get(card)||texto, nochesPorVista.get(card) || new Map(), estadosPorVista.get(card)?.manuales);
    }

    function periodoVisual(desde, hasta) {
        const inicio = String(desde || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const fin = String(hasta || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
        const meses = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
        if (inicio && fin && inicio[1] === fin[1] && inicio[2] === fin[2]) {
            return `${inicio[3]}–${fin[3]} ${meses[Number(inicio[2]) - 1]} ${inicio[1]}`;
        }
        return `${desde} → ${hasta}`;
    }

    // Igual que Pagos: la revisión conserva sus desplegables y posición.
    // Este estado es sólo visual y no cambia aprobaciones ni selecciones.
    function capturarVistaServicios(out) {
        const secciones = Array.from(out.querySelectorAll('.haku-libro-servicios__seccion'));
        const clave = seccion => String(seccion.className || '').match(/haku-libro-servicios__seccion--([a-z]+)/)?.[1];
        const abiertas = secciones.filter(s => s.open).map(clave);
        const ancla = secciones.find(s => s.open && clave(s) === 'revision') || secciones.find(s => s.open);
        const contenedor = out.closest?.('.haiku-asistente-mensajes');
        return { abiertas, categoria:ancla && clave(ancla),
            anclaTop:ancla?.querySelector('summary')?.getBoundingClientRect?.().top,
            contenedor, scrollTop:contenedor?.scrollTop,
            reglas:out.querySelector('.haku-libro-servicios-sites__reglas')?.open === true };
    }

    function restaurarVistaServicios(out, vista) {
        if (!vista) return;
        let ancla;
        for (const seccion of out.querySelectorAll('.haku-libro-servicios__seccion')) {
            const categoria = String(seccion.className || '').match(/haku-libro-servicios__seccion--([a-z]+)/)?.[1];
            seccion.open = vista.abiertas.includes(categoria);
            if (categoria === vista.categoria) ancla = seccion.querySelector('summary');
        }
        const reglas = out.querySelector('.haku-libro-servicios-sites__reglas');
        if (reglas) reglas.open = vista.reglas;
        const contenedor = vista.contenedor;
        if (!contenedor || contenedor.isConnected === false || !Number.isFinite(vista.scrollTop)) return;
        contenedor.scrollTop = vista.scrollTop;
        const nuevoTop = ancla?.getBoundingClientRect?.().top;
        if (Number.isFinite(nuevoTop) && Number.isFinite(vista.anclaTop)) contenedor.scrollTop += nuevoTop - vista.anclaTop;
    }

    function renderizarNotasHistorial(notas, out, resultado, texto, estado, crear) {
        const guard = root.HAIKU_LIBRO_CONFIRM_CANCEL_FIX_V4;
        const alVolver = entradasHistorial.get(texto)?.alVolver;
        const volver = alVolver ? crear('button','haku-actualizacion-sites__boton haku-libro-nota-directa__volver','Volver') : null;
        let algunaGuardada = false;
        if (volver) {
            volver.type = 'button';
            volver.addEventListener('click',()=>{ if (!estado.ocupado) return alVolver(algunaGuardada); });
        }
        for (const nota of notas) {
            const fila = crear('div','haku-libro-nota-directa');
            const evidencia = crear('span','haku-libro-nota-directa__texto',nota.texto);
            const boton = crear('button','haku-actualizacion-sites__boton haku-actualizacion-sites__boton--primario','Guardar nota');
            boton.type = 'button';
            const aviso = crear('div','haku-libro-nota-directa__aviso');
            aviso.setAttribute('role','status');
            const guardar = guard?.crearIncorporacionAviso?.({reservas:[nota.reserva],generacion:resultado.generacion},nota.payload);
            boton.addEventListener('click',async()=>{
                if (estado.ocupado || boton.disabled) return;
                estado.ocupado = true; boton.disabled = true;
                if (volver) volver.disabled = true;
                boton.textContent = 'Guardando…'; boton.setAttribute('aria-busy','true');
                aviso.textContent = ''; aviso.setAttribute('role','status');
                try {
                    if (!guardar) throw Error('Recarga Proyecto H para guardar la nota.');
                    const recibo = await guardar();
                    algunaGuardada = true;
                    aviso.textContent = recibo.notas_creadas ? 'Nota guardada.' : 'La nota ya estaba guardada.';
                    boton.remove();
                    if (volver) {
                        volver.textContent = 'Volver a la revisión'; volver.disabled = false;
                        volver.focus?.({preventScroll:true});
                    }
                    notificarGuardadoHistorial(texto);
                } catch (error) {
                    aviso.setAttribute('role','alert');
                    aviso.textContent = error?.message || 'No pude guardar la nota.';
                    boton.textContent = 'Guardar nota';
                } finally {
                    estado.ocupado = false; boton.disabled = false;
                    if (volver) volver.disabled = false;
                    boton.removeAttribute?.('aria-busy');
                }
            });
            fila.append(evidencia,boton,aviso); out.append(fila);
        }
        if (volver) out.append(volver);
    }

    function renderizarManualHistorial(resultado, out, texto, overrides, estado) {
        out.className = 'haiku-asistente-preview haku-libro-servicios haku-libro-servicio-directo';
        const crear = (tag, clase, texto) => {
            const el = document.createElement(tag); el.className = clase;
            if (texto != null) el.textContent = texto;
            return el;
        };
        const pendientes = resultado.items.filter(x => (x.kind === 'servicio' || x.diferenciaRegistrada) && x.estado !== 'existente');
        // Nunca elegir otra prestación al resolver la que se está revisando.
        const item = estado.itemHistorial ? pendientes.find(x => x.item_id === estado.itemHistorial)
            : pendientes.length === 1 ? pendientes[0] : null;
        if (!esAdministrador()) {
            out.append(crear('p','haiku-manual-validacion','La aprobación manual requiere un administrador.')); return;
        }
        if (!estado.itemHistorial && !pendientes.length) {
            const notas = resultado.items.filter(x => x.kind === 'nota' && x.convertidaDesdeServicio && x.estado === 'listo' && x.payload);
            if (notas.length) return renderizarNotasHistorial(notas,out,resultado,texto,estado,crear);
        }
        if (!item) {
            const mensaje = estado.itemHistorial ? 'Este servicio ya no tiene cambios pendientes para incorporar. Vuelve a revisar el informe.'
                : pendientes.length ? 'Hay varios servicios pendientes en esta reserva. Elige cuál quieres revisar:'
                    : 'No hay servicios pendientes para incorporar en esta reserva. Vuelve a revisar el informe.';
            out.append(crear('p','haiku-manual-caption',mensaje));
            if (!estado.itemHistorial) for (const candidato of pendientes) {
                const elegir = crear('button','haiku-incorporacion-manual-accion',
                    candidato.kind === 'nota' ? 'Diferencia en nota' : `${candidato.mapa.nombre || candidato.servicio.concepto} · ${candidato.fecha || 'Fecha por definir'} · ${candidato.hora || 'Hora por definir'}`);
                elegir.type = 'button';
                elegir.addEventListener('click',()=>{
                    if (estado.ocupado) return;
                    estado.itemHistorial = candidato.item_id; renderizar(resultado,out,texto,overrides);
                });
                out.append(elegir);
            }
            return;
        }
        estado.itemHistorial = item.item_id;
        if (soloVerRegistro(item)) {
            out.append(crearItem(item,new Set()));
            return;
        }
        return Promise.resolve(abrirManual(item,out,texto,overrides,estado,out)).catch(error=>{
            const aviso=crear('p','haiku-manual-validacion',error.message || 'No se pudo abrir la ficha del servicio.');
            aviso.setAttribute('role','alert');out.append(aviso);
        });
    }

    function renderizar(resultado, out, textoOriginal, overrides = new Map()) {
        if(entradasHistorial.has(textoOriginal))fuentesPorVista.set(out,textoOriginal);else fuentesPorVista.delete(out);
        const estado = estadosPorVista.get(out) || { manuales: new Map(), selecciones: new Map(), apertura: 0, ocupado: false };
        const vista = estadosPorVista.has(out) && estado.textoVista === textoOriginal ? capturarVistaServicios(out) : null;
        estado.textoVista = textoOriginal;
        estadosPorVista.set(out, estado);
        const opciones = { selecciones: estado.selecciones, abrirManual: (item, fila) => {
            if (estado.ocupado) return;
            return abrirManual(item, out, textoOriginal, overrides, estado, fila);
        } };
        nochesPorVista.set(out, overrides);
        instalarEstilos(); out.className = "haiku-asistente-preview haku-libro-servicios haku-libro-servicios-sites"; out.textContent = "";
        for(const item of resultado.items){
            const s=item.servicio_existente;
            if(s && revisionAdminValida(item,s))guardarComprobanteRevisionAdmin(estado,item,s.libro_revision_admin_v1,textoOriginal,nombreExistente(s));
        }
        mostrarComprobantesRevisionAdmin(out,estado,textoOriginal);
        if(entradasHistorial.get(textoOriginal)?.aprobacionManual)
            return renderizarManualHistorial(resultado,out,textoOriginal,overrides,estado);
        const confirmarNoche = async (item, indice) => {
            if (!item.puedeElegirNoche || !item.opcionesNoches.some(n => n.noche_indice === indice)) throw new Error('La noche elegida no es válida.');
            overrides.set(item.item_id, { noche_indice: indice, firma: item.firmaNoche });
            try { const actual = await construir(textoOriginal, overrides, estado.manuales); renderizar(actual, out, textoOriginal, overrides); }
            catch (e) { overrides.delete(item.item_id); throw e; }
        };
        const listosServicios = resultado.items.filter(x => x.estado === "listo" && x.kind === "servicio" && x.semantica === "SERVICIO_REAL" && x.completitud === "COMPLETO");
        const cambiosTinajas = resultado.items.filter(x => x.kind === "servicio" && x.estado === "revisar" && x.reemplazoLibro);
        const diferencias = resultado.items.filter(x => x.estado === 'revisar' && x.diferenciaRegistrada && !x.reemplazoLibro);
        const pendientesServicios = resultado.items.filter(x => x.kind === "servicio" && x.estado === "revisar" && !x.reemplazoLibro && !x.diferenciaRegistrada);
        const notas = resultado.items.filter(x => x.kind === "nota" && x.estado !== "existente" && !x.diferenciaRegistrada);
        const existentes = resultado.items.filter(x => x.estado === "existente"), seleccionados = new Set();
        const head = document.createElement("header"); head.className = "haku-libro-servicios__head";
        const left = document.createElement("div");
        const kicker = document.createElement("span"); kicker.className = "haku-libro-servicios__kicker"; kicker.textContent = "LIBRO · SERVICIOS Y NOTAS";
        const title = document.createElement("strong"); title.className = "haku-libro-servicios__title"; title.textContent = "Interpretación operativa";
        left.append(kicker, title);
        const headActions = document.createElement("div"); headActions.className = "haku-libro-servicios-sites__head-actions";
        const chip = document.createElement("span"); chip.className = "haku-libro-servicios__chip"; chip.textContent = "Revisión previa";
        headActions.append(chip);
        const cerrarHaku = document.getElementById("haiku-asistente-cerrar");
        if (cerrarHaku) {
            const cerrar = document.createElement("button"); cerrar.type = "button";
            cerrar.className = "haku-libro-servicios-sites__cerrar"; cerrar.textContent = "×";
            cerrar.setAttribute("aria-label", "Cerrar Haku");
            cerrar.addEventListener("click", () => cerrarHaku.click()); headActions.append(cerrar);
        }
        head.append(left, headActions); out.append(head);

        const resultadoLibro = document.createElement("section"); resultadoLibro.className = "haku-libro-servicios-sites__resultado";
        const resultadoTop = document.createElement("div"); resultadoTop.className = "haku-libro-servicios-sites__resultado-top";
        const resultadoTitulo = document.createElement("strong"); resultadoTitulo.textContent = "RESULTADO DEL LIBRO";
        const periodo = document.createElement("span"); periodo.textContent = periodoVisual(resultado.desde, resultado.hasta);
        resultadoTop.append(resultadoTitulo, periodo);
        const descripcion = document.createElement("p");
        descripcion.textContent = "Servicios, notas y movimientos detectados para Proyecto H. Cada grupo conserva su revisión antes de incorporar.";
        resultadoLibro.append(resultadoTop, descripcion); out.append(resultadoLibro);

        const stats = document.createElement("div"); stats.className = "haku-libro-servicios__stats";
        stats.append(stat("servicios preparables", listosServicios.length), stat(cambiosTinajas.length || diferencias.length ? "cambios y revisión" : "requieren revisión", pendientesServicios.length+cambiosTinajas.length+diferencias.length), stat("notas para el resumen", notas.length));
        out.append(stats);
        const secundarios = document.createElement("div"); secundarios.className = "haku-libro-servicios-sites__secundarios";
        const yaExisten = document.createElement("span"); yaExisten.textContent = `${existentes.length} ya existen en Proyecto H`;
        const hallazgos = document.createElement("span"); hallazgos.textContent = `${resultado.items.length} hallazgos en total`;
        secundarios.append(yaExisten, hallazgos); out.append(secundarios);

        const reglas = document.createElement("details"); reglas.className = "haku-libro-servicios-sites__reglas";
        const reglasSummary = document.createElement("summary"); reglasSummary.textContent = "Reglas de lectura del Libro";
        const reglasTexto = document.createElement("p");
        reglasTexto.textContent = "Reglas activas: alojamiento nocturno 15:00→12:00; Full Day 09:30→21:30, con 1 hora de tinaja Tonel o Jacuzzi incluida. Haku comprueba pagos antes de inferir cortesía; horas extra o pagos específicos requieren revisión. En 1 noche puede inferir fecha por horario; en varias noches no adivina. Identidad, completitud y cobro se revisan por separado.";
        reglas.append(reglasSummary, reglasTexto); out.append(reglas);
        out.append(seccion("Servicios preparables para incorporar", listosServicios, seleccionados, "haku-libro-servicios__seccion--servicios", "✓", null, opciones));
        if(cambiosTinajas.length)out.append(seccion("Tinajas modificadas en el Libro", cambiosTinajas, seleccionados, "haku-libro-servicios__seccion--cambios", "↻", null, opciones));
        if(diferencias.length)out.append(seccion("Diferencias con Proyecto H", diferencias, seleccionados, "haku-libro-servicios__seccion--diferencias", "↻", null, opciones));
        out.append(seccion("Servicios que requieren revisión", pendientesServicios, seleccionados, "haku-libro-servicios__seccion--revision", "!", confirmarNoche, opciones));
        if (notas.length) out.append(seccion("Notas para el resumen", notas, seleccionados, "haku-libro-servicios__seccion--notas", "▤", null, opciones));
        if (existentes.length) out.append(seccion("Ya existen en Proyecto H", existentes, seleccionados, "haku-libro-servicios__seccion--existentes", "✓", null, esAdministrador()?opciones:undefined));
        // La comparación ya contiene una selección explícita y revalidable. Permitir
        // iniciar la incorporación desde esta misma vista aunque la consulta original
        // haya dicho "comparar": el guard vuelve a leer Libro y Proyecto H antes de
        // pedir confirmación y los ítems dudosos/existentes continúan deshabilitados.
        const acciones = document.createElement("footer"); acciones.className = "haku-libro-servicios__acciones";
        const seleccion = document.createElement("span"); seleccion.className = "haku-libro-servicios-sites__seleccion";
        const boton = document.createElement("button"); boton.type = "button"; boton.className = "haku-libro-servicios__boton";
        boton.dataset.hakuAccion = 'incorporar';
        const refrescar = () => {
            const elegidos = resultado.items.filter(x => seleccionados.has(x.item_id));
            const s = elegidos.filter(x => x.kind === "servicio").length, n = elegidos.filter(x => x.kind === "nota").length;
            seleccion.textContent = `Seleccionados: ${s} servicio${s === 1 ? "" : "s"} · ${n} nota${n === 1 ? "" : "s"}`;
            boton.textContent = `Incorporar ${s} servicio${s === 1 ? "" : "s"} + ${n} nota${n === 1 ? "" : "s"}`;
            boton.disabled = !elegidos.length;
        };
        out.onchange = refrescar; refrescar();
        boton.addEventListener("click", async () => {
            if (boton.disabled) return;
            boton.disabled = true; boton.textContent = "Revalidando…"; boton.setAttribute("aria-busy", "true");
            try { await importarSeleccionados(seleccionados, out, textoOriginal, overrides); }
            catch (e) { const a = document.createElement("div"); a.className = "haku-libro-servicios__razones"; a.textContent = e?.message || "No se pudo revalidar."; out.append(a); }
            finally { if (out.className.includes("haku-libro-servicios-sites")) { boton.removeAttribute?.("aria-busy"); refrescar(); } }
        });
        acciones.append(seleccion, boton); out.append(acciones);
        restaurarVistaServicios(out, vista);
    }

    async function procesar(texto) {
        if (ocupado) return; ocupado = true;
        const campo = document.getElementById("haiku-asistente-texto"), boton = document.getElementById("haiku-asistente-enviar");
        if (campo) { campo.value = ""; campo.disabled = true; campo.dispatchEvent(new Event("input", { bubbles: true })); } if (boton) boton.disabled = true;
        mensaje("usuario", entradasHistorial.get(texto)?.descripcion||texto); const out = mensaje("asistente", "Revisando servicios y separando notas operativas…");
        try { const resultado = await construir(texto, new Map(), new Map(), true); if (out) renderizar(resultado, out, texto); }
        catch (error) { if (out) out.textContent = error?.message || "No pude revisar los servicios del Libro."; }
        finally { ocupado = false; if (campo) { campo.disabled = false; campo.dispatchEvent(new Event("input", { bubbles: true })); } out?.scrollIntoView?.({ block: "nearest" }); }
    }

    function interceptar(event) {
        const target = event.type === "click" ? event.target?.closest?.("#haiku-asistente-enviar") : event.target?.id === "haiku-asistente-texto" && event.key === "Enter" && !event.shiftKey;
        if (!target) return;
        const campo = document.getElementById("haiku-asistente-texto"), texto = campo?.value?.trim() || "";
        if (!esConsultaServicios(texto)) return;
        event.preventDefault(); event.stopImmediatePropagation();
        if (ocupado || root.HAIKU_ASISTENTE?.procesando?.()) return;
        if (document.querySelector("#haiku-asistente-adjuntos .haiku-asistente-adjunto")) { mensaje("asistente", "Retira las capturas adjuntas; para esta consulta usaré directamente el XLSX cargado en Libro de Reserva."); return; }
        procesar(texto);
    }

    const api = Object.freeze({ version: "2.0.0", procesando:()=>ocupado, esConsultaServicios, rangoDesdeTexto, construir, compararReservas, abrirRevisionHistorial, prepararHistorial, prepararServicioEnLinea,
        fuenteServicioIncorporado, esOperacionPorIngresar,
        consultaVista:card=>fuentesPorVista.get(card)||null,revalidarVista, firmaConfirmacionServicio, procesar, renderizarResultadoServicios });
    root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2 = api;
    root.HAIKU_LIBRO_SERVICIOS_SCOPE_V1 = api;
    root.addEventListener("click", interceptar, true);
    root.addEventListener("keydown", interceptar, true);
})(typeof window !== "undefined" ? window : globalThis);

