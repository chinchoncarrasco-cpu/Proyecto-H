(function inicializarConsultas(root) {
    "use strict";
    function crearMotorLectura({ semantica, pagosDestinos, cancelaciones, bloqueos, serviciosNotas,
        diferencias=root.HAIKU_LIBRO_DIFERENCIAS_V1,contexto=root.HAIKU_LIBRO_CONTEXTO_V1 } = {}) {
        if (!semantica?.normalizar) throw new Error("Semántica canónica del Libro no disponible.");
        return inicializarConsultas({ __motorLecturaLibro: true, HAIKU_LIBRO_SEMANTICA: semantica,
            HAIKU_LIBRO_PAGOS_DESTINOS_V1: pagosDestinos, HAIKU_LIBRO_CANCELACIONES_V1: cancelaciones,
            HAIKU_LIBRO_BLOQUEOS_V1: bloqueos, HAIKU_LIBRO_SERVICIOS_SCOPE_V2: serviciosNotas,
            HAIKU_LIBRO_DIFERENCIAS_V1:diferencias||(typeof require==='function'?require('./haiku-libro-diferencias-v1.js'):null),
            HAIKU_LIBRO_CONTEXTO_V1:contexto||(typeof require==='function'?require('./haiku-libro-contexto-v1.js'):null) });
    }
    const S = root.HAIKU_LIBRO_SEMANTICA;
    const D = root.HAIKU_LIBRO_PAGOS_DESTINOS_V1;
    const esPagoMixto = pago => pago?.tipo_movimiento === 'mixto' || pago?.concepto_pago?.tipo === 'mixto' || D?.esPagoMixto?.(pago);
    const tarifaFullDay = root.HAIKU_FULLDAY_TARIFA_V1 ||
        (typeof module !== "undefined" && module.exports ? require('./haiku-fullday-tarifa-v1.js') : null);
    if (!S) {
        if (typeof module !== "undefined" && module.exports) module.exports = Object.freeze({ crearMotorLectura });
        return;
    }

    const money = v => v === null || v === undefined ? "monto no determinado" : `$${Number(v).toLocaleString("es-CL")} CLP`;
    const source = x => `${x?.hoja || ""}!${x?.celda || ""}`;
    const formatoFechaChile = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Santiago", year: "numeric", month: "2-digit", day: "2-digit"
    });
    function fechaCalendarioChile(valor) {
        const texto = String(valor || "").trim();
        if (!texto) return "";
        if (/^\d{4}-\d{2}-\d{2}$/.test(texto)) return texto;
        const fecha = new Date(texto);
        if (!Number.isFinite(fecha.getTime())) return texto.slice(0, 10);
        const partes = Object.fromEntries(formatoFechaChile.formatToParts(fecha).map(x => [x.type, x.value]));
        return `${partes.year}-${partes.month}-${partes.day}`;
    }
    function mismaFechaCalendario(a, b) {
        const literalA = String(a || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";
        const literalB = String(b || "").match(/^\d{4}-\d{2}-\d{2}/)?.[0] || "";
        // Hay fechas históricas guardadas como medianoche UTC para representar
        // un día, y timestamps reales que deben leerse en la zona de Chile.
        return Boolean(literalA && literalB) && (literalA === literalB ||
            fechaCalendarioChile(a) === fechaCalendarioChile(b));
    }
    function diaPagoProyecto(pago) {
        const valor = pago.fecha_pago;
        // La incorporación del Libro guarda un día sin hora como medianoche UTC.
        if (pago.datos_origen?.origen_libro && /^\d{4}-\d{2}-\d{2}[ T]00:00:00(?:\.0+)?(?:Z|\+00(?::?00)?)$/.test(valor || ''))
            return valor.slice(0,10);
        return fechaCalendarioChile(valor);
    }
    const contextoVisualPlanes = new WeakMap();
    const contextoVisualItems = new WeakMap();
    const mediosManuales = new WeakMap(); // por consulta/decisiones, nunca sobre el Libro
    const pagosEfectivosMedio = new WeakMap(); // copia efectiva → evidencia original + decisión
    const usuariosComparacion = new WeakMap();
    const conflictosIdentidad = new WeakMap(); // sólo esta consulta; nunca persistir documentos
    const comprobantesActualizaciones = new WeakMap(); // evidencia confirmada, sólo en memoria durante este flujo
    const DEFINIR_MEDIO_PAGO = 'definir_medio_pago';
    const nombresMes = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
    const mesesEnTexto = [...nombresMes, "setiembre"].join("|");
    const etiquetas = {
        sin_checkin: "Sin Check-In según texto negro",
        hospedada: "Hospedada según texto blanco",
        checked_out: "Checked Out según texto azul",
        no_determinado: "No determinado",
        confirmada_por_color: "Confirmada según fondo lila",
        pendiente_por_color: "Pendiente de confirmación según fondo rosado"
    };

    function intencionTitulares(texto) {
        const t = S.normalizar(texto);
        if (/\b(?:pagos?|abonos?|servicios?|aseo|bloqueos?|disponibilidad|libres|cancelaciones|incorpora(?:r)?|actualiza(?:r)?|registra(?:r)?|modifica(?:r)?|agrega(?:r)?|crea(?:r)?|edita(?:r)?|elimina(?:r)?|borra(?:r)?|cancela(?:r)?|cambia(?:r)?)\b/.test(t)) return null;
        const quien = t.match(/\bquien(?:es)?\s+(?:se\s+)?(ingresan?|entran?|llegan?|salen?|est(?:a|an)(?=\s+(?:hospedad|alojad|en\s+(?:la\s+)?cab))|continuan?|hospedan?|quedan?|es\s+el\s+titular|son\s+los\s+titulares)\b/)?.[1];
        if (!quien && !/\btitulares\b|\b(?:que|cual es el)\s+titular\b|\btitular\s+(?:de|en)\s+(?:la\s+)?cab(?:ana)?\b/.test(t)) return null;
        if (/\b(?:a nombre de|por nombre|informe de actualizacion|version(?:es)?|cambios?)\b/.test(t)) return null;
        const libro = /\blibro\b/.test(t);
        const enProyecto = /\b(?:en|del?|desde)\s+(?:el\s+)?proyecto\s+h\b/.test(t);
        if (!libro && !enProyecto && !/\btitular(?:es)?\b/.test(t) && /\bquienes\b/.test(t)) return null;
        const comparar = /\b(?:compara(?:r)?|comparacion|audita(?:r)?|auditoria)\b|\b(?:vs\.?|contra|con)\s+(?:el\s+)?proyecto\s+h\b/.test(t);
        const proyecto = !comparar && (enProyecto || !libro && Boolean(quien) && !/\btitular(?:es)?\b/.test(t));
        let movimiento;
        if (/^(?:ingres|entr|lleg)/.test(quien || "") || /\b(?:ingresos?|entradas?|llegadas?|check[\s-]*in)\b/.test(t)) movimiento = "ingresos";
        if (/^sal/.test(quien || "") || /\b(?:salidas?|check[\s-]*out)\b/.test(t)) movimiento = movimiento ? null : "salidas";
        if (/^(?:esta|continua|hospeda|queda)/.test(quien || "")) movimiento = "ocupacion";
        return {t, quien, comparar, proyecto, movimiento};
    }

    const numeroMes = mes => nombresMes.indexOf(mes === "setiembre" ? "septiembre" : mes) + 1;
    function finDeMes(year, month) {
        return new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);
    }

    function interpretarTitulares(texto, {t, quien, comparar, proyecto, movimiento}, hojas) {
        const hoy = fechaCalendarioChile(new Date());
        const [yearActual, mesActual] = hoy.split("-").map(Number);
        const year = Number(t.match(/\b20\d{2}\b/)?.[0]) || yearActual;
        const fechas = [...t.matchAll(/\b(?:\d{4}-\d{2}-\d{2}|\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2})|\d{1,2}\/\d{1,2})\b/g)]
            .map(([f]) => /^\d{4}-/.test(f) ? S.iso(...f.split("-")) :
                /^\d{1,2}\/\d{1,2}$/.test(f) ? S.fechaTexto(`${f}/${year}`) : S.fechaTexto(f));
        const mes = t.match(new RegExp(`\\b(${mesesEnTexto})\\b`))?.[1];
        const fechasConMes = new RegExp(`(?:\\b(\\d{1,2})(?:\\s+(?:al|hasta|y)\\s+(?:el\\s+)?|\\s*[–—-]\\s*))?\\b(\\d{1,2})\\s+(?:de\\s+)?(${mesesEnTexto})(?:\\s+(?:del?\\s+)?(20\\d{2}))?\\b`, "g");
        if (!fechas.length) for (const [,diaInicial,dia,mesTexto,anio] of t.matchAll(fechasConMes)) {
            if (diaInicial) fechas.push(S.iso(anio || year, numeroMes(mesTexto), diaInicial));
            fechas.push(S.iso(anio || year, numeroMes(mesTexto), dia));
        }
        if (fechas.length > 2 || fechas.some(f => !f)) throw new Error("Revisa las fechas. Indica un día o un intervalo de dos fechas válidas.");
        let [desde, hasta = desde] = fechas;
        const desplazamiento = /\b(?:proximo mes|mes siguiente|mes que viene)\b/.test(t) ? 1 : /\b(?:mes anterior|mes pasado)\b/.test(t) ? -1 : 0;
        const relativa = [...t.matchAll(/\b(hoy|manana|ayer)\b/g)].map(([f]) =>
            f === "hoy" ? hoy : S.sumarDias(hoy, f === "manana" ? 1 : -1));
        const hojaLiteral = t.match(/\b(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)\s?(\d{2})\b/);
        if (!desde && !mes && !hojaLiteral && relativa.length) {
            if (relativa.length > 2) throw new Error("Indica un día o un intervalo de dos fechas.");
            [desde, hasta = desde] = relativa;
        }
        if (!desde && quien && !mes && !hojaLiteral && !/\bmes\b/.test(t)) desde = hasta = hoy;
        if (!desde) {
            const inicio = mes ? S.iso(year, numeroMes(mes), 1) :
                hojaLiteral ? S.iso(2000 + Number(hojaLiteral[2]), S.meses.indexOf(hojaLiteral[1]) + 1, 1) :
                new Date(Date.UTC(yearActual, mesActual - 1 + desplazamiento, 1)).toISOString().slice(0,10);
            desde = inicio;
            hasta = finDeMes(Number(inicio.slice(0,4)), Number(inicio.slice(5,7)));
        }
        if (hasta < desde) throw new Error("La fecha final debe ser igual o posterior a la inicial.");
        if ((Date.parse(hasta) - Date.parse(desde)) / 86400000 > 62) throw new Error("Consulta como máximo 62 días a la vez.");
        const cabana = Number(t.match(/\b(?:cab\.?|cabana)\s*(\d{1,2})\b/)?.[1]) || null;
        const seleccion = [];
        let hojaPrevia;
        const claveHoja = fecha => S.meses[Number(fecha.slice(5,7)) - 1] + fecha.slice(2,4);
        if (!proyecto) {
            const porClave = new Map(hojas.map(h => [S.normalizar(h).replace(/\s/g, ""), h]));
            const clavePrevia = claveHoja(S.sumarDias(desde.slice(0,7) + "-01", -1));
            hojaPrevia = porClave.get(clavePrevia);
            for (let fecha = desde; fecha <= hasta; fecha = S.sumarDias(fecha, 1)) {
                const clave = claveHoja(fecha), hoja = porClave.get(clave);
                if (!hoja) throw new Error(`Falta la hoja ${clave} para consultar ese período en el Libro.`);
                if (!seleccion.includes(hoja)) seleccion.push(hoja);
            }
            if (hojaPrevia) seleccion.unshift(hojaPrevia);
        }
        return {texto, desde, hasta, cabana, hojas:seleccion, hojaPrevia, titulares:true, comparar, proyecto, movimiento};
    }

    const intencionCancelaciones = t => /^(?:haku[, :]*\s*)?(?:libro\s*:\s*)?(?:compara(?:r)?|revisa(?:r)?)\s+(?:(?:solo|las)\s+)*cancelaciones\b/.test(t);

    function interpretar(texto, hojas) {
        const titulares = intencionTitulares(texto);
        if (titulares) return interpretarTitulares(texto, titulares, hojas);
        const t = S.normalizar(texto), warnings = [];
        const soloPagos = /\b(?:proyecto h|sistema|supabase)\b/.test(t) &&
            /^(?:(?:haku[, :]*)?\s*libro\s*:\s*)?(?:(?:compara|revisa)\s+(?:(?:solo|solamente|exclusivamente|los)\s+)*pagos?\b|pagos?\b.*\b(?:vs|contra|con)\b)/.test(t);
        const soloCancelaciones = intencionCancelaciones(t);
        const fechas = [...t.matchAll(/\b\d{1,2}[-/.]\d{1,2}[-/.](?:\d{4}|\d{2})\b/g)].map(m => S.fechaTexto(m[0]));
        const isoDates = [...t.matchAll(/\b\d{4}-\d{2}-\d{2}\b/g)].map(m => m[0]);
        if (isoDates.length) fechas.push(...isoDates);
        let desde = fechas[0], hasta = fechas[1] || fechas[0];
        const monthMatch = t.match(/\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b/);
        const month = monthMatch ? nombresMes.indexOf(monthMatch[1] === "setiembre" ? "septiembre" : monthMatch[1]) : -1;
        const literal = hojas.find(h => /^[a-z]{3}\s*\d{2}$/.test(S.normalizar(h)) && t.replace(/\s/g, "").includes(S.normalizar(h).replace(/\s/g, "")));

        if (!desde && month >= 0) {
            const year = t.match(/\b20\d{2}\b/)?.[0] || new Date().getFullYear();
            if (!t.match(/\b20\d{2}\b/)) warnings.push(`Interpreto el mes en ${year}; indica otro año si corresponde.`);
            const days = t.match(/\b(?:del?|el)\s+(\d{1,2})(?:\s+al\s+(\d{1,2}))?\s+(?:de\s+)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)/);
            desde = S.iso(year, month + 1, days?.[1] || 1);
            hasta = days ? S.iso(year, month + 1, days[2] || days[1]) : new Date(Date.UTC(Number(year), month + 1, 0)).toISOString().slice(0, 10);
        }
        if (!desde && (soloPagos || soloCancelaciones) && /\b(?:mes actual|este mes)\b/.test(t)) {
            const [year, month] = fechaCalendarioChile(new Date()).split('-').map(Number);
            desde = S.iso(year,month,1);
            hasta = new Date(Date.UTC(year,month,0)).toISOString().slice(0,10);
        }

        if (!desde && literal && /^([a-z]{3})\s*(\d{2})$/i.test(literal)) {
            const m = literal.match(/^([a-z]{3})\s*(\d{2})$/i), mo = S.meses.indexOf(m[1].toLowerCase());
            if (mo >= 0) {
                desde = S.iso(2000 + Number(m[2]), mo + 1, 1);
                hasta = new Date(Date.UTC(2000 + Number(m[2]), mo + 1, 0)).toISOString().slice(0, 10);
            }
        }

        if (fechas.some(x => !x) || (desde && (!S.iso(...desde.split("-")) || !S.iso(...hasta.split("-")) || hasta < desde))) {
            throw new Error("Revisa las fechas: el intervalo no es válido.");
        }

        if (hasta && /inclu\w*\s+(?:el\s+)?lunes/.test(t)) {
            const dia = new Date(hasta + "T12:00:00Z").getUTCDay();
            if (dia === 0) hasta = S.sumarDias(hasta, 1);
            else if (dia !== 1) throw new Error("Indica la fecha del lunes que quieres incluir.");
        }

        if (desde && (Date.parse(hasta) - Date.parse(desde)) / 86400000 > 62) {
            throw new Error("Consulta como máximo 62 días a la vez.");
        }

        let seleccion = [];
        if (desde) {
            for (let d = desde; d <= hasta; d = S.sumarDias(d, 1)) {
                const key = S.meses[Number(d.slice(5, 7)) - 1] + d.slice(2, 4);
                const h = hojas.find(h => S.normalizar(h).replace(/\s/g, "") === key);
                if (!h) throw new Error(`No encuentro la hoja ${key} en el Libro cargado.`);
                if (!seleccion.includes(h)) seleccion.push(h);
            }
        }

        const guest = t.match(/\b(?:reserva|huesped|titular)\s+(?:de\s+)?(.+?)(?=\s+(?:del?\s+cab|en\s+cab|cab\s*\d|el\s+\d|del?\s+\d|y\s+(?:dime|compara|revisa)|(?:con|contra|vs\.?|en)\s+(?:el\s+)?(?:proyecto\s+h|sistema|supabase)\b)|[?.]|$)/)?.[1]?.trim();
        const nombre = guest && !/^(libro|reservas|que|del|actual|anterior|faltan|nuevas|cancelad)/.test(guest) ? guest : null;

        if (!seleccion.length && nombre) {
            seleccion = hojas.filter(h => /^([a-z]{3})\s*\d{2}$/i.test(S.normalizar(h)) && S.meses.includes(S.normalizar(h).slice(0, 3)));
            warnings.push("Búsqueda por nombre en las hojas mensuales; se omiten hojas con geometría desconocida.");
        }

        const listar = /(?:lista|cuales|que)\b.*\bhojas\b/.test(t);
        if (!seleccion.length && !listar) {
            throw new Error("Indica una fecha completa, un mes con año o un titular. Ejemplo: «Libro: CAB 6 el 05-09-26».");
        }

        return {
            texto, desde, hasta, hojas: seleccion, nombre,
            solo_pagos: soloPagos,
            solo_cancelaciones: soloCancelaciones,
            por_fecha_pago: soloPagos && Boolean(desde && hasta),
            cabana: Number(t.match(/\b(?:cab|cabana)\s*(\d{1,2})\b/)?.[1]) || null,
            listar,
            versiones: /cambio|cambios|version|anterior/.test(t),
            comparar: soloCancelaciones || /compara|sistema|supabase|proyecto h|calendario|incorpor|agreg|registr/.test(t),
            escribir: /\b(agrega|agregar|crea|crear|registra|registrar|incorpora|incorporar|modifica|modificar|borra|borrar|elimina|eliminar)\b/.test(t),
            aseo: /aseo|reviso|revision|camarero/.test(t),
            libres: /vender|libres|disponib/.test(t),
            checkedout: /checked\s*out/.test(t),
            pendientes: /pendiente|bove|manager/.test(t),
            alertas: /alerta|solicitud|nota/.test(t),
            warnings
        };
    }

    function coincidenciasAnotaciones(items, nombre) {
        const filas = new Set(items.filter(a => S.normalizar(a.texto_original).includes(nombre)).map(a => a.origen.fila));
        return items.filter(a => filas.has(a.origen.fila));
    }

    function rangoReserva(r) {
        const ocupadas = Array.isArray(r?.fechas_ocupadas) ? r.fechas_ocupadas.filter(Boolean) : [];
        const checkin = r?.fecha_checkin || ocupadas[0] || null;
        let checkout = r?.fecha_checkout || null;
        if (!checkout && checkin) {
            if (r?.tipo_estadia === "full_day") checkout = checkin;
            else if (ocupadas.length) checkout = S.sumarDias(ocupadas.at(-1), 1);
        }
        return { checkin, checkout, ocupadas };
    }

    const busquedaTitularSoloLectura = q => Boolean(q.nombre && !q.comparar && !q.versiones && !q.escribir);
    const coincideNombreConsulta = (titular, nombre) => S.normalizar(titular).includes(nombre) || S.mismaPersona(titular, nombre);

    function filtrar(r, q) {
        if (q.cabana && !(r?.cabanas || [r?.cabana]).some(c => Number(c) === Number(q.cabana))) return false;
        if (q.nombre && !(busquedaTitularSoloLectura(q) ?
            coincideNombreConsulta(r?.titular, q.nombre) || q.nombre.includes(" ") && S.varianteTitular(r?.titular, q.nombre) :
            S.normalizar(r?.titular).includes(q.nombre))) return false;
        if (!q.desde) return true;
        const rango = rangoReserva(r);
        if (rango.ocupadas.some(d => d >= q.desde && d <= q.hasta)) return true;
        return Boolean(rango.checkin && rango.checkout && rango.checkin <= q.hasta && rango.checkout >= q.desde);
    }

    function fechaEnPeriodo(fecha, q) {
        return Boolean(fecha && fecha >= q.desde && fecha <= q.hasta);
    }

    function origenesComprobante(pago) {
        return [...new Set([pago?.origen,...(pago?.origenes || [])].filter(o => o?.hoja && o?.celda).map(source))];
    }

    function registrarFilasPeriodo(data, q, pagos, reembolsos) {
        for (const p of data.pagos || []) {
            if (!p.origen?.hoja || !p.origen.celda || !Number.isSafeInteger(p.monto) || p.monto <= 0 ||
                q.cabana && Number(p.cabana) !== q.cabana || q.nombre && !S.normalizar(p.titular).includes(q.nombre)) continue;
            if (fechaEnPeriodo(p.fecha_comprobante || p.fecha_bloque,q)) pagos.set(source(p.origen),p);
        }
        for (const a of data.anotaciones || []) {
            if (a.tipo === 'nota_financiera' && a.monto_referencial < 0 &&
                (!q.nombre || S.normalizar(a.titular).includes(q.nombre)) &&
                (!q.cabana || Number(a.cabana) === q.cabana) && fechaEnPeriodo(a.fecha_comprobante || a.fecha,q))
                reembolsos.set(source(a.origen),a);
        }
    }

    async function importesAplicadosPeriodo(movimientos, cliente, q) {
        const porId = new Map();
        for (const x of movimientos) {
            if (x.estado !== 'en_sistema' || !x.sistema?.id || !fechaEnPeriodo(x.pago.fecha_comprobante,q)) continue;
            porId.set(x.sistema.id,x.sistema);
        }
        const ids = [...porId.keys()], aplicadoPorPago = new Map();
        try {
            for (let i=0; i<ids.length; i+=100) {
                const aplicaciones = await paginas(() => cliente.from('pago_aplicaciones')
                    .select('pago_id,cargo_id,monto_aplicado').in('pago_id',ids.slice(i,i+100)).order('cargo_id'),'pago_id');
                for (const a of aplicaciones) {
                    if (a.monto_aplicado == null || !Number.isFinite(Number(a.monto_aplicado))) return null;
                    aplicadoPorPago.set(a.pago_id,(aplicadoPorPago.get(a.pago_id) || 0) + Number(a.monto_aplicado));
                }
            }
        } catch (_) { return null; }
        const pendientes = new Map();
        for (const [id,pago] of porId) {
            const aplicado = aplicadoPorPago.get(id) || 0;
            const sinAplicar = Number(pago.monto) - aplicado;
            if (sinAplicar <= 0 || !Number.isFinite(sinAplicar)) continue;
            pendientes.set(id,{aplicado,sinAplicar});
        }
        return Object.fromEntries(pendientes);
    }

    async function resumenPeriodoPagos(comp, q, pagosLeidos, reembolsos, cliente) {
        const comparados = new Set((comp.pagosDetalle || []).flatMap(x => origenesComprobante(x.pago)));
        const sinEstadia = [];
        for (const pago of pagosLeidos.values()) {
            const fuentes = origenesComprobante(pago);
            if (fuentes.every(o => comparados.has(o))) continue;
            const partes = (pago.aplicaciones_libro || []).filter(a => !comparados.has(source(a.origen)));
            const parcial = fuentes.some(o => comparados.has(o));
            if (parcial && !partes.length) continue;
            const p = parcial ? { ...pago, monto:partes.reduce((n,a) => n + a.monto,0), origen:partes[0].origen,
                origenes:partes.map(a => a.origen), aplicaciones_libro:partes } : pago;
            sinEstadia.push({ pago:p, estado:p.venta_sin_reserva ? 'venta_sin_reserva' : 'sin_estadia',
                reserva:{titular:p.titular,cabana:p.cabana}, motivos:p.venta_sin_reserva
                    ? ['El Libro registra esta venta fuera de las reservas.']
                    : ['El comprobante figura en el Libro. Falta identificar su estadía para conciliarlo.'] });
        }
        const cotejados = new Set([...(comp.pagosDetalle || []),...(comp.pagosFueraPeriodo || [])]
            .filter(x => ['en_sistema','diferente'].includes(x.estado)).map(x => x.sistema?.id).filter(Boolean));
        const estadias = comp.snapshot?.estadias_todas || [];
        const soloProyecto = [];
        for (const p of comp.snapshot?.pagos || []) {
            const fecha = diaPagoProyecto(p);
            if (!pagoConfirmadoSistema(p) || !fechaEnPeriodo(fecha,q) || cotejados.has(p.id)) continue;
            const destinos = estadias.filter(e => e.reserva_id === p.reserva_id);
            if (q.cabana && !destinos.some(e => e.cabana === q.cabana)) continue;
            if (q.nombre && !destinos.some(e => S.normalizar(e.titular).includes(q.nombre))) continue;
            const reserva = destinos.length === 1 ? destinos[0] : { titular:destinos[0]?.titular };
            soloProyecto.push({ pago:{...p,fecha_comprobante:fecha}, sistema:p, reserva, reserva_sistema_id:p.reserva_id,
                estado:'solo_proyecto', motivos:['Pago confirmado en Proyecto H. Falta verificar su comprobante en el Libro.'] });
        }
        const importesAplicados = await importesAplicadosPeriodo(comp.pagosDetalle || [],cliente,q);
        const pagosSinAplicar = importesAplicados ? Object.keys(importesAplicados).length : null;
        return {sinEstadia, soloProyecto, reembolsos:[...reembolsos.values()], pagosSinAplicar, importesAplicados};
    }

    function tituloRealReserva(r) {
        const actual = S.normalizar(r?.titular);
        const etiquetasNoTitular = /^(cliente frecuente|x hacer|por hacer|pendiente|sin titular)$/;
        if (!etiquetasNoTitular.test(actual)) return r;

        const partes = typeof S.separarCampos === "function"
            ? S.separarCampos(r?.texto_original)
            : String(r?.texto_original || "").split(/\s*\/+\s*|\r?\n/).map(x => x.trim()).filter(Boolean);
        const candidato = partes.find(x => {
            const n = S.normalizar(x);
            return !etiquetasNoTitular.test(n) &&
                !/^(full\s*day|promo\b|voucher\b|lista arcoiris|booking\b)/.test(n) &&
                /^[\p{L}][\p{L}\s.'’()-]+$/u.test(x) &&
                x.split(/\s+/).length >= 2;
        });
        return candidato ? { ...r, titular: candidato } : r;
    }

    function cabanaNumero(v) {
        if (Number.isFinite(Number(v)) && Number(v) > 0) return Number(v);
        const m = String(v || "").match(/\b(\d{1,2})\b/);
        return m ? Number(m[1]) : null;
    }

    function normalizarReservaComparacion(r) {
        const base = tituloRealReserva(r || {});
        const rango = rangoReserva(base);
        const ocupadas = rango.ocupadas.length
            ? rango.ocupadas
            : (rango.checkin ? [rango.checkin] : []);
        const reglaPos = root.HAIKU_LIBRO_PAGOS_CANON_V1?.aplicarTarjetaPosSinTipo;
        const normalizarPagos = lista => Array.isArray(lista) ? (reglaPos ? lista.map(reglaPos) : lista) : [];
        return {
            ...base,
            cabana: cabanaNumero(base.cabana),
            fecha_checkin: rango.checkin,
            fecha_checkout: rango.checkout,
            fechas_ocupadas: ocupadas,
            pagos: normalizarPagos(base.pagos),
            pagos_sin_asociacion: normalizarPagos(base.pagos_sin_asociacion),
            servicios: Array.isArray(base.servicios) ? base.servicios : [],
            _serviciosNoLeidos:base._serviciosNoLeidos??!Array.isArray(base.servicios),
            advertencias: Array.isArray(base.advertencias) ? base.advertencias : []
        };
    }

    function esReservaValida(r) {
        if (!r?.titular || !r?.fecha_checkin || !r?.fecha_checkout || !cabanaNumero(r?.cabana)) return false;
        if (![r.fecha_checkin, r.fecha_checkout].every(d => /^\d{4}-\d{2}-\d{2}$/.test(d) && S.iso(...d.split("-")) === d) || r.fecha_checkout < r.fecha_checkin) return false;
        const n = S.normalizar(r.titular);
        return !/^(x hacer|por hacer|cliente frecuente|sin titular|libre|full day|cancelad)/.test(n);
    }

    function digitos(v) {
        return String(v || "").replace(/\D/g, "");
    }

    function telefonoCanon(v) {
        let d = digitos(v);
        if (d.startsWith("5656") && d.length > 10) d = "56" + d.slice(4);
        return d;
    }

    function telefonoCompatible(a, b) {
        if (!a || !b) return true;
        const da = telefonoCanon(a), db = telefonoCanon(b);
        if (!da || !db) return true;
        if (da === db) return true;
        const masked = /\*/.test(String(a)) || /\*/.test(String(b)) || Math.min(da.length, db.length) <= 4;
        return masked && da.length >= 4 && db.length >= 4 && da.slice(-4) === db.slice(-4);
    }

    function estadoEstadiaCompatible(libro, sistema) {
        const l = S.normalizar(libro), s = S.normalizar(sistema);
        if (!l || l === "no_determinado" || !s) return true;
        if (l === "sin_checkin") return /confirm|pendiente|reservad/.test(s);
        if (l === "hospedada") return /hospedad|check.?in/.test(s);
        if (l === "checked_out") return /checked.?out|checkout/.test(s);
        return true;
    }

    function normalizarId(v) {
        const compacto = String(v || "").normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/[^a-z0-9]/gi, "").toLowerCase();
        // Folios y autorizaciones numéricas conservan su valor semántico aunque
        // una fuente agregue separadores o ceros de presentación.
        return /^\d+$/.test(compacto) ? compacto.replace(/^0+(?=\d)/, '') : compacto;
    }

    function textoFinancieroCanon(v) {
        return S.normalizar(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
            .replace(/\btransferencia\b/g, 'transf')
            .replace(/\bcredito\b/g, 'credito').replace(/\bdebito\b/g, 'debito')
            .replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
    }

    function medioLibro(p) {
        return ({
            transferencia: 'transferencia', debito: 'tarjeta_debito', credito: 'tarjeta_credito',
            webpay_debito: 'webpay_debito', webpay_credito: 'webpay_credito', tarjeta_debito: 'tarjeta_debito',
            tarjeta_credito: 'tarjeta_credito', tarjeta_sin_especificar: 'tarjeta_sin_especificar',
            airbnb_prepaid_card: 'airbnb_prepaid_card', efectivo: 'efectivo'
        })[p?.medio_pago];
    }

    function medioSistema(p) {
        const medio = String(p?.medio_pago || '').toLowerCase().replace(/[\s-]+/g, '_');
        return ({
            transferencia: 'transferencia', debito: 'tarjeta_debito', credito: 'tarjeta_credito',
            webpay_debito: 'webpay_debito', webpay_credito: 'webpay_credito', tarjeta_debito: 'tarjeta_debito',
            tarjeta_credito: 'tarjeta_credito', airbnb_prepaid_card: 'airbnb_prepaid_card', efectivo: 'efectivo'
        })[medio] || medio || null;
    }

    function medioTarjetaFisica(p) {
        return ['tarjeta_credito', 'tarjeta_debito', 'tarjeta_sin_especificar'].includes(medioSistema(p));
    }

    function medioLibroParaPagoExistente(libro, sistema) {
        const medio = medioLibro(libro);
        return medio === 'tarjeta_sin_especificar' && medioTarjetaFisica(sistema) && pagoCoincide(libro,sistema)
            ? medioSistema(sistema) : medio;
    }

    function cabanaDistintaEnVoucherPos(pago, cabana) {
        return pago.medio_pago_regla === 'pos_sin_tipo_recepcion' &&
            [...S.normalizar(pago.concepto).matchAll(/\bcab(?:ana)?[.\s]*(\d+)\b/g)].some(match => Number(match[1]) !== Number(cabana));
    }

    function observacionesComprobante(pago) {
        if (pago.medio_pago_regla !== 'pos_sin_tipo_recepcion') return pago.texto_original || null;
        return `Tarjeta (sin especificar) según Folio y BOVTAR del Libro.\n${pago.texto_original || ''}`;
    }

    function codAutSistema(p) {
        // En pagos físicos, `codigo_autorizacion` puede contener un BOVTAR
        // heredado. Sólo WebPay (o un registro antiguo sin medio conocido)
        // expone este campo semánticamente como CodAut.
        if (medioTarjetaFisica(p)) return null;
        return normalizarId(p?.codigo_autorizacion) ? p.codigo_autorizacion : null;
    }

    function bovtarSistema(p, opciones = {}) {
        if (!p || !normalizarId(p.folio)) return null;
        // Las ubicaciones explícitas conservan su semántica aunque el snapshot
        // histórico no traiga medio de pago. Los campos heredados sólo pueden
        // representar BOVTAR cuando el registro sí demuestra tarjeta física.
        const explicito = [p?.datos_origen?.bovtar, p?.bovtar].find(normalizarId);
        if (explicito) return explicito;
        if (!medioTarjetaFisica(p)) return null;
        const heredados = [p?.datos_origen?.autorizacion];
        if (opciones.permitirCodigoLegacy !== false) heredados.push(p?.codigo_autorizacion);
        heredados.push(p?.bove);
        return heredados.find(normalizarId) || null;
    }

    function documentoCanon(v, tipo) {
        return S.documentoCanon(v, tipo);
    }

    function identidad(a, b) {
        const docA = documentoCanon(a.rut_documento, a.tipo_documento), docB = documentoCanon(b.rut_documento, b.tipo_documento);
        const correoA = S.normalizar(a.correo), correoB = S.normalizar(b.correo);
        const telA = telefonoCanon(a.telefono), telB = telefonoCanon(b.telefono);
        const conflicto = Boolean(docA && docB && docA !== docB);
        const fuerte = Boolean((docA && docA === docB) || (correoA && correoA === correoB) ||
            (telA.length >= 9 && telB.length >= 9 && telA === telB));
        const nombre = S.mismaPersona(a.titular, b.titular);
        // Un teléfono o correo puede pertenecer a un pagador, agencia o familia.
        // Sirve para proponer una revisión, no para confirmar otro nombre.
        const confirmable = !conflicto && (nombre || Boolean(docA && docA === docB));
        return { compatible: !conflicto && (fuerte || nombre), confirmable, fuerte: fuerte && !conflicto, conflicto };
    }

    const mismasFechas = (a, b) => a.fecha_checkin === b.fecha_checkin && a.fecha_checkout === b.fecha_checkout &&
        (a.fecha_checkin === a.fecha_checkout) === (b.fecha_checkin === b.fecha_checkout);

    function puntuarCandidato(reserva, sistema) {
        const fechas = /^\d{4}-\d{2}-\d{2}$/.test(reserva.fecha_checkin || '') && /^\d{4}-\d{2}-\d{2}$/.test(reserva.fecha_checkout || '') &&
            reserva.fecha_checkin === sistema.fecha_checkin && reserva.fecha_checkout === sistema.fecha_checkout;
        const cab = Number(reserva.cabana)>0 && Number(reserva.cabana) === Number(sistema.cabana);
        const persona = identidad(reserva, sistema);
        return {
            s: sistema,
            segura: !reserva.advertencias?.length && !reserva.cancelaciones_contradictorias?.length && cab && fechas && persona.confirmable,
            posible: (cab && fechas) || persona.compatible
        };
    }

    const ADVERTENCIA_GEOMETRIA_INCOMPLETA = "La geometría de la reserva es incompleta o ambigua; confirmar ingreso/salida.";

    function resolverGeometriaConProyectoH(reserva, candidatas) {
        // El parser conserva su advertencia de origen. Sólo esta copia de
        // comparación puede completar el rango cuando Proyecto H aporta una
        // única estadía que confirma texto, identidad, CAB y duración.
        const advertencias = Array.isArray(reserva.advertencias) ? reserva.advertencias : [];
        if (!advertencias.includes(ADVERTENCIA_GEOMETRIA_INCOMPLETA) || reserva.tipo_estadia === 'full_day') return reserva;

        const nochesTexto = Number(reserva.noches_texto);
        const nochesEfectivas = reserva.noches_texto_efectivas == null ? nochesTexto : Number(reserva.noches_texto_efectivas);
        if (!Number.isInteger(nochesTexto) || nochesTexto <= 0 || nochesEfectivas !== nochesTexto ||
            reserva.noches_extension_texto != null || reserva.noches_extension_ambigua === true ||
            !/^\d{4}-\d{2}-\d{2}$/.test(reserva.fecha_checkin || '')) return reserva;

        const salidaEsperada = S.sumarDias(reserva.fecha_checkin, nochesTexto);
        const compatibles = candidatas.filter(sistema => {
            const duracion = (Date.parse(sistema.fecha_checkout) - Date.parse(sistema.fecha_checkin)) / 86400000;
            return candidatoElegible(sistema) && identidad(reserva, sistema).confirmable &&
                Number(reserva.cabana) === Number(sistema.cabana) &&
                sistema.fecha_checkin === reserva.fecha_checkin && sistema.fecha_checkout === salidaEsperada &&
                Number.isInteger(duracion) && duracion === nochesTexto;
        });
        if (compatibles.length !== 1) return reserva;

        const aviso = `La geometría de las celdas del Libro es inconsistente, pero la estadía se resolvió con seguridad como ${nochesTexto} noche${nochesTexto === 1 ? '' : 's'} usando el texto explícito y la coincidencia con Proyecto H.`;
        return {
            ...reserva,
            fecha_checkout: salidaEsperada,
            fechas_ocupadas: Array.from({length:nochesTexto}, (_, indice) => S.sumarDias(reserva.fecha_checkin, indice)),
            noches: nochesTexto,
            advertencias: advertencias.filter(x => x !== ADVERTENCIA_GEOMETRIA_INCOMPLETA),
            advertencias_informativas: [...new Set([...(reserva.advertencias_informativas || []), aviso])],
            geometria_resuelta_proyecto_h: true
        };
    }

    function motivoCancelacionContradictoria(reserva) {
        if (!reserva.cancelaciones_contradictorias?.length) return null;
        const celdas = reserva.cancelaciones_contradictorias.map(source).join(', ');
        return `La reserva figura activa en ${source(reserva.coordenadas_origen)} y también en Cancelaciones (${celdas}). Confirma cuál está vigente antes de incorporar.`;
    }

    function asociarConservador(reserva, candidatas) {
        const motivo = motivoCancelacionContradictoria(reserva);
        if (motivo) {
            const activas = candidatas.filter(s => {
                if (!s.id || !s.reserva_id || !candidatoElegible(s) || !['pendiente','confirmada','hospedada','checked_out'].includes(s.estado_reserva) ||
                    !mismasFechas(reserva,s) || Number(reserva.cabana) !== Number(s.cabana)) return false;
                const persona = identidad(reserva,s);
                const correo = S.normalizar(reserva.correo), telefono = telefonoCanon(reserva.telefono);
                return persona.confirmable || (!persona.conflicto && S.varianteTitular(reserva.titular,s.titular) === 'abreviado' &&
                    correo && correo === S.normalizar(s.correo) && telefono.length >= 9 && telefono === telefonoCanon(s.telefono));
            });
            return { estado:'ambigua', categoria:'cancelacion_contradictoria', confianza:'baja', pregunta:motivo,
                candidatos:[], candidatosDetalle:[], reservaActiva:activas.length === 1 ? activas[0] : null };
        }
        const scores = candidatas.filter(candidatoElegible).map(s => puntuarCandidato(reserva, s));
        const seguros = scores.filter(x => x.segura);
        if (seguros.length === 1) return { estado: "asociada", sistema: seguros[0].s, categoria: "coincide", confianza: "alta" };
        const posibles = scores.filter(x => x.posible).map(x => x.s);
        if (reserva.tramos_mensuales?.length > 1) {
            const guardados = reserva.tramos_mensuales.map(tramo => posibles.filter(s =>
                s.tipo_estadia === reserva.tipo_estadia && Number(s.cabana) === Number(reserva.cabana) &&
                mismasFechas(tramo, s) && identidad(reserva, s).confirmable));
            if (guardados.every(s => s.length === 1)) {
                const tramos = guardados.flat();
                return {estado:'ambigua', categoria:'tramos_mensuales_incorporados', confianza:'alta',
                    pregunta:'El Libro muestra una sola estadía. En Proyecto H ya están guardados sus tramos por separado y requieren consolidación.',
                    candidatosDetalle:tramos, candidatos:tramos.map(s => s.id)};
            }
        }
        let categoria = "reserva_faltante", confianza = "alta", pregunta = null;
        if (posibles.length || reserva.advertencias?.length) {
            categoria = "ambiguo"; confianza = "baja";
            if (posibles.length === 1 && !reserva.advertencias?.length) {
                const s = posibles[0];
                categoria = !identidad(reserva, s).compatible ? "modificacion_titular" :
                    mismasFechas(reserva, s) ? "posible_cambio_cabana" : "modificacion_fechas_o_independiente";
                confianza = "media";
            }
            pregunta = categoria === "posible_cambio_cabana" ? `¿Es la misma estadía y corresponde corregir Proyecto H de CAB ${posibles[0].cabana} a CAB ${reserva.cabana}, como indica el Libro? Coinciden identidad y fechas; el traslado requiere confirmación y comprobar disponibilidad.` :
                categoria === "modificacion_titular" ? "¿Es la misma reserva? Coinciden CAB y fechas, pero hay datos de identidad en conflicto; revisa la comparación por campos." :
                categoria === "modificacion_fechas_o_independiente" ? "¿Es una estadía adicional o una reserva independiente? Hay identidad compatible y fechas diferentes." :
                "¿Cuál de los candidatos corresponde, o es una reserva independiente?";
        }
        return {
            estado: categoria === "reserva_faltante" ? "sin_coincidencia" : "ambigua",
            categoria, confianza, pregunta, candidatosDetalle: posibles,
            candidatos: posibles.map(x => x.id)
        };
    }

    async function identidadReagenda(fila) {
        const r = fila.libro, activa = fila.reservaActiva;
        const cancelaciones = r.cancelaciones_contradictorias || [];
        if (!activa || r.advertencias?.length || !cancelaciones.length ||
            !cancelaciones.every(c => c.hoja && c.celda && c.texto_original) || !globalThis.crypto?.subtle) return null;
        const persona = x => [S.normalizar(x.titular), documentoCanon(x.rut_documento,x.tipo_documento),
            S.normalizar(x.correo), telefonoCanon(x.telefono)];
        const evidencia = [persona(r), persona(activa), r.fecha_ingreso_libro ?? null,
            cancelaciones.map(c => JSON.stringify([source(c), S.normalizar(c.texto_original)])).sort()];
        const bytes = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(evidencia)));
        const huella = Array.from(new Uint8Array(bytes), b => b.toString(16).padStart(2,'0')).join('');
        return {tipo:'reagenda', estadia_id:activa.id, reserva_id:activa.reserva_id, cabana:Number(activa.cabana),
            ingreso:activa.fecha_checkin, salida:activa.fecha_checkout, huella};
    }

    async function leerReagendas(filas, cliente) {
        const candidatas = filas.filter(f => f.reservaActiva);
        const destinos = new Map();
        for (const f of candidatas) destinos.set(f.reservaActiva.id, (destinos.get(f.reservaActiva.id) || 0) + 1);
        const unicas = candidatas.filter(f => destinos.get(f.reservaActiva.id) === 1);
        const identidades = await Promise.all(unicas.map(identidadReagenda));
        const porIdentidad = new Map();
        unicas.forEach((fila,i) => {
            if (identidades[i]) {
                fila.identidadReagenda = identidades[i];
                porIdentidad.set(firmaFuente(identidades[i]),fila);
            }
        });
        const claves = identidades.filter(Boolean);
        for (let i = 0; i < claves.length; i += 50) {
            const lote = claves.slice(i,i+50);
            try {
                const {data,error} = cliente.leerReagendas
                    ? await cliente.leerReagendas(lote)
                    : await cliente.rpc('haiku_libro_leer_resoluciones_v1',{p_identidades:lote});
                if (error || !Array.isArray(data)) continue;
                for (const resolucion of data.filter(esReagendaGuardada)) {
                    const fila = porIdentidad.get(firmaFuente(resolucion.identidad));
                    if (fila) fila.reagendaConfirmada = true;
                }
            } catch (_) { /* La evidencia sigue por revisar si no hay lectura persistente. */ }
        }
    }

    function esReagendaGuardada(r) {
        return r?.campo === 'reagenda' && r.valor_confirmado?.vigente === true;
    }

    function candidatoElegible(s) {
        const estado = S.normalizar(`${s.estado_reserva || ""} ${s.estado_operativo || ""}`);
        const titular = S.normalizar(s.titular).replace(/_/g, " ");
        return !/cancelad|cancelled|canceled|no[\s_-]*show/.test(estado) &&
            !/\b(pruebas?|demo|test|testing)\b/.test(titular);
    }

    function motivoContinuidadMensual(fila) {
        if (fila.categoria === 'tramos_mensuales_incorporados') return fila.pregunta;
        if (fila.libro.continuidad_mensual_por_revisar) return 'Revisa la continuidad de esta estadía entre las hojas de fin e inicio de mes.';
        return null;
    }

    // La decisión no altera la comparación original. En la preparación puede
    // aportar una reserva_id explícita para revalidar cambios y pagos con las
    // mismas reglas estrictas, antes de mostrar cualquier escritura.
    function preguntaPresentacion(g) {
        const pendientes = g.items.filter(i => i.estado !== "asociada");
        const sistemasAsociados = g.items.map(i => i.sistema).filter(Boolean);
        const candidatosBase = pendientes.flatMap(i => i.candidatosDetalle?.length ? i.candidatosDetalle : sistemasAsociados);
        const candidatos = [...new Map(candidatosBase
            .filter(Boolean).map(c => [c.id, c])).values()];
        const avisos = [...new Set(pendientes.flatMap(i => i.libro.advertencias || []))];
        const comparaciones = [];
        const opciones = [{ valor: "", categoria: "pendientes", texto: "Dejar pendiente", efecto: "no se incorpora" }];
        const conflicto = g.items.map(i => motivoCancelacionContradictoria(i.libro) || motivoContinuidadMensual(i)).find(Boolean);
        if (conflicto) {
            const c = g.items[0].reservaActiva;
            if (c && g.items.length === 1 && !avisos.length) {
                opciones.push({valor:`mantener-activa:${c.id}`, categoria:'mantener_activa', texto:'Mantener reserva activa',
                    efecto:'conserva la reserva en Proyecto H y la anotación histórica en Cancelaciones',
                    destino:`${c.titular} · CAB ${c.cabana} · ${c.fecha_checkin} → ${c.fecha_checkout}`});
            }
            return {comparaciones, opciones, razon:conflicto, avisos};
        }
        for (const c of candidatos) {
            const relevantes = pendientes.filter(i => i.candidatosDetalle?.some(x => x.id === c.id) ||
                (!i.candidatosDetalle?.length && g.categoria === "estadia_faltante" && identidad(i.libro, c).compatible));
            for (const i of relevantes) {
                const r = i.libro;
                const campos = [
                    ["Nombre", r.titular, c.titular, S.mismaPersona],
                    ["CAB", r.cabana, c.cabana, (a, b) => Number(a) === Number(b)],
                    ["Check-In", r.fecha_checkin, c.fecha_checkin],
                    ["Check-Out", r.fecha_checkout, c.fecha_checkout],
                    ["RUT/documento", r.rut_documento, c.rut_documento, (a, b) => documentoCanon(a, r.tipo_documento || c.tipo_documento) === documentoCanon(b, c.tipo_documento)],
                    ["Correo", r.correo, c.correo, (a, b) => S.normalizar(a) === S.normalizar(b)],
                    ["Teléfono", r.telefono, c.telefono, (a, b) => telefonoCanon(a) === telefonoCanon(b)]
                ].map(([campo, libro, proyecto, igual = (a, b) => a === b]) => ({ campo, libro, proyecto,
                    estado: !String(libro ?? "").trim() || !String(proyecto ?? "").trim() ? "— sin dato" :
                        igual(libro, proyecto) ? "✅ coincide" : "⚠️ difiere" }));
                const exacta = mismasFechas(r, c) && Number(r.cabana) === Number(c.cabana);
                const conflicto = identidad(r, c).conflicto;
                const razon = exacta ? conflicto ? "Coinciden CAB y fechas, pero el RUT/documento difiere. Esto impide la asociación automática." :
                    !identidad(r, c).compatible ? "Coinciden CAB y fechas, pero no hay identidad compatible suficiente para asociar automáticamente." :
                    r.advertencias?.length ? "Coinciden identidad, CAB y fechas, pero las advertencias del Libro indicadas arriba impiden asociar automáticamente." :
                    candidatos.length > 1 ? "Coinciden identidad, CAB y fechas, pero hay varios candidatos posibles. Elige la referencia correcta." :
                    g.pregunta || "La asociación no es única dentro del grupo; requiere revisión." :
                    mismasFechas(r,c) && identidad(r,c).compatible ?
                    `Coinciden identidad y fechas. Proyecto H tiene CAB ${c.cabana} y el Libro CAB ${r.cabana}. Si es un traslado, elige «Es la misma estadía: corregir CAB/fechas y datos con el Libro»; añadir una estadía conservaría también la anterior.` :
                    "Hay identidad compatible, pero CAB o fechas diferentes: podría ser una extensión o segunda estadía. Se conservaría la estadía existente.";
                comparaciones.push({ candidato: c, campos, razon });
                const categoria = exacta ? "asociadas" : "estadias";
                const valor = `${exacta ? "asociar" : "estadia"}:${c.id}`;
                const yaRepresentada = g.items.some(j => j.sistema && j.sistema.reserva_id === c.reserva_id &&
                    mismasFechas(r, j.sistema) && Number(r.cabana) === Number(j.sistema.cabana));
                if ((exacta || (identidad(r, c).compatible && !yaRepresentada)) && !opciones.some(o => o.valor === valor)) opciones.push({ valor, categoria,
                    texto: exacta ? "Es la misma reserva" : "Añadir esta estadía a la reserva existente",
                    efecto: exacta ? "actualizará esta reserva con los datos del Libro después de revisar y confirmar los cambios; no crea otra reserva" :
                        "conservaría la reserva actual y propondría sumar CAB/fechas, sin reemplazar la estadía existente",
                    destino: `${c.titular} · CAB ${c.cabana} · ${c.fecha_checkin} → ${c.fecha_checkout} · referencia ${c.id}` });
                if (!exacta && identidad(r, c).compatible && !opciones.some(o => o.valor === `actualizar:${c.id}`)) opciones.push({
                    valor: `actualizar:${c.id}`, categoria: 'asociadas', texto: 'Es la misma estadía: corregir CAB/fechas y datos con el Libro',
                    efecto: 'reemplazará los datos de esta estadía tras tu confirmación, conservando su historial y comprobando disponibilidad',
                    destino: `${c.titular} · CAB ${c.cabana} · ${c.fecha_checkin} → ${c.fecha_checkout} · referencia ${c.id}` });
            }
        }
        opciones.push(candidatos.length ? { valor: "independiente", categoria: "independientes",
            texto: opciones.some(o => o.categoria === "estadias") ? "Son reservas independientes" : "Son reservas distintas",
            efecto: "no asocia con la existente; propondría una reserva separada para la estadía del Libro" } :
            { valor: "nueva", categoria: "nuevas", texto: g.items.length>1 ? "Confirmar una reserva multicabaña nueva" : "Tratar como reserva nueva", efecto: "propondría crear una nueva reserva" });
        return { comparaciones, opciones, razon: candidatos.length ?
            "Revisa Libro vs Proyecto H y elige cómo tratar esta reserva en la vista previa." :
            g.items.length>1 ? "Coinciden nombre y fechas en varias CAB. Confirma si pertenecen a una reserva multicabaña o a reservas independientes." :
            "No hay candidato real en Proyecto H. No se neviy automáticamente como faltante porque el Libro tiene advertencias.", avisos };
    }

    function claveReserva(r) {
        const doc = normalizarId(r.rut_documento);
        const correo = S.normalizar(r.correo);
        const tel = telefonoCanon(r.telefono).slice(-8);
        const identidad = doc || correo || `${S.normalizar(r.titular)}|${tel}`;
        return `${identidad}|${r.fecha_checkin}|${r.fecha_checkout}|${r.tipo_estadia || ""}|cab${r.cabana}`;
    }

    function claveEvidenciaServicio(item) {
        const servicio=item.servicio || {},reserva=item.reserva || {};
        const origen=servicio.origen || reserva.coordenadas_origen;
        const procedencia=origen?.hoja && origen?.celda ? source(origen) : `reserva:${reserva.id || claveReserva(reserva)}`;
        return [procedencia,S.normalizar(servicio.concepto),S.normalizar(servicio.texto_original),servicio.hora || '',
            servicio.monto ?? '',Boolean(servicio.pendiente),Boolean(servicio.cortesia),item.estado || ''].join('|');
    }

    function serviciosComparacionUnicos(items) {
        const unicos=new Map();
        for (const item of items) {
            const key=claveEvidenciaServicio(item);
            if (!unicos.has(key)) unicos.set(key,item);
        }
        return [...unicos.values()];
    }

    function serviciosReservaUnicos(reservas) {
        return serviciosComparacionUnicos(reservas.flatMap(reserva =>
            (reserva.servicios || []).map(servicio => ({servicio,reserva})))).map(item=>item.servicio);
    }

    function agruparComparacion(resultados) {
        const mapa = [];
        for (const c of resultados) {
            // Complete-link grouping prevents a shared contact from bridging conflicting identities.
            const compatibles = mapa.filter(g => g.items.every(x => mismasFechas(x.libro, c.libro) &&
                identidad(x.libro, c.libro).confirmable && Number(x.libro.cabana) !== Number(c.libro.cabana)));
            if (compatibles.length === 1) compatibles[0].items.push(c);
            else mapa.push({ clave: claveReserva(c.libro), items: [c] });
        }
        return mapa.map(g => {
            const principal = g.items[0].libro;
            const estados = g.items.map(x => x.estado);
            const ids = new Set(g.items.filter(x => x.sistema).map(x =>
                x.sistema.grupo_reserva_id ? `grupo:${x.sistema.grupo_reserva_id}` : `reserva:${x.sistema.reserva_id}`));
            // Varias CAB con el mismo nombre y fechas son una propuesta de
            // grupo. Sólo la asociación existente en Proyecto H lo confirma;
            // no preparar una única reserva nueva para estadías independientes.
            const estado = estados.every(x => x === "asociada") && ids.size === 1 ? "asociada" :
                estados.every(x => x === "sin_coincidencia") && g.items.length===1 ? "sin_coincidencia" : "ambigua";
            const parcial = ids.size === 1 && estados.includes("asociada") && estados.some(x => x !== "asociada");
            return {
                ...g,
                estado,
                principal,
                categoria: parcial ? "estadia_faltante" : g.items.length > 1 && estado === "ambigua" ? "ambiguo" : g.items[0].categoria,
                confianza: g.items.length === 1 ? g.items[0].confianza : estado === "ambigua" ? (parcial ? "media" : "baja") : "alta",
                pregunta: parcial ? "La reserva ya existe: ¿añadir la cabaña indicada o corregir una asignación?" : g.items.find(x => x.pregunta)?.pregunta || (estado === "ambigua" ? "¿Son reservas independientes o un solo grupo?" : null),
                cabanas: [...new Set(g.items.map(x => Number(x.libro.cabana)).filter(Boolean))].sort((a, b) => a - b),
                diferencias: [...new Set(g.items.flatMap(x => x.diferencias || []))],
                pagos: g.items.flatMap(x => x.pagosComparacion || []),
                servicios: serviciosComparacionUnicos(g.items.flatMap(x => x.serviciosComparacion || []))
            };
        });
    }

    async function paginas(build, campoOrden = "id") {
        const rows = [];
        for (let start = 0; start < 5000; start += 500) {
            const { data, error } = await build().order(campoOrden).range(start, start + 499);
            if (error) throw new Error("No se pudo consultar Proyecto H con tu sesión. No se concluye que falten registros.");
            if (!Array.isArray(data)) throw new Error("Respuesta incompleta de Proyecto H.");
            rows.push(...data);
            if (data.length < 500) return rows;
        }
        throw new Error("La consulta supera el límite seguro de registros; reduce las fechas.");
    }

    function pagoTieneIdentificadorFuerte(p) {
        if (medioLibro(p) === 'airbnb_prepaid_card') return false;
        return Boolean(normalizarId(p?.codigo_autorizacion) || (normalizarId(p?.folio) && normalizarId(p?.bovtar)));
    }

    function bovtarSistemaCoincide(p, x) {
        const esperado = normalizarId(p?.bovtar);
        if (!esperado) return false;
        // En un movimiento individual de servicio, un valor heredado dentro de
        // `codigo_autorizacion` sólo se acepta tras validar su aplicación exacta.
        return normalizarId(bovtarSistema(x, { permitirCodigoLegacy:p?.tipo_movimiento !== 'servicio' })) === esperado;
    }

    function pagoCoincide(p, x) {
        if (medioLibro(p) === 'airbnb_prepaid_card') return false;
        if (normalizarId(p?.codigo_autorizacion) && normalizarId(codAutSistema(x)) === normalizarId(p.codigo_autorizacion)) return true;
        if (normalizarId(p?.folio) && normalizarId(p?.bovtar) && normalizarId(x?.folio) === normalizarId(p.folio) && bovtarSistemaCoincide(p, x)) return true;
        return false;
    }

    function candidatoServicioAplicado(pagoLibro, reservaId, pagos) {
        if (pagoLibro?.tipo_movimiento !== "servicio" || !pagoTieneIdentificadorFuerte(pagoLibro) ||
            pagoLibro.pago_recibido !== true || pagoLibro.estado_pago !== "registrado_en_libro" ||
            !Number.isSafeInteger(Number(pagoLibro.monto)) || Number(pagoLibro.monto) <= 0 || !reservaId) {
            return { sospechoso: false, candidato: null };
        }
        const codigo = normalizarId(pagoLibro.codigo_autorizacion);
        const folio = normalizarId(pagoLibro.folio);
        const bovtar = normalizarId(pagoLibro.bovtar);
        const relacionado = pago => Boolean(codigo && normalizarId(codAutSistema(pago)) === codigo ||
            folio && normalizarId(pago?.folio) === folio || bovtar && normalizarId(bovtarSistema(pago)) === bovtar);
        const identidadCompleta = pago => {
            if (codigo) return normalizarId(codAutSistema(pago)) === codigo &&
                (!folio || normalizarId(pago?.folio) === folio);
            if (!folio || !bovtar || normalizarId(pago?.folio) !== folio) return false;
            return normalizarId(bovtarSistema(pago)) === bovtar;
        };
        const relacionados = pagos.filter(pago => pago?.id && relacionado(pago));
        if (new Set(relacionados.map(pago => pago.id)).size !== 1) {
            return { sospechoso: relacionados.length > 0, candidato: null };
        }
        const candidato = relacionados[0];
        const moneda = pago => String(pago?.moneda || "").trim().toUpperCase();
        const monedaLibro = moneda(pagoLibro), monedaSistema = moneda(candidato);
        const medioPagoLibro = medioLibroParaPagoExistente(pagoLibro,candidato), medioPagoSistema = medioSistema(candidato);
        const compatible = identidadCompleta(candidato) && S.normalizar(candidato.estado) === "confirmado" &&
            S.normalizar(candidato.tipo_movimiento) === "pago" && candidato.reserva_id === reservaId &&
            Number.isSafeInteger(Number(candidato.monto)) && Number(candidato.monto) === Number(pagoLibro.monto) &&
            Boolean(monedaLibro && monedaSistema && monedaLibro === monedaSistema) &&
            Boolean(medioPagoLibro && medioPagoSistema && medioPagoLibro === medioPagoSistema);
        return { sospechoso: true, candidato: compatible ? candidato : null };
    }

    function pagoSistemaVigente(pago) {
        const estado = S.normalizar(pago?.estado);
        // Los registros históricos y los dobles de prueba pueden no traer estado.
        // Si existe un estado explícito, sólo "confirmado" representa dinero vigente.
        return !estado || estado === "confirmado";
    }

    function pagoVerificadoSistema(pago) {
        return Boolean(pago?.verificado_en || pago?.datos_origen?.verificacion_migrada === true ||
            pago?.datos_origen?.verificacion_abono === true);
    }

    function asociacionFinancieraInequivoca(pagoLibro, pagoSistema, coincidencias, destino) {
        const monedaLibro = String(pagoLibro?.moneda || '').trim().toUpperCase();
        const monedaSistema = String(pagoSistema?.moneda || '').trim().toUpperCase();
        const medioPagoLibro = medioLibroParaPagoExistente(pagoLibro,pagoSistema), medioPagoSistema = medioSistema(pagoSistema);
        return coincidencias?.length === 1 && coincidencias[0]?.id && coincidencias[0].id === pagoSistema?.id &&
            destino?.bloqueado !== true && destino?.reserva_id && pagoSistema.reserva_id === destino.reserva_id &&
            pagoTieneIdentificadorFuerte(pagoLibro) && pagoCoincide(pagoLibro, pagoSistema) &&
            Number.isSafeInteger(Number(pagoLibro.monto)) && Number(pagoLibro.monto) > 0 &&
            Number(pagoSistema.monto) === Number(pagoLibro.monto) &&
            Boolean(monedaLibro && monedaSistema && monedaLibro === monedaSistema) &&
            Boolean(medioPagoLibro && medioPagoSistema && medioPagoLibro === medioPagoSistema) &&
            S.normalizar(pagoSistema.estado) === 'confirmado' &&
            S.normalizar(pagoSistema.tipo_movimiento) === 'pago' && pagoVerificadoSistema(pagoSistema);
    }

    function pagoEfectivoLibroAplicable(pago, reserva, sistema) {
        return !pagoTieneIdentificadorFuerte(pago) && pago?.clasificacion_financiera !== "dudoso" &&
            medioLibro(pago) === "efectivo" && ["alojamiento", "servicio"].includes(pago.tipo_movimiento) &&
            pago.pago_recibido === true && pago.estado_pago === "registrado_en_libro" &&
            Number.isSafeInteger(Number(pago.monto)) && Number(pago.monto) > 0 &&
            String(pago.moneda || "CLP").toUpperCase() === "CLP" &&
            Number(pago.cabana) === Number(reserva.cabana) && Number(reserva.cabana) === Number(sistema.cabana) &&
            pago.fecha_bloque === reserva.fecha_checkin && reserva.fecha_checkin === sistema.fecha_checkin &&
            reserva.fecha_checkout === sistema.fecha_checkout;
    }

    function cargoAlojamientoCompatible(cargo, reserva, sistema) {
        if (cargo?.reserva_id !== sistema.reserva_id || cargo?.estadia_id !== sistema.id ||
            cargo?.tipo_cargo !== "alojamiento" || S.normalizar(cargo.estado) !== "activo" ||
            !(Number(cargo.monto_ajustado ?? cargo.monto) > 0)) return false;
        const concepto = S.normalizar(cargo.concepto);
        const fecha = S.fechaTexto(cargo.concepto);
        const fullDay = reserva.tipo_estadia === "full_day" || reserva.fecha_checkin === reserva.fecha_checkout;
        if (fullDay) return /\bfull\s*day\b/.test(concepto) && fecha === reserva.fecha_checkin;
        return !/\bfull\s*day\b/.test(concepto) && Boolean(fecha) &&
            fecha >= reserva.fecha_checkin && fecha < reserva.fecha_checkout;
    }

    function cargoServicioCompatible(cargo, servicio, pago, reserva, sistema) {
        if (!D?.conceptoCanon || cargo?.reserva_id !== sistema.reserva_id || cargo?.estadia_id !== sistema.id ||
            cargo?.servicio_id !== servicio?.id || cargo?.tipo_cargo !== "servicio" ||
            S.normalizar(cargo.estado) !== "activo" || servicio?.reserva_id !== sistema.reserva_id ||
            servicio?.estadia_id !== sistema.id || /cancelad|no.?show/.test(S.normalizar(servicio?.estado_servicio)) ||
            !(Number(cargo.monto_ajustado ?? cargo.monto) > 0) || !(Number(servicio?.total) > 0)) return false;
        const conceptoLibro = D.conceptoCanon(pago.concepto);
        const catalogo = servicio.catalogo_servicios || {};
        const conceptoSistema = D.conceptoCanon([cargo.concepto, catalogo.codigo, catalogo.nombre, catalogo.categoria]
            .filter(Boolean).join(" "));
        if (!conceptoLibro || conceptoLibro !== conceptoSistema) return false;
        const fechaLibro = pago.fecha_comprobante || pago.fecha_bloque || null;
        return !(fechaLibro && servicio.fecha_servicio && fechaLibro !== servicio.fecha_servicio) &&
            Number(reserva.cabana) === Number(sistema.cabana);
    }

    async function reconciliarEfectivosAplicados(resultados, pagos, servicios, cliente) {
        const movimientos = resultados.flatMap(resultado => resultado.pagosComparacion
            .filter(item => item.estado === "revisar" && resultado.estado === "asociada" &&
                pagoEfectivoLibroAplicable(item.pago, resultado.libro, resultado.sistema))
            .map(item => ({ item, resultado })));
        const moneda = pago => String(pago?.moneda || "CLP").trim().toUpperCase();
        const medioWebpay = pago => ["webpay_credito", "webpay_debito"].includes(
            typeof pago === "string" ? pago : medioSistema(pago));
        const identificadorFuerteSistema = pago => Boolean(normalizarId(codAutSistema(pago)) ||
            normalizarId(pago?.folio) && normalizarId(bovtarSistema(pago)));
        const pagoHistoricoLibroAplicable = (pago, resultado) => resultado.estado === "asociada" &&
            pagoTieneIdentificadorFuerte(pago) && pago?.tipo_movimiento === "alojamiento" &&
            pago?.pago_recibido === true && pago?.estado_pago === "registrado_en_libro" &&
            Number.isSafeInteger(Number(pago?.monto)) && Number(pago.monto) > 0 && Boolean(moneda(pago)) &&
            medioWebpay(medioLibro(pago));
        const mismoImporteReserva = (pago, movimiento) => pago?.id &&
            pago.reserva_id === movimiento.resultado.sistema.reserva_id &&
            Number(pago.monto) === Number(movimiento.item.pago.monto) &&
            moneda(pago) === moneda(movimiento.item.pago);
        const movimientosHistoricos = resultados.flatMap(resultado => resultado.pagosComparacion
            .filter(item => !["en_sistema", "diferente"].includes(item.estado) &&
                pagoHistoricoLibroAplicable(item.pago, resultado))
            .map(item => ({ item, resultado })))
            .filter(movimiento => pagos.some(pago => mismoImporteReserva(pago, movimiento)));
        // Si existe dinero del mismo importe en la reserva, una coincidencia histórica
        // que no pueda demostrarse nunca debe conservar la clasificación de pago nuevo.
        for (const movimiento of movimientosHistoricos) movimiento.item.estado = "revisar";

        const candidatosSistema = movimiento => pagos.filter(pago => pago?.id &&
            S.normalizar(pago.estado) === "confirmado" && pago.reserva_id === movimiento.resultado.sistema.reserva_id &&
            S.normalizar(pago.tipo_movimiento) === "pago" &&
            medioSistema(pago) === "efectivo" && Number(pago.monto) === Number(movimiento.item.pago.monto) &&
            moneda(pago) === moneda(movimiento.item.pago));
        const candidatosUnicos = movimientos.map(movimiento => ({
            ...movimiento,
            pagos: candidatosSistema(movimiento)
        })).filter(movimiento => movimiento.pagos.length === 1);
        const candidatosHistoricos = movimientosHistoricos.map(movimiento => ({
            ...movimiento,
            pagos: pagos.filter(pago => mismoImporteReserva(pago, movimiento) &&
                S.normalizar(pago.estado) === "confirmado" && S.normalizar(pago.tipo_movimiento) === "pago" &&
                pago.datos_origen?.verificacion_migrada === true && medioWebpay(pago) &&
                !identificadorFuerteSistema(pago))
        })).filter(movimiento => movimiento.pagos.length === 1);
        if (!candidatosUnicos.length && !candidatosHistoricos.length) return null;

        const candidatosLectura = [...candidatosUnicos, ...candidatosHistoricos];
        const reservaIds = [...new Set(candidatosLectura.map(x => x.resultado.sistema.reserva_id))];
        const pagoIds = [...new Set([
            ...candidatosLectura.map(x => x.pagos[0].id),
            ...pagos.filter(pago => reservaIds.includes(pago.reserva_id) && S.normalizar(pago.estado) === "confirmado")
                .map(pago => pago.id)
        ])];
        let cargos, aplicacionesPago, aplicacionesCargo;
        try {
            cargos = await paginas(() => cliente.from("vista_estado_cargos")
                .select("cargo_id,reserva_id,estadia_id,servicio_id,tipo_cargo,concepto,monto,monto_ajustado,aplicado_neto,saldo_cargo,estado,estado_pago")
                .in("reserva_id", reservaIds), "cargo_id");
            const cargoIdsLectura = cargos.filter(cargo => ["alojamiento", "servicio"].includes(cargo.tipo_cargo) && reservaIds.includes(cargo.reserva_id))
                .map(cargo => cargo.cargo_id).filter(Boolean);
            [aplicacionesPago, aplicacionesCargo] = await Promise.all([
                paginas(() => cliente.from("pago_aplicaciones")
                    .select("id,pago_id,cargo_id,monto_aplicado").in("pago_id", pagoIds)),
                cargoIdsLectura.length ? paginas(() => cliente.from("pago_aplicaciones")
                    .select("id,pago_id,cargo_id,monto_aplicado").in("cargo_id", cargoIdsLectura)) : []
            ]);
        } catch (err) {
            return { disponible: false, cargos: [], aplicaciones: [], error: `No fue posible leer las aplicaciones de efectivo: ${err?.message || err}` };
        }

        const cargosFinancieros = cargos.filter(cargo => ["alojamiento", "servicio"].includes(cargo.tipo_cargo) && reservaIds.includes(cargo.reserva_id));
        const serviciosPorId = new Map(servicios.map(servicio => [servicio.id, servicio]));
        const cargoIds = new Set(cargosFinancieros.map(cargo => cargo.cargo_id).filter(Boolean));
        const aplicaciones = [...new Map([...aplicacionesPago, ...aplicacionesCargo]
            .map(aplicacion => [aplicacion.id || `${aplicacion.pago_id}|${aplicacion.cargo_id}`, aplicacion])).values()];
        const propuestas = [];
        for (const movimiento of candidatosUnicos) {
            const pagoLibro = movimiento.item.pago;
            const pagoSistema = movimiento.pagos[0];
            const libroCompatibles = movimientos.filter(otro =>
                otro.resultado.sistema.reserva_id === movimiento.resultado.sistema.reserva_id &&
                Number(otro.item.pago.monto) === Number(pagoLibro.monto) &&
                moneda(otro.item.pago) === moneda(pagoLibro) && medioLibro(otro.item.pago) === "efectivo" &&
                otro.item.pago.tipo_movimiento === pagoLibro.tipo_movimiento &&
                (pagoLibro.tipo_movimiento !== "servicio" ||
                    D?.conceptoCanon(otro.item.pago.concepto) === D?.conceptoCanon(pagoLibro.concepto)) &&
                Number(otro.item.pago.cabana) === Number(pagoLibro.cabana) &&
                otro.item.pago.fecha_bloque === pagoLibro.fecha_bloque);
            if (libroCompatibles.length !== 1) continue;

            const aplicacionesDelPago = aplicaciones.filter(aplicacion => aplicacion.pago_id === pagoSistema.id);
            let cargo, exactas;
            if (pagoLibro.tipo_movimiento === "alojamiento") {
                const cargosCompatibles = cargosFinancieros.filter(candidato =>
                    cargoAlojamientoCompatible(candidato, movimiento.resultado.libro, movimiento.resultado.sistema));
                if (cargosCompatibles.length !== 1) continue;
                cargo = cargosCompatibles[0];
                exactas = aplicacionesDelPago.filter(aplicacion => aplicacion.cargo_id === cargo.cargo_id &&
                    Number(aplicacion.monto_aplicado) === Number(pagoLibro.monto));
            } else {
                exactas = aplicacionesDelPago.filter(aplicacion => {
                    const candidato = cargosFinancieros.find(cargoSistema => cargoSistema.cargo_id === aplicacion.cargo_id);
                    return Number(aplicacion.monto_aplicado) === Number(pagoLibro.monto) && candidato &&
                        cargoServicioCompatible(candidato, serviciosPorId.get(candidato.servicio_id), pagoLibro,
                            movimiento.resultado.libro, movimiento.resultado.sistema);
                });
                if (exactas.length === 1) cargo = cargosFinancieros.find(candidato => candidato.cargo_id === exactas[0].cargo_id);
            }
            if (exactas.length !== 1 || aplicacionesDelPago.length !== 1 || !cargoIds.has(exactas[0].cargo_id)) continue;
            propuestas.push({ ...movimiento, pagoSistema, cargo, aplicacion: exactas[0],
                tipoCoincidencia: pagoLibro.tipo_movimiento === "servicio" ? "servicio" : "alojamiento" });
        }

        const pagosRepetidos = new Set(propuestas.filter((x, i, a) => a.some((y, j) => j !== i && y.pagoSistema.id === x.pagoSistema.id))
            .map(x => x.pagoSistema.id));
        const aplicacionesRepetidas = new Set(propuestas.filter((x, i, a) => a.some((y, j) => j !== i && y.aplicacion.id === x.aplicacion.id))
            .map(x => x.aplicacion.id));
        for (const propuesta of propuestas) {
            if (pagosRepetidos.has(propuesta.pagoSistema.id) || aplicacionesRepetidas.has(propuesta.aplicacion.id)) continue;
            Object.assign(propuesta.item, {
                estado: "en_sistema",
                sistema: propuesta.pagoSistema,
                resolucionPago:{ estado:ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO,
                    pagoSistema:propuesta.pagoSistema, evidencia:'aplicacion_financiera_verificada', motivos:[], diferencias:[] },
                [propuesta.tipoCoincidencia === "servicio" ? "coincidencia_aplicacion_servicio" : "coincidencia_aplicacion_alojamiento"]: true,
                cargo_sistema: propuesta.cargo,
                aplicacion_sistema: propuesta.aplicacion,
                diferencias: []
            });
        }

        const cargoPorId = new Map(cargosFinancieros.map(cargo => [cargo.cargo_id, cargo]));
        const pagosConfirmadosReserva = reservaId => pagos.filter(pago => pago?.id && pago.reserva_id === reservaId &&
            S.normalizar(pago.estado) === "confirmado");
        for (const movimiento of candidatosHistoricos) {
            const pagoLibro = movimiento.item.pago;
            const pagoSistema = movimiento.pagos[0];
            const reservaId = movimiento.resultado.sistema.reserva_id;
            // El identificador del Libro no puede pertenecer a ningún otro pago global.
            if (pagos.some(pago => pago?.id !== pagoSistema.id && pagoSistemaVigente(pago) && pagoCoincide(pagoLibro, pago))) continue;

            const movimientosReserva = movimiento.resultado.pagosComparacion.filter(item =>
                item.pago?.tipo_movimiento === "alojamiento" && item.pago?.pago_recibido === true &&
                item.pago?.estado_pago === "registrado_en_libro" && Number.isSafeInteger(Number(item.pago?.monto)) &&
                Number(item.pago.monto) > 0 && Boolean(moneda(item.pago)));
            const fuertes = movimientosReserva.filter(item => item.sistema?.id && pagoTieneIdentificadorFuerte(item.pago) &&
                item.sistema.reserva_id === reservaId && pagoCoincide(item.pago, item.sistema));
            const idsFuertes = new Set(fuertes.map(item => item.sistema.id));
            const remanentesLibro = movimientosReserva.filter(item => !fuertes.includes(item));
            const confirmados = pagosConfirmadosReserva(reservaId);
            // Devoluciones, ajustes u otros movimientos impiden demostrar el saldo residual.
            if (confirmados.some(pago => S.normalizar(pago.tipo_movimiento) !== "pago")) continue;
            const remanentesSistema = confirmados.filter(pago => !idsFuertes.has(pago.id));
            if (remanentesLibro.length !== 1 || remanentesLibro[0] !== movimiento.item ||
                remanentesSistema.length !== 1 || remanentesSistema[0].id !== pagoSistema.id) continue;

            const aplicacionesDelPago = aplicaciones.filter(aplicacion => aplicacion.pago_id === pagoSistema.id);
            if (!aplicacionesDelPago.length || aplicacionesDelPago.some(aplicacion => {
                const cargo = cargoPorId.get(aplicacion.cargo_id);
                return !(Number(aplicacion.monto_aplicado) > 0) || !cargo || cargo.reserva_id !== reservaId ||
                    cargo.tipo_cargo !== "alojamiento" || S.normalizar(cargo.estado) !== "activo";
            }) || aplicacionesDelPago.reduce((suma, aplicacion) => suma + Number(aplicacion.monto_aplicado), 0) !==
                Number(pagoSistema.monto)) continue;

            const alojamiento = cargosFinancieros.filter(cargo => cargo.reserva_id === reservaId &&
                cargo.tipo_cargo === "alojamiento" && S.normalizar(cargo.estado) === "activo");
            const totalAlojamiento = alojamiento.reduce((suma, cargo) => suma + Number(cargo.monto_ajustado ?? cargo.monto), 0);
            const aplicadoAlojamiento = alojamiento.reduce((suma, cargo) => suma + Number(cargo.aplicado_neto), 0);
            const saldoAlojamiento = alojamiento.reduce((suma, cargo) => suma + Number(cargo.saldo_cargo), 0);
            const idsAlojamiento = new Set(alojamiento.map(cargo => cargo.cargo_id));
            const idsConfirmados = new Set(confirmados.map(pago => pago.id));
            const aplicacionesConfirmadas = aplicaciones.filter(aplicacion => idsConfirmados.has(aplicacion.pago_id));
            const aplicacionesContables = aplicaciones.filter(aplicacion => idsConfirmados.has(aplicacion.pago_id) &&
                idsAlojamiento.has(aplicacion.cargo_id));
            if (!(totalAlojamiento > 0) || aplicadoAlojamiento !== totalAlojamiento || saldoAlojamiento !== 0 ||
                confirmados.reduce((suma, pago) => suma + Number(pago.monto), 0) !== totalAlojamiento ||
                aplicacionesConfirmadas.some(aplicacion => {
                    const cargo = cargoPorId.get(aplicacion.cargo_id);
                    return !cargo || cargo.reserva_id !== reservaId || cargo.tipo_cargo !== "alojamiento" ||
                        S.normalizar(cargo.estado) !== "activo";
                }) || confirmados.some(pago => aplicacionesConfirmadas
                    .filter(aplicacion => aplicacion.pago_id === pago.id)
                    .reduce((suma, aplicacion) => suma + Number(aplicacion.monto_aplicado), 0) !== Number(pago.monto)) ||
                aplicacionesContables.reduce((suma, aplicacion) => suma + Number(aplicacion.monto_aplicado), 0) !==
                    totalAlojamiento) continue;

            const diferencias = ["Coincidencia histórica migrada."];
            if (medioLibro(pagoLibro) !== medioSistema(pagoSistema)) diferencias.push("medio de pago diferente");
            if (!mismaFechaCalendario(pagoLibro.fecha_comprobante, pagoSistema.fecha_pago))
                diferencias.push("fecha de pago diferente");
            diferencias.push("identificador fuerte del Libro no conservado en Proyecto H");
            Object.assign(movimiento.item, {
                estado: "en_sistema",
                sistema: pagoSistema,
                resolucionPago:{ estado:ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO,
                    pagoSistema, evidencia:'residual_historico_verificado', motivos:[], diferencias:[] },
                coincidencia_historica_migrada: true,
                diferencias
            });
        }
        return { disponible: true, cargos: cargosFinancieros, aplicaciones,
            reserva_ids:reservaIds,pago_ids:pagoIds,aplicaciones_por_pago:aplicacionesPago };
    }

    function rolComponenteDistribuido(pago) {
        const rol = S.normalizar(pago?.rol_comprobante).replace(/\s+/g, '_');
        const tipo = S.normalizar(pago?.tipo_movimiento).replace(/\s+/g, '_');
        const detalle = S.normalizar(`${pago?.concepto || ''} ${pago?.texto_original || ''}`);
        if (rol === 'penalidad_10' || tipo === 'penalidad' || /\bpenalidad\b/.test(detalle)) return 'penalidad';
        if (tipo === 'alojamiento') return 'alojamiento';
        if (tipo === 'servicio' || /^early\s*(check\s*)?in$/i.test(String(pago?.concepto || '').trim())) return 'servicio';
        if (tipo === 'otro' && S.normalizar(pago?.concepto)) return 'otro';
        return '';
    }

    function componenteLibroDistribuidoElegible(item) {
        const p = item?.p, rol = rolComponenteDistribuido(p);
        if (!item?.result?.sistema?.reserva_id || !item.result.sistema.id || !rol ||
            !pagoTieneIdentificadorFuerte(p) || !Number.isSafeInteger(Number(p?.monto)) || Number(p.monto) <= 0 ||
            String(p.moneda || 'CLP').trim().toUpperCase() !== 'CLP' || !p.fecha_comprobante || !medioLibro(p)) return false;
        if (rol === 'penalidad') return true;
        return p.pago_recibido === true && p.estado_pago === 'registrado_en_libro';
    }

    function firmaComponenteDistribuido(item, componente = null, distribucion = null) {
        const p = componente || item.p, sistema = item?.result?.sistema;
        const cabana = Number(componente?.cabana ?? item?.p?.cabana ?? item?.result?.libro?.cabana ?? sistema?.cabana) || null;
        const reservaId = componente?.reserva_id || sistema?.reserva_id || '';
        const estadiaId = componente?.estadia_id || sistema?.id || '';
        const grupoId = componente?.grupo_reserva_id || distribucion?.grupo_reserva_id || sistema?.grupo_reserva_id || '';
        const rol = rolComponenteDistribuido(p);
        return JSON.stringify([
            rol, rol === 'otro' ? S.normalizar(p.concepto) : '', cabana, Number(p?.monto) || null,
            String(reservaId), String(estadiaId), String(grupoId),
            String(p?.fecha_comprobante || '').slice(0, 10),
            medioLibro(p) || medioSistema(p) || '', String(p?.moneda || 'CLP').trim().toUpperCase()
        ]);
    }

    // La identidad persistida por una incorporación anterior es evidencia primaria.
    // Sólo se consume cuando el comprobante confirmado y cada movimiento actual
    // forman una correspondencia exacta 1 ↔ 1 con un componente persistido.
    // El Libro puede haber retirado después una fuente ya incorporada; esa ausencia
    // no invalida los otros componentes que aún conserva y describe exactamente.
    // Las aplicaciones contables no participan: distribuyen saldo por cargos, no
    // representan necesariamente los componentes originales del Libro.
    function pagosDistribuidosPersistidosExistentes(resultados, pagos) {
        const asignadas = new Map(), movimientos = [], vistos = new Set();
        for (const result of resultados || []) {
            if (result.estado !== 'asociada' || !result.sistema?.reserva_id || !result.sistema?.id) continue;
            for (const p of [...(result.libro.pagos || []), ...(result.libro.pagos_sin_asociacion || [])]) {
                if (vistos.has(p)) continue;
                vistos.add(p);
                const item = { p, result };
                if (componenteLibroDistribuidoElegible(item)) movimientos.push(item);
            }
        }
        for (const pagoSistema of pagos || []) {
            const distribucion = pagoSistema?.datos_origen?.distribucion_manual;
            const componentes = Array.isArray(distribucion?.componentes) ? distribucion.componentes : [];
            if (!pagoSistema?.id || S.normalizar(pagoSistema.estado) !== 'confirmado' ||
                S.normalizar(pagoSistema.tipo_movimiento || 'pago') !== 'pago' || !componentes.length ||
                !distribucion?.reserva_id_ancla || pagoSistema.reserva_id !== distribucion.reserva_id_ancla) continue;
            const totalComponentes = componentes.reduce((total, parte) => total + Number(parte?.monto || 0), 0);
            const totalGuardado = Number(distribucion.total) || totalComponentes;
            if (!Number.isSafeInteger(totalComponentes) || totalComponentes <= 0 || totalComponentes !== totalGuardado ||
                Number(pagoSistema.monto) !== totalGuardado || String(pagoSistema.moneda || 'CLP').trim().toUpperCase() !== 'CLP') continue;
            const grupoDistribucion = String(distribucion.grupo_reserva_id || '');
            const ancla = (resultados || []).find(result => result.estado === 'asociada' &&
                result.sistema?.reserva_id === pagoSistema.reserva_id);
            if ((!ancla && !grupoDistribucion) || (ancla && grupoDistribucion &&
                String(ancla.sistema.grupo_reserva_id || '') !== grupoDistribucion)) continue;

            const partesCompletas = componentes.every(parte => parte?.reserva_id && parte?.estadia_id &&
                Number(parte?.cabana) > 0 && Number.isSafeInteger(Number(parte?.monto)) && Number(parte.monto) > 0 &&
                parte?.fecha_comprobante && (medioLibro(parte) || medioSistema(parte)) && rolComponenteDistribuido(parte) &&
                pagoTieneIdentificadorFuerte(parte) && pagoCoincide(parte, pagoSistema));
            if (!partesCompletas) continue;

            const relacionados = movimientos.filter(item => pagoCoincide(item.p, pagoSistema));
            if (!relacionados.length || relacionados.length > componentes.length || relacionados.some(item => {
                const candidatos = (pagos || []).filter(otro => otro?.id && pagoCoincide(item.p, otro));
                return candidatos.length !== 1 || candidatos[0].id !== pagoSistema.id ||
                    medioLibro(item.p) !== medioSistema(pagoSistema) ||
                    !mismaFechaCalendario(item.p.fecha_comprobante, pagoSistema.fecha_pago);
            })) continue;

            // Las incorporaciones nuevas guardan una huella de cada fuente. Si
            // todas están presentes, ésta es la identidad primaria y no depende
            // del id generado por una versión concreta del parser.
            if (componentes.every(parte => parte?.source_fingerprint)) {
                const paresHuella = [], usados = new Set();
                for (const componente of componentes) {
                    const result = (resultados || []).find(item => item.estado === 'asociada' &&
                        item.sistema?.reserva_id === componente.reserva_id && String(item.sistema?.id) === String(componente.estadia_id));
                    const candidatos = relacionados.filter(item => !usados.has(item.p) && item.result === result &&
                        huellaFuentePago(item.p,{ cabana:item.result?.libro?.cabana }) === componente.source_fingerprint &&
                        (rolComponenteDistribuido(componente) !== 'otro' || S.normalizar(item.p.concepto) === S.normalizar(componente.concepto)));
                    if (!result || candidatos.length !== 1) { paresHuella.length = 0; break; }
                    usados.add(candidatos[0].p); paresHuella.push(candidatos[0]);
                }
                if (paresHuella.length === componentes.length && !paresHuella.some(item=>asignadas.has(item.p))) {
                    paresHuella.forEach(item=>asignadas.set(item.p,pagoSistema));
                    continue;
                }
            }

            const actualesPorFirma = new Map(), guardadosPorFirma = new Map();
            for (const item of relacionados) {
                const firma = firmaComponenteDistribuido(item);
                if (!actualesPorFirma.has(firma)) actualesPorFirma.set(firma, []);
                actualesPorFirma.get(firma).push(item);
            }
            for (const componente of componentes) {
                if (String(componente.grupo_reserva_id || grupoDistribucion) !== grupoDistribucion ||
                    medioSistema(componente) !== medioSistema(pagoSistema) ||
                    !mismaFechaCalendario(componente.fecha_comprobante, pagoSistema.fecha_pago)) {
                    guardadosPorFirma.clear();
                    break;
                }
                const firma = firmaComponenteDistribuido({ p:componente, result:null }, componente, distribucion);
                if (!guardadosPorFirma.has(firma)) guardadosPorFirma.set(firma, []);
                guardadosPorFirma.get(firma).push(componente);
            }
            if (!guardadosPorFirma.size || !actualesPorFirma.size) continue;
            const pares = [];
            let correspondenciaExacta = true;
            for (const [firma, actuales] of actualesPorFirma) {
                const partes = guardadosPorFirma.get(firma);
                if (!partes || actuales.length !== partes.length) { correspondenciaExacta = false; break; }
                actuales.forEach(item => pares.push(item));
            }
            if (!correspondenciaExacta || pares.length !== relacionados.length || pares.some(item => asignadas.has(item.p))) continue;
            pares.forEach(item => asignadas.set(item.p, pagoSistema));
        }
        return asignadas;
    }

    function pagosDebilesExistentes(resultados, pagos) {
        const grupos = new Map();
        const asignadas = new Map();
        const consumidos = new Set();
        const moneda = p => String(p.moneda || 'CLP').trim().toUpperCase();
        const texto = v => S.normalizar(v).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
        const origenExacto = (item, existente) => {
            const origen=existente.datos_origen?.origen_libro || existente.datos_origen?.origen;
            return Boolean(origen?.hoja && origen?.celda && item.p.origen?.hoja && item.p.origen?.celda && source(origen)===source(item.p.origen));
        };
        const referenciaExacta = (item, existente) => {
            const textoCompleto=texto(item.p.texto_original), segmentos=(typeof S.separarCampos === 'function'
                ? S.separarCampos(item.p.texto_original)
                : String(item.p.texto_original || '').split(/\s*\/+\s*|\r?\n/)).map(texto).filter(Boolean);
            const titular=texto(item.titular), monto=String(Number(item.p.monto));
            const referenciaEspecifica = valor => {
                if (!valor || valor.length<12 || valor===titular) return false;
                // Conserva la igualdad completa aceptada antes de segmentar glosas.
                if (valor===textoCompleto) return true;
                const tokens=valor.split(' ');
                const codigo=tokens.some(t=>/^\d{6,}$/.test(t) && String(Number(t))!==monto);
                const medio=/\b(?:transferencia|transf|debito|credito|webpay|efectivo)\b/.test(valor);
                return segmentos.includes(valor) && codigo && medio;
            };
            return [existente.referencia_externa,existente.observaciones].map(texto)
                .some(referenciaEspecifica);
        };
        const evidenciaDescriptiva = (item, existente) => {
            const p=item.p;
            if (origenExacto(item,existente) || referenciaExacta(item,existente)) return true;
            const libro=texto(p.texto_original), nombre=new Set(texto(item.titular).split(' '));
            return [existente.referencia_externa, existente.observaciones].some(v => {
                const glosa=texto(v);
                if (glosa.length<12 || !libro || !(` ${libro} `.includes(` ${glosa} `) || ` ${glosa} `.includes(` ${libro} `))) return false;
                const comun=glosa.length<libro.length?glosa:libro;
                // Un código bancario específico o texto descriptivo; nombre y monto no bastan.
                const monto=String(Number(p.monto));
                const codigo=comun.split(' ').some(t=>/^\d{6,}$/.test(t) && String(Number(t))!==monto);
                const palabras=new Set(comun.split(' ').filter(t=>t.length>=4 && !/\d/.test(t) && !nombre.has(t) &&
                    !/^(transferencia|transf|pago|abono|reserva|pesos|monto|pendiente|manager|bove|noche|noches)$/.test(t)));
                return codigo || palabras.size>=3;
            });
        };
        const identificadorFuerteSistema = p => Boolean(normalizarId(codAutSistema(p)) ||
            normalizarId(p?.folio) && normalizarId(bovtarSistema(p)));
        const titularVarianteCompatible = (a,b) => [a,b].every(v=>new Set(texto(v).match(/\p{L}{2,}/gu)).size>=2) &&
            Boolean(S.varianteTitular(a,b));
        const fuertesUsados = new Set(resultados.flatMap(r => (r.libro.pagos || []).filter(pagoTieneIdentificadorFuerte)
            .flatMap(p => pagos.filter(x=>pagoCoincide(p,x)).map(x=>x.id))));
        const items=[];
        const itemsFuertes=[];
        const movimientosLibroVistos=new Set();
        const agregarItem=(p,result)=>{
            if (movimientosLibroVistos.has(p) || !Number.isSafeInteger(Number(p.monto)) || Number(p.monto)<=0) return;
            movimientosLibroVistos.add(p);
            const item={p,reservaId:result.sistema.reserva_id,titular:result.libro.titular};
            (pagoTieneIdentificadorFuerte(p) ? itemsFuertes : items).push(item);
        };
        for (const result of resultados) {
            if (result.estado !== 'asociada') continue;
            for (const p of result.libro.pagos || []) agregarItem(p,result);

            // El parser puede dejar el movimiento fuera de `pagos` cuando el
            // titular financiero es una variante abreviada. Para un abono ya
            // verificado se recupera sólo si CAB, bloque, titular y reserva son
            // inequívocos; el emparejamiento financiero 1 ↔ 1 se valida abajo.
            const bloqueUnico=resultados.filter(otro=>otro.estado==='asociada' &&
                Number(otro.libro.cabana)===Number(result.libro.cabana) &&
                otro.libro.fecha_checkin===result.libro.fecha_checkin).length===1;
            if (!bloqueUnico || result.libro.advertencias?.length) continue;
            for (const p of result.libro.pagos_sin_asociacion || []) {
                const advertenciaCab=(p.advertencias || []).some(a=>/indica\s+CAB|mientras.+CAB/i.test(String(a)));
                if (!pagoTieneIdentificadorFuerte(p) || advertenciaCab ||
                    p.tipo_movimiento!=='alojamiento' || p.pago_recibido!==true ||
                    p.estado_pago!=='registrado_en_libro' || !p.fecha_comprobante || !medioLibro(p) ||
                    p.fecha_bloque!==result.libro.fecha_checkin || Number(p.cabana)!==Number(result.libro.cabana) ||
                    !titularVarianteCompatible(result.libro.titular,p.titular)) continue;
                agregarItem(p,result);
            }
        }
        const firmaFinancieraIgual = (a,b) => a.reservaId===b.reservaId && moneda(a.p)===moneda(b.p) &&
            Number(a.p.monto)===Number(b.p.monto) && medioLibro(a.p)===medioLibro(b.p) &&
            mismaFechaCalendario(a.p.fecha_comprobante,b.p.fecha_comprobante);
        const compatibles = item => pagos.filter(p => p.id && !fuertesUsados.has(p.id) && !consumidos.has(p.id) &&
            p.reserva_id===item.reservaId && moneda(p)===moneda(item.p) && Number(p.monto)===Number(item.p.monto) &&
            medioSistema(p)===medioLibro(item.p));
        // Un abono ya verificado en Proyecto H puede ser anterior a la captura
        // de CodAut/Folio. Se reconoce únicamente con una correspondencia 1 ↔ 1
        // exacta de reserva, monto, moneda, medio y fecha. Si el identificador
        // aparece en otro pago o existe cualquier ambigüedad, conserva revisión.
        for (const item of itemsFuertes.filter(x => x.p.tipo_movimiento==='alojamiento' &&
            x.p.pago_recibido===true && x.p.estado_pago==='registrado_en_libro' && x.p.fecha_comprobante && medioLibro(x.p))) {
            if (pagos.some(p=>pagoCoincide(item.p,p))) continue;
            const candidatos=compatibles(item).filter(p=>
                !identificadorFuerteSistema(p) && pagoVerificadoSistema(p) &&
                S.normalizar(p.estado)==='confirmado' && S.normalizar(p.tipo_movimiento)==='pago' &&
                (!S.normalizar(p.etapa_operativa) || S.normalizar(p.etapa_operativa)==='abono') &&
                mismaFechaCalendario(p.fecha_pago,item.p.fecha_comprobante));
            if (candidatos.length!==1) continue;
            const libroCompatibles=[...items,...itemsFuertes].filter(otro=>firmaFinancieraIgual(otro,item));
            if (libroCompatibles.length!==1) continue;
            asignadas.set(item.p,candidatos[0]);
            consumidos.add(candidatos[0].id);
        }

        // Evidencia exacta conservada por Haku: misma reserva, monto y medio,
        // más origen XLSX o glosa completa. La fecha puede haber sido corregida.
        for (const item of items) {
            const exactos=compatibles(item).filter(p=>origenExacto(item,p) || referenciaExacta(item,p));
            if (exactos.length!==1) continue;
            const existente=exactos[0];
            const libroCompatible=items.filter(otro=>!asignadas.has(otro.p) && otro.reservaId===item.reservaId &&
                moneda(otro.p)===moneda(item.p) && Number(otro.p.monto)===Number(item.p.monto) &&
                medioLibro(otro.p)===medioLibro(item.p) && (origenExacto(otro,existente) || referenciaExacta(otro,existente)));
            if (libroCompatible.length!==1) continue;
            asignadas.set(item.p,existente);
            consumidos.add(existente.id);
        }

        // Una transferencia migrada puede haber conservado la fecha de registro
        // en vez de la fecha del comprobante. Sólo se admite sin comparar fechas
        // cuando queda una correspondencia financiera única en ambos sentidos.
        for (const item of items.filter(x=>!asignadas.has(x.p) && medioLibro(x.p)==='transferencia' &&
            x.p.tipo_movimiento==='alojamiento' && x.p.pago_recibido===true &&
            x.p.estado_pago==='registrado_en_libro' && x.p.fecha_comprobante)) {
            const candidatos=compatibles(item);
            if (candidatos.length!==1) continue;
            const existente=candidatos[0];
            if (S.normalizar(existente.estado)!=='confirmado' || existente.datos_origen?.verificacion_migrada!==true ||
                identificadorFuerteSistema(existente) || !existente.fecha_pago) continue;
            const libroCompatible=items.filter(otro=>!asignadas.has(otro.p) && otro.reservaId===item.reservaId &&
                medioLibro(otro.p)==='transferencia' && otro.p.tipo_movimiento==='alojamiento' &&
                moneda(otro.p)===moneda(item.p) && Number(otro.p.monto)===Number(item.p.monto));
            if (libroCompatible.length!==1) continue;
            asignadas.set(item.p,existente);
            consumidos.add(existente.id);
        }

        // Transferencias históricas sin identidad persistida: sólo una
        // correspondencia 1 ↔ 1 con reserva+monto+medio+fecha completos.
        for (const item of items.filter(x=>!asignadas.has(x.p) && medioLibro(x.p)==='transferencia' && x.p.fecha_comprobante)) {
            const key=[item.reservaId,Number(item.p.monto),String(item.p.fecha_comprobante).slice(0,10),moneda(item.p)].join('|');
            if (!grupos.has(key)) grupos.set(key,[]);
            grupos.get(key).push(item);
        }
        for (const [key, libro] of grupos) {
            const [reservaId, monto, fecha, divisa] = key.split('|');
            const sistema = pagos.filter(p => p.id && !fuertesUsados.has(p.id) && !consumidos.has(p.id) && p.reserva_id === reservaId && moneda(p)===divisa && Number(p.monto) === Number(monto) &&
                medioSistema(p) === 'transferencia' && mismaFechaCalendario(p.fecha_pago,fecha));
            const usados = new Set();
            for (const item of libro) {
                const exactos = sistema.filter(p => evidenciaDescriptiva(item,p));
                if (exactos.length === 1 && libro.filter(x=>evidenciaDescriptiva(x,exactos[0])).length===1) {
                    usados.add(exactos[0].id);
                    consumidos.add(exactos[0].id);
                    asignadas.set(item.p, exactos[0]);
                }
            }
            const restantesLibro = libro.filter(item => !asignadas.has(item.p));
            const restantesSistema = sistema.filter(p => !usados.has(p.id));
            // Compatibilidad histórica: algunos pagos antiguos no conservaron
            // identidad textual. Sólo un remanente 1 ↔ 1, nunca emparejar por orden.
            if (restantesLibro.length === 1 && restantesSistema.length === 1) {
                asignadas.set(restantesLibro[0].p, restantesSistema[0]);
                consumidos.add(restantesSistema[0].id);
            }
        }

        // Un titular financiero abreviado no modifica la asociación semántica.
        // Sólo rescata la transferencia histórica si bloque, nombres y firma
        // financiera dejan una única correspondencia posible en ambos lados.
        for (const result of resultados.filter(x=>x.estado==='asociada' && !x.libro.advertencias?.length)) {
            const r=result.libro;
            const reservasBloque=resultados.filter(x=>Number(x.libro.cabana)===Number(r.cabana) &&
                x.libro.fecha_checkin===r.fecha_checkin);
            if (reservasBloque.length!==1) continue;
            for (const p of r.pagos_sin_asociacion || []) {
                if (pagoTieneIdentificadorFuerte(p) || p.advertencias?.length || medioLibro(p)!=='transferencia' ||
                    p.tipo_movimiento!=='alojamiento' || p.pago_recibido!==true || p.estado_pago!=='registrado_en_libro' ||
                    !p.fecha_comprobante || p.fecha_bloque!==r.fecha_checkin || Number(p.cabana)!==Number(r.cabana) ||
                    !titularVarianteCompatible(r.titular,p.titular)) continue;
                const movimientosCompatibles=(r.pagos_sin_asociacion || []).filter(otro=>
                    !pagoTieneIdentificadorFuerte(otro) && medioLibro(otro)==='transferencia' &&
                    otro.tipo_movimiento==='alojamiento' && otro.pago_recibido===true &&
                    otro.estado_pago==='registrado_en_libro' && otro.fecha_bloque===r.fecha_checkin &&
                    Number(otro.cabana)===Number(r.cabana) && moneda(otro)===moneda(p) &&
                    Number(otro.monto)===Number(p.monto));
                if (movimientosCompatibles.length!==1) continue;
                const candidatos=pagos.filter(x=>x.id && !fuertesUsados.has(x.id) && !consumidos.has(x.id) &&
                    x.reserva_id===result.sistema.reserva_id && moneda(x)===moneda(p) &&
                    Number(x.monto)===Number(p.monto) && medioSistema(x)==='transferencia');
                if (candidatos.length!==1) continue;
                const existente=candidatos[0];
                if (S.normalizar(existente.estado)!=='confirmado' || existente.datos_origen?.verificacion_migrada!==true ||
                    identificadorFuerteSistema(existente) || !existente.fecha_pago) continue;
                asignadas.set(p,existente);
                consumidos.add(existente.id);
            }
        }

        // En grupos multicabaña, un movimiento puede conservar como titular a
        // quien hizo la transferencia y quedar fuera de la asociación semántica.
        // Sólo se recupera si el grupo y cada reserva hija ya están asociados,
        // y CAB + fechas + firma financiera dejan una correspondencia 1 ↔ 1.
        const gruposMulticabana=new Map();
        for (const result of resultados.filter(x=>x.estado==='asociada' && x.sistema?.grupo_reserva_id)) {
            const id=result.sistema.grupo_reserva_id;
            if (!gruposMulticabana.has(id)) gruposMulticabana.set(id,[]);
            gruposMulticabana.get(id).push(result);
        }
        const movimientoGrupoElegible = (p,r) => !pagoTieneIdentificadorFuerte(p) &&
            !p.advertencias?.length && medioLibro(p)==='transferencia' &&
            p.tipo_movimiento==='alojamiento' && p.pago_recibido===true &&
            p.estado_pago==='registrado_en_libro' && Boolean(p.fecha_comprobante) &&
            p.fecha_bloque===r.fecha_checkin && Number(p.cabana)===Number(r.cabana) &&
            Number.isSafeInteger(Number(p.monto)) && Number(p.monto)>0;
        for (const miembros of gruposMulticabana.values()) {
            if (miembros.length<2) continue;
            const reservasHijas=new Set(miembros.map(x=>x.sistema.reserva_id));
            const cabanas=new Set(miembros.map(x=>Number(x.libro.cabana)));
            const periodos=new Set(miembros.map(x=>`${x.libro.fecha_checkin}|${x.libro.fecha_checkout}`));
            const grupoSeguro=reservasHijas.size===miembros.length && cabanas.size===miembros.length &&
                periodos.size===1 && miembros.every(x=>x.sistema.reserva_id &&
                    x.sistema.grupo_reserva_id===miembros[0].sistema.grupo_reserva_id &&
                    Number(x.sistema.cabana)===Number(x.libro.cabana) &&
                    x.sistema.fecha_checkin===x.libro.fecha_checkin &&
                    x.sistema.fecha_checkout===x.libro.fecha_checkout);
            if (!grupoSeguro) continue;
            for (const result of miembros) {
                const r=result.libro;
                const movimientos=[...(r.pagos || []),...(r.pagos_sin_asociacion || [])]
                    .filter(p=>movimientoGrupoElegible(p,r));
                const firmas=new Map();
                for (const p of movimientos) {
                    const firma=[Number(p.monto),moneda(p),medioLibro(p),String(p.fecha_comprobante).slice(0,10)].join('|');
                    if (!firmas.has(firma)) firmas.set(firma,[]);
                    firmas.get(firma).push(p);
                }
                for (const [firma,movimientosLibro] of firmas) {
                    // Dos movimientos equivalentes para la misma hija son
                    // ambiguos incluso si una pasada anterior había asociado uno.
                    if (movimientosLibro.length!==1) {
                        for (const p of movimientosLibro) {
                            const previa=asignadas.get(p);
                            if (previa?.id) consumidos.delete(previa.id);
                            asignadas.delete(p);
                        }
                        continue;
                    }
                    const p=movimientosLibro[0], previa=asignadas.get(p);
                    const [monto,divisa,medio,fecha]=firma.split('|');
                    const candidatosFinancieros=pagos.filter(x=>x.id && x.reserva_id===result.sistema.reserva_id &&
                        S.normalizar(x.estado)==='confirmado' &&
                        moneda(x)===divisa && Number(x.monto)===Number(monto) && medioSistema(x)===medio &&
                        mismaFechaCalendario(x.fecha_pago,fecha));
                    const candidatos=candidatosFinancieros.filter(x=>!identificadorFuerteSistema(x) && !fuertesUsados.has(x.id));
                    if (candidatosFinancieros.length!==1 || candidatos.length!==1 ||
                        consumidos.has(candidatos[0].id) && previa?.id!==candidatos[0].id) {
                        if (previa?.id) consumidos.delete(previa.id);
                        asignadas.delete(p);
                        continue;
                    }
                    if (previa?.id && previa.id!==candidatos[0].id) consumidos.delete(previa.id);
                    asignadas.set(p,candidatos[0]);
                    consumidos.add(candidatos[0].id);
                }
            }
        }
        return asignadas;
    }

    const ESTADOS_RESOLUCION_PAGO = Object.freeze({
        EXISTENTE_SEGURO:'EXISTENTE_SEGURO',
        NUEVO_SEGURO:'NUEVO_SEGURO',
        AMBIGUO:'AMBIGUO',
        CONFLICTO:'CONFLICTO'
    });
    const APROBACION_MANUAL_PAGO = 'Requiere aprobación manual de la asociación y el pago.';
    const FALTA_FECHA_COMPROBANTE = 'Falta la fecha del comprobante; no se usa la fecha del bloque como fecha de pago.';
    const WEBPAY_ABONO_INCOMPLETO = 'Comprueba la fecha de abono, el tipo de tarjeta y el código de autorización de WebPay.';
    const AIRBNB_LIQUIDACION_PENDIENTE = 'Confirma la recepción, la fecha y el monto liquidado por Airbnb.';
    const TRANSFERENCIA_NO_HABILITADA = 'La transferencia está identificada. Proyecto H aún no habilita guardarla desde esta comparación.';
    const PAGO_BLOQUE_VERIFICADO = 'bloque_alojamiento_verificado';
    const PAGO_BLOQUE_REVISION = 'bloque_alojamiento_revision';

    function abonoWebpaySinEvidencia(pago) {
        if (!pago.webpay_por_confirmar) return false;
        const fecha = pago.fecha_comprobante || '';
        return !medioLibro(pago)?.startsWith('webpay_') || !normalizarId(pago.codigo_autorizacion) ||
            !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || S.iso(...fecha.split('-')) !== fecha ||
            pago.clasificacion_financiera !== 'pago_real' || pago.pago_recibido !== true ||
            pago.estado_pago !== 'registrado_en_libro' || Boolean(pago.advertencias?.length || pago.conflicto_distribucion);
    }

    function huellaFuentePago(pago, destino = {}) {
        const referencia = pagoTieneIdentificadorFuerte(pago) ? '' :
            textoFinancieroCanon(pago?.referencia_externa || pago?.texto_original);
        return [
            'haku-pago-v1', rolComponenteDistribuido(pago) || S.normalizar(pago?.tipo_movimiento),
            Number(pago?.cabana || destino.cabana) || '', String(pago?.fecha_comprobante || '').slice(0,10),
            Number(pago?.monto) || '', String(pago?.moneda || 'CLP').trim().toUpperCase(),
            medioLibro(pago) || medioSistema(pago) || '', normalizarId(pago?.folio),
            normalizarId(pago?.codigo_autorizacion), normalizarId(pago?.bovtar),
            referencia
        ].join('|');
    }

    function datosOrigenPago(pago, destino = {}, extra = {}) {
        const referencia = textoFinancieroCanon(pago?.referencia_externa || pago?.texto_original);
        const medioManual = pagosEfectivosMedio.get(pago)?.decision;
        const bancaria = S.evidenciaTransferencia?.(pago);
        return {
            ...extra,
            ...(bancaria?.glosa_original ? {pagador:bancaria.pagador,evidencia_transferencia:{version:2,operacion_bancaria:bancaria.operacion_bancaria,
                glosa_original:bancaria.glosa_original,numero_remitente:bancaria.numero_remitente,
                fecha_recepcion:bancaria.fecha_recepcion}} : {}),
            ...(medioManual ? {medio_pago_manual_v1:structuredClone(medioManual.auditoria)} : {}),
            ...(pago?.ajuste_fecha_comprobante ? {ajuste_fecha_comprobante:pago.ajuste_fecha_comprobante} : {}),
            source_fingerprint:huellaFuentePago(pago,destino),
            source_kind:'libro_reserva',
            cabana:Number(pago?.cabana || destino.cabana) || null,
            reserva_id:destino.reserva_id || null,
            grupo_reserva_id:destino.grupo_reserva_id || null,
            fecha:pago?.fecha_comprobante || null,
            monto:Number(pago?.monto) || null,
            moneda:String(pago?.moneda || 'CLP').trim().toUpperCase(),
            medio:medioLibro(pago) || medioSistema(pago) || null,
            folio_normalizado:normalizarId(pago?.folio) || null,
            autorizacion_normalizada:normalizarId(pago?.codigo_autorizacion) || null,
            bovtar_normalizado:normalizarId(pago?.bovtar) || null,
            referencia_normalizada:referencia || null,
            tipo_movimiento:pago?.tipo_movimiento || null,
            bovtar:pago?.bovtar || null,
            fecha_bloque:pago?.fecha_bloque || null,
            origen:pago?.origen || null,
            origen_libro:pago?.origen || null
        };
    }

    function referenciaPagoCompatible(pagoLibro, pagoSistema) {
        const original = pagoLibro?.texto_original;
        const libro = textoFinancieroCanon(original);
        if (!libro) return false;
        const segmentos = (typeof S.separarCampos === 'function' ? S.separarCampos(original) :
            String(original || '').split(/\s*\/+\s*|\r?\n/)).map(textoFinancieroCanon).filter(Boolean);
        const monto = String(Number(pagoLibro?.monto));
        return [pagoSistema?.referencia_externa,pagoSistema?.observaciones].map(textoFinancieroCanon).some(ref => {
            if (!ref || ref.length < 12) return false;
            if (ref === libro) return true;
            const tokens = ref.split(' ');
            const codigo = tokens.some(token => /^\d{6,}$/.test(token) && String(Number(token)) !== monto);
            const medio = /\b(?:transf|debito|credito|webpay|efectivo)\b/.test(ref);
            return segmentos.includes(ref) && codigo && medio;
        });
    }

    function pagoConfirmadoSistema(pago) {
        return Boolean(pago && pagoSistemaVigente(pago) &&
            !/anulad|cancelad|reembols|invalid/.test(S.normalizar(pago.tipo_movimiento)));
    }

    function reciboLibroPersistido(datos) {
        const id = datos?.item_id;
        const contextoValido = datos?.contexto === 'haku_libro_incorporacion' ||
            datos?.contexto === 'haku_libro_pago_servicios_v1' &&
                datos.aprobado_manualmente === true &&
                datos.destino_alojamiento_libro_v1?.version === 1;
        if (!contextoValido || !datos.operacion_id ||
            typeof id !== 'string' || !id.startsWith('pago:')) return null;
        const inicio = id.indexOf(':{');
        if (inicio < 0) return null;
        try { return JSON.parse(id.slice(inicio + 1)); } catch (_) { return null; }
    }

    function reciboWebpayHistorico(guardado, medioTarjeta, codigo) {
        const datos = guardado?.datos_origen;
        if (datos?.contexto !== 'haku_libro_incorporacion' || guardado.folio || datos.bovtar || datos.distribucion_manual ||
            normalizarId(guardado.codigo_autorizacion) !== codigo || medioSistema(guardado) !== medioTarjeta) return null;
        const recibo = reciboLibroPersistido(datos);
        // La glosa original identifica WebPay aunque el importador antiguo
        // guardara sólo el tipo de tarjeta. Un BOVTAR físico no es un CodAut.
        return recibo?.tipo_movimiento === 'alojamiento' && recibo.pago_recibido === true &&
            recibo.estado_pago === 'registrado_en_libro' && medioSistema(recibo) === medioTarjeta &&
            !recibo.folio && !recibo.bovtar && normalizarId(recibo.codigo_autorizacion) === codigo &&
            /\bweb\s*pay\b/.test(S.normalizar(recibo.texto_original)) &&
            [guardado.referencia_externa,guardado.observaciones].some(texto =>
                S.normalizar(texto) === S.normalizar(recibo.texto_original)) ? recibo : null;
    }

    function firmaFinancieraCompatible(item, pagoSistema, { fecha=true } = {}) {
        const p = item.p, sistema = item.result.sistema;
        return pagoConfirmadoSistema(pagoSistema) && pagoSistema.reserva_id === sistema?.reserva_id &&
            Number(pagoSistema.monto) === Number(p.monto) &&
            String(pagoSistema.moneda || 'CLP').trim().toUpperCase() === String(p.moneda || 'CLP').trim().toUpperCase() &&
            medioSistema(pagoSistema) === medioLibroParaPagoExistente(p,pagoSistema) &&
            (!fecha || mismaFechaCalendario(pagoSistema.fecha_pago,p.fecha_comprobante));
    }

    function origenPersistidoCoincide(item, pagoSistema) {
        const datos = pagoSistema?.datos_origen || {}, origen = datos.origen_libro || datos.origen;
        const destino = { reserva_id:item.result.sistema?.reserva_id, grupo_reserva_id:item.result.sistema?.grupo_reserva_id,
            cabana:item.result.sistema?.cabana };
        if (datos.source_fingerprint && datos.source_fingerprint === huellaFuentePago(item.p,destino)) return true;
        if (origen?.hoja && origen?.celda && item.p?.origen?.hoja && item.p?.origen?.celda && source(origen) === source(item.p.origen)) return true;
        return Boolean(datos.item_id && datos.item_id === idMovimientoIncorporacion({ pago:item.p, reserva:item.result.libro }));
    }

    function diferenciasFinancieras(item, pagoSistema) {
        const diferencias = [];
        if (pagoSistema?.reserva_id !== item.result.sistema?.reserva_id) diferencias.push('reserva/grupo incompatible');
        if (Number(pagoSistema?.monto) !== Number(item.p?.monto) ||
            String(pagoSistema?.moneda || 'CLP').trim().toUpperCase() !== String(item.p?.moneda || 'CLP').trim().toUpperCase()) diferencias.push('monto/moneda diferente');
        const medioDetectado = medioLibroParaPagoExistente(item.p,pagoSistema);
        if (medioSistema(pagoSistema) && medioDetectado && medioSistema(pagoSistema) !== medioDetectado) diferencias.push('medio de pago diferente');
        if (pagoSistema?.fecha_pago && item.p?.fecha_comprobante &&
            !mismaFechaCalendario(pagoSistema.fecha_pago,item.p.fecha_comprobante)) diferencias.push('fecha de pago diferente');
        return diferencias;
    }

    function transferenciasConTotalCompartido(items) {
        const grupos = new Map();
        for (const {p, result} of items) {
            if (medioLibro(p) !== 'transferencia' || !['alojamiento','servicio'].includes(p.tipo_movimiento) ||
                !p.detalle_bancario || !p.origen?.hoja || !p.origen.celda || p.conflicto_distribucion) continue;
            const total = root.HAIKU_LIBRO_PAGOS_CANON_V1?.montoTotalDeclarado({texto_original:p.detalle_bancario});
            if (!(total > Number(p.monto))) continue;
            const banco = S.evidenciaTransferencia?.(p);
            if (!banco?.valida) continue;
            const clave = JSON.stringify([claveReserva(result.libro),p.origen.hoja,p.cabana,p.fecha_bloque,
                p.fecha_comprobante,p.moneda,S.normalizar(banco.glosa_original),banco.operacion_bancaria,total]);
            if (!grupos.has(clave)) grupos.set(clave,{total,partes:[]});
            grupos.get(clave).partes.push(p);
        }
        return [...grupos.values()].filter(grupo => grupo.partes.length > 1).map(grupo => {
            const {partes,total} = grupo;
            const conceptos = new Set(partes.map(p => S.normalizar(p.concepto)));
            const completo = !conceptos.has('') && conceptos.size === partes.length &&
                new Set(partes.map(p => source(p.origen))).size === partes.length &&
                partes.reduce((suma,p) => suma+Number(p.monto),0) === total;
            return {...grupo,completo};
        });
    }

    // Un total bancario sin identificador se reconoce sólo con el desglose conciliado de la misma estadía.
    function transferenciaRepartidaPersistida(grupo, asociadosPorPago, pagos, consumidos) {
        if (!grupo.completo) return null;
        const movimientos = grupo.partes.map(p => asociadosPorPago.get(p));
        const destino = movimientos[0]?.result;
        if (!destino || !movimientos.every(item => item?.result === destino &&
            item.p.fecha_bloque === destino.sistema.fecha_checkin &&
            item.p.fecha_bloque === destino.libro.fecha_checkin &&
            destino.libro.fecha_checkout === destino.sistema.fecha_checkout &&
            Number(item.p.cabana) === Number(destino.sistema.cabana) &&
            item.p.pago_recibido === true && item.p.estado_pago === 'registrado_en_libro')) return null;

        const fecha = grupo.partes[0].fecha_comprobante;
        const banco = S.evidenciaTransferencia(grupo.partes[0]);
        if (!banco?.valida || !fecha) return null;
        const candidatos = pagos.filter(p => p.id && p.reserva_id === destino.sistema.reserva_id &&
            p.estado === 'confirmado' && p.tipo_movimiento === 'pago' && medioSistema(p) === 'transferencia' &&
            p.moneda === 'CLP' && Number(p.monto) === grupo.total && mismaFechaCalendario(p.fecha_pago, fecha));
        if (candidatos.length !== 1 || consumidos.has(candidatos[0].id)) return null;

        const [pago] = candidatos;
        const datos = pago.datos_origen;
        const distribucion = datos?.distribucion_manual;
        const componentes = distribucion?.componentes;
        const evidencia = datos?.evidencia_transferencia;
        if (datos?.source_kind !== 'libro_reserva' || datos.aprobado_manualmente !== true || !datos.operacion_id ||
            distribucion?.tipo !== 'transferencia_repartida' || distribucion.total !== grupo.total ||
            distribucion.reserva_id_ancla !== pago.reserva_id || distribucion.estadia_id !== destino.sistema.id ||
            !Array.isArray(componentes) || componentes.length !== movimientos.length ||
            evidencia?.version !== 2 || !evidencia.glosa_original ||
            textoFinancieroCanon(evidencia.glosa_original) !== textoFinancieroCanon(banco.glosa_original) ||
            evidencia.numero_remitente !== banco.numero_remitente || evidencia.fecha_recepcion !== fecha ||
            (evidencia.operacion_bancaria || null) !== (banco.operacion_bancaria || null)) return null;

        const firma = (item, parte = null) => {
            const p = parte || item.p;
            return JSON.stringify([firmaComponenteDistribuido(item,parte,distribucion),
                source(p.origen), S.normalizar(p.concepto), p.fecha_bloque, textoFinancieroCanon(p.texto_original)]);
        };
        const firmas = new Set(movimientos.map(item => firma(item)));
        for (const parte of componentes) {
            if (parte?.reserva_id !== pago.reserva_id || parte.estadia_id !== destino.sistema.id ||
                !parte.origen?.hoja || !parte.origen?.celda || !parte.texto_original ||
                !firmas.delete(firma(null,parte))) return null;
        }
        return firmas.size ? null : pago;
    }

    function resolverPagosExistentes(resultados, pagos, capacidadTransferencias = false, capacidadGlosaSinNombre = false, estadias = []) {
        const estados = ESTADOS_RESOLUCION_PAGO, resoluciones = new Map(), items = [], vistos = new Set(), consumidos = new Set();
        for (const result of resultados || []) {
            for (const p of [...(result.libro?.pagos || []), ...(result.libro?.pagos_sin_asociacion || [])]) {
                if (vistos.has(p)) continue;
                vistos.add(p);
                items.push({ p, result, asociado:(result.libro?.pagos || []).includes(p) });
            }
        }
        const resolver = (item, estado, pagoSistema = null, evidencia = null, motivos = [], diferencias = []) => {
            const valor = { estado, pagoSistema, evidencia, motivos, diferencias };
            resoluciones.set(item.p, valor);
            return valor;
        };
        const asociados = items.filter(item => item.result.estado === 'asociada' && item.result.sistema?.reserva_id);

        // La glosa identifica al remitente, nunca una transacción ni al titular.
        // Las filas bancarias completas se resuelven antes de los rescates históricos
        // que admitían la misma referencia con otra fecha: un remitente puede repetir.
        const bancarios = items.map(item => ({...item,banco:S.evidenciaTransferencia?.(item.p)}))
            .filter(item => item.banco && item.p.evidencia_financiera?.sector === 'pagos' && item.p.tipo_movimiento === 'alojamiento');
        const mismoRemitente = (a,b) => a?.numero_remitente && a.numero_remitente === b?.numero_remitente &&
            S.normalizar(a.nombre_remitente) === S.normalizar(b.nombre_remitente);
        const firmaBancaria = (a,b) => Number(a.monto) === Number(b.monto) &&
            String(a.moneda || 'CLP').toUpperCase() === String(b.moneda || 'CLP').toUpperCase() &&
            mismaFechaCalendario(a.fecha_comprobante,b.fecha_comprobante);
        const glosaGuardada = pago => S.evidenciaTransferencia?.({medio_pago:medioSistema(pago),
            texto_original:pago.referencia_externa || pago.observaciones || pago.datos_origen?.evidencia_transferencia?.glosa_original});
        const operacionGuardada = pago => pago.datos_origen?.evidencia_transferencia?.operacion_bancaria || glosaGuardada(pago)?.operacion_bancaria;
        const operacionesDistintas = (a,b) => a && b && a !== b;
        // La identidad de un pago confirmado no depende de BOVE/Manager,
        // operador o anotaciones de noches. El recibo guarda el destino y la
        // firma financiera; la glosa bancaria conserva al remitente separado.
        const glosaReciboCanon = texto => {
            const glosas = S.separarCampos(texto).filter(campo =>
                /^(?:transf(?:erencia)?\.?\s+(?:de\s+)?)?\d{7,12}[kK]?(?:\s|$)/i.test(campo));
            if (glosas.length !== 1 || !(/transf|[a-záéíóúñ]{2,}/i.test(glosas[0]) || /^\d{7,12}[kK]?$/.test(glosas[0]))) return null;
            return textoFinancieroCanon(glosas[0]).replace(/\btransf\b(?:\s+de\b)?/g,'').trim().replace(/\s+/g,' ');
        };
        const reciboCabanaAdmin = (item,guardado) => {
            const a = guardado?.datos_origen?.revision_pago_admin_v1, p = item.p;
            return a?.version === 1 && a.tipo === 'cabana_transferencia' && a.confirmado === true && !!a.validado_en &&
                uuidPagoManual(a.usuario) && a.reserva_id === item.result.sistema?.reserva_id &&
                a.estadia_id === item.result.sistema?.id && a.cabana_confirmada === Number(p.cabana) &&
                a.concepto_original === p.concepto && a.monto === Number(p.monto) && a.fecha_pago === p.fecha_comprobante &&
                a.fecha_bloque === p.fecha_bloque && a.origen?.hoja === p.origen?.hoja;
        };
        const contextoExistenteValido = (item,guardado) => item.result.estado === 'asociada' &&
            Number(item.p.cabana) === Number(item.result.sistema?.cabana) &&
            item.p.fecha_bloque === item.result.libro.fecha_checkin &&
            item.result.libro.fecha_checkin === item.result.sistema?.fecha_checkin &&
            item.result.libro.fecha_checkout === item.result.sistema?.fecha_checkout &&
            item.p.pago_recibido === true && item.p.estado_pago === 'registrado_en_libro' &&
            (!/^cab\s*(\d+)\b/i.test(item.p.concepto || '') ||
                Number(String(item.p.concepto).match(/^cab\s*(\d+)\b/i)[1]) === Number(item.p.cabana) || reciboCabanaAdmin(item,guardado)) &&
            !item.banco.motivos.some(m => /contradict|no confirma|identificadores de tarjeta|más de una glosa|operación bancaria/i.test(m) &&
                !(motivoCabanaPago(m) && reciboCabanaAdmin(item,guardado)));
        const leerReciboAnterior = guardado => {
            const datos = guardado.datos_origen;
            return datos?.aprobado_manualmente === true || datos?.evidencia_transferencia?.version === 2
                ? reciboLibroPersistido(datos) : null;
        };
        const cabanaReciboCompatible = (item, anterior) => {
            const {p, result} = item;
            if (Number(anterior.cabana) === Number(p.cabana)) return true;
            // Un traslado de la única estadía de ese ingreso conserva su pago.
            // Una reserva con más de una cabaña requiere identificar cada recibo por separado.
            return Number(anterior.cabana) > 0 && anterior.fecha_bloque === p.fecha_bloque &&
                !result.sistema.grupo_reserva_id &&
                estadias.filter(e => e.reserva_id === result.sistema.reserva_id &&
                    e.fecha_checkin === p.fecha_bloque).length === 1;
        };
        const fechaReciboPersistido = (p, anterior, datos) => {
            if (p.fecha_comprobante) return p.fecha_comprobante;
            const origen = source(p.origen);
            const fecha = anterior?.fecha_comprobante;
            if (!fecha || !p.origen?.hoja || !p.origen.celda ||
                origen !== source(anterior.origen) || origen !== source(datos.origen_libro) ||
                p.fecha_bloque !== anterior.fecha_bloque || Number(p.cabana) !== Number(anterior.cabana)) return null;
            // Si se perdió la columna de fecha, la fila y su texto completo deben
            // seguir identificando el recibo anterior, omitiendo sólo la fecha y el formato.
            const dias = new Set([fecha, fecha.split('-').reverse().join('-')]);
            const [primero, ...resto] = S.separarCampos(anterior.texto_original);
            if (!dias.has(primero)) return null;
            const compacto = texto => textoFinancieroCanon(texto).replace(/ /g, '');
            return compacto(resto.join(' ')) === compacto(p.texto_original) ? fecha : null;
        };
        const reciboPersistidoCoincide = (item, guardado) => {
            const datos = guardado.datos_origen || {}, p = item.p;
            const anterior = leerReciboAnterior(guardado);
            const fecha = anterior && fechaReciboPersistido(p,anterior,datos);
            if (!fecha || !contextoExistenteValido(item,guardado) ||
                !firmaFinancieraCompatible({...item,p:{...p,fecha_comprobante:fecha}},guardado) ||
                operacionesDistintas(item.banco.operacion_bancaria,operacionGuardada(guardado))) return false;
            const glosa = glosaReciboCanon(item.p.texto_original);
            if (!glosa || glosa !== glosaReciboCanon(guardado.referencia_externa || guardado.observaciones)) return false;
            return anterior.pago_recibido === true && anterior.estado_pago === 'registrado_en_libro' &&
                anterior.tipo_movimiento === p.tipo_movimiento && medioLibro(anterior) === medioLibro(p) &&
                Number(anterior.monto) === Number(p.monto) && anterior.moneda === p.moneda &&
                anterior.fecha_comprobante === fecha &&
                // Reagendar la misma reserva mueve el bloque/hoja del Libro,
                // pero no cambia la recepción del dinero ni el recibo guardado.
                // Su bloque original debe seguir siendo internamente consistente.
                !!anterior.fecha_bloque && datos.fecha_bloque === anterior.fecha_bloque &&
                cabanaReciboCompatible(item,anterior) &&
                !!anterior.origen?.hoja && glosaReciboCanon(anterior.texto_original) === glosa;
        };
        const reciboDeOtraCabana = (guardado, cabana) => {
            const p = leerReciboAnterior(guardado);
            return p && Number(p.cabana) > 0 && Number(p.cabana) !== Number(cabana) && p.pago_recibido === true &&
                Number(p.monto) === Number(guardado.monto) && p.fecha_comprobante &&
                mismaFechaCalendario(guardado.fecha_pago,p.fecha_comprobante) &&
                glosaReciboCanon(p.texto_original) === glosaReciboCanon(guardado.referencia_externa || guardado.observaciones);
        };
        const mismaFuenteBancariaEditada = (item, guardado) => {
            const p = item.p, o = guardado.datos_origen?.origen_libro;
            if (!item.banco.valida || !o?.hoja || !o.celda || source(o) !== source(p.origen) ||
                !contextoExistenteValido(item,guardado) || !pagoConfirmadoSistema(guardado) ||
                guardado.reserva_id !== item.result.sistema.reserva_id || medioSistema(guardado) !== 'transferencia' ||
                operacionesDistintas(item.banco.operacion_bancaria,operacionGuardada(guardado))) return false;
            const anterior = leerReciboAnterior(guardado), glosa = glosaReciboCanon(p.texto_original);
            if (!anterior || !glosa || source(anterior.origen) !== source(o) || anterior.cabana !== p.cabana ||
                anterior.fecha_bloque !== p.fecha_bloque || anterior.tipo_movimiento !== p.tipo_movimiento ||
                anterior.pago_recibido !== true || anterior.estado_pago !== 'registrado_en_libro' || medioLibro(anterior) !== 'transferencia' ||
                Number(anterior.monto) !== Number(guardado.monto) || anterior.moneda !== p.moneda || anterior.moneda !== guardado.moneda ||
                !mismaFechaCalendario(guardado.fecha_pago,anterior.fecha_comprobante) ||
                glosa !== glosaReciboCanon(anterior.texto_original) ||
                glosa !== glosaReciboCanon(guardado.referencia_externa || guardado.observaciones)) return false;
            return !firmaBancaria(p,anterior) && !bancarios.some(otro => otro.p !== p &&
                otro.result.sistema?.reserva_id === guardado.reserva_id && firmaBancaria(otro.p,anterior) &&
                glosa === glosaReciboCanon(otro.p.texto_original));
        };
        const historicos = new Map(bancarios.map(item => [item.p, (pagos || []).filter(guardado =>
            reciboPersistidoCoincide(item,guardado))]));
        const reclamosHistoricos = new Map();
        for (const item of bancarios) for (const candidato of historicos.get(item.p))
            reclamosHistoricos.set(candidato.id,(reclamosHistoricos.get(candidato.id) || 0)+1);
        for (const item of bancarios) {
            const candidatosHistoricos = historicos.get(item.p);
            const competidores = (pagos || []).filter(guardado =>
                firmaFinancieraCompatible(item,guardado,{fecha:Boolean(item.p.fecha_comprobante)}) &&
                glosaReciboCanon(guardado.referencia_externa || guardado.observaciones) === glosaReciboCanon(item.p.texto_original) &&
                // Otro componente con recibo propio de otra CAB no compite.
                (!reciboDeOtraCabana(guardado,item.p.cabana) || candidatosHistoricos.includes(guardado)));
            if (candidatosHistoricos.length === 1 && reclamosHistoricos.get(candidatosHistoricos[0].id) === 1 &&
                competidores.length === 1 && !consumidos.has(candidatosHistoricos[0].id)) {
                resolver(item,estados.EXISTENTE_SEGURO,candidatosHistoricos[0],
                    'recibo_historico_persistido');
                consumidos.add(candidatosHistoricos[0].id);
                continue;
            }
            const editados = (pagos || []).filter(guardado => mismaFuenteBancariaEditada(item,guardado));
            if (!candidatosHistoricos.length && editados.length) {
                const unico = editados.length === 1 && !consumidos.has(editados[0].id) ? editados[0] : null;
                resolver(item,unico ? estados.CONFLICTO : estados.AMBIGUO,unico,'transferencia_fuente_editada',
                    ['La misma fila y glosa ya respaldan una transferencia de esta reserva. Verifica el comprobante antes de cambiarla o agregar otro abono.'],
                    unico ? diferenciasFinancieras(item,unico) : []);
                continue;
            }
            const motivos = [...item.banco.motivos], p = item.p, r = item.result.libro;
            const otraFecha = (pagos || []).filter(guardado => guardado.datos_origen?.contexto === 'checkin' &&
                guardado.datos_origen?.manager_revisado === true && firmaFinancieraCompatible(item,guardado,{fecha:false}) &&
                guardado.fecha_pago && !mismaFechaCalendario(guardado.fecha_pago,p.fecha_comprobante) &&
                glosaReciboCanon(p.texto_original) &&
                glosaReciboCanon(p.texto_original) === glosaReciboCanon(guardado.referencia_externa || guardado.observaciones) &&
                !operacionesDistintas(item.banco.operacion_bancaria,operacionGuardada(guardado)));
            if (!candidatosHistoricos.length && otraFecha.length && !(pagos || []).some(guardado => firmaFinancieraCompatible(item,guardado))) {
                resolver(item,estados.AMBIGUO,null,'transferencia_fecha_discrepante',[
                    'La glosa coincide con un pago confirmado de esta reserva, pero la fecha difiere: Proyecto H ' +
                    [...new Set(otraFecha.map(guardado => String(guardado.fecha_pago).slice(0,10)))].join(', ') +
                    '; Libro ' + p.fecha_comprobante + '. Revisa la fecha antes de registrar otro abono.']);
                continue;
            }
            const bloque = (resultados || []).filter(x => Number(x.libro?.cabana) === Number(p.cabana) && x.libro.fecha_checkin === p.fecha_bloque);
            if (item.result.estado !== 'asociada' || !item.result.sistema?.reserva_id || bloque.length !== 1 ||
                bloque[0] !== item.result || Number(r.cabana) !== Number(item.result.sistema.cabana) ||
                r.fecha_checkin !== item.result.sistema.fecha_checkin || r.fecha_checkout !== item.result.sistema.fecha_checkout || r.advertencias?.length)
                motivos.push('La reserva destino no es inequívoca para la CAB y el bloque de Check-In de la transferencia.');
            const cabConcepto = Number(String(p.concepto || '').match(/^cab\s*(\d+)\b/i)?.[1]);
            if (cabConcepto && cabConcepto !== Number(p.cabana)) motivos.push('La CAB del concepto contradice el destino del bloque bancario.');
            const copias = bancarios.filter(otro => item.banco.numero_remitente && otro.p !== p && firmaBancaria(p,otro.p) &&
                item.banco.numero_remitente === otro.banco.numero_remitente &&
                !operacionesDistintas(item.banco.operacion_bancaria,otro.banco.operacion_bancaria));
            if (bancarios.some(otro => otro.p !== p && item.banco.operacion_bancaria && item.banco.operacion_bancaria === otro.banco.operacion_bancaria))
                motivos.push('El número de operación bancaria está repetido o contradice otra fila del Libro.');
            if (copias.length) motivos.push('Posible duplicado: el mismo remitente aparece con igual fecha de recepción y monto en varias filas o reservas.');
            if (motivos.length) { resolver(item,estados.AMBIGUO,null,'transferencia_bancaria_contextual',[...new Set(motivos)]); continue; }
            const posibles = (pagos || []).filter(guardado => {
                const glosa = glosaGuardada(guardado);
                const operacion = operacionGuardada(guardado);
                if (item.banco.operacion_bancaria && operacion === item.banco.operacion_bancaria) return true;
                if (operacionesDistintas(item.banco.operacion_bancaria,operacion)) return false;
                return Number(guardado.monto) === Number(p.monto) &&
                    String(guardado.moneda || 'CLP').toUpperCase() === String(p.moneda || 'CLP').toUpperCase() &&
                    (!guardado.fecha_pago || mismaFechaCalendario(guardado.fecha_pago,p.fecha_comprobante)) &&
                    (medioSistema(guardado) === 'transferencia' && guardado.reserva_id === item.result.sistema.reserva_id ||
                        item.banco.numero_remitente && item.banco.numero_remitente === glosa?.numero_remitente);
            });
            const exactos = posibles.filter(guardado => guardado.id && firmaFinancieraCompatible(item,guardado) &&
                mismoRemitente(item.banco,glosaGuardada(guardado)) && item.banco.operacion_bancaria &&
                item.banco.operacion_bancaria === operacionGuardada(guardado) &&
                !consumidos.has(guardado.id));
            if (posibles.length === 1 && exactos.length === 1) {
                resolver(item,estados.EXISTENTE_SEGURO,exactos[0],'transferencia_bancaria_contextual');
                consumidos.add(exactos[0].id);
            } else if (posibles.length) {
                resolver(item,estados.AMBIGUO,null,'transferencia_bancaria_contextual',
                    ['Existe una transferencia posiblemente duplicada o contradictoria: revisa glosa, recepción, monto y reserva destino.']);
            } else if (!capacidadTransferencias) resolver(item,estados.AMBIGUO,null,'transferencia_bancaria_contextual',
                [TRANSFERENCIA_NO_HABILITADA]);
            else if (!item.banco.nombre_remitente && !capacidadGlosaSinNombre) resolver(item,estados.AMBIGUO,null,'transferencia_bancaria_contextual',
                ['La glosa bancaria está reconocida. Falta habilitar en Proyecto H las transferencias cuyo banco no incluye el nombre del remitente.']);
            else resolver(item,estados.NUEVO_SEGURO,null,'transferencia_bancaria_contextual');
        }

        const asignarUnicos = (evidencia, obtenerCandidatos, { deferirMultiples=false, movimientos=asociados } = {}) => {
            const propuestas = movimientos.filter(item=>!resoluciones.has(item.p)).map(item => ({ item,
                candidatos:[...new Map(obtenerCandidatos(item).filter(p=>p?.id).map(p=>[p.id,p])).values()] }));
            const reclamos = new Map();
            for (const propuesta of propuestas) for (const candidato of propuesta.candidatos) {
                if (!reclamos.has(candidato.id)) reclamos.set(candidato.id,[]);
                reclamos.get(candidato.id).push(propuesta.item);
            }
            for (const propuesta of propuestas) {
                if (propuesta.candidatos.length > 1) {
                    if (!deferirMultiples) resolver(propuesta.item,estados.AMBIGUO,null,evidencia,['Existen varios pagos compatibles.']);
                    continue;
                }
                if (propuesta.candidatos.length !== 1) continue;
                const candidato = propuesta.candidatos[0], rivales = reclamos.get(candidato.id) || [];
                if (rivales.length !== 1 || consumidos.has(candidato.id)) {
                    resolver(propuesta.item,estados.AMBIGUO,candidato,evidencia,['La misma evidencia sería consumida por más de un movimiento.']);
                    continue;
                }
                resolver(propuesta.item,estados.EXISTENTE_SEGURO,candidato,evidencia);
                consumidos.add(candidato.id);
            }
        };

        // 1) Identidad propia persistida por Haku: huella futura, origen XLSX o
        // item_id histórico, siempre acompañados por la firma financiera exacta.
        asignarUnicos('identidad_persistida',item => (pagos || []).filter(pago =>
            firmaFinancieraCompatible(item,pago) && origenPersistidoCoincide(item,pago)));

        // Una fecha confirmada al incorporar Airbnb queda en el pago. El Libro
        // puede seguir sin fecha o titular; sólo su ítem exacto acredita el registro.
        asignarUnicos('airbnb_incorporado',item => {
            const id = idMovimientoIncorporacion({pago:item.p,reserva:item.result.libro});
            return (pagos || []).filter(p => p.datos_origen?.contexto === 'haku_libro_incorporacion' &&
                p.datos_origen.aprobado_manualmente === true && p.datos_origen.item_id === id &&
                p.fecha_pago && firmaFinancieraCompatible(item,p,{fecha:Boolean(item.p.fecha_comprobante)}));
        }, {movimientos:items.filter(i => i.result.estado === 'asociada' && medioLibro(i.p) === 'airbnb_prepaid_card')});

        // 2) Distribuciones persistidas. La composición completa consume cada
        // componente guardado exactamente una vez, sin usar aplicaciones nocturnas.
        const distribuidos = pagosDistribuidosPersistidosExistentes(resultados,pagos);
        for (const item of asociados.filter(item=>!resoluciones.has(item.p))) if (distribuidos.has(item.p)) {
            const pagoSistema = distribuidos.get(item.p);
            resolver(item,estados.EXISTENTE_SEGURO,pagoSistema,'distribucion_persistida');
            consumidos.add(pagoSistema.id);
        }

        // Una distribución relacionada que no pasó la validación completa no
        // puede degradarse a comparaciones individuales por folio/autorización.
        for (const item of asociados.filter(item=>!resoluciones.has(item.p))) {
            const relacionadas = (pagos || []).filter(pago =>
                pago?.datos_origen?.distribucion_manual && pagoCoincide(item.p,pago));
            if (relacionadas.length) resolver(item,estados.AMBIGUO,null,'distribucion_persistida_incompleta',
                ['Existe un comprobante distribuido relacionado, pero su composición persistida no valida completa.']);
        }

        // 3) Identificadores fuertes del medio. Una coincidencia única con datos
        // financieros distintos es conflicto, no una segunda transacción.
        for (const item of asociados.filter(item=>!resoluciones.has(item.p) && pagoTieneIdentificadorFuerte(item.p))) {
            const p = item.p, medio = medioLibro(p), codigo = normalizarId(p.codigo_autorizacion);
            const medioHistorico = p.tipo_movimiento === 'alojamiento' && !p.transaccion_distribuida && !p.folio && !p.bovtar &&
                codigo && medio?.startsWith('webpay_') ? medio.replace('webpay_', 'tarjeta_') : null;
            const candidatos = (pagos || []).flatMap(pago => {
                if (pagoCoincide(p,pago)) return [{pago,recibo:null}];
                const recibo = medioHistorico && reciboWebpayHistorico(pago,medioHistorico,codigo);
                return recibo ? [{pago,recibo}] : [];
            });
            const evidencia = candidatos.some(c => c.recibo) ? 'recibo_webpay_historico' : 'identificador_fuerte';
            if (candidatos.length > 1) {
                resolver(item,estados.AMBIGUO,null,evidencia,['El identificador aparece en varios pagos.']);
                continue;
            }
            if (candidatos.length === 1) {
                const {pago:candidato,recibo} = candidatos[0];
                const diferencias = diferenciasFinancieras(item,recibo ? {...candidato,medio_pago:medio} : candidato);
                if (recibo && (p.pago_recibido !== true || p.estado_pago !== 'registrado_en_libro' ||
                    Number(recibo.monto) !== Number(p.monto) || recibo.moneda !== p.moneda ||
                    !mismaFechaCalendario(candidato.fecha_pago,p.fecha_comprobante) ||
                    recibo.fecha_comprobante !== p.fecha_comprobante || Number(recibo.cabana) !== Number(p.cabana) ||
                    Number(p.cabana) !== Number(item.result.libro.cabana) ||
                    recibo.fecha_bloque !== p.fecha_bloque || p.fecha_bloque !== item.result.libro.fecha_checkin ||
                    S.normalizar(recibo.texto_original) !== S.normalizar(p.texto_original))) {
                    diferencias.push('comprobante histórico por verificar');
                }
                if (!pagoConfirmadoSistema(candidato) || recibo &&
                    (candidato.estado !== 'confirmado' || candidato.tipo_movimiento !== 'pago')) {
                    resolver(item,estados.AMBIGUO,candidato,evidencia,['El pago identificado no está confirmado.']);
                } else if (candidato.id && consumidos.has(candidato.id)) {
                    resolver(item,estados.AMBIGUO,candidato,evidencia,['El pago ya fue consumido por otro movimiento.']);
                } else if (diferencias.length) {
                    resolver(item,estados.CONFLICTO,candidato,evidencia,['El identificador coincide, pero existen contradicciones financieras.'],diferencias);
                } else {
                    resolver(item,estados.EXISTENTE_SEGURO,candidato,evidencia);
                    if (candidato.id) consumidos.add(candidato.id);
                }
            }
        }

        // 4) Firma financiera única para transferencias que normalmente no tienen
        // un identificador fuerte. El efectivo se resuelve después, junto con su
        // aplicación contable: encontrar la fila de pago no demuestra por sí solo
        // que esté aplicada al cargo, estadía o servicio correctos.
        asignarUnicos('firma_financiera_unica',item => {
            const medio = medioLibro(item.p);
            if (medio !== 'transferencia' || pagoTieneIdentificadorFuerte(item.p)) return [];
            const hermanos = asociados.filter(otro => otro !== item && mismasFechas(otro.result.libro,item.result.libro) &&
                identidad(otro.result.libro,item.result.libro).compatible &&
                Number(otro.result.libro.cabana) !== Number(item.result.libro.cabana));
            if (hermanos.length) {
                const grupo = item.result.sistema?.grupo_reserva_id;
                if (!grupo || Number(item.p.cabana) !== Number(item.result.libro.cabana) ||
                    hermanos.some(otro=>otro.result.sistema?.grupo_reserva_id !== grupo)) return [];
            }
            return (pagos || []).filter(pago => !consumidos.has(pago?.id) &&
                !Boolean(normalizarId(codAutSistema(pago)) || normalizarId(pago?.folio) && normalizarId(bovtarSistema(pago))) &&
                firmaFinancieraCompatible(item,pago));
        }, { deferirMultiples:true });

        // 5) Una referencia bancaria persistida puede explicar una corrección de
        // fecha histórica; nunca decide entre dos candidatos equivalentes.
        asignarUnicos('referencia_normalizada',item => {
            if (medioLibro(item.p) !== 'transferencia' || pagoTieneIdentificadorFuerte(item.p)) return [];
            return (pagos || []).filter(pago => !consumidos.has(pago?.id) &&
                firmaFinancieraCompatible(item,pago,{fecha:false}) && referenciaPagoCompatible(item.p,pago));
        });

        // 6) Conserva los rescates históricos ya probados, pero subordinados a la
        // autoridad canónica y al consumo global 1 ↔ 1.
        const legado = pagosDebilesExistentes(resultados,(pagos || []).filter(pagoConfirmadoSistema));
        const reclamosLegado = new Map();
        for (const item of asociados.filter(item=>!resoluciones.has(item.p) && legado.has(item.p))) {
            const candidato = legado.get(item.p);
            if (!reclamosLegado.has(candidato.id)) reclamosLegado.set(candidato.id,[]);
            reclamosLegado.get(candidato.id).push(item);
        }
        for (const [id, reclamos] of reclamosLegado) for (const item of reclamos) {
            const candidato = legado.get(item.p);
            if (reclamos.length !== 1 || consumidos.has(id)) resolver(item,estados.AMBIGUO,candidato,'fallback_legacy',['La evidencia histórica no es 1 ↔ 1.']);
            else { resolver(item,estados.EXISTENTE_SEGURO,candidato,'fallback_legacy'); consumidos.add(id); }
        }

        for (const item of items.filter(item=>!resoluciones.has(item.p))) {
            if (item.result.estado !== 'asociada' || !item.result.sistema?.reserva_id) {
                resolver(item,estados.AMBIGUO,null,'sin_destino',['Primero debe resolverse la reserva destino.']);
            } else if (item.p.airbnb_liquidacion_pendiente) {
                resolver(item,estados.AMBIGUO,null,'airbnb_liquidacion_pendiente',[AIRBNB_LIQUIDACION_PENDIENTE]);
            } else if (cabanaDistintaEnVoucherPos(item.p,item.result.libro.cabana)) {
                resolver(item,estados.AMBIGUO,null,'pos_cabana_distinta',['El comprobante indica otra cabaña. Verifica a qué estadía corresponde.']);
            } else if (abonoWebpaySinEvidencia(item.p)) {
                resolver(item,estados.AMBIGUO,null,'webpay_abono_incompleto',[WEBPAY_ABONO_INCOMPLETO]);
            } else if (item.p.concepto_pago?.requiere_verificacion) {
                resolver(item,estados.AMBIGUO,null,'evidencia_insuficiente',['Falta comprobar el comprobante y el saldo de alojamiento de esta estadía.']);
            } else if (item.asociado && pagoTieneIdentificadorFuerte(item.p) && medioLibro(item.p) &&
                item.p.clasificacion_financiera !== 'dudoso' && item.p.tipo_movimiento !== 'penalidad' &&
                item.p.pago_recibido !== false && !/pendiente|por.confirmar|rechazad|anulad/.test(S.normalizar(item.p.estado_pago)) &&
                Number.isSafeInteger(Number(item.p.monto)) && Number(item.p.monto) > 0) {
                resolver(item,estados.NUEVO_SEGURO,null,'identificador_nuevo');
            } else {
                resolver(item,estados.AMBIGUO,null,'evidencia_insuficiente',['No existe una correspondencia financiera única y confirmada.']);
            }
        }
        const asociadosPorPago = new Map(asociados.map(item => [item.p,item]));
        for (const grupo of transferenciasConTotalCompartido(items)) {
            const registrados = grupo.partes.filter(p => resoluciones.get(p)?.estado === estados.EXISTENTE_SEGURO);
            if (!registrados.length && grupo.partes.every(p => resoluciones.get(p)?.estado !== estados.CONFLICTO)) {
                const pago = transferenciaRepartidaPersistida(grupo,asociadosPorPago,pagos || [],consumidos);
                if (pago) {
                    for (const p of grupo.partes) resolver(asociadosPorPago.get(p),estados.EXISTENTE_SEGURO,pago,'distribucion_persistida');
                    consumidos.add(pago.id);
                    continue;
                }
            }
            const reparto = {...grupo,registrados};
            for (const p of grupo.partes) {
                const anterior = resoluciones.get(p);
                if (registrados.includes(p) || anterior.estado === estados.CONFLICTO) continue;
                const motivo = grupo.completo
                    ? `Las partes suman ${money(grupo.total)}. Comprueba el movimiento bancario completo y sus cargos antes de registrarlo.`
                    : `La glosa indica un total de ${money(grupo.total)}. Comprueba qué conceptos cubre ese movimiento bancario.`;
                resoluciones.set(p,{...anterior,estado:estados.AMBIGUO,evidencia:'transferencia_repartida',
                    motivos:[motivo],reparto});
            }
        }
        return resoluciones;
    }

    async function verificarPagosDeBloque(resultados, reservas, estadias, pagos, resoluciones, cliente) {
        const candidatos = new Map();
        const revisar = (pago,motivo) => resoluciones.set(pago,{...resoluciones.get(pago),evidencia:PAGO_BLOQUE_REVISION,motivos:[motivo]});
        const mismoBloque = (a,b) => Number(a.cabana) === Number(b.cabana) && a.fecha_checkin === b.fecha_checkin;
        const fechaValida = f => /^\d{4}-\d{2}-\d{2}$/.test(f || '') && S.iso(...f.split('-')) === f;
        const hoy = fechaCalendarioChile(new Date());
        const todos = resultados.flatMap(({libro:r}) => [...r.pagos, ...r.pagos_sin_asociacion]);
        for (const resultado of resultados.filter(r => r.estado === 'asociada')) {
            const {libro:r, sistema:s} = resultado;
            if (r.cobertura_pagos !== true || r.advertencias.length || r.resolucion_manual || !s?.reserva_id ||
                !mismoBloque(r,s) || !mismasFechas(r,s) || r.tipo_estadia !== s.tipo_estadia ||
                reservas.filter(x => mismoBloque(r,x)).length !== 1 ||
                estadias.filter(x => mismoBloque(r,x) && candidatoElegible(x)).length !== 1) continue;
            for (const p of [...r.pagos_sin_asociacion, ...r.pagos.filter(pago => pago.concepto_pago?.requiere_verificacion)]) {
                const resolucion = resoluciones.get(p), medio = medioLibro(p);
                const conceptoNuevo = p.concepto_pago?.requiere_verificacion;
                const reciboCompleto = medio?.startsWith('tarjeta_') ? normalizarId(p.folio) &&
                    (normalizarId(p.bovtar) || (conceptoNuevo && normalizarId(p.codigo_autorizacion))) :
                    medio?.startsWith('webpay_') && normalizarId(p.codigo_autorizacion);
                const fila = p.evidencia_financiera;
                if (resolucion?.evidencia !== 'evidencia_insuficiente' || !reciboCompleto ||
                    p.tipo_movimiento !== 'alojamiento' || p.clasificacion_financiera !== 'pago_real' ||
                    p.estado_pago !== 'registrado_en_libro' || p.pago_recibido !== true ||
                    p.conflicto_distribucion || p.transaccion_distribuida || p.advertencias?.length ||
                    p.moneda !== 'CLP' || !Number.isSafeInteger(p.monto) || p.monto <= 0 ||
                    p.fecha_bloque !== r.fecha_checkin || Number(p.cabana) !== Number(r.cabana) ||
                    !p.origen?.hoja || !p.origen.celda || p.origen.hoja !== r.coordenadas_origen?.hoja ||
                    fila?.sector !== 'pagos' || fila.estructura_fila !== 'fecha_detalle_concepto_monto' ||
                    !['fecha','detalle','concepto','monto'].every(k => fila.columnas_ocupadas?.[k] === true)) continue;
                if (conceptoNuevo && s.tipo_estadia !== 'alojamiento') {
                    revisar(p,'El concepto de noches o abono de alojamiento no identifica un cargo de Full Day.');
                    continue;
                }
                const variante=S.varianteTitular(r.titular,p.titular);
                if (p.titular && (!variante || !S.varianteTitular(s.titular,p.titular))) continue;
                const titularCompatible = titular => conceptoNuevo ? S.varianteTitular(titular,p.titular) : S.mismaPersona(titular,p.titular);
                const otroTitular = variante && (conceptoNuevo || variante!=='equivalente') && (
                    reservas.some(x=>claveReserva(x)!==claveReserva(r) && x.fecha_checkin===r.fecha_checkin && titularCompatible(x.titular)) ||
                    estadias.some(x=>(conceptoNuevo ? x.id!==s.id : x.reserva_id!==s.reserva_id) && x.fecha_checkin===r.fecha_checkin &&
                        candidatoElegible(x) && titularCompatible(x.titular)));
                if (otroTitular) {
                    revisar(p,'El nombre del comprobante coincide con otra reserva de esa fecha. Verifica el voucher y la cabaña.');
                    continue;
                }
                const cabañas = [...S.normalizar(p.concepto).matchAll(/\bcab(?:ana)?[.\s]*(\d+)\b/g)];
                const concepto = new Set(S.separarCampos(p.concepto).map(S.normalizar));
                const nombreCompatible = nombre => S.mismaPersona(nombre,r.titular) || (variante && S.mismaPersona(nombre,p.titular));
                const titularDistinto = S.separarCampos(p.texto_original).some(fragmento => {
                    const nombre = fragmento.match(/^(?:titular|hu[eé]sped|nombre del titular)\s*:\s*(.+)$/i)?.[1];
                    if (nombre) return !nombreCompatible(nombre);
                    const texto = S.normalizar(fragmento);
                    return !concepto.has(texto) && /^[\p{L}\p{M}.'’-]+(?:\s+[\p{L}\p{M}.'’-]+)+$/u.test(fragmento) &&
                        !/\b(?:pago|pagado|abono|tarjeta|debito|credito|webpay|voucher|boleta|bove|bovtar|folio|manager|pend|pendiente|autorizacion|pos|transbank|alojamiento|arriendo|sin|comprobante)\b/.test(texto) &&
                        !nombreCompatible(fragmento);
                });
                if (titularDistinto || cabañas.some(c => Number(c[1]) !== Number(r.cabana))) {
                    revisar(p,'El detalle del comprobante señala un titular o una cabaña diferente. Revisa el dato en el Libro.');
                    continue;
                }
                const desde = fechaValida(r.fecha_ingreso_libro) && r.fecha_ingreso_libro <= r.fecha_checkin ? r.fecha_ingreso_libro : r.fecha_checkin;
                if (!fechaValida(p.fecha_comprobante) || p.fecha_comprobante < desde || p.fecha_comprobante > r.fecha_checkout || p.fecha_comprobante > hoy) {
                    revisar(p,'Verifica la fecha del comprobante con el voucher y las fechas de la reserva.');
                    continue;
                }
                const tarjetaFisica = medio?.startsWith('tarjeta_');
                const autorizacion = normalizarId(p.codigo_autorizacion);
                const folio = normalizarId(p.folio);
                const mismoFolio = otro => folio && folio === normalizarId(otro.folio);
                // Las ubicaciones históricas del voucher sólo alertan de una posible repetición.
                const autorizacionFisicaCoincide = otro => conceptoNuevo && tarjetaFisica &&
                    medioSistema(otro) === medio && autorizacion &&
                    (autorizacion === normalizarId(otro.codigo_autorizacion) ||
                        (mismoFolio(otro) && autorizacion === normalizarId(bovtarSistema(otro))));
                const repetido = todos.some(otro => otro !== p && (pagoCoincide(p,otro) || autorizacionFisicaCoincide(otro))) ||
                    (conceptoNuevo && pagos.some(otro => pagoSistemaVigente(otro) && (pagoCoincide(p,otro) || autorizacionFisicaCoincide(otro))));
                const parecido = pagos.some(registrado => registrado.reserva_id === s.reserva_id && pagoSistemaVigente(registrado) &&
                    medioSistema(registrado) === medio && Number(registrado.monto) === p.monto &&
                    (!registrado.fecha_pago || mismaFechaCalendario(registrado.fecha_pago,p.fecha_comprobante)) &&
                    (!(tarjetaFisica ? bovtarSistema(registrado) : codAutSistema(registrado)) ||
                        (conceptoNuevo && tarjetaFisica && mismoFolio(registrado) && !normalizarId(registrado.codigo_autorizacion))));
                if (repetido || parecido) {
                    revisar(p,'Hay otro comprobante o pago compatible. Verifica si corresponde al mismo movimiento.');
                    continue;
                }
                if (!candidatos.has(resultado)) candidatos.set(resultado,[]);
                candidatos.get(resultado).push(p);
            }
        }
        if (!candidatos.size) return;
        const ids = [...new Set([...candidatos.keys()].map(r => r.sistema.reserva_id))];
        const cargos = [];
        try {
            for (let i = 0; i < ids.length; i += 50) {
                const grupo = ids.slice(i,i+50);
                cargos.push(...await paginas(() => cliente.from('vista_estado_cargos')
                    .select('cargo_id,reserva_id,estadia_id,tipo_cargo,estado,monto,monto_ajustado,saldo_cargo')
                    .in('reserva_id',grupo).eq('tipo_cargo','alojamiento').eq('estado','activo'), 'cargo_id'));
            }
        } catch (_) {
            for (const grupo of candidatos.values()) for (const p of grupo) revisar(p,'Falta comprobar el saldo de alojamiento en Proyecto H.');
            return;
        }
        for (const [{libro:r,sistema:s}, grupo] of candidatos) {
            const alojamiento = cargos.filter(c => c.reserva_id === s.reserva_id && c.tipo_cargo === 'alojamiento' && c.estado === 'activo');
            const deEstadia = alojamiento.filter(c => c.estadia_id === s.id);
            const cargosValidos = deEstadia.length && new Set(deEstadia.map(c => c.cargo_id)).size === deEstadia.length && alojamiento.every(c => c.cargo_id &&
                [c.monto,c.monto_ajustado,c.saldo_cargo].every(n => n != null && Number.isSafeInteger(Number(n)) && Number(n) >= 0) &&
                Number(c.saldo_cargo) <= Number(c.monto_ajustado) && (c.estadia_id === s.id || Number(c.saldo_cargo) === 0));
            if (!cargosValidos) {
                for (const p of grupo) revisar(p,'Falta verificar qué cargos de alojamiento corresponden a esta estadía en Proyecto H.');
                continue;
            }
            const total = deEstadia.reduce((n,c) => n+Number(c.monto_ajustado),0);
            const saldo = deEstadia.reduce((n,c) => n+Number(c.saldo_cargo),0);
            const otros = r.pagos.filter(p => !grupo.includes(p) && p.tipo_movimiento === 'alojamiento' && p.pago_recibido === true &&
                p.estado_pago === 'registrado_en_libro' && Number.isSafeInteger(p.monto) && p.monto > 0 &&
                resoluciones.get(p)?.estado !== ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO);
            const pendientes = [...otros,...grupo].reduce((n,p) => n+p.monto,0);
            if (!Number.isSafeInteger(saldo) || !Number.isSafeInteger(total) || pendientes > saldo) {
                for (const p of grupo) revisar(p,`Los pagos del Libro por ${money(pendientes)} superan el saldo de alojamiento de ${money(saldo)}. Revisa los comprobantes y cargos.`);
                continue;
            }
            const verificacionBloque = {reserva_id:s.reserva_id,estadia_id:s.id,total,saldo,
                cargos:deEstadia.map(c => [c.cargo_id,Number(c.monto_ajustado),Number(c.saldo_cargo)]).sort((a,b) => a[0].localeCompare(b[0]))};
            for (const p of grupo) resoluciones.set(p,{...resoluciones.get(p),estado:ESTADOS_RESOLUCION_PAGO.NUEVO_SEGURO,
                evidencia:PAGO_BLOQUE_VERIFICADO,motivos:[],verificacionBloque});
        }
    }

    const leerPagosSistema = cliente => paginas(() => cliente.from("pagos")
        .select("id,reserva_id,monto,moneda,estado,folio,codigo_autorizacion,bove,datos_origen,medio_pago,fecha_pago,verificado_por,verificado_en,referencia_externa,observaciones,tipo_movimiento,etapa_operativa,pago_origen_id"));

    async function leerFinanzasServicios(cliente, ids) {
        try {
            return await D.leerSnapshot(cliente, ids);
        } catch (err) {
            return { disponible: false, cargos: [], servicios: [], aplicaciones: [], pagos: [],
                error: `No fue posible leer el destino financiero: ${err?.message || err}` };
        }
    }

    function leerCargosAlojamiento(cliente, reservaId) {
        return paginas(() => cliente.from('vista_estado_cargos')
            .select('cargo_id,reserva_id,estadia_id,tipo_cargo,estado,monto_ajustado,saldo_cargo')
            .eq('reserva_id',reservaId).eq('tipo_cargo','alojamiento').eq('estado','activo'), 'cargo_id');
    }

    function totalAlojamientoAirbnbLibro(r) {
        const movimientos = [...r.pagos,...r.pagos_sin_asociacion].filter(p => p.tipo_movimiento === 'alojamiento' &&
            !/anulad|cancelad|invalido/.test(S.normalizar(p.estado_pago)));
        if (movimientos.length !== 1 || r.advertencias?.length || r.tipo_estadia === 'full_day') return null;
        const [pago] = movimientos, evidencia = pago.evidencia_financiera;
        const noches = (Date.parse(r.fecha_checkout)-Date.parse(r.fecha_checkin))/86400000;
        const concepto = S.normalizar(pago.concepto);
        const periodo = concepto.match(/^cab(?:ana)?\s*(\d{1,2})\s*\/\s*(\d+)\s*noches?$/);
        const totalExplicito = /^(?:total (?:de )?(?:alojamiento|la estadia)|alojamiento completo)$/.test(concepto);
        const medioDocumentado = root.HAIKU_LIBRO_PAGOS_CANON_V1?.medioDesdeTexto({...pago,medio_pago:null}) === 'airbnb_prepaid_card';
        if (medioLibro(pago) !== 'airbnb_prepaid_card' || !medioDocumentado || !(totalExplicito || pago.desglose_airbnb?.total_viajero) ||
            pago.moneda !== 'CLP' || pago.cabana !== r.cabana || pago.fecha_bloque !== r.fecha_checkin ||
            !Number.isSafeInteger(pago.monto) || pago.monto < noches || !Number.isInteger(noches) || noches < 1 ||
            !pago.origen?.hoja || !pago.origen?.celda || pago.advertencias?.length ||
            evidencia?.sector !== 'pagos' || evidencia.columnas_ocupadas?.monto !== true ||
            /\b(?:anticipo|parcial|diferencia (?:de )?tarifa|saldo (?:restante|pendiente)|reembolso|devolucion)\b/.test(S.normalizar(pago.texto_original)) ||
            !(totalExplicito || periodo && Number(periodo[1]) === r.cabana && Number(periodo[2]) === noches)) return null;
        return pago;
    }
    async function leerTarifasAirbnb(comp,cliente) {
        const tarifas = new Map();
        for (const x of comp.pagosDetalle) {
            const p = x.pago, r = x.reserva;
            if (medioLibro(p) !== 'airbnb_prepaid_card' || totalAlojamientoAirbnbLibro(r) !== p) continue;
            const destino = destinoConfirmacionAirbnb(comp,x);
            if (!comprobanteAirbnbAsociado(comp,x,destino) || !mismasFechas(r,destino) ||
                destino.tipo_estadia !== 'alojamiento' || destino.grupo_reserva_id ||
                comp.snapshot.estadias.filter(s => s.reserva_id === destino.reserva_id).length !== 1) continue;
            tarifas.set(p,{reserva_id:destino.reserva_id,estadia_id:destino.id,cabana:r.cabana,
                ingreso:r.fecha_checkin,salida:r.fecha_checkout,total_objetivo:p.monto,origen:p.origen});
        }
        const ids = [...new Set([...tarifas.values()].map(t=>t.reserva_id))], saldos = new Map();
        try {
            for (let i=0;i<ids.length;i+=50) for (const s of await paginas(() => cliente.from('vista_saldos_alojamiento_reserva')
                .select('reserva_id,total_alojamiento,pagado_alojamiento,saldo_alojamiento').in('reserva_id',ids.slice(i,i+50)), 'reserva_id'))
                saldos.set(s.reserva_id,s);
        } catch (_) { /* La tarjeta conserva la revisión si falta el saldo. */ }
        for (const t of tarifas.values()) {
            const s = saldos.get(t.reserva_id);
            if (s && [s.total_alojamiento,s.pagado_alojamiento,s.saldo_alojamiento]
                .every(n=>n != null && Number.isSafeInteger(Number(n)) && Number(n)>=0) &&
                Number(s.total_alojamiento) === Number(s.pagado_alojamiento) + Number(s.saldo_alojamiento))
                Object.assign(t,{total_actual:Number(s.total_alojamiento),pagado_actual:Number(s.pagado_alojamiento),saldo_actual:Number(s.saldo_alojamiento)});
        }
        return tarifas;
    }

    async function sesionComparacion(cliente) {
        const sesion = await cliente?.auth?.getSession?.();
        if (sesion?.error || !sesion?.data?.session) throw new Error("Inicia sesión en Proyecto H para comparar.");
        return sesion.data.session;
    }

    async function leerEstadiasSistema(cliente, {desde, hasta, focal, reservaIds, vinculosPDF} = {}) {
        const consultaEstadias = () => {
            let consulta=cliente.from("reserva_estadias")
                .select("id,reserva_id,fecha_ingreso,fecha_salida,estado_estadia,tipo_estadia,fullday_liberado_en,adultos,ninos,huespedes_total,mascotas,cabanas(numero),reservas(id,grupo_reserva_id,titular_nombre,titular_tipo_documento,titular_numero_documento,correo_contacto,telefono_contacto,estado_reserva,observaciones"+(vinculosPDF?",cloudbeds_id":"")+")");
            // El informe histórico sólo necesita el pequeño intervalo de sus cambios.
            // Los clientes de prueba/legacy sin estos filtros conservan el recorrido normal.
            if(reservaIds?.length)consulta=consulta.in('reserva_id',reservaIds);
            if(focal===true&&typeof consulta.lte==='function'&&typeof consulta.gte==='function'){
                consulta=consulta.lte('fecha_ingreso',hasta).gte('fecha_salida',desde);
            }
            return consulta;
        };
        const raw = await paginas(consultaEstadias);
        // El identificador se coteja sólo durante esta consulta. No se
        // incorpora al historial, al resultado ni a las referencias de cuenta.
        if(vinculosPDF)for(const e of raw){
            const id=String(e.reservas?.cloudbeds_id??'').trim();
            if(id)vinculosPDF.add(id);
        }

        return raw.map(e => ({
            id: e.id,
            reserva_id: e.reserva_id,
            grupo_reserva_id: e.reservas?.grupo_reserva_id,
            cabana: e.cabanas?.numero,
            titular: e.reservas?.titular_nombre,
            rut_documento: e.reservas?.titular_numero_documento,
            correo: e.reservas?.correo_contacto,
            telefono: e.reservas?.telefono_contacto,
            fecha_checkin: e.fecha_ingreso,
            fecha_checkout: e.fecha_salida,
            estado_operativo: e.estado_estadia,
            estado_reserva: e.reservas?.estado_reserva,
            tipo_estadia: e.tipo_estadia,
            fullday_liberado_en: e.fullday_liberado_en,
            adultos: e.huespedes_total>0 && !e.adultos ? null : e.adultos,
            ninos: e.huespedes_total>0 && !e.adultos ? null : e.ninos,
            huespedes_total:e.huespedes_total??null, mascotas: e.mascotas, observaciones: e.reservas?.observaciones,
            tipo_documento: e.reservas?.titular_tipo_documento
        }));
    }

    function asociarEstadiasComparacion(validas, system) {
        // Reserve only exact, unequivocal 1↔1 stays before offering looser candidates.
        // This prevents an exact stay from also appearing as a possible match for another Libro row.
        const propuestasExactas = validas.map((libro, indice) => {
            const candidatas = system.filter(s => puntuarCandidato(libro, s).segura);
            return candidatas.length === 1 && candidatas[0].id ? { indice, sistema: candidatas[0] } : null;
        }).filter(Boolean);
        const usosExactos = new Map();
        propuestasExactas.forEach(x => usosExactos.set(x.sistema.id, (usosExactos.get(x.sistema.id) || 0) + 1));
        const exactas = new Map(propuestasExactas.filter(x => usosExactos.get(x.sistema.id) === 1)
            .map(x => [x.indice, x.sistema]));
        const estadiasConsumidas = new Set([...exactas.values()].map(s => s.id));

        const resultados = validas.map((r, indice) => {
            const exacta = exactas.get(indice);
            const disponibles = system.filter(s => !estadiasConsumidas.has(s.id));
            let asociacion = exacta
                ? { estado: "asociada", sistema: exacta, categoria: "coincide", confianza: "alta" }
                : asociarConservador(r, disponibles);
            if (!exacta && asociacion.estado === "sin_coincidencia") {
                const previa = asociarConservador(r, system);
                if (previa.estado !== "sin_coincidencia") {
                    asociacion = {...previa, estado: "ambigua", candidatosDetalle: [], candidatos: []};
                    delete asociacion.sistema;
                }
            }
            return {
                libro: r,
                ...asociacion,
                diferencias: [],
                pagosComparacion: [],
                serviciosComparacion: [], notasComparacion: []
            };
        });

        // One system stay cannot satisfy two different source rows silently.
        const usos = new Map();
        for (const r of resultados.filter(x => x.sistema)) usos.set(r.sistema.id, (usos.get(r.sistema.id) || 0) + 1);
        for (const r of resultados.filter(x => x.sistema && usos.get(x.sistema.id) > 1)) {
            r.estado = "ambigua"; r.categoria = "ambiguo"; r.confianza = "baja";
            r.pregunta = "Dos filas del Libro apuntan a la misma estadía: ¿son un duplicado o reservas independientes?";
            r.candidatosDetalle = [r.sistema]; delete r.sistema;
        }

        return resultados;
    }

    async function compararSistema(reservas, cliente, q = {}, vinculosPDF) {
        const detectadasLibro = Array.isArray(reservas) ? reservas.length : 0;
        let validas = (reservas || []).map(normalizarReservaComparacion).filter(esReservaValida);
        const desde = q.desde || validas.map(r => r.fecha_checkin).filter(Boolean).sort()[0];
        const hasta = q.hasta || validas.map(r => r.fecha_checkout).filter(Boolean).sort().at(-1);
        if (!desde || !hasta) throw new Error("No pude determinar el intervalo para comparar con Proyecto H.");
        const completas=validas.filter(r=>r.tramos_mensuales?.length);
        const desdeLectura=[desde,...completas.map(r=>r.fecha_checkin)].sort()[0];
        const hastaLectura=[hasta,...completas.map(r=>r.fecha_checkout)].sort().at(-1);
        const sesion = await sesionComparacion(cliente);
        const reservaInforme = q.incluirFinanzas !== false && q.reservaPagoCloudbeds;
        const leerCargosInforme = reservaInforme && D && validas.some(r =>
            [...r.pagos, ...r.pagos_sin_asociacion].some(p => D.aplicacionesLibro(p).length));
        // La verificación global de duplicados y las estadías son lecturas
        // independientes. Los informes focalizados también conocen sus cargos.
        const [systemAll, pagos, finanzasInforme, cargosAlojamiento] = await Promise.all([
            leerEstadiasSistema(cliente, {desde:desdeLectura, hasta:hastaLectura, focal:q.focal, vinculosPDF}),
            q.incluirFinanzas !== false && (validas.length || q.por_fecha_pago || reservaInforme) ? leerPagosSistema(cliente) : [],
            leerCargosInforme ? leerFinanzasServicios(cliente, [reservaInforme]) : null,
            reservaInforme && q.pagoAlojamientoCloudbeds ? leerCargosAlojamiento(cliente, reservaInforme) : null
        ]);
        const usuario = sesion.user.id;
        const system = systemAll.filter(candidatoElegible);

        validas = validas.map(reserva => resolverGeometriaConProyectoH(reserva, system));
        const visiblesRango = system.filter(s =>
            s.fecha_checkin <= hasta && s.fecha_checkout >= desde &&
            !/cancelad|no.?show/.test(S.normalizar(s.estado_operativo)) &&
            !/cancelad|no.?show/.test(S.normalizar(s.estado_reserva))
        );
        const reservasSistema = new Set(visiblesRango.map(s => s.reserva_id).filter(Boolean));

        if (!validas.length) {
            const pagosPeriodo = q.por_fecha_pago ? pagos : [];
            const vacio = [];
            vacio.meta = {
                libro: 0,
                libro_detectadas: detectadasLibro,
                proyecto: reservasSistema.size,
                asociadas: 0,
                faltantes: 0,
                ambiguas: 0,
                con_diferencias: 0,
                pagos_faltantes: 0,
                pagos_revisar: 0,
                servicios_revisar: 0
            };
            vacio.grupos = [];
            vacio.pagosDetalle = [];
            vacio.serviciosDetalle = [];
            vacio.snapshot = { estadias: system, estadias_todas: systemAll, pagos: pagosPeriodo.filter(pagoSistemaVigente), pagos_todos: pagosPeriodo, finanzas: null,
                efectivo_aplicado: null };
            return vacio;
        }

        const resultados = asociarEstadiasComparacion(validas, system);
        await leerReagendas(resultados, cliente);
        // Diagnóstico de lectura: una cancelada/No-show no es una asociación
        // operativa ni un destino para writes, pero tampoco debe parecer ausente.
        for (const item of resultados.filter(x => x.estado === 'sin_coincidencia')) {
            const cerradas = systemAll.filter(s => /cancelad|cancelled|canceled|no[\s_-]*show/.test(S.normalizar(`${s.estado_reserva} ${s.estado_operativo}`)) &&
                puntuarCandidato(item.libro,s).segura);
            if (cerradas.length === 1) {
                item.proyectoNoActivo = cerradas[0];
                item.pregunta = `La estadía existe en Proyecto H con estado ${cerradas[0].estado_operativo || cerradas[0].estado_reserva}. Está excluida de las asociaciones operativas; requiere revisión manual.`;
            } else if (cerradas.length > 1) item.pregunta = 'Hay varias estadías canceladas o No-show compatibles en Proyecto H; requiere revisión manual.';
        }
        const ids = [...new Set(resultados.filter(r => r.estado === "asociada").map(r => r.sistema.reserva_id))];
        const pagosVigentes = pagos.filter(pagoSistemaVigente);
        let capacidadTransferencias = false, capacidadGlosaSinNombre = false;
        if (resultados.some(r => [...(r.libro.pagos || []),...(r.libro.pagos_sin_asociacion || [])].some(p => S.evidenciaTransferencia?.(p)?.valida))) {
            try {
                const respuesta = await cliente.rpc('haiku_libro_transferencias_capacidad_v2',{});
                capacidadTransferencias = !respuesta.error && respuesta.data?.version === 2 && respuesta.data?.confirmacion_final === true;
                capacidadGlosaSinNombre = capacidadTransferencias && respuesta.data?.glosa_sin_nombre === true;
            } catch (_) { /* Contrato ausente: mantener revisión, sin escritura. */ }
        }
        const resolucionesPago = resolverPagosExistentes(resultados, pagos, capacidadTransferencias, capacidadGlosaSinNombre, systemAll);
        const leerServicios = async () => {
            if (q.incluirServicios === false) return [];
            if (finanzasInforme?.disponible && ids.length === 1 && ids[0] === reservaInforme) return finanzasInforme.servicios;
            const servicios = [];
            for (let i = 0; i < ids.length; i += 50) {
                const grupo = ids.slice(i, i + 50);
                servicios.push(...await paginas(() => cliente.from("servicios")
                    .select("id,reserva_id,estadia_id,catalogo_servicio_id,recurso_id,fecha_servicio,hora_inicio,hora_fin,estado_servicio,total,cantidad,personas,tipo_cobro,precio_unitario_aplicado,monto_adicional,observaciones,actualizado_en,libro_revision_admin_v1,libro_resolucion_manual_v1,catalogo_servicios(codigo,nombre,categoria)")
                    .in("reserva_id", grupo)));
            }
            return servicios;
        };
        const [servicios] = await Promise.all([leerServicios(),q.incluirFinanzas !== false
            ? verificarPagosDeBloque(resultados,reservas || [],systemAll,pagos,resolucionesPago,cliente) : null]);

        const motorServicios = root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2;
        // La comparación operativa ya consulta los servicios y notas de cada
        // candidato. Las altas sin historial de retiros no necesitan otra lectura.
        const operativa = (q.serviciosOperativos === true ||
            q.incluirServicios !== false && q.incluirFinanzas !== false && q.focal !== true) &&
            typeof motorServicios?.compararReservas === 'function'
            ? await motorServicios.compararReservas(validas, {desde, hasta}, cliente, system.map(s=>({
                id:s.id,reserva_id:s.reserva_id,cabana_numero:s.cabana,titular_nombre:s.titular,
                titular_numero_documento:s.rut_documento,correo_contacto:s.correo,telefono_contacto:s.telefono,
                fecha_ingreso:s.fecha_checkin,fecha_salida:s.fecha_checkout,tipo_estadia:s.tipo_estadia,
                estado_estadia:s.estado_operativo,estado_reserva:s.estado_reserva}))) : null;
        if (operativa && !Array.isArray(operativa.items))
            throw new Error('La revisión de servicios y notas está incompleta. No se concluye que esté conciliada.');
        const porReservaOperativa = new Map(validas.map(r => [r, []]));
        for (const item of operativa?.items || []) {
            if (!porReservaOperativa.has(item.reserva))
                throw new Error('La revisión operativa no pertenece a las reservas consultadas.');
            porReservaOperativa.get(item.reserva).push(item);
        }

        for (const result of resultados) {
            const r = result.libro;
            if (operativa) {
                for (const item of porReservaOperativa.get(r)) {
                    const identidadSegura = result.estado === 'asociada' &&
                        item.asociacion?.estado === 'asociada' &&
                        item.asociacion.sistema.reserva_id === result.sistema.reserva_id &&
                        item.asociacion.sistema.id === result.sistema.id;
                    const estado = !identidadSegura ? 'revisar' : item.estado === 'existente' ? 'en_sistema' :
                        item.estado === 'listo' ? 'faltante' : item.servicio_existente ? 'diferente' : 'revisar';
                    const detalle = { estado, canonico:true, item_id:item.item_id, reserva:r,
                        ingresoPendiente:identidadSegura && motorServicios.esOperacionPorIngresar?.(item) === true,
                        servicio:item.servicio, texto:item.texto, sistema:item.servicio_existente,
                        lectura:{nombre:item.mapa?.nombre,fecha:item.fecha,hora:item.hora,
                            cantidad:item.payload?.cantidad,cortesia:item.payload?.tipo_cobro==='cortesia',
                            razones:item.razones || []},
                        finanzas:item.finanzas_existente,
                        razon: !identidadSegura ? 'La asociación de la reserva requiere revisión antes de incorporar.' :
                            item.razones?.join(' · ') || (estado === 'en_sistema' ? 'Ya existe en Proyecto H.' : 'Preparado para incorporar.'),
                        estado_operativo:item.estado };
                    (item.kind === 'nota' ? result.notasComparacion : result.serviciosComparacion).push(detalle);
                }
            }

            if (result.estado !== "asociada") {
                const motivos = [result.pregunta || (result.estado === 'sin_coincidencia'
                    ? 'No hay una reserva asociada en Proyecto H para este pago.'
                    : 'Comprueba qué reserva de Proyecto H corresponde a este pago.')];
                result.pagosComparacion.push(...[...r.pagos, ...r.pagos_sin_asociacion]
                    .map(pago => ({ estado:'revisar', pago, reserva:r, motivos })));
                if (!operativa) result.serviciosComparacion.push(...r.servicios.map(s => ({ estado: result.estado === "sin_coincidencia" ? "con_reserva_faltante" : "revisar", servicio: s, reserva: r })));
                continue;
            }

            const s = result.sistema;
            for (const key of ["cabana", "fecha_checkin", "fecha_checkout", "correo"]) {
                const a = key === "cabana" ? Number(r[key]) : S.normalizar(r[key]);
                const b = key === "cabana" ? Number(s[key]) : S.normalizar(s[key]);
                if (r[key] && s[key] && a !== b) result.diferencias.push(`${key}: Libro «${r[key]}» / Proyecto H «${s[key]}»`);
            }
            if (r.rut_documento && s.rut_documento && documentoCanon(r.rut_documento, r.tipo_documento || s.tipo_documento) !== documentoCanon(s.rut_documento, s.tipo_documento)) {
                result.diferencias.push(`RUT/documento: Libro «${r.rut_documento}» / Proyecto H «${s.rut_documento}»`);
            }
            if (r.telefono && s.telefono && !telefonoCompatible(r.telefono, s.telefono)) {
                result.diferencias.push(`telefono: Libro «${r.telefono}» / Proyecto H «${s.telefono}»`);
            }
            if (!estadoEstadiaCompatible(r.estado_operativo, s.estado_operativo)) {
                result.diferencias.push(`estado de estadía: Libro «${r.estado_operativo}» / Proyecto H «${s.estado_operativo}»`);
            }
            if (/cancelad|reembols/.test(S.normalizar(s.estado_reserva))) {
                result.diferencias.push(`Proyecto H figura ${s.estado_reserva}; revisar con la reserva visible en el Libro.`);
            }

            const registrarPago = p => {
                const resolucion = resolucionesPago.get(p) || { estado:ESTADOS_RESOLUCION_PAGO.AMBIGUO,
                    motivos:['No existe una resolución financiera canónica.'], diferencias:[] };
                const base = { pago:p, reserva:r, resolucionPago:resolucion, diferencias:resolucion.diferencias || [] };
                if (resolucion.estado === ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO && resolucion.pagoSistema) {
                    result.pagosComparacion.push({ ...base, estado:'en_sistema', sistema:resolucion.pagoSistema,
                        coincidencia_canonica:true,
                        coincidencia_distribucion_persistida:resolucion.evidencia === 'distribucion_persistida' || undefined,
                        coincidencia_fuerte:['identificador_fuerte','recibo_webpay_historico'].includes(resolucion.evidencia) || undefined,
                        coincidencia_debil:['firma_financiera_unica','referencia_normalizada','identidad_persistida','fallback_legacy']
                            .includes(resolucion.evidencia) || undefined });
                    return;
                }
                if (resolucion.estado === ESTADOS_RESOLUCION_PAGO.NUEVO_SEGURO) {
                    result.pagosComparacion.push({ ...base, estado:'nuevo_seguro' });
                    return;
                }
                if (resolucion.estado === ESTADOS_RESOLUCION_PAGO.CONFLICTO && resolucion.pagoSistema?.id &&
                    pagoConfirmadoSistema(resolucion.pagoSistema) &&
                    resolucion.pagoSistema.reserva_id === s.reserva_id && resolucion.diferencias?.length) {
                    result.pagosComparacion.push({ ...base, estado:'diferente', sistema:resolucion.pagoSistema });
                    resolucion.diferencias.forEach(diferencia=>result.diferencias.push(`Pago del Libro: ${diferencia}.`));
                    return;
                }
                result.pagosComparacion.push({ ...base, estado:'revisar',
                    motivos:resolucion.motivos || p.advertencias || [] });
            };
            r.pagos.forEach(registrarPago);
            r.pagos_sin_asociacion.forEach(registrarPago);

            // Compatibilidad de consumidores headless sin el módulo operativo.
            // La pantalla mensual no usa este criterio si dispone del motor común.
            if (!operativa) for (const service of r.servicios) {
                const conceptoLibro=S.normalizar(service.concepto).replace(/_/g," ");
                const candidatas=servicios.filter(x=>x.reserva_id===s.reserva_id &&
                    !/cancelad|no.?show|anulad/.test(S.normalizar(x.estado_servicio)) &&
                    S.normalizar([x.catalogo_servicios?.codigo,x.catalogo_servicios?.nombre].filter(Boolean).join(' ')).replace(/_/g,' ').includes(conceptoLibro));
                const diferenciasServicio=x=>{
                    const diferencias=[];
                    const horaSistema=String(x.hora_inicio||'').slice(0,5);
                    if(service.hora&&horaSistema&&service.hora!==horaSistema)diferencias.push(`Horario: Proyecto H ${horaSistema} / Libro ${service.hora}`);
                    if(service.monto!=null&&x.total!=null&&Number(service.monto)!==Number(x.total))diferencias.push(`Monto: Proyecto H ${x.total} / Libro ${service.monto}`);
                    return diferencias;
                };
                const exactas=candidatas.filter(x=>!diferenciasServicio(x).length);
                if(exactas.length){
                    result.serviciosComparacion.push({estado:'en_sistema',servicio:service,sistema:exactas[0],reserva:r,razon:'Ya existe y coincide en Proyecto H.'});
                }else if(candidatas.length===1){
                    const diferencias=diferenciasServicio(candidatas[0]);
                    result.serviciosComparacion.push({estado:'diferente',servicio:service,sistema:candidatas[0],reserva:r,diferencias,
                        razon:diferencias.join(' · ')||'Existe en Proyecto H, pero sus datos operativos requieren revisión.'});
                    result.diferencias.push(`Servicio ${service.concepto} con diferencias: ${diferencias.join('; ')||'revisar datos operativos'}.`);
                }else if(!candidatas.length){
                    result.serviciosComparacion.push({estado:'faltante',servicio:service,reserva:r,razon:'Falta en Proyecto H.'});
                    result.diferencias.push(`Servicio mencionado sin coincidencia por concepto: ${service.concepto}.`);
                }else{
                    result.serviciosComparacion.push({estado:'revisar',servicio:service,reserva:r,razon:'Requiere revisión: existen varias coincidencias posibles en Proyecto H.'});
                }
            }
        }

        const snapshotEfectivoAplicado = await reconciliarEfectivosAplicados(resultados, pagos, servicios, cliente);

        for (const fila of resultados.filter(f => f.reagendaConfirmada)) {
            Object.assign(fila,{estado:'asociada', sistema:fila.reservaActiva, categoria:'reagenda_confirmada',
                confianza:'alta', pregunta:null});
        }
        const grupos = agruparComparacion(resultados);
        const movimientos = resultados.flatMap(r => r.pagosComparacion);
        for (const x of movimientos.filter(x => ['nuevo_seguro','revisar'].includes(x.estado) && pagoTieneIdentificadorFuerte(x.pago))) {
            const conflictos = movimientos.filter(y => y !== x &&
                pagoCoincide(x.pago, { ...y.pago, datos_origen: { bovtar: y.pago.bovtar } }) &&
                (Number(x.pago.monto) !== Number(y.pago.monto) || x.pago.moneda !== y.pago.moneda || claveReserva(x.reserva) !== claveReserva(y.reserva)));
            if (!conflictos.length) continue;
            x.estado = 'revisar';
            const cabanas = [...new Set([x,...conflictos].map(m => Number(m.reserva.cabana)).filter(Boolean))].sort((a,b)=>a-b);
            const ubicacion = cabanas.length > 1 ? ' en ' + cabanas.map(n => 'CAB '+n).join(', ') : '';
            x.motivos = [`El Libro repite el identificador del comprobante${ubicacion}. Comprueba el total y la distribución original.`,
                ...(x.motivos || []).filter(m => m !== 'No existe una correspondencia financiera única y confirmada.')];
        }
        const pagosUnicos = new Map();
        for (const x of resultados.flatMap(r => r.pagosComparacion)) {
            const key = `${x.reserva.id || claveReserva(x.reserva)}|${source(x.pago?.origen)}|${JSON.stringify(x.pago)}|${x.estado}`;
            if (!pagosUnicos.has(key)) pagosUnicos.set(key, x);
        }
        const serviciosUnicos = serviciosComparacionUnicos(resultados.flatMap(r => r.serviciosComparacion));

        let snapshotFinanciero = null;
        if (D) {
            const reservaSistemaPorLibro = new Map(resultados
                .filter(resultado => resultado.estado === "asociada" && resultado.sistema?.reserva_id)
                .map(resultado => [claveReserva(resultado.libro), resultado.sistema.reserva_id]));
            const estadiaSistemaPorLibro = new Map(resultados
                .filter(resultado => resultado.estado === "asociada" && resultado.sistema?.id)
                .map(resultado => [claveReserva(resultado.libro), resultado.sistema.id]));
            const candidatosDestino = [...pagosUnicos.values()].filter(item =>
                item.estado !== "en_sistema" && (esPagoMixto(item.pago) || D.aplicacionesLibro(item.pago).length > 0));
            const candidatosAlojamiento=[...pagosUnicos.values()].filter(item=>item.estado!=='en_sistema'&&item.pago.concepto_alojamiento==='diferencia_tarifa');
            const existentesAlojamiento=[...pagosUnicos.values()].filter(item=>item.estado==='en_sistema'&&
                item.pago.tipo_movimiento==='alojamiento'&&item.sistema?.id);
            const idsDestino = [...new Set([...candidatosDestino,...candidatosAlojamiento,...existentesAlojamiento]
                .map(item => reservaSistemaPorLibro.get(claveReserva(item.reserva))).filter(Boolean))];
            const reutilizarEfectivo=snapshotEfectivoAplicado?.disponible&&idsDestino.length&&q.incluirServicios!==false&&
                idsDestino.every(id=>snapshotEfectivoAplicado.reserva_ids.includes(id));
            snapshotFinanciero = finanzasInforme && idsDestino.length === 1 && idsDestino[0] === reservaInforme
                ? finanzasInforme : reutilizarEfectivo ? {...snapshotEfectivoAplicado,servicios,pagos}
                    : await leerFinanzasServicios(cliente, idsDestino);
            if(snapshotFinanciero?.disponible&&existentesAlojamiento.length){
                const ids=[...new Set(existentesAlojamiento.map(x=>x.sistema.id))];
                const relacionados=[...ids,...pagos.filter(p=>ids.includes(p.pago_origen_id)&&p.estado==='confirmado'&&p.tipo_movimiento==='devolucion').map(p=>p.id)];
                try{
                    // La conciliación histórica ya leyó todos estos pagos; conserva su cobertura.
                    snapshotFinanciero.aplicaciones_pagos_existentes=snapshotEfectivoAplicado?.disponible&&
                        relacionados.every(id=>snapshotEfectivoAplicado.pago_ids.includes(id))
                        ? snapshotEfectivoAplicado.aplicaciones_por_pago
                        : await paginas(()=>cliente.from('pago_aplicaciones')
                            .select('id,pago_id,cargo_id,monto_aplicado').in('pago_id',relacionados).order('id'));
                    snapshotFinanciero.cobertura_pagos_existentes=ids;
                }catch(_){snapshotFinanciero.cobertura_pagos_existentes=[];}
            }
            const serviciosAplicados = [];
            for (const item of candidatosDestino) {
                item.reserva_sistema_id = reservaSistemaPorLibro.get(claveReserva(item.reserva)) || null;
                const coincidencia = candidatoServicioAplicado(item.pago, item.reserva_sistema_id, pagos);
                if (coincidencia.sospechoso) item.estado = "revisar";
                item.destinoFinanciero = D.resolverTransaccion(item.pago, item.reserva_sistema_id,
                    snapshotFinanciero, item.sistema || coincidencia.candidato || null,
                    {estadiaId:estadiaSistemaPorLibro.get(claveReserva(item.reserva)),
                        asociado:item.reserva.pagos.includes(item.pago) && item.resolucionPago?.evidencia === 'identificador_nuevo'});
                if (esPagoMixto(item.pago)) {
                    item.estado = 'revisar';
                    item.motivos = motivosDestinoFinanciero(item.destinoFinanciero);
                    continue;
                }
                if (q.por_fecha_pago && item.estado === 'nuevo_seguro' && item.destinoFinanciero?.estado === 'revision') {
                    item.estado = 'revisar';
                    item.motivos = item.destinoFinanciero.aplicaciones
                        .filter(a => !['destino_unico','ya_aplicada'].includes(a.estado))
                        .map(a => [a.concepto,a.motivo].filter(Boolean).join(' · '));
                    if (!item.motivos.length) item.motivos.push(item.destinoFinanciero.motivo);
                }
                if (!coincidencia.candidato || item.destinoFinanciero?.estado !== "ya_aplicada") continue;
                const aplicacionesLibro = D.aplicacionesLibro(item.pago);
                const aplicacionesPago = (snapshotFinanciero?.aplicaciones || [])
                    .filter(aplicacion => aplicacion.pago_id === coincidencia.candidato.id);
                const aplicacionResuelta = item.destinoFinanciero.aplicaciones?.[0];
                const aplicacionSistema = aplicacionesPago[0];
                const cargo = (snapshotFinanciero?.cargos || []).find(x => x.cargo_id === aplicacionSistema?.cargo_id);
                if (aplicacionesLibro.length !== 1 || aplicacionesPago.length !== 1 ||
                    Number(aplicacionSistema?.monto_aplicado) !== Number(item.pago.monto) ||
                    aplicacionResuelta?.estado !== "ya_aplicada" || aplicacionResuelta.cargo_id !== aplicacionSistema?.cargo_id ||
                    cargo?.reserva_id !== item.reserva_sistema_id || cargo?.estadia_id !== estadiaSistemaPorLibro.get(claveReserva(item.reserva)) ||
                    cargo?.tipo_cargo !== "servicio") continue;
                serviciosAplicados.push({ item, pago: coincidencia.candidato });
            }
            const pagosReutilizados = new Set(serviciosAplicados.filter((propuesta, indice, todas) =>
                todas.some((otra, otroIndice) => otroIndice !== indice && otra.pago.id === propuesta.pago.id))
                .map(propuesta => propuesta.pago.id));
            for (const propuesta of serviciosAplicados) {
                if (pagosReutilizados.has(propuesta.pago.id)) continue;
                Object.assign(propuesta.item, {
                    estado: "en_sistema",
                    sistema: propuesta.pago,
                    resolucionPago:{ estado:ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO,
                        pagoSistema:propuesta.pago, evidencia:'aplicacion_servicio_verificada', motivos:[], diferencias:[] },
                    coincidencia_aplicacion_servicio: true,
                    diferencias: [...new Set([...(propuesta.item.diferencias || []),
                        "Pago de servicio existente verificado por identificador y aplicación."])]
                });
            }
        }

        resultados.snapshot = { capacidadTransferencias, capacidadGlosaSinNombre, estadias: system, estadias_todas:systemAll, pagos: pagosVigentes, pagos_todos:pagos, finanzas: snapshotFinanciero, cargosAlojamiento,
            efectivo_aplicado: snapshotEfectivoAplicado, servicios };
        resultados.grupos = grupos;
        resultados.pagosDetalle = [...pagosUnicos.values()];
        if (q.por_fecha_pago) {
            const pertinente = x => fechaEnPeriodo(x.pago.fecha_comprobante || x.pago.fecha_bloque,q);
            resultados.pagosFueraPeriodo = resultados.pagosDetalle.filter(x => !pertinente(x) && filtrar(x.reserva,q));
            resultados.pagosDetalle = resultados.pagosDetalle.filter(pertinente);
        }
        if (q.incluirFinanzas !== false) resultados.snapshot.tarifasAirbnb = await leerTarifasAirbnb(resultados,cliente);
        resultados.serviciosDetalle = serviciosUnicos;
        resultados.soloPagos=Boolean(q.solo_pagos||q.por_fecha_pago);
        resultados.criterioServiciosNotas = operativa ? 'operativo_v2' : 'no_disponible';
        resultados.notasDetalle = resultados.flatMap(r => r.notasComparacion);
        resultados.cambiosLibro = cambiosComparacionLibro(resultados);
        resultados.meta = {
            libro: grupos.length,
            estadias_libro: validas.length,
            libro_detectadas: detectadasLibro,
            proyecto: reservasSistema.size,
            asociadas: grupos.filter(g => g.estado === "asociada").length,
            faltantes: grupos.filter(g => g.estado === "sin_coincidencia").length,
            ambiguas: grupos.filter(g => g.estado === "ambigua").length,
            con_diferencias: resultados.filter(g => g.estado === "asociada" && g.diferencias.length).length,
            pagos_faltantes: resultados.pagosDetalle.filter(x => x.estado === "nuevo_seguro").length,
            pagos_revisar: resultados.pagosDetalle.filter(x => x.estado === "revisar" || x.estado === "diferente").length,
            servicios_revisar: serviciosUnicos.filter(x => operativa ? ['revisar','diferente'].includes(x.estado) : x.estado !== "en_sistema").length,
            ...(operativa ? {
                servicios_preparables: serviciosUnicos.filter(x => x.estado === 'faltante').length,
                notas_preparables: resultados.notasDetalle.filter(x => x.estado === 'faltante').length,
                notas_revisar: resultados.notasDetalle.filter(x => x.estado === 'revisar').length
            } : {})
        };
        // El rótulo de un pago existente procede del MISMO plan que abre
        // Preparar incorporación. Una actualización no es un pago faltante.
        if (operativa) {
            const planPagos = crearPlanIncorporacion(validas, resultados);
            const itemsPagos = new Map(planPagos.items.map(i => [i.id, i]));
            for (const movimiento of resultados.pagosDetalle) {
                const item = itemsPagos.get(idMovimientoIncorporacion(movimiento));
                if (item?.payload?.tipo === 'pago_actualizar') movimiento.actualizacionExistente = {
                    cambios:item.cambios || [], motivos:item.motivos || [], categoria:item.categoria
                };
            }
            resultados.meta.pagos_actualizar = resultados.pagosDetalle.filter(x => x.actualizacionExistente).length;
            resultados.meta.pagos_revisar = resultados.pagosDetalle.filter(x => !x.actualizacionExistente && ['revisar','diferente'].includes(x.estado)).length;
        }
        usuariosComparacion.set(resultados,usuario);
        return resultados;
    }

    // La preparacion sigue siendo pura. La escritura ocurre solo por la RPC atomica
    // y despues de una segunda revalidacion iniciada por el boton de confirmacion.
    const ESCRITURA_LIBRO = true;
    const CATEGORIAS_GUARDABLES = ['nuevas', 'estadias', 'pagos', 'actualizaciones', 'cambios_detectados'];
    const estadoLibro = r => ['hospedada','checked_out'].includes(r.estado_operativo) ? r.estado_operativo :
        r.estado_confirmacion === 'confirmada_por_color' ? 'confirmada' : r.estado_confirmacion === 'pendiente_por_color' ? 'pendiente' :
        r.estado_operativo === 'sin_checkin' ? 'confirmada' : undefined;
    const prioridadEstadoEstadia = Object.freeze({ pendiente:0, confirmada:1, hospedada:2, checked_out:3 });
    function estadoLibroActualizable(r, estadoActual) {
        const propuesto = estadoLibro(r);
        if (!propuesto) return undefined;
        const actual = S.normalizar(estadoActual);
        if (actual in prioridadEstadoEstadia && propuesto in prioridadEstadoEstadia &&
            prioridadEstadoEstadia[propuesto] < prioridadEstadoEstadia[actual]) return undefined;
        return propuesto;
    }
    const etiquetasActualizacion = { titular_nombre:'Nombre', titular_numero_documento:'RUT/pasaporte', titular_tipo_documento:'Tipo de documento',
        correo_contacto:'Correo', telefono_contacto:'Teléfono', observaciones:'Notas y detalles del Libro', estado_reserva:'Estado de reserva',
        cabana_numero:'Cabaña', fecha_ingreso:'Check-In', fecha_salida:'Check-Out', tipo_estadia:'Tipo de estadía', adultos:'Adultos', ninos:'Niños', mascotas:'Mascotas',
        estado_estadia:'Estado de estadía', monto:'Monto', moneda:'Moneda', medio_pago:'Medio de pago', fecha_pago:'Fecha de pago',
        folio:'Folio', codigo_autorizacion:'CodAut', bovtar:'BOVTAR', bove:'BOVE', referencia_externa:'Glosa', concepto_libro:'Concepto del Libro' };
    function parcheLibro(actual, propuesto) {
        const antes = {}, despues = {}, cambios = [];
        for (const [k,v] of Object.entries(propuesto)) {
            if (v === undefined || v === null || v === '' || v === 'no_determinado') continue;
            if (k === 'titular_nombre' && S.mismaPersona(actual[k],v)) continue;
            if (k === 'titular_numero_documento' ? documentoCanon(actual[k], actual.titular_tipo_documento) === documentoCanon(v, propuesto.titular_tipo_documento || actual.titular_tipo_documento) : S.normalizar(actual[k]) === S.normalizar(v)) continue;
            antes[k] = actual[k] ?? null; despues[k] = v;
            cambios.push({ campo: etiquetasActualizacion[k] || k, anterior: actual[k] ?? null, libro: v });
        }
        return { antes, despues, cambios };
    }
    // Solo se comparan cantidades disponibles. Nunca sustituir un desglose
    // conocido por un total, ni componer un desglose con dos fuentes distintas.
    function conflictoHuespedes(r,s,{compararDesgloses=false}={}) {
        if(r?.ocupacion_contradictoria) return 'Las cantidades de huéspedes del Libro se contradicen.';
        // Un cambio explícito de edades conserva su circuito de aprobación.
        // Una cifra sin edades nunca da permiso para reescribir el desglose.
        if (!compararDesgloses && r.adultos>0 && s?.adultos>0 && !r.huespedes_total && !s.huespedes_total) return null;
        const libro = S.totalPersonas(r), sistema = S.totalPersonas(s);
        if (libro && sistema && libro!==sistema)
            return 'El Libro indica '+libro+' huéspedes y Proyecto H indica '+sistema+'. Comprueba cuántos llegan antes de modificar la ocupación.';
        return null;
    }
    function ocupacionVisible(r) {
        const total=S.totalPersonas(r);
        if (r.ocupacion_contradictoria) return 'Revisar ocupación';
        if (!total && r.huespedes_grupo) return r.huespedes_grupo+' en el grupo · Sin reparto';
        if (!total) return 'Sin dato';
        const detalle=r.adultos>0?' · '+r.adultos+' ad. · '+(r.ninos??0)+' niñ.':' · Sin desglose';
        return total+(total===1?' huésped':' huéspedes')+detalle+(r.huespedes_grupo?' de '+r.huespedes_grupo+' en el grupo':'');
    }
    function actualizacionReservaLibro(r, s) {
        const original = [r.texto_original, ...(r.notas_importantes || []), ...(r.pagos_pendientes || []),
            ...(r.servicios || []).map(x => x.texto_original)].filter(Boolean);
        const notas = [...new Set(original)].join('\n').replace(/\[\/?DATOS DEL LIBRO\]/g, '');
        const lecturaNotas=!r._omitirActualizacionNotas&&(r.texto_original!=null||Array.isArray(r.notas_importantes)&&Array.isArray(r.pagos_pendientes));
        const partes=separarObservacionesLibro(s.observaciones),actuales=new Set(fragmentosReservaLibro(r).map(claveFragmentoObservacion));
        const evidencia=new Set((r._evidenciaNotasLibroAnterior||[]).map(claveFragmentoObservacion));
        const incompletas=partes.incompletos.flatMap(fragmentosObservaciones);
        const antiguas=incompletas.filter(x=>!actuales.has(claveFragmentoObservacion(x)));
        const revisionNotas=lecturaNotas&&!partes.bloques.length&&antiguas.length&&!antiguas.some(x=>evidencia.has(claveFragmentoObservacion(x)))
            ?'El bloque tiene un marcador abierto y el origen del fragmento antiguo es incierto. Falta evidencia de la versión anterior del Libro; la corrección no está aplicada.':null;
        const retirarAnterior=r._observacionesLibroParcial?[]:incompletas.filter(x=>evidencia.has(claveFragmentoObservacion(x))&&!actuales.has(claveFragmentoObservacion(x)));
        const observaciones = lecturaNotas&&!revisionNotas?unirObservacionesLibro(s.observaciones, [notas], {
            conservarAnteriores:!!r._observacionesLibroParcial,
            retirar:[...r._observacionesLibroParcial?.retirar||[],...retirarAnterior],evidenciaAnterior:r._evidenciaNotasLibroAnterior||[]
        }):undefined;
        const docCambio = r.rut_documento && documentoCanon(r.rut_documento, r.tipo_documento || s.tipo_documento) !== documentoCanon(s.rut_documento, s.tipo_documento);
        // El color del Libro puede confirmar un estado posterior, pero nunca debe
        // deshacer automáticamente un check-in o checkout ya registrado.
        const estado = estadoLibroActualizable(r, s.estado_operativo);
        const reserva = parcheLibro({ titular_nombre:s.titular, titular_numero_documento:s.rut_documento, titular_tipo_documento:s.tipo_documento,
            correo_contacto:s.correo, telefono_contacto:s.telefono, observaciones:s.observaciones, estado_reserva:s.estado_reserva },
            { titular_nombre:r.titular, titular_numero_documento:S.normalizarDocumento(r.rut_documento, r.tipo_documento),
                titular_tipo_documento:docCambio ? (r.tipo_documento || (/^\d{1,2}(?:\.?\d{3}){2}-?[\dkK]$/.test(r.rut_documento) ? 'rut' : /[a-z]/i.test(r.rut_documento) ? 'pasaporte' : 'documento')) : undefined,
                correo_contacto:r.correo, telefono_contacto:r.telefono,
                observaciones });
        const estadia = parcheLibro({ cabana_numero:s.cabana, fecha_ingreso:s.fecha_checkin, fecha_salida:s.fecha_checkout,
            tipo_estadia:s.tipo_estadia === 'full_day' ? 'fullday' : s.tipo_estadia, adultos:S.soloTotal(s)?0:s.adultos, ninos:S.soloTotal(s)?0:s.ninos, mascotas:s.mascotas, estado_estadia:s.estado_operativo },
            { cabana_numero:r.cabana, fecha_ingreso:r.fecha_checkin, fecha_salida:r.fecha_checkout,
                tipo_estadia:r.tipo_estadia === 'full_day' ? 'fullday' : r.tipo_estadia, adultos:r.adultos, ninos:r.adultos>0?r.ninos:null, mascotas:r.mascotas, estado_estadia:estado });
        return { tipo:'reserva_actualizar', reserva_id:s.reserva_id, estadia_id:s.id,
            reserva, estadia, cambios:[...reserva.cambios,...estadia.cambios],...(revisionNotas?{revisionNotas}:{}) };
    }
    const camposHistoricosDirectos={cabana:'cabana',fecha_checkin:'fecha_checkin',fecha_checkout:'fecha_checkout',
        tipo_estadia:'tipo_estadia',titular:'titular',adultos:'adultos',ninos:'ninos',mascotas:'mascotas',
        rut_documento:'rut_documento',correo:'correo',telefono:'telefono'};
    const canonHistorial=(campo,valor)=>{
        if(campo==='rut_documento')return documentoCanon(valor);
        if(campo==='telefono')return telefonoCanon(valor);
        if(campo==='cabana'||['adultos','ninos','mascotas','noches'].includes(campo))return Number(valor);
        if(campo==='tipo_estadia')return /full.?day|fullday/.test(S.normalizar(valor))?'full_day':S.normalizar(valor);
        return S.normalizar(valor);
    };
    function firmaReservaHistorial(r={}){
        return JSON.stringify([r.titular,r.rut_documento,r.correo,r.telefono,r.cabana,r.fecha_checkin,r.fecha_checkout,r.tipo_estadia].map(S.normalizar));
    }
    function nochesSistema(s){
        if(s?.tipo_estadia==='full_day'||s?.fecha_checkin===s?.fecha_checkout)return 0;
        return Math.round((Date.parse(s?.fecha_checkout)-Date.parse(s?.fecha_checkin))/86400000);
    }
    function describirServicioRetiro(reserva,servicio,sistema){
        return S.referenciaServicioLibro(servicio,reserva);
    }
    function serviciosRetiradosLibro(reserva,sistema,guardados=[],anteriores=null){
        const activos=guardados.filter(x=>x.reserva_id===sistema.reserva_id&&x.estadia_id===sistema.id&&
            !/cancelad|no.?show|anulad/.test(S.normalizar(x.estado_servicio)));
        const actuales=(reserva.servicios||[]).map(s=>describirServicioRetiro(reserva,s,sistema));
        const horaSistema=b=>String((b.catalogo_servicios?.codigo==='lateCheckout'?b.hora_fin:b.hora_inicio)||'').slice(0,5);
        const iguales=(a,b)=>a.codigo&&a.codigo===b.catalogo_servicios?.codigo&&a.fecha&&a.fecha===b.fecha_servicio&&
            a.hora&&a.hora===horaSistema(b);
        const candidatas=activos.filter(s=>!actuales.some(a=>iguales(a,s)));
        return candidatas.flatMap(s=>{
            const fuente=S.fuenteServicioIncorporado(s);
            const texto=typeof fuente==='string'?fuente:fuente?.texto;
            const previos=anteriores||(texto?S.servicios(texto,{origen_campo:'notas_reserva'}):[]);
            const previosDescritos=previos.map(x=>describirServicioRetiro(reserva,x,sistema));
            if(!texto&&!previosDescritos.some(a=>iguales(a,s)))return [];
            const nuevos=actuales.filter(a=>a.codigo===s.catalogo_servicios?.codigo&&a.fecha&&a.hora&&
                !activos.some(b=>iguales(a,b)));
            const otros=candidatas.filter(b=>b.catalogo_servicios?.codigo===s.catalogo_servicios?.codigo);
            const propuesta=nuevos.length===1&&otros.length===1?
                {fecha:nuevos[0].fecha,hora:nuevos[0].hora,concepto:s.catalogo_servicios?.nombre}:null;
            if(texto&&!previosDescritos.some(a=>a.codigo===s.catalogo_servicios?.codigo))return [{id:'servicio:'+s.id,campo:'servicios',tipo:'revision',accion:null,
                antes:{fecha:s.fecha_servicio,hora:horaSistema(s),concepto:s.catalogo_servicios?.nombre,texto},despues:propuesta,
                servicio:previos[0]||{},sistema:s,reserva,motivo:'La fuente importada del servicio no pudo interpretarse. Requiere revisión.'}];
            const indeterminados=reserva._serviciosNoLeidos||!Array.isArray(reserva.servicios)||actuales.some(a=>!a.codigo||!a.fecha||!a.hora);
            const inequívoco=Boolean(texto&&!indeterminados&&s.estado_servicio==='programado'&&!s.libro_resolucion_manual_v1&&otros.length===1&&nuevos.length<=1);
            const reprogramado=inequívoco&&nuevos.length===1,horarioManual=reprogramado&&s.catalogo_servicios?.codigo==='lateCheckout';
            const motivoRevision=!texto?'El servicio de Proyecto H carece de origen confirmado en el Libro.':
                indeterminados?'El Libro tiene menciones de servicios que no se pudieron asociar con certeza.':
                otros.length>1||nuevos.length>1?'Hay más de un servicio compatible. Confirma cuál corresponde.':
                s.libro_resolucion_manual_v1?'El servicio tiene una resolución manual guardada.':
                s.estado_servicio!=='programado'?`El servicio figura como ${s.estado_servicio||'estado sin determinar'} en Proyecto H.`:
                'Falta comprobar una correspondencia única con el Libro.';
            return [{id:'servicio:'+s.id,tipo:inequívoco?(reprogramado?'modificado':'retirado'):'revision',
                campo:'servicios',antes:{fecha:s.fecha_servicio,hora:horaSistema(s),concepto:s.catalogo_servicios?.nombre},
                despues:propuesta,
                accion:inequívoco&&!horarioManual?(reprogramado?'reprogramar_servicio':'revisar_cancelacion_servicio'):null,
                servicio:previos[0]||{},nuevo:reprogramado?nuevos[0].servicio:null,sistema:s,reserva,
                motivo:horarioManual?'Cambió la hora de salida tardía. Revisa la modificación del mismo servicio en la reserva; no se creará otra prestación.':
                    !inequívoco?motivoRevision:
                    reprogramado?'Cambió el horario. Revisa la actualización del mismo servicio; no se creará otro.':
                    'El servicio fue retirado del Libro, pero continúa activo en Proyecto H. Revisa sus finanzas y confirma la cancelación autorizada.'}];
        });
    }
    function detallarCambioLibro(cambio){
        const motor=root.HAIKU_LIBRO_DIFERENCIAS_V1||(typeof require==='function'?require('./haiku-libro-diferencias-v1.js'):null);
        return motor?.detallarCambio(cambio)||{campo:cambio.campo,antes:cambio.antes,despues:cambio.ahora,tipo:'revision',
            agregados:[],retirados:[],motivo:'No está disponible el detalle canónico. Recarga la vista antes de actuar.'};
    }
    function cambiosComparacionLibro(comparacion){
        if(comparacion.soloPagos)return [];
        const cambios=[];
        for(const fila of comparacion){
            if(fila.estado!=='asociada'||!fila.sistema)continue;
            const {libro:r,sistema:s}=fila,partes=separarObservacionesLibro(s.observaciones);
            const compartido=notasCompartidasComparacion(r,s,comparacion),patch=actualizacionReservaLibro(compartido,s);
            const alerta = conflictoHuespedes(r,s);
            if(alerta) cambios.push({campo:'huespedes_total',tipo:'revision',antes:S.totalPersonas(s),despues:S.totalPersonas(r),
                id:'huespedes:'+s.id,reserva:r,sistema:s,accion:null,motivo:alerta,agregados:[],retirados:[]});
            for(const campo of ['adultos','ninos','mascotas','tipo_estadia','estado_estadia']){
                if(alerta && ['adultos','ninos'].includes(campo))continue;
                if(!Object.hasOwn(patch.estadia.despues,campo))continue;
                cambios.push({...detallarCambioLibro({campo,antes:patch.estadia.antes[campo],ahora:patch.estadia.despues[campo]}),
                    id:campo+':'+s.id,reserva:r,sistema:s,accion:'revisar_notas',
                    motivo:'El Libro vigente y Proyecto H tienen valores distintos. Revisa la actualización antes de confirmar.'});
            }
            const vigentes=new Set([compartido.texto_original,...compartido.notas_importantes,...compartido.pagos_pendientes,
                ...compartido.servicios.map(x=>x.texto_original)].flatMap(fragmentosObservaciones).map(claveFragmentoObservacion));
            const posiblesRetiros=compartido._alcanceNotasParcial&&partes.bloques.flatMap(fragmentosObservaciones)
                .some(x=>!vigentes.has(claveFragmentoObservacion(x)));
            if(Object.hasOwn(patch.reserva.despues,'observaciones')||posiblesRetiros||patch.revisionNotas){
                const despues=separarObservacionesLibro(patch.reserva.despues.observaciones??s.observaciones);
                const respaldo=new Set((compartido._evidenciaNotasLibroAnterior||[]).map(claveFragmentoObservacion));
                const detalle=detallarCambioLibro({campo:'notas_importantes',antes:[...partes.bloques.flatMap(fragmentosObservaciones),
                    ...partes.incompletos.flatMap(fragmentosObservaciones).filter(x=>respaldo.has(claveFragmentoObservacion(x)))],
                    ahora:despues.bloques.flatMap(fragmentosObservaciones)});
                if(detalle.agregados.length||detalle.retirados.length||partes.malformado||posiblesRetiros||patch.revisionNotas)cambios.push({...detalle,
                    ...(posiblesRetiros?{tipo:'revision',despues:'Lectura parcial: se conservan los fragmentos de las otras estadías.'}:{}),
                    ...(patch.revisionNotas?{tipo:'revision',antes:partes.incompletos.flatMap(fragmentosObservaciones),despues:fragmentosReservaLibro(compartido)}:{}),
                    id:'notas:'+s.reserva_id+':'+s.id,reserva:r,sistema:s,
                    accion:!patch.revisionNotas&&!posiblesRetiros&&Object.hasOwn(patch.reserva.despues,'observaciones')?'revisar_notas':null,
                    motivo:patch.revisionNotas|| (compartido._alcanceNotasParcial?'Faltan otras estadías de esta reserva. Se conservan sus fragmentos importados; requiere revisión.':
                        partes.malformado?'El bloque importado está incompleto. Revisa el origen; los comentarios manuales se conservan.':
                        'Revisa las altas y los retiros del bloque importado antes de confirmar.')});
            }
            const comparados=fila.serviciosComparacion||[];
            const coincidencias=new Set(comparados.filter(x=>x.canonico&&x.estado==='en_sistema').map(x=>x.sistema?.id).filter(Boolean));
            const retiros=serviciosRetiradosLibro(r,s,comparacion.snapshot?.servicios||[]).filter(x=>!coincidencias.has(x.sistema.id));
            cambios.push(...retiros);
            for(const servicio of comparados.filter(x=>x.canonico&&x.estado==='faltante'&&x.item_id)){
                const {nombre,fecha,hora,cantidad}=servicio.lectura;
                if(retiros.some(x=>x.despues?.fecha===fecha&&x.despues?.hora===hora&&
                    S.referenciaServicioLibro(servicio.servicio,r).codigo===x.sistema.catalogo_servicios?.codigo))continue;
                cambios.push({id:servicio.item_id,campo:'servicios',tipo:'agregado',reserva:r,sistema:s,
                    antes:null,despues:{concepto:nombre||servicio.servicio.concepto,fecha,hora,cantidad},accion:'incorporar_servicio'});
            }
        }
        return [...new Map(cambios.map(x=>[x.id,x])).values()];
    }
    function notasCompartidasComparacion(r,s,comp){
        if(comp.soloPagos)return {...r,_omitirActualizacionNotas:true};
        const filas=Array.from(comp).filter(x=>x.estado==='asociada'&&x.sistema?.reserva_id===s.reserva_id);
        const conocidas=comp.notasCompartidas||filas;
        const fuentes=conocidas.filter(x=>x.estado==='asociada'&&x.sistema?.reserva_id===s.reserva_id);
        const porId=new Map(filas.map(x=>[x.libro.id||claveReserva(x.libro),x.libro]));porId.set(r.id||claveReserva(r),r);
        const rs=[...porId.values()],presentes=new Set(fuentes.map(x=>x.sistema.id));presentes.add(s.id);
        const fuenteCompleta=fuentes.map(x=>x.libro._notasFuenteVigente||x.libro);
        const incompleto=(comp.snapshot?.estadias||[]).some(x=>x.reserva_id===s.reserva_id&&!presentes.has(x.id))||
            [...rs,...fuenteCompleta].some(x=>x.texto_original==null&&!(Array.isArray(x.notas_importantes)&&Array.isArray(x.pagos_pendientes)));
        const compartido={...r,texto_original:[...new Set(rs.map(x=>x.texto_original).filter(Boolean))].join('\n'),
            notas_importantes:[...new Set(rs.flatMap(x=>x.notas_importantes||[]))],
            pagos_pendientes:[...new Set(rs.flatMap(x=>x.pagos_pendientes||[]))],servicios:serviciosReservaUnicos(rs)};
        if(incompleto||rs.some(x=>x._observacionesLibroParcial)){
            const vigentes=new Set([...fragmentosReservaLibro(compartido),...fuenteCompleta.flatMap(fragmentosReservaLibro)]
                .map(claveFragmentoObservacion));
            compartido._observacionesLibroParcial={retirar:(incompleto?[]:rs.flatMap(x=>x._observacionesLibroParcial?.retirar||[]))
                .filter(x=>!vigentes.has(claveFragmentoObservacion(x)))};
        }
        compartido._alcanceNotasParcial=incompleto;return compartido;
    }
    function fragmentosReservaLibro(r){
        return [r?.texto_original,...r?.notas_importantes||[],...r?.pagos_pendientes||[],
            ...(r?.servicios||[]).map(s=>s.texto_original)].flatMap(fragmentosObservaciones);
    }
    function cambiosGlosaHistorica(registro){
        const cambios=registro.cambios||[],antes=registro.anterior,actual=registro.actual;
        if(!actual||cambios.some(c=>c.campo==='observaciones_libro'))return cambios;
        // El historial de un alta puede acumular cambios de estado sin contar
        // con la celda anterior. Eso no convierte el nombre y los PAX en notas.
        if(registro.tipo==='nueva'&&!antes&&!cambios.some(c=>c.campo==='servicios'&&c.antes?.length))return cambios;
        // Las notas tipadas no incluyen necesariamente el texto de un servicio.
        // Resolver el servicio no debe cerrar su glosa importada todavía antigua.
        const prev=antes?fragmentosReservaLibro(antes):cambios.filter(c=>c.campo==='servicios')
            .flatMap(c=>(c.antes||[]).map(s=>s.texto_original)).flatMap(fragmentosObservaciones);
        const next=fragmentosReservaLibro(actual),claves=xs=>new Set(xs.map(claveFragmentoObservacion));
        const a=claves(prev),b=claves(next),cubiertos=claves(cambios.filter(c=>['notas_importantes','pagos_pendientes'].includes(c.campo))
            .flatMap(c=>[...c.antes||[],...c.ahora||[]]).flatMap(fragmentosObservaciones));
        const retiradas=prev.filter(x=>!b.has(claveFragmentoObservacion(x))&&!cubiertos.has(claveFragmentoObservacion(x)));
        const agregadas=next.filter(x=>!a.has(claveFragmentoObservacion(x))&&!cubiertos.has(claveFragmentoObservacion(x)));
        return retiradas.length||agregadas.length?[...cambios,{campo:'observaciones_libro',antes:[...new Set(retiradas)],ahora:[...new Set(agregadas)]}]:cambios;
    }
    function periodoContinuidadComparacion({desde,hasta}){
        if(!desde||!hasta)return undefined;
        const mes=(fecha,desplazamiento)=>{
            const [anio,numero]=fecha.split('-').map(Number);
            return new Date(Date.UTC(anio,numero-1+desplazamiento,1)).toISOString().slice(0,7);
        };
        return {desde:mes(desde,-1),hasta:mes(hasta,1)};
    }
    async function retirosReservasComparacion(resultado,libro,periodo){
        const comp=resultado.comparacion;
        const usadas=new Set(Array.from(comp).flatMap(x=>x.sistema?[x.sistema.id]:
            x.categoria==='tramos_mensuales_incorporados'?x.candidatos:[]));
        const pendientes=(comp.snapshot?.estadias||[]).filter(s=>!usadas.has(s.id)&&
            s.fecha_checkin<=resultado.q.hasta&&s.fecha_checkout>=resultado.q.desde&&
            (!resultado.q.cabana||Number(s.cabana)===Number(resultado.q.cabana))&&
            (!resultado.q.nombre||S.normalizar(s.titular).includes(resultado.q.nombre))&&
            separarObservacionesLibro(s.observaciones).bloques.length);
        if(!pendientes.length)return [];
        const registros=pendientes.map(s=>{
            const mes=Number(s.fecha_checkin.slice(5,7)),hoja=libro.listarHojas().find(h=>S.normalizar(h).replace(/\s/g,'')===S.meses[mes-1]+s.fecha_checkin.slice(2,4));
            return {id:'reserva:'+s.id,tipo:'retiro',anterior:{...s,hoja,coordenadas_origen:{hoja}},actual:null};
        });
        const contexto=root.HAIKU_LIBRO_CONTEXTO_V1;
        const comprobadas=contexto?.actualizarDesdeLibro?await contexto.actualizarDesdeLibro(registros,{crearLectura:async()=>libro},{periodo}):registros;
        return comprobadas.map((x,i)=>{
            const s=pendientes[i],fuente=x.fuente_vigente;
            const movida=fuente?.estado==='verificada';
            const destino=movida?x.actual:x.destino_posible;
            return {id:x.id,campo:'reserva',tipo:movida?'modificado':fuente?.estado==='ausencia_verificada'?'retirado':'revision',
                reserva:destino||x.anterior,sistema:s,antes:{cabana:s.cabana,entrada:s.fecha_checkin,salida:s.fecha_checkout},
                despues:destino?{cabana:destino.cabana,entrada:destino.fecha_checkin,salida:destino.fecha_checkout}:null,
                accion:destino?'revisar_traslado':'ver_reserva',
                motivo:movida?'La reserva continúa en otra ubicación del Libro. Revisa el traslado antes de confirmar.':
                    destino?'Encontré una estadía compatible en otra ubicación del Libro. Confirma si es la misma reserva antes de incorporarla.':
                    fuente?.estado==='cancelada'?'Existe una cancelación explícita del Libro. Revísala por su flujo propio; se conserva como evidencia independiente.':
                    fuente?.motivo||'No aparece en las hojas consultadas. Falta comprobar continuidad y cobertura; no se propone una baja.'};
        });
    }
    async function cambiosHistoricosComparacion(resultado,libro,origenLibro,periodo){
        const motor=root.HAIKU_LIBRO_DIFERENCIAS_V1;
        if(!motor)return [];
        let registros=[];
        if(typeof origenLibro.leerCambiosDetectados==='function'){
            try{registros=structuredClone((await origenLibro.leerCambiosDetectados())?.cambios||[]);}
            catch(_){resultado.advertencias.push('No pude leer los pendientes anteriores. Se conserva la revisión histórica.');}
        }
        if(libro.consultarIndice&&libro.consultarHuellas){
            const d=await motor.compararUltimasVersiones({libro,fechaReferencia:resultado.q.desde,periodo});
            registros.push(...d.modificadas.map(x=>({...x,tipo:'modificacion'})),...d.ya_no_aparecen.map(x=>({...x,tipo:'retiro'})),
                ...d.nuevas.map(x=>({...x,tipo:'nueva'})));
            if(d.estado==='sin_linea_base')resultado.advertencias.push('No hay copia anterior disponible. Los retiros sólo se atribuyen con evidencia importada en Proyecto H.');
            for(const x of d.ambiguas||[])registros.push({tipo:'revision',anterior:x.anteriores?.[0],actual:x.actuales?.[0],motivo:x.motivo});
            for(const x of d.no_comparables||[])resultado.advertencias.push(x.motivo);
        }
        registros=registros.filter(x=>{const r=x.actual||x.anterior;return r&&
            (!resultado.q.cabana||Number(r.cabana)===Number(resultado.q.cabana))&&
            (!resultado.q.nombre||S.normalizar(r.titular).includes(resultado.q.nombre))&&
            [x.actual,x.anterior].some(v=>v?.fecha_checkin<=resultado.q.hasta&&v?.fecha_checkout>=resultado.q.desde);});
        if(!registros.length)return [];
        if(root.HAIKU_LIBRO_CONTEXTO_V1)registros=await root.HAIKU_LIBRO_CONTEXTO_V1.actualizarDesdeLibro(registros,{crearLectura:async()=>libro},{periodo});
        const casos=[],estadia=r=>r?{cabana:r.cabana,entrada:r.fecha_checkin,salida:r.fecha_checkout,tipo:r.tipo_estadia}:null;
        for(const x of registros){
            const r=x.actual||x.anterior,comp=resultado.comparacion;
            const filas=Array.from(comp).filter(f=>f.libro.id===r.id&&identidad(f.libro,r).confirmable);
            const s=filas.length===1&&filas[0].estado==='asociada'?filas[0].sistema:asociacionHistoricaSegura(x,comp);
            if(x.tipo==='retiro'){
                if(x.fuente_vigente?.estado==='verificada')continue;
                const origen=s&&separarObservacionesLibro(s.observaciones).bloques.length;
                casos.push({id:x.id||'retiro:'+r.id,campo:'reserva',tipo:origen&&x.fuente_vigente?.estado==='ausencia_verificada'?'retirado':'revision',
                    antes:estadia(r),despues:null,reserva:r,sistema:s,accion:s?'ver_reserva':null,
                    motivo:x.fuente_vigente?.estado==='verificada'?'La reserva continúa en el Libro. Revisa su cambio de ubicación; no es una baja.':
                        x.fuente_vigente?.estado!=='ausencia_verificada'?x.fuente_vigente?.motivo||'Falta acreditar la ausencia; se conserva pendiente.':
                        !s?'La propuesta de alta ya no está vigente. No se incorporará una reserva que desapareció del Libro.':
                        origen?'Ya no aparece en el Libro. Resuelve la reserva asociada por el flujo manual; se conservan historial y pagos.':
                            'No hay evidencia de origen Libro en Proyecto H. Su ausencia no demuestra una baja.'});
            }else if(x.tipo==='modificacion')for(const c of x.cambios||[]){
                const verificada=x.fuente_vigente?.estado==='verificada';
                const detalle=s&&verificada?detalleCambioHistorico(c,r,s,comp,x.cambios,x.anterior):null;
                if(detalle&&!detalle.pendiente)continue;
                if(detalle?.serviciosRetirados?.length){casos.push(...detalle.serviciosRetirados);continue;}
                casos.push({...motor.detallarCambio(c),id:'historial:'+r.id+':'+c.campo,reserva:r,sistema:s,libroAnterior:true,
                    tipo:verificada?motor.detallarCambio(c).tipo:'revision',accion:s?'ver_reserva':null,
                    motivo:detalle?.proyecto||x.fuente_vigente?.motivo||'Revisa la identidad y el origen antes de incorporar este cambio.'});
            }else if(x.tipo==='revision')casos.push({campo:'reserva',tipo:'revision',reserva:r,antes:estadia(x.anterior),despues:estadia(x.actual),motivo:x.motivo});
        }
        return [...new Map(casos.map(x=>[x.campo==='servicios'?x.id:
            firmaFuente([x.campo,x.reserva.id,x.antes,x.despues]),x])).values()];
    }
    function evidenciaNotasLibroAnterior(anterior,sistema){
        // El marcador abierto sólo delimita una región candidata. El fragmento
        // antiguo necesita respaldo de la misma estadía en la copia anterior.
        return anterior&&!anterior.advertencias?.length&&puntuarCandidato(anterior,sistema).segura
            ?fragmentosReservaLibro(anterior):[];
    }
    async function acreditarNotasAbiertas(comparacion,libro){
        const filas=Array.from(comparacion).filter(x=>{
            if(x.estado!=='asociada'||x.libro._evidenciaNotasLibroAnterior?.length)return false;
            const p=separarObservacionesLibro(x.sistema.observaciones);return p.incompletos.length&&!p.bloques.length;
        });
        if(!filas.length||comparacion.soloPagos)return;
        let lector;try{lector=libro?.crearLectura?await libro.crearLectura():libro;}catch(_){return;}
        const cache=new Map();
        for(const fila of filas){
            const h=fila.libro.hoja||fila.libro.coordenadas_origen?.hoja;
            if(!cache.has(h))try{cache.set(h,await lector?.consultarHoja?.(h,'anterior','semantica'));}catch(_){cache.set(h,null);}
            const data=cache.get(h),candidatas=data?.cobertura?.geometria===true?(data.reservas||[]).filter(r=>
                !r.advertencias?.length&&puntuarCandidato(r,fila.sistema).segura):[];
            if(candidatas.length===1)fila.libro._evidenciaNotasLibroAnterior=evidenciaNotasLibroAnterior(candidatas[0],fila.sistema);
        }
        comparacion.cambiosLibro=cambiosComparacionLibro(comparacion);
    }
    function detalleCambioHistorico(cambio,reserva,sistema,comparacion,cambios=[],anteriorLibro=null){
        const campo=cambio.campo,objetivo=campo==='observaciones_libro'?cambio.ahora:reserva?.[campo];
        if(campo==='huespedes_total' || campo==='huespedes_grupo'){
            const proyecto = campo==='huespedes_grupo'?null:S.totalPersonas(sistema);
            return {pendiente:!proyecto||proyecto!==objetivo,proyecto,accionable:false};
        }
        if(['adultos','ninos'].includes(campo) && S.soloTotal(reserva))
            return {pendiente:false,proyecto:sistema[campo],accionable:false};
        if(campo==='operador'){
            if(S.normalizar(cambio.antes)===S.normalizar(cambio.ahora))return {pendiente:false,accionable:false,proyecto:'El operador no cambió'};
            const bloque=separarObservacionesLibro(sistema.observaciones).bloques.at(-1);
            const codigos=typeof S.separarCampos==='function'?[...new Set(S.separarCampos(bloque||'').map(x=>x.trim()).filter(x=>/^[A-Z]{2,4}$/.test(x)))]:[];
            const coincide=codigos.length===1&&S.normalizar(codigos[0])===S.normalizar(objetivo);
            return {pendiente:!coincide,accionable:false,proyecto:coincide?`Operador ya conservado en la glosa del Libro: ${codigos[0]}`:
                'El operador no tiene un campo propio de actualización; falta verificar su código en la glosa del Libro.'};
        }
        if(campo==='estado_confirmacion'){
            // El cambio del fondo confirma la reserva; no autoriza adelantar
            // check-in/checkout ni retroceder un estado que ya los superó.
            if(!['confirmada_por_color','pendiente_por_color'].includes(objetivo))
                return {pendiente:true,proyecto:sistema.estado_operativo,accionable:false};
            const propuesto=estadoLibroActualizable({...reserva,estado_operativo:'no_determinado'},sistema.estado_operativo);
            return {pendiente:propuesto!==undefined&&S.normalizar(propuesto)!==S.normalizar(sistema.estado_operativo),
                proyecto:sistema.estado_operativo,accionable:propuesto!==undefined};
        }
        if(campo==='estado_operativo'){
            const propuesto=estadoLibroActualizable(reserva,sistema.estado_operativo);
            return {pendiente:propuesto!==undefined&&S.normalizar(propuesto)!==S.normalizar(sistema.estado_operativo),proyecto:sistema.estado_operativo,accionable:propuesto!==undefined};
        }
        if(campo==='noches'){
            const proyecto=nochesSistema(sistema);
            // Las noches son un valor derivado de las fechas. Se informa la
            // diferencia, pero una discrepancia aislada no tiene escritura
            // propia y por eso no debe habilitar la preparación.
            const fechasCambiadas=cambios.some(c=>['fecha_checkin','fecha_checkout'].includes(c.campo));
            const derivado=fechasCambiadas&&esReservaValida(reserva)&&Number.isInteger(objetivo)&&
                objetivo===nochesSistema(reserva);
            return {pendiente:canonHistorial(campo,objetivo)!==canonHistorial(campo,proyecto),proyecto,accionable:derivado};
        }
        if(campo==='servicios'){
            const retirados=cambio.operacionesAlta&&!cambio.antes?.length?[]:
                serviciosRetiradosLibro(reserva,sistema,comparacion.snapshot?.servicios||[],cambio.antes||[]);
            if(retirados.length)return {pendiente:true,accionable:false,proyecto:retirados.map(x=>x.motivo).join(' · '),serviciosRetirados:retirados};
            if(!reserva.servicios?.length&&cambio.antes?.length&&Array.isArray(comparacion.snapshot?.servicios)&&
                cambio.antes.every(x=>{const d=describirServicioRetiro(reserva,x,sistema);return d.codigo&&d.fecha&&d.hora;}))
                return {pendiente:false,accionable:false,proyecto:'El servicio anterior ya no está activo en Proyecto H.'};
            if(comparacion.criterioServiciosNotas!=='operativo_v2')return {pendiente:true,accionable:false,
                proyecto:'Requiere la revisión operativa de servicios y notas; la comparación preliminar no acredita un faltante.'};
            const items=(comparacion.serviciosDetalle||[]).filter(x=>firmaReservaHistorial(x.reserva)===firmaReservaHistorial(reserva));
            const evidencias=new Set([...(reserva.servicios||[]),...(reserva.menciones_servicio||[])]
                .flatMap(s=>[s.fragmento_original,s.texto_original]).filter(Boolean).map(S.normalizar));
            const notas=(comparacion.notasDetalle||[]).filter(x=>firmaReservaHistorial(x.reserva)===firmaReservaHistorial(reserva)&&
                (cambio.operacionesAlta===true||evidencias.has(S.normalizar(x.texto))));
            const pendientes=items.filter(x=>x.estado!=='en_sistema'),notasPendientes=notas.filter(x=>x.estado!=='en_sistema');
            // La incorporación de reservas no escribe servicios ni notas. Sus
            // pendientes conservan la revisión de su propio flujo operativo.
            return {pendiente:pendientes.length+notasPendientes.length>0,accionable:false,
                proyecto:[...pendientes.map(x=>x.razon||x.estado),...notasPendientes.map(x=>`Nota por revisar: ${x.texto}`)].join(' · ')||'Ya coincide'};
        }
        if(['notas_importantes','pagos_pendientes','observaciones_libro'].includes(campo)){
            const existentes=new Set(fragmentosObservaciones(sistema.observaciones).map(claveFragmentoObservacion));
            const partes=separarObservacionesLibro(sistema.observaciones);
            const importadas=new Set(partes.bloques.flatMap(fragmentosObservaciones).map(claveFragmentoObservacion));
            const respaldo=new Set(evidenciaNotasLibroAnterior(anteriorLibro,sistema).map(claveFragmentoObservacion));
            for(const fragmento of partes.incompletos.flatMap(fragmentosObservaciones)){
                const clave=claveFragmentoObservacion(fragmento);if(respaldo.has(clave))importadas.add(clave);
            }
            const faltan=(Array.isArray(objetivo)?objetivo:[]).flatMap(fragmentosObservaciones)
                .filter(x=>!existentes.has(claveFragmentoObservacion(x)));
            const despues=new Set((Array.isArray(objetivo)?objetivo:[]).flatMap(fragmentosObservaciones).map(claveFragmentoObservacion));
            const compartido=notasCompartidasComparacion(reserva,sistema,comparacion);
            const vigentes=new Set(Array.from(comparacion).filter(x=>x.estado==='asociada'&&x.sistema?.reserva_id===sistema.reserva_id)
                .flatMap(x=>fragmentosReservaLibro(x.libro._notasFuenteVigente||x.libro)).map(claveFragmentoObservacion));
            const retiradas=(Array.isArray(cambio.antes)?cambio.antes:[]).flatMap(fragmentosObservaciones)
                .filter(x=>!despues.has(claveFragmentoObservacion(x))&&!vigentes.has(claveFragmentoObservacion(x))&&
                    (importadas.has(claveFragmentoObservacion(x))||!partes.bloques.length&&existentes.has(claveFragmentoObservacion(x))));
            const inciertas=retiradas.filter(x=>!importadas.has(claveFragmentoObservacion(x)));
            const faltaAlcance=retiradas.length&&compartido._alcanceNotasParcial;
            return {pendiente:faltan.length+retiradas.length>0,accionable:!inciertas.length&&!faltaAlcance,
                proyecto:faltaAlcance?'Faltan otras estadías de esta reserva en la lectura. Revisa su alcance antes de retirar fragmentos compartidos.':
                    inciertas.length?'El origen de la nota antigua es incierto. Revisa la vista previa; se conservan los comentarios manuales.':
                    retiradas.length?'La información retirada del Libro sigue en el bloque importado de Proyecto H.':
                    faltan.length?'Aún no contiene la información detectada':'Ya coincide'};
        }
        const clave=camposHistoricosDirectos[campo];
        if(clave){
            const proyecto=sistema[clave];
            return {pendiente:canonHistorial(campo,objetivo)!==canonHistorial(campo,proyecto),proyecto,accionable:true};
        }
        return {pendiente:true,proyecto:'No se puede comprobar automáticamente',accionable:false};
    }
    function reservaPreparacionHistorial(reserva,sistema,campos,cambios=[],anteriorLibro=null){
        const r={...reserva,titular:sistema.titular,cabana:sistema.cabana,fecha_checkin:sistema.fecha_checkin,
            fecha_checkout:sistema.fecha_checkout,tipo_estadia:sistema.tipo_estadia,adultos:sistema.adultos,ninos:sistema.ninos,
            huespedes_total:sistema.huespedes_total??null,
            mascotas:sistema.mascotas,estado_operativo:sistema.estado_operativo,estado_confirmacion:'no_determinado',rut_documento:sistema.rut_documento,
            _observacionesLibroParcial:{retirar:[]},
            _evidenciaNotasLibroAnterior:evidenciaNotasLibroAnterior(anteriorLibro,sistema),
            correo:sistema.correo,telefono:sistema.telefono,texto_original:'',notas_importantes:[],pagos_pendientes:[],pagos:[],pagos_sin_asociacion:[],servicios:[]};
        for(const campo of campos)if(campo in reserva)r[campo]=structuredClone(reserva[campo]);
        if(campos.has('adultos')||campos.has('ninos'))r.huespedes_total=reserva.huespedes_total??null;
        // Esta preparación contiene sólo los campos pendientes, no una copia
        // completa del Libro. Conservar el resto del bloque y sustituir sólo
        // los fragmentos cuyo cambio anterior/actual conocemos explícitamente.
        const notas=cambios.filter(c=>campos.has(c.campo)&&['notas_importantes','pagos_pendientes','observaciones_libro'].includes(c.campo));
        if(notas.length){
            r.notas_importantes.push(...notas.filter(c=>c.campo==='observaciones_libro').flatMap(c=>c.ahora||[]));
            const actuales=new Set(notas.flatMap(c=>(Array.isArray(c.ahora)?c.ahora:[]).flatMap(fragmentosObservaciones)).map(claveFragmentoObservacion));
            r._observacionesLibroParcial={retirar:notas.flatMap(c=>(Array.isArray(c.antes)?c.antes:[]).flatMap(fragmentosObservaciones))
                .filter(x=>!actuales.has(claveFragmentoObservacion(x)))};
        }
        return r;
    }
    function asociacionHistoricaSegura(registro,comparacion){
        const anterior=registro?.anterior;
        if(!anterior)return null;
        const candidatos=(comparacion.snapshot?.estadias||[]).filter(s=>
            mismasFechas(anterior,s)&&Number(anterior.cabana)===Number(s.cabana)&&identidad(anterior,s).compatible);
        return candidatos.length===1?candidatos[0]:null;
    }
    function comparacionPreparacionHistorial(filas,comparacion){
        const prep=[...filas];prep.grupos=agruparComparacion(filas);prep.pagosDetalle=[];prep.serviciosDetalle=[];
        prep.soloPagos=comparacion.soloPagos;
        prep.notasCompartidas=comparacion.notasCompartidas||Array.from(comparacion);
        prep.snapshot=comparacion.snapshot;prep.meta={...(comparacion.meta||{}),libro:prep.grupos.length,estadias_libro:filas.length};
        return prep;
    }
    // El total de un PDF abierto aquí sólo respalda esta propuesta. Ni la
    // ficha del Libro ni la memoria de cuenta reciben la cifra prestada.
    const totalesPDFPorComparacion=new WeakMap();
    function respaldoTotalPDF(r){
        if(!r?.id||r.tipo_estadia!=='alojamiento'||!r.geometria_inequivoca||r.estado_operativo!=='sin_checkin'||
            r.adultos!=null||r.ninos!=null||r.huespedes_total!=null||r.huespedes_grupo!=null||r.reparto_grupo||
            r.resolucion_manual||r.ocupacion_contradictoria||r.advertencias?.length||
            !root.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1?.permisoMemoria?.()||
            root.haikuTienePermiso?.('reservas.crear')!==true)return null;
        const cuenta=root.haikuSesion?.auth?.id;
        let cotejo;
        try{cotejo=root.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar?.(r);}catch(_){return null;}
        if(!cuenta||cotejo?.estado!=='revisar'||cotejo.pdf!==true||!Number.isSafeInteger(cotejo.leido)||
            !Number.isSafeInteger(cotejo.totalSugerido)||cotejo.totalSugerido<1)return null;
        return {cuenta,leido:cotejo.leido,total:cotejo.totalSugerido};
    }
    function mismoTotalPDF(r,anterior){
        const actual=respaldoTotalPDF(r);
        return actual&&actual.cuenta===anterior.cuenta&&actual.leido===anterior.leido&&actual.total===anterior.total;
    }
    function altaIndividualPDF(g){
        const [fila]=g.items;
        return g.estado==='sin_coincidencia'&&g.items.length===1&&fila.estado==='sin_coincidencia'&&
            !fila.sistema&&!fila.candidatos?.length&&!fila.candidatosDetalle?.length;
    }
    async function sugerirTotalesPDF(entradas,comparacion,generacion,cliente){
        const sugeridas=new Map();
        if(generacion===undefined||!root.HAIKU_CLOUDBEDS_COTEJO_V1||!root.HAIKU_LIBRO_RESOLUCIONES_V1)return sugeridas;
        const candidatas=[];
        for(const g of comparacion.grupos.filter(altaIndividualPDF)){
            const [fila]=g.items;
            const {reserva,registros}=entradas[fila.libro._historial_indice];
            const [aviso]=registros;
            if(registros.length!==1||aviso.tipo!=='nueva'||aviso.fuente_vigente?.estado!=='verificada'||
                aviso.anterior||aviso.altaDesdeFicha||aviso.alertaMemoria||aviso.alertaCloudbeds||aviso.alertaSalida||
                aviso.alertaOcupacion||aviso.alertaServicio||aviso.requiereInformeCompleto||aviso.requiereConfirmarEstadia||
                aviso.retirosServicios?.length)continue;
            const respaldo=respaldoTotalPDF(reserva);
            if(respaldo&&usuariosComparacion.get(comparacion)===respaldo.cuenta&&
                !entradas.some(e=>e.reserva!==reserva&&e.reserva.id===reserva.id))
                candidatas.push({fila,reserva,respaldo});
        }
        if(!candidatas.length)return sugeridas;
        // La resolución manual se identifica por la ficha completa, no por
        // la proyección de notas y servicios que se usa en el historial.
        let efectivas;
        try{
            efectivas=await root.HAIKU_LIBRO_RESOLUCIONES_V1.efectivos(candidatas.map(x=>x.reserva),generacion,cliente);
        }catch(_){return sugeridas;}
        candidatas.forEach(({fila,reserva,respaldo},i)=>{
            if(efectivas[i]?.id===reserva.id&&mismoTotalPDF(efectivas[i],respaldo))
                sugeridas.set(fila,{...respaldo,original:reserva});
        });
        return sugeridas;
    }
    function cambioTotalPDF(){
        return Object.assign(Error('Cambió el respaldo de huéspedes del PDF. Vuelve a comprobar el Libro antes de incorporar.'),
            {haikuConflictoDatos:true});
    }
    function evaluarFilaHistorial(fila,comparacion){
        if(!fila)return {accionable:false,revision:{motivos:['No pude leer todos los datos de esta reserva. Revisa su entrada, salida y cabaña en el Libro.'],candidatos:[]}};
        const plan=crearPlanIncorporacion([fila.libro],comparacionPreparacionHistorial([fila],comparacion));
        bloquearAltasEnCabanasOcupadas(plan, comparacion.snapshot);
        const elegido=plan.items.find(x=>x.seleccionado&&x.payload&&CATEGORIAS_GUARDABLES.includes(x.categoria));
        return {
            accionable:Boolean(elegido),
            propuesta:elegido?.payload,
            revision:{categoria:fila.categoria,motivos:[...new Set([
                ...(fila.libro.advertencias||[]),...plan.items.flatMap(x=>x.motivos||[])
            ])],candidatos:(fila.candidatosDetalle||[]).map(s=>({titular:s.titular,cabana:s.cabana,
                fecha_checkin:s.fecha_checkin,fecha_checkout:s.fecha_checkout}))}
        };
    }
    // Un alta creada por otra vía no acredita sus servicios. Usar la ficha
    // verificada, sin transformar toda la celda en una diferencia de notas.
    function operacionesAltaVerificada(registro) {
        const r=registro.actual;
        return registro.tipo==='nueva' && registro.fuente_vigente?.estado==='verificada' &&
            r?.estado_operativo!=='checked_out' && Boolean(r?.servicios?.length || r?.menciones_servicio?.length ||
                (r?.texto_original && typeof root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2?.compararReservas==='function'));
    }
    // El PC puede conservar FULDAY mientras la cuenta conserva F + ULLDAY.
    // Admitir sólo la etiqueta aislada con el resto del bloque idéntico.
    function soloRotuloHistorico(registro,sistema,pendientes){
        const vacia=xs=>Array.isArray(xs)&&!xs.length;
        const cambios=registro.cambios||[];
        if(pendientes.some(c=>!['notas_importantes','observaciones_libro'].includes(c.campo)))return false;
        const {bloques,malformado}=separarObservacionesLibro(sistema.observaciones);
        if(malformado||bloques.length>1)return false;
        // El segundo equipo puede recibir sólo las referencias de cuenta.
        // Si existe un bloque importado, cotejarlo incluso sin cambios locales.
        if(!bloques.length)return cambios.every(c=>c.campo==='notas_importantes'&&vacia(c.antes)&&vacia(c.ahora));
        // El color rojo puede empezar o terminar sobre el separador de
        // campos. Admitirlo sólo en los extremos de una etiqueta completa.
        const rotulo=x=>typeof x==='string'&&/^[\s/]*full?\s*day[\s/]*$/i.test(x);
        const partes=texto=>S.separarCampos(texto||'').map(x=>x.trim());
        const actual=partes(registro.actual.texto_original);
        const equivalentes=xs=>xs.length===actual.length&&xs.every((x,i)=>
            x===actual[i]||rotulo(x)&&rotulo(actual[i]));
        if(actual.filter(rotulo).length!==1||!equivalentes(partes(bloques[0])))return false;
        const anterior=registro.anterior;
        if(anterior&&(!equivalentes(partes(anterior.texto_original))||
            anterior.servicios?.length||anterior.menciones_servicio?.length||anterior.pagos_pendientes?.length))return false;
        const trozos=xs=>Array.isArray(xs)&&xs.every(x=>typeof x==='string')&&
            (!xs.length||rotulo(xs.join('')));
        if(anterior?.notas_importantes&&!trozos(anterior.notas_importantes))return false;
        const glosa=xs=>Array.isArray(xs)&&xs.length>0&&xs.every(x=>typeof x==='string')&&
            (trozos(xs)||equivalentes(xs));
        return cambios.every(c=>{
            if(c.campo==='notas_importantes')return trozos(c.antes)&&vacia(c.ahora);
            if(c.campo==='observaciones_libro'){
                // La nota anterior puede haber absorbido el rótulo completo.
                const yaEnNotas=vacia(c.antes)&&c.ahora?.length===1&&rotulo(c.ahora[0])&&
                    cambios.some(x=>x.campo==='notas_importantes'&&x.antes?.length&&trozos(x.antes));
                // La fusión del historial puede repetir la etiqueta con sus
                // mismos tramos de color, por ejemplo FULDAY, F, ULDAY.
                const repetida=Array.isArray(c.antes)&&c.antes.length>1&&rotulo(c.antes[0])&&
                    trozos(c.antes.slice(1))&&
                    JSON.stringify(c.antes.slice(1))===JSON.stringify(anterior?.notas_importantes);
                return yaEnNotas||(glosa(c.antes)||repetida)&&glosa(c.ahora);
            }
            // Una edición de la celda también puede cambiar el color o la
            // ocupación. Estos campos ya pasaron la comparación individual y
            // la comprobación de la ficha completa. Ninguno queda pendiente.
            if(c.campo==='servicios')return c.operacionesAlta===true&&vacia(c.antes)&&vacia(c.ahora);
            return ['fecha_checkout','noches','tipo_estadia','estado_confirmacion',
                'adultos','ninos','huespedes_total','mascotas'].includes(c.campo);
        });
    }
    // Sólo se evalúa tras acreditar las dos lecturas del rótulo. No escribir
    // en H ni enviar texto de la ficha al explicar qué impide la conciliación.
    function revisarRotuloFullDay(registro,fila,comparacion,pendientes){
        if(registro.rotuloFullDayVerificado!==true||!registro.alertaMemoria||registro.tipo!=='modificacion'||
            registro.alertaCloudbeds||registro.alertaSalida||registro.alertaOcupacion||registro.alertaServicio)return null;
        const revisar=motivo=>({conciliado:false,motivo:'Full Day · '+motivo});
        if(registro.fuente_vigente?.estado!=='verificada'||registro.fuente_vigente.actualizada)
            return revisar('La ficha cambió desde la última lectura. Vuelve a comprobarla.');
        if(registro.requiereConfirmarEstadia||fila?.estado!=='asociada')
            return revisar('Verifica a qué estadía corresponde el cambio.');
        const r=registro.actual,s=fila.sistema;
        if(!s?.id||!s.reserva_id||r?.tipo_estadia!=='full_day'||r.fecha_checkin!==r.fecha_checkout||
            !['fullday','full_day'].includes(s.tipo_estadia)||s.fullday_liberado_en||
            !mismasFechas(r,s)||Number(r.cabana)!==Number(s.cabana)||!identidad(r,s).confirmable||
            S.normalizar(r.titular)!==S.normalizar(s.titular)||r.geometria_inequivoca!==true||
            r.advertencias?.length)return revisar('Comprueba la estadía y su fecha en Proyecto H.');
        if(r.estado_operativo!=='sin_checkin'||r.estado_confirmacion!=='confirmada_por_color'||
            s.estado_reserva!=='confirmada'||s.estado_operativo!=='confirmada')
            return revisar('Revisa la confirmación y el estado de la estadía.');
        if(r.ocupacion_contradictoria||r.huespedes_grupo||!(r.adultos>0)||r.adultos!==s.adultos||(r.ninos??0)!==(s.ninos??0)||
            (r.mascotas??0)!==(s.mascotas??0)||S.totalPersonas(r)!==S.totalPersonas(s)||
            S.totalPersonas(r)!==r.adultos+(r.ninos??0))return revisar('Verifica la ocupación de la cabaña.');
        if(registro.retirosServicios?.length||r.servicios?.length||r.menciones_servicio?.length||
            fila.serviciosComparacion.length||comparacion.snapshot.servicios.some(x=>x.reserva_id===s.reserva_id))
            return revisar('Compara los servicios de esta reserva con el Libro.');
        if(r.pagos_pendientes?.length||r.pagos_sin_asociacion?.length)return revisar('Hay pagos por revisar.');
        if(fila.categoria!=='coincide'||fila.diferencias.length)
            return revisar('Compara los datos de la ficha con Proyecto H.');
        if(![r.notas_importantes,r.pagos_pendientes,r.servicios,r.menciones_servicio].every(Array.isArray))
            return revisar('Faltan datos en la lectura de la ficha.');
        if(r.notas_importantes.length||fila.notasComparacion.length||!soloRotuloHistorico(registro,s,pendientes))
            return revisar('Compara las notas y el texto anterior de la ficha con el Libro.');
        return {conciliado:true};
    }
    // Una salida ya ocurrida sincroniza el estado de una única estadía. No
    // representa un check-out presencial ni acredita servicios, notas o pagos.
    function salidaPendiente(registro,grupo,fila,comparacion,hoy){
        const r=grupo.reserva,s=fila.sistema;
        if(grupo.registros.length!==1||!s.id||!s.reserva_id||s.grupo_reserva_id||
            s.estado_reserva!=='hospedada'||s.estado_operativo!=='hospedada'||
            r.estado_operativo!=='checked_out'||r.tipo_estadia!=='alojamiento'||s.tipo_estadia!==r.tipo_estadia||
            !r.fecha_checkin||!(r.fecha_checkin<r.fecha_checkout&&r.fecha_checkout<hoy)||
            registro.fuente_vigente?.estado!=='verificada'||registro.fuente_vigente.motivo||
            !r.geometria_inequivoca||r.advertencias?.length||r.continuidad_mensual_por_revisar||
            r.noches_extension_ambigua||r.cancelaciones_contradictorias?.length||
            r.analisis_titular?.estado!=='identificado'||!S.mismaPersona(r.titular,s.titular)||
            !identidad(r,s).confirmable||!mismasFechas(r,s)||r.cabana!==s.cabana||
            r.huespedes_grupo||r.reparto_grupo||r.ocupacion_contradictoria||
            !S.totalPersonas(r)||S.totalPersonas(r)!==S.totalPersonas(s)||
            registro.requiereConfirmarEstadia||registro.alertaCloudbeds||registro.alertaOcupacion||
            registro.alertaServicio||registro.retirosServicios?.length||
            (registro.alertaMemoria||registro.requiereInformeCompleto)&&!registro.salidaPorContrastar||
            (registro.cambios||[]).some(c=>!['estado_operativo','estado_confirmacion','servicios',
                'notas_importantes','observaciones_libro','pagos_pendientes'].includes(c.campo))||
            comparacion.snapshot.estadias.some(e=>e.id!==s.id&&e.reserva_id===s.reserva_id))return null;
        const cotejo=root.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(r);
        if(cotejo&&!cotejo.salidaVerificada)return null;
        return {...registro,tipo:'modificacion',alertaMemoria:null,requiereInformeCompleto:false,
            salidaLibro:cotejo?.salidaVerificada?'libro_pdf':'libro',
            cambios:[{campo:'estado_operativo',antes:'hospedada',ahora:'checked_out'}]};
    }
    function preparacionAltaVigente(registro,estadias){
        const cambios=registro.cambios||[],r=registro.actual;
        const nota=cambios.find(c=>c.campo==='notas_importantes');
        if(!Array.isArray(nota?.antes)||nota.antes.length&&(!registro.fichaActualOpcional||!registro.salidaAnteriorAlta||
            !S.conservaPreparacion?.(nota.antes,nota.ahora))||
            JSON.stringify(nota.ahora)!==JSON.stringify(r.notas_importantes))return false;
        if(!registro.salidaAnteriorAlta)return cambios.length===1;
        const salida=cambios.find(c=>c.campo==='fecha_checkout'),noches=cambios.find(c=>c.campo==='noches');
        if(salida?.antes!==registro.salidaAnteriorAlta||salida.ahora!==r.fecha_checkout||
            noches?.ahora!==r.noches||noches.antes!==(Date.parse(salida.antes)-Date.parse(r.fecha_checkin))/86400000)return false;
        // El análisis de glosa puede sumar el texto «2 noches → 3 noches».
        // No absorber ningún otro detalle encontrado después de sincronizar.
        const confirmacion=cambios.find(c=>c.campo==='estado_confirmacion');
        if(confirmacion&&(confirmacion.antes!=='pendiente_por_color'||confirmacion.ahora!=='confirmada_por_color'||
            confirmacion.ahora!==r.estado_confirmacion||registro.anterior&&registro.anterior.estado_confirmacion!==confirmacion.antes))return false;
        const extra=cambios.filter(c=>c!==nota&&c!==salida&&c!==noches&&c!==confirmacion);
        const esDuracion=(xs,n)=>Array.isArray(xs)&&xs.length===1&&new RegExp('^'+n+'\\s*noches?$','i').test(xs[0]);
        if(extra.length&&(extra.length!==1||extra[0].campo!=='observaciones_libro'||
            !esDuracion(extra[0].antes,noches.antes)||!esDuracion(extra[0].ahora,noches.ahora)))return false;
        return !estadias.some(s=>s.fecha_checkin===r.fecha_checkin&&s.fecha_checkout===salida.antes&&
            Number(s.cabana)===Number(r.cabana)&&identidad(r,s).compatible);
    }
    // La coincidencia de nombres y fechas por sí sola nunca decide un grupo.
    // Exigir tanto el reparto explícito de todas las cabañas del Libro como
    // una única reserva acreditada por el PDF local. No guardar la decisión.
    function altaGrupalVerificada(g) {
        if(g.estado!=='ambigua'||g.items.length<2||g.items.some(i=>i.estado!=='sin_coincidencia'||
            i.sistema||i.candidatos?.length||i.candidatosDetalle?.length))return;
        const rs=g.items.map(i=>i.libro).sort((a,b)=>a.cabana-b.cabana);
        const primera=rs[0],clave=primera.reparto_grupo?.clave,total=primera.huespedes_grupo;
        const cabanas=rs.map(r=>r.cabana),ids=rs.map(r=>r.id);
        if(!clave||!Number.isSafeInteger(total)||total<rs.length||new Set(ids).size!==rs.length||
            new Set(cabanas).size!==rs.length||rs.some(r=>{
                const reparto=r.reparto_grupo;
                return !r.id||!Number.isInteger(r.cabana)||r.tipo_estadia!=='alojamiento'||r.resolucion_manual||
                    r.estado_operativo!=='sin_checkin'||r.estado_confirmacion!==primera.estado_confirmacion||
                    !mismasFechas(r,primera)||r.advertencias?.length||r.ocupacion_contradictoria||
                    r.huespedes_grupo!==total||!(S.totalPersonas(r)>0)||reparto?.clave!==clave||
                    reparto.implicito!==false||reparto.conflicto||!Array.isArray(reparto.cabanas)||
                    JSON.stringify([...reparto.cabanas].sort((a,b)=>a-b))!==JSON.stringify(cabanas);
            })||rs.reduce((n,r)=>n+S.totalPersonas(r),0)!==total||
            root.HAIKU_CLOUDBEDS_COTEJO_V1?.verificarGrupoNuevo?.(rs)!==true)return;
        return {clave:g.clave,ids,cabanas,total,personas:rs.map(r=>S.totalPersonas(r))};
    }
    function verificarAltasConjuntas(prep,items){
        const grupos=[],incluidas=new Set();
        for(const g of prep.grupos){
            if(g.items.length<2)continue;
            const filas=items.filter(x=>x.tipo==='nueva'&&g.items.some(i=>i.libro.id===x.actual?.id));
            if(!filas.length)continue;
            let grupo;
            if(filas.length===g.items.length&&filas.every(x=>x.accionable&&x.altaSinCoincidencia&&
                x.fuente_vigente?.estado==='verificada'&&!x.requiereInformeCompleto&&!x.fichaActualOpcional)&&
                g.items.every(i=>filas.filter(x=>x.actual.id===i.libro.id).length===1)){
                grupo=altaGrupalVerificada(g);
                if(grupo){
                    const plan=crearPlanIncorporacion(g.items.map(i=>i.libro),comparacionPreparacionHistorial(g.items,prep),
                        new Map([[g.clave,{valor:'nueva'}]]));
                    bloquearAltasEnCabanasOcupadas(plan,prep.snapshot);
                    if(!plan.items.some(x=>x.categoria==='nuevas'&&x.seleccionado&&
                        x.payload?.estadias?.length===filas.length))grupo=null;
                }
            }
            if(grupo)grupos.push(grupo);
            for(const x of filas){
                incluidas.add(x);
                if(!grupo&&x.accionable){
                    x.accionable=false;
                    x.estado='revision';
                    x.alertaGrupo='Confirma en «Ver informe» si las cabañas forman una sola reserva.';
                    x.cabanasRevision=g.cabanas;
                }
            }
        }
        for(const x of items){
            if(x.tipo!=='nueva'||!x.accionable||incluidas.has(x)||!x.actual?.reparto_grupo?.clave)continue;
            x.accionable=false;
            x.estado='revision';
            x.alertaGrupo='Falta verificar el grupo completo antes de crear la reserva.';
        }
        return grupos;
    }
    async function revalidarCambiosDetectados(registros,cliente,{generacion,desdeBurbuja=false}={}){
        let lista=(Array.isArray(registros)?registros:[]).map(r=>r.tipo==='modificacion'||r.tipo==='nueva'&&r.cambios?.length?
            {...r,cambios:cambiosGlosaHistorica(r)}:r);
        // Una marca antigua sin detalle no demuestra ni un alta ni una baja.
        // Contrastar sólo la evidencia tipada que aún figura en la ficha.
        // Estas comparaciones nunca son instrucciones para escribir.
        for(const r of lista){
            if(!r.alertaMemoria||r.tipo!=='modificacion'||r.cambios.length||!r.actual)continue;
            const f=r.actual;
            r.cambios=[];
            if(f.notas_importantes?.length)r.cambios.push({campo:'notas_importantes',ahora:f.notas_importantes});
            if(f.servicios?.length||f.menciones_servicio?.length)
                r.cambios.push({campo:'servicios',ahora:f.servicios||[],operacionesAlta:true});
        }
        if(!lista.length)return {items:[],resueltos:[],total:0,reservas:[],comparacion:[],generacion,q:null};
        const hoy=fechaCalendarioChile(new Date());
        const reaparecidas=lista.filter(r=>r.tipo==='retiro'&&r.actual&&r.fuente_vigente?.estado==='verificada');
        const reemplazos=[];
        lista=lista.filter(r=>!reaparecidas.includes(r));
        for(const r of reaparecidas){
            const existente=lista.some(x=>x.tipo==='nueva'&&x.fuente_vigente?.estado==='verificada'&&
                x.actual?.id===r.actual.id&&firmaReservaHistorial(x.actual)===firmaReservaHistorial(r.actual));
            if(existente)continue;
            const nueva={...r,id:'reaparecida:'+r.id,tipo:'nueva',anterior:null,cambios:[]};
            delete nueva.ids_origen;lista.push(nueva);reemplazos.push(nueva);
        }
        const grupos=new Map();
        for(const registro of lista.filter(x=>['modificacion','nueva','cancelacion','retiro'].includes(x.tipo))){
            const reserva=registro.actual||registro.anterior;
            if(!reserva)continue;
            const firma=firmaReservaHistorial(reserva);
            if(!grupos.has(firma))grupos.set(firma,{reserva:structuredClone(reserva),registros:[]});
            grupos.get(firma).registros.push(registro);
        }
        const entradas=[...grupos.values()];
        const reservas=entradas.map((grupo,indice)=>{
            const campos=new Set(grupo.registros.flatMap(x=>(x.cambios||[]).map(c=>c.campo)));
            if(grupo.registros.some(operacionesAltaVerificada) &&
                (grupo.reserva.servicios?.length || grupo.reserva.menciones_servicio?.length))campos.add('servicios');
            // Un alta necesita las notas vigentes completas, aunque el historial
            // sólo contenga el retiro obsoleto y no haya cambios de campo aislados.
            const notasAlta=grupo.registros.some(x=>x.tipo==='nueva'||x.altaDesdeFicha);
            const r={...structuredClone(grupo.reserva),_historial_indice:indice,
                _notasFuenteVigente:grupo.reserva,
                pagos:campos.has('servicios')?grupo.reserva.pagos||[]:[],
                pagos_sin_asociacion:campos.has('servicios')?grupo.reserva.pagos_sin_asociacion||[]:[],
                texto_original:notasAlta||campos.has('servicios')?grupo.reserva.texto_original||'':'',
                notas_importantes:notasAlta||campos.has('notas_importantes')?grupo.reserva.notas_importantes||[]:[],
                pagos_pendientes:notasAlta||campos.has('pagos_pendientes')?grupo.reserva.pagos_pendientes||[]:[],
                menciones_servicio:campos.has('servicios')?grupo.reserva.menciones_servicio||[]:[],
                servicios:campos.has('servicios')?grupo.reserva.servicios||[]:[]};
            return r;
        });
        const fechas=lista.flatMap(x=>[x.anterior?.fecha_checkin,x.anterior?.fecha_checkout,x.actual?.fecha_checkin,x.actual?.fecha_checkout]).filter(Boolean).sort();
        const incluyeServicios=lista.some(x=>(x.cambios||[]).some(c=>c.campo==='servicios'));
        const q={desde:fechas[0],hasta:fechas.at(-1),focal:true,incluirFinanzas:false,
            incluirServicios:incluyeServicios||lista.some(r=>r.rotuloFullDayVerificado),
            serviciosOperativos:incluyeServicios||lista.some(operacionesAltaVerificada)};
        const altasPDF=new Map();
        if(desdeBurbuja)for(const registro of lista){
            if(!registro.altaDesdeFicha||!registro.actual)continue;
            const cotejo=root.HAIKU_CLOUDBEDS_COTEJO_V1?.consultar(registro.actual);
            if(cotejo?.pdf&&cotejo.idReserva)altasPDF.set(registro,String(cotejo.idReserva).trim());
        }
        const vinculosPDF=altasPDF.size?new Set():undefined;
        const comparacion=await compararSistema(reservas,cliente,q,vinculosPDF);
        const conRetirosNotas=new Set(entradas.filter(g=>g.registros.some(r=>(r.cambios||[]).some(c=>
            ['notas_importantes','pagos_pendientes','observaciones_libro'].includes(c.campo)&&c.antes?.length))).map(g=>firmaReservaHistorial(g.reserva)));
        const reservaIds=[...new Set(Array.from(comparacion).filter(x=>x.estado==='asociada'&&conRetirosNotas.has(firmaReservaHistorial(x.libro)))
            .map(x=>x.sistema?.reserva_id).filter(Boolean))];
        // Una reserva puede tener estadías fuera del intervalo focal. Leer sólo
        // sus IDs para no confundir esa lectura parcial con notas retiradas.
        if(reservaIds.length){
            const relacionadas=[];
            for(let i=0;i<reservaIds.length;i+=100)relacionadas.push(...await leerEstadiasSistema(cliente,{reservaIds:reservaIds.slice(i,i+100)}));
            comparacion.snapshot.estadias_todas=[...new Map([...comparacion.snapshot.estadias_todas,...relacionadas].map(s=>[s.id,s])).values()];
            comparacion.snapshot.estadias=comparacion.snapshot.estadias_todas.filter(candidatoElegible);
        }
        const items=[],resueltos=reaparecidas.map(r=>r.id),resueltosDetalle=reaparecidas.map(r=>({...r,motivo:'reserva_reaparecida'})),filasPreparacion=[],reservasPreparacion=[];
        const altasRut = [];
        // compararSistema filtra fichas incompletas. Tras ese filtro el orden
        // de las filas ya no identifica el elemento original de la memoria.
        const porIndice=new Map(Array.from(comparacion,x=>[x.libro?._historial_indice,x]));
        const sugeridas=desdeBurbuja===true?await sugerirTotalesPDF(entradas,comparacion,generacion,cliente):null;
        const totalesPDF=new Map();
        for(let indice=0;indice<entradas.length;indice++){
            const grupo=entradas[indice],resultado=porIndice.get(indice);
            for(const detectado of grupo.registros){
                // Un alta pendiente puede recibir cambios después de que otro
                // operador ya guardó la reserva. Esos campos aún se comprueban.
                let registro=detectado;
                if(desdeBurbuja&&detectado.salidaAnteriorAlta&&detectado.tipo==='nueva'&&
                    comparacion.snapshot.estadias_todas.some(s=>s.fecha_checkin===grupo.reserva.fecha_checkin&&
                        s.fecha_checkout===detectado.salidaAnteriorAlta&&Number(s.cabana)===Number(grupo.reserva.cabana)&&
                        identidad(grupo.reserva,s).compatible)){
                    const motivo='Hay una reserva en Proyecto H con la salida anterior. Revisa la ampliación.';
                    items.push({...detectado,accionable:false,estado:'revision',alertaMemoria:motivo,
                        revision:{motivos:[motivo]},proyecto:motivo});
                    continue;
                }
                if(resultado?.estado==='sin_coincidencia'&&vinculosPDF?.has(altasPDF.get(detectado))){
                    const motivo='El ID de Cloudbeds ya figura en otra reserva de Proyecto H. Revisa el vínculo antes de incorporar.';
                    items.push({...detectado,accionable:false,estado:'revision',alertaCloudbeds:motivo,
                        revision:{motivos:[motivo]},proyecto:motivo});
                    continue;
                }
                // La nota ya forma parte del alta desde la ficha íntegra. Si
                // además hubo una extensión acreditada por el Libro y el PDF,
                // descartar también una estadía en H con la salida anterior.
                if(desdeBurbuja&&detectado.altaDesdeFicha&&detectado.alertaMemoria&&
                    grupo.registros.length===1&&resultado?.estado==='sin_coincidencia'&&
                    !resultado.sistema&&!resultado.candidatos?.length&&!resultado.candidatosDetalle?.length&&
                    preparacionAltaVigente(detectado,comparacion.snapshot.estadias_todas)){
                    registro={...detectado,tipo:'nueva',anterior:null,cambios:[]};
                }
                if(detectado.tipo==='nueva'&&resultado?.estado==='asociada'){
                    const cambios=[...detectado.cambios||[]];
                    if(operacionesAltaVerificada(detectado)&&resultado.sistema?.estado_operativo!=='checked_out'){
                        const i=cambios.findIndex(c=>c.campo==='servicios');
                        if(i<0)cambios.push({campo:'servicios',antes:[],ahora:detectado.actual.servicios||[],operacionesAlta:true});
                        else cambios[i]={...cambios[i],operacionesAlta:true};
                    }
                    if(cambios.length)registro={...detectado,tipo:'modificacion',cambios};
                }
                if(registro.tipo==='retiro'){
                    const candidatos=(comparacion.snapshot?.estadias_todas||[]).filter(s=>mismasFechas(grupo.reserva,s)&&
                        Number(s.cabana)===Number(grupo.reserva.cabana)&&identidad(grupo.reserva,s).confirmable);
                    if(registro.fuente_vigente?.estado!=='ausencia_verificada'){
                        items.push({...registro,estado:'revision',accionable:false,proyecto:registro.fuente_vigente?.motivo||
                            'Falta comprobar la continuidad y la cobertura del Libro. No se propone una baja.'});continue;
                    }
                    if(!candidatos.length){resueltos.push(registro.id);resueltosDetalle.push({...registro,motivo:'propuesta_retirada'});continue;}
                    const sistema=candidatos.length===1?candidatos[0]:null;
                    const origen=sistema&&separarObservacionesLibro(sistema.observaciones).bloques.length>0;
                    items.push({...registro,estado:'revision',accionable:false,sistema,
                        proyecto:origen?'Ya no aparece en el Libro. Revisa la reserva asociada mediante el flujo manual; se conservan historial y pagos.':
                            sistema?'Este registro no tiene evidencia de origen Libro. Puede ser una reserva válida creada en Proyecto H.':
                            'Hay varias estadías compatibles en Proyecto H; requiere revisión.'});continue;
                }
                if(registro.fuente_vigente?.estado==='cancelada'){
                    const compatibles=(comparacion.snapshot?.estadias||[]).filter(s=>identidad(grupo.reserva,s).compatible&&
                        (s.fecha_checkin===grupo.reserva.fecha_checkin||s.fecha_checkout===grupo.reserva.fecha_checkout));
                    if(!compatibles.length){
                        resueltos.push(registro.id);resueltosDetalle.push({...registro,motivo:'cancelada_en_libro'});
                    }else items.push({...registro,accionable:false,estado:'revision',sistema:compatibles.length===1?compatibles[0]:null});
                    continue;
                }
                if ((registro.tipo==='nueva'||registro.tipo==='modificacion') && resultado?.estado==='asociada' &&
                    (!registro.fuente_vigente||registro.fuente_vigente.estado==='verificada')){
                    const sistema=resultado.sistema, libro=grupo.reserva;
                    // Un cambio explícito de edades ya se muestra para aprobación.
                    // Para altas asociadas y otros cambios, comprobar también los totales desglosados.
                    const cambioEdades=detectado.tipo==='modificacion' &&
                        (registro.cambios||[]).some(c=>c.campo==='adultos'||c.campo==='ninos');
                    const alerta=conflictoHuespedes(libro,sistema,{
                        compararDesgloses:!cambioEdades && sistema.estado_operativo!=='checked_out'
                    });
                    const alertaSalida=libro.estado_operativo==='checked_out' && sistema.estado_operativo==='hospedada' &&
                        libro.fecha_checkout && libro.fecha_checkout<hoy ?
                        'El Libro indica salida y en Proyecto H sigue hospedado.' : null;
                    const salida=desdeBurbuja&&alertaSalida&&!alerta&&salidaPendiente(registro,grupo,resultado,comparacion,hoy);
                    if(salida)registro=salida;
                    else if(alerta||alertaSalida){
                        // Conservar el elemento y todos sus campos para revalidar tras la corrección.
                        const motivos=[alertaSalida,alerta].filter(Boolean);
                        items.push({...registro,estado:'revision',accionable:false,sistema,
                            revision:{motivos},...(alerta?{alertaOcupacion:alerta}:{}),
                            ...(alertaSalida?{alertaSalida}:{}),proyecto:motivos.join(' ')});
                        continue;
                    }
                }
                if(registro.tipo==='nueva'){
                    if(registro.fuente_vigente&&registro.fuente_vigente.estado!=='verificada'){
                        items.push({...registro,estado:'revision',accionable:false,sistema:resultado?.sistema||null,
                            revision:{motivos:[registro.fuente_vigente.motivo||'Falta comprobar esta reserva en el Libro vigente.'],candidatos:[]}});
                        continue;
                    }
                    if(resultado?.estado==='asociada'){resueltos.push(registro.id);continue;}
                    const canceladas=(comparacion.snapshot?.estadias_todas||[]).filter(s=>
                        mismasFechas(grupo.reserva,s)&&Number(grupo.reserva.cabana)===Number(s.cabana)&&identidad(grupo.reserva,s).compatible&&
                        /cancelad|no.?show/.test(S.normalizar(`${s.estado_reserva} ${s.estado_operativo}`)));
                    // "Nueva" es un alta detectada anteriormente en el Libro,
                    // no una orden de recrear una reserva que ya fue cancelada.
                    // Otra persona puede ocupar la misma CAB y fechas después
                    // de una cancelación. Eso no vuelve desconocida esta reserva.
                    // Conservar revisión si también hay una estadía vigente de
                    // identidad compatible: podría ser una reactivación o duplicado.
                    const vigentesCompatibles=(comparacion.snapshot?.estadias||[]).filter(s=>identidad(grupo.reserva,s).compatible);
                    if(canceladas.length&&!vigentesCompatibles.length){
                        if(canceladas.length===1){
                            resueltos.push(registro.id);
                            resueltosDetalle.push({...registro,sistema:canceladas[0],motivo:'ya_cancelada'});
                        }
                        else items.push({...registro,estado:'revision',accionable:false,
                            proyecto:'Existen varias reservas canceladas con esa identidad y estadía. Revisa cuál corresponde; no se creará otra reserva.'});
                        continue;
                    }
                    const pdf=!canceladas.length&&!vigentesCompatibles.length&&sugeridas?.get(resultado);
                    const evaluacion=evaluarFilaHistorial(pdf?
                        {...resultado,libro:{...resultado.libro,huespedes_total:pdf.total}}:resultado,comparacion);
                    // Una marca antigua sin detalle no sirve para actualizar.
                    // El alta solo se obtiene de la ficha actual y del plan normal
                    // tras descartar candidatos, cancelaciones y ocupación previa.
                    if(registro.altaDesdeFicha&&registro.alertaMemoria&&registro.fuente_vigente?.estado==='verificada'&&
                        !registro.anterior&&!registro.cambios?.length&&!registro.retirosServicios?.length&&
                        !registro.requiereConfirmarEstadia&&!registro.alertaServicio&&!registro.alertaOcupacion&&
                        !registro.alertaSalida&&!registro.alertaCloudbeds&&resultado?.estado==='sin_coincidencia'&&
                        !canceladas.length&&!vigentesCompatibles.length&&!resultado.candidatosDetalle?.length&&evaluacion.accionable){
                        registro={...registro,alertaMemoria:null,requiereInformeCompleto:false};
                    }
                    const accionable=!registro.alertaMemoria&&resultado?.estado==='sin_coincidencia'&&evaluacion.accionable&&
                        (!registro.fuente_vigente||registro.fuente_vigente.estado==='verificada');
                    const item={...registro,estado:accionable?'pendiente':'revision',accionable,revision:evaluacion.revision,
                        altaSinCoincidencia:resultado?.estado==='sin_coincidencia'&&!canceladas.length,
                        ...(accionable?{vistaIncorporacion:vistaIncorporacionHistorial(evaluacion.propuesta)}:{}),
                        proyecto:canceladas.length?'Encontré una reserva cancelada y otras estadías de esta persona. Revisa cuál corresponde antes de guardar cambios.':resultado?.estado||'sin coincidencia'};
                    items.push(item);
                    if(accionable){
                        if(pdf){
                            item.vistaIncorporacion.campos.push({etiqueta:'Huéspedes (PDF)',propuesto:String(pdf.total)});
                            totalesPDF.set(resultado.libro.id,pdf);
                        }
                        filasPreparacion.push(resultado);reservasPreparacion.push(resultado.libro);
                        const alta = altaConRut(evaluacion.propuesta?.reserva);
                        if (alta) altasRut.push({alta,item,fila:resultado});
                    }
                    continue;
                }
                if(registro.tipo==='cancelacion'){
                    const candidatos=(comparacion.snapshot?.estadias_todas||[]).filter(s=>mismasFechas(registro.anterior,s)&&Number(registro.anterior.cabana)===Number(s.cabana)&&identidad(registro.anterior,s).compatible);
                    const cancelada=candidatos.length===1&&/cancelad|no.?show/.test(S.normalizar(`${candidatos[0].estado_reserva} ${candidatos[0].estado_operativo}`));
                    if(cancelada){resueltos.push(registro.id);continue;}
                    items.push({...registro,estado:candidatos.length===1?'pendiente':'revision',accionable:false,
                        sistema:candidatos.length===1?candidatos[0]:null,
                        proyecto:candidatos.length===1?candidatos[0].estado_reserva||candidatos[0].estado_operativo:'No se pudo asociar de forma única'});
                    continue;
                }
                const sistemaHistorico=resultado?.estado==='asociada'&&resultado.sistema
                    ?resultado.sistema:asociacionHistoricaSegura(registro,comparacion);
                if(registro.fuente_vigente&&registro.fuente_vigente.estado!=='verificada'){
                    items.push({...registro,estado:'revision',accionable:false,sistema:sistemaHistorico||null,
                        revision:{motivos:[registro.fuente_vigente.motivo||'Falta comprobar esta reserva en el Libro vigente.'],candidatos:[]}});
                    continue;
                }
                if(!sistemaHistorico){
                    const canceladas=(comparacion.snapshot?.estadias_todas||[]).filter(s=>
                        mismasFechas(grupo.reserva,s)&&Number(grupo.reserva.cabana)===Number(s.cabana)&&identidad(grupo.reserva,s).compatible&&
                        /cancelad|no.?show/.test(S.normalizar(`${s.estado_reserva} ${s.estado_operativo}`)));
                    if(registro.alertaMemoria&&canceladas.length===1&&resultado?.estado==='sin_coincidencia'){
                        resueltos.push(registro.id);continue;
                    }
                    items.push({...registro,estado:'revision',accionable:false,revision:evaluarFilaHistorial(resultado,comparacion).revision,proyecto:canceladas.length===1?
                        'Esta estadía figura cancelada o No Show en Proyecto H. Requiere revisar su estado; no se reactivará ni recibirá servicios automáticamente.':
                        'No se pudo asociar de forma segura'});continue;
                }
                const pendientes=[];
                for(const cambio of registro.cambios||[]){
                    const detalle=detalleCambioHistorico(cambio,grupo.reserva,sistemaHistorico,comparacion,registro.cambios||[],registro.anterior);
                    if(detalle.pendiente)pendientes.push({...cambio,proyecto:detalle.proyecto,accionable:detalle.accionable,
                        ...(detalle.serviciosRetirados?{serviciosRetirados:detalle.serviciosRetirados}:{})});
                }
                const rotulo=revisarRotuloFullDay(registro,resultado,comparacion,pendientes);
                if(rotulo?.conciliado){
                    resueltos.push(registro.id);
                    resueltosDetalle.push({...registro,sistema:sistemaHistorico,motivo:'rotulo_full_day_verificado'});
                    continue;
                }
                if(registro.alertaMemoria&&sistemaHistorico.estado_operativo!=='checked_out'&&
                    (rotulo?.motivo||pendientes.length||!registro.cambios?.length)){
                    const alertaMemoria=rotulo?.motivo||registro.alertaMemoria;
                    items.push({...registro,estado:'revision',accionable:false,sistema:sistemaHistorico,
                        cambios:pendientes,alertaMemoria,revision:{motivos:[alertaMemoria]}});
                    continue;
                }
                if(!pendientes.length||registro.alertaMemoria&&sistemaHistorico.estado_operativo==='checked_out'){
                    resueltos.push(registro.id);
                    if(registro.fuente_vigente?.estado==='verificada')resueltosDetalle.push({...registro,sistema:sistemaHistorico,motivo:'ya_coincide'});
                    continue;
                }
                const libro=reservaPreparacionHistorial(grupo.reserva,sistemaHistorico,new Set(pendientes.map(x=>x.campo)),pendientes,registro.anterior);
                if(registro.salidaLibro)libro._omitirActualizacionNotas=true;
                const fila={...resultado,estado:'asociada',sistema:sistemaHistorico,libro,diferencias:pendientes.map(x=>x.campo)};
                const evaluacion=evaluarFilaHistorial(fila,comparacion);
                const preparable=pendientes.every(x=>x.accionable)&&evaluacion.accionable;
                // La estadía anterior permite mostrar el cambio. La comparación
                // vigente exige confirmar el destino cuando cambió la ubicación o el tramo.
                const requiereConfirmarEstadia=preparable&&resultado?.estado!=='asociada'&&
                    pendientes.some(c=>['cabana','fecha_checkin','fecha_checkout'].includes(c.campo));
                const accionable=preparable&&!requiereConfirmarEstadia;
                const item={...registro,cambios:pendientes,estado:accionable?'pendiente':'revision',accionable,sistema:sistemaHistorico,revision:evaluacion.revision,
                    retirosServicios:pendientes.flatMap(x=>x.serviciosRetirados||[])};
                const traslado=requiereConfirmarEstadia&&identidad(libro,sistemaHistorico).confirmable&&
                    resultado?.candidatosDetalle?.some(s=>s.id===sistemaHistorico.id)?sistemaHistorico:null;
                if(accionable||traslado){
                    item.vistaIncorporacion=vistaIncorporacionHistorial(evaluacion.propuesta,pendientes,sistemaHistorico);
                    item.preparacion={reservas:[libro],comparacion:comparacionPreparacionHistorial([fila],comparacion),generacion,
                        q:{...q,incluirServicios:false,serviciosOperativos:false},...(traslado?{traslado}:{})};
                }
                if(requiereConfirmarEstadia){
                    item.requiereConfirmarEstadia=true;
                    item.revision.motivos.push(traslado?'Confirma el cambio de la estadía existente en «Aprobación manual».':
                        'Comprueba la estadía existente en «Ver reserva» antes de confirmar el cambio.');
                }
                items.push(item);
                if(accionable){
                    filasPreparacion.push(fila);reservasPreparacion.push(libro);
                }
            }
        }
        const unicas=[...new Map(filasPreparacion.map(x=>[firmaReservaHistorial(x.libro),x])).values()];
        let prep=comparacionPreparacionHistorial(unicas,comparacion);
        // Una propuesta de varias cabañas conserva todas sus filas hasta que
        // se resuelva el grupo. En la confirmación se comprueba el alta entera.
        const individuales = new Set(prep.grupos.filter(g => g.items.length === 1).map(g => g.items[0]));
        const altasAComprobar = desdeBurbuja ? altasRut : altasRut.filter(x => individuales.has(x.fila));
        const {conflictos} = await revisarRutAltas(altasAComprobar.map(x => x.alta), cliente);
        const bloqueadas = new Set();
        for (const {alta,item,fila} of altasAComprobar) {
            const conflicto = conflictos.get(alta);
            if (!conflicto) continue;
            item.accionable = false;
            item.estado = 'revision';
            item.revision.motivos.push(conflicto.mensaje);
            item.revision.conflictoRutAlta = conflicto.mensaje;
            if (conflicto.motivo === 'nombre_distinto') {
                item.preparacion = {reservas:[fila.libro],comparacion:comparacionPreparacionHistorial([fila],comparacion),generacion,q};
            }
            item.proyecto = null;
            delete item.vistaIncorporacion;
            bloqueadas.add(firmaReservaHistorial(fila.libro));
        }
        const gruposAlta=desdeBurbuja?verificarAltasConjuntas(prep,items):[];
        const preparable = reserva => !bloqueadas.has(firmaReservaHistorial(reserva));
        if (bloqueadas.size) prep=comparacionPreparacionHistorial(unicas.filter(x => preparable(x.libro)),comparacion);
        const reservasPrep=[...new Map(reservasPreparacion.filter(preparable).map(x=>[firmaReservaHistorial(x),x])).values()];
        if(totalesPDF.size)totalesPDFPorComparacion.set(prep,totalesPDF);
        const fichasOperativas=new Map(items.filter(x=>x.sistema&&!x.alertaOcupacion&&!x.alertaSalida&&!x.alertaMemoria&&!x.requiereConfirmarEstadia&&(x.cambios||[]).some(c=>c.campo==='servicios'))
            .map(x=>[firmaReservaHistorial(x.actual),x.actual]));
        return {items,resueltos,resueltosDetalle,reemplazos:reemplazos.filter(r=>!resueltos.includes(r.id)),total:items.length,reservas:reservasPrep,comparacion:prep,generacion,
            ...(gruposAlta.length?{gruposAlta}:{}),
            serviciosContexto:comparacion.serviciosDetalle||[],notasContexto:comparacion.notasDetalle||[],
            revisionServicios:{reservas:[...fichasOperativas.values()],generacion},
            q:{...q,incluirServicios:false,serviciosOperativos:false}};
    }
    function actualizacionPagoLibro(p, s) {
        const propuesta = { monto:p.monto, moneda:p.moneda, medio_pago:medioLibroParaPagoExistente(p,s), folio:p.folio, bovtar:p.bovtar,
            codigo_autorizacion:p.codigo_autorizacion };
        if (p.fecha_comprobante && !mismaFechaCalendario(s.fecha_pago,p.fecha_comprobante)) propuesta.fecha_pago = p.fecha_comprobante + 'T12:00:00Z';
        if (p.medio_pago === 'transferencia') propuesta.referencia_externa = p.texto_original;
        if (medioLibro(p) === 'airbnb_prepaid_card' && p.referencia_externa) propuesta.referencia_externa = p.referencia_externa;
        const bovtarActual = bovtarSistemaCoincide(p,s) ? p.bovtar : (s.datos_origen?.bovtar || s.bovtar);
        return parcheLibro({ ...s, bovtar:bovtarActual, concepto_libro:s.datos_origen?.concepto_libro }, propuesta);
    }

    function separarObservacionesLibro(valor) {
        const texto=String(valor||''),bloques=[],incompletos=[],manual=[];
        const marcas=/\[(\/?)DATOS DEL LIBRO\]/gi;
        let desde=0,abierto=false,contenido='',malformado=false,m;
        while((m=marcas.exec(texto))){
            const parte=texto.slice(desde,m.index);desde=marcas.lastIndex;
            if(abierto)contenido+=parte;else manual.push(parte);
            if(!m[1]){
                if(abierto){incompletos.push(contenido);malformado=true;}
                abierto=true;contenido='';
            }else if(abierto){bloques.push(contenido.trim());abierto=false;contenido='';}
            else malformado=true;
        }
        if(abierto){incompletos.push(contenido+texto.slice(desde));malformado=true;}
        else manual.push(texto.slice(desde));
        return {base:manual.join('').trim(),bloques,incompletos,malformado};
    }

    function claveFragmentoObservacion(valor) {
        const texto = S.normalizar(valor).replace(/[.,;:]+$/g, '')
            .replace(/\blate\s*[- ]*\s*(?:check\s*[- ]*\s*)?out\b/g,'late checkout')
            .replace(/\b(\d{1,2}:\d{2})\s*(?:hrs?|hs|horas?)\b/g, '$1');
        const fragmentoRut = texto.match(/^(rut\s*:?\s*)?([\d.\s-]+[\dk])$/);
        return fragmentoRut ? (fragmentoRut[1] || '') + S.normalizarDocumento(fragmentoRut[2]) : texto;
    }

    function fragmentosObservaciones(valor) {
        const texto = String(valor ?? '').replace(/\[\/?DATOS DEL LIBRO\]/gi, '\n');
        const unicos = new Map();
        const fragmentos = typeof S.separarCampos === 'function'
            ? S.separarCampos(texto)
            : texto.split(/\r?\n|\s*\/+\s*/).map(x => x.trim()).filter(Boolean);
        for (const fragmento of fragmentos) {
            const clave = claveFragmentoObservacion(fragmento);
            if (clave && !unicos.has(clave)) unicos.set(clave, fragmento);
        }
        return [...unicos.values()];
    }

    function diferenciasObservaciones(anterior,guardado) {
        const antes=fragmentosObservaciones(anterior), despues=fragmentosObservaciones(guardado);
        const clavesAntes=new Set(antes.map(claveFragmentoObservacion));
        const clavesDespues=new Set(despues.map(claveFragmentoObservacion));
        return {
            añadidas:despues.filter(n=>!clavesAntes.has(claveFragmentoObservacion(n))),
            retiradas:antes.filter(n=>!clavesDespues.has(claveFragmentoObservacion(n)))
        };
    }

    function vistaIncorporacionHistorial(propuesta,detectados=[],sistema=null) {
        const alta=propuesta.estadias?.[0];
        const campos=[];
        const agregar=(campo,libro,anterior)=>{
            const privado=['titular_numero_documento','telefono_contacto','correo_contacto'].includes(campo);
            const etiqueta=({fecha_ingreso:'Entrada',fecha_salida:'Salida',titular_nombre:'Titular',
                estado_estadia:detectados.some(c=>c.campo==='estado_confirmacion')?'Confirmación':'Estado de la estadía',
                noches:'Noches'})[campo]||etiquetasActualizacion[campo]||campo;
            const mostrar=v=>privado&&v!=null&&v!==''?'Dato registrado':valorCambioIncorporacion(etiquetasActualizacion[campo],v,true);
            campos.push({etiqueta,propuesto:privado?'Dato del Libro':mostrar(libro),
                ...(anterior===undefined?{}:{anterior:mostrar(anterior)})});
        };
        if(alta){
            for(const campo of ['fecha_ingreso','fecha_salida','tipo_estadia','adultos','ninos','mascotas','estado_estadia']){
                if(alta.datos[campo]!=null)agregar(campo,alta.datos[campo]);
            }
            if(alta.noches>0)agregar('noches',alta.noches);
            return {campos, notas:diferenciasObservaciones(null,propuesta.reserva?.observaciones)};
        }
        const {reserva,estadia}=propuesta;
        for(const parche of [reserva,estadia]){
            for(const [campo,libro] of Object.entries(parche?.despues||{})){
                if(campo!=='observaciones')agregar(campo,libro,parche.antes[campo]);
            }
        }
        if(sistema&&estadia&&['fecha_ingreso','fecha_salida','tipo_estadia'].some(c=>Object.hasOwn(estadia.despues,c))){
            const cambios=estadia.despues;
            const antes=nochesSistema(sistema), despues=nochesSistema({...sistema,
                fecha_checkin:cambios.fecha_ingreso??sistema.fecha_checkin,fecha_checkout:cambios.fecha_salida??sistema.fecha_checkout,
                tipo_estadia:cambios.tipo_estadia??sistema.tipo_estadia});
            if(Number.isInteger(despues)&&despues>=0&&antes!==despues)agregar('noches',despues,Number.isInteger(antes)?antes:null);
        }
        const notas=Object.hasOwn(reserva?.despues||{},'observaciones')
            ?diferenciasObservaciones(reserva.antes.observaciones,reserva.despues.observaciones):null;
        return {campos,notas};
    }

    function unirObservacionesLibro(antes, propuestas, {conservarAnteriores=false,retirar=[],evidenciaAnterior=[]}={}) {
        const anterior = separarObservacionesLibro(antes);
        // Un marcador sin cierre no acredita el origen de todo lo que sigue.
        // Recuperar sólo fragmentos respaldados por otro bloque o esta propuesta;
        // conservar el resto como comentario manual para su revisión explícita.
        const acreditadas=new Set([...anterior.bloques,...propuestas,...retirar,...evidenciaAnterior].flatMap(fragmentosObservaciones).map(claveFragmentoObservacion));
        const recuperadas=anterior.incompletos.flatMap(fragmentosObservaciones).filter(x=>acreditadas.has(claveFragmentoObservacion(x)));
        const inciertas=anterior.incompletos.flatMap(t=>t.split(/\r?\n/).flatMap(linea=>{
            const partes=fragmentosObservaciones(linea),desconocidas=partes.filter(x=>!acreditadas.has(claveFragmentoObservacion(x)));
            return desconocidas.length===partes.length?[linea.trim()].filter(Boolean):desconocidas;
        }));
        const base=[anterior.base,...inciertas].filter(Boolean).join('\n');
        const lineas = [];
        const vistas = new Set(fragmentosObservaciones(base).map(claveFragmentoObservacion));
        const retiradas = new Set(retirar.map(claveFragmentoObservacion));
        const fuentes = conservarAnteriores ? [...anterior.bloques,...recuperadas,...propuestas] : propuestas;
        for (const propuesta of fuentes) {
            const partes = separarObservacionesLibro(propuesta);
            const contenidos = partes.bloques.length ? partes.bloques : [partes.base,...partes.incompletos].filter(Boolean);
            for (const linea of contenidos.flatMap(fragmentosObservaciones)) {
                const clave = claveFragmentoObservacion(linea);
                if (!clave || vistas.has(clave) || retiradas.has(clave)) continue;
                vistas.add(clave);
                lineas.push(linea);
            }
        }
        // El bloque vacío acredita un retiro confirmado. Mantiene el contrato
        // SQL de valores conocidos y evita confundirlo con una lectura ausente.
        const bloque = lineas.length||anterior.bloques.length||anterior.malformado
            ? `[DATOS DEL LIBRO]\n${lineas.join('\n')}\n[/DATOS DEL LIBRO]` : '';
        return [base, bloque].filter(Boolean).join('\n\n');
    }

    // Una reserva puede aparecer en grupos distintos (varias cabañas o estadías)
    // y cada grupo construía su propio parche contra el mismo snapshot. El primer
    // parche cambiaba observaciones y el segundo parecía entonces un cambio
    // externo, aunque ambos pertenecían a la misma operación. Consolidamos los
    // campos compartidos una sola vez y dejamos cada parche de estadía separado.
    function consolidarActualizacionesReserva(plan) {
        const grupos = new Map();
        for (const item of plan.items) {
            if (item.categoria !== 'actualizaciones' || item.payload?.tipo !== 'reserva_actualizar' || !item.payload.reserva_id) continue;
            const key = String(item.payload.reserva_id);
            if (!grupos.has(key)) grupos.set(key, []);
            grupos.get(key).push(item);
        }
        const reemplazos = new Map();
        const retirar = new Set();
        for (const items of grupos.values()) {
            if (items.length < 2) continue;
            const principal = items[0];
            const campos = new Set(items.flatMap(item => Object.keys(item.payload.reserva?.despues || {})));
            const antes = {}, despues = {}, cambios = [];
            let incompatible = false;
            for (const campo of campos) {
                const anteriores = items.map(item => item.payload.reserva?.antes?.[campo]).filter(v => v !== undefined);
                const propuestas = items.map(item => item.payload.reserva?.despues?.[campo]).filter(v => v !== undefined);
                const valoresAntes = [...new Map(anteriores.map(v => [JSON.stringify(v), v])).values()];
                if (valoresAntes.length !== 1) {
                    incompatible = true;
                    items.forEach(item => item.motivos.push(`Proyecto H entregó valores iniciales incompatibles para ${etiquetasActualizacion[campo] || campo}. Vuelve a comparar.`));
                    continue;
                }
                const valorAntes = valoresAntes[0];
                let valorLibro;
                if (campo === 'observaciones') valorLibro = unirObservacionesLibro(valorAntes, propuestas,
                    {retirar:items.flatMap(item=>item.fragmentosNotasRetirados||[])});
                else {
                    const unicos = [...new Map(propuestas.map(v => [JSON.stringify(v), v])).values()];
                    if (unicos.length !== 1) {
                        incompatible = true;
                        items.forEach(item => item.motivos.push(`El Libro contiene valores incompatibles de ${etiquetasActualizacion[campo] || campo} para la misma reserva.`));
                        continue;
                    }
                    valorLibro = unicos[0];
                }
                antes[campo] = valorAntes;
                despues[campo] = valorLibro;
                cambios.push({ campo: etiquetasActualizacion[campo] || campo, anterior: valorAntes ?? null, libro: valorLibro });
            }
            principal.payload.reserva = { antes, despues, cambios };
            principal.payload.cambios = [...cambios, ...(principal.payload.estadia?.cambios || [])];
            principal.cambios = principal.payload.cambios;
            for (const item of items.slice(1)) {
                item.payload.reserva = { antes:{}, despues:{}, cambios:[] };
                item.payload.cambios = [...(item.payload.estadia?.cambios || [])];
                item.cambios = item.payload.cambios;
                if (!item.payload.cambios.length && !incompatible) {
                    reemplazos.set(item.id, principal.id);
                    retirar.add(item);
                }
            }
        }
        if (retirar.size) {
            plan.items = plan.items.filter(item => !retirar.has(item));
            for (const item of plan.items) {
                item.dependeDe = [...new Set((item.dependeDe || []).map(id => reemplazos.get(id) || id))];
            }
        }
        return plan;
    }
    function idMovimientoIncorporacion(x) {
        const original = pagosEfectivosMedio.get(x.pago)?.original || x.pago;
        return 'pago:' + claveReserva(x.reserva) + ':' + source(original.origen) + ':' + JSON.stringify(original);
    }

    function totalDeclaradoWebpay(texto) {
        const importes = [...String(texto || '').matchAll(/(?:\$\s*|\bmonto\s*:?\s*)([\d.]+)/gi)]
            .map(m => Number(m[1].replace(/\./g, '')));
        if (!importes.length) return null;
        const valores = [...new Set(importes)];
        return valores.length === 1 && Number.isSafeInteger(valores[0]) && valores[0] > 0 ? valores[0] : NaN;
    }

    function distribucionWebpayMulticabana(grupo, comp, destinos) {
        if (grupo.length < 2 || grupo.length > 11) return null;
        const referencia = grupo[0].pago;
        const medio = medioLibro(referencia), autorizacion = normalizarId(referencia.codigo_autorizacion);
        if (!['webpay_credito','webpay_debito'].includes(medio) || !autorizacion) return null;
        const destinosValidos = new Map(comp.filter(x => x.estado === 'asociada').map(x => [claveReserva(x.libro), x.sistema]));
        const asignaciones = [];
        for (const {pago, reserva} of grupo) {
            const destino = destinos.get(claveReserva(reserva)), sistema = destinosValidos.get(claveReserva(reserva));
            if (!destino?.reserva_id || !destino.estadia_id || destino.bloqueado ||
                sistema?.reserva_id !== destino.reserva_id || sistema?.id !== destino.estadia_id ||
                sistema.grupo_reserva_id || sistema.tipo_estadia !== 'alojamiento' ||
                !mismasFechas(reserva, sistema) || !identidad(reserva, sistema).confirmable ||
                reserva.advertencias?.length || Number(reserva.cabana) !== Number(sistema.cabana) ||
                Number(pago.cabana) !== Number(sistema.cabana) ||
                pago.tipo_movimiento !== 'alojamiento' || pago.clasificacion_financiera !== 'pago_real' ||
                pago.pago_recibido !== true || pago.estado_pago !== 'registrado_en_libro' ||
                pago.moneda !== 'CLP' || medioLibro(pago) !== medio || pago.advertencias?.length ||
                !Number.isSafeInteger(pago.monto) || pago.monto <= 0 ||
                pago.fecha_bloque !== reserva.fecha_checkin || pago.fecha_bloque !== referencia.fecha_bloque ||
                !pago.fecha_comprobante || pago.fecha_comprobante !== referencia.fecha_comprobante ||
                normalizarId(pago.codigo_autorizacion) !== autorizacion || pago.folio || pago.bovtar ||
                !S.mismaPersona(pago.titular, referencia.titular) ||
                !pago.origen?.hoja || !pago.origen?.celda || !pago.texto_original) return null;
            asignaciones.push({pago, reserva, destino, sistema});
        }
        if (new Set(asignaciones.map(x => x.destino.reserva_id)).size !== 1 ||
            new Set(asignaciones.map(x => x.destino.estadia_id)).size !== grupo.length ||
            new Set(asignaciones.map(x => Number(x.sistema.cabana))).size !== grupo.length ||
            new Set(asignaciones.map(x => x.pago.origen.hoja)).size !== 1 ||
            new Set(asignaciones.map(x => source(x.pago.origen))).size !== grupo.length) return null;
        const total = asignaciones.reduce((suma, x) => suma + x.pago.monto, 0);
        const declarados = [...new Set(asignaciones.map(x => totalDeclaradoWebpay(x.pago.texto_original)).filter(x => x !== null))];
        if (!Number.isSafeInteger(total) || declarados.length > 1 || declarados.some(Number.isNaN)) return null;
        const componentes = asignaciones.sort((a,b) => Number(a.sistema.cabana)-Number(b.sistema.cabana))
            .map(({pago, reserva, destino, sistema}) => ({...pago, item_id:idMovimientoIncorporacion({pago,reserva}),
                reserva_id:destino.reserva_id, estadia_id:destino.estadia_id, titular_reserva:sistema.titular,
                fecha_salida:sistema.fecha_checkout}));
        const ids = componentes.map(x => x.item_id);
        return {tipo:'webpay_multicabana', id:'distribucion:' + ids.join('|'), ids, total,
            total_declarado:declarados[0] ?? null, titular:asignaciones[0].sistema.titular,
            reserva_id_ancla:componentes[0].reserva_id, componentes,
            dependeDe:[...new Set(asignaciones.flatMap(x => x.destino.dependeDe || []))]};
    }

    // Sólo preparación: no altera la lectura ni las asociaciones del Libro.
    // Un alojamiento y un Early Check-In pueden ser partes del mismo comprobante.
    // El operador debe aprobar cada parte; ningún conflicto genérico se flexibiliza.
    function distribucionesManuales(comp, destinos) {
        const salida = new Map(), movimientos = comp.pagosDetalle || [];
        const parteConfirmada = y => y?.pago?.pago_recibido === true &&
            y.pago.estado_pago === 'registrado_en_libro' &&
            (y.pago.tipo_movimiento === 'alojamiento' || /^early\s*(check\s*)?in$/i.test(y.pago.concepto?.trim()));
        const partePenalidad = y => {
            const p = y?.pago, monto = Number(p?.monto), montoPenalidad = Number(p?.monto_penalidad ?? p?.monto);
            return p?.tipo_movimiento === 'penalidad' && /penalidad/i.test(`${p.concepto || ''} ${p.texto_original || ''}`) &&
                Number(p.penalidad_porcentaje) === 10 && Number.isSafeInteger(monto) && monto > 0 && monto === montoPenalidad;
        };
        const parteComprobante = y => parteConfirmada(y) || partePenalidad(y);
        for (const x of movimientos) {
            if (salida.has(x) || !pagoTieneIdentificadorFuerte(x.pago) || !parteConfirmada(x)) continue;
            // El parser también muestra movimientos informativos o servicios no
            // cobrados que pueden repetir el folio del bloque. Primero se conservan
            // las partes confirmadas y la penalidad explícita. Si el comprobante
            // sólo tiene una tercera parte sin clasificar, se ofrece como penalidad
            // manual: el servidor todavía exige que coincida con el único ajuste
            // activo del 10% y que el total salde exactamente el grupo.
            const relacionados = movimientos.filter(y => pagoCoincide(x.pago,
                { ...y.pago, datos_origen: { bovtar: y.pago.bovtar } }));
            const webpayMulticabana = distribucionWebpayMulticabana(relacionados, comp, destinos);
            if (webpayMulticabana) {
                relacionados.forEach(y => salida.set(y, webpayMulticabana));
                continue;
            }
            let grupo = relacionados.filter(parteComprobante);
            let penalidadInferida = null;
            const alojamientos = relacionados.filter(y => parteConfirmada(y) && y.pago.tipo_movimiento === 'alojamiento');
            const penalidadesExplicitas = relacionados.filter(partePenalidad);
            const extras = relacionados.filter(y => !parteConfirmada(y) && !partePenalidad(y) &&
                Number.isSafeInteger(Number(y.pago?.monto)) && Number(y.pago.monto) > 0 && y.pago?.moneda === 'CLP' &&
                Boolean(y.pago?.fecha_comprobante) && Boolean(medioLibro(y.pago)) && y.pago?.origen?.hoja && y.pago?.origen?.celda);
            if (alojamientos.length === 2 && penalidadesExplicitas.length === 0 && extras.length === 1) {
                penalidadInferida = extras[0];
                grupo = [...alojamientos, penalidadInferida];
            }
            if (![2,3].includes(grupo.length)) continue;
            const esPenalidad = y => partePenalidad(y) || y === penalidadInferida;
            const tipoEfectivo = y => esPenalidad(y) ? 'penalidad' : y.pago.tipo_movimiento;
            const tipos = grupo.map(tipoEfectivo).sort().join('|');
            if (!['alojamiento|servicio','alojamiento|alojamiento','alojamiento|alojamiento|penalidad'].includes(tipos)) continue;
            const asignaciones = grupo.map(y => ({ movimiento:y, destino:destinos.get(claveReserva(y.reserva)) }));
            if (asignaciones.some(({destino}) => !destino?.reserva_id || !destino.estadia_id || destino.bloqueado)) continue;
            const r = x.reserva;
            if (!grupo.every(y => y.pago.fecha_bloque === y.reserva.fecha_checkin &&
                y.pago.fecha_comprobante === x.pago.fecha_comprobante && !!y.pago.fecha_comprobante &&
                ['folio','bovtar','codigo_autorizacion'].every(k => normalizarId(y.pago[k]) === normalizarId(x.pago[k])) &&
                Number(y.pago.cabana) === Number(y.reserva.cabana) && y.pago.moneda === 'CLP' &&
                medioLibro(y.pago) && medioLibro(y.pago) === medioLibro(x.pago) &&
                Number.isSafeInteger(y.pago.monto) && y.pago.monto > 0 &&
                (parteConfirmada(y) || esPenalidad(y)) &&
                y.pago.origen?.hoja && y.pago.origen?.celda)) continue;
            if (new Set(grupo.map(y => y.pago.origen.hoja)).size !== 1 ||
                new Set(grupo.map(y => source(y.pago.origen))).size !== grupo.length) continue;
            const total = grupo.reduce((n,y) => n + y.pago.monto, 0);
            if (!Number.isSafeInteger(total)) continue;
            const declarados = grupo.map(y => String(y.pago.texto_original || '').match(/\bmonto\b\s*:?[ \t]*\$?[ \t]*([\d.]+)/i)?.[1])
                .filter(Boolean).map(v => Number(v.replace(/\./g,'')));
            if (declarados.some(v => v !== total)) continue;
            const ids = grupo.map(idMovimientoIncorporacion).sort();
            let distribucion;
            if (tipos === 'alojamiento|servicio') {
                if (!grupo.every(y => claveReserva(y.reserva) === claveReserva(r))) continue;
                if (!grupo.every(y => S.mismaPersona(y.pago.titular,r.titular))) continue;
                const destino = asignaciones[0].destino;
                if (!asignaciones.every(item => item.destino.reserva_id === destino.reserva_id && item.destino.estadia_id === destino.estadia_id)) continue;
                const compatibles = (comp.snapshot?.estadias || []).filter(s => candidatoElegible(s) &&
                    S.mismaPersona(s.titular, r.titular) && s.fecha_checkin === r.fecha_checkin);
                if (compatibles.length !== 1 || compatibles[0].reserva_id !== destino.reserva_id ||
                    String(compatibles[0].id) !== String(destino.estadia_id)) continue;
                distribucion = { tipo:'estadia_partes', id:'distribucion:' + ids.join('|'), ids, total,
                    reserva_id_ancla:destino.reserva_id, estadia_id:compatibles[0].id, titular:r.titular, cabana:r.cabana,
                    dependeDe:[...new Set(asignaciones.flatMap(item => item.destino.dependeDe || []))],
                    componentes:asignaciones.map(({movimiento:y,destino:destinoParte}) => ({ ...y.pago,
                        item_id:idMovimientoIncorporacion(y), reserva_id:destinoParte.reserva_id,
                        estadia_id:destinoParte.estadia_id, grupo_reserva_id:compatibles[0].grupo_reserva_id || null,
                        titular_reserva:compatibles[0].titular })) };
            } else {
                const estadias = asignaciones.map(({destino}) => (comp.snapshot?.estadias || []).find(s =>
                    String(s.id) === String(destino.estadia_id) && s.reserva_id === destino.reserva_id));
                const grupoId = estadias[0]?.grupo_reserva_id;
                const titularesPago = new Set(grupo.map(y => S.normalizar(y.pago.titular)).filter(Boolean));
                const reservasLibro = grupo.filter(y => y.pago.tipo_movimiento === 'alojamiento').map(y => y.reserva);
                const seguro = grupoId && estadias.every(Boolean) && estadias.every(s => s.grupo_reserva_id === grupoId) &&
                    new Set(estadias.map(s => String(s.id))).size === 2 &&
                    new Set(estadias.map(s => String(s.reserva_id))).size === 2 &&
                    titularesPago.size === 1 &&
                    grupo.every((y,indice) => mismasFechas(y.reserva,estadias[indice]) &&
                        Number(y.reserva.cabana) === Number(estadias[indice].cabana)) &&
                    reservasLibro.length === 2 && identidad(reservasLibro[0],reservasLibro[1]).compatible;
                if (!seguro) continue;
                const componentes = asignaciones.map(({movimiento:y,destino},indice) => ({
                    ...y.pago,
                    ...(esPenalidad(y) ? {
                        tipo_movimiento_original:y.pago.tipo_movimiento,
                        tipo_movimiento:'penalidad', rol_comprobante:'penalidad_10',
                        penalidad_porcentaje:10, monto_penalidad:y.pago.monto,
                        clasificacion_manual_penalidad:y === penalidadInferida
                    } : {}),
                    item_id:idMovimientoIncorporacion(y), reserva_id:destino.reserva_id,
                    estadia_id:destino.estadia_id, grupo_reserva_id:grupoId, titular_reserva:estadias[indice].titular
                })).sort((a,b) => Number(a.tipo_movimiento === 'penalidad')-Number(b.tipo_movimiento === 'penalidad') || Number(a.cabana)-Number(b.cabana));
                const conPenalidad = tipos === 'alojamiento|alojamiento|penalidad';
                distribucion = { tipo:conPenalidad ? 'grupo_alojamiento_penalidad' : 'grupo_alojamiento',
                    id:'distribucion:' + ids.join('|'), ids, total,
                    reserva_id_ancla:componentes[0].reserva_id, grupo_reserva_id:grupoId, titular:estadias[0].titular,
                    titular_pago:grupo[0].pago.titular,
                    ...(conPenalidad ? { penalidad_monto:componentes.find(c => c.tipo_movimiento === 'penalidad').monto,
                        penalidad_porcentaje:10, penalidad_inferida:Boolean(penalidadInferida) } : {}),
                    dependeDe:[...new Set(asignaciones.flatMap(item => item.destino.dependeDe || []))], componentes };
            }
            grupo.forEach(y => salida.set(y, distribucion));
        }
        return salida;
    }

    const CAPACIDAD_PAGOS_SERVICIO_4C = Object.freeze({
        version: 1,
        contrato: 'aplicaciones_servicio_v1',
        rpc: 'haiku_incorporar_pago_servicios_libro_v1'
    });

    function capacidadPagosServicioValida(data) {
        return data?.version === CAPACIDAD_PAGOS_SERVICIO_4C.version &&
            data?.contrato === CAPACIDAD_PAGOS_SERVICIO_4C.contrato &&
            data?.rpc === CAPACIDAD_PAGOS_SERVICIO_4C.rpc &&
            data?.efectivo_sin_identificador === false;
    }

    async function consultarCapacidadPagosServicio(cliente) {
        if (!cliente?.rpc) return { disponible: false, motivo: 'La escritura protegida de pagos de servicios todavía no está disponible.' };
        try {
            const { data, error } = await cliente.rpc('haiku_libro_aplicaciones_servicio_capacidad_v1', {});
            if (error || !capacidadPagosServicioValida(data)) {
                return { disponible: false, motivo: 'La escritura protegida de pagos de servicios todavía no está disponible.' };
            }
            return { disponible: true, ...CAPACIDAD_PAGOS_SERVICIO_4C, efectivo_sin_identificador: false,
                conceptos_adicionales: Array.isArray(data.conceptos_adicionales) ? data.conceptos_adicionales : [],
                servicio_faltante_manual_v1:data.servicio_faltante_manual_v1 === true,
                doble_masaje_manual_v1:data.doble_masaje_manual_v1 === true,
                transferencia_late_checkout_sin_identificador_v1:data.transferencia_late_checkout_sin_identificador_v1 === true,
                revision_pago_admin_v1:data.revision_pago_admin_v1 === true,
                excedente_servicio_libro_v1:data.excedente_servicio_libro_v1===true,
                precio_cargo_libro_v1:data.precio_cargo_libro_v1===true,
                aplicar_pago_existente_v1:data.aplicar_pago_existente_v1===true,
                destino_alojamiento_libro_v1:data.destino_alojamiento_libro_v1===true };
        } catch (_) {
            return { disponible: false, motivo: 'La escritura protegida de pagos de servicios todavía no está disponible.' };
        }
    }

    function motivosDestinoFinanciero(resolucion, capacidad) {
        if (!resolucion) return ['No fue posible comprobar el destino financiero del pago de servicio.'];
        const adicionales = (resolucion.aplicaciones || []).filter(a => ['queque','pan','huevos'].includes(a.concepto_canon));
        const motivosCapacidad = [];
        if (adicionales.some(a => !capacidad?.conceptos_adicionales?.includes(a.concepto_canon))) {
            motivosCapacidad.push('Proyecto H todavía no anuncia soporte protegido para QUEQUE, PAN y HUEVOS.');
        }
        if (adicionales.length && !capacidad?.servicio_faltante_manual_v1) {
            motivosCapacidad.push('Proyecto H todavía no anuncia la resolución manual protegida del comprobante.');
        }
        if (resolucion.estado === 'destino_unico') {
            if (motivosCapacidad.length) return motivosCapacidad;
            return capacidad?.disponible ? [] : [capacidad?.motivo || 'El pago tiene un destino financiero seguro, pero la escritura protegida de servicios todavía no está disponible.'];
        }
        const aplicaciones=resolucion.aplicaciones || [];
        const sinCargo=[...new Set(aplicaciones.filter(a=>a.estado==='sin_destino' && a.concepto).map(a=>a.concepto))];
        const detalles = [...new Set(aplicaciones.filter(a=>!(a.estado==='sin_destino' && a.concepto))
            .map(a=>a.motivo).filter(Boolean))];
        if (sinCargo.length) {
            const nombres=new Intl.ListFormat('es-CL').format(sinCargo.map(c=>`«${c}»`));
            detalles.unshift(`${sinCargo.length===1?'Falta un cargo compatible':'Faltan cargos compatibles'} de ${nombres} en Proyecto H.`);
        }
        return [...(resolucion.mixto && resolucion.motivo ? [resolucion.motivo, ...detalles] :
            detalles.length ? detalles : [resolucion.motivo || 'El destino financiero requiere revisión.']),...motivosCapacidad];
    }

    function payloadPagoServicio4C(pago, destino, resolucion, snapshotFinanciero, aprobadoManualmente, itemId = null, decision = null, excedenteHabilitado=false) {
        if (!destino?.reserva_id || resolucion?.estado !== 'destino_unico') return null;
        const pagos = new Map((snapshotFinanciero?.pagos || []).map(item => [item.id, item]));
        const aplicaciones = (resolucion.aplicaciones || []).map(aplicacion => {
            const cargo = aplicacion.cargo || {};
            const servicio = cargo.servicio || {};
            const cantidad = (snapshotFinanciero?.aplicaciones || []).filter(item => item.cargo_id === aplicacion.cargo_id && pagos.get(item.pago_id)?.estado === 'confirmado').length;
            return {
                cargo_id: aplicacion.cargo_id,
                servicio_id: cargo.servicio_id || servicio.id || null,
                concepto_canon: aplicacion.concepto_canon || null,
                monto: Number(aplicacion.monto),
                saldo_esperado: Number(cargo.saldo_cargo),
                aplicado_esperado: Number(cargo.aplicado_neto || 0),
                cantidad_aplicaciones_esperada: cantidad,
                fecha_contexto: aplicacion.fecha || null,
                fecha_servicio_esperada: servicio.fecha_servicio || null
            };
        });
        const total = aplicaciones.reduce((suma, aplicacion) => suma + aplicacion.monto, 0);
        const validas = aplicaciones.length > 0 && aplicaciones.every(aplicacion =>
            aplicacion.cargo_id && aplicacion.servicio_id && aplicacion.concepto_canon &&
            Number.isSafeInteger(aplicacion.monto) && aplicacion.monto > 0 &&
            Number.isSafeInteger(aplicacion.saldo_esperado) && aplicacion.saldo_esperado > 0 &&
            Number.isSafeInteger(aplicacion.aplicado_esperado) && aplicacion.aplicado_esperado >= 0 &&
            Number.isSafeInteger(aplicacion.cantidad_aplicaciones_esperada) && aplicacion.cantidad_aplicaciones_esperada >= 0 &&
            aplicacion.fecha_servicio_esperada);
        const bovtar = pago.bovtar || null;
        const idFuerte = normalizarId(pago.codigo_autorizacion) || (normalizarId(pago.folio) && normalizarId(bovtar));
        // Sólo un Late Check-out pagado por transferencia puede usar aprobación
        // manual sin código bancario; nunca se convierte el BOVE en BOVTAR.
        const transferenciaManual = !idFuerte && decision?.tipo === 'asociacion_pago' &&
            Boolean(decision.usuario && itemId) && aprobadoManualmente === true &&
            medioLibro(pago) === 'transferencia' && D?.conceptoCanon(pago.concepto) === 'late_checkout' &&
            !pago.codigo_autorizacion && !pago.folio && !pago.bovtar &&
            resolucion.aplicaciones?.length === 1 && resolucion.aplicaciones[0].concepto_canon === 'late_checkout' &&
            pago.pago_recibido === true && pago.estado_pago === 'registrado_en_libro' &&
            pago.origen?.hoja && pago.origen?.celda;
        const excedente=Number(pago.monto)-total;
        const excedenteConfirmado=excedenteHabilitado&&aprobadoManualmente===true&&idFuerte&&!pago.transaccion_distribuida&&
            aplicaciones.length===1&&excedente>0&&excedente===resolucion.monto_sin_aplicar&&aplicaciones[0].monto===aplicaciones[0].saldo_esperado;
        if (!validas || total !== Number(pago.monto)&&!excedenteConfirmado || pago.moneda !== 'CLP' ||
            (!idFuerte && !transferenciaManual && !(decision?.tipo === REVISION_ADMIN_PAGO &&
                decision.auditoria?.tipo === 'efectivo_servicio' && aprobadoManualmente === true)) || !medioLibro(pago) || !pago.fecha_comprobante) return null;
        return {
            contrato: CAPACIDAD_PAGOS_SERVICIO_4C.contrato,
            reserva_ref: null,
            argumentos: {
                p_reserva_id: destino.reserva_id,
                p_monto: Number(pago.monto),
                p_medio_pago: medioLibro(pago),
                p_etapa_operativa: 'abono',
                p_fecha_pago: pago.fecha_comprobante,
                p_folio: pago.folio || null,
                p_codigo_autorizacion: pago.codigo_autorizacion || null,
                p_bove: bovtar,
                p_referencia_externa: (medioLibro(pago) === 'airbnb_prepaid_card' ? pago.referencia_externa || null : pago.texto_original) || null,
                p_observaciones: observacionesComprobante(pago),
                p_aplicaciones: [],
                p_modo_aplicacion: 'ninguno'
            },
            datos_origen: datosOrigenPago(pago,destino,{
                ...(transferenciaManual ? {
                    item_id:itemId,
                    transferencia_late_checkout_sin_identificador_v1:{
                        version:1,usuario:decision.usuario,item_id:itemId,reserva_id:destino.reserva_id,
                        monto:Number(pago.monto),fecha_comprobante:pago.fecha_comprobante,
                        origen:structuredClone(pago.origen)
                    }
                } : {}),
                ...(decision?.tipo === REVISION_ADMIN_PAGO ? {revision_pago_admin_v1:structuredClone(decision.auditoria),item_id:itemId} : {}),
                evidencia_libro: structuredClone(pago),
                ...(excedenteConfirmado?{excedente_servicio_libro_v1:{version:1,confirmado:true,monto_sin_aplicar:excedente}}:{}),
                aplicaciones_servicio_v1: {
                    version: CAPACIDAD_PAGOS_SERVICIO_4C.version,
                    reserva_id: destino.reserva_id,
                    monto_total: Number(pago.monto),
                    moneda: pago.moneda,
                    ...(excedenteConfirmado?{monto_sin_aplicar:excedente}:{}),
                    aplicaciones
                }
            }),
            aprobado_manualmente: aprobadoManualmente === true
        };
    }

    const claveDecisionPago = id => 'resolucion-pago:' + id;
    const revisionesPagoManual = new WeakMap();
    function invalidarPagoManual(decisiones, aprobados, id, generacion, motivo = null) {
        decisiones.delete(claveDecisionPago(id)); aprobados.delete(id);
        if (!revisionesPagoManual.has(decisiones)) revisionesPagoManual.set(decisiones,new Map());
        revisionesPagoManual.get(decisiones).set(id,{generacion,motivo});
    }
    const uuidPagoManual = valor => /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(valor || ''));
    const capacidadManualPago = (capacidad, apps) => capacidad?.disponible === true &&
        capacidad.servicio_faltante_manual_v1 === true && (apps || []).every(a =>
            !['queque','pan','huevos'].includes(a.concepto_canon) || capacidad.conceptos_adicionales?.includes(a.concepto_canon));
    const CONFIRMACION_AIRBNB = 'confirmacion_airbnb';
    function registroMedios(decisiones) {
        if (!mediosManuales.has(decisiones)) mediosManuales.set(decisiones,new Map());
        return mediosManuales.get(decisiones);
    }
    function invalidarMedioPago(decisiones,aprobados,id,generacion) {
        registroMedios(decisiones).delete(id);
        invalidarPagoManual(decisiones,aprobados,id,generacion);
    }
    function propuestaMedioPago(item,comp,generacion) {
        const p = item?.pagoLibro, original = pagosEfectivosMedio.get(p)?.original || p;
        const x = comp?.pagosDetalle?.find(x => x.pago === p), e = estadoComparacion(comp);
        const destino = destinoConfirmacionAirbnb(comp,x);
        if (!original || medioLibro(original) || !destino || item.pagoSistema || item.payload?.tipo === 'pago_actualizar' ||
            !root.HAIKU_LIBRO_PAGOS_CANON_V1?.pagoConMedioManual ||
            !root.HAIKU_LIBRO_LENGUAJE_NATURAL_V1?.clasificarMovimientoFinanciero || !Number.isSafeInteger(generacion) ||
            !/^[a-f0-9]{64}$/i.test(e?.version || '') || root.haikuTienePermiso?.('pagos.registrar') !== true ||
            !Number.isSafeInteger(original.monto) || original.monto <= 0 || original.moneda !== 'CLP' ||
            original.pago_recibido !== true || original.estado_pago !== 'registrado_en_libro' ||
            original.fecha_bloque !== x.reserva.fecha_checkin || !original.origen?.hoja || !original.origen?.celda ||
            original.clasificacion_financiera === 'nota_financiera') return null;
        return {tipo:DEFINIR_MEDIO_PAGO,generacion,version:e.version,reservaId:destino.reserva_id,estadiaId:destino.id,
            usuario:usuariosComparacion.get(comp),
            firma:pagosEfectivosMedio.get(p)?.decision.firma || firmaManualPago(comp,x),
            titular:x.reserva.titular,cabana:x.reserva.cabana,ingreso:x.reserva.fecha_checkin,salida:x.reserva.fecha_checkout,
            aplicaciones:[],original,medioActual:pagosEfectivosMedio.get(p)?.decision.medio || null};
    }
    // Leer dos veces evita aplicar una elección a un snapshot que cambió durante
    // la reconstrucción. La firma se calcula siempre sobre la evidencia cruda.
    async function compararConMediosManuales(reservas,result,decisiones,aprobados,cliente,generacion) {
        const raw = await compararSistema(reservas,cliente,result.q), registros = registroMedios(decisiones);
        if (!registros.size) return {reservas,comparacion:raw};
        const {data,error} = await cliente.auth.getSession(), e = estadoFuente(result);
        const aplicar = new Map();
        for (const [id,d] of [...registros]) {
            const x = raw.pagosDetalle.find(x => idMovimientoIncorporacion(x) === id), destino = destinoConfirmacionAirbnb(raw,x);
            let firma = x && firmaManualPago(raw,x);
            // Única transición propia permitida: servicio/cargo que acaba de
            // confirmar el RPC existente. Cualquier otro cambio invalida.
            const s = d.servicioCreado && raw.snapshot?.finanzas?.servicios.find(s => s.id === d.servicioCreado.id);
            if (s && destino && s.reserva_id === d.reservaId && s.estadia_id === d.estadiaId &&
                s.catalogo_servicios?.codigo === d.servicioCreado.codigo && s.fecha_servicio === d.servicioCreado.fecha &&
                Number(s.total) === d.servicioCreado.total && Number(s.cantidad) === d.servicioCreado.cantidad &&
                Number(s.personas) === d.servicioCreado.personas && s.tipo_cobro === 'normal' &&
                Number(s.precio_unitario_aplicado) === d.servicioCreado.precio && Number(s.monto_adicional) === 0 &&
                String(s.hora_inicio || '').replace(/^(\d{2}:\d{2})$/,'$1:00') === d.servicioCreado.hora &&
                firmaManualPago(raw,x,s.id) === d.firma) d.firma = firma;
            delete d.servicioCreado;
            if (error || !x || d.generacion !== generacion || d.version !== e?.version ||
                d.usuario !== data?.session?.user?.id || root.haikuTienePermiso?.('pagos.registrar') !== true ||
                d.reservaId !== destino?.reserva_id || d.estadiaId !== destino?.id || d.firma !== firma ||
                JSON.stringify(x.pago) !== d.evidencia) {
                invalidarMedioPago(decisiones,aprobados,id,generacion); continue;
            }
            aplicar.set(x.pago,d);
        }
        if (!aplicar.size) return {reservas,comparacion:raw};
        const efectivo = pago => {
            const d = aplicar.get(pago); if (!d) return pago;
            const copia = root.HAIKU_LIBRO_PAGOS_CANON_V1.pagoConMedioManual(pago,d.medio);
            const clasificar = root.HAIKU_LIBRO_LENGUAJE_NATURAL_V1?.clasificarMovimientoFinanciero;
            if (clasificar) copia.clasificacion_financiera = clasificar(copia);
            pagosEfectivosMedio.set(copia,{original:pago,decision:d}); return copia;
        };
        const copias = reservas.map(r => ({...r,pagos:(r.pagos || []).map(efectivo),pagos_sin_asociacion:(r.pagos_sin_asociacion || []).map(efectivo)}));
        const comparacion = await compararSistema(copias,cliente,result.q);
        const sesion = await cliente.auth.getSession(), estado = estadoFuente(result);
        const relectura = Object.assign([...raw],raw,{snapshot:comparacion.snapshot});
        let cambio = false;
        for (const [p,d] of aplicar) {
            const x = raw.pagosDetalle.find(x => x.pago === p);
            if (sesion.error || sesion.data?.session?.user?.id !== d.usuario || estado?.version !== d.version ||
                estado?.generacion !== generacion || root.haikuTienePermiso?.('pagos.registrar') !== true ||
                firmaManualPago(relectura,x) !== d.firma) {
                invalidarMedioPago(decisiones,aprobados,idMovimientoIncorporacion(x),generacion); cambio = true;
            }
        }
        return cambio ? compararConMediosManuales(reservas,result,decisiones,aprobados,cliente,generacion) : {reservas:copias,comparacion};
    }
    async function resolverMedioPago(result,decisiones,aprobados,plan,item,accion,cliente) {
        const p = item.manualPago?.tipo === DEFINIR_MEDIO_PAGO ? item.manualPago : item.resolucionMedio;
        if (!p || accion.tipo !== DEFINIR_MEDIO_PAGO ||
            !Object.hasOwn(root.HAIKU_LIBRO_PAGOS_CANON_V1.mediosCanonicos,accion.medio)) throw Error('Selecciona un medio de pago válido.');
        if (accion.medio === 'tarjeta_sin_especificar' && (!normalizarId(p.original.folio) ||
            !normalizarId(p.original.bovtar) || p.original.codigo_autorizacion))
            throw Error('Tarjeta (sin especificar) requiere Folio y BOVTAR del comprobante POS.');
        const vigente = async () => {
            await verificarFuenteManual(result,plan,item);
            const e = estadoFuente(result);
            if (accion.vigente?.() === false) throw Error('Revisión cancelada; no se guardó el medio.');
            if (e?.generacion !== p.generacion || e?.version !== p.version || root.haikuTienePermiso?.('pagos.registrar') !== true)
                throw Error('El Libro o el permiso cambió; vuelve a revisar.');
        };
        await vigente();
        const {data,error} = await cliente.auth.getSession(), usuario = data?.session?.user?.id;
        if (error || !usuario || usuario !== p.usuario) throw Error('La sesión cambió; vuelve a revisar.');
        const reservas = root.HAIKU_LIBRO_RESOLUCIONES_V1 && result.generacion !== undefined
            ? await root.HAIKU_LIBRO_RESOLUCIONES_V1.efectivos(reservasVigentes(result,contextoFuente(result)),result.generacion,cliente,()=>estadoFuente(result)) : reservasVigentes(result,contextoFuente(result));
        const crudo = await compararSistema(reservas,cliente,result.q); await vigente();
        const x = crudo.pagosDetalle.find(x => idMovimientoIncorporacion(x) === item.id), destino = destinoConfirmacionAirbnb(crudo,x);
        if (!x || !destino || destino.reserva_id !== p.reservaId || destino.id !== p.estadiaId ||
            JSON.stringify(x.pago) !== JSON.stringify(p.original) ||
            firmaManualPago(crudo,x) !== p.firma)
            throw Error('La evidencia o Proyecto H cambió; vuelve a revisar el medio.');
        const sesion = await cliente.auth.getSession(); await vigente();
        if (sesion.error || sesion.data?.session?.user?.id !== usuario) throw Error('La sesión cambió; vuelve a revisar.');
        const d = {medio:accion.medio,generacion:p.generacion,version:p.version,usuario,reservaId:p.reservaId,estadiaId:p.estadiaId,
            evidencia:JSON.stringify(x.pago),firma:firmaManualPago(crudo,x),
            auditoria:{version:1,medio:accion.medio,usuario,version_libro:p.version,generacion:p.generacion,
                elegido_en:new Date().toISOString(),origen:structuredClone(x.pago.origen),
                evidencia_original:{monto:x.pago.monto,moneda:x.pago.moneda,medio:x.pago.medio_pago || null,
                    fecha_comprobante:x.pago.fecha_comprobante || null,fecha_bloque:x.pago.fecha_bloque}}};
        invalidarPagoManual(decisiones,aprobados,item.id,p.generacion);
        revisionesPagoManual.get(decisiones)?.delete(item.id);
        delete plan.solicitudPendiente;
        registroMedios(decisiones).set(item.id,d);
        try {
            const siguiente = await prepararIncorporacion(result,decisiones,aprobados,cliente); await vigente();
            if (registroMedios(decisiones).get(item.id) !== d) throw Error('Proyecto H cambió; vuelve a definir el medio.');
            return siguiente;
        } catch (e) {
            invalidarMedioPago(decisiones,aprobados,item.id,p.generacion); throw e;
        }
    }
    function fechaConfirmacionAirbnbValida(fecha) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) return false;
        const date = new Date(fecha + 'T12:00:00Z');
        return Number.isFinite(date.getTime()) && date.toISOString().slice(0,10) === fecha;
    }
    function destinoConfirmacionAirbnb(comp, x) {
        const destinos = Array.from(comp || []).filter(r => r.libro === x?.reserva);
        const s = destinos.length === 1 && destinos[0].estado === 'asociada' ? destinos[0].sistema : null;
        return uuidPagoManual(s?.reserva_id) && uuidPagoManual(s?.id) && candidatoElegible(s) ? s : null;
    }
    function comprobanteAirbnbAsociado(comp,x,destino) {
        const p = x?.pago, r = x?.reserva;
        if (!p || !r || !destino) return false;
        if (r.pagos.includes(p)) return true;
        const titular = S.normalizar(p.titular);
        return r.pagos_sin_asociacion.includes(p) && (titular === 'el viajero ha pagado' ||
            !titular && root.HAIKU_LIBRO_PAGOS_CANON_V1?.firmaComprobanteAirbnb(p.texto_original)) &&
            p.cabana === r.cabana && p.cabana === destino.cabana && mismasFechas(r,destino) &&
            !p.advertencias?.length && !r.advertencias?.length &&
            comp.filter(i => i.libro?.cabana === p.cabana && i.libro.fecha_checkin === p.fecha_bloque).length === 1 &&
            comp.snapshot.estadias.filter(s => s.cabana === p.cabana && (s.fecha_checkin === p.fecha_bloque ||
                s.fecha_checkin < p.fecha_bloque && s.fecha_checkout > p.fecha_bloque)).length === 1;
    }
    function pagosRelacionadosAirbnb(comp, x, referencia = null) {
        const destino = destinoConfirmacionAirbnb(comp,x), p = x?.pago;
        if (!p || !destino) return [];
        const ref = String(referencia || p.referencia_externa || '').trim();
        const importes = [p.monto, p.desglose_airbnb?.total_viajero, p.desglose_airbnb?.ganancias_anfitrion]
            .filter(Number.isSafeInteger);
        return (comp.snapshot?.pagos_todos || comp.snapshot?.pagos || []).filter(s =>
            !/anulad|cancelad|invalid/.test(S.normalizar(s.estado)) && s.tipo_movimiento !== 'devolucion' && (
                origenPersistidoCoincide({p,result:{libro:x.reserva,sistema:destino}},s) ||
                medioSistema(s) === 'airbnb_prepaid_card' && (
                    ref && String(s.referencia_externa || '').trim() === ref ||
                    s.reserva_id === destino.reserva_id && importes.includes(Number(s.monto)) &&
                    String(s.moneda || 'CLP').toUpperCase() === p.moneda)));
    }
    function firmaConfirmacionAirbnb(comp,x) {
        return JSON.stringify([firmaManualPago(comp,{...x,reserva_sistema_id:destinoConfirmacionAirbnb(comp,x)?.reserva_id}),
            comp.snapshot?.tarifasAirbnb?.get(x.pago) || null]);
    }
    function propuestaConfirmacionAirbnb(item,comp,generacion) {
        const p = item?.pagoLibro, x = comp?.pagosDetalle?.find(x => x.pago === p);
        const estado = estadoComparacion(comp), destino = destinoConfirmacionAirbnb(comp,x);
        // El proxy de pagos focalizados omite el tipo del Libro para no proponer
        // cambios de estadía. En esa ruta, exigir alojamiento en el destino real
        // y una estancia nocturna; nunca convertir Full Day ni un tipo desconocido.
        const alojamiento = x?.reserva?.tipo_estadia === 'alojamiento' ||
            x?.reserva?.tipo_estadia == null && destino?.tipo_estadia === 'alojamiento' &&
            x.reserva.fecha_checkout > x.reserva.fecha_checkin;
        const asociado = comprobanteAirbnbAsociado(comp,x,destino);
        const admisibles = new Set([APROBACION_MANUAL_PAGO,FALTA_FECHA_COMPROBANTE]);
        if (!Number.isSafeInteger(generacion) || !/^[a-f0-9]{64}$/i.test(estado?.version || '') ||
            root.haikuTienePermiso?.('pagos.registrar') !== true || !destino ||
            !['dudosos','pagos'].includes(item.categoria) || item.pagoSistema || item.distribucionManual ||
            item.payload?.reserva_ref || item.payload?.contrato !== 'haiku_incorporar_libro_v1' ||
            !p || p.fecha_comprobante || p.tipo_movimiento !== 'alojamiento' || !alojamiento ||
            p.transaccion_distribuida || p.conflicto_distribucion || !Number.isSafeInteger(p.monto) || p.monto <= 0 ||
            p.moneda !== 'CLP' || medioLibro(p) !== 'airbnb_prepaid_card' ||
            root.HAIKU_LIBRO_PAGOS_CANON_V1?.medioDesdeTexto({...p,medio_pago:null}) !== 'airbnb_prepaid_card' ||
            p.pago_recibido !== true || p.estado_pago !== 'registrado_en_libro' ||
            !asociado || p.fecha_bloque !== x.reserva.fecha_checkin ||
            !p.origen?.hoja || !p.origen?.celda || item.motivos.some(m => !admisibles.has(m)) ||
            comp.pagosDetalle.filter(y => source(y.pago.origen) === source(p.origen) && y.reserva.id === x.reserva.id).length !== 1 ||
            pagosRelacionadosAirbnb(comp,x,item.decisionPagoManual?.referenciaExterna).length) return null;
        return {tipo:CONFIRMACION_AIRBNB,reservaId:destino.reserva_id,estadiaId:destino.id,
            titular:x.reserva.titular,cabana:x.reserva.cabana,ingreso:x.reserva.fecha_checkin,salida:x.reserva.fecha_checkout,
            generacion,version:estado.version,firma:firmaConfirmacionAirbnb(comp,x),
            usuario:item.decisionPagoManual?.usuario || null,aplicaciones:[]};
    }
    async function completarConfirmacionAirbnb(result,decisiones,aprobados,plan,item,accion,cliente) {
        const propuesta = item.manualPago;
        if (accion.tipo !== CONFIRMACION_AIRBNB || !fechaConfirmacionAirbnbValida(accion.fecha))
            throw Error('Ingresa la fecha real válida del correo de confirmación de Airbnb.');
        if (accion.confirmacionRecibida !== true) throw Error('Confirma que has recibido la confirmación de pago de Airbnb.');
        const vigente = async () => {
            await verificarFuenteManual(result,plan,item);
            const e = estadoFuente(result);
            if (typeof accion.vigente === 'function' && !accion.vigente()) throw Error('Revisión Airbnb cancelada; no se guardó la decisión.');
            if (e?.generacion !== propuesta.generacion || e?.version !== propuesta.version ||
                root.haikuTienePermiso?.('pagos.registrar') !== true) throw Error('El Libro o el permiso cambió; vuelve a revisar.');
        };
        await vigente();
        const {data,error} = await cliente.auth.getSession();
        if (error || !data?.session?.user?.id || propuesta.usuario && propuesta.usuario !== data.session.user.id)
            throw Error('La sesión cambió; vuelve a revisar la confirmación de Airbnb.');
        const actual = await prepararIncorporacion(result,decisiones,aprobados,cliente); await vigente();
        const nuevo = actual.items.find(i => i.id === item.id), comp = contextoVisualPlanes.get(actual);
        const x = comp.pagosDetalle.find(x => idMovimientoIncorporacion(x) === item.id);
        const referencia = String(accion.referencia || '').trim() || item.pagoLibro.referencia_externa || null;
        if (!nuevo?.manualPago || nuevo.manualPago.tipo !== CONFIRMACION_AIRBNB ||
            nuevo.manualPago.reservaId !== propuesta.reservaId || nuevo.manualPago.estadiaId !== propuesta.estadiaId ||
            nuevo.manualPago.firma !== propuesta.firma || pagosRelacionadosAirbnb(comp,x,referencia).length) {
            invalidarPagoManual(decisiones,aprobados,item.id,propuesta.generacion);
            throw Error('La reserva, el monto o los pagos de Proyecto H cambiaron; vuelve a revisar la confirmación Airbnb.');
        }
        const decision = {tipo:CONFIRMACION_AIRBNB,itemId:item.id,
            fuente:source(item.pagoLibro.origen),reservaLibroId:x.reserva.id,
            generacion:propuesta.generacion,version:propuesta.version,usuario:data.session.user.id,
            reservaId:propuesta.reservaId,estadiaId:propuesta.estadiaId,firma:propuesta.firma,
            fechaPago:accion.fecha,referenciaExterna:referencia,confirmacionRecibida:true};
        decisiones.set(claveDecisionPago(item.id),decision);
        aprobados.add(item.id); revisionesPagoManual.get(decisiones)?.delete(item.id);
        try {
            const siguiente = await prepararIncorporacion(result,decisiones,aprobados,cliente); await vigente();
            const preparado = siguiente.items.find(i => i.id === item.id);
            if (preparado?.decisionPagoManual !== decision || preparado.categoria !== 'pagos' || preparado.motivos.length)
                throw Error('La reserva, el monto o los pagos de Proyecto H cambiaron; vuelve a revisar la confirmación Airbnb.');
            return siguiente;
        } catch (e) {
            if (decisiones.get(claveDecisionPago(item.id)) === decision) {
                decisiones.delete(claveDecisionPago(item.id)); aprobados.delete(item.id);
            }
            throw e;
        }
    }
    function firmaManualPago(comp, movimiento, serviciosExcluidos = []) {
        const excluir = new Set(Array.isArray(serviciosExcluidos) ? serviciosExcluidos : [serviciosExcluidos]);
        const ordenar = valor => Array.isArray(valor) ? valor.map(ordenar).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b))) :
            valor && typeof valor === 'object' ? Object.fromEntries(Object.keys(valor).sort().map(k => [k,ordenar(valor[k])])) : valor;
        // La firma pertenece a un movimiento, no a todos los pagos visibles.
        // Revalidar otro item no altera su evidencia ni sus dependencias.
        const {pagos,pagos_sin_asociacion,servicios:solicitudes,...reserva} = movimiento.reserva;
        const p = movimiento.pago, snapshot = comp.snapshot || {};
        const resultado = Array.from(comp || []).find(r => claveReserva(r.libro) === claveReserva(movimiento.reserva));
        const destino = movimiento.reserva_sistema_id || resultado?.sistema?.reserva_id;
        const aplicacionesLibro = D?.aplicacionesLibro(p) || [];
        const conceptoCompatible = canon => aplicacionesLibro.some(a => !a.concepto_canon || a.concepto_canon === canon ||
            a.concepto_canon === 'tinaja' && ['tinaja_tonel','tinaja_jacuzzi'].includes(canon));
        const finanzas = snapshot.finanzas;
        const servicios = (finanzas?.servicios || []).filter(s => s.reserva_id === destino && !excluir.has(s.id) &&
            conceptoCompatible(D?.conceptoCanon([s.catalogo_servicios?.codigo,s.catalogo_servicios?.nombre,s.catalogo_servicios?.categoria].join(' '))));
        const serviciosPorId = new Map((finanzas?.servicios || []).map(s => [s.id,s]));
        const cargos = (finanzas?.cargos || []).filter(c => {
            const s = serviciosPorId.get(c.servicio_id), catalogo = s?.catalogo_servicios;
            return c.reserva_id === destino && !excluir.has(c.servicio_id) && conceptoCompatible(D?.conceptoCanon(
                [c.concepto,catalogo?.codigo,catalogo?.nombre,catalogo?.categoria].join(' ')));
        });
        const cargoIds = new Set(cargos.map(c => c.cargo_id));
        const aplicaciones = (finanzas?.aplicaciones || []).filter(a => cargoIds.has(a.cargo_id));
        const efectivo = snapshot.efectivo_aplicado;
        const cargosEfectivo = (efectivo?.cargos || []).filter(c => c.reserva_id === destino && !excluir.has(c.servicio_id) &&
            (c.tipo_cargo === 'alojamiento' ? p.tipo_movimiento === 'alojamiento' : conceptoCompatible(D?.conceptoCanon(c.concepto))));
        const cargosEfectivoIds = new Set(cargosEfectivo.map(c => c.cargo_id));
        const aplicacionesEfectivo = (efectivo?.aplicaciones || []).filter(a => cargosEfectivoIds.has(a.cargo_id));
        const pagosAplicados = new Set([...aplicaciones,...aplicacionesEfectivo].map(a => a.pago_id));
        const identidad = {p,result:{libro:movimiento.reserva,sistema:resultado?.sistema}};
        const referencia = String(p.referencia_externa || '').trim();
        const relacionados = (snapshot.pagos_todos || snapshot.pagos || []).filter(s =>
            pagoCoincide(p,s) || origenPersistidoCoincide(identidad,s) || pagosAplicados.has(s.id) ||
            referencia && String(s.referencia_externa || '').trim() === referencia ||
            s.reserva_id === destino && Number(s.monto) === Number(p.monto) &&
                !(normalizarId(codAutSistema(s)) || normalizarId(s.folio) && normalizarId(bovtarSistema(s))));
        // Mantener conflictos globales del mismo identificador/fuente. Las
        // decisiones de medios de comprobantes independientes quedan fuera.
        const competidores = (comp.pagosDetalle || []).filter(x => x !== movimiento).map(x => ({
            pago:pagosEfectivosMedio.get(x.pago)?.original || x.pago,reserva:claveReserva(x.reserva)
        })).filter(x => (
            pagoCoincide(p,{...x.pago,datos_origen:{bovtar:x.pago.bovtar}}) ||
            source(x.pago.origen) === source(p.origen) ||
            !pagoTieneIdentificadorFuerte(p) && x.reserva === claveReserva(movimiento.reserva) &&
                Number(x.pago.monto) === Number(p.monto) && medioLibro(x.pago) === medioLibro(p)));
        const estadias = (snapshot.estadias_todas || snapshot.estadias || []).filter(s =>
            s.reserva_id === destino || Number(s.cabana) === Number(reserva.cabana) &&
                s.fecha_checkin <= reserva.fecha_checkout && s.fecha_checkout >= reserva.fecha_checkin ||
            S.mismaPersona(s.titular,reserva.titular) && mismasFechas(reserva,s));
        return JSON.stringify(ordenar({reserva,pago:p,destino,estadias,relacionados,competidores,
            asociado:(pagos || []).includes(p),
            finanzas:aplicacionesLibro.length ? {disponible:finanzas?.disponible === true,cargos,servicios,aplicaciones} : null,
            efectivo:cargosEfectivo.length || aplicacionesEfectivo.length ? {disponible:efectivo?.disponible === true,
                cargos:cargosEfectivo,aplicaciones:aplicacionesEfectivo} : null}));
    }
    function firmaDestinoRevalidado(movimiento, comparacion, destinoActual = null) {
        if (!movimiento) return null;
        const resultado = Array.from(comparacion || []).find(item =>
            claveReserva(item.libro) === claveReserva(movimiento.reserva));
        const financiero = movimiento.destinoFinanciero || null;
        // El payload reducido sólo contiene cargo_id/monto. La concurrencia
        // necesita saldo y aplicado reales, incluso si el ID no cambió.
        const aplicaciones = financiero?.aplicaciones || financiero?.aplicaciones_payload || [];
        const cargos = new Map((comparacion?.snapshot?.finanzas?.cargos || []).map(c => [c.cargo_id,c]));
        const numero = valor => valor == null ? null : Number(valor);
        return JSON.stringify({
            reserva_id:destinoActual?.reserva_id || movimiento.reserva_sistema_id || resultado?.sistema?.reserva_id || null,
            estadia_id:resultado?.sistema?.id || null,
            estado:financiero?.estado || null,
            ...(movimiento.resolucionPago?.verificacionBloque ? {bloque_alojamiento:movimiento.resolucionPago.verificacionBloque} : {}),
            aplicaciones:aplicaciones.map(aplicacion => {
                const cargoId = aplicacion.cargo_id || aplicacion.cargo?.cargo_id || null;
                const cargo = cargos.get(cargoId) || aplicacion.cargo;
                return [cargoId,numero(aplicacion.monto),
                    numero(cargo?.saldo_cargo ?? aplicacion.saldo_esperado),
                    numero(cargo?.aplicado_neto ?? aplicacion.aplicado_esperado)];
            }).sort((a,b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
        });
    }
    function transferenciaLateManualSinId(p, capacidad) {
        return capacidad?.disponible === true &&
            capacidad.transferencia_late_checkout_sin_identificador_v1 === true &&
            p?.tipo_movimiento === 'servicio' && !p.transaccion_distribuida &&
            D?.conceptoCanon(p.concepto) === 'late_checkout' &&
            medioLibro(p) === 'transferencia' && !pagoTieneIdentificadorFuerte(p) &&
            !normalizarId(p.codigo_autorizacion) && !normalizarId(p.folio) && !normalizarId(p.bovtar) &&
            p.pago_recibido === true && p.estado_pago === 'registrado_en_libro' &&
            Number.isSafeInteger(p.monto) && p.monto > 0 && p.moneda === 'CLP' &&
            /^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha_comprobante || '')) &&
            Boolean(p.texto_original && p.origen?.hoja && p.origen?.celda);
    }
    const REVISION_ADMIN_PAGO = 'revision_admin_pago';
    const esAdminPagos = () => root.haikuSesion?.usuario?.activo === true &&
        root.haikuSesion?.roles?.some(r => r.codigo === 'administrador') === true;
    const motivoCabanaPago = m => /^El concepto del Libro indica CAB \d+, mientras el bloque corresponde a CAB \d+\.$/.test(m) ||
        m === 'La CAB del concepto contradice el destino del bloque bancario.';
    function casoRevisionAdminPago(comp,x) {
        const p = x?.pago, destino = destinoConfirmacionAirbnb(comp,x);
        if (!p || !destino || x.sistema ||
            p.conflicto_distribucion || p.transaccion_distribuida || pagoTieneIdentificadorFuerte(p) ||
            p.folio || p.bovtar || p.codigo_autorizacion ||
            p.moneda !== 'CLP' || !Number.isSafeInteger(p.monto) || p.monto <= 0 ||
            p.pago_recibido !== true || p.estado_pago !== 'registrado_en_libro' ||
            !fechaConfirmacionAirbnbValida(p.fecha_comprobante) || !p.origen?.hoja || !p.origen?.celda || !p.texto_original ||
            p.fecha_bloque !== x.reserva.fecha_checkin || Number(p.cabana) !== Number(destino.cabana) ||
            x.reserva.fecha_checkin !== destino.fecha_checkin || x.reserva.fecha_checkout !== destino.fecha_checkout ||
            x.reserva.advertencias?.length) return null;
        const medio = medioLibro(p), cabConcepto = Number(String(p.concepto || '').match(/^cab\s*(\d+)\b/i)?.[1]);
        const efectivo = medio === 'efectivo' && p.tipo_movimiento === 'servicio';
        const banco = S.evidenciaTransferencia?.(p);
        const cabana = medio === 'transferencia' && p.tipo_movimiento === 'alojamiento' && cabConcepto > 0 && cabConcepto !== Number(p.cabana) &&
            banco?.glosa_original && banco.numero_remitente && banco.pagador?.nombre &&
            banco.motivos?.length > 0 && banco.motivos.every(motivoCabanaPago) &&
            (x.resolucionPago?.motivos || x.motivos || []).every(motivoCabanaPago);
        if (!efectivo && !cabana) return null;
        const distintos = (a,b) => a && b && a !== b && !/REVISION/.test(a+b);
        const mismoDiaMonto = q => Number(q.monto) === p.monto &&
            (!q.fecha_pago || mismaFechaCalendario(q.fecha_pago,p.fecha_comprobante));
        const relacionados = (comp.snapshot?.pagos_todos || comp.snapshot?.pagos || []).some(q =>
            q.estado !== 'anulado' && q.tipo_movimiento === 'pago' && medioSistema(q) === medio &&
            (q.reserva_id === destino.reserva_id || cabana && banco.numero_remitente === q.datos_origen?.pagador?.numero_remitente) &&
            mismoDiaMonto(q) && !distintos(banco?.operacion_bancaria,q.datos_origen?.evidencia_transferencia?.operacion_bancaria));
        const otraFila = (comp.pagosDetalle || []).some(y => y !== x && medioLibro(y.pago) === medio &&
            Number(y.pago.monto) === p.monto && y.pago.fecha_comprobante === p.fecha_comprobante &&
            (y.reserva_sistema_id === destino.reserva_id || cabana &&
                S.evidenciaTransferencia?.(y.pago)?.numero_remitente === banco.numero_remitente) &&
            !distintos(banco?.operacion_bancaria,S.evidenciaTransferencia?.(y.pago)?.operacion_bancaria));
        const apps = x.destinoFinanciero?.aplicaciones || [];
        const bloqueo = relacionados || otraFila ? 'Hay otro pago o fila compatible; revisa ambos antes de confirmar.' :
            efectivo && (x.destinoFinanciero?.estado !== 'destino_unico' || apps.length !== 1 ||
                !comp.snapshot?.finanzas?.disponible) ? 'Primero registra o resuelve el servicio y vuelve a comparar.' : null;
        return {caso:efectivo ? 'efectivo_servicio' : 'cabana_transferencia',bloqueo,cabConcepto,
            reservaId:destino.reserva_id,estadiaId:destino.id,cabana:Number(p.cabana),titular:x.reserva.titular,
            ingreso:x.reserva.fecha_checkin,salida:x.reserva.fecha_checkout,aplicaciones:apps};
    }
    function propuestaRevisionAdminPago(item,comp,generacion,capacidad) {
        if (!esAdminPagos() || !Number.isSafeInteger(generacion) || !['dudosos','pagos'].includes(item.categoria) ||
            item.pagoSistema || item.distribucionManual) return null;
        const x = comp?.pagosDetalle?.find(x => x.pago === item.pagoLibro), caso = casoRevisionAdminPago(comp,x);
        if (!caso) return null;
        return {...caso,tipo:REVISION_ADMIN_PAGO,generacion,firma:firmaManualPago(comp,x),usuario:usuariosComparacion.get(comp),
            bloqueo:caso.bloqueo || (root.haikuTienePermiso?.('pagos.registrar') !== true ? 'Tu sesión no tiene permiso para registrar pagos.' :
                capacidad?.revision_pago_admin_v1 !== true ? 'La confirmación manual de estos pagos todavía no está habilitada en Proyecto H.' : null)};
    }
    async function resolverRevisionAdminPago(result,decisiones,aprobados,plan,item,accion,cliente) {
        const p = item.manualPago, motivo = String(accion.motivo || '').trim();
        const vigente = async () => {
            await verificarFuenteManual(result,plan,item);
            if (accion.vigente?.() === false || !esAdminPagos() || root.haikuTienePermiso?.('pagos.registrar') !== true ||
                p.generacion !== estadoFuente(result).generacion)
                throw Error('La revisión, el Libro o los permisos cambiaron; vuelve a revisar.');
        };
        await vigente();
        if (accion.tipo !== REVISION_ADMIN_PAGO || accion.confirmado !== true || motivo.length < 8 || motivo.length > 500 ||
            Number(accion.cabana) !== p.cabana) throw Error('Confirma el destino y escribe el motivo de la revisión.');
        const actual = await prepararIncorporacion(result,decisiones,aprobados,cliente); await vigente();
        const nuevo = actual.items.find(i => i.id === item.id), propuesta = nuevo?.manualPago;
        if (propuesta?.tipo !== REVISION_ADMIN_PAGO || propuesta.bloqueo || propuesta.firma !== p.firma ||
            propuesta.caso !== p.caso || propuesta.reservaId !== p.reservaId || propuesta.estadiaId !== p.estadiaId)
            throw Error(propuesta?.bloqueo || 'Proyecto H cambió; vuelve a revisar este pago.');
        const {data,error} = await cliente.auth.getSession(); await vigente();
        const usuario = data?.session?.user?.id;
        if (error || !usuario || usuario !== p.usuario) throw Error('La sesión cambió; vuelve a revisar.');
        const comp = contextoVisualPlanes.get(actual), x = comp.pagosDetalle.find(x => idMovimientoIncorporacion(x) === item.id);
        const auditoria = {version:1,tipo:p.caso,usuario,reserva_id:p.reservaId,estadia_id:p.estadiaId,
            cabana_confirmada:p.cabana,cabana_concepto:p.cabConcepto || null,concepto_original:x.pago.concepto,
            monto:x.pago.monto,fecha_pago:x.pago.fecha_comprobante,fecha_bloque:x.pago.fecha_bloque,
            origen:structuredClone(x.pago.origen),motivo,confirmado:true};
        const decision = {tipo:REVISION_ADMIN_PAGO,itemId:item.id,fuente:source(x.pago.origen),reservaLibroId:x.reserva.id,
            firma:p.firma,firmaDestino:firmaDestinoRevalidado(x,comp),generacion:p.generacion,usuario,reservaId:p.reservaId,auditoria};
        decisiones.set(claveDecisionPago(item.id),decision); aprobados.add(item.id);
        revisionesPagoManual.get(decisiones)?.delete(item.id);
        try { const siguiente = await prepararIncorporacion(result,decisiones,aprobados,cliente); await vigente(); return siguiente; }
        catch(e) { invalidarPagoManual(decisiones,aprobados,item.id,p.generacion); throw e; }
    }

    function propuestaManualPago(item, comp, generacion, capacidad) {
        if (!D || !Number.isSafeInteger(generacion) || root.haikuTienePermiso?.('pagos.registrar') !== true ||
            !['dudosos','pagos'].includes(item.categoria) || item.distribucionManual || item.pagoSistema) return null;
        const p = item.pagoLibro, transferenciaSinId = transferenciaLateManualSinId(p,capacidad);
        if (!p || p.tipo_movimiento === 'alojamiento' || p.conflicto_distribucion ||
            (!pagoTieneIdentificadorFuerte(p) && !transferenciaSinId) || p.moneda !== 'CLP' || !medioLibro(p) ||
            p.pago_recibido !== true || p.estado_pago !== 'registrado_en_libro' ||
            !p.fecha_comprobante || !p.texto_original || !p.origen?.hoja || !p.origen?.celda) return null;
        const x = comp?.pagosDetalle?.find(x => x.pago === p);
        const destinos = Array.from(comp || []).filter(r => r.libro === x?.reserva);
        if (destinos.length !== 1 || destinos[0].estado !== 'asociada') return null;
        const estadia = destinos[0].sistema;
        if (!uuidPagoManual(estadia?.reserva_id) || !uuidPagoManual(estadia?.id) ||
            estadia.reserva_id !== x.reserva_sistema_id || p.fecha_bloque !== x.reserva.fecha_checkin ||
            !comp.snapshot?.finanzas?.disponible ||
            (comp.snapshot.pagos || []).some(s => pagoCoincide(p,s))) return null;
        const apps = x.destinoFinanciero?.aplicaciones || [];
        if (transferenciaSinId) {
            // Evita un segundo abono por una transferencia ya registrada por otra vía.
            const posibleDuplicado = (comp.snapshot?.pagos_todos || comp.snapshot?.pagos || []).some(s =>
                s.reserva_id === estadia.reserva_id && s.tipo_movimiento === 'pago' &&
                s.estado !== 'anulado' && Number(s.monto) === p.monto &&
                medioSistema(s) === 'transferencia' &&
                String(s.fecha_pago || '').slice(0,10) === p.fecha_comprobante);
            const otraFila = (comp.pagosDetalle || []).some(y => y !== x &&
                y.reserva_sistema_id === estadia.reserva_id &&
                y.pago?.tipo_movimiento === 'servicio' &&
                D?.conceptoCanon(y.pago?.concepto) === 'late_checkout' &&
                medioLibro(y.pago) === 'transferencia' && Number(y.pago?.monto) === p.monto &&
                y.pago?.fecha_comprobante === p.fecha_comprobante);
            if (posibleDuplicado || otraFila || apps.length !== 1 || apps[0].concepto_canon !== 'late_checkout') return null;
        }
        if (!apps.length || apps.some(a => !Number.isSafeInteger(a.monto) || a.monto <= 0) ||
            apps.reduce((s,a) => s+a.monto,0) !== p.monto ||
            apps.some(a => !['destino_unico','sin_destino'].includes(a.estado))) return null;
        if (apps.some(a => a.estado === 'sin_destino' && comp.snapshot.finanzas.servicios.some(s => {
            const canon = D.conceptoCanon([s.catalogo_servicios?.codigo,s.catalogo_servicios?.nombre,s.catalogo_servicios?.categoria].join(' '));
            return s.reserva_id === estadia.reserva_id && !/cancelad|no_show/.test(s.estado_servicio || '') &&
                (canon === a.concepto_canon || a.concepto_canon === 'tinaja' && ['tinaja_tonel','tinaja_jacuzzi'].includes(canon));
        }))) return null;
        // Un cambio externo bloquea preparación, pero puede admitir una nueva
        // revisión explícita si el destino actual supera todas las guardas.
        if (item.motivos.some(m => /identificador repetido|Primero resuelve|no pertenece al bloque|no cumple el contrato|todavía no|no está disponible/i.test(m))) return null;
        return { tipo:p.transaccion_distribuida && !item.decisionPagoManual?.distribucionConfirmada ? 'distribucion_comprobante' :
            apps.some(a => a.estado === 'sin_destino') ? 'crear_servicio_faltante' :
            p.transaccion_distribuida ? 'distribucion_comprobante' : 'asociacion_pago',
            distribucionConfirmada:item.decisionPagoManual?.distribucionConfirmada === true,
            permiteDosMasajes:capacidad?.doble_masaje_manual_v1 === true && !pagosEfectivosMedio.has(p),
            usuario:item.decisionPagoManual?.usuario || null,
            reservaId:estadia.reserva_id, estadiaId:estadia.id, cabana:x.reserva.cabana,
            titular:x.reserva.titular, ingreso:x.reserva.fecha_checkin, salida:x.reserva.fecha_checkout,
            generacion, firma:firmaManualPago(comp,x), aplicaciones:apps };
    }
    const personasNoAplicanPagoManual = c => c?.unidad === 'unidad' &&
        [c.capacidad_incluida,c.capacidad_maxima,c.precio_persona_adicional].every(v => v === null);
    const precioCatalogoExactoPagoManual = (c,cantidad,precio,monto) => personasNoAplicanPagoManual(c) &&
        Number.isSafeInteger(cantidad) && cantidad > 0 && Number.isSafeInteger(precio) && precio > 0 &&
        precio === Number(c.precio_base) && precio*cantidad === monto;
    const codigoMasajeManual = codigo => /^masaje(?:Terapeutico|Descontracturante)(?:30|60)$/.test(codigo);
    const horaServicioManual = hora => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hora);

    function origenServicioManualPago(pago, aplicacion) {
        const identificador = normalizarId(pago.codigo_autorizacion) ||
            normalizarId(pago.folio)+':'+normalizarId(pago.bovtar);
        const origen = identificador === ':' ? 'transferencia:'+source(pago.origen).replace(/[^a-z0-9]/gi,'_')+
            ':'+pago.fecha_comprobante+':'+pago.monto : identificador;
        return origen+':'+aplicacion.concepto_canon+':'+aplicacion.indice;
    }

    function validarDosMasajesManual(accion, catalogo, aplicacion, propuesta) {
        if (!propuesta.permiteDosMasajes || aplicacion?.concepto_canon !== 'masaje' ||
            !Array.isArray(accion.masajes) || accion.masajes.length !== 2)
            throw Error('Esta aplicación no permite separar dos masajes.');
        const fecha = accion.fecha;
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isFinite(Date.parse(fecha)) ||
            new Date(fecha).toISOString().slice(0,10) !== fecha || fecha < propuesta.ingreso || fecha > propuesta.salida)
            throw Error('Selecciona una fecha de servicio dentro de la estadía.');
        const masajes = accion.masajes.map(fila => {
            const opciones = catalogo.filter(c => c.activo === true && c.codigo === fila?.codigo);
            const precio = Number(fila?.precio);
            if (opciones.length !== 1 || !codigoMasajeManual(fila.codigo) || !Number.isSafeInteger(precio) ||
                precio <= 0 || !horaServicioManual(fila.hora))
                throw Error('Completa el tipo, la hora y el precio de ambos masajes.');
            return {codigo:fila.codigo,hora:fila.hora,precio,base:Number(opciones[0].precio_base)};
        });
        if (masajes[0].codigo === masajes[1].codigo) throw Error('Elige dos servicios distintos del catálogo.');
        if (masajes[0].precio + masajes[1].precio !== aplicacion.monto)
            throw Error('La suma de ambos masajes debe coincidir con el Libro.');
        if (masajes.some(m => m.precio !== m.base) && accion.precioManualConfirmado !== true)
            throw Error('Confirma los precios cobrados y el total del Libro.');
        return masajes.map(({base,...masaje}) => masaje);
    }

    function verificarDestinosDosMasajes(movimiento, aplicacion, origen, masajes, fecha) {
        const aplicaciones = movimiento?.destinoFinanciero?.aplicaciones || [];
        return masajes.map((masaje,i) => {
            const marca = '[HAKU-LIBRO-SERVICIO:pago_manual:'+origen+':doble:'+(i+1)+']';
            const destinos = aplicaciones.filter(a => {
                const s = a.cargo?.servicio;
                return a.indice === aplicacion.indice && a.estado === 'destino_unico' && a.monto === masaje.precio &&
                    s?.observaciones?.startsWith(marca+'\n') && s.catalogo_servicios?.codigo === masaje.codigo &&
                    s.fecha_servicio === fecha && s.tipo_cobro === 'normal' && Number(s.cantidad) === 1 &&
                    Number(s.personas) === 1 && Number(s.total) === masaje.precio &&
                    Number(s.precio_unitario_aplicado) === masaje.precio && Number(s.monto_adicional) === 0 &&
                    String(s.hora_inicio || '').slice(0,5) === masaje.hora;
            });
            return destinos.length === 1 ? destinos[0].cargo.servicio.id : null;
        });
    }
    async function catalogoManualPago(cliente = root.haikuSupabase) {
        return paginas(() => cliente.from('catalogo_servicios')
            .select('id,codigo,nombre,categoria,activo,unidad,precio_base,requiere_horario,capacidad_incluida,capacidad_maxima,precio_persona_adicional')
            .eq('activo',true), 'codigo');
    }
    function identidadPagoExistente(pago){
        return Object.fromEntries(['id','reserva_id','monto','moneda','estado','tipo_movimiento','medio_pago',
            'folio','codigo_autorizacion','bove','datos_origen'].map(k=>[k,pago[k]??null]));
    }
    function estadoPagoExistente(pago,comp){
        const fin=comp?.snapshot?.finanzas;
        if(!fin?.disponible||!fin.cobertura_pagos_existentes?.includes(pago.id))return null;
        const devoluciones=(comp.snapshot.pagos_todos||[]).filter(p=>p.pago_origen_id===pago.id&&p.estado==='confirmado'&&p.tipo_movimiento==='devolucion');
        const ids=new Set(devoluciones.map(p=>p.id)),apps=fin.aplicaciones_pagos_existentes||[];
        const devuelto=devoluciones.reduce((n,p)=>n+Number(p.monto),0);
        const aplicado=apps.reduce((n,a)=>n+(a.pago_id===pago.id?Number(a.monto_aplicado):ids.has(a.pago_id)?-Number(a.monto_aplicado):0),0);
        return {aplicado,devuelto,disponible:Math.max(0,Number(pago.monto)-devuelto-aplicado),apps};
    }
    function proponerAplicacionExistente(item,comp,reserva,capacidad){
        const pago=item.pagoSistema,estado=pago&&estadoPagoExistente(pago,comp);
        if(item.pagoLibro?.tipo_movimiento!=='alojamiento'||item.pagoLibro.transaccion_distribuida||
            capacidad?.aplicar_pago_existente_v1!==true||root.haikuTienePermiso?.('pagos.registrar')!==true||
            pago?.estado!=='confirmado'||pago.tipo_movimiento!=='pago'||pago.moneda!=='CLP'||!estado?.disponible)return null;
        const fila=Array.from(comp).find(r=>r.libro===reserva&&r.estado==='asociada'),e=fila?.sistema;
        if(!e||e.reserva_id!==pago.reserva_id)return null;
        const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const cargos=comp.snapshot.finanzas.cargos.filter(c=>c.reserva_id===pago.reserva_id&&c.estadia_id===e.id&&
            c.tipo_cargo==='alojamiento'&&c.estado==='activo'&&Number(c.saldo_cargo)>0&&uuid.test(c.cargo_id))
            .sort((a,b)=>a.cargo_id.localeCompare(b.cargo_id));
        if(![pago.id,pago.reserva_id,e.id].every(v=>uuid.test(v))||!cargos.length)return null;
        return {reserva_id:pago.reserva_id,estadia_id:e.id,cabana:Number(reserva.cabana),ingreso:reserva.fecha_checkin,salida:reserva.fecha_checkout,
            pago_id:pago.id,pago_esperado:identidadPagoExistente(pago),fecha_pago_esperada:pago.fecha_pago||null,
            disponible_esperado:estado.disponible,aplicado_pago_esperado:estado.aplicado,devuelto_esperado:estado.devuelto,
            cargos:cargos.map(c=>({cargo_id:c.cargo_id,concepto:c.concepto||'Alojamiento',saldo_cargo_esperado:Number(c.saldo_cargo),
                monto_ajustado_esperado:Number(c.monto_ajustado),aplicado_cargo_esperado:Number(c.aplicado_neto||0),
                aplicacion_previa_esperada:estado.apps.filter(a=>a.pago_id===pago.id&&a.cargo_id===c.cargo_id).reduce((n,a)=>n+Number(a.monto_aplicado),0)}))};
    }
    function propuestaAplicacionExistente(p,cargoId,item,version){
        const cargo=p.cargos.find(c=>c.cargo_id===cargoId);if(!cargo)throw Error('Elige un cargo de alojamiento de esta estadía.');
        const {cargos,...base}=p;
        return {...base,...cargo,candidatos_esperados:cargos.map(c=>c.cargo_id),monto_aplicar:Math.min(p.disponible_esperado,cargo.saldo_cargo_esperado),
            origen_libro:item.pagoLibro.origen,version_libro:version,confirmado:true};
    }
    const operacionesAplicacionExistente=new WeakMap();
    async function resolverAplicacionExistente(result,decisiones,aprobados,plan,item,accion,cliente){
        const p=item?.aplicacionExistente;
        if(!p||!contextoVisualPlanes.has(plan)||accion.confirmado!==true)throw Error('Revisa y confirma la aplicación del pago existente.');
        const vigente=async()=>{await verificarFuenteManual(result,plan,item);
            if(accion.vigente?.()===false||root.haikuTienePermiso?.('pagos.registrar')!==true)throw Error('La revisión o el permiso cambió.');};
        await vigente();
        const sesion=await cliente.auth.getSession(),usuario=sesion.data?.session?.user?.id;
        if(sesion.error||!usuario)throw Error('Debe iniciar sesión.');
        const propuesta=propuestaAplicacionExistente(p,accion.cargoId,item,estadoFuente(result).version);
        let ops=operacionesAplicacionExistente.get(plan);if(!ops)operacionesAplicacionExistente.set(plan,ops=new Map());
        const firma=JSON.stringify([usuario,propuesta]),previa=ops.get(firma);
        const actual=await prepararIncorporacion(result,decisiones,aprobados,cliente);await vigente();
        if(!actual.capacidadServicios?.aplicar_pago_existente_v1||!previa&&
            JSON.stringify(actual.items.find(i=>i.id===item.id)?.aplicacionExistente)!==JSON.stringify(p))
            throw Error('El pago disponible, el destino o su saldo cambió. Vuelve a revisar la vista previa.');
        const op=previa||crearIdOperacion();ops.set(firma,op);
        const actualSesion=await cliente.auth.getSession();await vigente();
        if(actualSesion.error||actualSesion.data?.session?.user?.id!==usuario)throw Error('La sesión cambió.');
        const {data,error}=await cliente.rpc('haiku_libro_aplicar_pago_existente_v1',{p_operacion_id:op,p_propuesta:propuesta});
        if(error||data?.ok!==true||data.pago_id!==p.pago_id||data.cargo_id!==accion.cargoId)
            throw error||Error('La aplicación no fue confirmada. Reintenta la misma operación.');
        await Promise.allSettled([
            ()=>root.HAIKU_PAGOS_REFRESH_V1?.escrituraConfirmada?.('aplicar pago existente'),
            ()=>root.haikuRefrescarFichaSupabaseV2?.(p.reserva_id),
            ()=>root.HAIKU_RESUMEN_RESERVA_SITES_V1?.refrescarFinanzas?.(p.reserva_id),
            ()=>root.HAIKU_OPERACION_RESUMEN_FIX_V1?.refrescar?.()
        ].map(fn=>Promise.resolve().then(fn)));
        try{const siguiente=await prepararIncorporacion(result,decisiones,aprobados,cliente);
            siguiente.resultadoAplicacionExistente=data;return siguiente;
        }catch(_){
            plan.resultadoAplicacionExistente={...data,lecturaPendiente:true};plan.escrituraHabilitada=false;
            plan.items.forEach(i=>{i.seleccionado=false;i.aplicacionExistente=null;});
            item.aviso='Aplicación confirmada en el servidor. Falta releer el estado actual de este pago; vuelve a comparar.';
            return plan;
        }
    }
    const operacionesPrecioLibro=new WeakMap();
    async function resolverPrecioCargoLibro(result,decisiones,aprobados,plan,item,accion,cliente){
        const p=item?.precioServicioManual;
        if(!p||!contextoVisualPlanes.has(plan)||accion.confirmado!==true||
            String(accion.motivo||'').trim().length<8||String(accion.autorizacion||'').trim().length<8)
            throw Error('Confirma el precio final y su autorización independiente, con un motivo. El comprobante no basta.');
        const vigente=async()=>{await verificarFuenteManual(result,plan,item);
            if(accion.vigente?.()===false||root.haikuTienePermiso?.('pagos.registrar')!==true)throw Error('La revisión o el permiso cambió.');};
        await vigente();
        const sesion=await cliente.auth.getSession(),usuario=sesion.data?.session?.user?.id;
        if(sesion.error||!usuario)throw Error('Debe iniciar sesión.');
        const propuesta={...p,motivo:accion.motivo.trim(),autorizacion:accion.autorizacion.trim(),confirmado:true,
            version_libro:estadoFuente(result).version,origen:item.pagoLibro.origen,
            comprobante:[item.pagoLibro.folio,item.pagoLibro.bovtar].filter(Boolean).join(':')};
        let ops=operacionesPrecioLibro.get(plan);if(!ops)operacionesPrecioLibro.set(plan,ops=new Map());
        const firma=JSON.stringify([usuario,propuesta]);let op=ops.get(firma);
        const reintento=Boolean(op);
        const actual=await prepararIncorporacion(result,decisiones,aprobados,cliente);
        await vigente();
        const nuevo=actual.items.find(i=>i.id===item.id);
        if(!actual.capacidadServicios?.precio_cargo_libro_v1||!reintento&&JSON.stringify(nuevo?.precioServicioManual)!==JSON.stringify(p))
            throw Error('El cargo o el Libro cambió; revisa nuevamente el precio.');
        // Tras una respuesta perdida, el mismo UUID consulta el resultado confirmado.
        // Si no se confirmó, el servidor vuelve a exigir el snapshot original.
        if(!op){op=crearIdOperacion();ops.set(firma,op);}
        const sesionActual=await cliente.auth.getSession();await vigente();
        if(sesionActual.error||sesionActual.data?.session?.user?.id!==usuario)throw Error('La sesión cambió.');
        const {data,error}=await cliente.rpc('haiku_libro_ajustar_precio_cargo_v1',{p_operacion_id:op,p_propuesta:propuesta});
        if(error||data?.ok!==true)throw error||Error('El ajuste no fue confirmado. Reintenta esta misma operación.');
        aprobados.delete(item.id);
        const siguiente=await prepararIncorporacion(result,decisiones,aprobados,cliente);
        siguiente.resultadoPrecioCargo=data;
        return siguiente;
    }
    async function resolverAprobacionManualPago(result, decisiones, aprobados, plan, itemId, accion, cliente = root.haikuSupabase) {
        const item = plan.items.find(i => i.id === itemId), propuesta = item?.manualPago;
        if(accion.tipo==='aplicar_pago_existente_v1')return resolverAplicacionExistente(result,decisiones,aprobados,plan,item,accion,cliente);
        if(accion.tipo==='precio_cargo_libro_v1')return resolverPrecioCargoLibro(result,decisiones,aprobados,plan,item,accion,cliente);
        if (item && accion.tipo === DEFINIR_MEDIO_PAGO && contextoVisualPlanes.has(plan))
            return resolverMedioPago(result,decisiones,aprobados,plan,item,accion,cliente);
        if (!propuesta || !contextoVisualPlanes.has(plan)) throw Error('Este pago no tiene una resolución manual segura.');
        if (propuesta.tipo === REVISION_ADMIN_PAGO)
            return resolverRevisionAdminPago(result,decisiones,aprobados,plan,item,accion,cliente);
        if (propuesta.tipo === CONFIRMACION_AIRBNB)
            return completarConfirmacionAirbnb(result,decisiones,aprobados,plan,item,accion,cliente);
        const vigente = async () => {
            await verificarFuenteManual(result,plan,item);
            if (accion.vigente?.() === false) throw Object.assign(
                Error('Revisión cancelada; no se guardó la decisión manual.'),{haikuRevisionCancelada:true});
            if (propuesta.generacion !== estadoFuente(result).generacion ||
                root.haikuTienePermiso?.('pagos.registrar') !== true) throw Error('El Libro o el permiso cambió; vuelve a revisar.');
        };
        await vigente();
        const {data:sesion,error:sesionError} = await cliente.auth.getSession();
        if (sesionError || !sesion?.session?.user?.id) throw Error('Debe iniciar sesión.');
        if (propuesta.usuario && propuesta.usuario !== sesion.session.user.id) throw Error('La sesión cambió; vuelve a revisar la decisión manual.');
        await vigente();
        const actual = await prepararIncorporacion(result,decisiones,aprobados,cliente);
        await vigente();
        const nuevo = actual.items.find(i => i.id === itemId), comp = contextoVisualPlanes.get(actual);
        const movimiento = comp.pagosDetalle.find(x => idMovimientoIncorporacion(x) === itemId);
        if (!movimiento || movimiento.reserva_sistema_id !== propuesta.reservaId) throw Error('La reserva destino cambió; vuelve a revisar.');
        if (!capacidadManualPago(actual.capacidadServicios,movimiento.destinoFinanciero?.aplicaciones)) {
            throw Error('Proyecto H no anuncia todas las capacidades de la resolución manual; vuelve a revisar.');
        }
        const distribucionConfirmada = propuesta.distribucionConfirmada === true;
        const cancelar = async (conservarAnterior = false) => {
            if (!conservarAnterior) invalidarPagoManual(decisiones,aprobados,itemId,propuesta.generacion,
                'La revisión manual se canceló; revisa nuevamente este pago.');
            // Un RPC confirmado no se deshace: releer su estado real sin adoptar
            // una decisión nueva ni volver a abrir el panel cancelado.
            const siguiente = await prepararIncorporacion(result,decisiones,aprobados,cliente);
            siguiente.revisionManualCancelada = true;
            return siguiente;
        };
        const guardarDecision = async (comparacion, x, datos, aprobar) => {
            await vigente();
            const clave = claveDecisionPago(itemId), previa = decisiones.get(clave), aprobadoAntes = aprobados.has(itemId);
            const decision = { ...datos, itemId, fuente:source(x.pago.origen), reservaLibroId:x.reserva.id,
                firma:firmaManualPago(comparacion,x), firmaDestino:firmaDestinoRevalidado(x,comparacion),
                generacion:propuesta.generacion, usuario:sesion.session.user.id, reservaId:propuesta.reservaId };
            decisiones.set(clave,decision);
            if (aprobar) aprobados.add(itemId);
            revisionesPagoManual.get(decisiones)?.delete(itemId);
            try {
                // La siguiente lectura compara este item contra el snapshot
                // posterior validado; las referencias de los demás no cambian.
                const siguiente = await prepararIncorporacion(result,decisiones,aprobados,cliente);
                await vigente();
                return siguiente;
            } catch (error) {
                if (decisiones.get(clave) === decision) {
                    if (previa) decisiones.set(clave,previa); else decisiones.delete(clave);
                    if (aprobadoAntes) aprobados.add(itemId); else aprobados.delete(itemId);
                }
                if (error.haikuRevisionCancelada) return cancelar(Boolean(previa));
                throw error;
            }
        };
        if (accion.tipo === 'crear_servicio_faltante') {
            if (propuesta.tipo !== accion.tipo || root.haikuTienePermiso?.('servicios.crear') !== true ||
                !actual.capacidadServicios?.servicio_faltante_manual_v1) throw Error('No está disponible la creación protegida del servicio faltante.');
            const app = accion.indice == null || accion.indice === '' ? null :
                propuesta.aplicaciones.find(a => a.indice === Number(accion.indice) && a.estado === 'sin_destino');
            const catalogo = await catalogoManualPago(cliente); await vigente();
            if (accion.masajes !== undefined) {
                if (!actual.capacidadServicios.doble_masaje_manual_v1)
                    throw Error('Proyecto H aún no tiene habilitado el guardado de dos masajes.');
                const masajes = validarDosMasajesManual(accion,catalogo,app,propuesta);
                const origen = origenServicioManualPago(item.pagoLibro,app);
                const previos = verificarDestinosDosMasajes(movimiento,app,origen,masajes,accion.fecha);
                const firmaActual = firmaManualPago(comp,movimiento);
                if (firmaActual !== propuesta.firma && !(previos.every(Boolean) &&
                    firmaManualPago(comp,movimiento,previos) === propuesta.firma))
                    throw Error('Proyecto H cambió. Vuelve a revisar el comprobante.');
                let confirmados = false;
                try {
                    await vigente();
                    const {data,error} = await cliente.rpc('haiku_libro_registrar_dos_masajes_v1',{
                        p_reserva_id:propuesta.reservaId,p_estadia_id:propuesta.estadiaId,p_fecha:accion.fecha,
                        p_origen:origen,p_importe:app.monto,p_evidencia:item.pagoLibro.texto_original,
                        p_precio_confirmado:accion.precioManualConfirmado === true,p_masajes:masajes
                    });
                    if (error) throw error;
                    const ids = data?.servicio_ids;
                    if (!Array.isArray(ids) || ids.length !== 2 || new Set(ids).size !== 2 || !ids.every(uuidPagoManual))
                        throw Error('Proyecto H no confirmó ambos masajes. Revisa su estado antes de repetir.');
                    confirmados = true;
                    await vigente();
                    const posterior = await prepararIncorporacion(result,decisiones,aprobados,cliente);
                    await vigente();
                    const comparacionPosterior = contextoVisualPlanes.get(posterior);
                    const actualizado = comparacionPosterior.pagosDetalle.find(x => idMovimientoIncorporacion(x) === itemId);
                    const destinos = verificarDestinosDosMasajes(actualizado,app,origen,masajes,accion.fecha);
                    if (!ids.every((id,i) => id === destinos[i]) ||
                        firmaManualPago(comparacionPosterior,actualizado,ids) !== propuesta.firma) {
                        invalidarPagoManual(decisiones,aprobados,itemId,propuesta.generacion);
                        return prepararIncorporacion(result,decisiones,aprobados,cliente);
                    }
                    return await guardarDecision(comparacionPosterior,actualizado,
                        {tipo:accion.tipo,distribucionConfirmada},distribucionConfirmada);
                } catch (error) {
                    if (error.haikuRevisionCancelada && confirmados) return cancelar();
                    throw error;
                }
            }
            const opciones = catalogo.filter(c => c.activo === true && c.codigo === accion.codigo);
            const c = opciones.length === 1 ? opciones[0] : null;
            const canon = c && D.conceptoCanon([c.codigo,c.nombre,c.categoria].join(' '));
            const cantidad = Number(accion.cantidad), precio = Number(accion.precio);
            const sinPersonas = personasNoAplicanPagoManual(c), personas = sinPersonas ? 0 : Number(accion.personas);
            const fecha = String(accion.fecha || '');
            const fechaValida = /^\d{4}-\d{2}-\d{2}$/.test(fecha) &&
                Number.isFinite(Date.parse(fecha)) && new Date(fecha).toISOString().slice(0,10) === fecha;
            const hora = String(accion.hora || '');
            const horaValida = /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hora);
            if (!app || !canon || canon !== app.concepto_canon && !(app.concepto_canon === 'tinaja' && ['tinaja_tonel','tinaja_jacuzzi'].includes(canon))) throw Error('Selecciona un servicio conocido y compatible del catálogo real.');
            if (!sinPersonas && (!Number.isSafeInteger(personas) || personas < 0 ||
                c.capacidad_maxima != null && personas > c.capacidad_maxima || accion.personas === '' || accion.personas == null)) {
                throw Error('Completa Personas con un valor válido para la capacidad del catálogo.');
            }
            if ((c.requiere_horario === true || hora) && !horaValida) {
                throw Error(c.requiere_horario === true ? 'El catálogo exige una hora válida.' : 'La hora opcional debe ser válida.');
            }
            if (!Number.isSafeInteger(cantidad) || cantidad <= 0 ||
                !Number.isSafeInteger(precio) || precio <= 0 || !Number.isSafeInteger(precio*cantidad) ||
                precio*cantidad !== app.monto || accion.tipoCobro !== 'normal' ||
                !fechaValida || fecha < propuesta.ingreso || fecha > propuesta.salida) {
                throw Error('Completa fecha, cantidad, precio positivo y cobro normal válidos; el total debe coincidir con el Libro.');
            }
            if (!precioCatalogoExactoPagoManual(c,cantidad,precio,app.monto) && accion.precioManualConfirmado !== true) {
                throw Error('Confirma explícitamente el precio manual y el importe exacto del Libro.');
            }
            const resuelta = movimiento.destinoFinanciero?.aplicaciones?.find(a => a.indice === app.indice);
            const servicio = resuelta?.cargo?.servicio;
            const reutilizable = resuelta?.estado === 'destino_unico' && servicio?.catalogo_servicios?.codigo === c.codigo &&
                servicio.fecha_servicio === fecha && servicio.estadia_id === propuesta.estadiaId &&
                Number(servicio.total) === precio*cantidad && servicio.tipo_cobro === 'normal' &&
                Number(servicio.cantidad) === cantidad && Number(servicio.personas) === personas &&
                Number(servicio.precio_unitario_aplicado) === precio && Number(servicio.monto_adicional) === 0 &&
                String(servicio.hora_inicio || '').replace(/^(\d{2}:\d{2})$/,'$1:00') === (hora ? hora+':00' : '') &&
                firmaManualPago(comp,movimiento,servicio.id) === propuesta.firma;
            if (firmaManualPago(comp,movimiento) !== propuesta.firma && !reutilizable) {
                invalidarPagoManual(decisiones,aprobados,itemId,propuesta.generacion);
                throw Error('Proyecto H cambió mientras resolvías el pago. Vuelve a revisar.');
            }
            let servicioId;
            try {
                const marca = '[HAKU-LIBRO-SERVICIO:pago_manual:'+origenServicioManualPago(item.pagoLibro,app)+']';
                await vigente();
                const {data,error} = await cliente.rpc('haiku_registrar_servicio',{
                    p_reserva_id:propuesta.reservaId, p_estadia_id:propuesta.estadiaId,
                    p_codigo_servicio:c.codigo, p_fecha_servicio:fecha, p_hora:accion.hora || null,
                    p_cantidad:cantidad, p_personas:personas, p_precio_manual:precio,
                    p_tipo_cobro:'normal', p_motivo_cortesia:null,
                    p_observaciones:marca+'\n'+item.pagoLibro.texto_original
                });
                if (error) throw error;
                if (!data?.servicio_id) throw Error('Proyecto H no confirmó el servicio.');
                servicioId = data.servicio_id;
                const medio = registroMedios(decisiones).get(itemId);
                if (medio) medio.servicioCreado = {id:servicioId,codigo:c.codigo,fecha,total:app.monto,
                    cantidad,personas,precio,hora:hora ? hora+':00' : ''};
                await vigente();
                // Crear un servicio no aprueba ni registra un pago. El motor consulta
                // de nuevo servicio, cargo activo y saldo, y reconstruye el plan.
                const posterior = await prepararIncorporacion(result,decisiones,aprobados,cliente);
                await vigente();
                const compPosterior = contextoVisualPlanes.get(posterior);
                const movimientoPosterior = compPosterior.pagosDetalle.find(x => idMovimientoIncorporacion(x) === itemId);
                const servicioPosterior = compPosterior.snapshot.finanzas?.servicios.find(s => s.id === servicioId);
                if (!movimientoPosterior || !servicioPosterior || servicioPosterior.reserva_id !== propuesta.reservaId ||
                    servicioPosterior.estadia_id !== propuesta.estadiaId || servicioPosterior.catalogo_servicios?.codigo !== c.codigo ||
                    servicioPosterior.fecha_servicio !== fecha || servicioPosterior.tipo_cobro !== 'normal' ||
                    Number(servicioPosterior.cantidad) !== cantidad || Number(servicioPosterior.personas) !== personas ||
                    String(servicioPosterior.hora_inicio || '').replace(/^(\d{2}:\d{2})$/,'$1:00') !== (hora ? hora+':00' : '') ||
                    Number(servicioPosterior.total) !== app.monto ||
                    Number(servicioPosterior.precio_unitario_aplicado) !== precio || Number(servicioPosterior.monto_adicional) !== 0 ||
                    firmaManualPago(compPosterior,movimientoPosterior,servicioId) !== propuesta.firma) {
                    invalidarPagoManual(decisiones,aprobados,itemId,propuesta.generacion);
                    return prepararIncorporacion(result,decisiones,aprobados,cliente);
                }
                return await guardarDecision(compPosterior,movimientoPosterior,
                    {tipo:accion.tipo,servicioId,distribucionConfirmada},distribucionConfirmada);
            } catch (error) {
                if (error.haikuRevisionCancelada && servicioId) return cancelar();
                throw error;
            }
        }
        if (!['distribucion_comprobante','asociacion_pago'].includes(accion.tipo) ||
            propuesta.tipo !== accion.tipo ||
            (accion.tipo === 'asociacion_pago' ? nuevo?.destinoFinanciero?.estado !== 'destino_unico' :
                !movimiento.destinoFinanciero?.aplicaciones?.length || movimiento.destinoFinanciero.aplicaciones.some(a =>
                    !['destino_unico','sin_destino'].includes(a.estado))) ||
            firmaManualPago(comp,movimiento) !== propuesta.firma) {
            invalidarPagoManual(decisiones,aprobados,itemId,propuesta.generacion);
            throw Error('Proyecto H cambió o la distribución no es verificable. Vuelve a revisar.');
        }
        return guardarDecision(comp,movimiento,
            {tipo:accion.tipo,distribucionConfirmada:accion.tipo === 'distribucion_comprobante'},true);
    }

    function motivosRevisionComprobante({pago:p, reserva:r, motivos:motivosComparacion}, resolucion, pagoExtraJacuzzi) {
        const motivos = (motivosComparacion || []).filter(m => !resolucion?.motivos?.includes(m));
        if (!r.pagos.includes(p) && resolucion?.evidencia !== PAGO_BLOQUE_REVISION) {
            if (!String(p.titular || '').trim()) motivos.push('Falta identificar al titular en el detalle del comprobante. Verifica a qué reserva corresponde.');
            else if (!S.mismaPersona(r.titular,p.titular)) motivos.push(S.varianteTitular(r.titular,p.titular)
                ? 'El nombre del comprobante parece abreviado o tiene una diferencia de escritura. Confirma su asociación con esta reserva.'
                : 'El titular del comprobante difiere del titular de la reserva. Comprueba si el pago corresponde a esta estadía.');
            else if (r.advertencias?.length) motivos.push(...r.advertencias);
            else if (!p.advertencias?.length) motivos.push('El Libro dejó el comprobante sin una reserva única. Verifica su cabaña y fecha de ingreso.');
        }
        motivos.push(...(p.advertencias || []));
        const motivosCanonicos = resolucion && !['evidencia_insuficiente','sin_destino'].includes(resolucion.evidencia)
            ? resolucion.motivos || [] : [];
        motivos.push(...motivosCanonicos);
        const medio = medioLibro(p);
        if (!pagoTieneIdentificadorFuerte(p) && !motivosCanonicos.length && resolucion?.evidencia !== 'transferencia_bancaria_contextual') {
            if (medio === 'transferencia') motivos.push(S.evidenciaTransferencia?.(p)?.valida
                ? 'La glosa identifica al remitente. Comprueba el número de operación y el cargo que cubre.'
                : 'Falta una referencia bancaria verificable para asociar la transferencia. Revisa su comprobante.');
            if (medio === 'efectivo') motivos.push('Comprueba la recepción del efectivo y la reserva a la que se aplica.');
            if (medio === 'airbnb_prepaid_card') motivos.push('Comprueba la recepción del pago en Airbnb y su asociación a esta reserva.');
            if (medio?.startsWith('webpay_')) motivos.push('Falta el código de autorización de WebPay.');
            if (medio?.startsWith('tarjeta_')) {
                const faltantes = [!normalizarId(p.folio) && 'el folio', !normalizarId(p.bovtar) && 'la autorización'].filter(Boolean);
                if (faltantes.length) motivos.push(`Revisa ${faltantes.join(' y ')} en el comprobante de tarjeta.`);
            }
        }
        if (p.clasificacion_financiera === 'dudoso') motivos.push(root.HAIKU_LIBRO_LENGUAJE_NATURAL_V1?.motivoRevisionPago?.(p) ||
            'Comprueba en el Libro si los datos de esta fila acreditan un ingreso recibido.');
        if (pagosEfectivosMedio.has(p)) motivos.push('El medio de pago se indicó manualmente. Comprueba el comprobante y su destino.');
        if (pagoExtraJacuzzi) motivos.push('El comprobante es por personas adicionales de la Jacuzzi. Verifica el cargo al que se aplicará.');
        return [...new Set(motivos)];
    }

    function limitarPlanAbonosAviso(plan, origenes) {
        const porId = new Map(plan.items.map(item => [item.id, item]));
        const abonos = plan.items.filter(item => item.pagoLibro &&
            origenes.has(source((pagosEfectivosMedio.get(item.pagoLibro)?.original || item.pagoLibro).origen)));
        const ids = new Set(abonos.map(item => item.id));
        for (const item of abonos) {
            const actualizacion = item.payload?.tipo === 'pago_actualizar';
            const distribucionFuera = item.distribucionManual?.ids.some(id => !ids.has(id));
            if (actualizacion || distribucionFuera) {
                item.categoria = 'dudosos';
                item.seleccionado = false;
                item.aprobable = false;
                item.manualPago = null;
                item.resolucionMedio = null;
                item.payload = null;
                item.dependeDe = [];
                item.motivos.push(actualizacion
                    ? 'El pago ya tiene un registro. Revisa sus datos en Comparar Libro.'
                    : 'Revisa el comprobante completo en Comparar Libro.');
            }
        }
        // Mantener el alta y las correcciones que el comparador exige para estos abonos.
        for (const id of ids) for (const dependencia of porId.get(id)?.dependeDe || []) ids.add(dependencia);
        plan.items = plan.items.filter(item => ids.has(item.id));
    }

    function limitarPagoInformeCloudbeds(plan, comparacion, {pago, destino, autor}) {
        if (plan.contextoSeleccion.usuario !== autor) throw Error('La sesión cambió. Vuelve a comparar los informes.');
        const movimientos = comparacion.pagosDetalle.filter(x => source(x.pago.origen) === source(pago.origen));
        const [movimiento] = movimientos;
        const estadia = comparacion.find(x => x.estado === 'asociada' && x.libro === movimiento?.reserva)?.sistema;
        const camposComprobante = ['monto','fecha_comprobante','folio','bovtar','codigo_autorizacion'];
        if (movimientos.length !== 1 || estadia?.reserva_id !== destino.reservaId || estadia?.id !== destino.estadiaId ||
            Number(estadia.cabana) !== destino.cabana || estadia.fecha_checkin !== destino.fecha ||
            estadia.fecha_checkout !== movimiento.reserva.fecha_checkout ||
            camposComprobante.some(campo => movimiento.pago[campo] !== pago[campo]) ||
            medioLibro(movimiento.pago) !== medioLibro(pago))
            throw Error('Cambió el comprobante del Libro o la estadía destino. Vuelve a comparar los informes.');
        const item = plan.items.find(x => x.id === idMovimientoIncorporacion(movimiento));
        const pagoExistente = movimiento.sistema || movimiento.resolucionPago?.pagoSistema;
        if (item?.categoria === 'omitidos' && pagoExistente?.reserva_id === destino.reservaId) {
            plan.items = [item];
            return;
        }
        const aplicaciones = movimiento.destinoFinanciero?.aplicaciones || [];
        const servicio = item?.payload?.contrato === CAPACIDAD_PAGOS_SERVICIO_4C.contrato;
        // Una reserva puede reunir cargos de varias estadías.
        const cargoVerificado = servicio && aplicaciones.length > 0 && aplicaciones.every(a =>
            a.estado === 'destino_unico' && a.cargo?.estadia_id === estadia.id && a.cargo?.servicio?.estadia_id === estadia.id);
        const alojamiento = pago.tipo_movimiento === 'alojamiento' && movimiento.pago.tipo_movimiento === 'alojamiento' &&
            item?.payload?.argumentos?.p_modo_aplicacion === 'alojamiento';
        if (!item || item.dependeDe.length || item.distribucionManual || item.payload?.reserva_ref ||
            item.payload?.argumentos?.p_reserva_id !== destino.reservaId || (!alojamiento && !cargoVerificado) ||
            (!item.seleccionado && item.manualPago?.tipo !== 'asociacion_pago')) {
            throw Error(item?.motivos[0] || 'Revisa el cargo y el comprobante en Comparar Libro para confirmar este pago.');
        }
        if (alojamiento) {
            const cargos = (comparacion.snapshot.cargosAlojamiento || []).filter(c =>
                c.reserva_id === estadia.reserva_id && c.tipo_cargo === 'alojamiento' && c.estado === 'activo');
            const pendientes = cargos.filter(c => Number(c.saldo_cargo) > 0);
            const saldo = pendientes.reduce((total,c) => total + Number(c.saldo_cargo), 0);
            if (!pendientes.length || !Number.isSafeInteger(saldo) || saldo < pago.monto ||
                cargos.some(c => c.saldo_cargo == null || c.monto_ajustado == null ||
                    !Number.isSafeInteger(Number(c.saldo_cargo)) || !Number.isSafeInteger(Number(c.monto_ajustado)) ||
                    Number(c.saldo_cargo) < 0 || Number(c.saldo_cargo) > Number(c.monto_ajustado)) ||
                pendientes.some(c => !c.cargo_id || c.estadia_id !== estadia.id)) {
                throw Error('Comprueba el saldo de alojamiento y los cargos de esta estadía antes de confirmar.');
            }
            item.saldoAlojamiento = saldo;
            item.payload.datos_origen.alojamiento_cloudbeds_v1 = {
                estadia_id:estadia.id, salida:estadia.fecha_checkout,
                cargos:pendientes.map(c => ({id:c.cargo_id,saldo:Number(c.saldo_cargo)})).sort((a,b) => a.id.localeCompare(b.id))
            };
        }
        plan.items = [item];
    }

    function destinosPagoInformeCloudbeds(item) {
        if (item.payload.argumentos.p_modo_aplicacion === 'alojamiento')
            return [{nombre:'Alojamiento',saldo:item.saldoAlojamiento}];
        return item.destinoFinanciero.aplicaciones.map(a => {
            const servicio = a.cargo.servicio;
            return {
                nombre:servicio.catalogo_servicios?.nombre || a.cargo.concepto,
                cantidad:servicio.cantidad,
                fecha:servicio.fecha_servicio, hora:servicio.hora_inicio?.slice(0,5), monto:a.monto
            };
        });
    }

    function crearPlanIncorporacion(reservas, comp, decisiones = new Map(), aprobados = new Set(), anterior = null, capacidadServicios = null, origenesAbonosAviso = null) {
        const plan = { escrituraHabilitada: ESCRITURA_LIBRO, items: [], permisos: [], alcance: 'Registros visibles con la sesión actual' };
        const snapshot = comp.snapshot || { estadias: [], pagos: [] };
        const add = (categoria, id, texto, payload = null, motivos = [], dependeDe = [], permisos = []) => {
            const item = { categoria, id, texto, payload, motivos, dependeDe, permisos, seleccionado: !motivos.length && CATEGORIAS_GUARDABLES.includes(categoria) };
            plan.items.push(item); return item;
        };
        const destinos = new Map();
        // El destino financiero puede quedar demostrado por grupo, CAB y fechas
        // aunque la actualización de datos personales todavía tenga advertencias.
        // Se conserva aparte para no convertir un cambio de titular/RUT en un
        // falso bloqueo de pagos existentes o de un comprobante conjunto.
        const destinosFinancierosSeguros = new Map();
        const reservasDejadasPendientes = new Set();
        const usados = new Set();
        for (const g of comp.grupos || []) {
            const d = decisiones.get(g.clave);
            const conflictos = g.items.map(i => motivoCancelacionContradictoria(i.libro) || motivoContinuidadMensual(i)).filter(Boolean);
            if (conflictos.length) {
                g.items.forEach(i => reservasDejadasPendientes.add(claveReserva(i.libro)));
                const conservar = g.items.length === 1 && (g.items[0].reagendaConfirmada ||
                    d?.valor && preguntaPresentacion(g).opciones.some(o => o.valor === d.valor && o.categoria === 'mantener_activa'));
                const id = 'reserva:' + g.clave, titulo = descripcionGrupo(g);
                if (conservar) {
                    const estadia = g.items[0].reservaActiva;
                    add('asociadas', id, titulo + ' · Se mantiene la reserva activa.', {reserva_id:estadia.reserva_id});
                } else add('pendientes', id, titulo, null, [...new Set(conflictos)]);
                continue;
            }
            if (d && !d.valor) {
                g.items.forEach(x => reservasDejadasPendientes.add(claveReserva(x.libro)));
                add('pendientes', 'reserva:' + g.clave, descripcionGrupo(g), null,
                    ['Dejar pendiente: esta reserva y sus pagos no se incorporarán. Puedes continuar con los demás casos.']);
                continue;
            }
            const previa = anterior?.grupos?.find(x => x.clave === g.clave);
            let categoria = g.estado === 'asociada' ? 'asociadas' : g.estado === 'sin_coincidencia' ? 'nuevas' : 'pendientes';
            let destino = null;
            if (g.estado !== 'asociada' && d) {
                const opcion = preguntaPresentacion(g).opciones.find(o => o.valor === d.valor);
                if (opcion) {
                    categoria = opcion.categoria === 'independientes' ? 'nuevas' : opcion.categoria;
                    if (/^(asociar|estadia|actualizar):/.test(opcion.valor)) destino = snapshot.estadias.find(s => String(s.id) === opcion.valor.slice(opcion.valor.indexOf(':') + 1));
                } else categoria = 'pendientes';
            }
            const id = 'reserva:' + g.clave;
            const titulo = descripcionGrupo(g);
            if (g.items.some(i=>i.libro.resolucion_manual) &&
                (categoria !== 'nuevas' || g.items.some(i=>i.sistema || i.candidatosDetalle?.length || i.candidatos?.length))) {
                add('pendientes', id, titulo, null,
                    ['Requiere revisión manual: la resolución de ocupación V1 sólo permite crear reservas nuevas; no permite asociar, añadir ni modificar estadías de reservas existentes.']);
                continue;
            }
            if (categoria === 'pendientes') { add(categoria, id, titulo, null, ['Elige cómo tratar esta reserva en la comparación.']); continue; }
            const existentes = g.items.filter(i => i.sistema).map(i => i.sistema.reserva_id);
            const reservaId = destino?.reserva_id || (new Set(existentes).size === 1 ? existentes[0] : null);
            if (categoria === 'asociadas') {
                if (!reservaId && g.estado !== 'asociada') { add('pendientes', id, titulo, null, ['No hay una reserva destino única.']); continue; }
                const destinosExactosGrupo = new Map();
                if (destino && g.items.length > 1) {
                    const mismaUnidad = estadia => destino.grupo_reserva_id ?
                        estadia.grupo_reserva_id === destino.grupo_reserva_id : estadia.reserva_id === destino.reserva_id;
                    const asignaciones = g.items.map(i => snapshot.estadias.filter(estadia => mismaUnidad(estadia) &&
                        candidatoElegible(estadia) && mismasFechas(i.libro,estadia) && Number(i.libro.cabana) === Number(estadia.cabana)));
                    const unicas = asignaciones.every(lista => lista.length === 1) &&
                        new Set(asignaciones.map(lista => String(lista[0].id))).size === g.items.length &&
                        asignaciones.some(lista => String(lista[0].id) === String(destino.id));
                    if (unicas) g.items.forEach((i,indice) => destinosExactosGrupo.set(i,asignaciones[indice][0]));
                }
                let cambios = 0;
                const avisosInformativos = [...new Set(g.items.flatMap(i => i.libro.advertencias_informativas || []))];
                for (const i of g.items) {
                    const s = i.sistema || destinosExactosGrupo.get(i) || destino;
                    if (!s) continue;
                    const mismaUnidadFinanciera = estadia => destino?.grupo_reserva_id ?
                        estadia.grupo_reserva_id === destino.grupo_reserva_id : destino ?
                            estadia.reserva_id === destino.reserva_id : estadia.reserva_id === s.reserva_id;
                    const candidatosFinancieros = snapshot.estadias.filter(estadia => mismaUnidadFinanciera(estadia) &&
                        candidatoElegible(estadia) && mismasFechas(i.libro,estadia) && Number(i.libro.cabana) === Number(estadia.cabana));
                    const financiero = i.sistema && candidatoElegible(i.sistema) && mismasFechas(i.libro,i.sistema) &&
                        Number(i.libro.cabana) === Number(i.sistema.cabana) ? i.sistema :
                        candidatosFinancieros.length === 1 ? candidatosFinancieros[0] : null;
                    if (financiero) destinosFinancierosSeguros.set(claveReserva(i.libro), {
                        reserva_id:financiero.reserva_id, estadia_id:financiero.id,
                        grupo_reserva_id:financiero.grupo_reserva_id || null, titular:financiero.titular,
                        dependeDe:[], bloqueado:false
                    });
                    const hermanas = [...new Set([...g.items.filter(j => (j.sistema || destino)?.reserva_id === s.reserva_id),
                        ...Array.from(comp).filter(j=>j.estado==='asociada'&&j.sistema?.reserva_id===s.reserva_id)].map(j => j.libro))];
                    const compartido = { ...i.libro, texto_original:[...new Set(hermanas.map(r => r.texto_original).filter(Boolean))].join('\n'),
                        notas_importantes:[...new Set(hermanas.flatMap(r => r.notas_importantes || []))],
                        pagos_pendientes:[...new Set(hermanas.flatMap(r => r.pagos_pendientes || []))], servicios:serviciosReservaUnicos(hermanas) };
                    const notasCompartidas=notasCompartidasComparacion(compartido,s,comp);
                    const payload = actualizacionReservaLibro(notasCompartidas,s), updateId = 'actualizar:' + (i.libro.id || claveReserva(i.libro)) + ':' + s.id;
                    const motivos = g.items.length > 1 && destino && !i.sistema && !destinosExactosGrupo.has(i) ?
                        ['Elige por separado la estadía destino de cada cabaña.'] : [];
                    const alerta=conflictoHuespedes(i.libro,s);
                    if (alerta) {
                        add('pendientes','ocupacion:'+updateId,titulo,null,[alerta]);cambios++;
                        motivos.push(alerta);
                    }
                    for (const k of ['adultos','ninos','mascotas']) if (i.libro[k] != null && (!Number.isInteger(i.libro[k]) || i.libro[k] < (k === 'adultos' ? 1 : 0))) motivos.push('El Libro contiene una cantidad inválida de '+k+'.');
                    for (const k of ['rut_documento','correo','telefono']) if (new Set(hermanas.map(r => k === 'rut_documento' ? documentoCanon(r[k], r.tipo_documento) : S.normalizar(r[k])).filter(Boolean)).size>1) motivos.push('El Libro contiene valores incompatibles de '+k+' para la misma reserva.');
                    const dependeDe = [];
                    if(payload.revisionNotas){
                        add('pendientes','notas-abiertas:'+updateId,titulo,null,[payload.revisionNotas]);cambios++;
                        delete payload.revisionNotas;
                    }
                    if (payload.cambios.length) {
                        const item = add('actualizaciones', updateId, descripcionGrupo({...g, principal:i.libro, cabanas:[i.libro.cabana]}) + ' · Usar los datos del Libro', payload, motivos, [], ['reservas.editar']);
                        item.cambios = payload.cambios; cambios++; dependeDe.push(updateId);
                        if(Object.hasOwn(payload.reserva.despues,'observaciones'))item.fragmentosNotasRetirados=
                            diferenciasObservaciones(s.observaciones,payload.reserva.despues.observaciones).retiradas;
                        if (avisosInformativos.length) item.aviso = `Advertencia informativa: ${avisosInformativos.join(' ')}`;
                        if (['fecha_ingreso','fecha_salida','tipo_estadia'].some(k => k in payload.estadia.despues)) {
                            item.aviso = [item.aviso, 'La reprogramación requiere la revisión conjunta de servicios y notas.'].filter(Boolean).join(' ');
                            item.permisos.push('pagos.verificar');
                        }
                    }
                    const destinoFinanciero = destinosFinancierosSeguros.get(claveReserva(i.libro));
                    if (destinoFinanciero) {
                        const camposIdentidad = new Set(['titular_nombre','titular_numero_documento','titular_tipo_documento']);
                        const cambiaIdentidad = Object.keys(payload.reserva?.despues || {}).some(campo => camposIdentidad.has(campo));
                        // Adultos, estado y otros datos del Libro siguen siendo cambios
                        // opcionales. Sólo titular/RUT deben preceder al pago porque el
                        // destino financiero ya quedó probado por reserva, estadía, CAB,
                        // fechas y grupo exactos.
                        destinoFinanciero.dependeDe = cambiaIdentidad ? [...dependeDe] : [];
                    }
                    destinos.set(claveReserva(i.libro), { reserva_id:s.reserva_id, estadia_id:s.id, dependeDe, bloqueado:!!motivos.length });
                }
                if (!cambios) {
                    const categoriaCoincidente = g.estado === 'asociada' && previa && previa.estado !== 'asociada' ? 'omitidos' : 'asociadas';
                    const item = add(categoriaCoincidente, id, titulo + ' · Ya coincide con el Libro.', { reserva_id: reservaId, reserva_ids: [...new Set(existentes)] });
                    if (avisosInformativos.length) item.aviso = `Advertencia informativa: ${avisosInformativos.join(' ')}`;
                    if (categoriaCoincidente === 'asociadas') {
                        const clavesGrupo = new Set(g.items.map(i => claveReserva(i.libro)));
                        item.movimientosLibro = (comp.pagosDetalle || []).filter(x => clavesGrupo.has(claveReserva(x.reserva)));
                    }
                }
                continue;
            }
            const motivos = [];
            const estadias = [];
            for (const i of g.items) {
                const r = i.libro;
                if (categoria === 'estadias' && snapshot.estadias.some(s => s.reserva_id === reservaId && mismasFechas(r,s) && Number(r.cabana) === Number(s.cabana))) continue;
                const key = claveReserva(r);
                if (usados.has(key)) motivos.push('La misma estadía ya está preparada en otro elemento.');
                usados.add(key);
                if (!esReservaValida(r)) motivos.push('Faltan titular, CAB o fechas válidas.');
                if (!['alojamiento','full_day'].includes(r.tipo_estadia) || (r.tipo_estadia === 'full_day') !== (r.fecha_checkin === r.fecha_checkout)) motivos.push('Revisa el tipo de estadía y las fechas.');
                if (r.ocupacion_contradictoria) motivos.push('El total y el desglose de huéspedes del Libro se contradicen.');
                else if (r.huespedes_grupo && !S.totalPersonas(r)) motivos.push('Falta distribuir '+r.huespedes_grupo+' huéspedes entre las cabañas del grupo.');
                else if (!S.soloTotal(r) && (!Number.isInteger(r.adultos) || r.adultos < 1 || r.adultos > 32767)) motivos.push('Falta una cantidad válida de adultos.');
                if(S.soloTotal(r)){
                    const capacidad=typeof catalogoCabanasReserva!=='undefined' ? catalogoCabanasReserva[String(r.cabana)]?.capacidad : null;
                    if(capacidad && r.huespedes_total>capacidad)motivos.push('La ocupación supera la capacidad de la cabaña. Revisa el reparto.');
                }
                for (const k of ['ninos','mascotas']) if (r[k] != null && (!Number.isInteger(r[k]) || r[k] < 0 || r[k] > 32767)) motivos.push('Cantidad inválida: ' + k);
                const tarifa = r.tipo_estadia === 'full_day'
                    ? (r.resolucion_manual ? tarifaFullDay?.resolverLibro({adultos:r.adultos}) : tarifaFullDay?.resolverLibro(r)) : null;
                if (r.tipo_estadia === 'full_day' && (!tarifa || tarifa.bloqueada)) {
                    motivos.push(tarifa?.mensaje || 'No está disponible la regla Full Day. Vuelve a cargar y revisar la incorporación.');
                }
                estadias.push({ cabana_numero: r.cabana, datos: { fecha_ingreso: r.fecha_checkin, fecha_salida: r.fecha_checkout,
                    tipo_estadia: r.tipo_estadia === 'full_day' ? 'fullday' : 'alojamiento', adultos: r.adultos ?? null,
                    ...(S.soloTotal(r)?{huespedes_total:r.huespedes_total}:{}),
                    ninos: r.ninos ?? null, mascotas: r.mascotas ?? null, estado_estadia: estadoLibro(r) || 'pendiente' }, noches: r.tipo_estadia === 'full_day' ? 0 : (Date.parse(r.fecha_checkout)-Date.parse(r.fecha_checkin))/86400000,
                    ...(tarifa && !tarifa.bloqueada ? { tarifas: { [r.fecha_checkin]: tarifa.tarifa } } : {}),
                    estado_libro: r.estado_operativo || null, notas: r.notas_importantes || [], solicitudes: r.servicios || [],
                    ...(r.resolucion_manual ? {ocupacion_manual:true,libro_origen:r.libro_origen,resolucion_manual:r.resolucion_manual} : {}) });
            }
            const reparto=g.items.map(i=>i.libro).filter(r=>r.reparto_grupo);
            if(reparto.length && reparto.every(r=>S.totalPersonas(r)) && (reparto.length>1 || reparto[0].reparto_grupo.implicito)){
                const objetivo=reparto[0].huespedes_grupo;
                if(reparto.some(r=>r.huespedes_grupo!==objetivo)||reparto.reduce((n,r)=>n+S.totalPersonas(r),0)!==objetivo||
                   reparto.length!==reparto[0].reparto_grupo.cabanas.length)
                    motivos.push('Revisa el reparto completo antes de incorporar las cabañas del grupo.');
            }
            if (categoria === 'estadias' && !reservaId) motivos.push('Falta la reserva destino.');
            if (!estadias.length) { add('omitidos', id, titulo + ' · Las estadías ya existen.'); continue; }
            const r = g.principal;
            for (const k of ['rut_documento','correo','telefono']) {
                const valores = new Set(g.items.map(i => k === 'rut_documento' ? documentoCanon(i.libro[k], i.libro.tipo_documento) : i.libro[k]).filter(Boolean));
                if (valores.size > 1) motivos.push('El grupo contiene datos diferentes en ' + k + '.');
            }
            const conocido = k => g.items.map(i => i.libro[k]).find(v => v != null && v !== '') ?? null;
            const payload = { contrato: 'haiku_incorporar_libro_v1', reserva_id: categoria === 'estadias' ? reservaId : null,
                reserva_ref: categoria === 'nuevas' ? id : null,
                reserva: categoria === 'nuevas' ? { titular_nombre: r.titular, titular_numero_documento: S.normalizarDocumento(conocido('rut_documento'), r.tipo_documento), titular_tipo_documento: r.tipo_documento || null,
                    correo_contacto: conocido('correo'), telefono_contacto: conocido('telefono'), estado_reserva: 'pendiente',
                    observaciones: unirObservacionesLibro('',g.items.flatMap(i => [i.libro.texto_original, ...(i.libro.notas_importantes || [])]).filter(Boolean)) || null } : null,
                estadias, estado_confirmacion_libro: r.estado_confirmacion || null };
            const item = add(categoria, id, titulo + (reservaId ? ' · Añadir a reserva ' + reservaId : ' · Crear una reserva con ' + estadias.length + ' estadía(s)') + ' · Estado propuesto: ' + [...new Set(estadias.map(e => e.datos.estado_estadia))].join(', '), payload, [...new Set(motivos)], [], [categoria === 'nuevas' ? 'reservas.crear' : 'reservas.editar']);
            g.items.forEach(i => destinos.set(claveReserva(i.libro), { reserva_id: categoria === 'estadias' ? reservaId : null, reserva_ref: categoria === 'nuevas' ? id : null, dependeDe: [id], bloqueado: !!item.motivos.length }));
        }
        // La comparación de pagos se calcula antes de que el operador resuelva una
        // asociación ambigua. Al elegir explícitamente "Es la misma reserva", esa
        // decisión ya entrega la reserva_id que faltaba: repetimos únicamente la
        // reconciliación financiera segura contra esa reserva, sin usar el nombre
        // anterior del titular como llave ni alterar la comparación original.
        const resultadosConDecision = Array.from(comp || []).map(resultado => {
            if (resultado.estado === 'asociada') return resultado;
            const destino = destinosFinancierosSeguros.get(claveReserva(resultado.libro)) || destinos.get(claveReserva(resultado.libro));
            if (!destino?.reserva_id || !destino.estadia_id || destino.bloqueado) return resultado;
            const sistema = snapshot.estadias.find(estadia => String(estadia.id) === String(destino.estadia_id) &&
                estadia.reserva_id === destino.reserva_id);
            if (!sistema) return resultado;
            return { ...resultado, estado:'asociada', sistema };
        });
        // Comparación y preparación comparten la misma autoridad canónica. Una
        // decisión explícita de reserva cambia el destino de entrada, no las reglas.
        const pagosSnapshotCompletos = snapshot.pagos_todos || snapshot.pagos || [];
        const resolucionesPreparacion = resolverPagosExistentes(resultadosConDecision,pagosSnapshotCompletos,
            snapshot.capacidadTransferencias,snapshot.capacidadGlosaSinNombre,snapshot.estadias_todas || snapshot.estadias);
        for (const r of reservas.map(normalizarReservaComparacion).filter(r => !esReservaValida(r))) add('pendientes', 'invalida:' + claveReserva(r), (r.titular || 'Sin titular') + ' · CAB ' + (r.cabana || 'sin dato'), null, ['Faltan titular, cabaña o fechas válidas.']);
        const destinosFinancieros = new Map(destinos);
        destinosFinancierosSeguros.forEach((valor,clave) => destinosFinancieros.set(clave,valor));
        const ajustesTarifaAirbnb = new Map(), versionLibro = estadoComparacion(comp)?.version;
        for (const x of comp.pagosDetalle || []) {
            const tarifa = snapshot.tarifasAirbnb?.get(x.pago), r = x.reserva, llave = claveReserva(r);
            const destino = destinosFinancieros.get(llave);
            if (!tarifa || !destino || destino.bloqueado || destino.estadia_id !== tarifa.estadia_id ||
                reservasDejadasPendientes.has(llave) || tarifa.total_actual == null || tarifa.total_actual === tarifa.total_objetivo ||
                tarifa.pagado_actual > tarifa.total_objetivo || !/^[a-f0-9]{64}$/i.test(versionLibro || '')) continue;
            const id = 'tarifa-airbnb:' + tarifa.estadia_id;
            const item = add('actualizaciones',id,'CAB ' + r.cabana + ' · ' + r.titular + ' · ' + r.fecha_checkin + ' → ' + r.fecha_checkout + ' · Tarifa Airbnb',
                {tipo:'tarifa_airbnb_libro',...tarifa,version_libro:versionLibro},[],[...destino.dependeDe],['reservas.editar','pagos.ver','pagos.registrar']);
            item.cambios = [{campo:'Alojamiento',anterior:money(tarifa.total_actual),libro:money(tarifa.total_objetivo)}];
            item.reservaLibro = r;
            ajustesTarifaAirbnb.set(x.pago,id);
        }
        const distribuciones = distribucionesManuales(comp, destinosFinancieros);
        const comprobantesDistribuidosRevisados = new Set();
        const transferenciasRepartidasVistas = new Set();
        const vistos = [];
        const claveMovimientoRevalidado = movimiento => [source(movimiento?.pago?.origen),
            huellaFuentePago(movimiento?.pago, {cabana:movimiento?.reserva?.cabana})].join('|');
        const movimientosAnteriores = new Map((anterior?.pagosDetalle || [])
            .map(movimiento => [claveMovimientoRevalidado(movimiento), movimiento]));
        const pagosDejadosPendientes = (comp.pagosDetalle || [])
            .filter(x => reservasDejadasPendientes.has(claveReserva(x.reserva))).map(x => x.pago);
        for (const x of comp.pagosDetalle || []) {
            const p = x.pago, r = x.reserva, destino = destinosFinancieros.get(claveReserva(r));
            const id = idMovimientoIncorporacion(x);
            if (plan.items.some(i => i.id === id)) continue;
            const texto = r.titular + ' · CAB ' + r.cabana + ' · ' + money(p.monto) + ' · ' + (p.concepto || p.tipo_movimiento) + ' · Check-In ' + r.fecha_checkin;
            if (reservasDejadasPendientes.has(claveReserva(r))) {
                const item = add('pendientes', id, texto, null,
                    ['La reserva quedó pendiente: este pago no se incorporará.']);
                item.reservaPendiente = true;
                item.aprobable = false;
                continue;
            }
            const fuerte = pagoTieneIdentificadorFuerte(p);
            const recalculada = resolucionesPreparacion.get(p);
            const verificacion = x.resolucionPago?.verificacionBloque;
            const bloqueVerificado = recalculada?.evidencia === 'evidencia_insuficiente' && verificacion && destino && !destino.bloqueado &&
                verificacion.reserva_id === destino.reserva_id && verificacion.estadia_id === destino.estadia_id;
            const bloqueEnRevision = recalculada?.evidencia === 'evidencia_insuficiente' && x.resolucionPago?.evidencia === PAGO_BLOQUE_REVISION;
            const resolucionPago = bloqueVerificado || bloqueEnRevision || x.resolucionPago?.estado === ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO ?
                x.resolucionPago : recalculada || x.resolucionPago;
            // El componente persistido acredita el comprobante distribuido completo.
            // La penalidad suelta conserva su conciliación independiente de ajuste y pago.
            if ((p.tipo_movimiento!=='penalidad'||resolucionPago?.evidencia==='distribucion_persistida')&&
                resolucionPago?.estado === ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO && resolucionPago.pagoSistema?.id) {
                const item = add('omitidos', id, texto + (medioLibro(p) === 'transferencia' ?
                    ' · La transferencia ya existe en la reserva elegida de Proyecto H y no se incorporará nuevamente.' :
                    resolucionPago.evidencia === 'distribucion_persistida' ?
                        ' · El componente ya está representado por un comprobante distribuido confirmado de Proyecto H.' :
                        ' · El pago ya existe en Proyecto H para la reserva elegida y no se incorporará nuevamente.'));
                item.pagoYaRegistrado = true;
                item.pagoLibro=p; item.pagoSistema=resolucionPago.pagoSistema;
                const pagoSistema=resolucionPago.pagoSistema, apps=snapshot.finanzas?.aplicaciones;
                const estadoExistente=estadoPagoExistente(pagoSistema,comp);
                const aplicado=estadoExistente?.aplicado??(Array.isArray(apps)?apps.filter(a=>a.pago_id===pagoSistema.id).reduce((n,a)=>n+Number(a.monto_aplicado||0),0):null);
                const origen=pagoSistema.datos_origen||{}, anterior=origen.origen_libro||origen.origen;
                item.aviso=(aplicado===null?'Pago registrado. Falta comprobar sus aplicaciones.':
                    `Pago registrado · aplicado ${money(aplicado)} · sin aplicar ${money(estadoExistente?.disponible??Math.max(Number(pagoSistema.monto)-aplicado,0))}.`)+
                    (anterior?.hoja&&anterior?.celda?` Origen guardado: ${anterior.hoja}!${anterior.celda}${origen.fecha_bloque?' · estadía de origen '+origen.fecha_bloque:''}.`:'');
                item.aplicacionExistente=proponerAplicacionExistente(item,comp,r,capacidadServicios);
                continue;
            }
            if (cabanaDistintaEnVoucherPos(p,r.cabana)) {
                const item = add('dudosos',id,texto,null,['El comprobante indica otra cabaña. Verifica a qué estadía corresponde.']);
                item.pagoLibro = p;
                item.aprobable = false;
                continue;
            }
            if (resolucionPago?.evidencia === 'transferencia_repartida') {
                const {reparto,motivos} = resolucionPago;
                if (transferenciasRepartidasVistas.has(reparto)) continue;
                transferenciasRepartidasVistas.add(reparto);
                const banco = S.evidenciaTransferencia(p);
                const faltanCargos = comp.pagosDetalle.filter(movimiento => reparto.partes.includes(movimiento.pago) &&
                    !reparto.registrados.includes(movimiento.pago))
                    .flatMap(movimiento => (movimiento.destinoFinanciero?.aplicaciones || [])
                        .filter(aplicacion => aplicacion.estado === 'sin_destino').map(aplicacion => aplicacion.concepto?.trim()))
                    .filter(Boolean);
                const avisos = [...motivos];
                if (!banco.operacion_bancaria) avisos.push('Falta el número de operación del comprobante bancario.');
                if (faltanCargos.length) avisos.push('Falta un cargo en Proyecto H para ' +
                    new Intl.ListFormat('es-CL').format([...new Set(faltanCargos)]) + '.');
                if (reparto.registrados.length) avisos.push('Parte del monto ya está registrada. Verifica cuánto queda por aplicar.');
                const titulo = `${r.titular} · CAB ${r.cabana} · ${money(reparto.total)} · Transferencia repartida · Check-In ${r.fecha_checkin}`;
                const item = add('dudosos',id,titulo,null,avisos);
                item.pagoLibro = {...p,monto:reparto.total,texto_original:banco.glosa_original};
                item.transferenciaRepartida = reparto;
                continue;
            }
            if (p.airbnb_liquidacion_pendiente) {
                const item = add('dudosos',id,texto,null,[AIRBNB_LIQUIDACION_PENDIENTE]);
                item.pagoLibro = p;
                continue;
            }
            if (['transferencia_fuente_editada','recibo_webpay_historico'].includes(resolucionPago?.evidencia)) {
                const item = add('dudosos',id,texto,null,resolucionPago.motivos);
                item.pagoLibro = p;
                item.pagoSistema = resolucionPago.pagoSistema;
                item.aprobable = false;
                continue;
            }
            const mixto = esPagoMixto(p);
            if (mixto || p.concepto_pago?.motivo || (p.concepto_pago?.requiere_verificacion && !bloqueVerificado)) {
                const motivos = mixto ? (x.destinoFinanciero ? motivosDestinoFinanciero(x.destinoFinanciero) :
                    ['Falta comprobar el desglose, los cargos y los saldos del comprobante mixto.']) :
                    p.conflicto_distribucion ? [p.conflicto_distribucion] : p.concepto_pago?.motivo ? [p.concepto_pago.motivo] : bloqueEnRevision ? resolucionPago.motivos :
                    ['Falta comprobar el titular, la fecha y el identificador del comprobante, y el saldo de alojamiento de una única estadía.'];
                const item = add('dudosos',id,texto,null,motivos);
                item.pagoLibro = p;
                item.destinoFinanciero = x.destinoFinanciero || null;
                item.aprobable = false;
                continue;
            }
            if (fuerte && pagosDejadosPendientes.some(pendiente =>
                pagoCoincide(p, { ...pendiente, datos_origen: { bovtar: pendiente.bovtar } }))) {
                const item = add('pendientes', id, texto, null,
                    ['Este comprobante también aparece en una reserva que dejaste pendiente. Revísalo completo antes de incorporarlo.']);
                item.reservaPendiente = true;
                item.aprobable = false;
                continue;
            }
            const coincidencias = fuerte ? snapshot.pagos.filter(v => pagoCoincide(p,v)) : [];
            const duplicado = coincidencias[0];
            const distribucion = distribuciones.get(x);
            if (distribucion) {
                if (duplicado) {
                    // Una distribución sólo se omite mediante la resolución
                    // canónica anterior; la reconstrucción visual no decide identidad.
                    const yaDistribuido = false;
                    const claveComprobante = `${duplicado.id}:${distribucion.tipo}:${distribucion.total}`;
                    if (comprobantesDistribuidosRevisados.has(claveComprobante)) continue;
                    comprobantesDistribuidosRevisados.add(claveComprobante);
                    const cabanas = [...new Set(distribucion.componentes.map(parte => Number(parte.cabana)).filter(Boolean))].sort((a,b) => a-b);
                    const pagoResumen = { ...p, monto:distribucion.total, concepto:'comprobante compartido',
                        cabana:cabanas.join(' + '), transaccion_distribuida:true, aplicaciones_libro:distribucion.componentes };
                    const textoResumen = `${r.titular} · CAB ${cabanas.join(' + ')} · ${money(distribucion.total)} · comprobante compartido · Check-In ${r.fecha_checkin}`;
                    const item = add(yaDistribuido ? 'omitidos' : 'dudosos', `comprobante-existente:${claveComprobante}`,
                        textoResumen + (yaDistribuido ? ' · Ya existe en Proyecto H.' : ''), null,
                        yaDistribuido ? [] : ['El comprobante ya existe en Proyecto H; revisa su distribución sin registrarlo nuevamente.']);
                    item.pagoLibro = pagoResumen;
                    item.pagoSistema = duplicado;
                    item.aviso = yaDistribuido ?
                        `Haku verificó el comprobante completo de ${money(distribucion.total)} y sus ${distribucion.componentes.length} partes guardadas. No se registrará nuevamente.` :
                        `Haku agrupó ${distribucion.componentes.length} partes del Libro bajo un solo comprobante de ${money(distribucion.total)}. La distribución guardada no coincide de forma suficiente para omitirlo automáticamente.`;
                    continue;
                }
                const manual = aprobados.has(id);
                const item = add(manual ? 'pagos' : 'dudosos', id, texto,
                    { contrato: 'haiku_incorporar_libro_v1', reserva_ref: null,
                        argumentos: { p_reserva_id: distribucion.reserva_id_ancla, p_monto: p.monto, p_medio_pago: medioLibro(p),
                            p_etapa_operativa: 'abono', p_fecha_pago: p.fecha_comprobante, p_folio: p.folio,
                            // El RPC histórico llama `p_bove` al canal de BOVTAR.
                            // Nunca se envía aquí el número tributario BOVE del Libro.
                            p_codigo_autorizacion: p.codigo_autorizacion, p_bove: p.bovtar || null,
                            p_referencia_externa: (medioLibro(p) === 'airbnb_prepaid_card' ? p.referencia_externa || null : p.texto_original), p_observaciones: observacionesComprobante(p),
                            p_aplicaciones: [], p_modo_aplicacion: 'ninguno' },
                        datos_origen: datosOrigenPago(p,{...destino,reserva_id:distribucion.reserva_id_ancla},{item_id:id}), aprobado_manualmente: manual },
                    manual ? [] : ['Requiere aprobación manual de esta parte del comprobante y su asociación.'], distribucion.dependeDe || [], ['pagos.registrar']);
                item.aprobable = !manual;
                item.distribucionManual = distribucion;
                const componente = distribucion.componentes.find(parte => parte.item_id === id);
                if (componente?.clasificacion_manual_penalidad) {
                    item.etiquetaAprobacion = 'Asociar como penalidad 10%';
                }
                item.aviso = distribucion.tipo === 'grupo_alojamiento_penalidad' ?
                    `Comprobante compartido entre cabañas: ${money(distribucion.total)} en total, incluida la penalidad 10% de ${money(distribucion.penalidad_monto)} que ya existe en Proyecto H. Aprueba el comprobante completo para confirmar una sola transacción y saldar sus cargos sin crear otra penalidad.${distribucion.penalidad_inferida ? ' La parte de penalidad será aceptada sólo si el servidor confirma el ajuste activo del 10% y el saldo exacto del grupo.' : ''}` :
                    distribucion.tipo === 'grupo_alojamiento' ?
                    `Comprobante compartido entre cabañas: ${money(distribucion.total)} en total. Aprueba ambas partes para confirmar una sola transacción y conservar cuánto corresponde a cada cabaña.` :
                    distribucion.tipo === 'webpay_multicabana' ?
                    `WebPay único de ${money(distribucion.total)} para ${distribucion.componentes.length} cabañas. Confirma el total del comprobante y el monto de cada parte.` +
                        (distribucion.total_declarado != null && distribucion.total_declarado !== distribucion.total ?
                            ` La glosa del Libro dice ${money(distribucion.total_declarado)}. Verifica esta diferencia con el comprobante.` : '') :
                    `Comprobante compartido: ${money(distribucion.total)} en total. Aprueba y selecciona ambas partes para confirmar una sola transacción. Early Check-In conserva su concepto; si no hay un cargo de ese servicio, su importe queda sin aplicar hasta regularizarlo.`;
                continue;
            }
            // La penalidad del Libro es un cargo a revisar, no un abono ni servicio.
            if (p.tipo_movimiento === 'penalidad') {
                const asociadas = Array.from(comp).filter(z => z.libro?.id === r.id &&
                    z.estado === 'asociada' && z.sistema?.id && z.sistema?.reserva_id === destino?.reserva_id &&
                    z.sistema.id === destino?.estadia_id &&
                    Number(z.sistema.cabana) === Number(r.cabana) &&
                    z.sistema.fecha_checkin === r.fecha_checkin &&
                    z.sistema.fecha_checkout === r.fecha_checkout);
                const importeValido = Number.isSafeInteger(p.monto) && p.monto > 0 &&
                    p.moneda === 'CLP' && (p.monto_penalidad == null || Number(p.monto_penalidad) === p.monto) &&
                    (p.penalidad_porcentaje == null || Number(p.penalidad_porcentaje) === 10);
                const asociacionValida = asociadas.length === 1 && !destino?.bloqueado &&
                    p.fecha_bloque === r.fecha_checkin && Number(p.cabana) === Number(r.cabana);
                const motivos = ['El Libro indica una penalidad, pero no confirma un pago recibido por ese importe.'];
                if (!importeValido) motivos.push('Comprueba el importe y el porcentaje de la penalidad antes de aplicar un ajuste.');
                if (!asociacionValida) motivos.push('No hay una asociación única y vigente con la reserva destino. Revísala antes de añadir un cargo.');
                const item = add('dudosos',id,texto,null,motivos,[],['pagos.registrar']);
                item.pagoLibro = p;
                item.aprobable = false;
                item.penalidadManual = importeValido && asociacionValida ? {
                    reservaId:destino.reserva_id, cabana:Number(r.cabana),
                    fechaIngreso:r.fecha_checkin, montoLibro:p.monto,
                    porcentajeLibro:p.penalidad_porcentaje||10,motivoLibro:p.penalidad_motivo||null,tipoLibro:p.penalidad_tipo_ajuste||null
                } : null;
                item.aviso = 'Penalidad indicada en el Libro: revisar el cargo de ajuste del 10%. No se registrará una transferencia nueva.' +
                    (p.bove_pendiente || p.manager_pendiente ? ' BOVE y Manager pendientes son trámites administrativos por verificar.' : '');
                continue;
            }
            if (duplicado) {
                const patch = actualizacionPagoLibro(p,duplicado);
                if (coincidencias.length !== 1 || duplicado.reserva_id !== destino?.reserva_id) {
                    add('dudosos',id,texto,null,['El identificador pertenece a otra reserva o a varios pagos; confirma el destino correcto.']); continue;
                }
                if (!patch.cambios.length) {
                    add('dudosos',id,texto,null,['El identificador coincide, pero la autoridad financiera no pudo demostrar una identidad vigente y completa.']);
                    continue;
                }
                const motivos = [];
                const asociacionFinancieraSegura = asociacionFinancieraInequivoca(p, duplicado, coincidencias, destino);
                if ((destino?.bloqueado || !r.pagos.includes(p)) && !asociacionFinancieraSegura) motivos.push('Primero confirma la asociación del movimiento con la reserva.');
                if (p.ajuste_fecha_comprobante && duplicado.fecha_pago && 'fecha_pago' in patch.despues)
                    motivos.push('El año interpretado del Libro difiere de la fecha registrada. Verifica el comprobante original.');
                if (!Number.isSafeInteger(p.monto) || p.monto <= 0 || p.moneda !== 'CLP') motivos.push('El monto o la moneda requiere revisión.');
                const aplicacionesDistribuidas = p.transaccion_distribuida && Array.isArray(p.aplicaciones_libro) &&
                    p.aplicaciones_libro.length > 1 && p.aplicaciones_libro.every(aplicacion =>
                        Number.isSafeInteger(Number(aplicacion?.monto)) && Number(aplicacion.monto) > 0) &&
                    p.aplicaciones_libro.reduce((total, aplicacion) => total + Number(aplicacion.monto), 0) === Number(p.monto);
                if (!aplicacionesDistribuidas && (p.tipo_movimiento !== 'alojamiento' || p.pago_recibido !== true || p.estado_pago !== 'registrado_en_libro')) motivos.push('El Libro no confirma este pago recibido de alojamiento.');
                if (p.fecha_bloque !== r.fecha_checkin) motivos.push('El pago no pertenece al bloque del Check-In.');
                if (!medioLibro(p)) motivos.push('Falta precisar el medio de pago.');
                const otros = (comp.pagosDetalle || []).filter(y => y !== x && pagoCoincide(p,{...y.pago,datos_origen:{bovtar:y.pago.bovtar}}));
                if (otros.some(y => claveReserva(y.reserva) !== claveReserva(r) || JSON.stringify(actualizacionPagoLibro(y.pago,duplicado).despues) !== JSON.stringify(patch.despues))) motivos.push('El Libro repite el identificador con datos incompatibles.');
                if (plan.items.some(i => i.payload?.pago_id === duplicado.id)) { add('omitidos',id,texto+' · Actualización del mismo pago ya preparada.'); continue; }
                const bovtarEnCodigoSistema = medioTarjetaFisica(duplicado) && normalizarId(p.folio) === normalizarId(duplicado.folio) &&
                    normalizarId(p.bovtar) && normalizarId(duplicado.codigo_autorizacion) === normalizarId(p.bovtar);
                const item = add('actualizaciones',id,texto+' · Actualizar pago con el Libro',
                    {tipo:'pago_actualizar',pago_id:duplicado.id,reserva_id:duplicado.reserva_id,pago:patch,identificadores:{
                        codigo_autorizacion:p.codigo_autorizacion || (bovtarEnCodigoSistema ? duplicado.codigo_autorizacion : null),
                        folio:p.folio, bovtar:p.bovtar, bove:null}},
                    motivos,destino?.dependeDe || [],['pagos.registrar','pagos.verificar']);
                item.cambios=patch.cambios;
                item.pagoLibro = p;
                item.pagoSistema = duplicado;
                if (aplicacionesDistribuidas) {
                    const detalle = p.aplicaciones_libro.map(aplicacion =>
                        `${aplicacion.concepto || aplicacion.tipo_movimiento || 'Aplicación'}: ${money(Number(aplicacion.monto))}`).join(' + ');
                    item.aviso = `Haku reconoce un solo comprobante de ${money(Number(p.monto))}. Distribución del Libro: ${detalle}. Se conserva como un solo pago; no se crean cobros nuevos.`;
                } else if ('monto' in patch.despues) item.aviso='Se corregirá el importe del mismo pago. Si disminuye, se ajustará su distribución entre cargos para no aplicar más que el monto del Libro; quedará registrado el cambio.';
                continue;
            }
            // Comprobante independiente por personas EXTRA de una Jacuzzi ya
            // totalmente pagada. Antes de aprobarlo hay que ampliar el mismo
            // servicio y liberar únicamente la diferencia del cargo existente.
            const ampliacionJacuzzi = resolucionPago?.estado === ESTADOS_RESOLUCION_PAGO.NUEVO_SEGURO
                ? D?.proponerAmpliacionJacuzzi?.(p,r,destino,comp) : null;
            if (ampliacionJacuzzi) {
                const item=add('dudosos',id,texto,null,
                    ['La Jacuzzi original ya está pagada. Primero añade las personas adicionales al mismo servicio; después podrás aprobar este segundo comprobante.'],
                    [],['servicios.editar','pagos.registrar']);
                item.pagoLibro=p;item.ampliacionJacuzzi=ampliacionJacuzzi;item.aprobable=false;
                item.aviso='Jacuzzi ya registrada por '+money(ampliacionJacuzzi.totalActual)+
                    ' (actualmente '+ampliacionJacuzzi.personasActuales+' personas anotadas; incluye hasta 3). '+
                    'El Libro confirma '+ampliacionJacuzzi.adicionales+' adicionales por '+
                    money(ampliacionJacuzzi.montoAdicional)+
                    '. Al ampliar quedará en '+ampliacionJacuzzi.personasFinales+
                    ' personas por '+money(ampliacionJacuzzi.totalFinal)+
                    ', conservando el abono previo; el segundo pago NO se registrará automáticamente.';
                continue;
            }
            const destinoActual = destino?.reserva_id || destino?.reserva_ref;
            const repetidosIdentificador = fuerte ? vistos.filter(v => pagoCoincide(p, { ...v.pago, datos_origen: { bovtar: v.pago.bovtar } })) : [];
            const conflictoIdentificador = repetidosIdentificador.some(v => Number(v.pago.monto) !== Number(p.monto) || v.pago.moneda !== p.moneda || v.destino !== destinoActual);
            if (conflictoIdentificador) {
                for (const previo of repetidosIdentificador) {
                    if (Number(previo.pago.monto) !== Number(p.monto) || previo.pago.moneda !== p.moneda || previo.destino !== destinoActual) {
                        previo.item.categoria = 'dudosos'; previo.item.seleccionado = false; previo.item.motivos.push('Identificador repetido con monto o reserva diferente.'); previo.item.aprobable = false;
                    }
                }
            }
            if (repetidosIdentificador.length && !conflictoIdentificador) { add('omitidos', id, texto + ' · Omitido porque repite el mismo identificador fuerte.'); continue; }
            const motivos = [];
            const transferenciaContextualNueva = resolucionPago?.evidencia === 'transferencia_bancaria_contextual' &&
                resolucionPago.estado === ESTADOS_RESOLUCION_PAGO.NUEVO_SEGURO;
            if (resolucionPago?.evidencia === 'transferencia_bancaria_contextual' && resolucionPago.estado === ESTADOS_RESOLUCION_PAGO.AMBIGUO)
                motivos.push(...(resolucionPago.motivos || []).filter(m =>
                    !(x.decisionPagoManual?.tipo === REVISION_ADMIN_PAGO && x.decisionPagoManual.auditoria.tipo === 'cabana_transferencia' && motivoCabanaPago(m))));
            if (!destino || destino.bloqueado) {
                const candidatos = comp.find(resultado => resultado.libro === r)?.candidatosDetalle || [];
                const candidato = candidatos.length === 1 && candidatos[0];
                motivos.push(candidato && Number(candidato.cabana) === Number(r.cabana) && candidato.fecha_checkin === r.fecha_checkin &&
                    candidato.fecha_checkout && candidato.fecha_checkout !== r.fecha_checkout && identidad(r,candidato).compatible
                    ? `Revisa la salida de la reserva. Libro ${fechaBreve(r.fecha_checkout)} · Proyecto H ${fechaBreve(candidato.fecha_checkout)}.`
                    : 'Primero resuelve los datos y la asociación de la reserva.');
            }
            if (!(Number.isSafeInteger(p.monto) && p.monto > 0)) motivos.push('Falta un monto válido.');
            if (p.moneda !== 'CLP') motivos.push('Moneda no compatible con el contrato actual.');
            if (p.fecha_bloque !== r.fecha_checkin) motivos.push('El pago no pertenece al bloque del Check-In.');
            const servicio4C = x.destinoFinanciero?.estado === 'destino_unico';
            if (p.tipo_movimiento === 'otro' && !p.concepto) motivos.push('Falta indicar a qué corresponde el pago en el Libro.');
            else if (p.tipo_movimiento === 'otro' && !x.destinoFinanciero)
                motivos.push('El concepto del Libro no identifica a qué cargo corresponde el pago.');
            else if (p.tipo_movimiento !== 'alojamiento') motivos.push(...motivosDestinoFinanciero(x.destinoFinanciero, capacidadServicios));
            const medio = medioLibro(p);
            const tarifaAirbnb = snapshot.tarifasAirbnb?.get(p), ajusteAirbnb = ajustesTarifaAirbnb.get(p);
            if (tarifaAirbnb && (tarifaAirbnb.total_actual == null || tarifaAirbnb.total_actual !== tarifaAirbnb.total_objetivo && !ajusteAirbnb))
                motivos.push('Comprueba el total de alojamiento de Airbnb antes de registrar el pago.');
            if (tarifaAirbnb?.pagado_actual > 0) motivos.push('Ya hay dinero aplicado al alojamiento. Comprueba el saldo y si el abono de Airbnb está registrado.');
            if (p.pago_recibido !== true || p.estado_pago !== 'registrado_en_libro')
                motivos.push('El Libro no confirma un pago recibido.');
            if (!medio) motivos.push(p.medio_pago === 'webpay' ? 'Falta precisar el medio de pago de WebPay. Revisa si es crédito o débito.' :
                'Falta precisar el medio de pago. Revisa el comprobante.');
            const asociadoLibro = r.pagos.includes(p) || bloqueVerificado;
            if (abonoWebpaySinEvidencia(p)) motivos.push(WEBPAY_ABONO_INCOMPLETO);
            // La revalidación canónica ya decidió si el movimiento sigue siendo
            // nuevo y seguro. Preparación comprueba que el payload todavía sea
            // construible, pero no vuelve a exigir una aprobación intermedia.
            // Un comprobante posterior por personas extra de Jacuzzi siempre
            // requiere aprobación explícita, aunque tenga folio/BOVTAR fuertes.
            // El comprobante original permanece conciliado e independiente.
            const transferenciaSinId = transferenciaLateManualSinId(p,capacidadServicios);
            const esPagoExtraJacuzzi = p.tipo_movimiento === 'servicio' &&
                /\b(?:tinaja|jacuzzi)\b/i.test(String(p.concepto || '')) &&
                /\b[12]\s*(?:adl|adultos?|personas?)\s*(?:extra|adicional(?:es)?)\b/i.test(String(p.concepto || ''));
            const excedenteServicio=Number(x.destinoFinanciero?.monto_sin_aplicar||0);
            const nuevoSeguroCanonico = resolucionPago?.estado === ESTADOS_RESOLUCION_PAGO.NUEVO_SEGURO &&
                !pagosEfectivosMedio.has(p) && !esPagoExtraJacuzzi&&!excedenteServicio;
            const seguro = asociadoLibro && (pagoTieneIdentificadorFuerte(p) || transferenciaContextualNueva) &&
                (nuevoSeguroCanonico || transferenciaContextualNueva || Boolean(destino?.reserva_ref));
            const confirmacionAirbnb = x.decisionPagoManual?.tipo === CONFIRMACION_AIRBNB &&
                x.decisionPagoManual.confirmacionRecibida === true && fechaConfirmacionAirbnbValida(x.decisionPagoManual.fechaPago)
                ? x.decisionPagoManual : null;
            const manual = aprobados.has(id) &&
                (medio !== 'airbnb_prepaid_card' || p.fecha_comprobante || !!confirmacionAirbnb);
            if(p.concepto_alojamiento==='diferencia_tarifa'&&!manual)motivos.push(APROBACION_MANUAL_PAGO);
            if (pagosEfectivosMedio.has(p) && medio !== 'airbnb_prepaid_card' && !pagoTieneIdentificadorFuerte(p) && !transferenciaContextualNueva)
                motivos.push('Falta un identificador fuerte del comprobante; definir el medio no resuelve su identidad.');
            if (servicio4C && !manual && !nuevoSeguroCanonico) motivos.push(APROBACION_MANUAL_PAGO);
            if (servicio4C && p.transaccion_distribuida && !manual &&
                x.destinoFinanciero.aplicaciones.some(a => ['queque','pan','huevos'].includes(a.concepto_canon))) {
                motivos.push('Confirma la distribución explícita del comprobante antes de preparar el pago.');
            }
            const mismoMontoRegistrado = fuerte ? [] : snapshot.pagos.filter(v => destino?.reserva_id &&
                v.reserva_id === destino.reserva_id && Number(v.monto) === Number(p.monto) && (!v.moneda || v.moneda === p.moneda));
            const mismoMontoSinIdentificador = !fuerte && (mismoMontoRegistrado.length ||
                vistos.some(v => v.destino === destinoActual && Number(v.pago.monto) === Number(p.monto) && v.pago.moneda === p.moneda)
            );
            if (mismoMontoSinIdentificador && !manual && !transferenciaContextualNueva) motivos.push('Hay otro pago con la misma reserva y monto, pero sin identificador fuerte; revisa ambos antes de aprobar.');
            if (medio === 'airbnb_prepaid_card' && !p.fecha_comprobante && pagosRelacionadosAirbnb(comp,x,confirmacionAirbnb?.referenciaExterna).length)
                motivos.push('Existe un pago relacionado con este aviso Airbnb; vuelve a comparar y revisar su identidad antes de completar la confirmación.');
            if (conflictoIdentificador) motivos.push('Identificador repetido con monto o reserva diferente.');
            if (!seguro && !manual) motivos.push(APROBACION_MANUAL_PAGO);
            const movimientoAnterior = movimientosAnteriores.get(claveMovimientoRevalidado(x));
            const firmaEsperada = x.decisionPagoManual?.firmaDestino ||
                (movimientoAnterior?.resolucionPago?.estado === ESTADOS_RESOLUCION_PAGO.NUEVO_SEGURO ?
                    firmaDestinoRevalidado(movimientoAnterior,anterior) : null);
            if ((nuevoSeguroCanonico || movimientoAnterior?.resolucionPago?.verificacionBloque) &&
                firmaEsperada && firmaEsperada !== firmaDestinoRevalidado(x,comp,destino)) {
                motivos.push('Proyecto H cambió el destino financiero, cargo o saldo desde la comparación; vuelve a revisar este pago.');
            }
            const payloadServicio = servicio4C ?
                // El backend 4C conserva su guardia `p_manual`; para un
                // NUEVO_SEGURO la confirmación final del plan satisface esa
                // guardia sin agregar un segundo botón de aprobación.
                payloadPagoServicio4C(p, destino, x.destinoFinanciero, comp.snapshot?.finanzas,
                    manual || nuevoSeguroCanonico, id, transferenciaSinId || x.decisionPagoManual?.tipo === REVISION_ADMIN_PAGO ? x.decisionPagoManual : null,
                    capacidadServicios?.excedente_servicio_libro_v1===true) : null;
            if (servicio4C && !payloadServicio && !(transferenciaSinId && !manual) && !(excedenteServicio>0&&!manual) &&
                motivos.every(motivo => motivo === APROBACION_MANUAL_PAGO)) {
                motivos.push('Hace falta un comprobante que permita aplicar el pago al cargo de servicio.');
            }
            const payload = servicio4C ? payloadServicio : { contrato: 'haiku_incorporar_libro_v1', reserva_ref: destino?.reserva_ref || null,
                argumentos: { p_reserva_id: destino?.reserva_id || null, p_monto: p.monto, p_medio_pago: medio || null, p_etapa_operativa: 'abono', p_referencia_externa: (medio === 'airbnb_prepaid_card' ? confirmacionAirbnb?.referenciaExterna || p.referencia_externa : p.texto_original) || null,
                    p_fecha_pago: confirmacionAirbnb?.fechaPago || p.fecha_comprobante || null, p_folio: confirmacionAirbnb ? null : p.folio || null, p_codigo_autorizacion: confirmacionAirbnb ? null : p.codigo_autorizacion || null,
                    // Adaptador de esquema heredado: `p_bove` transporta BOVTAR.
                    p_bove: confirmacionAirbnb ? null : p.bovtar || null, p_observaciones: observacionesComprobante(p), p_aplicaciones: [], p_modo_aplicacion: 'alojamiento' },
                datos_origen: {...datosOrigenPago(p,destino,{item_id:id}),...(x.decisionPagoManual?.tipo === REVISION_ADMIN_PAGO ? {
                    revision_pago_admin_v1:structuredClone(x.decisionPagoManual.auditoria),evidencia_libro:structuredClone(p)} : {}),...(confirmacionAirbnb ? {
                    fecha:confirmacionAirbnb.fechaPago, evidencia_libro:structuredClone(p),
                    confirmacion_airbnb:{fecha_pago:confirmacionAirbnb.fechaPago,referencia_externa:confirmacionAirbnb.referenciaExterna,
                        confirmacion_recibida:true,usuario:confirmacionAirbnb.usuario,version:confirmacionAirbnb.version,
                        generacion:confirmacionAirbnb.generacion,reserva_id:confirmacionAirbnb.reservaId,monto:p.monto,origen:p.origen}
                } : {}),...(tarifaAirbnb && tarifaAirbnb.total_actual != null ? {tarifa_airbnb_libro_v1:{
                    estadia_id:tarifaAirbnb.estadia_id,cabana:tarifaAirbnb.cabana,ingreso:tarifaAirbnb.ingreso,
                    salida:tarifaAirbnb.salida,total:tarifaAirbnb.total_objetivo,
                    total_viajero:p.desglose_airbnb?.total_viajero,ganancias_anfitrion:p.desglose_airbnb?.ganancias_anfitrion}} : {})}, aprobado_manualmente: manual };
            if (!p.fecha_comprobante && !confirmacionAirbnb) motivos.push(FALTA_FECHA_COMPROBANTE);
            const dependencias = [...(destino?.dependeDe || []),...(ajusteAirbnb ? [ajusteAirbnb] : [])];
            const item = add(motivos.length ? 'dudosos' : 'pagos', id, texto + (destino?.reserva_ref ? ' · Asociar después de crear la reserva' : destino?.reserva_id ? ' · Reserva ' + destino.reserva_id : ''), payload, [...new Set(motivos)], dependencias, ['pagos.registrar']);
            const motivosAprobables = new Set([APROBACION_MANUAL_PAGO, 'Hay otro pago con la misma reserva y monto, pero sin identificador fuerte; revisa ambos antes de aprobar.',
                'Confirma la distribución explícita del comprobante antes de preparar el pago.']);
            item.aprobable = !transferenciaSinId && motivos.length > 0 && motivos.every(motivo => motivosAprobables.has(motivo));
            if (motivos.includes(APROBACION_MANUAL_PAGO)) item.motivosRevisionPago = motivosRevisionComprobante(x,resolucionPago,esPagoExtraJacuzzi);
            const comparable = mismoMontoRegistrado.length === 1 ? mismoMontoRegistrado[0] : null;
            if (medio === 'efectivo' && comparable && pagoConfirmadoSistema(comparable) &&
                medioSistema(comparable) === 'transferencia' && comparable.fecha_pago && p.fecha_comprobante &&
                !mismaFechaCalendario(comparable.fecha_pago,p.fecha_comprobante) && !manual) {
                item.aviso = `Proyecto H tiene una transferencia del ${fechaBreve(fechaCalendarioChile(comparable.fecha_pago))} por el mismo monto. Confirma el efectivo anotado en el Libro.`;
            }
            if (bloqueVerificado) {
                item.verificacionBloquePago = verificacion;
                item.aviso = `Asociado por CAB ${r.cabana} y fecha de ingreso. Alojamiento ${money(verificacion.total)} · saldo antes del pago ${money(verificacion.saldo)}.`;
            }
            item.destinoFinanciero = x.destinoFinanciero || null;
            if(p.concepto_alojamiento==='diferencia_tarifa'){
                const cargos=(snapshot.finanzas?.cargos||[]).filter(c=>c.reserva_id===destinoActual&&c.tipo_cargo==='alojamiento'&&c.estado==='activo');
                const bancaria=S.evidenciaTransferencia(p);
                item.aviso='Diferencia de tarifa: recepción para alojamiento, separada de cualquier ajuste que genera un cargo. '+
                    (cargos.length===1?`Cargo asociado ${cargos[0].cargo_id} · ${cargos[0].concepto||'alojamiento'} · saldo ${money(cargos[0].saldo_cargo)}. `:'Resuelve el cargo de alojamiento antes de aplicar. ')+
                    (!bancaria?.operacion_bancaria?'La glosa identifica al remitente, pero no acredita un número de operación bancaria. Revisa el comprobante y su aplicación en la ficha.':'Revisa la referencia bancaria y la aplicación al alojamiento.');
                item.revisionPago = {
                    concepto:'Diferencia de tarifa', destino:'Alojamiento',
                    saldo:cargos.length === 1 ? money(cargos[0].saldo_cargo) : 'Por comprobar',
                    cargoId:cargos.length === 1 ? cargos[0].cargo_id : null,
                    comprobacion:bancaria?.operacion_bancaria
                        ? 'Verifica la referencia bancaria y el destino del pago.'
                        : 'La glosa identifica al remitente. Falta verificar la referencia de la operación bancaria.'
                };
                item.etiquetaAprobacion='Aprobar transferencia para alojamiento · '+money(p.monto);
                const estadia=Array.from(comp).find(i=>i.libro===r&&i.estado==='asociada')?.sistema;
                if(cargos.length!==1||cargos[0].estadia_id!==estadia?.id||Number(cargos[0].saldo_cargo)<p.monto||
                    capacidadServicios?.destino_alojamiento_libro_v1!==true){
                    item.motivos.push(capacidadServicios?.destino_alojamiento_libro_v1!==true?
                        'Falta habilitar la validación protegida del cargo de alojamiento.':
                        'Revisa el cargo de alojamiento: debe ser único, de esta estadía y con saldo suficiente.');
                    item.categoria='dudosos';item.aprobable=false;item.seleccionado=false;item.payload=null;
                }else if(item.payload){
                    item.payload.contrato=CAPACIDAD_PAGOS_SERVICIO_4C.contrato;
                    item.payload.datos_origen.destino_alojamiento_libro_v1={version:1,cargo_id:cargos[0].cargo_id,
                        estadia_id:estadia.id,saldo_esperado:Number(cargos[0].saldo_cargo),monto_ajustado:Number(cargos[0].monto_ajustado),
                        aplicado_esperado:Number(cargos[0].aplicado_neto||0)};
                }
            }
            item.aprobableFinancieramente = x.destinoFinanciero?.estado === 'destino_unico';
            const appExcedente=x.destinoFinanciero?.aplicaciones?.find(a=>a.excedente>0);
            if(appExcedente){
                item.aviso=`Libro: ${p.concepto} · cargo: ${appExcedente.cargo.concepto} (${appExcedente.cargo_id}). Recibido ${money(p.monto)} · aplicar ${money(appExcedente.monto)} · diferencia ${money(excedenteServicio)} sin aplicar. No acredita por sí sola un precio final autorizado.`;
                item.etiquetaAprobacion=`Registrar ${money(p.monto)} · aplicar ${money(appExcedente.monto)} · dejar ${money(excedenteServicio)} sin aplicar`;
                const c=appExcedente.cargo,s=c.servicio;
                if(capacidadServicios?.precio_cargo_libro_v1===true&&Number(c.aplicado_neto)===0&&
                    c.estadia_id&&s?.estadia_id===c.estadia_id&&p.monto>c.monto_ajustado)
                    item.precioServicioManual={reserva_id:destinoActual,estadia_id:c.estadia_id,servicio_id:s.id,cargo_id:c.cargo_id,
                        cabana:Number(r.cabana),fecha_servicio:s.fecha_servicio,hora_inicio:s.hora_inicio||null,
                        ingreso:r.fecha_checkin,salida:r.fecha_checkout,monto_ajustado:c.monto_ajustado,saldo_esperado:c.saldo_cargo,
                        precio_final:Number(p.monto)};
            }
            item.backendServiciosDisponible = capacidadServicios?.disponible === true;
            vistos.push({ pago:p, item, destino: destinoActual, manual });
        }
        // Conserva en cada tarjeta el movimiento exacto del Libro que originó el ítem.
        // No se debe reconstruir por titular, cabaña y monto: dos pagos distintos pueden
        // compartir esos tres datos (por ejemplo, un WebPay previo y una transferencia adicional).
        for (const x of comp.pagosDetalle || []) {
            const id = idMovimientoIncorporacion(x);
            const item = plan.items.find(i => i.id === id);
            if (!item || item.transferenciaRepartida) continue;
            item.pagoLibro = x.pago;
            item.pagoSistema ||= x.sistema || null;
            // Una aprobación previa del pago no puede deshacer «Dejar pendiente».
            if (item.reservaPendiente || x.pago.airbnb_liquidacion_pendiente || esPagoMixto(x.pago) ||
                x.pago.concepto_pago?.motivo || (x.pago.concepto_pago?.requiere_verificacion && !item.verificacionBloquePago)) continue;
            item.decisionPagoManual = x.decisionPagoManual || null;
            item.resolucionMedio = propuestaMedioPago(item,comp,estadoComparacion(comp)?.generacion);
            item.medioPagoManual = pagosEfectivosMedio.get(x.pago)?.decision || null;
            item.manualPago = propuestaRevisionAdminPago(item,comp,estadoComparacion(comp)?.generacion,capacidadServicios) ||
                (!medioLibro(x.pago) ? item.resolucionMedio : null) ||
                propuestaConfirmacionAirbnb(item,comp,estadoComparacion(comp)?.generacion) ||
                propuestaManualPago(item,comp,estadoComparacion(comp)?.generacion,capacidadServicios);
            if (![CONFIRMACION_AIRBNB,DEFINIR_MEDIO_PAGO,REVISION_ADMIN_PAGO].includes(item.manualPago?.tipo) && !capacidadManualPago(capacidadServicios,x.destinoFinanciero?.aplicaciones)) item.manualPago = null;
            item.decisionManualInvalidada = x.decisionManualInvalidada === true;
            if (item.decisionManualInvalidada) {
                item.motivos.push(x.motivoDecisionManualInvalidada || 'Proyecto H cambió; la aprobación manual anterior quedó invalidada. Revisa nuevamente.');
                item.categoria = 'dudosos'; item.seleccionado = false; item.aprobable = false;
            }
        }
        consolidarActualizacionesReserva(plan);
        if (origenesAbonosAviso) limitarPlanAbonosAviso(plan, origenesAbonosAviso);
        apartarRutsInvalidos(plan, snapshot);
        const actualizacionesIdentidad = new Set(plan.items.filter(item => item.categoria === 'actualizaciones' && item.payload?.tipo === 'reserva_actualizar' &&
            ['titular_nombre','titular_numero_documento','titular_tipo_documento']
                .some(campo => Object.prototype.hasOwnProperty.call(item.payload.reserva?.despues || {}, campo)))
            .map(item => item.id));
        const dependidasPorPagos = new Set(plan.items.filter(item => item.pagoLibro)
            .flatMap(item => item.dependeDe || []));
        const identidadPrimero = new Set([...actualizacionesIdentidad].filter(id => dependidasPorPagos.has(id)));
        if (identidadPrimero.size) {
            plan.etapa = 'actualizar_identidad';
            plan.actualizacionesIdentidad = [...actualizacionesIdentidad];
            const camposIdentidad = new Set(['titular_nombre','titular_numero_documento','titular_tipo_documento']);
            const etiquetasIdentidad = new Set([...camposIdentidad].map(campo => etiquetasActualizacion[campo]));
            for (const item of plan.items) {
                if (actualizacionesIdentidad.has(item.id)) {
                    const reserva = item.payload.reserva || { antes:{}, despues:{}, cambios:[] };
                    item.payload.reserva = {
                        antes:Object.fromEntries(Object.entries(reserva.antes || {}).filter(([campo]) => camposIdentidad.has(campo))),
                        despues:Object.fromEntries(Object.entries(reserva.despues || {}).filter(([campo]) => camposIdentidad.has(campo))),
                        cambios:(reserva.cambios || []).filter(cambio => etiquetasIdentidad.has(cambio.campo))
                    };
                    item.payload.estadia = { antes:{}, despues:{}, cambios:[] };
                    item.payload.cambios = [...item.payload.reserva.cambios];
                    item.cambios = [...item.payload.reserva.cambios];
                }
                if (!actualizacionesIdentidad.has(item.id) && item.categoria !== 'pagos') item.seleccionado = false;
                if (!item.pagoLibro || !(item.dependeDe || []).some(id => identidadPrimero.has(id)) || item.categoria === 'omitidos' ||
                    (!item.aprobable && item.categoria !== 'pagos')) continue;
                item.etapaSiguiente = true;
                item.categoriaAnterior = item.categoria;
                item.categoria = 'dudosos';
                item.seleccionado = false;
                item.aprobable = false;
                item.motivos = ['Paso 2: este pago se habilitará después de confirmar el titular y RUT del Libro.'];
            }
        }
        // Una actualización necesaria debe estar confirmada en Proyecto H, no
        // simplemente seleccionada junto al pago. Las altas conservan su vínculo
        // atómico reserva_ref; los cambios opcionales no añaden dependencias.
        for (const item of plan.items.filter(i => i.pagoLibro && i.categoria !== 'omitidos')) {
            if (item.etapaSiguiente || item.categoria !== 'pagos' && !item.aprobable) continue;
            if (!(item.dependeDe || []).some(id => plan.items.find(i => i.id === id)?.payload?.tipo === 'reserva_actualizar')) continue;
            item.etapaSiguiente = true;
            item.categoriaAnterior ||= item.categoria;
            item.categoria = 'dudosos'; item.seleccionado = false; item.aprobable = false;
            item.motivos = [...item.motivos, 'Confirma primero las actualizaciones necesarias de esta reserva. Los otros pagos independientes pueden continuar.'];
        }
        const gruposComprobante = new Map();
        for (const item of plan.items.filter(item => item.distribucionManual)) {
            const id = item.distribucionManual.id;
            if (!gruposComprobante.has(id)) gruposComprobante.set(id, []);
            gruposComprobante.get(id).push(item);
        }
        for (const items of gruposComprobante.values()) {
            const distribucion = items[0].distribucionManual;
            const completa = distribucion.ids.every(id => plan.items.find(item => item.id === id)?.payload?.aprobado_manualmente === true);
            if (!completa) items.forEach(item => { item.seleccionado = false; });
        }
        if (!identidadPrimero.size && gruposComprobante.size) {
            plan.focoPagos = true;
            // Tras resolver la identidad, los cambios de adultos, estado u otros
            // campos quedan visibles pero opcionales y no se mezclan por defecto
            // con la operación financiera solicitada.
            plan.items.filter(item => item.categoria === 'actualizaciones').forEach(item => { item.seleccionado = false; });
        }
        plan.permisos = [...new Set(plan.items.flatMap(i => i.permisos))];
        contextoVisualPlanes.set(plan, comp);
        plan.items.forEach(item => contextoVisualItems.set(item, comp));
        return plan;
    }

    function firmaSeleccionIncorporacion(item) {
        return JSON.stringify([item.categoria, item.payload, item.dependeDe, item.verificacionBloquePago, item.firmaCambio]);
    }

    function firmaConflictoIdentidad(item) {
        const p = item.payload, campos = ['titular_nombre','titular_numero_documento','titular_tipo_documento'];
        const identidad = datos => Object.fromEntries(campos.filter(c => Object.prototype.hasOwnProperty.call(datos || {},c))
            .map(c => [c,datos[c]]));
        return JSON.stringify([p?.reserva_id,p?.estadia_id,identidad(p?.reserva?.antes),identidad(p?.reserva?.despues)]);
    }

    function restaurarSeleccionIncorporacion(nuevo, anterior) {
        if (!anterior) return nuevo;
        const mismoContexto = JSON.stringify(nuevo.contextoSeleccion) === JSON.stringify(anterior.contextoSeleccion);
        if (mismoContexto && anterior.reciboCambiosDetectados) nuevo.reciboCambiosDetectados = anterior.reciboCambiosDetectados;
        if (mismoContexto && comprobantesActualizaciones.has(anterior)) {
            comprobantesActualizaciones.set(nuevo, comprobantesActualizaciones.get(anterior));
            if ((anterior.etapaAnteriorCompletada || anterior.etapa === 'actualizar_identidad') &&
                nuevo.etapa !== 'actualizar_identidad') nuevo.etapaAnteriorCompletada = true;
        } else comprobantesActualizaciones.delete(nuevo);
        for (const item of nuevo.items) {
            const previo = anterior.items.find(i => i.id === item.id);
            const aplazada = anterior.actualizarEstadiasPrimero && !nuevo.actualizarEstadiasPrimero &&
                anterior.altasAplazadas?.includes(item.id);
            item.seleccionado = mismoContexto && (previo?.seleccionado === true || aplazada) &&
                !item.etapaSiguiente && !item.motivos.length &&
                CATEGORIAS_GUARDABLES.includes(item.categoria) &&
                firmaSeleccionIncorporacion(item) === firmaSeleccionIncorporacion(previo);
        }
        return nuevo;
    }


    function conciliarPenalidadActiva(item, resumen, contexto = {}) {
        if (!item?.penalidadManual || !Array.isArray(resumen?.ajustes) ||
            String(resumen.reserva_id || '') !== String(item.penalidadManual.reservaId)) return false;
        const objetivo=item.penalidadManual,destino=objetivo.reservaId,p=item.pagoLibro;
        const canon=v=>String(v||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ').trim();
        const activos=(Array.isArray(contexto.ajustes)?contexto.ajustes:resumen.ajustes).filter(a=>a?.estado==='activo'&&
            ['cargo_modificacion','cargo_cancelacion'].includes(a.tipo_ajuste)&&Number(a.signo)===1&&
            !(a.cargo_id&&(contexto.cargos||[]).some(c=>c.cargo_id===a.cargo_id&&c.tipo_cargo==='servicio')));
        if(!activos.length){
            if(Array.isArray(contexto.ajustes)&&!contexto.ajustes.length&&resumen.ajustes.some(a=>a.estado==='activo'&&
                ['cargo_modificacion','cargo_cancelacion'].includes(a.tipo_ajuste)&&Number(a.signo)===1)){
                item.penalidadManual=null;item.categoria='dudosos';item.aprobable=false;item.seleccionado=false;item.payload=null;
                item.motivos=['El resumen indica un ajuste activo, pero su detalle no está disponible o cambió durante la lectura. Revalida antes de añadir otro cargo.'];
            }
            return false;
        }
        const ajuste=activos.length===1?activos[0]:null,diferencias=[];
        if(!ajuste)diferencias.push({campo:'cantidad de ajustes activos',libro:1,proyecto:activos.length});
        if(ajuste){
            if(Number(ajuste.monto)!==Number(objetivo.montoLibro))diferencias.push({campo:'monto',libro:Number(objetivo.montoLibro),proyecto:Number(ajuste.monto)});
            if(Number(ajuste.porcentaje)!==Number(objetivo.porcentajeLibro||10))diferencias.push({campo:'porcentaje',libro:Number(objetivo.porcentajeLibro||10),proyecto:Number(ajuste.porcentaje)});
            if(ajuste.reserva_id&&ajuste.reserva_id!==destino)diferencias.push({campo:'reserva',libro:destino,proyecto:ajuste.reserva_id});
            if(objetivo.tipoLibro&&objetivo.tipoLibro!==ajuste.tipo_ajuste)diferencias.push({campo:'tipo de ajuste',libro:objetivo.tipoLibro,proyecto:ajuste.tipo_ajuste});
            if(objetivo.motivoLibro&&canon(objetivo.motivoLibro)!==canon(ajuste.observaciones))diferencias.push({campo:'motivo',libro:objetivo.motivoLibro,proyecto:ajuste.observaciones});
            if(contexto.verificacionAjusteIncompleta||ajuste.cargo_id&&!(contexto.cargos||[]).some(c=>
                c.cargo_id===ajuste.cargo_id&&c.reserva_id===destino&&c.tipo_cargo==='alojamiento'&&c.estado==='activo'))
                diferencias.push({campo:'vínculo con cargo activo',libro:'alojamiento de esta reserva',proyecto:ajuste.cargo_id||'sin verificar'});
        }
        const coincide=Boolean(ajuste&&!diferencias.length);
        item.penalidadComparacion={estado:coincide?'registrado':'revision',diferencias,
            ajuste:ajuste?{monto:Number(ajuste.monto),porcentaje:Number(ajuste.porcentaje),tipo:ajuste.tipo_ajuste,
                motivo:ajuste.observaciones||ajuste.concepto,cargoId:ajuste.cargo_id,reservaId:ajuste.reserva_id||destino}:null};
        item.penalidadManual=null;item.aprobable=false;item.seleccionado=false;item.payload=null;
        if(coincide){
            item.penalidadRegistrada={monto:Number(ajuste.monto),tipo:ajuste.tipo_ajuste,operacionId:ajuste.operacion_id};
            item.categoria='omitidos';item.motivos=[];
            item.aviso='✓ Penalidad del 10% registrada en Proyecto H por '+money(ajuste.monto)+'. El cargo ya existe; no se añadirá otra vez ni se marcará como pago recibido.';
        }else{
            item.categoria='dudosos';
            item.motivos=['Ya existe otro ajuste de penalidad activo. '+diferencias.map(d=>
                `${d.campo}: Libro ${d.campo==='monto'?money(d.libro):d.libro} / Proyecto H ${d.campo==='monto'?money(d.proyecto):d.proyecto}`).join(' · ')+'. Revisa el importe y el motivo.'];
            item.aviso='El ajuste activo no coincide inequívocamente con el Libro. No se duplicará ni se corregirá automáticamente.'+
                (ajuste?` Registrado: ${ajuste.tipo_ajuste} · ${ajuste.porcentaje}% · motivo: ${ajuste.observaciones||ajuste.concepto||'sin motivo verificable'} · cargo ${ajuste.cargo_id||'sin verificar'}.`:'');
        }
        if(!p||!Array.isArray(contexto.cargos)||!Array.isArray(contexto.pagos))return coincide;
        const monto=Number(p.monto),medio=medioLibro(p),fecha=String(p.fecha_comprobante||'');
        const tarjeta=['tarjeta_credito','tarjeta_debito','credito','debito','webpay_credito','webpay_debito'].includes(medio)&&
            Boolean(p.folio&&p.bovtar)&&p.pago_recibido===true&&p.clasificacion_financiera!=='dudoso';
        if(!coincide&&!tarjeta)return false;
        const padre=item;
        if(!coincide){
            item={id:padre.id+':comprobante',texto:padre.texto+' · Comprobante recibido, independiente del ajuste',
                categoria:'dudosos',seleccionado:false,aprobable:false,payload:null,motivos:[],dependeDe:[...(padre.dependeDe||[])],permisos:['pagos.registrar'],pagoLibro:p};
            padre.comprobantePenalidad=item;
        }
        const fechaOk=/^\d{4}-\d{2}-\d{2}$/.test(fecha)&&Number.isFinite(Date.parse(fecha))&&new Date(fecha).toISOString().slice(0,10)===fecha;
        const prueba=Number.isSafeInteger(monto)&&monto>0&&p.moneda==='CLP'&&p.tipo_movimiento==='penalidad'&&
            p.estado_pago==='registrado_en_libro'&&fechaOk&&p.fecha_bloque===contexto.fechaIngreso&&p.origen?.hoja&&p.origen?.celda&&
            (tarjeta||medio==='transferencia'&&!pagoTieneIdentificadorFuerte(p));
        const alojamiento=contexto.cargos.filter(c=>c.reserva_id===destino&&c.tipo_cargo==='alojamiento'&&c.estado==='activo');
        const saldoOk=alojamiento.length===1&&(tarjeta?Number(alojamiento[0].saldo_cargo)>=monto:Number(alojamiento[0].saldo_cargo)===monto)&&
            Number(alojamiento[0].monto_ajustado)>=monto;
        const token=v=>String(v||'').replace(/[^a-z0-9]/gi,'').toUpperCase();
        const relacionados=contexto.pagos.filter(x=>x.estado!=='anulado'&&x.tipo_movimiento==='pago');
        const mismo=relacionados.filter(x=>x.datos_origen?.item_id===item.id||x.datos_origen?.item_id===padre.id||
            tarjeta&&token(p.folio)===token(x.folio)&&token(p.bovtar)===token(x.datos_origen?.bovtar||x.bove));
        if(mismo.length===1&&mismo[0].estado==='confirmado'&&mismo[0].reserva_id===destino&&Number(mismo[0].monto)===monto){
            const aplicaciones=Array.isArray(contexto.aplicaciones)?contexto.aplicaciones:null;
            const aplicado=aplicaciones?.filter(a=>a.pago_id===mismo[0].id).reduce((n,a)=>n+Number(a.monto_aplicado||0),0);
            item.categoria='omitidos';item.aprobable=false;item.pagoSistema=mismo[0];item.penalidadComprobanteRegistrado=true;
            item.aviso=(coincide?'✓ Cargo y pago de penalidad ':'✓ Pago de penalidad ')+money(monto)+' ya registrados. No se duplicarán. '+
                (aplicado===undefined?'Falta comprobar sus aplicaciones.':`Aplicado ${money(aplicado)} · sin aplicar ${money(Math.max(monto-aplicado,0))}.`);
            return coincide;
        }
        const parecido=relacionados.some(x=>x.reserva_id===destino&&Number(x.monto)===monto&&medioSistema(x)===medio&&String(x.fecha_pago||'').slice(0,10)===fecha);
        if(!prueba||!saldoOk||parecido||mismo.length){
            item.categoria='dudosos';item.aprobable=false;
            item.motivos=[parecido||mismo.length?'Ya existe un pago posiblemente correspondiente a esta penalidad. Revisa antes de duplicarlo.':
                !saldoOk?'Verifica el saldo de alojamiento y sus abonos antes de registrar el pago de la penalidad.':
                'Faltan datos verificables del comprobante de penalidad.'];
            item.aviso=coincide?'Cargo de penalidad registrado; pago todavía por comprobar.':'El comprobante se revisa separado del ajuste que no coincide.';
            return coincide;
        }
        const aprobado=contexto.aprobados?.has(item.id)===true;
        if(tarjeta&&contexto.capacidad?.destino_alojamiento_libro_v1!==true){
            item.categoria='dudosos';item.aprobable=false;item.motivos=['El comprobante acredita recepción. Falta habilitar la validación protegida del cargo de alojamiento antes de aprobar su aplicación.'];return coincide;
        }
        item.penalidadPagoPendiente=true;item.categoria=aprobado?'pagos':'dudosos';item.aprobable=!aprobado;item.seleccionado=aprobado;
        item.motivos=aprobado?[]:['Requiere aprobación manual del pago de penalidad registrado en el Libro.'];
        item.etiquetaAprobacion=tarjeta?'Aprobar comprobante de tarjeta · '+money(monto):'Aprobar este pago';
        item.aviso=(coincide?'✓ Cargo registrado. ':'Ajuste por revisar; el comprobante acredita una recepción independiente. ')+
            `Pago ${money(monto)} · ${medio} · ${fecha}. Se aplicará al cargo de alojamiento verificado; no se cambia el ajuste ni la tinaja.`;
        item.payload=aprobado?{contrato:tarjeta?'aplicaciones_servicio_v1':'haiku_incorporar_libro_v1',reserva_id:destino,item_id:item.id,reserva_ref:null,
            argumentos:{p_reserva_id:destino,p_monto:monto,p_medio_pago:medio,p_etapa_operativa:'abono',p_fecha_pago:fecha,
                p_folio:p.folio||null,p_codigo_autorizacion:p.codigo_autorizacion||null,p_bove:p.bovtar||null,
                p_referencia_externa:p.texto_original||null,p_observaciones:'Pago penalidad según Libro · '+(p.texto_original||''),p_aplicaciones:[],p_modo_aplicacion:'alojamiento'},
            datos_origen:datosOrigenPago(p,{reserva_id:destino,cabana:Number(p.cabana)},
                {item_id:item.id,penalidad_ajuste_operacion_id:coincide?ajuste.operacion_id:null,
                    ...(tarjeta?{destino_alojamiento_libro_v1:{version:1,cargo_id:alojamiento[0].cargo_id,estadia_id:alojamiento[0].estadia_id,saldo_esperado:Number(alojamiento[0].saldo_cargo),
                        monto_ajustado:Number(alojamiento[0].monto_ajustado),aplicado_esperado:Number(alojamiento[0].aplicado_neto||0)}}:{})}),aprobado_manualmente:true}:null;
        return coincide;
    }


    async function conciliarPenalidadesEnPlan(plan,cliente,comparacion=null,aprobados=new Set(),capacidad=null) {
        const items=plan.items.filter(i=>i.penalidadManual?.reservaId);
        if (!items.length || typeof cliente?.rpc!=='function') return;
        const ids=[...new Set(items.map(i=>i.penalidadManual.reservaId))];
        const leidos=await Promise.all(ids.map(async id=>{
            let resumen=null,cargos=null,ajustes=null;
            try {
                const {data,error}=await cliente.rpc('haiku_resumen_ajustes_unidad',{p_reserva_id:id});
                if(!error)resumen=data;
            }catch(_){}
            if(resumen?.ajustes?.some(a=>a.estado==='activo' &&
                ['cargo_cancelacion','cargo_modificacion'].includes(a.tipo_ajuste))) {
                const finanzas=comparacion?.snapshot?.finanzas;
                if(finanzas?.disponible===true)cargos=finanzas.cargos.filter(c=>c.reserva_id===id);
                else try {
                    const {data,error}=await cliente.from('vista_estado_cargos')
                        .select('cargo_id,reserva_id,estadia_id,tipo_cargo,estado,saldo_cargo,monto_ajustado,aplicado_neto')
                        .eq('reserva_id',id);
                    if(!error && Array.isArray(data))cargos=data;
                }catch(_){}
                try{const r=await cliente.from('cargo_ajustes').select('id,operacion_id,reserva_id,cargo_id,tipo_ajuste,signo,porcentaje,monto,concepto,observaciones,estado').eq('reserva_id',id);
                    if(!r.error&&Array.isArray(r.data))ajustes=r.data;}catch(_){}
            }
            return [id,{resumen,cargos,ajustes}];
        }));
        const porReserva=new Map(leidos);
        const pagos=Array.isArray(comparacion?.snapshot?.pagos_todos)
            ? comparacion.snapshot.pagos_todos:null;
        for(const item of items) {
            const datos=porReserva.get(item.penalidadManual.reservaId);
            const fuente=(comparacion?.pagosDetalle||[])
                .find(x=>idMovimientoIncorporacion(x)===item.id);
            conciliarPenalidadActiva(item,datos?.resumen,{
                cargos:datos?.cargos,ajustes:datos?.ajustes,pagos,aprobados,capacidad,fechaIngreso:fuente?.reserva?.fecha_checkin,
                aplicaciones:comparacion?.snapshot?.finanzas?.aplicaciones,
                verificacionAjusteIncompleta:datos?.ajustes===null
            });
            if(item.comprobantePenalidad)plan.items.push(item.comprobantePenalidad);
        }
    }
    // La generación identifica una descarga, no un conflicto. Cada consulta conserva
    // su evidencia y sólo vuelve a leer las hojas de sus reservas antes de escribir.
    const continuidadesConsulta = new WeakMap(), fuentesComparacion = new WeakMap();
    const PROYECCION_FUENTE = Symbol('proyeccion-fuente-consulta');
    const canonFuente = x => Array.isArray(x) ? x.map(canonFuente) : x && typeof x === 'object'
        ? Object.fromEntries(Object.keys(x).sort().map(k => [k,canonFuente(x[k])])) : x;
    const firmaFuente = x => JSON.stringify(canonFuente(x));
    function contextoFuente(result) {
        if (!continuidadesConsulta.has(result)) {
            const actual = root.HAIKU_LIBRO_RESERVA_V1?.estado?.() || {};
            result.version_libro ||= actual.generacion === result.generacion ? actual.version : undefined;
            continuidadesConsulta.set(result,{origen:{...actual,generacion:result.generacion,
                version:result.version_libro || (actual.generacion === result.generacion ? actual.version : undefined)},
                verificada:result.generacion, versionVerificada:actual.generacion === result.generacion ? actual.version : undefined, conflictos:[], firma: firmaFuente(result.reservas)});
        }
        return continuidadesConsulta.get(result);
    }
    const estadoFuente = result => root.HAIKU_LIBRO_RESERVA_V1?.crearLectura ? contextoFuente(result).origen : root.HAIKU_LIBRO_RESERVA_V1?.estado?.() || contextoFuente(result).origen;
    const estadoComparacion = comp => fuentesComparacion.get(comp) || root.HAIKU_LIBRO_RESERVA_V1?.estado?.();
    function detalleCambioFuente(anterior,actual) {
        if (!actual) return 'Esta reserva ya no aparece en la misma celda del Libro. Los demás casos pueden continuar.';
        const campos = {titular:'Titular',cabana:'Cabaña',fecha_checkin:'Entrada',fecha_checkout:'Salida',noches:'Noches',
            adultos:'Adultos',ninos:'Niños',mascotas:'Mascotas',pagos:'Pagos',pagos_sin_asociacion:'Pagos',
            servicios:'Servicios',notas_importantes:'Notas',observaciones_libro:'Detalles del Libro',pagos_pendientes:'Pagos pendientes'};
        const cambios = Object.entries(campos).filter(([k])=>firmaFuente(anterior[k])!==firmaFuente(actual[k]))
            .map(([k,nombre])=>Array.isArray(anterior[k])||Array.isArray(actual[k]) ? `${nombre}: cambió la información` :
                `${nombre}: ${anterior[k] ?? 'sin dato'} → ${actual[k] ?? 'sin dato'}`);
        return (cambios.length ? [...new Set(cambios)].slice(0,3).join(' · ') : 'Cambió la evidencia de esta reserva en el Libro') + '.';
    }
    async function verificarFuenteConsulta(result) {
        const contexto = contextoFuente(result), libro = root.HAIKU_LIBRO_RESERVA_V1;
        for (let intento=0;intento<3;intento++) {
            const actual = libro?.estado?.() || {};
            if (!libro?.crearLectura && result.generacion === actual.generacion) {
                contexto.verificada=actual.generacion;contexto.firma=firmaFuente(result.reservas);return contexto;
            }
            if (contexto.verificada === actual.generacion && (!libro?.crearLectura || contexto.versionVerificada === actual.version) && contexto.firma === firmaFuente(result.reservas)) return contexto;
            if (!libro?.crearLectura) throw Error('El Libro cambió desde este informe; vuelve a comparar. No se pudo comprobar la fuente de esta consulta.');
            const lector = await libro.crearLectura(), estado = lector.estado();
            const hojas = [...new Set(result.reservas.flatMap(r=>[r.coordenadas_origen?.hoja,...(r.tramos_mensuales||[]).map(t=>t.hoja)]))];
            if (hojas.some(h=>!h)) throw Error('No pude localizar las celdas de esta consulta. Tus decisiones se conservan.');
            const disponibles = lector.listarHojas?.();
            const presentes = hojas.filter(h=>!disponibles || disponibles.includes(h));
            const datos = lector.consultarHojas ? await lector.consultarHojas(presentes) :
                await Promise.all(presentes.map(h=>(lector.consultarHojaMensual || lector.consultarHoja)(h)));
            if (libro.estado().generacion !== estado.generacion) continue;
            if (datos.some(d=>!Array.isArray(d?.reservas) || d.cobertura?.geometria === false))
                throw Error('No pude comprobar las celdas actuales. Tu consulta se conserva; reintenta cuando termine la lectura.');
            const leidas = datos.flatMap(d=>d.reservas).map(r=>result[PROYECCION_FUENTE]?.(r) || r);
            const actuales = result.reservas.some(r=>r.tramos_mensuales?.length)?S.consolidarEstadiasMensuales(leidas):leidas;
            const clave=r=>JSON.stringify([r.id,r.coordenadas_origen?.hoja,r.coordenadas_origen?.celda]),indice=new Map();
            for(const r of actuales){const k=clave(r);if(!indice.has(k))indice.set(k,[]);indice.get(k).push(r);}
            contexto.conflictos = result.reservas.flatMap(r=>{
                const candidatos=indice.get(clave(r)) || [];
                const igual=candidatos.length===1 && firmaFuente(candidatos[0])===firmaFuente(r);
                return igual ? [] : [{anterior:r,actual:candidatos.length===1?candidatos[0]:null,
                    motivo:detalleCambioFuente(r,candidatos.length===1?candidatos[0]:null)}];
            });
            const ausentes=contexto.conflictos.filter(x=>!x.actual);
            if(ausentes.length&&root.HAIKU_LIBRO_CONTEXTO_V1){
                const cache=new Map(datos.map(d=>[d.hoja,d]));
                const consultarHoja=async(h,version,tipo)=>cache.has(h)?cache.get(h):lector.consultarHoja(h,version,tipo);
                const fuente={crearLectura:async()=>({...lector,consultarHoja,
                    consultarHojas:async hs=>Promise.all(hs.map(h=>consultarHoja(h,'actual','semantica')))})};
                const comprobadas=await root.HAIKU_LIBRO_CONTEXTO_V1.actualizarDesdeLibro(ausentes.map((x,i)=>
                    ({id:String(i),tipo:'nueva',anterior:null,actual:x.anterior})),fuente);
                for(const [i,c]of comprobadas.entries()){
                    const previo=ausentes[i];
                    if(c.fuente_vigente?.estado==='verificada'){
                        previo.actual=result[PROYECCION_FUENTE]?.(c.actual)||c.actual;
                        previo.motivo='La reserva continúa en otra ubicación del Libro. '+detalleCambioFuente(previo.anterior,previo.actual);
                    }else previo.motivo=c.fuente_vigente?.motivo||
                        'Falta cobertura o hay candidatos ambiguos. Se conserva la propuesta sin habilitar su incorporación.';
                }
                if(libro.estado().generacion!==estado.generacion)continue;
            }
            contexto.verificada=estado.generacion; contexto.versionVerificada=estado.version; contexto.firma=firmaFuente(result.reservas);
            // Una entrada estructurada antigua puede carecer de hash. Sólo después
            // de cotejar sus celdas se usa la versión de esa lectura comprobada.
            contexto.origen.version ||= estado.version;
            result.version_libro ||= contexto.origen.version;
            return contexto;
        }
        throw Error('El Libro sigue actualizándose. Tu consulta y decisiones se conservan; reintenta la incorporación.');
    }
    async function verificarFuenteManual(result,plan,item) {
        const contexto=await verificarFuenteConsulta(result);
        const fuente=contextoVisualPlanes.get(plan)?.pagosDetalle?.find(x=>idMovimientoIncorporacion(x)===item.id)?.reserva;
        const conflicto=contexto.conflictos.find(c=>c.anterior.id===fuente?.id);
        if(conflicto)throw Error(conflicto.motivo+' Conservé tus datos; usa los valores actuales de esta reserva para continuar.');
    }
    function verificadorFuenteConsulta(result) {
        contextoFuente(result);
        return {estado:()=>estadoFuente(result),verificar:async reserva=>{
            const contexto=await verificarFuenteConsulta(result);
            const conflicto=contexto.conflictos.find(c=>c.anterior.id===reserva.id);
            if(conflicto)throw Error(conflicto.motivo+' Conservé los datos que completaste.');
            return estadoFuente(result);
        }};
    }

    async function confirmarReagendaConsulta(result, fila, cliente = root.haikuSupabase) {
        const contexto = await verificarFuenteConsulta(result);
        const esperada = fila.identidadReagenda;
        if (!esperada || contexto.conflictos.some(c => c.anterior.id === fila.libro.id))
            throw Error('La evidencia del Libro cambió. Vuelve a comparar esta reserva.');
        const comparacion = await compararSistema([fila.libro],cliente,{incluirFinanzas:false,incluirServicios:false,focal:true});
        const [actual] = comparacion;
        if (firmaFuente(actual?.identidadReagenda) !== firmaFuente(esperada) ||
            usuariosComparacion.get(comparacion) !== usuariosComparacion.get(result.comparacion))
            throw Error('La reserva vigente o tu sesión cambió. Vuelve a comparar.');
        if (actual.reagendaConfirmada) return;
        if (root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion !== contexto.verificada)
            throw Error('El Libro cambió. Vuelve a comparar esta reserva.');
        const {data,error} = await cliente.rpc('haiku_libro_confirmar_reagenda_v1',{p_identidad:esperada});
        if (error || !esReagendaGuardada(data) || firmaFuente(data.identidad) !== firmaFuente(esperada))
            throw Error('No se pudo guardar la decisión. Vuelve a comparar y reintenta.');
    }
    const reservasVigentes = (result,contexto) => result.reservas.filter(r=>!contexto.conflictos.some(c=>c.anterior===r));
    function adjuntarConflictosFuente(plan,result,contexto,decisiones,aprobados,cliente) {
        for (const c of contexto.conflictos) plan.items.push({id:'fuente:'+c.anterior.id,categoria:'pendientes',
            texto:`CAB ${c.anterior.cabana} · ${c.anterior.titular}`,reservaLibro:c.anterior,
            payload:null,seleccionado:false,dependeDe:[],permisos:[],motivos:[c.motivo],cambioFuente:c});
        if(!contexto.conflictos.length)return;
        plan.usarFuenteActual = async (conflicto,out) => {
            if (!conflicto.actual) return;
            // La reserva modificada tiene evidencia y aprobaciones propias. No
            // trasladar una aprobación antigua ni atribuir datos nuevos al hash viejo.
            const actual={reservas:[structuredClone(conflicto.actual)],generacion:contexto.verificada,
                version_libro:contexto.versionVerificada,q:result.q};
            const decisionesActuales=new Map(),aprobadosActuales=new Set();
            const preparar=()=>prepararIncorporacion(actual,decisionesActuales,aprobadosActuales,cliente);
            const nuevo=await preparar();
            if(out) {
                const volver=async()=>renderizarIncorporacion(out,await preparar(),volver,aprobar,incorporar);
                const aprobar=async ids=>{(Array.isArray(ids)?ids:[ids]).forEach(id=>aprobadosActuales.add(id));await volver();};
                const incorporar=p=>confirmarIncorporacion(actual,decisionesActuales,aprobadosActuales,p,cliente);
                aprobar.manualPago=async (p,id,accion)=>{
                    const siguiente=await resolverAprobacionManualPago(actual,decisionesActuales,aprobadosActuales,p,id,accion,cliente);
                    renderizarIncorporacion(out,siguiente,volver,aprobar,incorporar);return siguiente;
                };
                renderizarIncorporacion(out,nuevo,volver,aprobar,incorporar);
            }
            return nuevo;
        };

    }
    const firmasExcedentes=new WeakMap();
    function prepararExcedentes(comparacion,capacidad,aprobados){
        if(!D||capacidad?.excedente_servicio_libro_v1!==true)return;
        if(!firmasExcedentes.has(aprobados))firmasExcedentes.set(aprobados,new Map());
        const firmas=firmasExcedentes.get(aprobados);
        for(const x of comparacion.pagosDetalle||[]){
            const p=x.pago;
            if(p.transaccion_distribuida||p.pago_recibido!==true||p.clasificacion_financiera!=='pago_real'||!pagoTieneIdentificadorFuerte(p))continue;
            const fila=Array.from(comparacion).find(r=>r.libro===x.reserva&&r.estado==='asociada');if(!fila)continue;
            const resolucion=D.resolverTransaccion(p,fila.sistema.reserva_id,comparacion.snapshot?.finanzas,x.sistema,
                {estadiaId:fila.sistema.id,excedenteAprobable:true});
            if(!(resolucion?.monto_sin_aplicar>0))continue;
            x.destinoFinanciero=resolucion;
            const id=idMovimientoIncorporacion(x),firma=firmaManualPago(comparacion,x);
            if(aprobados.has(id)&&firmas.get(id)!==firma){
                aprobados.delete(id);x.decisionManualInvalidada=true;x.motivoDecisionManualInvalidada='Cambió el cargo, su saldo o el comprobante. Revisa y aprueba nuevamente el excedente.';
            }
            if(!aprobados.has(id))firmas.set(id,firma);
        }
    }
    const revisionesReprogramacionLibro=new WeakMap();
    const MOTIVO_REPROGRAMACION='Reprogramación: resuelve los servicios y notas pendientes antes de confirmar.';
    async function prepararReprogramacionesLibro(plan,cliente,decisiones,version){
        let cache=revisionesReprogramacionLibro.get(decisiones);
        if(!cache)revisionesReprogramacionLibro.set(decisiones,cache=new Map());
        for(const item of plan.items){
            const p=item.payload;if(p?.tipo!=='reserva_actualizar')continue;
            const antes=p.estadia?.antes||{},despues=p.estadia?.despues||{};
            if(!['fecha_ingreso','fecha_salida','cabana_numero'].some(k=>Object.hasOwn(despues,k)&&despues[k]!==antes[k]))continue;
            try{
                const api=root.HAIKU_REPROGRAMACION_V1;if(!api)throw Error('Recarga el panel para revisar servicios y notas de la reprogramación.');
                const s=contextoVisualPlanes.get(plan)?.snapshot?.estadias?.find(e=>e.id===p.estadia_id);
                const destino={cabana_numero:despues.cabana_numero??antes.cabana_numero??s?.cabana,
                    fecha_ingreso:despues.fecha_ingreso??antes.fecha_ingreso??s?.fecha_checkin,
                    fecha_salida:despues.fecha_salida??antes.fecha_salida??s?.fecha_checkout};
                const propuesta=await api.leer(cliente,p.reserva_id,p.estadia_id,destino);
                let record=cache.get(item.id);
                if(!record||record.firma!==propuesta.firma||record.version!==version||JSON.stringify(record.destino)!==JSON.stringify(destino)){
                    record={firma:propuesta.firma,version,destino,operacion_id:api.nuevoId(),decisiones:api.defaults(propuesta)};cache.set(item.id,record);
                }
                item.reprogramacion={propuesta,decisiones:record.decisiones};
                p.reprogramacion_v1={operacion_id:record.operacion_id,version_libro:version||'lectura-local-verificada',propuesta,decisiones:record.decisiones};
                if(!api.valida(propuesta,record.decisiones)){item.motivos.push(MOTIVO_REPROGRAMACION);item.seleccionado=false;}
            }catch(e){item.motivos.push('Reprogramación: '+e.message);item.seleccionado=false;}
        }
    }
    async function prepararIncorporacion(result, decisiones = new Map(), aprobados = new Set(), cliente = root.haikuSupabase, intento = 0, incluirCambios = true) {
        if(result.traslado&&root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion!==result.generacion)
            throw Error('El Libro cambió. Vuelve a comparar para comprobar tanto el origen como el destino del traslado.');
        const contexto = await verificarFuenteConsulta(result), generacion = result.generacion;
        const seleccion = reservasVigentes(result,contexto);
        const revision = contexto.verificada;
        const totalesPDF=totalesPDFPorComparacion.get(result.comparacion);
        const conPDF=totalesPDF?result.reservas.filter(r=>totalesPDF.has(r.id)):[];
        if(conPDF.length&&(!root.HAIKU_LIBRO_RESOLUCIONES_V1||generacion!==revision||
            conPDF.some(r=>!seleccion.includes(r)||!mismoTotalPDF(r,totalesPDF.get(r.id)))))throw cambioTotalPDF();
        const paraResolver=conPDF.length?seleccion.map(r=>totalesPDF.get(r.id)?.original||r):seleccion;
        let reservasOriginales = root.HAIKU_LIBRO_RESOLUCIONES_V1 && result.generacion !== undefined
            ? await root.HAIKU_LIBRO_RESOLUCIONES_V1.efectivos(paraResolver, result.generacion, cliente, () => estadoFuente(result)) : seleccion;
        if(conPDF.length)reservasOriginales=seleccion.map((r,i)=>{
            const pdf=totalesPDF.get(r.id),efectiva=reservasOriginales[i];
            if(!pdf)return efectiva;
            if(efectiva?.id!==r.id||!mismoTotalPDF(efectiva,pdf))throw cambioTotalPDF();
            return {...r,huespedes_total:pdf.total};
        });
        const comprobante = result.pagoInformeCloudbeds?.comprobante;
        if (comprobante) {
            // El lector verifica la reserva original. El cotejo sólo completa el
            // medio y la asociación en la copia que usa esta confirmación.
            reservasOriginales = reservasOriginales.map(r => {
                const pago = root.HAIKU_CLOUDBEDS_INFORMES_V1?.cotejarPagoAlojamiento(comprobante,r);
                if (!pago || source(pago.origen) !== source(result.pagoInformeCloudbeds.pago.origen))
                    throw Error('Cambió el respaldo del comprobante. Vuelve a comparar los informes.');
                const conservar = p => source(p.origen) !== source(pago.origen);
                return {...r,pagos:[...(r.pagos || []).filter(conservar),pago],
                    pagos_sin_asociacion:(r.pagos_sin_asociacion || []).filter(conservar)};
            });
        }
        const [{reservas,comparacion}, capacidadInforme] = await Promise.all([
            compararConMediosManuales(reservasOriginales,result,decisiones,aprobados,cliente,generacion),
            D?.aplicacionesLibro(result.pagoInformeCloudbeds?.pago).length ? consultarCapacidadPagosServicio(cliente) : null
        ]);
        // Se ejecuta al preparar y otra vez al confirmar. Una coincidencia de
        // nombres no permite cambiar el destino aceptado en la burbuja.
        for(const {ficha,reserva,estadia} of result.salidasLibro||[]){
            const filas=comparacion.filter(f=>f.libro?.id===ficha);
            const s=filas[0]?.sistema;
            if(filas.length!==1||filas[0].estado!=='asociada'||s?.id!==estadia||s.reserva_id!==reserva||
                s.grupo_reserva_id||s.estado_operativo!=='hospedada'||s.estado_reserva!=='hospedada'||
                comparacion.snapshot.estadias.some(e=>e.id!==estadia&&e.reserva_id===reserva)||
                root.haikuTienePermiso?.('reservas.editar')!==true)
                throw Object.assign(Error('Cambió la estadía o el permiso para registrar su salida.'),{haikuConflictoDatos:true});
        }
        for(const grupo of result.gruposAlta||[]){
            const candidatos=comparacion.grupos.filter(g=>g.clave===grupo.clave);
            if(candidatos.length!==1||decisiones.get(grupo.clave)?.valor!=='nueva'||
                JSON.stringify(altaGrupalVerificada(candidatos[0]))!==JSON.stringify(grupo))
                throw Object.assign(Error('Cambió el grupo o su respaldo. Vuelve a comprobar el Libro y el PDF.'),{haikuConflictoDatos:true});
        }
        await acreditarNotasAbiertas(comparacion,root.HAIKU_LIBRO_RESERVA_V1);

        for (const decision of [...decisiones.values()].filter(d => d?.itemId)) {
            const x = comparacion.pagosDetalle?.find(x => source(x.pago.origen) === decision.fuente && x.reserva.id === decision.reservaLibroId);
            if (!x || idMovimientoIncorporacion(x) !== decision.itemId) {
                invalidarPagoManual(decisiones,aprobados,decision.itemId,generacion);
                if (x) x.decisionManualInvalidada = true;
            }
        }
        for (const x of comparacion.pagosDetalle || []) {
            const id = idMovimientoIncorporacion(x), decision = decisiones.get(claveDecisionPago(id));
            const revision = revisionesPagoManual.get(decisiones);
            if (x.estado === 'en_sistema' || x.resolucionPago?.estado === ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO) {
                decisiones.delete(claveDecisionPago(id)); aprobados.delete(id); revision?.delete(id);
                continue;
            }
            const marcaRevision = revision?.get(id);
            if (marcaRevision && marcaRevision.generacion === generacion) {
                x.decisionManualInvalidada = true;
                x.motivoDecisionManualInvalidada = marcaRevision.motivo;
            }
            if (!decision) continue;
            const {data,error} = await cliente.auth.getSession();
            if (decision.tipo === CONFIRMACION_AIRBNB) {
                const e = estadoFuente(result), destino = destinoConfirmacionAirbnb(comparacion,x);
                if (error || decision.generacion !== generacion || decision.version !== e?.version ||
                    decision.usuario !== data?.session?.user?.id || root.haikuTienePermiso?.('pagos.registrar') !== true ||
                    decision.reservaId !== destino?.reserva_id || decision.estadiaId !== destino?.id ||
                    decision.firma !== firmaConfirmacionAirbnb(comparacion,x) || !fechaConfirmacionAirbnbValida(decision.fechaPago) ||
                    decision.confirmacionRecibida !== true || pagosRelacionadosAirbnb(comparacion,x,decision.referenciaExterna).length) {
                    invalidarPagoManual(decisiones,aprobados,id,generacion); x.decisionManualInvalidada = true;
                } else x.decisionPagoManual = decision;
                continue;
            }
            if (error || decision.tipo === REVISION_ADMIN_PAGO && (!esAdminPagos() || root.haikuTienePermiso?.('pagos.registrar') !== true ||
                    !casoRevisionAdminPago(comparacion,x) || casoRevisionAdminPago(comparacion,x).bloqueo) ||
                decision.generacion !== generacion || decision.usuario !== data?.session?.user?.id ||
                decision.reservaId !== (x.reserva_sistema_id || destinoConfirmacionAirbnb(comparacion,x)?.reserva_id) || decision.firma !== firmaManualPago(comparacion,x) ||
                decision.firmaDestino !== firmaDestinoRevalidado(x,comparacion)) {
                invalidarPagoManual(decisiones,aprobados,id,generacion); x.decisionManualInvalidada = true;
            } else x.decisionPagoManual = decision;
        }
        const requiereAplicacionExistente=root.haikuTienePermiso?.('pagos.registrar')===true&&(comparacion.pagosDetalle||[]).some(x=>
            x.estado==='en_sistema'&&x.pago.tipo_movimiento==='alojamiento');
        const requiereBackendServicios = requiereAplicacionExistente||(comparacion.pagosDetalle || []).some(item =>
            item.estado !== 'en_sistema' && item.resolucionPago?.estado !== ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO &&
            (esAdminPagos() && casoRevisionAdminPago(comparacion,item) || item.destinoFinanciero?.estado === 'destino_unico' ||
                item.pago.tipo_movimiento==='penalidad'&&item.pago.folio&&item.pago.bovtar ||
                item.pago.concepto_alojamiento==='diferencia_tarifa' ||
                item.destinoFinanciero?.aplicaciones?.some(a=>a.excedente>0) ||
                item.destinoFinanciero?.aplicaciones?.some(a => a.estado === 'sin_destino')));
        const capacidadServicios = requiereBackendServicios ? capacidadInforme || await consultarCapacidadPagosServicio(cliente) : null;
        prepararExcedentes(comparacion,capacidadServicios,aprobados);
        for (const x of comparacion.pagosDetalle || []) {
            if (x.decisionPagoManual && x.decisionPagoManual.tipo !== CONFIRMACION_AIRBNB && (!capacidadManualPago(capacidadServicios,x.destinoFinanciero?.aplicaciones) ||
                    x.decisionPagoManual.tipo === REVISION_ADMIN_PAGO && capacidadServicios.revision_pago_admin_v1 !== true)) {
                invalidarPagoManual(decisiones,aprobados,idMovimientoIncorporacion(x),generacion);
                delete x.decisionPagoManual; x.decisionManualInvalidada = true;
            }
        }

        fuentesComparacion.set(comparacion,estadoFuente(result));
        if(result.traslado){
            const [grupo]=comparacion.grupos||[],destino=result.traslado;
            const valor='actualizar:'+destino.id;
            const opcion=grupo&&preguntaPresentacion(grupo).opciones.find(o=>o.valor===valor);
            const vigente=comparacion.snapshot?.estadias.find(s=>s.id===destino.id&&s.reserva_id===destino.reserva_id&&
                mismasFechas(s,destino)&&Number(s.cabana)===Number(destino.cabana)&&s.estado_operativo===destino.estado_operativo);
            if(comparacion.grupos?.length!==1||grupo.items.length!==1||!opcion||!vigente)
                throw Error('La estadía de origen o el destino del Libro cambió. Vuelve a comparar antes de preparar el traslado.');
            decisiones.set(grupo.clave,opcion);
        }
        const plan = crearPlanIncorporacion(reservas, comparacion, decisiones, aprobados, result.comparacion, capacidadServicios, result.q?.abonosAviso);
        plan.contextoSeleccion = { generacion, usuario:usuariosComparacion.get(comparacion) };
        const conflictos = conflictosIdentidad.get(decisiones);
        for (const item of plan.items) {
            const conflicto = conflictos?.get(item.id);
            if (!conflicto) continue;
            if (conflicto.firma !== firmaConflictoIdentidad(item) ||
                conflicto.contexto !== JSON.stringify(plan.contextoSeleccion)) {
                conflictos.delete(item.id); continue;
            }
            item.categoria = 'pendientes'; item.seleccionado = false; item.aprobable = false;
            item.motivos = [conflicto.motivo];
            item.conflictoIdentidad = true;
        }
        await conciliarPenalidadesEnPlan(plan,cliente,comparacion,aprobados,capacidadServicios);
        if (root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion !== revision) {
            if (intento >= 2) throw Error('El Libro sigue actualizándose. Tu consulta se conserva; reintenta la incorporación.');
            return prepararIncorporacion(result,decisiones,aprobados,cliente,intento+1,incluirCambios);
        }
        adjuntarConflictosFuente(plan,result,contexto,decisiones,aprobados,cliente);
        if(result.cambioEnLinea)limitarCambioEnLinea(plan,result.cambioEnLinea);
        await prepararReprogramacionesLibro(plan,cliente,decisiones,estadoFuente(result).version);
        if (root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion !== revision) {
            if (intento >= 2) throw Error('El Libro cambió al comprobar la reprogramación. Vuelve a revisar la fuente vigente.');
            return prepararIncorporacion(result,decisiones,aprobados,cliente,intento+1,incluirCambios);
        }
        if (result.pagoInformeCloudbeds) limitarPagoInformeCloudbeds(plan, comparacion, result.pagoInformeCloudbeds);
        plan.capacidadServicios = capacidadServicios;
        if (result.cancelaciones_confirmadas?.length) {
            plan.cancelaciones_confirmadas = result.cancelaciones_confirmadas;
            plan.generacion = result.generacion;
        }
        if (incluirCambios && result.comparacion && !result.q?.focal && !result.q?.solo_pagos &&
            !result.q?.por_fecha_pago && !result.cambioEnLinea && !result.pagoInformeCloudbeds) {
            await prepararCambiosDetectados(plan, comparacion, result, cliente, revision);
            if (!result[ENTRADA_ESTRUCTURADA] && plan.items.some(i => i.payload?.tipo === 'reserva_actualizar' &&
                (i.payload.reserva?.despues?.estado_reserva || i.payload.estadia?.despues?.estado_estadia)))
                plan.permiteLoteCambios = true;
        }
        priorizarActualizacionesEstadia(plan);
        bloquearAltasEnCabanasOcupadas(plan, comparacion.snapshot);
        await apartarConflictosRutAltas(plan, cliente, decisiones, estadoFuente(result).version);
        if (root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion !== revision) {
            if (intento >= 2) throw Error('El Libro cambió al comprobar el RUT. Vuelve a revisar la fuente vigente.');
            return prepararIncorporacion(result,decisiones,aprobados,cliente,intento+1,incluirCambios);
        }
        if (plan.items.some(item => item.titularPorRut && !item.titularPorRut.confirmado)) {
            plan.confirmarTitularPorRut = id => confirmarTitularPorRut(plan,id,decisiones,
                () => prepararIncorporacion(result,decisiones,aprobados,cliente,0,incluirCambios));
        }
        for(const r of conPDF){
            const pdf=totalesPDF.get(r.id);
            const grupo=comparacion.grupos.find(g=>g.principal.id===r.id);
            if(!grupo||!altaIndividualPDF(grupo)||decisiones.has(grupo.clave)||!mismoTotalPDF(r,pdf)||
                comparacion.snapshot.estadias.some(s=>identidad(r,s).compatible)||
                comparacion.snapshot.estadias_todas.some(s=>mismasFechas(r,s)&&Number(r.cabana)===Number(s.cabana)&&
                    identidad(r,s).compatible))throw cambioTotalPDF();
            const alta=plan.items.find(i=>i.id==='reserva:'+grupo.clave);
            const datos=alta?.payload?.estadias?.[0]?.datos;
            if(usuariosComparacion.get(comparacion)!==pdf.cuenta||alta?.categoria!=='nuevas'||!alta.seleccionado||
                alta.payload?.estadias?.length!==1||datos?.huespedes_total!==pdf.total||
                datos.adultos!==null||datos.ninos!==null)throw cambioTotalPDF();
        }
        return plan;
    }

    // La RPC aplica las altas antes de los parches. Separar las etapas evita
    // intentar ocupar una cabaña que una corrección del mismo lote debe liberar.
    // La segunda etapa siempre se prepara de nuevo contra Proyecto H.
    function priorizarActualizacionesEstadia(plan) {
        const campos = ['cabana_numero','fecha_ingreso','fecha_salida','tipo_estadia'];
        const cambios = plan.items.filter(i => i.payload?.tipo === 'reserva_actualizar' &&
            campos.some(k => Object.hasOwn(i.payload.estadia?.despues || {}, k)));
        const altas = plan.items.filter(i => ['nuevas','estadias'].includes(i.categoria));
        if (!cambios.length || !altas.length) return;
        const pendientes = new Set();
        const disponibles = cambios.some(i => i.seleccionado && !i.motivos.length && !i.etapaSiguiente);
        const anterior = i => {
            const p = i.payload, o = i.reprogramacion?.propuesta?.origen || p.reprogramacion_v1?.propuesta?.origen;
            const s = contextoVisualPlanes.get(plan)?.snapshot?.estadias?.find(e => e.id === p.estadia_id);
            return {cabana:o?.cabana_numero ?? p.estadia?.antes?.cabana_numero ?? s?.cabana,
                ingreso:o?.fecha_ingreso ?? p.estadia?.antes?.fecha_ingreso ?? s?.fecha_checkin,
                salida:o?.fecha_salida ?? p.estadia?.antes?.fecha_salida ?? s?.fecha_checkout,
                tipo:p.estadia?.antes?.tipo_estadia ?? i.reprogramacion?.propuesta?.snapshot?.estadia?.tipo_estadia ?? s?.tipo_estadia};
        };
        for (const alta of altas) {
            if (!disponibles && !cambios.some(i => altaCruzaOcupacion(alta,anterior(i)))) continue;
            pendientes.add(alta.id);
            if (alta.seleccionado) (plan.altasAplazadas ||= []).push(alta.id);
            alta.seleccionado = false;
            alta.etapaSiguiente = true;
            if (!disponibles) alta.motivos = [...alta.motivos,
                'Resuelve primero la actualización de cabaña o fechas que libera esta estadía. Después vuelve a preparar.'];
        }
        for (let n = -1; n !== pendientes.size;) {
            n = pendientes.size;
            for (const i of plan.items) if (i.dependeDe?.some(id => pendientes.has(id))) {
                pendientes.add(i.id); i.seleccionado = false; i.etapaSiguiente = true;
            }
        }
        if (disponibles && pendientes.size) {
            plan.actualizarEstadiasPrimero = true;
            if (!plan.etapa) plan.etapa = 'actualizar_estadias';
        }
    }

    async function prepararCambiosDetectados(plan, comparacion, result, cliente, generacion) {
        const cancelaciones = result.cancelaciones_confirmadas || [];
        const traslados = new Set((result.comparacion.cambiosLibro || [])
            .filter(c => c.accion === 'revisar_traslado').map(c => c.sistema.reserva_id));
        const candidatas = [
            ...cancelaciones.map(caso => ({caso, tipo: 'cancelar_reserva', reserva: caso.actual || caso.anterior || caso.evidencia,
                id: 'cancelacion:' + caso.reserva_id, reservaId: caso.reserva_id, etiqueta: 'Cancelar reserva'})),
            ...(comparacion.cambiosLibro || []).filter(caso => ['revisar_cancelacion_servicio','incorporar_servicio'].includes(caso.accion))
                .map(caso => {
                    const alta = caso.accion === 'incorporar_servicio', detalle = alta ? caso.despues : caso.antes;
                    return {caso, tipo: alta ? 'agregar_servicio' : 'cancelar_servicio',
                        reserva: caso.reserva, id: caso.id, reservaId: caso.sistema.reserva_id,
                        etiqueta: [alta ? 'Incorporar servicio' : 'Cancelar servicio', detalle.concepto,
                            fechaBreve(detalle.fecha), detalle.hora].filter(Boolean).join(' · ')};
                })
        ];
        const habituales = plan.items.filter(i => i.payload && CATEGORIAS_GUARDABLES.includes(i.categoria));
        const tocaReserva = (i, id) => i.payload.reserva_id === id || i.destinoFinanciero?.reserva_id === id;
        const cambiaEstadia = i => i.categoria !== 'actualizaciones' || i.payload.tipo !== 'reserva_actualizar' ||
            i.reprogramacion || ['fecha_ingreso','fecha_salida','cabana_numero','tipo_estadia']
                .some(campo => campo in (i.payload.estadia?.despues || {}));
        const anulaciones = new Set(cancelaciones.map(c => c.reserva_id));
        const estadias = comparacion.snapshot?.estadias_todas || comparacion.snapshot?.estadias || [];
        const listos = new Set();
        const unicas = [...new Map(candidatas.map(c => [c.id, c])).values()];
        for (let i = 0; i < unicas.length; i += 4) {
            const items = await Promise.all(unicas.slice(i, i + 4).map(async c => {
                const {caso, reserva, reservaId, tipo} = c;
                const cancelacion = tipo === 'cancelar_reserva';
                const item = {id: c.id, categoria: 'cambios_detectados', esCambioDetectado: true, dependeDe: [],
                    tipoCambio: tipo, texto: [reserva.titular, 'CAB ' + (reserva.cabana ?? '—')].join(' · '), etiquetaCambio: c.etiqueta,
                    motivos: [], seleccionado: false};
                try {
                    if (!reservaId || traslados.has(reservaId) || (!cancelacion && anulaciones.has(reservaId)) ||
                        habituales.some(i => tocaReserva(i, reservaId) && (cancelacion || cambiaEstadia(i))))
                        throw Error('Hay otra operación para esta reserva. Revísalas juntas antes de continuar.');
                    if (cancelacion) {
                        const api = root.HAIKU_LIBRO_CANCELACIONES_V1;
                        if (!api?.prepararParaLote) return null;
                        item.propuestaCambio = await api.prepararParaLote(caso, result.generacion, {cliente});
                        item.ocupacionCancelacion = item.propuestaCambio?.ocupacion;
                    } else if (tipo === 'agregar_servicio') {
                        const api = root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2;
                        if (!api?.prepararServicioEnLinea) return null;
                        item.propuestaCambio = await api.prepararServicioEnLinea(
                            {reservas: [reserva], generacion}, caso.id, caso.sistema.id, {paraLote: true});
                        item.etiquetaCambio = ['Incorporar servicio', fechaBreve(caso.despues.fecha), item.propuestaCambio.texto].filter(Boolean).join(' · ');
                    } else {
                        item.propuestaCambio = await prepararCambioServicioLibro(caso, {cliente, paraLote: true});
                    }
                    if (!item.propuestaCambio) return null;
                    if (root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion !== generacion)
                        throw Error('El Libro cambió mientras se preparaba este caso. Vuelve a comparar.');
                    item.firmaCambio = item.propuestaCambio.firma;
                    item.seleccionado = true;
                    if (cancelacion) listos.add(caso);
                } catch (error) {
                    if (cancelacion) {
                        item.ocupacionCancelacion = error.ocupacionCancelacion;
                        const comprobadas = estadias.filter(e => e.reserva_id === reservaId);
                        if (comprobadas.length) item.ocupacionesCancelacion = comprobadas.filter(candidatoElegible)
                            .map(e => ({cabana:e.cabana, ingreso:e.fecha_checkin, salida:e.fecha_checkout, tipo:e.tipo_estadia}));
                    }
                    item.categoria = 'pendientes';
                    item.motivos = [error.message];
                }
                return item;
            }));
            plan.items.push(...items.filter(Boolean));
        }
        if (listos.size) plan.cancelaciones_confirmadas = cancelaciones.filter(c => !listos.has(c));
    }

    function limitarCambioEnLinea(plan,{sistema,campo}){
        const item=plan.items.find(i=>i.categoria==='actualizaciones'&&i.payload?.reserva_id===sistema.reserva_id&&
            i.payload.estadia_id===sistema.id&&i.seleccionado&&!i.motivos.length);
        if(!item){plan.items=[];return;}
        const esNota=['notas_importantes','observaciones_libro','pagos_pendientes'].includes(campo);
        const camposReserva=esNota?['observaciones']:[];
        const camposEstadia=esNota?[]:campo==='reserva'?['cabana_numero','fecha_ingreso','fecha_salida']:[campo];
        const seleccionar=(parche,campos)=>{
            const filtrar=obj=>Object.fromEntries(Object.entries(obj).filter(([k])=>campos.includes(k)));
            return {antes:filtrar(parche.antes),despues:filtrar(parche.despues),
                cambios:parche.cambios.filter(c=>campos.some(k=>etiquetasActualizacion[k]===c.campo))};
        };
        const reserva=seleccionar(item.payload.reserva,camposReserva),estadia=seleccionar(item.payload.estadia,camposEstadia);
        const cambios=[...reserva.cambios,...estadia.cambios];
        if(!cambios.length){plan.items=[];return;}
        item.payload={...item.payload,reserva,estadia,cambios};
        item.cambios=cambios;
        plan.items=[item];
    }

    function crearIdOperacion() {
        if (root.crypto?.randomUUID) return root.crypto.randomUUID();
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            return (c === 'x' ? r : (r & 3 | 8)).toString(16);
        });
    }

    function serializarIncorporacion(plan) {
        const elegidos = new Set(plan.items.filter(i => i.seleccionado && !i.etapaSiguiente && !i.motivos.length && !i.esCambioDetectado).map(i => i.id));
        const distribuidos = new Set();
        return plan.items.filter(item => elegidos.has(item.id) && item.dependeDe.every(id => elegidos.has(id))).map(item => {
            if (item.distribucionManual) {
                const d = item.distribucionManual;
                if (!d.ids.every(id => elegidos.has(id) && plan.items.find(i => i.id === id)?.payload?.aprobado_manualmente)) {
                    throw new Error('Aprueba y selecciona todas las partes del comprobante compartido antes de confirmar.');
                }
                if (distribuidos.has(d.id)) return null;
                distribuidos.add(d.id);
                return { tipo: 'pago', item_id: d.id, reserva_id: item.payload.argumentos.p_reserva_id,
                    argumentos: { ...item.payload.argumentos, p_monto: d.total,
                        p_referencia_externa: d.componentes.map(c => c.texto_original).join('\n'),
                        p_observaciones: d.componentes.map(c => c.texto_original).join('\n') },
                    datos_origen: { ...item.payload.datos_origen, distribucion_manual: {
                        ...d, ...(d.tipo === 'webpay_multicabana' ? {total_confirmado:d.total} : {}),
                        componentes: d.componentes.map(c => ({ ...c,
                            ...datosOrigenPago(c,{ reserva_id:c.reserva_id, grupo_reserva_id:c.grupo_reserva_id, cabana:c.cabana },
                                { item_id:c.item_id }), aprobado_manualmente: true })) } },
                    aprobado_manualmente: true };
            }
            if (item.categoria === 'actualizaciones') return { ...item.payload, item_id:item.id };
            if (item.categoria === 'nuevas') return {
                tipo: 'reserva_nueva', item_id: item.id,
                reserva: item.payload.reserva, estadias: item.payload.estadias,
                ...(item.payload.titular_existente_v1 ? {titular_existente_v1:item.payload.titular_existente_v1} : {})
            };
            if (item.categoria === 'estadias') return {
                tipo: 'estadia', item_id: item.id,
                reserva_id: item.payload.reserva_id, estadias: item.payload.estadias
            };
            if (item.categoria === 'pagos') return {
                tipo: item.payload.contrato === CAPACIDAD_PAGOS_SERVICIO_4C.contrato ? 'pago_servicios_4c' : 'pago', item_id: item.id,
                reserva_id: item.payload.argumentos.p_reserva_id,
                reserva_ref: item.payload.reserva_ref,
                argumentos: item.payload.argumentos,
                datos_origen: item.payload.datos_origen,
                aprobado_manualmente: item.payload.aprobado_manualmente === true
            };
            return null;
        }).filter(Boolean);
    }

    const UUID_INSPECTOR_RESERVA = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    // Contexto visual de la solicitud exacta, conservado también en reintentos.
    // No se envía al RPC ni se reconstruye desde la comparación al terminar.
    function contextoDetalleIncorporacion(serializados, plan, omitidos = []) {
        const comparacion = contextoVisualPlanes.get(plan);
        const presentar = (enviado, fuentes) => {
            const vistas = fuentes.map(presentacionIncorporacion);
            const unir = valores => [...new Set(valores.filter(Boolean))].join(' / ');
            const estadias = (enviado.estadias || []).map(e => {
                const existentes = (comparacion?.snapshot?.estadias || []).filter(s =>
                    s.reserva_id === enviado.reserva_id && String(s.cabanas?.numero) === String(e.cabana_numero) &&
                    String(s.fecha_ingreso).slice(0,10) === e.datos.fecha_ingreso &&
                    String(s.fecha_salida).slice(0,10) === e.datos.fecha_salida);
                return { cabana:e.cabana_numero, desde:e.datos.fecha_ingreso, hasta:e.datos.fecha_salida,
                    estadiaId:existentes.length === 1 ? existentes[0].id : null };
            });
            return { itemId:enviado.item_id, tipo:enviado.tipo,
                titular:unir(vistas.map(v => v.titular)) || enviado.reserva?.titular_nombre || 'Sin titular',
                cabana:unir(vistas.map(v => v.cabana)), periodo:unir(vistas.map(v => v.periodo)), estadias,
                concepto:unir(fuentes.map((f,i) => f.pagoLibro?.concepto || vistas[i].concepto)),
                fecha:enviado.argumentos?.p_fecha_pago || fuentes[0]?.pagoLibro?.fecha_comprobante || null,
                monto:enviado.argumentos?.p_monto,
                reservaId:enviado.reserva_id || null, estadiaId:enviado.estadia_id || null, pagoId:enviado.pago_id || null,
                reservaRef:enviado.reserva_ref || null,
                identidad:fuentes.length === 1 ? identidadInspectorItem(fuentes[0],comparacion) : null,
                // El plan puede tener cambios opcionales que no se enviaron. El
                // comprobante describe exclusivamente el parche de esta solicitud.
                cambios:[enviado.reserva,enviado.estadia,enviado.pago].flatMap(parche =>
                    Object.entries(parche?.despues || {}).map(([campo,libro]) => ({
                        campo:etiquetasActualizacion[campo] || campo, libro,
                        anterior:parche.antes?.[campo], tieneAnterior:Object.hasOwn(parche.antes || {},campo)
                    }))) };
        };
        const items = serializados.map(enviado => {
            const ids = enviado.datos_origen?.distribucion_manual?.componentes?.map(c => c.item_id) || [enviado.item_id];
            return presentar(enviado,plan.items.filter(i => ids.includes(i.id)));
        });
        // Sólo seleccionados que la revalidación retiró de esta solicitud.
        const retirados = omitidos.map(({previo,nuevo}) => ({
            ...presentar({item_id:previo.id},[previo]),
            motivo:nuevo?.motivos?.join(' · ') || (nuevo ? presentacionIncorporacion(nuevo).detalle : '') ||
                'El elemento cambió durante la revalidación; vuelve a revisar.'
        }));
        return JSON.parse(JSON.stringify({items,omitidos:retirados}));
    }

    function detalleResultadoIncorporacion(solicitud, resultado) {
        const detalle = { reservas:[], estadias:[], pagos:[], actualizaciones:[], omitidos:[] };
        const contexto = solicitud.detalleContexto || {items:[],omitidos:[]};
        const enviados = new Map(contexto.items.map(i => [i.itemId,i]));
        const resultados = Array.isArray(resultado.resultados) ? resultado.resultados : [];
        const omitidos = Array.isArray(resultado.detalle_omitidos) ? resultado.detalle_omitidos : [];
        const referencias = new Map([...resultados,...omitidos].filter(r => r.tipo === 'reserva_nueva' &&
            enviados.get(r.item_id)?.tipo === r.tipo).map(r => [r.item_id,r.reserva_id]));
        const identidad = (ctx,r,estadia = null) => {
            const compartido = solicitud.items.find(i => i.item_id === ctx.itemId)?.datos_origen?.distribucion_manual;
            const destinos = compartido ? [...new Set(compartido.componentes.map(c => c.reserva_id))] : [];
            if (compartido && (destinos.length !== 1 || destinos[0] !== r.reserva_id)) return null;
            const esperado = ctx.reservaId || referencias.get(ctx.reservaRef);
            const id = r.reserva_id || esperado;
            if (!UUID_INSPECTOR_RESERVA.test(String(id || '')) || esperado && esperado !== id) return null;
            const estadiaId = r.estadia_id || estadia?.estadiaId;
            const cabana = String(estadia?.cabana || '');
            const seleccion = UUID_INSPECTOR_RESERVA.test(String(estadiaId || '')) && /^\d{1,2}$/.test(cabana)
                ? {estadiaId,numeroCabana:cabana} : ctx.identidad?.reservaId === id ? ctx.identidad.seleccion : null;
            return {reservaId:id,seleccion};
        };
        const fila = (ctx,r,estado) => ({titular:ctx.titular,cabana:ctx.cabana,periodo:ctx.periodo,
            concepto:ctx.concepto,fecha:ctx.fecha,monto:r.monto ?? ctx.monto,estado,identidad:identidad(ctx,r)});
        const filaEstadia = (ctx,r,e) => ({...fila(ctx,r,'Estadía añadida'),
            cabana:e ? `CAB ${e.cabana}` : '',
            periodo:e ? `${fechaBreve(e.desde)} → ${fechaBreve(e.hasta)}` : '',
            fechaIngreso:e?.desde,identidad:identidad(ctx,r,e)});
        for (const r of resultados) {
            const ctx = enviados.get(r.item_id);
            if (!ctx || ctx.tipo !== r.tipo) continue;
            if (r.tipo === 'reserva_nueva') {
                const principal = ctx.estadias[0];
                detalle.reservas.push({...fila(ctx,r,'Reserva incorporada'),
                    cabana:principal ? `CAB ${principal.cabana}` : '',
                    periodo:principal ? `${fechaBreve(principal.desde)} → ${fechaBreve(principal.hasta)}` : '',
                    fechaIngreso:principal?.desde,
                    ...(ctx.estadias.length>1&&ctx.estadias.every(e=>e.desde===principal.desde&&e.hasta===principal.hasta)
                        ?{cabanasGrupo:ctx.estadias.map(e=>e.cabana).sort((a,b)=>a-b)}:{}),
                    conEstadiasAdicionales:ctx.estadias.length > 1});
            } else if (r.tipo === 'estadia') {
                const confirmadas = resultados.filter(x => x.item_id === r.item_id && x.tipo === r.tipo);
                const excluidos = omitidos.filter(x => x.item_id === r.item_id && x.tipo === r.tipo);
                const restantes = ctx.estadias.filter(e => !excluidos.some(x => x.estadia_id === e.estadiaId));
                // El RPC devuelve las altas en orden. Si las omisiones no se pueden
                // atribuir, conserva la reserva confirmada sin inventar CAB/fechas.
                const atribuible = excluidos.every(x => ctx.estadias.some(e => e.estadiaId === x.estadia_id)) &&
                    restantes.length === confirmadas.length;
                detalle.estadias.push(filaEstadia(ctx,r,atribuible ? restantes[confirmadas.indexOf(r)] : null));
            } else if (r.tipo === 'pago') detalle.pagos.push(fila(ctx,r,'Incorporado'));
            else if (['reserva_actualizar','pago_actualizar','tarifa_airbnb_libro'].includes(r.tipo)) {
                if (r.reserva_id && r.reserva_id !== ctx.reservaId ||
                    r.estadia_id && r.estadia_id !== ctx.estadiaId ||
                    r.pago_id && r.pago_id !== ctx.pagoId ||
                    omitidos.some(o => o.item_id === r.item_id && o.tipo === r.tipo) ||
                    detalle.actualizaciones.some(i => i.itemId === r.item_id)) continue;
                detalle.actualizaciones.push({...fila(ctx,r,'Actualizado'),itemId:r.item_id,
                    cambios:ctx.cambios});
            }
        }
        // Las estadías adicionales de reservas nuevas no tienen filas individuales
        // en el contrato actual. Detallarlas sólo si el total confirma todas ellas.
        const nuevas = resultados.filter(r => r.tipo === 'reserva_nueva' && enviados.get(r.item_id)?.tipo === r.tipo);
        const adicionales = nuevas.flatMap(r => enviados.get(r.item_id).estadias.slice(1).map(e => ({r,e})));
        if (adicionales.length && Number(resultado.estadias_agregadas) === detalle.estadias.length + adicionales.length) {
            adicionales.forEach(({r,e}) => detalle.estadias.push(filaEstadia(enviados.get(r.item_id),r,e)));
        }
        for (const r of omitidos) {
            const ctx = enviados.get(r.item_id);
            if (!ctx || ctx.tipo !== r.tipo) continue;
            const e = ctx.estadias.find(e => e.estadiaId === r.estadia_id);
            const item = r.tipo === 'estadia' ? filaEstadia(ctx,r,e) : fila(ctx,r,'Omitido');
            detalle.omitidos.push({...item,estado:'Omitido',motivo:r.motivo || 'Ya existe en Proyecto H.'});
        }
        for (const servicio of solicitud.servicios || []) {
            const ctx = enviados.get(servicio.item.item_id), r = servicio.resultado;
            if (!ctx || !r?.ok) continue;
            if (Number(r.pagos_creados) === 1) detalle.pagos.push(fila(ctx,r,'Incorporado'));
            else if (Number(r.omitidos) === 1) detalle.omitidos.push({...fila(ctx,r,'Omitido'),
                motivo:r.motivo || 'El pago ya existe en Proyecto H.'});
        }
        contexto.omitidos.forEach(ctx => detalle.omitidos.push({titular:ctx.titular,cabana:ctx.cabana,
            periodo:ctx.periodo,estado:'Omitido',motivo:ctx.motivo,identidad:null}));
        return detalle;
    }

    function conservarComprobanteActualizaciones(plan, solicitud, ejecucion) {
        const cantidad = ejecucion.resultado.actualizaciones;
        if (ejecucion.resultado.ok !== true || !Number.isSafeInteger(cantidad) || cantidad <= 0) return;
        const anteriores = comprobantesActualizaciones.get(plan) || [];
        if (anteriores.some(c => c.operacionId === solicitud.operacionId)) return;
        const comprobante = JSON.parse(JSON.stringify({ operacionId:solicitud.operacionId, cantidad,
            omitidos:Number(ejecucion.resultado.omitidos || 0) + (ejecucion.omitidosAlRevalidar || 0),
            actualizaciones:ejecucion.detalle.actualizaciones.slice(0,cantidad), omitidosDetalle:ejecucion.detalle.omitidos }));
        comprobantesActualizaciones.set(plan,[...anteriores,comprobante]);
    }

    function resultadoServicio4CConocido(resultado) {
        return resultado?.ok === true &&
            (resultado.pagos_creados === 1 && (resultado.omitidos === 0 || resultado.omitidos === undefined) ||
                resultado.pagos_creados === 0 && resultado.omitidos === 1);
    }

    function resumenResultadosServicios4C(servicios = []) {
        const resumen = { haikuPagosConfirmados: 0, haikuPagosOmitidos: 0, haikuPagosInciertos: 0 };
        for (const servicio of servicios) {
            const resultado = servicio.resultado || servicio.respuestaConfirmada;
            if (resultadoServicio4CConocido(resultado)) {
                resumen.haikuPagosConfirmados += resultado.pagos_creados;
                resumen.haikuPagosOmitidos += resultado.omitidos || 0;
            } else if (servicio.resultadoIncierto) resumen.haikuPagosInciertos++;
        }
        return resumen;
    }

    function rangoEstadiaAlta(estadia) {
        const datos = estadia.datos || estadia;
        return {cabana:estadia.cabana_numero, ingreso:datos.fecha_ingreso, salida:datos.fecha_salida, tipo:datos.tipo_estadia};
    }

    function mismaCabanaYFechasSuperpuestas(primera, segunda) {
        if (!Number.isInteger(Number(primera?.cabana)) || Number(primera.cabana) < 1 ||
            !Number.isInteger(Number(segunda?.cabana)) || Number(segunda.cabana) < 1) return true;
        if (Number(primera.cabana) !== Number(segunda.cabana)) return false;
        const {ingreso:a, salida:b, tipo:tipoA} = primera;
        const {ingreso:x, salida:y, tipo:tipoB} = segunda;
        if (![a,b,x,y].every(v => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v))) return true;
        const primerFullDay = /full_?day/.test(tipoA), segundoFullDay = /full_?day/.test(tipoB);
        // Un Full Day se cruza con la salida de un alojamiento del mismo día.
        if (primerFullDay && segundoFullDay) return a === x;
        if (primerFullDay) return a >= x && a <= y;
        if (segundoFullDay) return x >= a && x <= b;
        return a < y && x < b;
    }

    function altaCruzaOcupacion(item, ocupacion) {
        const p = item.payload;
        if (!p || !['nuevas','estadias'].includes(item.categoria) && !['reserva_nueva','estadia'].includes(p.tipo)) return false;
        return (p.estadias || [p.estadia || p]).some(e => mismaCabanaYFechasSuperpuestas(rangoEstadiaAlta(e),ocupacion));
    }

    function rangosVerificadosCancelacion(cancelacion) {
        const rangos = [cancelacion.ocupacionCancelacion, ...(cancelacion.ocupacionesCancelacion || [])];
        const fechaValida = f => typeof f === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(f) && S.iso(...f.split('-')) === f;
        return rangos.filter(r => Number.isInteger(Number(r?.cabana)) && Number(r.cabana) > 0 &&
            fechaValida(r.ingreso) && fechaValida(r.salida) && r.ingreso <= r.salida);
    }

    function altaDependeDeCancelacion(item, cancelacion) {
        // Una cancelación sin rango queda en revisión. Cada alta conserva su
        // comprobación de ocupación vigente al preparar y al confirmar.
        return rangosVerificadosCancelacion(cancelacion).some(r => altaCruzaOcupacion(item,r));
    }

    function dejarIncorporacionPendiente(item, motivos) {
        item.categoria = 'pendientes';
        item.seleccionado = false;
        item.aprobable = false;
        item.motivos = [...item.motivos, ...motivos];
    }

    function apartarDependientes(plan, bloqueados, motivo) {
        for (let antes = -1; antes !== bloqueados.size;) {
            antes = bloqueados.size;
            for (const item of plan.items) if (!bloqueados.has(item.id) && item.dependeDe?.some(id => bloqueados.has(id))) {
                dejarIncorporacionPendiente(item, [motivo]);
                bloqueados.add(item.id);
            }
        }
    }

    // La vista previa usa la misma forma y dígito verificador que el writer.
    // Nunca corrige, completa ni sustituye el documento del Libro.
    function rutValidoParaIncorporacion(numero) {
        if (!/^([0-9]{1,8}-?[0-9K]|[0-9]{1,3}(\.[0-9]{3}){1,2}-[0-9K])$/.test(numero)) return false;
        const compacto = numero.replace(/[.-]/g, ''), cuerpo = compacto.slice(0, -1);
        if (!/^[1-9]\d{0,7}$/.test(cuerpo)) return false;
        let suma = 0;
        for (let i = 0; i < cuerpo.length; i++) suma += Number(cuerpo.at(-1-i)) * (2 + i % 6);
        const digito = 11 - suma % 11;
        return compacto.at(-1) === (digito === 11 ? '0' : digito === 10 ? 'K' : String(digito));
    }

    function esRutAlta(reserva, numero) {
        const tipo = reserva.titular_tipo_documento;
        return tipo === 'rut' || !tipo && /^\d{1,2}(?:\.?\d{3}){2}-?[0-9K]$/.test(numero);
    }

    function altaConRut(reserva) {
        if (!reserva) return null;
        const rut = String(reserva.titular_numero_documento ?? '').trim().toUpperCase();
        return esRutAlta(reserva,rut) && rutValidoParaIncorporacion(rut)
            ? {rut,nombre:reserva.titular_nombre} : null;
    }

    const titularesConfirmadosPorConsulta = new WeakMap();

    async function sugerirTitularesPorRut(altas, conflictos, cliente) {
        if (!altas.length) return;
        try {
            const {data,error} = await cliente.rpc('haiku_libro_sugerir_titular_rut_v1',{p_altas:altas});
            if (error || !Array.isArray(data)) return;
            const fichas = new Map();
            for (const {posicion,titular_id,titular_nombre} of data) {
                if (!Number.isInteger(posicion) || posicion < 1 || posicion > altas.length) continue;
                const valida = !fichas.has(posicion) && typeof titular_id === 'string' &&
                    /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(titular_id) &&
                    typeof titular_nombre === 'string' && titular_nombre.trim();
                fichas.set(posicion,valida ? {id:titular_id,nombre:titular_nombre} : null);
            }
            for (const [posicion,titular] of fichas) {
                if (titular) conflictos.get(altas[posicion-1]).titular = titular;
            }
        } catch (_) {
            // La comprobación anterior ya dejó estos casos en revisión.
        }
    }

    async function revisarRutAltas(altas, cliente) {
        const conflictos = new Map(), coincidencias = new Map();
        if (!altas.length || root.haikuTienePermiso?.('reservas.crear') !== true ||
            root.haikuTienePermiso?.('huespedes.ver') !== true) return {conflictos,coincidencias};
        const motivos = {
            nombre_distinto:'El RUT del Libro está registrado con un nombre distinto en Huéspedes. Verifica cuál es el nombre correcto.',
            rut_en_revision:'Este RUT ya tiene un conflicto de identidad en Huéspedes. Revisa la ficha antes de incorporar.',
            nombres_distintos_en_lote:'Este RUT aparece con nombres distintos entre las reservas nuevas. Verifica a quién corresponde.',
            rut_invalido:'Verifica el RUT del Libro antes de incorporar esta reserva.'
        };
        for (let i = 0; i < altas.length; i += 100) {
            const lote = altas.slice(i,i+100);
            let data, error;
            try { ({data,error} = await cliente.rpc('haiku_libro_revisar_rut_altas_v1',{p_altas:lote})); }
            catch (fallo) { error = fallo; }
            // Durante el despliegue el writer vigente sigue validando la identidad.
            if (['PGRST202','42883'].includes(error?.code)) break;
            if (error || !Array.isArray(data)) {
                for (const alta of lote) conflictos.set(alta,{mensaje:'No se pudo comprobar el RUT en Huéspedes. Vuelve a revisar esta reserva.'});
                continue;
            }
            for (const {posicion,motivo} of data) {
                const alta = lote[posicion-1];
                if (!alta || !Object.hasOwn(motivos,motivo)) continue;
                conflictos.set(alta,{motivo,mensaje:motivos[motivo]});
            }
        }
        const nombresDistintos = [...conflictos.keys()].filter(alta => conflictos.get(alta).motivo === 'nombre_distinto');
        for (let i = 0; i < nombresDistintos.length; i += 100) {
            await sugerirTitularesPorRut(nombresDistintos.slice(i,i+100),conflictos,cliente);
        }
        // Comparación estricta para un mismo RUT válido. Se conservan tildes,
        // apellidos y puntuación. La RPC excluye fichas bloqueadas y alias.
        const nombre = dato => typeof dato.nombre === 'string' ? dato.nombre.trim().toLowerCase() : '';
        const porRut = new Map();
        for (const alta of altas) {
            const clave = alta.rut.replace(/[.-]/g,'');
            if (!porRut.has(clave)) porRut.set(clave,[]);
            porRut.get(clave).push(alta);
            const ficha = conflictos.get(alta)?.titular;
            if (ficha && nombre(alta) === nombre(ficha)) {
                coincidencias.set(alta,ficha);
                conflictos.delete(alta);
            }
        }
        // Si todavía no existe una ficha, el servidor puede advertir dos
        // grafías en el lote. Solo unificar variantes de mayúsculas.
        for (const grupo of porRut.values()) {
            if (grupo.length < 2 || !nombre(grupo[0]) || !grupo.every(alta =>
                conflictos.get(alta)?.motivo === 'nombres_distintos_en_lote' && nombre(alta) === nombre(grupo[0]))) continue;
            for (const alta of grupo) {
                coincidencias.set(alta,{nombre:grupo[0].nombre.trim()});
                conflictos.delete(alta);
            }
        }
        return {conflictos,coincidencias};
    }

    async function apartarConflictosRutAltas(plan, cliente, decisiones, version) {
        const altas = new Map();
        for (const item of plan.items) {
            if (item.categoria !== 'nuevas' || item.motivos.length) continue;
            const alta = altaConRut(item.payload?.reserva);
            if (alta) altas.set(alta,item);
        }
        const bloqueados = new Set();
        const {conflictos,coincidencias} = await revisarRutAltas([...altas.keys()],cliente);
        for (const [alta,titular] of coincidencias) {
            const {payload} = altas.get(alta);
            payload.reserva.titular_nombre = titular.nombre;
            payload.reserva.titular_tipo_documento = 'rut';
            if (titular.id) payload.titular_existente_v1 = titular.id;
        }
        const confirmaciones = titularesConfirmadosPorConsulta.get(decisiones);
        const usuario = plan.contextoSeleccion.usuario;
        for (const [alta,{mensaje,titular}] of conflictos) {
            const item = altas.get(alta);
            if (titular && usuario) {
                const firma = JSON.stringify([usuario,version,item.id,alta,titular,item.payload.estadias]);
                const confirmado = confirmaciones?.get(item.id) === firma;
                item.titularPorRut = {nombreLibro:alta.nombre,nombreFicha:titular.nombre,firma,confirmado};
                if (confirmado) {
                    item.payload.reserva.titular_nombre = titular.nombre;
                    item.payload.reserva.titular_tipo_documento = 'rut';
                    item.payload.titular_existente_v1 = titular.id;
                    continue;
                }
            }
            dejarIncorporacionPendiente(item,[mensaje]);
            item.conflictoIdentidad = true;
            bloqueados.add(item.id);
        }
        apartarDependientesRut(plan,bloqueados);
    }

    async function confirmarTitularPorRut(plan, id, decisiones, preparar) {
        const titular = plan.items.find(item => item.id === id)?.titularPorRut;
        if (!titular || titular.confirmado || plan.solicitudPendiente && !plan.solicitudPendiente.confirmada) {
            throw Error('La revisión del titular ya no está disponible. Vuelve a comparar.');
        }
        let confirmaciones = titularesConfirmadosPorConsulta.get(decisiones);
        if (!confirmaciones) {
            confirmaciones = new Map();
            titularesConfirmadosPorConsulta.set(decisiones,confirmaciones);
        }
        const seleccion = new Set(plan.items.filter(item => item.seleccionado).map(item => item.id));
        confirmaciones.set(id,titular.firma);
        try {
            const siguiente = await preparar();
            const vigente = siguiente.items.find(item => item.id === id)?.titularPorRut;
            if (vigente?.confirmado) seleccion.add(id);
            else {
                confirmaciones.delete(id);
                siguiente.avisoTitularRut = 'Cambió la ficha o la estadía. Revisa la propuesta actual antes de confirmar.';
            }
            for (const item of siguiente.items) {
                item.seleccionado = seleccion.has(item.id) && !item.motivos.length &&
                    !item.etapaSiguiente && CATEGORIAS_GUARDABLES.includes(item.categoria);
            }
            return siguiente;
        } catch (error) {
            confirmaciones.delete(id);
            throw error;
        }
    }

    function apartarRutsInvalidos(plan, snapshot) {
        const bloqueados = new Set();
        for (const item of plan.items) {
            const payload = item.payload;
            const nueva = item.categoria === 'nuevas';
            const datos = nueva ? payload?.reserva : payload?.tipo === 'reserva_actualizar' ? payload.reserva?.despues : null;
            if (!datos || !Object.hasOwn(datos, 'titular_numero_documento')) continue;
            const numero = String(datos.titular_numero_documento ?? '').trim().toUpperCase();
            if (!numero) continue;
            const tipo = datos.titular_tipo_documento ?? (!nueva ?
                (snapshot?.estadias_todas || snapshot?.estadias || []).find(e => e.id === payload.estadia_id)?.tipo_documento : null);
            if (!(nueva ? esRutAlta(datos,numero) : tipo === 'rut') || rutValidoParaIncorporacion(numero)) continue;
            dejarIncorporacionPendiente(item, ['El RUT del Libro es inválido. Verifica el número y el dígito verificador antes de incorporar esta reserva.']);
            bloqueados.add(item.id);
        }
        apartarDependientesRut(plan,bloqueados);
    }

    function apartarDependientesRut(plan, bloqueados) {
        if (!bloqueados.size) return;
        apartarDependientes(plan, bloqueados, 'Verifica primero el RUT de la reserva asociada.');
        for (const item of plan.items) if (item.pagoLibro && bloqueados.has(item.id)) {
            item.reservaPendiente = true;
            item.manualPago = null;
        }
    }

    function bloquearAltasEnCabanasOcupadas(plan, snapshot) {
        const altas = plan.items.filter(i => ['nuevas','estadias'].includes(i.categoria) && !i.etapaSiguiente && !i.motivos.length);
        if (!altas.length) return;
        // Una cancelación preparada se comprueba y guarda antes del alta en el flujo existente.
        const cancelaciones = plan.items.filter(i => i.tipoCambio === 'cancelar_reserva');
        const cancelacionesPreparadas = new Set(cancelaciones.filter(i => i.propuestaCambio && !i.motivos.length).map(i => i.id));
        const cancelacionesPendientes = cancelaciones.filter(i => !cancelacionesPreparadas.has(i.id));
        const ocupaciones = (snapshot?.estadias_todas || snapshot?.estadias || []).filter(e =>
            e.cabana && e.fecha_checkin && e.fecha_checkout && e.estado_operativo &&
            !['cancelada','no_show'].includes(e.estado_operativo) &&
            !(/full_?day/.test(e.tipo_estadia) && e.fullday_liberado_en) &&
            !cancelacionesPreparadas.has('cancelacion:' + e.reserva_id));
        const bloqueados = new Set();
        for (const alta of altas) {
            const cruces = ocupaciones.filter(e => alta.payload.estadias.some(s =>
                mismaCabanaYFechasSuperpuestas(rangoEstadiaAlta(s), {cabana:e.cabana,
                    ingreso:e.fecha_checkin, salida:e.fecha_checkout, tipo:e.tipo_estadia})));
            const motivos = cruces.map(e => `CAB ${e.cabana} ocupada en Proyecto H por ${e.titular || 'una estadía existente'}` +
                ` · ${fechaBreve(e.fecha_checkin)} → ${fechaBreve(e.fecha_checkout)} (${e.estado_operativo}). Revisa la reserva antes de incorporar.`);
            const cancelacion = !motivos.length && cancelacionesPendientes.find(c => altaDependeDeCancelacion(alta,c));
            if (cancelacion)
                motivos.push(`Esta estadía depende de la cancelación pendiente de ${cancelacion.texto}. Revisa esa cancelación antes de incorporar.`);
            if (!motivos.length) continue;
            dejarIncorporacionPendiente(alta, motivos);
            bloqueados.add(alta.id);
        }
        apartarDependientes(plan, bloqueados, 'La reserva de este elemento tiene un cruce de ocupación pendiente.');
    }

    async function confirmarIncorporacion(result, decisiones, aprobados, plan, cliente = root.haikuSupabase) {
        const cambios = plan.items.filter(i => i.esCambioDetectado && i.seleccionado && !i.motivos.length);
        const cancelaciones = plan.items.filter(i => i.tipoCambio === 'cancelar_reserva');
        const detalle = () => plan.items.filter(i => i.resultadoCambio).map(i => i.resultadoCambio);
        if (!cambios.length && !cancelaciones.length && !detalle().length)
            return confirmarIncorporacionBase(result, decisiones, aprobados, plan, cliente);
        const filaCambio = (item, descripcion) => {
            const {titular,cabana} = presentacionIncorporacion(item);
            return {titular,cabana,descripcion,tipoCambio:item.tipoCambio};
        };
        const guardarCambio = async item => {
            if (item.resultadoCambio && item.resultadoCambio.estado !== 'Por verificar') { item.seleccionado = false; return; }
            const fila = filaCambio(item,item.etiquetaCambio);
            try {
                const mensaje = await item.propuestaCambio.guardar();
                fila.estado = mensaje === 'ya_coincide' ? 'Ya coincide' : 'Incorporado';
            } catch (error) {
                fila.estado = 'Por verificar';
                fila.descripcion += '. ' + error.message;
            }
            item.resultadoCambio = fila;
            item.seleccionado = false;
        };
        try {
            if (cambios.length) await verificarFuenteConsulta(result);
            // Las anulaciones aprobadas liberan ocupación antes de las altas.
            for (const item of cambios.filter(i => i.tipoCambio === 'cancelar_reserva')) await guardarCambio(item);
            const pendientes = cancelaciones.filter(i => !['Incorporado','Ya coincide'].includes(i.resultadoCambio?.estado));
            for (const item of pendientes) if (!item.resultadoCambio && item.motivos.length && !rangosVerificadosCancelacion(item).length)
                item.resultadoCambio = {...filaCambio(item,item.motivos.join(' · ')),estado:'Por verificar'};
            const bloqueados = new Set(plan.items.filter(i => i.seleccionado && pendientes.some(c => altaDependeDeCancelacion(i,c))).map(i => i.id));
            // Un pago o estadía dependiente nunca se envía sin su reserva.
            for (let n = -1; n !== bloqueados.size;) {
                n = bloqueados.size;
                plan.items.filter(i => i.seleccionado && i.dependeDe?.some(id => bloqueados.has(id))).forEach(i => bloqueados.add(i.id));
            }
            for (const item of plan.items.filter(i => bloqueados.has(i.id))) {
                const vista = presentacionIncorporacion(item);
                const motivo = 'Confirma primero la cancelación que libera la cabaña. Este elemento y sus dependencias quedan pendientes.';
                item.seleccionado = false; item.categoria = 'pendientes'; item.motivos = [...item.motivos,motivo];
                item.resultadoCambio = {titular:vista.titular,cabana:vista.cabana,descripcion:motivo,estado:'Por verificar'};
            }
            let ejecucion = {resultado: {ok: true}, detalle: {}};
            if (plan.items.some(i => i.seleccionado && !i.esCambioDetectado))
                ejecucion = await confirmarIncorporacionBase(result, decisiones, aprobados, plan, cliente);
            for (const item of cambios.filter(i => i.tipoCambio !== 'cancelar_reserva' && i.seleccionado)) await guardarCambio(item);
            return {...ejecucion, cambiosDetectados: detalle()};
        } catch (error) {
            throw Object.assign(error, {haikuCambiosDetectados: detalle()});
        }
    }

    async function confirmarIncorporacionBase(result, decisiones, aprobados, plan, cliente) {
        if (!cliente?.rpc) throw new Error('No está disponible la conexión segura con Proyecto H.');
        const itemsBase = plan.items.filter(i => !i.esCambioDetectado);
        const generacionConsulta = result.generacion;
        const seleccionIds = () => itemsBase.filter(i => i.seleccionado).map(i => i.id).sort();
        if (plan.solicitudPendiente?.seleccionIds &&
            JSON.stringify(plan.solicitudPendiente.seleccionIds) !== JSON.stringify(seleccionIds())) {
            throw new Error('La confirmación anterior tiene un resultado pendiente. Reintenta la misma operación antes de cambiar la selección.');
        }
        if (!plan.solicitudPendiente) await verificarFuenteConsulta(result);
        const mediosElegidos = itemsBase.filter(i => i.medioPagoManual && (i.seleccionado ||
            plan.solicitudPendiente?.items.some(x => x.item_id === i.id) ||
            plan.solicitudPendiente?.servicios.some(x => x.item.item_id === i.id)));
        if (mediosElegidos.length) {
            const {data,error} = await cliente.rpc('haiku_libro_medio_pago_manual_capacidad_v1',{});
            if (error || data?.version !== 1 || data?.auditoria !== true)
                throw Error('Falta el soporte de auditoría del medio de pago manual en Proyecto H. No se incorporó el pago.');
        }
        const vigente = () => {
            if(result.generacion !== generacionConsulta) throw Error('La consulta cambió durante la confirmación. Conservé los resultados recibidos.');
            if(result.salidasLibro?.length&&root.haikuTienePermiso?.('reservas.editar')!==true)
                throw Object.assign(Error('Falta permiso para registrar la salida.'),{haikuConflictoDatos:true});
            if (mediosElegidos.some(i => i.medioPagoManual.version !== estadoFuente(result).version ||
                registroMedios(decisiones).get(i.id) !== i.medioPagoManual)) {
                delete plan.solicitudPendiente;
                throw Error('La decisión del medio o el Libro cambió; vuelve a revisar antes de incorporar.');
            }
            const versionesAirbnb = [...itemsBase.filter(i => i.seleccionado).map(i => i.payload?.datos_origen?.confirmacion_airbnb?.version),
                ...(plan.solicitudPendiente?.items || []).map(i => i.datos_origen?.confirmacion_airbnb?.version)].filter(Boolean);
            if (versionesAirbnb.some(v => v !== estadoFuente(result).version))
                throw Error('El Libro cambió; vuelve a revisar la confirmación Airbnb antes de incorporar.');
        };
        vigente();
        const usaServicios4C = itemsBase.some(i => i.seleccionado && i.payload?.contrato === CAPACIDAD_PAGOS_SERVICIO_4C.contrato) ||
            (plan.solicitudPendiente?.servicios || []).length > 0;
        // La preparación vigente del pago Cloudbeds comprueba la capacidad en
        // paralelo a sus lecturas. Un reintento usa la solicitud ya preparada.
        if (usaServicios4C && (!result.pagoInformeCloudbeds || plan.solicitudPendiente)) {
            const capacidadServicios = await consultarCapacidadPagosServicio(cliente);
            if (!capacidadServicios.disponible) {
                throw new Error('El pago tiene un destino financiero seguro, pero la escritura protegida de servicios todavía no está disponible.');
            }
            for (const item of itemsBase.filter(i => i.decisionPagoManual && i.decisionPagoManual.tipo !== CONFIRMACION_AIRBNB && (i.seleccionado ||
                plan.solicitudPendiente?.servicios.some(s => s.item.item_id === i.id)))) {
                if (!capacidadManualPago(capacidadServicios,item.destinoFinanciero?.aplicaciones)) {
                    throw Error('Proyecto H ya no anuncia las capacidades de la resolución manual; vuelve a revisar.');
                }
            }
        }
        if (itemsBase.some(i => i.seleccionado && i.distribucionManual) ||
            plan.solicitudPendiente?.items.some(i => i.datos_origen?.distribucion_manual)) {
            const capacidad = await cliente.rpc('haiku_libro_distribucion_capacidad_v1', {});
            const distribuciones = [
                ...itemsBase.filter(i => i.seleccionado && i.distribucionManual).map(i => i.distribucionManual),
                ...(plan.solicitudPendiente?.items || []).map(i => i.datos_origen?.distribucion_manual).filter(Boolean)
            ];
            const requiereGrupo = distribuciones.some(d => ['grupo_alojamiento','grupo_alojamiento_penalidad'].includes(d.tipo));
            const requierePenalidad = distribuciones.some(d => d.tipo === 'grupo_alojamiento_penalidad');
            const requierePenalidadManual = distribuciones.some(d => d.penalidad_inferida === true);
            const requiereWebpayMulticabana = distribuciones.some(d => d.tipo === 'webpay_multicabana');
            const soportaBase = Number(capacidad.data?.version) >= 1;
            const soportaGrupo = Number(capacidad.data?.version) >= 2 &&
                Array.isArray(capacidad.data?.modos) && capacidad.data.modos.includes('grupo_alojamiento');
            const soportaPenalidad = Number(capacidad.data?.version) >= 3 &&
                Array.isArray(capacidad.data?.modos) && capacidad.data.modos.includes('grupo_alojamiento_penalidad');
            const soportaPenalidadManual = Number(capacidad.data?.version) >= 4 &&
                Array.isArray(capacidad.data?.modos) && capacidad.data.modos.includes('grupo_alojamiento_penalidad_manual');
            const soportaWebpayMulticabana = Array.isArray(capacidad.data?.modos) && capacidad.data.modos.includes('webpay_multicabana');
            if (capacidad.error || !soportaBase || requiereGrupo && !soportaGrupo || requierePenalidad && !soportaPenalidad ||
                requierePenalidadManual && !soportaPenalidadManual || requiereWebpayMulticabana && !soportaWebpayMulticabana) {
                throw new Error('Falta instalar el soporte de comprobantes distribuidos en Proyecto H. Las aprobaciones se conservan; no se registró este comprobante.');
            }
        }
        let solicitud = plan.solicitudPendiente;
        let omitidosAlRevalidar = 0;
        const seleccionados = new Set(itemsBase.filter(i => i.seleccionado).map(i => i.id));
        if (!solicitud && !seleccionados.size) throw new Error('Selecciona al menos una reserva, estadía o pago.');
        // La misma preparación vigente sirve para validar el medio elegido y
        // serializar el lote. Los reintentos con medio manual también se verifican.
        const actualizado = !solicitud || mediosElegidos.length
            ? await prepararIncorporacion(result, decisiones, aprobados, cliente, 0, false) : null;
        const actuales = new Map((actualizado?.items || []).map(i => [i.id,i]));
        if (mediosElegidos.some(i => registroMedios(decisiones).get(i.id) !== i.medioPagoManual ||
            JSON.stringify(actuales.get(i.id)?.payload?.datos_origen?.medio_pago_manual_v1) !==
            JSON.stringify(i.payload?.datos_origen?.medio_pago_manual_v1))) {
            delete plan.solicitudPendiente;
            throw Error('La decisión del medio o Proyecto H cambió; vuelve a revisar antes de incorporar.');
        }
        if (!solicitud) {
            const anteriores = new Map(itemsBase.map(i => [i.id,i]));
            const refs = item => JSON.stringify((item?.payload?.estadias || [item?.payload]).map(e => e?.resolucion_manual || null));
            for (const item of itemsBase.filter(i => i.seleccionado)) {
                const nuevo = actuales.get(item.id);
                if (nuevo?.conflictoIdentidad && item.categoria === 'nuevas') throw Object.assign(
                    Error(nuevo.texto + ' · ' + nuevo.motivos[0]), {code:'HLC01',haikuConflictoDatos:true,planActual:actualizado});
                if (nuevo?.conflictoIdentidad || nuevo?.etapaSiguiente && item.pagoLibro) throw Object.assign(
                    Error('La selección incluye una actualización en revisión o un pago con cambios aún sin confirmar. Revisa la selección antes de continuar.'),
                    {code:'HLC01',haikuConflictoDatos:true});
                if (item.pagoLibro && nuevo?.payload && ['pagos','actualizaciones'].includes(nuevo.categoria) &&
                    (JSON.stringify(item.payload) !== JSON.stringify(nuevo.payload) ||
                        JSON.stringify(item.verificacionBloquePago) !== JSON.stringify(nuevo.verificacionBloquePago) ||
                        result.pagoInformeCloudbeds && JSON.stringify(destinosPagoInformeCloudbeds(item)) !==
                            JSON.stringify(destinosPagoInformeCloudbeds(nuevo)))) throw Object.assign(
                    Error('El destino o los datos financieros del pago cambiaron desde la selección. Vuelve a comparar y confirma el destino actualizado.'),
                    {code:'HLC01',haikuConflictoDatos:true});
                if (nuevo?.decisionManualInvalidada) throw Object.assign(
                    Error('Proyecto H cambió; vuelve a revisar la aprobación manual del pago.'), {code:'HLC01',haikuConflictoDatos:true});
                if (item.decisionPagoManual?.tipo === CONFIRMACION_AIRBNB &&
                    JSON.stringify(item.payload?.datos_origen?.confirmacion_airbnb) !== JSON.stringify(nuevo?.payload?.datos_origen?.confirmacion_airbnb))
                    throw Object.assign(Error('La confirmación Airbnb cambió; vuelve a revisar antes de incorporar.'), {code:'HLC01',haikuConflictoDatos:true});
                if (nuevo && refs(item) !== refs(nuevo)) throw Object.assign(
                    Error('La resolución manual cambió desde la preparación. Revisa y vuelve a preparar la incorporación.'),
                    {code:'HLC01',haikuConflictoDatos:true});
                if (nuevo?.payload && item.categoria === 'nuevas' && JSON.stringify(item.payload) !== JSON.stringify(nuevo.payload))
                    throw Object.assign(Error('Cambiaron los datos de esta reserva. Revisa los valores actuales antes de incorporarla.'),
                        {code:'HLC01',haikuConflictoDatos:true,planActual:actualizado});
            }
            for (const item of actualizado.items) {
                const previo = anteriores.get(item.id);
                if (seleccionados.has(item.id) && item.categoria === 'actualizaciones' && JSON.stringify(item.payload) !== JSON.stringify(previo?.payload)) {
                    throw Object.assign(new Error('Proyecto H cambió desde la vista previa. Vuelve a preparar para revisar los valores nuevos antes de confirmar.'),
                        {code:'HLC01',haikuConflictoDatos:true});
                }
                item.seleccionado = seleccionados.has(item.id) && !item.etapaSiguiente && !item.motivos.length && CATEGORIAS_GUARDABLES.includes(item.categoria);
            }
            const vigentes = new Set(actualizado.items.filter(i => i.seleccionado).map(i => i.id));
            omitidosAlRevalidar = [...seleccionados].filter(id => !vigentes.has(id)).length;
            const serializados = serializarIncorporacion(actualizado);
            if (!serializados.length) throw Object.assign(new Error('Los elementos seleccionados cambiaron o ya existen. Vuelve a preparar la incorporación.'),
                {code:'HLC01',haikuConflictoDatos:true,planActual:actualizado});
            const servicios = serializados.filter(item => item.tipo === 'pago_servicios_4c')
                .map(item => ({ operacionId: crearIdOperacion(), item, resultado: null }));
            const items = serializados.filter(item => item.tipo !== 'pago_servicios_4c').map(item =>
                item.datos_origen?.evidencia_transferencia?.version === 2 ? {...item,confirmacion_final:true} : item);
            const detalleContexto = contextoDetalleIncorporacion(serializados,actualizado,
                [...seleccionados].filter(id => !vigentes.has(id)).map(id => ({
                    previo:anteriores.get(id), nuevo:actuales.get(id)
                })));
            solicitud = { operacionId: crearIdOperacion(), items, servicios, omitidosAlRevalidar, detalleContexto,
                seleccionIds:seleccionIds() };
            // Cada pago protegido conserva su propia operación idempotente. El lote
            // guarda los resultados parciales para que un reintento continúe desde
            // el primer pago pendiente sin repetir los ya confirmados.
            plan.solicitudPendiente = solicitud;
        } else omitidosAlRevalidar = solicitud.omitidosAlRevalidar || 0;

        const conflictoDatos = (error, servicio, inciertoPrevio = false) => {
            // Compatibilidad con el writer anterior mientras la migration local
            // aún no se aplica. Sólo el índice confirmado, nunca cualquier 23505.
            const documentoDuplicado = error.code === '23505' &&
                error.message === 'duplicate key value violates unique constraint "huespedes_documento_uidx"';
            const codigo = documentoDuplicado ? 'HLI01' : error.code;
            const mensaje = codigo === 'HLI01' ? 'El documento pertenece a otro huésped; requiere revisión manual. No se guardó el lote' :
                codigo === 'HLI02' ? 'La identidad compartida o su asociación requiere revisión manual. No se guardó el lote' :
                codigo === 'HLI03' ? 'El documento está incompleto o es inválido; requiere revisión manual. No se guardó el lote' :
                String(error.message || error.details || error);
                const cabanaEnConflicto = mensaje.match(/^(?:Tramo \d+: )?la CAB (\d+) (?:ya )?no est[aá] disponible (?:para|entre) /i)?.[1];
                const disponibilidad = codigo === 'P0001' && !!cabanaEnConflicto;
            if (disponibilidad || ['HLC01','HLC02','HLI01','HLI02','HLI03'].includes(codigo) || /Proyecto H cambi[oó]|vuelve a preparar|ya no (?:est[aá]|es|tiene)|no editable|no es inequ[ií]voco|se superpone|otra operación financiera en curso|saldo o las aplicaciones.+cambiaron|cargo o servicio cambió|destino dejó de ser único|identificador fuerte|múltiples pagos confirmados/i.test(mensaje)) {
                // Este intento fue rechazado, pero una respuesta perdida anterior
                // de la misma operación no demuestra ausencia de escrituras.
                if (servicio) servicio.resultadoIncierto = inciertoPrevio;
                if (['HLI01','HLI02','HLI03'].includes(codigo)) {
                    let detalle;
                    try { detalle = JSON.parse(error.details || error.detail || '{}'); } catch (_) { /* legado sin item_id */ }
                    const identidades = solicitud.items.filter(i => i.tipo === 'reserva_actualizar');
                    const enviado = detalle?.item_id ? identidades.find(i => i.item_id === detalle.item_id) :
                        solicitud.items.length === 1 && identidades.length === 1 ? identidades[0] : null;
                    const item = enviado && itemsBase.find(i => i.id === enviado.item_id);
                    if (item) {
                        if (!conflictosIdentidad.has(decisiones)) conflictosIdentidad.set(decisiones,new Map());
                        conflictosIdentidad.get(decisiones).set(item.id, {
                            firma:firmaConflictoIdentidad(item), contexto:JSON.stringify(plan.contextoSeleccion),
                            motivo:codigo === 'HLI01' ? 'Documento de otro huésped: requiere revisión humana. Esta actualización y sus pagos quedan pendientes.' :
                                codigo === 'HLI03' ? 'Documento incompleto o inválido: requiere revisión humana. Esta actualización y sus pagos quedan pendientes.' :
                                'Identidad compartida o asociación incompatible: requiere revisión humana. Esta actualización y sus pagos quedan pendientes.'
                        });
                    }
                }
                // Un conflicto de datos no es un retry de red: el payload y su
                // snapshot ya no son vigentes. El siguiente paso vuelve a la
                // comparación y conserva decisiones humanas compatibles.
                plan.solicitudPendiente = null;
                const afectados = disponibilidad ? solicitud.items.filter(i => (i.estadias || [])
                    .some(e => Number(e.cabana_numero) === Number(cabanaEnConflicto))).map(i => {
                        const item = itemsBase.find(x => x.id === i.item_id);
                        return item?.texto || i.reserva?.titular_nombre;
                    }).filter(Boolean) : [];
                const conflicto = new Error(mensaje + (afectados.length ? ' · Elementos del intento: ' + [...new Set(afectados)].join('; ') : ''));
                conflicto.code = codigo;
                conflicto.haikuConflictoDatos = true;
                throw conflicto;
            }
            throw error;
        };
        try {
            for (const servicio of solicitud.servicios || []) {
                if (servicio.resultado) continue;
                vigente();
                const inciertoPrevio = servicio.resultadoIncierto === true;
                servicio.resultadoIncierto = true;
                const { data, error } = await cliente.rpc(CAPACIDAD_PAGOS_SERVICIO_4C.rpc, {
                    p_operacion_id: servicio.operacionId,
                    p_item: servicio.item
                });
                if (error) conflictoDatos(error, servicio, inciertoPrevio);
                if (resultadoServicio4CConocido(data)) {
                    // Sólo evidencia para el aviso; no evita la revalidación ni
                    // cambia la operación que se conserva para un reintento.
                    servicio.respuestaConfirmada = data;
                    servicio.resultadoIncierto = false;
                }
                vigente();
                if (!resultadoServicio4CConocido(data)) throw new Error('Proyecto H no confirmó el resultado del pago de servicios.');
                servicio.resultado = data;
            }

            let data = { ok: true, reservas_creadas: 0, estadias_agregadas: 0, pagos_creados: 0, actualizaciones: 0, omitidos: 0 };
            if (solicitud.items.length) {
                vigente();
                const argumentos = {
                    p_operacion_id: solicitud.operacionId,
                    p_items: solicitud.items
                };
                const respuesta = solicitud.items.some(item => item.titular_existente_v1)
                    ? await cliente.rpc('haiku_libro_incorporar_titular_rut_v1',argumentos)
                    : await cliente.rpc('haiku_incorporar_libro_v1',argumentos);
                if (respuesta.error) conflictoDatos(respuesta.error);
                vigente();
                data = respuesta.data;
            }
            if (!data?.ok) throw new Error('Proyecto H no confirmó la incorporación.');
            for (const servicio of solicitud.servicios || []) {
                data.pagos_creados = Number(data.pagos_creados || 0) + Number(servicio.resultado?.pagos_creados || 0);
                data.omitidos = Number(data.omitidos || 0) + Number(servicio.resultado?.omitidos || 0);
            }
            solicitud.confirmada = true;
            const ejecucion = { resultado:data, omitidosAlRevalidar, detalle:detalleResultadoIncorporacion(solicitud,data) };
            conservarComprobanteActualizaciones(plan,solicitud,ejecucion);
            return ejecucion;
        } catch (error) {
            throw Object.assign(error, resumenResultadosServicios4C(solicitud.servicios));
        }
    }


    function salidaDeclarada(r) {
        const noches = r.noches_texto_efectivas;
        if (r.tipo_estadia !== "alojamiento" || r.noches_extension_ambigua ||
            !Number.isSafeInteger(noches) || noches < 1 || noches === r.noches) return null;
        const checkin = rangoReserva(r).checkin;
        const salida = new Date(Date.parse(checkin) + noches * 86400000);
        return Number.isFinite(salida.getTime()) ? salida.toISOString().match(/^\d{4}-\d{2}-\d{2}/)?.[0] || null : null;
    }

    function estadiaTitularesEnPeriodo(r, q) {
        const {checkin, checkout} = rangoReserva(r);
        if (!checkin || !checkout || q.cabana && q.cabana !== cabanaNumero(r.cabana)) return false;
        if (q.movimiento === "ingresos") return fechaEnPeriodo(checkin, q);
        const escrita = salidaDeclarada(r);
        if (q.movimiento === "salidas") return fechaEnPeriodo(checkout, q) || fechaEnPeriodo(escrita, q);
        const fin = escrita && escrita > checkout ? escrita : checkout;
        return checkin <= q.hasta && (q.movimiento === "ocupacion" && checkin !== checkout ? fin > q.desde : fin >= q.desde);
    }

    function filaTitular(r, q) {
        const {checkin, checkout} = rangoReserva(r), escrita = salidaDeclarada(r);
        const fullDay = r.tipo_estadia === "fullday" || r.tipo_estadia === "full_day";
        const dia = q.desde === q.hasta ? q.desde : null;
        const salidaEnDuda = escrita && (q.movimiento === "salidas" ||
            dia && dia >= (escrita < checkout ? escrita : checkout));
        const movimiento = fullDay ? "Full Day" : salidaEnDuda ? "Salida por confirmar" :
            dia === checkin ? "Ingresa" : dia === checkout ? "Sale" : dia ? "Continúa" : "";
        return { titular:r.titular || "Titular sin dato", cabana:cabanaNumero(r.cabana), ingreso:checkin, salida:checkout,
            salida_escrita:escrita, movimiento, referencia:r.coordenadas_origen ? source(r.coordenadas_origen) : null,
            fecha_incierta:r.advertencias?.some(a => /geometr[ií]a|formato original/i.test(a)) || false,
            titular_parcial:r.advertencias?.some(a => a.includes("un solo nombre para el titular")) || false };
    }

    function compararTitulares(reservas, sistema, q, dudas, coberturaCompleta) {
        const cruces = asociarEstadiasComparacion(reservas, sistema);
        const incidencias = [], coincidencias = [], usados = new Set();
        const opciones = c => c.sistema ? [c.sistema] : c.candidatosDetalle || [];
        for (const c of cruces) {
            const l = c.libro, libro = filaTitular(l, q);
            const candidatas = opciones(c);
            const s = candidatas.length === 1 && cruces.filter(otro => opciones(otro).some(o => o.id === candidatas[0].id)).length === 1
                ? candidatas[0] : null;
            if (s) {
                const proyecto = filaTitular(s, q);
                const diferencias = [];
                if (!S.mismaPersona(l.titular, s.titular)) {
                    const variante = S.varianteTitular(l.titular, s.titular);
                    diferencias.push(variante ? (identidad(l,s).confirmable ? "Variante de nombre con identidad verificada" : "Variante de nombre por confirmar") : "Titular distinto");
                }
                if (libro.cabana !== proyecto.cabana) diferencias.push("Cabaña distinta");
                if (libro.ingreso !== proyecto.ingreso) diferencias.push("Ingreso distinto");
                if (libro.salida !== proyecto.salida) diferencias.push("Salida distinta");
                if ((libro.movimiento === "Full Day") !== (proyecto.movimiento === "Full Day")) diferencias.push("Tipo de estadía distinto");
                if (!diferencias.length && c.estado === "asociada") {
                    coincidencias.push(libro);
                    usados.add(s.id);
                    continue;
                }
                const mismoInicio = libro.cabana === proyecto.cabana && libro.ingreso === proyecto.ingreso;
                const motivo = mismoInicio && S.mismaPersona(l.titular, s.titular) ? "Coinciden el titular, la cabaña y el ingreso." : c.pregunta;
                incidencias.push({estado:diferencias.join(" · ") || "Identidad o fechas por confirmar", libro, proyecto, motivo});
                usados.add(s.id);
            } else {
                incidencias.push({estado:c.estado === "sin_coincidencia" ? "Solo en el Libro" : "Asociación por confirmar",
                    libro, candidatas:candidatas.map(candidata => filaTitular(candidata, q))});
            }
        }
        for (const s of sistema.filter(x => !usados.has(x.id))) {
            const identidadPendiente = dudas.some(a => Number(a.cabana) === Number(s.cabana) &&
                (a.fechas_ocupadas?.length ? a.fechas_ocupadas : [a.fecha])
                    .some(f => f >= s.fecha_checkin && f <= s.fecha_checkout));
            const anteriorSinHoja = !q.hojaPrevia && s.fecha_checkin < q.desde.slice(0,7) + "-01";
            const posible = !coberturaCompleta || anteriorSinHoja || identidadPendiente || cruces.some(c => opciones(c).some(o => o.id === s.id));
            incidencias.push({estado:posible ? "Por verificar en el Libro" : "Solo en Proyecto H", proyecto:filaTitular(s, q)});
        }
        return {coincidencias, incidencias, cantidad_proyecto:sistema.length};
    }

    async function completarEstadiasMensuales(reservas, libro, leidas, version='actual') {
        const vecinas=S.hojasContiguasParaReservas(reservas,libro.listarHojas()).filter(h=>!leidas.some(d=>d.hoja===h));
        const ids=new Set(reservas.map(r=>r.id).filter(Boolean));
        const datosContexto=[...leidas];
        for(let i=0;i<vecinas.length;i+=8){
            const lote=vecinas.slice(i,i+8);
            let datos;
            try{datos=libro.consultarHojas?await libro.consultarHojas(lote,version):
                await Promise.all(lote.map(h=>libro.consultarHoja(h,version)));}
            catch(_){continue;} // Una hoja sin comprobar conserva el tramo incompleto para revisión.
            if(Array.isArray(datos))datosContexto.push(...datos);
        }
        const anexas=datosContexto.filter(d=>d?.cobertura?.geometria===true&&Array.isArray(d.reservas))
            .flatMap(d=>d.reservas.filter(r=>r.id&&!ids.has(r.id)));
        return S.consolidarEstadiasMensuales([...reservas,...anexas]).filter(r=>ids.has(r.id)||reservas.includes(r)||
            r.tramos_mensuales?.some(t=>ids.has(t.id)));
    }

    async function consultarTitulares(q, libro, estado, cliente) {
        let reservas = [];
        const dudas = [], avisos = [];
        const leidas=[];
        let coberturaCompleta = true;
        if (!q.proyecto && !q.hojaPrevia) avisos.push("Falta la hoja del mes anterior. Las estadías que empezaron allí podrían quedar fuera.");
        const lote = q.hojas.length && libro.consultarHojas ? await libro.consultarHojas(q.hojas) : null;
        for (const [i,hoja] of q.hojas.entries()) {
            const data = lote ? lote[i] : await libro.consultarHoja(hoja);
            if (!data) throw new Error(`No pude leer ${hoja} en el Libro.`);
            leidas.push({...data,hoja});
            if (data.cobertura?.geometria !== true) {
                coberturaCompleta = false;
                avisos.push(`La hoja ${hoja} tiene fechas o cabañas que no pude verificar.`);
            }
            reservas.push(...(data.reservas || []).filter(r => estadiaTitularesEnPeriodo(r, q) &&
                !/cancelad|no[\s_-]*show/.test(S.normalizar(`${r.estado_operativo || ""} ${r.estado_reserva || ""}`)) &&
                !S.separarCampos(r.texto_original || "").some(p => /^(?:reserva\s+)?(?:cancelad[ao]|anulad[ao]|no\s*show)$/.test(S.normalizar(p)))));
            dudas.push(...(data.anotaciones || []).filter(a => a.tipo === "reserva_por_identificar" &&
                (!q.cabana || Number(a.cabana) === q.cabana) && (a.fechas_ocupadas?.length ? a.fechas_ocupadas : [a.fecha])
                    .some(f => fechaEnPeriodo(f, q) || q.movimiento !== "ingresos" && f && fechaEnPeriodo(S.sumarDias(f,1), q))));
        }
        if(libro)reservas=(await completarEstadiasMensuales(reservas,libro,leidas)).filter(r=>estadiaTitularesEnPeriodo(r,q));
        let sistema = [];
        if (q.proyecto || q.comparar) {
            if (typeof root.haikuTienePermiso === "function" && !root.haikuTienePermiso("reservas.ver"))
                throw new Error("Tu cuenta necesita acceso a Reservas para consultar Proyecto H.");
            await sesionComparacion(cliente);
            const estadias = await leerEstadiasSistema(cliente, {...q, focal:true});
            sistema = estadias.filter(s => candidatoElegible(s) && estadiaTitularesEnPeriodo(s,q));
        }
        if (libro && libro.estado().generacion !== estado.generacion)
            throw new Error("El Libro cambió durante la consulta. Vuelve a preguntar.");
        const campoOrden = q.movimiento === "salidas" ? "checkout" : "checkin";
        const ordenar = (a,b) => rangoReserva(a)[campoOrden].localeCompare(rangoReserva(b)[campoOrden]) || a.cabana - b.cabana;
        reservas.sort(ordenar);
        sistema.sort(ordenar);
        const filas = (q.proyecto ? sistema : reservas).map(r => filaTitular(r,q));
        const comparacion = q.comparar
            ? compararTitulares(reservas.map(normalizarReservaComparacion).filter(esReservaValida), sistema, q, dudas, coberturaCompleta)
            : null;
        return {q, archivo:estado?.nombre, generacion:estado?.generacion,
            reservas:q.proyecto ? sistema : reservas, reservas_por_identificar:dudas, advertencias:avisos,
            titularidad:{filas, comparacion}};
    }

    function retirarAvisosReagendas(resultado, comparacion) {
        const avisos = resultado.cancelaciones_con_reserva_activa;
        if (!avisos?.length) return;
        const origenes = filas => new Set(filas.flatMap(f => (f.libro.cancelaciones_contradictorias || []).map(source)));
        const pendientes = origenes(comparacion.filter(f => !f.reagendaConfirmada));
        const confirmadas = origenes(comparacion.filter(f => f.reagendaConfirmada));
        const retirar = new Set(avisos.filter(a => confirmadas.has(source(a.origen)) && !pendientes.has(source(a.origen))).map(a => a.aviso));
        resultado.cancelaciones_revision = resultado.cancelaciones_revision.filter(aviso => !retirar.has(aviso));
    }

    async function consultar(texto, libro = root.HAIKU_LIBRO_RESERVA_V1, cliente = root.haikuSupabase) {
        const origenLibro=libro;
        const titulares = intencionTitulares(texto);
        if (titulares?.proyecto) return consultarTitulares(interpretarTitulares(texto, titulares, []), null, null, cliente);
        if (!libro) throw new Error("Abre Libro de Reserva y carga un XLSX primero.");
        if (libro.crearLectura) libro = await libro.crearLectura();
        await libro.listo();
        const estado = libro.estado(), hojas = libro.listarHojas();
        if (!estado.cargado) throw new Error("Carga primero un XLSX en Libro de Reserva.");
        const q = interpretar(texto, hojas);
        if (q.titulares) return consultarTitulares(q, libro, estado, cliente);
        // Between-book queries never enter the system reconciliation/write flow.
        if (q.versiones) q.comparar = false;
        if (q.listar) return { q, archivo: estado.nombre, hojas, reservas: [], aseos: [], espacios: [], anotaciones: [], cambios: [], comparacion: [] };

        const resultado = {
            q,
            [PROYECCION_FUENTE]:libro.proyectarReservaConsulta,
            generacion: estado.generacion,
            version_libro: estado.version,
            archivo: estado.nombre,
            reservas: [],
            bloqueos: [],
            bloqueos_lectura_segura: true,
            bloqueos_cabanas_revision: [],
            aseos: [],
            espacios: [],
            anotaciones: [],
            reservas_por_identificar: [],
            cambios: [],
            comparacion: [],
            advertencias: [...q.warnings]
        };

        if (q.nombre && !q.desde && libro.buscarHojas && !q.versiones) {
            const partes = q.nombre.match(/\p{L}{3,}/gu) || [];
            const terminos = busquedaTitularSoloLectura(q) ? [...new Set([q.nombre,...partes])] : q.nombre;
            const matches = await libro.buscarHojas(terminos);
            q.hojas = q.hojas.filter(h => matches.hojas.includes(h));
        }

        const versionesAnterior = [], versionesActual = [], hojasCancelaciones = [], hojasReservas = [];
        const pagosLeidos = new Map(), reembolsosLeidos = new Map();
        resultado.bloqueos_lectura_segura = q.hojas.length > 0;
        for (const h of q.hojas) {
            const data = await libro.consultarHoja(h);
            if (q.comparar && !q.solo_pagos) hojasCancelaciones.push(data);
            if (q.solo_cancelaciones && q.comparar) continue;
            hojasReservas.push({...data,hoja:h});
            if (q.por_fecha_pago && q.comparar) registrarFilasPeriodo(data,q,pagosLeidos,reembolsosLeidos);
            resultado.bloqueos_lectura_segura &&= data.cobertura?.geometria===true;
            // Una advertencia localizada no invalida la lectura inversa de otras cabañas.
            // Sin contexto seguro, conservar el bloqueo global de las afirmaciones de ausencia.
            for (const aviso of (data.advertencias||[]).filter(a=>/rojo de disponibilidad|marcador FULL DAY de disponibilidad/.test(a))) {
                const contextos=(data.anotaciones||[]).filter(a=>a.origen?.hoja===h && a.origen?.celda && aviso.startsWith(`${h} · ${a.origen.celda}:`));
                if (!contextos.length || contextos.some(a=>!Number.isInteger(a.cabana)||a.cabana<=0)) resultado.bloqueos_lectura_segura=false;
                else for (const a of contextos) if (!resultado.bloqueos_cabanas_revision.includes(a.cabana)) resultado.bloqueos_cabanas_revision.push(a.cabana);
            }
            resultado.advertencias.push(...(data.advertencias || []));
            // Una fila con identidad dudosa también forma parte de la lectura.
            // Mantenerla visible sin inventar un titular ni declararla faltante.
            resultado.reservas_por_identificar.push(...(data.anotaciones || []).filter(a =>
                a.tipo === 'reserva_por_identificar' &&
                (!q.cabana || Number(a.cabana) === Number(q.cabana)) &&
                (!q.nombre || S.normalizar(a.texto_original).includes(q.nombre)) &&
                (!q.desde || (a.fechas_ocupadas?.length ? a.fechas_ocupadas : [a.fecha])
                    .some(fecha => fecha >= q.desde && fecha <= q.hasta))));
            const reservasHoja = Array.isArray(data.reservas) ? data.reservas : [];
            resultado.bloqueos.push(...(data.bloqueos || []).filter(b =>
                (!q.cabana || b.cabana === Number(q.cabana)) &&
                (!q.nombre || S.normalizar(b.nota).includes(q.nombre)) &&
                (!q.desde || b.fecha_inicio <= q.hasta && b.fecha_fin > q.desde)));
            let seleccionadas = reservasHoja.filter(r => filtrar(r, q));
            if (q.comparar && !seleccionadas.length && reservasHoja.length) {
                seleccionadas = reservasHoja.filter(r => {
                    const rr = normalizarReservaComparacion(r);
                    if (q.cabana && Number(rr.cabana) !== Number(q.cabana)) return false;
                    if (q.nombre && !S.normalizar(rr.titular).includes(q.nombre)) return false;
                    return !q.desde || (rr.fecha_checkin && rr.fecha_checkout && rr.fecha_checkin <= q.hasta && rr.fecha_checkout >= q.desde);
                });
                if (seleccionadas.length) resultado.advertencias.push("Se usó el rango Check-In/Check-Out como respaldo porque la lista de fechas ocupadas no estaba disponible en todas las filas.");
            }
            resultado.reservas.push(...seleccionadas);
            resultado.aseos.push(...(data.aseos || []).filter(a => (!q.cabana || a.cabana === q.cabana) && (!q.desde || a.fecha >= q.desde && a.fecha <= q.hasta)));
            resultado.espacios.push(...(data.espacios || []).filter(a => (!q.cabana || a.cabana === q.cabana) && (!q.desde || a.fecha >= q.desde && a.fecha <= q.hasta)));
            if (q.nombre) resultado.anotaciones.push(...coincidenciasAnotaciones(data.anotaciones || [], q.nombre));
            if (q.versiones) {
                const old = await libro.consultarHoja(h, "anterior");
                versionesAnterior.push(old&&{...old,hoja:h}); versionesActual.push({...data,hoja:h});
            }
        }

        if (hojasCancelaciones.some(data => data.cancelaciones?.length || data.cancelaciones_por_identificar?.length)) {
            try {
                if (!root.HAIKU_LIBRO_CANCELACIONES_V1?.detectarActual)
                    throw new Error('No se pudieron verificar las cancelaciones; requieren revisión manual. Recarga Proyecto H.');
                Object.assign(resultado, await root.HAIKU_LIBRO_CANCELACIONES_V1.detectarActual(hojasCancelaciones, cliente, q));
            } catch (error) {
                resultado.cancelaciones_aviso = error.message;
                resultado.advertencias.push(error.message);
                if (!q.solo_cancelaciones) resultado.cancelaciones_revision = [error.message];
            }
        }
        if (q.solo_cancelaciones && q.comparar) {
            const origenes = new Set((resultado.cancelaciones_con_reserva_activa || []).map(a => source(a.origen)));
            const activas = hojasCancelaciones.flatMap(h => (h.reservas || []).filter(r =>
                r.cancelaciones_contradictorias?.some(c => origenes.has(source(c)))));
            if (activas.length) try {
                const revision = await compararSistema(activas,cliente,{incluirFinanzas:false,incluirServicios:false,focal:true});
                retirarAvisosReagendas(resultado,revision);
            } catch (_) { /* Se conservan los avisos sin comprobación vigente. */ }
            const incompletas = hojasCancelaciones.filter(data => data.cobertura?.geometria !== true).map(data => data.hoja);
            if (incompletas.length) {
                resultado.cancelaciones_aviso = [resultado.cancelaciones_aviso,
                    `Lectura incompleta de ${incompletas.join(', ')}. Puede haber más cancelaciones en el Libro.`].filter(Boolean).join(' ');
            }
            if (libro.estado().generacion !== estado.generacion) throw new Error("El Libro cambió durante la consulta. Vuelve a preguntar.");
            return resultado;
        }

        if (busquedaTitularSoloLectura(q) && resultado.reservas.length) {
            const exactas = resultado.reservas.filter(r => coincideNombreConsulta(r.titular,q.nombre));
            if (exactas.length) resultado.reservas = exactas;
            else resultado.advertencias.push("Encontré una variante del nombre. Comprueba la cabaña y las fechas de la reserva.");
        }

        if (q.por_fecha_pago && q.comparar) {
            const complementarias = hojas.filter(h => {
                const nombre = S.normalizar(h).replace(/\s/g,'');
                return !q.hojas.includes(h) && /^[a-z]{3}\d{2}$/.test(nombre) && S.meses.includes(nombre.slice(0,3));
            });
            const filtro = {...q,desde:null};
            for (let i=0; i<complementarias.length; i+=8) {
                const lote = complementarias.slice(i,i+8);
                const datos = libro.consultarHojas ? await libro.consultarHojas(lote) :
                    await Promise.all(lote.map(h => libro.consultarHoja(h)));
                if (!Array.isArray(datos) || datos.length !== lote.length || datos.some(d => !d || !Array.isArray(d.reservas)))
                    throw new Error('Falta leer una hoja del Libro para completar los pagos del período.');
                for (const data of datos) {
                    registrarFilasPeriodo(data,q,pagosLeidos,reembolsosLeidos);
                    resultado.reservas.push(...data.reservas.filter(r => filtrar(r,filtro) &&
                        [...(r.pagos || []),...(r.pagos_sin_asociacion || [])]
                            .some(p => fechaEnPeriodo(p.fecha_comprobante,q))));
                }
            }
        }

        if(!q.solo_pagos&&!q.por_fecha_pago)resultado.reservas=await completarEstadiasMensuales(resultado.reservas,libro,hojasReservas);
        if (q.versiones) {
            const unir = async (versiones,version) => ({cobertura:{geometria:versiones.length>0&&versiones.every(v=>v?.cobertura?.geometria)},
                reservas:await completarEstadiasMensuales(versiones.flatMap(v=>v?.reservas||[]),libro,versiones.filter(Boolean),version)});
            resultado.cambios = S.compararVersiones(await unir(versionesAnterior,'anterior'), await unir(versionesActual,'actual')).filter(c =>
                (!c.actual && !c.anterior) || (c.actual && filtrar(c.actual, q)) || (c.anterior && filtrar(c.anterior, q)) || c.candidatos?.some(r => filtrar(r, q)));
        }

        if (q.nombre && !q.versiones) {
            for (const h of hojas.filter(h => /reagendar|reembolso/i.test(h))) {
                const data = await libro.consultarHoja(h);
                resultado.anotaciones.push(...coincidenciasAnotaciones(data.anotaciones || [], q.nombre));
            }
        }

        if (q.comparar) {
            resultado.comparacion = await compararSistema(resultado.reservas, cliente, q);
            retirarAvisosReagendas(resultado,resultado.comparacion);
            await acreditarNotasAbiertas(resultado.comparacion,libro);
            if(!q.solo_pagos&&!q.por_fecha_pago){
                const periodo=periodoContinuidadComparacion(q);
                resultado.comparacion.cambiosLibro||=[];
                resultado.comparacion.cambiosLibro.push(...await retirosReservasComparacion(resultado,libro,periodo));
                const historicos=await cambiosHistoricosComparacion(resultado,libro,origenLibro,periodo);
                const clave=x=>x.campo==='servicios'?x.id:[x.campo,x.sistema?.id||x.reserva?.id].join('|');
                const ids=new Set(resultado.comparacion.cambiosLibro.map(clave));
                for(const x of historicos)if(!ids.has(clave(x))){ids.add(clave(x));resultado.comparacion.cambiosLibro.push(x);}
                for(const c of resultado.cancelaciones_confirmadas||[]){
                    const r=c.actual||c.anterior;
                    if(!r||!c.reserva_id)continue;
                    resultado.comparacion.cambiosLibro.push({id:'cancelacion:'+c.reserva_id,campo:'reserva',tipo:'cancelacion',
                        reserva:r,sistema:{reserva_id:c.reserva_id},antes:c.estado_proyecto,despues:'Cancelación registrada en el Libro',
                        accion:'incorporar_cancelacion',cancelacion:c});
                }
            }
            if (q.por_fecha_pago)
                resultado.pagosPeriodo = await resumenPeriodoPagos(resultado.comparacion,q,pagosLeidos,reembolsosLeidos,cliente);
        }
        if (q.comparar && (resultado.bloqueos.length || resultado.bloqueos_lectura_segura)) {
            if (!root.HAIKU_LIBRO_BLOQUEOS_V1) {
                if (resultado.bloqueos.length) throw new Error('No está disponible el visor de bloqueos del Libro. Recarga la página.');
                resultado.advertencias.push('Comparación inversa de bloqueos no disponible. Recarga la página.');
            } else {
                resultado.bloqueos_comparacion = await root.HAIKU_LIBRO_BLOQUEOS_V1.comparar(resultado.bloqueos, cliente, resultado.bloqueos_lectura_segura?{...q,cabanas_revision:resultado.bloqueos_cabanas_revision}:undefined);
            }
        }
        if (q.comparar && q.desde && !resultado.bloqueos_lectura_segura) resultado.advertencias.push('Comparación inversa de bloqueos no realizada: la lectura del Libro tiene cobertura incompleta o advertencias sin cabaña identificable.');
        if (libro.estado().generacion !== estado.generacion) throw new Error("El Libro cambió durante la consulta. Vuelve a preguntar.");
        return resultado;
    }

    function descripcionGrupo(g) {
        const r = g.principal;
        const cab = g.cabanas.length > 1 ? `CAB ${g.cabanas.join(" + ")}` : `CAB ${g.cabanas[0]}`;
        const estadia = r.tipo_estadia === "full_day" ? "Full Day" : `${r.noches} noche${r.noches === 1 ? "" : "s"}`;
        return `${cab} · ${r.titular} · ${r.fecha_checkin} → ${r.fecha_checkout} · ${estadia}`;
    }

    function descripcionGrupoPregunta(g) {
        const r = g.principal;
        const cabanasProyecto = [...new Set(g.items.flatMap(i => [i.sistema, i.reservaActiva, ...(i.candidatosDetalle || [])])
            .filter(Boolean).map(x => Number(x.cabana)).filter(Boolean))].sort((a, b) => a - b);
        const cabanasTexto = xs => `CAB ${xs.join(" + ")}`;
        const cambios = g.items.filter(i => i.estado !== "asociada" && i.candidatosDetalle?.length === 1)
            .map(i => [Number(i.libro.cabana), Number(i.candidatosDetalle[0].cabana)])
            .filter(([libro, proyecto]) => libro && proyecto && libro !== proyecto);
        const cambiosUnicos = [...new Map(cambios.map(x => [x.join("→"), x])).values()];
        const estadia = r.tipo_estadia === "full_day" ? "Full Day" : `${r.noches} noche${r.noches === 1 ? "" : "s"}`;
        return [
            r.titular,
            `Libro: ${cabanasTexto(g.cabanas)}${cabanasProyecto.length ? ` → Proyecto H: ${cabanasTexto(cabanasProyecto)}` : " → Proyecto H: sin candidata asociable"}`,
            ...(cambiosUnicos.length === 1 ? [`Cambio por resolver: Proyecto H CAB ${cambiosUnicos[0][1]} → Libro CAB ${cambiosUnicos[0][0]}`] : []),
            `${r.fecha_checkin} → ${r.fecha_checkout}`,
            estadia
        ].join(" · ");
    }

    function descripcionPago(item, existente = false) {
        const p = item.pago || {};
        const medio = ({
            transferencia: 'Transferencia', debito: 'Tarjeta Débito', credito: 'Tarjeta Crédito',
            tarjeta_debito: 'Tarjeta Débito', tarjeta_credito: 'Tarjeta Crédito',
            webpay_debito: 'WebPay Débito', webpay_credito: 'WebPay Crédito', airbnb_prepaid_card: "Airbnb Prepaid Card", efectivo: 'Efectivo'
        })[p.medio_pago] || String(p.medio_pago || 'Medio sin precisar').replaceAll('_', ' ');
        const identificador = normalizarId(p.codigo_autorizacion) ? `CodAut ${p.codigo_autorizacion}` :
            normalizarId(p.folio) && normalizarId(p.bovtar) ? `Folio ${p.folio} · Autorización ${p.bovtar}` : existente ? null : 'Sin identificador fuerte';
        return [item.reserva.titular, medio, p.tipo_movimiento, money(p.monto), identificador].filter(Boolean).join(' · ');
    }

    function descripcionPagoNuevoSeguro(item) {
        return descripcionPago(item);
    }

    function descripcionPagoExistente(item) {
        const canal = item.resolucionPago?.evidencia === 'recibo_webpay_historico'
            ? ' La glosa confirma WebPay. El registro antiguo conserva el tipo de tarjeta.' : '';
        return `${descripcionPago(item, true)} · CAB ${item.reserva.cabana ?? 'sin dato'} · ` +
            `Fecha comprobante ${item.pago.fecha_comprobante || 'sin dato'} · ${source(item.pago.origen)} · ` +
            'Ya registrado en Proyecto H. No se volverá a incorporar. No requiere aprobación.' + canal;
    }

    function respuestaComparacion(result) {
        if (result.q.solo_cancelaciones) {
            const primera = c => [c.actual.titular, `CAB ${c.actual.cabana}`, c.actual.fecha_checkin, source(c.evidencia.origen)].join(' · ');
            return ['Cancelaciones del Libro ↔ Proyecto H', periodoCancelaciones(result.q),
                result.cancelaciones_aviso,
                ...(result.cancelaciones_confirmadas || []).map(c => `Para preparar · ${primera(c)}`),
                ...(result.cancelaciones_ya_coinciden || []).map(c => `Ya cancelada · ${primera(c)}`),
                ...(result.cancelaciones_revision || []).map(c => `Por verificar · ${c}`),
                sinCancelaciones(result) ? 'No encontré anotaciones de cancelación para este período.' : null
            ].filter(Boolean).join('\n');
        }
        if (result.q.solo_pagos) {
            const pagos = gruposVistaPagos(result.comparacion);
            return ['LIBRO · PAGOS', 'Pagos del Libro ↔ Proyecto H', `${result.q.desde} al ${result.q.hasta}`,
                ...pagos.contadores.map(([nombre, n]) => `${nombre}: ${n}`),
                ...(result.reservas_por_identificar || []).map(descripcionReservaPorIdentificar),
                ...pagos.secciones.flatMap(([titulo, items]) => items.length ? [titulo, ...items.map(x =>
                    `${x.reserva?.titular || 'Titular no determinado'} · ${money(x.pago?.monto)} · ${x.estado}${x.diferencias?.length ? ' · ' + x.diferencias.join('; ') : ''}`)] : []),
                'Sólo lectura. Los pagos ya existentes no se volverán a incorporar.'].join('\n');
        }
        const comp = result.comparacion;
        const meta = comp.meta || {};
        const grupos = comp.grupos || agruparComparacion(comp);
        const faltantes = grupos.filter(g => g.estado === "sin_coincidencia");
        const ambiguas = grupos.filter(g => g.estado === "ambigua");
        const diferencias = grupos.filter(g => g.estado === "asociada" && g.diferencias.length);
        const pagosFaltan = (comp.pagosDetalle || []).filter(x => x.estado === "nuevo_seguro");
        const pagosRevisar = (comp.pagosDetalle || []).filter(x => x.estado === "revisar" || x.estado === "diferente");
        const lines = [
            `COMPARACIÓN LIBRO ↔ PROYECTO H · ${result.q.desde} al ${result.q.hasta}`,
            `Libro: ${meta.libro ?? 0} reservas · Proyecto H: ${meta.proyecto ?? 0} reservas visibles en el intervalo.`,
            `Faltan claramente: ${meta.faltantes ?? 0} · Coinciden: ${meta.asociadas ?? 0} · Requieren asociación manual: ${meta.ambiguas ?? 0}.`,
            `Pagos a incorporar/revisar: ${meta.pagos_faltantes ?? 0} probables faltantes · ${meta.pagos_revisar ?? 0} requieren revisión.`
        ];
        if (result.reservas_por_identificar?.length) {
            lines.push(`\nRESERVAS POR IDENTIFICAR (${result.reservas_por_identificar.length})`,
                ...result.reservas_por_identificar.map(descripcionReservaPorIdentificar));
        }
        if (!meta.libro && meta.libro_detectadas) lines.push(`El lector detectó ${meta.libro_detectadas} filas de reserva, pero ninguna pasó la validación estructural; revisar formato antes de concluir que el Libro está vacío.`);
        if (faltantes.length) {
            lines.push("\nRESERVAS QUE FALTAN");
            faltantes.forEach(g => lines.push(`• ${descripcionGrupo(g)} · confianza ${g.confianza}`));
        } else if (!result.reservas_por_identificar?.length) lines.push("\nNo encontré reservas claramente faltantes con el matching actual.");
        if (pagosFaltan.length) {
            lines.push("\nPAGOS NUEVOS SEGUROS EN ESTA CONSULTA");
            pagosFaltan.forEach(x => lines.push(`• ${descripcionPagoNuevoSeguro(x)}`));
        }
        const pagosExistentes = modeloPresentacionComparacion(result).pagosExistentes;
        if (pagosExistentes.length) {
            lines.push(`\nPAGOS YA REGISTRADOS (${pagosExistentes.length})`);
            pagosExistentes.forEach(x => lines.push(`• ${descripcionPagoExistente(x)}`));
        }
        if (diferencias.length) {
            lines.push("\nRESERVAS CON DIFERENCIAS");
            diferencias.forEach(g => lines.push(`• ${descripcionGrupo(g)}: ${g.diferencias.join("; ")}`));
        }
        if (ambiguas.length) {
            lines.push("\nASOCIACIONES AMBIGUAS");
            ambiguas.forEach(g => lines.push(`• ${descripcionGrupo(g)} · ${g.categoria.replaceAll("_", " ")} · confianza ${g.confianza}. ${g.pregunta}`));
        }
        if (pagosRevisar.length) lines.push(`\n${pagosRevisar.length} movimientos de pago requieren revisión; no los declaro faltantes automáticamente.`);
        lines.push("\nSólo lectura: esta comparación no modificó el Libro ni Proyecto H.");
        return lines.join("\n");
    }

    function encabezadoTitulares(result) {
        const {q, titularidad} = result;
        const c = titularidad.comparacion;
        const intervalo = q.desde === q.hasta ? fechaBreve(q.desde,true) : `${fechaBreve(q.desde,true)} al ${fechaBreve(q.hasta,true)}`;
        const titulo = c ? "Comparación de titulares" :
            ({ingresos:"Ingresos",salidas:"Salidas",ocupacion:"Ocupación"}[q.movimiento] || "Titulares y cabañas");
        const total = titularidad.filas.length;
        return {
            titulo,
            periodo: intervalo + (q.cabana ? ` · CAB ${q.cabana}` : ""),
            resumen: c ? `Libro ${total} · Proyecto H ${c.cantidad_proyecto} · ${c.coincidencias.length} coinciden` :
                `${q.proyecto ? "Proyecto H" : "Libro"} · ${total} ${total === 1 ? "estadía" : "estadías"}`
        };
    }

    function avisoFechasTitular(fila) {
        const detalle = [
            fila.salida_escrita ? `Salida según las noches escritas ${fechaBreve(fila.salida_escrita,true)}` : "",
            fila.fecha_incierta ? "Fechas del bloque por confirmar" : "",
            fila.titular_parcial ? "Nombre incompleto en el Libro" : ""
        ].filter(Boolean);
        if (detalle.length && fila.referencia) detalle.push(fila.referencia);
        return detalle.join(" · ");
    }

    function descripcionFilaTitular(fila) {
        return [fila.cabana ? `CAB ${fila.cabana}` : "Cabaña sin dato",fila.titular,`Ingreso ${fechaBreve(fila.ingreso,true)}`,
            `Salida ${fechaBreve(fila.salida,true)}`,fila.movimiento,avisoFechasTitular(fila)].filter(Boolean).join(" · ");
    }

    function lineasIncidenciaTitular(incidencia) {
        return [
            incidencia.libro && `Libro · ${descripcionFilaTitular(incidencia.libro)}`,
            incidencia.proyecto && `Proyecto H · ${descripcionFilaTitular(incidencia.proyecto)}`,
            ...(incidencia.candidatas || []).map(f => `Posible en Proyecto H · ${descripcionFilaTitular(f)}`),
            incidencia.motivo
        ].filter(Boolean);
    }

    function respuestaTitulares(result) {
        const {titulo,periodo,resumen} = encabezadoTitulares(result);
        const {filas,comparacion} = result.titularidad;
        return [
            titulo, periodo, resumen,
            ...(comparacion ? comparacion.incidencias.flatMap(i => [i.estado,...lineasIncidenciaTitular(i)]) : []),
            ...(comparacion ? comparacion.coincidencias : filas).map(descripcionFilaTitular),
            ...result.reservas_por_identificar.map(descripcionReservaPorIdentificar),
            ...result.advertencias
        ].join("\n");
    }

    function respuesta(result) {
        const q = result.q;
        if (q.titulares) return respuestaTitulares(result);
        if (q.listar) return `Libro ${result.archivo}: ${result.hojas.join(", ")}.`;
        if (q.versiones) return respuestaVersiones(result);
        if (q.comparar) return respuestaComparacion(result);

        const lines = [
            `LIBRO · SÓLO LECTURA · ${result.archivo}`,
            q.desde ? `Consulta: ${q.desde} al ${q.hasta}${q.cabana ? ` · CAB ${q.cabana}` : ""}` : "Búsqueda por titular."
        ];
        if (q.escribir) lines.push("Esta etapa sólo lee y compara. No crearé reservas, pagos ni servicios desde el Libro; primero debemos validar su interpretación.");

        if (q.libres) {
            const libres = result.espacios.filter(x => x.estado === "libre_explicito");
            lines.push(`${libres.length} marcas explícitas de LIBRE:`);
            for (const x of libres) lines.push(`${x.fecha} · CAB ${x.cabana} · ${source(x.origen)}`);
            lines.push("Una celda vacía o marcada FULL DAY no se considera disponibilidad confirmada. Contrasta bloqueos y ocupación de Proyecto H antes de vender.");
        } else {
            const rs = result.reservas.filter(r =>
                (!q.checkedout || r.estado_operativo === "checked_out") &&
                (!q.pendientes || q.cabana || r.pagos_pendientes.length || [...r.pagos, ...r.pagos_sin_asociacion].some(p => p.bove_pendiente || p.manager_pendiente || p.estado_pago !== "registrado_en_libro")) &&
                (!q.alertas || q.cabana || r.notas_importantes.length)
            );
            lines.push(`${rs.length} reservas identificadas. Los datos describen la copia cargada, no una actualización en vivo.`);
            for (const r of rs) {
                lines.push(
                    `\nCAB ${r.cabana} · ${r.titular} · ${source(r.coordenadas_origen)}`,
                    `${r.fecha_checkin} → ${r.fecha_checkout} · ${r.tipo_estadia === "full_day" ? "Full Day" : `${r.noches} noches`}`,
                    `${etiquetas[r.estado_confirmacion] || r.estado_confirmacion}. ${etiquetas[r.estado_operativo]}.`,
                    `Ocupación: ${ocupacionVisible(r)} · Mascotas: ${r.mascotas ?? "sin dato"}.`
                );
                if (r.rut_documento || r.correo || r.telefono) lines.push([r.rut_documento, r.correo, r.telefono].filter(Boolean).join(" · "));
                if (r.operador || r.fecha_ingreso_libro) lines.push(`Ingreso al Libro: ${r.fecha_ingreso_libro || "sin fecha"} · operador ${r.operador || "sin dato"}.`);
                for (const note of r.notas_interpretacion || []) lines.push(`Nota de interpretación: ${note}`);
                for (const note of r.notas_importantes) lines.push(`Nota roja: ${note}`);
                for (const pending of r.pagos_pendientes) lines.push(`Pendiente mencionado: ${pending}`);
                for (const service of r.servicios) lines.push(`Servicio: ${service.concepto} · ${service.texto_original}`);
                lines.push(`Pagos: se revisó el bloque del Check-In ${r.fecha_checkin}.`);
                for (const [items, seguro] of [[r.pagos, true], [r.pagos_sin_asociacion, false]]) {
                    for (const p of items) {
                        lines.push(`${seguro ? "Pago asociado" : "Movimiento del bloque SIN asociación segura al titular"}: ${p.tipo_movimiento} · ${money(p.monto)} · ${p.estado_pago} · ${source(p.origen)}`, p.texto_original);
                        if (p.bove_pendiente || p.manager_pendiente) lines.push(`Trámite administrativo pendiente: ${p.bove_pendiente ? "BOVE " : ""}${p.manager_pendiente ? "Manager" : ""}. No equivale a deuda del cliente.${r.estado_operativo === "checked_out" ? " La reserva figura Checked Out: revisar posible atraso." : ""}`);
                        if (p.tipo_movimiento === "penalidad") lines.push(`Penalidad ${p.penalidad_porcentaje ?? "?"}% · ${money(p.monto_penalidad)}; saldo indicado: ${money(p.saldo_por_pagar)}. No se suma como pago.`);
                    }
                }
                if (!r.pagos.length && !r.pagos_sin_asociacion.length) {
                    lines.push(r.cobertura_pagos ? "El bloque revisado no registra movimientos; no es una certificación de deuda." : "No pude verificar el bloque financiero; no puedo concluir que no tenga abonos.");
                }
                for (const warning of r.advertencias) lines.push(`Revisar: ${warning}`);
            }

            if (q.aseo || q.cabana) {
                lines.push("\nASEO DEL INTERVALO CONSULTADO");
                for (const a of result.aseos) lines.push(`${a.fecha} · CAB ${a.cabana} · ${source(a.origen)}: salida ${a.checkout_por || "no registrada"}; aseo ${a.camarero || "no registrado"}; ${a.hora_inicio || "?"}–${a.hora_fin || "?"}; IN ${a.ingreso || "no registrado"}; revisó ${a.revisado_por || "no registrado"}.`);
                if (!result.aseos.length) lines.push("No encontré un registro de aseo para esas fechas; no inferí quién lo hizo.");
            }
        }

        for (const a of result.reservas_por_identificar || []) lines.push(descripcionReservaPorIdentificar(a));
        for (const a of result.anotaciones.filter(a=>a.tipo!=='reserva_por_identificar')) lines.push(`Coincidencia textual sin asociación automática · ${source(a.origen)}: ${a.texto_original}`);
        lines.push(...[...new Set(result.advertencias || [])]);
        return lines.join("\n");
    }

    const categoriasVersion = { nueva: 'Nuevas', modificada: 'Modificadas', ya_no_aparece: 'Ya no aparecen', sin_cambios: 'Sin cambios', requiere_revision: 'Requieren revisión' };
    const estadoVersion = { nueva: 'Reserva nueva', modificada: 'Cambio detectado', ya_no_aparece: 'Ya no aparece', sin_cambios: 'Sin cambios', requiere_revision: 'Requiere revisión' };
    function tituloVersiones(q) {
        const inicio = q.desde, fin = q.hasta;
        const mes = d => `${nombresMes[Number(d.slice(5, 7)) - 1].replace(/^./, x => x.toUpperCase())} ${d.slice(0, 4)}`;
        return 'CAMBIOS ENTRE LIBROS' + (inicio ? ` · ${mes(inicio)}${fin && fin.slice(0, 7) !== inicio.slice(0, 7) ? ' – ' + mes(fin) : ''}` : ' · Por titular');
    }
    function descripcionVersion(r) {
        return `${(r.cabanas || [r.cabana]).map(c => 'CAB ' + c).join(' + ')} · ${fechaBreve(r.fecha_checkin)} → ${fechaBreve(r.fecha_checkout)}`;
    }
    function detalleVersion(d) {
        if (d.tipo === 'cabana_agregada') return `Se agregó CAB ${d.cabana}`;
        if (d.tipo === 'cabana_eliminada') return `Se quitó CAB ${d.cabana}`;
        if (d.tipo === 'pago_agregado') return `Se agregó pago ${money(d.pago.monto)}`;
        if (d.tipo === 'pago_eliminado') return `Se eliminó pago ${money(d.pago.monto)}`;
        if (d.tipo === 'pago_modificado') {
            const campos = { monto: 'monto', moneda: 'moneda', concepto: 'concepto', tipo_movimiento: 'tipo de movimiento', medio_pago: 'medio de pago',
                codigo_autorizacion: 'CodAut', folio: 'Folio', bovtar: 'Bovtar', bove: 'BOVE', texto_original: 'glosa', estado_pago: 'estado',
                fecha_comprobante: 'fecha del comprobante', bove_pendiente: 'BOVE pendiente', manager_pendiente: 'Manager pendiente',
                saldo_por_pagar: 'saldo pendiente', monto_penalidad: 'penalidad', penalidad_porcentaje: 'porcentaje de penalidad' };
            const cambios = Object.entries(campos).filter(([k]) => d.campos_cambiados ? d.campos_cambiados.includes(k) : S.normalizar(d.anterior[k]) !== S.normalizar(d.actual[k])).map(([k, label]) =>
                k === 'monto' ? `${label}: ${money(d.anterior[k])} → ${money(d.actual[k])}` : `${label}: ${String(d.anterior[k] ?? 'sin dato').replaceAll('_', ' ')} → ${String(d.actual[k] ?? 'sin dato').replaceAll('_', ' ')}`);
            return `${d.confianza === 'alta' ? 'Pago identificado, pero cambió' : 'Pago modificado ·'} ${cambios.join('; ') || 'un dato del pago'}`;
        }
        if (d.detalle) return d.detalle;
        const campos = { fecha_checkin: 'Check-In', fecha_checkout: 'Check-Out', tipo_estadia: 'tipo de estadía', rut_documento: 'documento', correo: 'correo', telefono: 'teléfono', adultos: 'adultos', ninos: 'niños', mascotas: 'mascotas', estado_confirmacion: 'confirmación', estado_operativo: 'estado de la estadía', notas_importantes: 'notas importantes', pagos_pendientes: 'pagos pendientes', servicios: 'servicios', operador: 'operador', fecha_ingreso_libro: 'fecha de ingreso al Libro', notas: 'notas' };
        const valor = v => v === null || v === undefined || v === '' ? 'sin dato' : Array.isArray(v) ? v.map(valor).join('; ') || 'sin dato' :
            typeof v === 'object' ? v.texto_original || v.concepto || 'servicio' : etiquetas[v] || (/^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? fechaBreve(v) : String(v).replaceAll('_', ' '));
        return `Cambió ${campos[d.campo] || d.campo}: ${valor(d.anterior)} → ${valor(d.actual)}`;
    }
    function respuestaVersiones(result) {
        const lines = [tituloVersiones(result.q), Object.entries(categoriasVersion).map(([tipo, label]) => `${label}: ${result.cambios.filter(c => c.tipo === tipo).length}`).join(' · ')];
        for (const c of result.cambios) {
            const r = c.actual || c.anterior;
            lines.push(r ? `${r.titular} · ${descripcionVersion(r)} · ${estadoVersion[c.tipo]}` : c.detalle);
            if (c.detalle && r) lines.push(c.detalle);
            if (c.resumen_pagos) lines.push(c.resumen_pagos);
            for (const d of c.diferencias || []) lines.push(detalleVersion(d), ...[d.verificacion].filter(Boolean));
            for (const p of c.pagos_sin_cambios || []) lines.push(...[p.detalle, p.verificacion, p.nota].filter(Boolean));
        }
        lines.push(...new Set(result.advertencias || []), 'Sólo lectura. “Ya no aparece” no confirma una cancelación.');
        return lines.join('\n');
    }
    function renderizarVersiones(out, result) {
        out.className = 'haiku-asistente-preview haiku-versiones';
        out.replaceChildren(elemento('h3', 'haiku-versiones-titulo', tituloVersiones(result.q)), elemento('p', 'haiku-versiones-aviso', 'Sólo lectura · Libro anterior ↔ Libro actual'));
        const resumen = elemento('div', 'haiku-versiones-totales');
        for (const [tipo, label] of Object.entries(categoriasVersion)) {
            const indicador = elemento('div');
            indicador.append(elemento('strong', '', result.cambios.filter(c => c.tipo === tipo).length), elemento('span', '', label));
            resumen.append(indicador);
        }
        out.append(resumen);
        for (const tipo of ['requiere_revision', 'modificada', 'nueva', 'ya_no_aparece', 'sin_cambios']) {
            const items = result.cambios.filter(c => c.tipo === tipo);
            if (!items.length) continue;
            const seccion = elemento('details', 'haiku-versiones-seccion');
            seccion.open = tipo !== 'sin_cambios' || result.cambios.length <= 8;
            seccion.append(elemento('summary', '', `${categoriasVersion[tipo]} · ${items.length}`));
            for (const c of items) {
                const r = c.actual || c.anterior, tarjeta = elemento('article', `haiku-versiones-tarjeta haiku-versiones--${tipo}`);
                tarjeta.append(elemento('strong', 'haiku-versiones-titular', r.titular), elemento('span', 'haiku-versiones-estado', estadoVersion[tipo]), elemento('p', 'haiku-versiones-meta', descripcionVersion(r)));
                if (c.detalle) tarjeta.append(elemento('p', '', c.detalle));
                if (c.resumen_pagos) tarjeta.append(elemento('p', 'haiku-versiones-resumen-pagos', c.resumen_pagos));
                for (const p of c.pagos_sin_cambios || []) {
                    tarjeta.append(elemento('p', 'haiku-versiones-pago-sin-cambios', p.detalle));
                    if (p.verificacion) tarjeta.append(elemento('p', 'haiku-versiones-nota', p.verificacion));
                    if (p.nota) tarjeta.append(elemento('small', 'haiku-versiones-nota', p.nota));
                }
                const lista = elemento('ul');
                (c.diferencias || []).forEach(d => {
                    const li = elemento('li', '', detalleVersion(d));
                    if (d.verificacion) li.append(elemento('small', 'haiku-versiones-nota', ' · ' + d.verificacion));
                    if (d.campo === 'notas') {
                        const notas = elemento('details');
                        notas.append(elemento('summary', '', 'Ver cambios en las notas'), elemento('p', '', `Anterior: ${d.anterior || 'sin dato'}`), elemento('p', '', `Actual: ${d.actual || 'sin dato'}`));
                        li.append(notas);
                    }
                    lista.append(li);
                });
                if (lista.children.length) tarjeta.append(lista);
                if (c.candidatos?.length) {
                    const candidatos = elemento('details');
                    candidatos.append(elemento('summary', '', 'Ver reservas candidatas'));
                    c.candidatos.forEach(x => candidatos.append(elemento('p', '', `${x.titular} · ${descripcionVersion(x)}`)));
                    tarjeta.append(candidatos);
                }
                const tecnico = elemento('details', 'haiku-versiones-tecnico');
                tecnico.append(elemento('summary', '', 'Detalles técnicos'));
                for (const [label, g] of [['Anterior', c.anterior], ['Actual', c.actual], ...(c.candidatos || []).map(g => ['Candidata', g])]) if (g) {
                    tecnico.append(elemento('p', '', `${label}: ${(g.origenes || []).map(source).join(' · ')}`));
                    for (const fila of g.filas || []) tecnico.append(elemento('p', '', fila.texto_original || ''));
                    for (const p of [...(g.pagos || []), ...(g.pagos_sin_asociacion || [])]) {
                        tecnico.append(elemento('p', '', `${source(p.origen)} · CodAut: ${p.codigo_autorizacion || '—'} · Folio: ${p.folio || '—'} · Bovtar: ${p.bovtar || '—'} · BOVE: ${p.bove || '—'}`));
                        if (p.texto_original) tecnico.append(elemento('p', '', p.texto_original));
                    }
                }
                tarjeta.append(tecnico); seccion.append(tarjeta);
            }
            out.append(seccion);
        }
        for (const c of result.cambios.filter(c => c.tipo === 'no_comparable')) out.append(elemento('p', 'haiku-versiones-aviso', c.detalle));
        if (result.advertencias?.length) {
            const tecnico = elemento('details', 'haiku-versiones-tecnico');
            tecnico.append(elemento('summary', '', 'Detalles técnicos de la lectura'));
            [...new Set(result.advertencias)].forEach(a => tecnico.append(elemento('p', '', a))); out.append(tecnico);
        }
        out.append(elemento('p', 'haiku-versiones-aviso', '“Ya no aparece” no confirma una cancelación. No se modificaron el Libro ni Proyecto H.'));
    }

    const ENTRADA_ESTRUCTURADA = Symbol('entrada-estructurada-libro');
    async function revalidarEntradaEstructurada(result) {
        const contexto = await verificarFuenteConsulta(result);
        const comparacion = await compararSistema(reservasVigentes(result,contexto), root.haikuSupabase, result.q);
        await verificarFuenteConsulta(result);
        result.comparacion = comparacion;
        return result;
    }
    async function prepararPagosInformeCloudbeds({reservas, generacion}, cliente = root.haikuSupabase) {
        const registros = structuredClone([...new Map(reservas.map(r=>[claveReserva(r),r])).values()]);
        if (!registros.length) return {pagos:[],confirmar:async()=>{throw Error('No hay pagos preparados.');}};
        const {data,error}=await cliente.auth.getSession();
        const autor=data?.session?.user?.id;
        if(error || !autor || root.haikuTienePermiso?.('pagos.ver')!==true || root.haikuTienePermiso?.('pagos.registrar')!==true)
            throw Error('Se requiere una sesión con permiso para consultar e incorporar pagos.');
        const normalizadas=registros.map(normalizarReservaComparacion);
        const result={ [ENTRADA_ESTRUCTURADA]:true,reservas:registros,generacion,
            q:{desde:normalizadas.map(r=>r.fecha_checkin).filter(Boolean).sort()[0],
                hasta:normalizadas.map(r=>r.fecha_checkout).filter(Boolean).sort().at(-1),solo_pagos:true}};
        const decisiones=new Map(),aprobados=new Set();
        const plan=await prepararIncorporacion(result,decisiones,aprobados,cliente,0,false);
        const porId=new Map(plan.items.map(i=>[i.id,i]));
        const seguros=new Map();
        const valido=i=>Boolean(i?.payload && i.seleccionado && !i.etapaSiguiente && !i.motivos.length &&
            !i.conflictoIdentidad && (i.permisos||[]).every(p=>root.haikuTienePermiso?.(p)===true));
        const dependencias=(item,visitados=new Set())=>{
            const ids=[];
            for(const id of item.dependeDe||[]){
                if(visitados.has(id))throw Error('Dependencia de reserva ambigua.');
                const dep=porId.get(id);
                if(!dep)throw Error('Falta preparar la reserva destino del pago.');
                if(['asociadas','omitidos'].includes(dep.categoria)&&!dep.payload)continue;
                if(!valido(dep)||!['nuevas','estadias'].includes(dep.categoria)||dep.payload?.estadias?.length>1)
                    throw Error(dep.motivos[0]||'La reserva destino requiere una decisión antes de incorporar el pago.');
                ids.push(id,...dependencias(dep,new Set([...visitados,id])));
            }
            return [...new Set(ids)];
        };
        const pagos=plan.items.filter(i=>i.pagoLibro).map(item=>{
            const p=item.pagoLibro;
            const vista={id:item.id,origen:p.origen,monto:p.monto,fecha:p.fecha_comprobante,medio:medioLibro(p),
                concepto:p.concepto||p.tipo_movimiento,estado:'pendiente',motivo:item.motivos.join(' · ')};
            if(item.pagoYaRegistrado){vista.estado='registrado';vista.motivo='Ya registrado en Proyecto H.';return vista;}
            try{
                if(!plan.escrituraHabilitada||!valido(item)||item.categoria!=='pagos'||item.transferenciaRepartida||
                    item.distribucionManual||p.transaccion_distribuida||item.payload?.datos_origen?.distribucion_manual)
                    throw Error(vista.motivo||'El comprobante requiere completar una decisión o dato antes de incorporarse.');
                const deps=dependencias(item);
                vista.estado='listo';vista.motivo='';
                vista.dependencias=deps.map(id=>({id,texto:porId.get(id).texto}));
                vista.firma=JSON.stringify([firmaSeleccionIncorporacion(item),...deps.map(id=>firmaSeleccionIncorporacion(porId.get(id)))]);
                seguros.set(item.id,{item,deps});
            }catch(e){vista.motivo=e.message;}
            return vista;
        });
        let confirmada=false;
        const confirmar=async ids=>{
            if(confirmada)throw Error('Este lote de pagos ya fue confirmado. Vuelve a consultar el resultado.');
            const elegidos=[...new Set(ids)];
            if(!elegidos.length||elegidos.some(id=>!seguros.has(id)))throw Error('La selección contiene pagos sin preparación segura.');
            const sesion=await cliente.auth.getSession();
            if(sesion.error||sesion.data?.session?.user?.id!==autor||root.haikuTienePermiso?.('pagos.registrar')!==true)
                throw Error('Cambió la sesión o el permiso para incorporar pagos.');
            const seleccion=new Set(elegidos.flatMap(id=>[id,...seguros.get(id).deps]));
            for(const item of plan.items)item.seleccionado=seleccion.has(item.id);
            const ejecucion=await confirmarIncorporacion(result,decisiones,aprobados,plan,cliente);
            if(ejecucion.resultado?.ok!==true)throw Error('No se pudo confirmar el resultado del lote de pagos.');
            confirmada=true;
            return {...ejecucion,ids:elegidos};
        };
        return {pagos,confirmar,pendiente:()=>Boolean(plan.solicitudPendiente&&!plan.solicitudPendiente.confirmada)};
    }

    async function abrirPagosEstructurados(out, {reservas, generacion}) {
        if (!Array.isArray(reservas) || !reservas.length) throw new Error('No hay comprobantes del Libro para revisar.');
        const registros = structuredClone(reservas);
        const normalizadas = registros.map(normalizarReservaComparacion);
        const result = await revalidarEntradaEstructurada({
            [ENTRADA_ESTRUCTURADA]:true, reservas:registros, generacion,
            q:{desde:normalizadas.map(r=>r.fecha_checkin).filter(Boolean).sort()[0],
                hasta:normalizadas.map(r=>r.fecha_checkout).filter(Boolean).sort().at(-1), solo_pagos:true}
        });
        renderizarComparacion(out, result);
        return result;
    }
    async function abrirComparacionEstructurada(out, {reservas, generacion}) {
        if (!Array.isArray(reservas) || !reservas.length) throw new Error('No hay registros actuales para preparar.');
        const registros = structuredClone(reservas);
        const normalizadas = registros.map(normalizarReservaComparacion);
        const result = await revalidarEntradaEstructurada({
            [ENTRADA_ESTRUCTURADA]:true, reservas:registros, generacion,
            q:{desde:normalizadas.map(r=>r.fecha_checkin).filter(Boolean).sort()[0],
                hasta:normalizadas.map(r=>r.fecha_checkout).filter(Boolean).sort().at(-1)}
        });
        renderizarComparacion(out, result);
        return result;
    }
    async function compararAbonosAviso(abonos, generacion, out = null) {
        const verificables = abonos.filter(x => !x.revisar && x.reservas.length);
        const reservas = structuredClone([...new Map(verificables.flatMap(x => x.reservas)
            .map(r => [firmaFuente(r), r])).values()]);
        if (!reservas.length) return [];
        const normalizadas = reservas.map(normalizarReservaComparacion);
        const origenes = new Set(verificables.map(x => source(x.pago.origen)));
        const result = await revalidarEntradaEstructurada({[ENTRADA_ESTRUCTURADA]:true, reservas, generacion,
            q:{desde:normalizadas.map(r => r.fecha_checkin).filter(Boolean).sort()[0],
                hasta:normalizadas.map(r => r.fecha_checkout).filter(Boolean).sort().at(-1), solo_pagos:true, abonosAviso:origenes}});
        if (out) { renderizarComparacion(out, result); return; }
        const comp = result.comparacion;
        const plan = crearPlanIncorporacion(reservas, comp, new Map(), new Set(), null, null, origenes);
        const porId = new Map(plan.items.map(item => [item.id, item]));
        const porOrigen = new Map();
        for (const x of comp.pagosDetalle || []) {
            const origen = source(x.pago.origen);
            if (!origenes.has(origen)) continue;
            if (!porOrigen.has(origen)) porOrigen.set(origen, []);
            porOrigen.get(origen).push(x);
        }
        return abonos.map(abono => {
            if (abono.revisar) return null;
            const candidatos = porOrigen.get(source(abono.pago.origen));
            if (candidatos?.length !== 1) return null;
            const [x] = candidatos;
            const item = porId.get(idMovimientoIncorporacion(x));
            if (x.estado === 'en_sistema') return 'registrado';
            if (item?.categoria === 'pagos' && item.seleccionado && (item.payload?.reserva_ref || item.payload?.argumentos?.p_reserva_id || x.reserva_sistema_id)) {
                return item.payload.reserva_ref ? 'reserva_nueva' : 'asociado';
            }
            return null;
        });
    }

    async function prepararPagoInformeCloudbeds({reservaLibro, origen, destino, comprobanteCloudbeds, generacion, version, autor}, cliente = root.haikuSupabase) {
        const verificarAcceso = async () => {
            const {data, error} = await cliente.auth.getSession();
            if (error || data?.session?.user?.id !== autor || root.haikuTienePermiso?.('pagos.registrar') !== true)
                throw Error('Tu sesión debe tener permiso para registrar pagos. Vuelve a comparar los informes.');
        };
        await verificarAcceso();
        const reserva = structuredClone(reservaLibro);
        const alojamiento = comprobanteCloudbeds && root.HAIKU_CLOUDBEDS_INFORMES_V1?.cotejarPagoAlojamiento(comprobanteCloudbeds,reserva);
        const pago = comprobanteCloudbeds ? alojamiento : reserva.pagos.find(p => source(p.origen) === source(origen));
        if (!pago || source(pago.origen) !== source(origen)) throw Error('No encontré el comprobante asociado a la reserva en el Libro.');
        if (pago.tipo_movimiento === 'alojamiento' && (!alojamiento || pago.fecha_comprobante > fechaCalendarioChile(new Date())))
            throw Error('Comprueba la fecha y el respaldo del pago de alojamiento en los informes.');
        const result = {reservas:[reserva], generacion, version_libro:version,
            pagoInformeCloudbeds:{pago,destino,autor,comprobante:comprobanteCloudbeds},
            q:{desde:reservaLibro.fecha_checkin, hasta:reservaLibro.fecha_checkout,
                solo_pagos:true, focal:true, incluirServicios:!alojamiento, reservaPagoCloudbeds:destino.reservaId,
                pagoAlojamientoCloudbeds:Boolean(alojamiento), abonosAviso:new Set([source(origen)])}};
        const decisiones = new Map(), aprobados = new Set();
        let plan = await prepararIncorporacion(result, decisiones, aprobados, cliente);
        await verificarAcceso();
        const [item] = plan.items;
        if (item.categoria === 'omitidos') return {registrado:true};
        const destinos = destinosPagoInformeCloudbeds(item);
        const confirmar = async () => {
            try {
                await verificarAcceso();
                if (!plan.items[0].seleccionado) {
                    plan = await resolverAprobacionManualPago(result, decisiones, aprobados, plan, item.id,
                        {tipo:'asociacion_pago'}, cliente);
                }
                const ejecucion = await confirmarIncorporacion(result, decisiones, aprobados, plan, cliente);
                const creado = ejecucion.resultado.pagos_creados === 1;
                if (!creado && ejecucion.resultado.omitidos !== 1)
                    throw Error('Proyecto H no confirmó el estado del pago. Vuelve a comparar los informes.');
                return {creado};
            } catch (error) {
                if (plan.solicitudPendiente && !plan.solicitudPendiente.confirmada) error.pagoInformePendiente = true;
                throw error;
            }
        };
        return {destinos, medio:datosPagoIncorporacion(item.pagoLibro).medio, confirmar};
    }

    async function abrirPreparacionComparacion(out,entrada){
        const {reservas,generacion,comparacion,q,traslado}=entrada;
        if(!root.document)throw new Error('La vista de preparación sólo está disponible en el panel.');

        if(!Array.isArray(reservas)||!reservas.length||!Array.isArray(comparacion))throw new Error('No hay diferencias accionables para preparar.');
        const result={ [ENTRADA_ESTRUCTURADA]:true,[PROYECCION_FUENTE]:entrada[PROYECCION_FUENTE],
            reservas:structuredClone(reservas),generacion,q:{...q},comparacion,traslado,
            cancelaciones_confirmadas:entrada.cancelaciones_confirmadas };
        const decisiones=new Map(),aprobados=new Set();
        // El historial indica qué campos conviene preparar, pero Proyecto H es
        // la fuente vigente. Revalidar nuevamente al pulsar el botón evita abrir
        // una propuesta basada en el snapshot que generó el informe.
        const plan=await prepararIncorporacion(result,decisiones,aprobados);
        if(!plan.items.some(item=>item.conflictoIdentidad||traslado&&item.reprogramacion||item.seleccionado&&CATEGORIAS_GUARDABLES.includes(item.categoria)))
            throw Object.assign(new Error('Proyecto H ya no tiene diferencias accionables seguras. Revalida el informe.'),{haikuSinCambiosPreparables:true});
        const volver=async()=>{
            const actualizado=await revalidarEntradaEstructurada(result);
            renderizarComparacion(out,actualizado);
        };
        let incorporar;
        const aprobar=async ids=>{
            const listaIds=Array.isArray(ids)?ids:[ids];
            const vista=capturarVistaAprobaciones(out), desbloquear=bloquearVistaMientrasRevalida(out);
            listaIds.forEach(id=>aprobados.add(id));
            try{
                // Mantener la lista visible mientras se verifica el pago aprobado.
                const nuevo=await prepararIncorporacion(result,decisiones,aprobados);
                if (out.isConnected === false) return;
                renderizarIncorporacion(out,nuevo,volver,aprobar,incorporar);
                restaurarVistaAprobaciones(out,vista);
            }catch(error){listaIds.forEach(id=>aprobados.delete(id));throw error;}
            finally {desbloquear();}
        };
        incorporar=planActual=>confirmarIncorporacion(result,decisiones,aprobados,planActual);
        aprobar.manualPago = async (planActual,id,accion) => {
            const vista=capturarVistaAprobaciones(out), desbloquear=bloquearVistaMientrasRevalida(out);
            try {
                const nuevo = await resolverAprobacionManualPago(result,decisiones,aprobados,planActual,id,accion);
                if (out.isConnected === false || accion.vistaVigente?.() === false) return nuevo;
                continuarVistaManualPago(planActual,nuevo,id,accion);
                renderizarIncorporacion(out,nuevo,volver,aprobar,incorporar);
                restaurarVistaAprobaciones(out,vista);
                return nuevo;
            } finally {desbloquear();}
        };

        aprobar.refrescarTrasPenalidad = async () => {
            if (out.isConnected===false) return;
            const vista=capturarVistaAprobaciones(out), desbloquear=bloquearVistaMientrasRevalida(out);
            try {
                const nuevo=await prepararIncorporacion(result,decisiones,aprobados);
                if(out.isConnected===false) return;
                renderizarIncorporacion(out,nuevo,volver,aprobar,incorporar);
                restaurarVistaAprobaciones(out,vista);
                out.querySelector('.haku-incorporacion-sites-preparacion')?.append(
                    elemento('p','haiku-incorporacion-continuar','✓ Penalidad actualizada desde Proyecto H. No se ha confirmado un pago nuevo.'));
            }catch(e){out.append(elemento('p','haiku-incorporacion-error','No se pudo actualizar la revisión: '+e.message));}
            finally {desbloquear();}
        };
        aprobar.ampliarJacuzzi = async item => {
            if(out.isConnected===false)return;
            const vista=capturarVistaAprobaciones(out),desbloquear=bloquearVistaMientrasRevalida(out);
            let confirmada=false;
            try {
                const aplicada=await ampliarJacuzziDesdeLibro(item);
                if(!aplicada)return;
                confirmada=true;
                limpiarRevisionTrasAmpliarJacuzzi(decisiones,aprobados,item.id);
                const nuevo=await prepararIncorporacion(result,decisiones,aprobados);
                if(out.isConnected===false)return;
                renderizarIncorporacion(out,nuevo,volver,aprobar,incorporar);
                restaurarVistaAprobaciones(out,vista);
                out.querySelector('.haku-incorporacion-sites-preparacion')?.append(
                    elemento('p','haiku-incorporacion-continuar',
                        '✓ Jacuzzi ampliada. El segundo pago sigue sin registrarse: revisa y aprueba su comprobante.'));
            }catch(e) {
                if(!confirmada)throw e;
                out.append(elemento('p','haiku-incorporacion-error',
                    'La Jacuzzi SÍ quedó ampliada, pero no se pudo refrescar la revisión: '+e.message+
                    '. Vuelve a comparar; no repitas la ampliación.'));
            }finally{desbloquear();}
        };
        renderizarIncorporacion(out,plan,volver,aprobar,incorporar);
        return {result,plan};
    }
    function modeloPresentacionComparacion(result) {
        const comp = result.comparacion, meta = comp.meta || {}, grupos = comp.grupos || [];
        const faltantes = grupos.filter(g => g.estado === "sin_coincidencia");
        const ambiguas = grupos.filter(g => g.estado === "ambigua");
        const cambiosCabana = ambiguas.filter(g => g.items.some(i => i.categoria === "posible_cambio_cabana"));
        const diferencias = grupos.filter(g => g.estado === "asociada" && g.diferencias.length);
        const pagosFaltan = (comp.pagosDetalle || []).filter(x => x.estado === "nuevo_seguro");
        const pagosActualizar = (comp.pagosDetalle || []).filter(x => x.actualizacionExistente);
        const pagosRevisar = (comp.pagosDetalle || []).filter(x => !x.actualizacionExistente && (x.estado === "revisar" || x.estado === "diferente"));
        const pagosExistentes = (comp.pagosDetalle || []).filter(x => x.estado === 'en_sistema' && x.sistema?.id && !x.actualizacionExistente);
        const criterioOperativo = comp.criterioServiciosNotas === 'operativo_v2';
        const serviciosRevisar = (comp.serviciosDetalle || []).filter(x => criterioOperativo
            ? ['revisar','diferente'].includes(x.estado) : x.estado !== "en_sistema");
        const serviciosPreparables = criterioOperativo ? (comp.serviciosDetalle || []).filter(x => x.estado === 'faltante') : [];
        const notasPreparables = (comp.notasDetalle || []).filter(x => x.estado === 'faltante');
        const notasRevisar = (comp.notasDetalle || []).filter(x => x.estado === 'revisar');
        const advertenciasInformativas = comp.flatMap(x => (x.libro.advertencias_informativas || [])
            .map(a => `${x.libro.titular} · CAB ${x.libro.cabana}: ${a}`));
        const reservasPorIdentificar = result.reservas_por_identificar || [];
        return { faltantes, ambiguas, cambiosCabana, diferencias, pagosFaltan, pagosRevisar, pagosActualizar, pagosExistentes, reservasPorIdentificar,
            serviciosRevisar, serviciosPreparables, notasPreparables, notasRevisar, advertenciasInformativas,
            contadores: { gruposLibro: meta.libro ?? 0, registrosDetectados: meta.libro_detectadas ?? 0,
                reservasProyecto: meta.proyecto ?? 0, estadiasAsociadas: comp.filter(x => x.estado === "asociada").length,
                estadiasValidas: meta.estadias_libro ?? 0, gruposAsociados: meta.asociadas ?? 0,
                faltantes: faltantes.length, ambiguas: ambiguas.length, reservasPorIdentificar: reservasPorIdentificar.length, casosConDiferencias: meta.con_diferencias ?? 0,
                gruposConDiferencias: diferencias.length, pagosFaltantes: pagosFaltan.length,
                pagosRevisar: pagosRevisar.length,
                ...(criterioOperativo ? {pagosActualizar:pagosActualizar.length} : {}),
                serviciosRevisar: serviciosRevisar.length,
                advertencias: (result.advertencias || []).length, advertenciasInformativas: [...new Set(advertenciasInformativas)].length } };
    }
    if (root.__motorLecturaLibro) return Object.freeze({ consultar, interpretar, modeloPresentacionComparacion });
    let ocupado = false;
    const apiConsultas = Object.freeze({ interpretar, consultar, compararSistema, respuesta, renderizarVersiones, crearPlanIncorporacion, prepararIncorporacion, serializarIncorporacion, confirmarIncorporacion });
    root.HAIKU_LIBRO_CONSULTAS = Object.freeze({...apiConsultas,procesando:()=>ocupado,crearMotorLectura,modeloPresentacionComparacion,revalidarCambiosDetectados,
        abrirComparacionEstructurada, abrirPagosEstructurados, prepararPagosInformeCloudbeds, abrirPreparacionComparacion, abrirPagosRegistrados, compararAbonosAviso, prepararPagoInformeCloudbeds, reanudarComparacionHistorica,
        resolverAprobacionManualPago, catalogoManualPago, verificadorFuenteConsulta,
        separarObservacionesLibro,unirObservacionesLibro,actualizacionReservaLibro,serviciosRetiradosLibro,
        detallarCambioLibro,renderizarCambiosLibro,comprobarCambioServicioLibro,prepararCambioDatosEnLinea});
    if (typeof module !== "undefined") module.exports = root.HAIKU_LIBRO_CONSULTAS;
    if (!root.document || root.document.documentElement?.dataset?.libroInformeReadonly === "1") return;

    const esLibro = texto => /\blibro\b/i.test(texto) || Boolean(intencionTitulares(texto)) || intencionCancelaciones(S.normalizar(texto));

    function mensaje(tipo, texto) {
        const el = document.createElement("div");
        el.className = `haiku-asistente-mensaje haiku-asistente-mensaje--${tipo}`;
        el.dataset.haikuLibroRespuesta = "1";
        el.textContent = texto;
        document.getElementById("haiku-asistente-mensajes")?.append(el);
        return el;
    }

    function elemento(tag, clase, texto) {
        const el = document.createElement(tag);
        if (clase) el.className = clase;
        if (texto !== undefined && texto !== null) el.textContent = String(texto);
        return el;
    }

    function avisoDecisionActualizada() {
        const aviso = elemento("div", "haku-comparacion-sites-decision");
        aviso.setAttribute("role", "status");
        const icono = elemento("img", "haku-comparacion-sites-decision-icono");
        icono.setAttribute("src", "assets/icons/haku-pagos-manual/check-small.svg");
        icono.setAttribute("alt", "");
        icono.setAttribute("aria-hidden", "true");
        icono.setAttribute("width", "18");
        icono.setAttribute("height", "18");
        const texto = elemento("div", "haku-comparacion-sites-decision-texto");
        texto.append(
            elemento("strong", "", "Decisión actualizada."),
            elemento("span", "", " Pulsa Preparar incorporación para actualizar el resumen.")
        );
        aviso.append(icono, texto);
        return aviso;
    }

    function agregarDato(grid, label, valor) {
        const box = elemento("div", "haiku-asistente-preview-dato");
        box.append(elemento("span", "", label), elemento("strong", "", valor));
        grid.append(box);
    }

    function listaTitulares(filas) {
        const contenedor = elemento("div", "haku-titulares__listado");
        if (!filas.length) {
            contenedor.append(elemento("p", "haku-titulares__vacio", "Sin estadías identificadas para este período."));
            return contenedor;
        }
        const columnas = elemento("div", "haku-titulares__columnas");
        columnas.setAttribute("aria-hidden","true");
        for (const etiqueta of ["Titular","Cabaña","Ingreso","Salida"]) columnas.append(elemento("span","",etiqueta));
        const lista = elemento("ul", "haku-titulares__filas");
        for (const f of filas) {
            const fila = elemento("li", "haku-titulares__fila");
            const nombre = elemento("div", "haku-titulares__nombre");
            nombre.append(elemento("strong","",f.titular));
            if (f.movimiento) nombre.append(elemento("span","haku-titulares__movimiento",f.movimiento));
            fila.append(nombre,elemento("span","haku-titulares__cabana",f.cabana ? `CAB ${f.cabana}` : "Sin cabaña"));
            for (const [campo,etiqueta] of [["ingreso","Ingreso"],["salida","Salida"]]) {
                const fecha = elemento("div", `haku-titulares__${campo}`);
                const time = elemento("time","",fechaBreve(f[campo],true));
                time.dateTime = f[campo];
                fecha.append(elemento("span","haku-titulares__etiqueta-fecha",etiqueta),time);
                fila.append(fecha);
            }
            const aviso = avisoFechasTitular(f);
            if (aviso) fila.append(elemento("p","haku-titulares__nota",aviso));
            lista.append(fila);
        }
        contenedor.append(columnas,lista);
        return contenedor;
    }

    function renderizarTitulares(out, result) {
        const {titulo,periodo,resumen} = encabezadoTitulares(result);
        const {filas,comparacion} = result.titularidad;
        out.className = "haiku-asistente-mensaje haiku-asistente-mensaje--asistente haku-libro-consulta haku-titulares-periodo";
        out.dataset.haikuTitularesOrigen = result.q.proyecto ? "proyecto" : "libro";
        const card = elemento("article","haku-titulares");
        const head = elemento("header","haku-titulares__cabecera");
        const meta = elemento("div","haku-titulares__meta");
        meta.append(elemento("span","",periodo),elemento("span","",resumen));
        head.append(elemento("h3","",titulo),meta);
        card.append(head);
        if (comparacion) {
            const casos = elemento("ul","haku-titulares__casos");
            for (const i of comparacion.incidencias) {
                const caso = elemento("li","haku-titulares__caso");
                caso.append(elemento("strong","",i.estado));
                for (const linea of lineasIncidenciaTitular(i)) caso.append(elemento("p","",linea));
                casos.append(caso);
            }
            if (casos.children.length) card.append(casos);
            if (comparacion.coincidencias.length) {
                const coincidencias = elemento("details","haku-titulares__detalle");
                const fechasDudosas = comparacion.coincidencias.filter(f => avisoFechasTitular(f)).length;
                const etiqueta = `Ver coincidencias (${comparacion.coincidencias.length})` +
                    (fechasDudosas ? ` · ${fechasDudosas} con fechas del Libro por revisar` : "");
                coincidencias.append(elemento("summary","",etiqueta),listaTitulares(comparacion.coincidencias));
                card.append(coincidencias);
            } else if (!casos.children.length) card.append(listaTitulares([]));
        } else card.append(listaTitulares(filas));
        if (result.reservas_por_identificar.length) {
            const dudas = elemento("details","haku-titulares__detalle");
            dudas.open = true;
            dudas.append(elemento("summary","",`Titulares por identificar (${result.reservas_por_identificar.length})`));
            for (const a of result.reservas_por_identificar) dudas.append(elemento("p","haku-titulares__nota",descripcionReservaPorIdentificar(a)));
            card.append(dudas);
        }
        for (const aviso of result.advertencias) card.append(elemento("p","haku-titulares__cobertura",aviso));
        out.replaceChildren(card);
    }

    function renderizarConsultaLibro(out, result) {
        const q = result.q;
        if (q.libres) { out.textContent = respuesta(result); return; }
        const rs = (result.reservas || []).filter(r =>
            (!q.checkedout || r.estado_operativo === 'checked_out') &&
            (!q.pendientes || q.cabana || r.pagos_pendientes.length || [...r.pagos, ...r.pagos_sin_asociacion].some(p => p.bove_pendiente || p.manager_pendiente || p.estado_pago !== 'registrado_en_libro')) &&
            (!q.alertas || q.cabana || r.notas_importantes.length));
        const card = elemento('article', 'haku-respuesta-compacta haku-libro-lectura');
        const cabecera = elemento('header', 'haku-respuesta__cabecera');
        const cantidad = q.listar ? result.hojas.length : rs.length;
        const unidad = q.listar ? (cantidad === 1 ? 'hoja' : 'hojas') : (cantidad === 1 ? 'reserva' : 'reservas');
        cabecera.append(elemento('h3', '', q.listar ? 'Hojas del Libro' : 'Reservas del Libro'),
            elemento('span', 'haku-respuesta__contexto', `${cantidad} ${unidad}`));
        card.append(cabecera, elemento('p', 'haku-respuesta__nota', `Copia cargada · ${result.archivo}`));
        out.replaceChildren(card);
        out.className = 'haiku-asistente-mensaje haiku-asistente-mensaje--asistente haku-libro-consulta';
        if (q.listar) {
            const hojas = elemento('ul', 'haku-respuesta__etiquetas');
            result.hojas.forEach(hoja => hojas.append(elemento('li', '', hoja)));
            card.append(hojas);
            return;
        }

        const linea = (parent, text, clase = '') => parent.append(elemento('p', clase, text));
        if (q.desde) {
            const periodo = q.desde === q.hasta ? fechaBreve(q.desde) : `${fechaBreve(q.desde)} → ${fechaBreve(q.hasta)}`;
            linea(card, q.cabana ? `CAB ${q.cabana} · ${periodo}` : periodo, 'haku-respuesta__nota');
        }
        if (!rs.length) linea(card, 'Sin reservas identificadas para esta consulta.', 'haku-respuesta__vacio');
        if (q.escribir) linea(card, 'Consulta de solo lectura. Revisa las diferencias antes de preparar cambios.', 'haku-respuesta__nota');
        for (const r of rs) {
            const details = elemento('details', 'haku-libro-lectura__reserva');
            details.open = rs.length === 1;
            const head = elemento('summary', 'haku-respuesta__fila');
            const principal = elemento('span', 'haku-respuesta__principal');
            principal.append(elemento('strong', '', r.titular),
                elemento('span', 'haku-respuesta__secundario', `${fechaBreve(r.fecha_checkin)} → ${fechaBreve(r.fecha_checkout)}`));
            const estadia = r.tipo_estadia === 'full_day' ? 'Full Day' : `${r.noches} noche${r.noches === 1 ? '' : 's'}`;
            head.append(elemento('span', 'haku-respuesta__cab', `CAB ${r.cabana}`), principal,
                elemento('span', 'haku-respuesta__estado', estadia));
            details.append(head);
            const estados = [r.estado_confirmacion, r.estado_operativo].filter(Boolean).map(e => etiquetas[e] || e);
            if (estados.length) linea(details, [...new Set(estados)].join(' · '), 'haku-respuesta__nota');
            const section = title => { const node = elemento('section', 'haku-libro-consulta-seccion'); node.append(elemento('h4', '', title)); details.append(node); return node; };
            const guest = section('Datos del huésped'), grid = elemento('dl', 'haku-respuesta__datos');
            for (const [label, value] of [['RUT / documento', r.rut_documento], ['Correo', r.correo], ['Teléfono', r.telefono],
                ['Huéspedes', ocupacionVisible(r)], ['Mascotas', r.mascotas]]) {
                const dato = elemento('div', 'haku-respuesta__dato');
                dato.append(elemento('dt', '', label), elemento('dd', '', String(value ?? 'Sin dato')));
                grid.append(dato);
            }
            guest.append(grid);
            const reserva = section('Reserva');
            linea(reserva, `Ingreso al Libro: ${r.fecha_ingreso_libro || 'sin fecha'} · operador ${r.operador || 'sin dato'}.`);
            (r.notas_interpretacion || []).forEach(n => linea(reserva, `Nota de interpretación: ${n}`));
            r.notas_importantes.forEach(n => linea(reserva, `Nota roja: ${n}`));
            r.pagos_pendientes.forEach(n => linea(reserva, `Pendiente mencionado: ${n}`));
            const pagos = section('Pagos');
            linea(pagos, `Se revisó el bloque del Check-In ${r.fecha_checkin}.`);
            for (const [items, seguro] of [[r.pagos, true], [r.pagos_sin_asociacion, false]]) for (const p of items) {
                const movimiento = elemento('div', 'haku-libro-consulta-movimiento');
                linea(movimiento, `${seguro ? 'Pago asociado' : 'Movimiento del bloque SIN asociación segura al titular'}: ${p.tipo_movimiento} · ${money(p.monto)} · ${p.estado_pago} · ${source(p.origen)}`);
                linea(movimiento, p.texto_original);
                if (p.bove_pendiente || p.manager_pendiente) linea(movimiento, `Trámite administrativo pendiente: ${p.bove_pendiente ? 'BOVE ' : ''}${p.manager_pendiente ? 'Manager' : ''}. No equivale a deuda del cliente.${r.estado_operativo === 'checked_out' ? ' La reserva figura Checked Out: revisar posible atraso.' : ''}`);
                if (p.tipo_movimiento === 'penalidad') linea(movimiento, `Penalidad ${p.penalidad_porcentaje ?? '?'}% · ${money(p.monto_penalidad)}; saldo indicado: ${money(p.saldo_por_pagar)}. No se suma como pago.`);
                pagos.append(movimiento);
            }
            if (!r.pagos.length && !r.pagos_sin_asociacion.length) linea(pagos, r.cobertura_pagos ? 'El bloque revisado no registra movimientos; no es una certificación de deuda.' : 'No pude verificar el bloque financiero; no puedo concluir que no tenga abonos.');
            if (r.servicios.length) { const servicios = section('Servicios'); r.servicios.forEach(s => linea(servicios, `Servicio: ${s.concepto} · ${s.texto_original}`)); }
            if (r.advertencias.length) { const avisos = section('Advertencias'); r.advertencias.forEach(w => linea(avisos, `Revisar: ${w}`)); }
            linea(details, `Fuente · ${source(r.coordenadas_origen)}`, 'haku-respuesta__nota');
            card.append(details);
        }
        if (q.aseo || q.cabana) {
            const aseos = elemento('details', 'haku-libro-lectura__aseos');
            aseos.append(elemento('summary', '', 'Aseo del intervalo consultado'));
            for (const a of result.aseos) linea(aseos, `${a.fecha} · CAB ${a.cabana} · ${source(a.origen)}: salida ${a.checkout_por || 'no registrada'}; aseo ${a.camarero || 'no registrado'}; ${a.hora_inicio || '?'}–${a.hora_fin || '?'}; IN ${a.ingreso || 'no registrado'}; revisó ${a.revisado_por || 'no registrado'}.`, 'haku-respuesta__nota');
            if (!result.aseos.length) linea(aseos, 'Sin registros de aseo para estas fechas.', 'haku-respuesta__vacio');
            card.append(aseos);
        }
        mostrarReservasPorIdentificar(card, result.reservas_por_identificar || []);
        for (const a of result.anotaciones.filter(a=>a.tipo!=='reserva_por_identificar')) linea(card, `Coincidencia textual sin asociación automática · ${source(a.origen)}: ${a.texto_original}`, 'haku-respuesta__nota');
        [...new Set(result.advertencias || [])].forEach(w => linea(card, w, 'haku-respuesta__nota'));
    }

    // Sólo divide las descripciones ya calculadas para darles jerarquía visual.
    function filaComparacion(texto, formato) {
        if (!formato) return elemento("li", "", texto);
        const fila = elemento("li", "haku-comparacion-fila");
        const partes = String(texto).split(" · ");
        const titulo = partes.splice(0, formato === "reserva" ? 2 : 1).join(" · ");
        let datos, detalle;
        if (formato === "reserva") {
            const resto = partes.join(" · ").split(" — ");
            datos = resto.shift(); detalle = resto.join(" — ");
        } else if (formato === "servicio") {
            datos = partes.shift(); detalle = partes.join(" · ");
        } else {
            datos = partes.splice(0, 3).join(" · "); detalle = partes.join(" · ");
        }
        fila.append(elemento("strong", "haku-fila-titulo", titulo));
        if (datos) fila.append(elemento("span", "haku-fila-datos", datos));
        if (detalle) fila.append(elemento("span", "haku-fila-detalle", detalle));
        return fila;
    }

    function claseIconoSeccion(titulo) {
        const iconos = {
            "Reservas que faltan": "alerta", "Posibles faltantes / modificaciones": "archivo",
            "Reservas con diferencias": "intercambio", "Pagos nuevos seguros en esta consulta": "pago",
            "Pagos que requieren revisión": "pago", "Pagos · Ya registrados": "pago", "Servicios que requieren revisión": "servicio",
            "Grupos / multicabaña": "grupo", "Detalles técnicos XLSX": "archivo"
        };
        return ` haku-icono--${iconos[titulo.replace(/ \(\d+\)$/, "")] || "archivo"}`;
    }

    function agregarLista(contenedor, titulo, items, { alerta = false, vacio = "Sin elementos.", tono = "", formato = "" } = {}) {
        const bloque = tono
            ? elemento("details", `haiku-comparacion-acordeon haku-franja--${tono}`)
            : elemento("div", `haiku-asistente-preview-lista${alerta ? " haiku-asistente-preview-lista--alerta" : ""}`);
        bloque.append(elemento(tono ? "summary" : "strong", "", titulo));
        if (tono) bloque.className += claseIconoSeccion(titulo);
        const ul = document.createElement("ul");
        if (!items.length) ul.append(elemento("li", "", vacio));
        else items.forEach(item => ul.append(filaComparacion(item, formato)));
        bloque.append(ul);
        contenedor.append(bloque);
        return bloque;
    }

    function agregarDetalles(contenedor, titulo, items, tono = "", formato = "", vacio = "") {
        if (!items.length && !vacio) return;
        const details = document.createElement("details");
        if (tono) details.className = `haiku-comparacion-acordeon haku-franja--${tono}`;
        if (tono) details.className += claseIconoSeccion(titulo);
        const summary = elemento("summary", "", `${titulo} (${items.length})`);
        details.append(summary);
        const ul = document.createElement("ul");
        items.forEach(item => ul.append(filaComparacion(item, formato)));
        if (!items.length && vacio) ul.append(elemento("li", "", vacio));
        details.append(ul);
        contenedor.append(details);
        return details;
    }

    function descripcionReservaPorIdentificar(a) {
        if (a.motivo_identificacion) return `CAB ${a.cabana} · ${a.fecha} · ${source(a.origen)} — ${a.motivo_identificacion}`;
        return `CAB ${a.cabana} · ${a.fecha} · ${source(a.origen)} — Aparecen varios nombres: ${(a.titulares_posibles || []).join(' / ')}. Falta aclarar quién es el titular.${a.analisis_titular?.motivos?.length ? ' ' + a.analisis_titular.motivos.join(' ') : ''}`;
    }
    function mostrarReservasPorIdentificar(out, items) {
        if (!items.length) return;
        agregarLista(out, `Reservas por identificar (${items.length})`, items.map(descripcionReservaPorIdentificar),
            { tono: 'revision', formato: 'reserva' }).open = true;
    }

    // La decoración sólo cambia los encabezados; conserva cada <details>, su contenido y sus listeners.
    function decorarAcordeonesComparacion(contenedor) {
        const visitar = nodo => {
            for (const hijo of Array.from(nodo.children || [])) {
                if (String(hijo.tagName || hijo.tag).toLowerCase() === "details" &&
                    String(hijo.className || "").includes("haiku-comparacion-acordeon")) {
                    const resumen = Array.from(hijo.children || []).find(x => String(x.tagName || x.tag).toLowerCase() === "summary");
                    const match = resumen?.textContent?.match(/^(.*) \((\d+)\)$/);
                    if (match) {
                        resumen.setAttribute("aria-label", `${match[1]} (${match[2]})`);
                        resumen.replaceChildren(
                            elemento("span", "haku-comparacion-fila-titulo", match[1]),
                            elemento("span", "haku-comparacion-fila-cantidad", match[2])
                        );
                    }
                }
                visitar(hijo);
            }
        };
        visitar(contenedor);
    }

    function franjaDiferenciaPago(x, comp) {
        const excedente=x?.destinoFinanciero?.aplicaciones?.find(a=>a.excedente>0&&a.cargo);
        if(excedente){
            const franja=elemento('div','haiku-pago-diferencia-compacta');
            franja.append(elemento('span','',`${x.pago.concepto} → ${excedente.cargo.concepto} · cargo ${excedente.cargo_id}`),
                elemento('small','',`Recibido ${money(x.pago.monto)} · saldo del cargo ${money(excedente.cargo.saldo_cargo)} · diferencia ${money(excedente.excedente)}.`),
                elemento('small','','Revisa y aprueba el importe íntegro con excedente sin aplicar. El comprobante no confirma por sí solo un precio final distinto.'));
            return franja;
        }
        if (!x || !['revisar','diferente'].includes(x.estado) || medioLibro(x.pago)!=='transferencia') return null;
        const p=x.pago, fila=comp?.find(r=>r.libro===x.reserva && r.estado==='asociada');
        if (!fila?.sistema?.reserva_id) return null;
        const candidatos=x.sistema ? [x.sistema] : (comp.snapshot?.pagos || []).filter(s=>
            s.reserva_id===fila.sistema.reserva_id && Number(s.monto)===Number(p.monto) &&
            String(s.moneda || 'CLP').toUpperCase()===String(p.moneda || 'CLP').toUpperCase() && medioSistema(s)==='transferencia');
        if (candidatos.length!==1 || candidatos[0].reserva_id!==fila.sistema.reserva_id) return null;
        const s=candidatos[0], diferencias=[];
        if (p.fecha_comprobante && s.fecha_pago && !mismaFechaCalendario(p.fecha_comprobante,s.fecha_pago)) diferencias.push(`Fecha distinta · Libro ${fechaBreve(p.fecha_comprobante)} · Proyecto H ${fechaBreve(fechaCalendarioChile(s.fecha_pago))}`);
        if (p.monto!=null && s.monto!=null && Number(p.monto)!==Number(s.monto)) diferencias.push(`Monto distinto · Libro ${money(p.monto)} · Proyecto H ${money(s.monto)}`);
        if (p.moneda && s.moneda && p.moneda!==s.moneda) diferencias.push(`Moneda distinta · Libro ${p.moneda} · Proyecto H ${s.moneda}`);
        if (medioSistema(s) && medioSistema(s)!==medioLibro(p)) diferencias.push(`Medio distinto · Libro transferencia · Proyecto H ${medioSistema(s).replaceAll('_',' ')}`);
        if (!diferencias.length) return null;
        const franja=elemento('div','haiku-pago-diferencia-compacta');
        franja.append(elemento('span','',`⚠ ${diferencias.join(' · ')}`));
        franja.append(elemento('small','',diferencias.length===1 && diferencias[0].startsWith('Fecha') ?
            'Misma reserva, monto y medio. Revisar.' : 'Revisar diferencias antes de aprobar.'));
        return franja;
    }

    function identidadInspectorMovimiento(movimiento, comparacion) {
        if (!movimiento || !comparacion) return null;
        const resultado = Array.from(comparacion).find(item => item.libro === movimiento.reserva);
        const estadia = resultado?.estado === 'asociada' ? resultado.sistema : null;
        const candidatos = [
            estadia?.reserva_id,
            movimiento.reserva_sistema_id,
            ['en_sistema','diferente'].includes(movimiento.estado) ? movimiento.sistema?.reserva_id : null,
            movimiento.resolucionPago?.estado === ESTADOS_RESOLUCION_PAGO.EXISTENTE_SEGURO
                ? movimiento.resolucionPago.pagoSistema?.reserva_id : null
        ].filter(valor => valor !== null && valor !== undefined && String(valor).trim() !== '')
            .map(String);
        if (!candidatos.length || candidatos.some(id => !UUID_INSPECTOR_RESERVA.test(id))) return null;
        const ids = [...new Set(candidatos)];
        if (ids.length !== 1) return null;
        const identidad = { reservaId: ids[0], seleccion: null };
        if (estadia?.reserva_id === identidad.reservaId &&
            UUID_INSPECTOR_RESERVA.test(String(estadia.id || '')) &&
            /^\d{1,2}$/.test(String(estadia.cabana || ''))) {
            identidad.seleccion = { estadiaId:String(estadia.id), numeroCabana:String(estadia.cabana) };
        }
        return identidad;
    }

    function identidadInspectorItem(item, comparacion) {
        if (!item?.pagoLibro) return null;
        if (item.transferenciaRepartida) {
            const parte = item.transferenciaRepartida.partes[0];
            return identidadInspectorMovimiento(comparacion?.pagosDetalle?.find(x => x.pago === parte), comparacion);
        }
        const componentes = item.distribucionManual?.componentes || [];
        const componentesItem = componentes.filter(componente => componente.item_id === item.id);
        if (componentesItem.length === 1) {
            const componente = componentesItem[0];
            const reservaId = String(componente.reserva_id || '');
            if (!UUID_INSPECTOR_RESERVA.test(reservaId)) return null;
            const estadiaId = String(componente.estadia_id || '');
            const numeroCabana = String(componente.cabana || '');
            return {
                reservaId,
                seleccion: UUID_INSPECTOR_RESERVA.test(estadiaId) && /^\d{1,2}$/.test(numeroCabana)
                    ? { estadiaId, numeroCabana } : null
            };
        }

        const movimiento = comparacion?.pagosDetalle?.find(x => x.pago === item.pagoLibro);
        const desdeMovimiento = identidadInspectorMovimiento(movimiento, comparacion);
        const directos = [item.payload?.argumentos?.p_reserva_id, item.payload?.reserva_id]
            .filter(valor => valor !== null && valor !== undefined && String(valor).trim() !== '')
            .map(String);
        if (directos.some(id => !UUID_INSPECTOR_RESERVA.test(id))) return null;
        const ids = [...new Set([
            ...(desdeMovimiento ? [desdeMovimiento.reservaId] : []),
            ...directos
        ])];
        if (ids.length !== 1) return null;
        return { reservaId:ids[0], seleccion:desdeMovimiento?.seleccion || null };
    }

    async function abrirReservaPago(identidad, disparador, estadoAccion) {
        if (!identidad || !UUID_INSPECTOR_RESERVA.test(String(identidad.reservaId || ''))) return false;
        const inspector = root.HAIKU_INSPECTOR_V1 || root.HAIKU_PANELES_V1;
        try {
            let resultado;
            if (typeof inspector?.abrirReserva === 'function') {
                resultado = await inspector.abrirReserva(identidad.reservaId, disparador, identidad.seleccion);
            } else if (typeof inspector?.abrirInspector === 'function') {
                resultado = await inspector.abrirInspector({
                    tipo:'reserva', entidadId:identidad.reservaId, seleccion:identidad.seleccion
                }, { origen:disparador });
            } else {
                throw new Error('El Inspector de reservas todavía no está disponible.');
            }
            if (resultado === false) throw new Error('No se pudo verificar la reserva seleccionada.');
            if (estadoAccion) estadoAccion.textContent = '';
            return true;
        } catch (error) {
            if (estadoAccion) {
                estadoAccion.textContent = error?.message || 'No se pudo abrir la reserva verificada.';
                estadoAccion.dataset.error = 'true';
            }
            return false;
        }
    }

    function accionInspectorReserva(identidad) {
        const bloque = elemento('div', 'haiku-pago-reserva-acciones');
        if (!identidad) {
            bloque.append(elemento('p', 'haiku-pago-reserva-no-verificada',
                'No se pudo verificar una reserva única para este movimiento.'));
            return bloque;
        }
        const boton = elemento('button', 'haiku-pago-ver-reserva', 'Ver reserva');
        const estadoAccion = elemento('span', 'haiku-pago-reserva-estado', '');
        boton.type = 'button';
        boton.dataset.haikuReservaId = identidad.reservaId;
        boton.addEventListener('click', evento => {
            evento?.preventDefault?.();
            evento?.stopPropagation?.();
            abrirReservaPago(identidad, boton, estadoAccion);
        });
        estadoAccion.setAttribute('role', 'status');
        estadoAccion.setAttribute('aria-live', 'polite');
        bloque.append(boton, estadoAccion);
        return bloque;
    }

    function gruposVistaPagos(comp, origenesAbonosAviso, periodo) {
        const leidos = (comp.pagosDetalle || []).filter(x => !origenesAbonosAviso || origenesAbonosAviso.has(source(x.pago.origen)));
        const todos = [...leidos,...(periodo?.sinEstadia || [])];
        const items = periodo ? todos.filter(x => x.pago.fecha_comprobante) : todos;
        const existentes = items.filter(x => x.estado === 'en_sistema' && x.sistema?.id);
        const nuevos = items.filter(x => x.estado === 'nuevo_seguro');
        const diferentes = items.filter(x => x.estado === 'diferente');
        const sin = items.filter(x => x.estado === 'sin_estadia' || x.estado === 'revisar' &&
            (x.reserva?.pagos_sin_asociacion?.includes(x.pago) || comp.some(r => r.libro === x.reserva && r.estado !== 'asociada')));
        const revisar = items.filter(x => x.estado === 'revisar' && !sin.includes(x));
        const sinFecha = periodo ? todos.filter(x => !x.pago.fecha_comprobante) : [];
        return {
            contadores: [['Movimientos del Libro', items.length], ['Ya existen', existentes.length], ['Nuevos seguros', nuevos.length],
                ['Requieren revisión', revisar.length + sin.length], ['Con diferencias', diferentes.length], ['Sin asociación segura', sin.length]],
            secciones: [['Pagos nuevos seguros', nuevos], ['Pagos que requieren revisión', revisar], ['Con diferencias', diferentes],
                ['Sin asociación segura', sin], ['Ya existe en Proyecto H', existentes],
                ['Ventas sin reserva', items.filter(x => x.estado === 'venta_sin_reserva')],
                ['Sin fecha del comprobante', sinFecha], ['Comprobantes de otras fechas', comp.pagosFueraPeriodo || []],
                ['Solo en Proyecto H', periodo?.soloProyecto || []]]
        };
    }

    function renderizarSoloPagos(out, result) {
        const periodo = result.pagosPeriodo;
        const modelo = gruposVistaPagos(result.comparacion, result.q.abonosAviso, periodo);
        out.className = 'haiku-asistente-preview haku-comparacion-compacta haku-pagos-compactos';
        out.replaceChildren();
        const header = elemento('div', 'haiku-asistente-preview-cabecera');
        const titulo = elemento('div');
        titulo.append(elemento('span', '', 'LIBRO · PAGOS'), elemento('strong', '', 'Pagos del Libro ↔ Proyecto H'));
        header.append(titulo, elemento('span', 'haiku-asistente-confianza haiku-asistente-confianza--alta', 'Sólo lectura')); out.append(header);
        const fecha = result.q.desde;
        out.append(elemento('p', 'haiku-asistente-preview-resumen haku-pagos-periodo', fecha ? `${nombresMes[Number(fecha.slice(5,7))-1]} ${fecha.slice(0,4)} · ${fecha} al ${result.q.hasta}` : 'Periodo de la consulta'));
        const grid = elemento('div', 'haiku-asistente-preview-grid haku-pagos-metricas');
        modelo.contadores.forEach(([nombre, n]) => agregarDato(grid, nombre, String(n)));
        out.append(grid, elemento('p', 'haku-pagos-nota', periodo
            ? 'Período según la fecha del comprobante, incluidos pagos anotados en otras hojas.'
            : 'Sin asociación segura es un subconjunto de los movimientos que requieren revisión.'));
        if (periodo?.pagosSinAplicar === null || periodo?.pagosSinAplicar > 0)
            out.append(elemento('p','haku-pagos-nota', periodo.pagosSinAplicar === null
                ? 'No se pudo comprobar cuánto se aplicó a cargos.'
                : `Pagos ya registrados con importe sin aplicar a cargos · ${periodo.pagosSinAplicar}`));
        const aspectoSeccion = {
            'Pagos nuevos seguros': ['normal', 'pago'],
            'Pagos que requieren revisión': ['revision', 'pago'],
            'Con diferencias': ['faltante', 'intercambio'],
            'Sin asociación segura': ['revision', 'alerta'],
            'Ya existe en Proyecto H': ['normal', 'pago']
        };
        for (const [titulo, items] of modelo.secciones) {
            if (!items.length) continue;
            const [tono, icono] = aspectoSeccion[titulo] || ['neutro', 'archivo'];
            const section = elemento('details', `haiku-comparacion-acordeon haku-pagos-seccion haku-franja--${tono} haku-icono--${icono}`);
            section.append(elemento('summary', '', `${titulo} (${items.length})`));
            for (const x of items) {
                const p=x.pago || {}, r=x.reserva || {};
                const fila=elemento('details', `haku-pago-fila haku-pago-fila--${x.estado || 'revision'}`);
                const resumen=elemento('summary', 'haku-pago-fila-resumen');
                const principal=elemento('span', 'haku-pago-fila-principal');
                const medio = (p.medio_pago === 'airbnb_prepaid_card' ? 'Airbnb Prepaid Card' : p.medio_pago?.replaceAll('_',' ')) || 'Medio sin dato';
                const datosFila = [r.cabana ? 'CAB '+r.cabana : null, money(p.monto), medio,
                    p.fecha_comprobante ? fechaBreve(p.fecha_comprobante,true) : null].filter(Boolean);
                principal.append(
                    elemento('strong', 'haku-pago-fila-titular', r.titular || p.concepto || 'Titular no determinado'),
                    elemento('span', 'haku-pago-fila-datos', datosFila.join(' · '))
                );
                const estado=x.estado==='en_sistema' && x.sistema?.id ? 'Ya existe / omitido' :
                    x.estado==='nuevo_seguro' ? 'Nuevo seguro' : x.estado==='diferente' ? 'Con diferencias' :
                    x.estado==='venta_sin_reserva' ? 'Venta sin reserva' : x.estado==='solo_proyecto' ? 'Confirmado' : 'Requiere revisión';
                resumen.append(principal, elemento('span','haiku-versiones-estado haku-pago-fila-estado', estado));
                fila.append(resumen);
                const detalle=elemento('div', 'haku-pago-fila-detalle');
                const datos=elemento('div', 'haiku-asistente-preview-grid haku-pago-detalle-grid');
                for (const [etiqueta, valor] of [['Monto',money(p.monto)], ['Medio',(p.medio_pago === 'airbnb_prepaid_card' ? 'Airbnb Prepaid Card' : p.medio_pago?.replaceAll('_',' '))], ['Check-in',r.fecha_checkin],
                    [p.webpay_por_confirmar ? 'Fecha de abono (Libro)' : 'Fecha comprobante',p.fecha_comprobante], ['Fecha del bloque',p.fecha_bloque], ['Concepto / tipo',p.concepto || p.tipo_movimiento],
                    ['Folio',p.folio], ['Autorización',p.bovtar], ['CodAut',p.codigo_autorizacion], ['Origen XLSX',origenesComprobante(p).join(' · ')]]) {
                    if (valor !== null && valor !== undefined && valor !== '') agregarDato(datos, etiqueta, String(valor));
                }
                const importe = periodo?.importesAplicados?.[x.sistema?.id];
                if (importe) {
                    agregarDato(datos,'Aplicado a cargos',money(importe.aplicado));
                    agregarDato(datos,'Sin aplicar a cargos',money(importe.sinAplicar));
                }
                detalle.append(datos);
                for (const parte of p.aplicaciones_libro || [])
                    detalle.append(elemento('p','haiku-versiones-meta', [parte.concepto,money(parte.monto)].filter(Boolean).join(' · ')));
                const franja=franjaDiferenciaPago(x,result.comparacion);
                if (franja) detalle.append(franja);
                for (const d of x.diferencias || []) if (!franja || !/^(monto\/moneda|medio de pago|fecha de pago) diferente$/.test(d)) detalle.append(elemento('p','haiku-versiones-meta',d));
                if (!franja && x.estado==='diferente' && x.sistema) detalle.append(elemento('p','haiku-versiones-meta',
                    `Proyecto H: ${money(x.sistema.monto)} · ${(x.sistema.medio_pago === 'airbnb_prepaid_card' ? 'Airbnb Prepaid Card' : x.sistema.medio_pago) || 'Medio sin dato'} · ${x.sistema.fecha_pago || 'Fecha sin dato'}`));
                if (x.estado==='en_sistema' && x.sistema?.id) detalle.append(elemento('p','haiku-versiones-aviso','No se volverá a incorporar. No requiere aprobación.'));
                const motivoLectura = x.estado === 'revisar' && p.clasificacion_financiera === 'dudoso'
                    ? root.HAIKU_LIBRO_LENGUAJE_NATURAL_V1?.motivoRevisionPago?.(p) : null;
                for (const motivo of new Set([...(x.motivos || []),...(x.resolucionPago?.motivos || []),
                    ...(x.estado !== 'en_sistema' ? p.advertencias || [] : []), motivoLectura].filter(Boolean)))
                    detalle.append(elemento('p','haiku-versiones-meta',motivo));
                if (titulo==='Sin asociación segura' && x.estado!=='sin_estadia')
                    detalle.append(elemento('p','haiku-versiones-aviso','Requiere resolver su asociación antes de incorporar.'));
                if (!['venta_sin_reserva','sin_estadia'].includes(x.estado))
                    detalle.append(accionInspectorReserva(identidadInspectorMovimiento(x, result.comparacion)));
                fila.append(detalle);
                section.append(fila);
            }
            out.append(section);
        }
        if (periodo?.reembolsos.length) {
            const section = elemento('details','haiku-comparacion-acordeon haku-pagos-seccion haku-franja--revision');
            section.append(elemento('summary','','Reembolsos anotados ('+periodo.reembolsos.length+')'));
            for (const nota of periodo.reembolsos) {
                const datos = [nota.cabana ? 'CAB '+nota.cabana : null, money(nota.monto_referencial),
                    nota.fecha_comprobante ? fechaBreve(nota.fecha_comprobante,true) : 'Sin fecha de reembolso',source(nota.origen)];
                section.append(elemento('p','haiku-versiones-meta',datos.filter(Boolean).join(' · ')));
            }
            out.append(section);
        }
        out.append(elemento('p', 'haku-pagos-nota haku-pagos-nota--final', 'Preparar incorporación abre el flujo seguro existente. Allí se muestran también las dependencias de reservas necesarias para los pagos.'));
    }

    function periodoCancelaciones({desde,hasta}) {
        return `Ingresos del ${fechaBreve(desde,true)} al ${fechaBreve(hasta,true)}`;
    }

    function sinCancelaciones(result) {
        return !result.cancelaciones_aviso && !result.cancelaciones_confirmadas?.length &&
            !result.cancelaciones_ya_coinciden?.length && !result.cancelaciones_revision?.length;
    }

    function renderizarCancelaciones(out, result) {
        out.className = 'haiku-asistente-preview haku-comparacion-compacta haku-comparacion-sites';
        out.replaceChildren();
        const cabecera = elemento('header', 'haku-comparacion-sites-cabecera');
        const titulo = elemento('div');
        titulo.append(elemento('strong', 'haku-comparacion-sites-titulo', 'Cancelaciones del Libro ↔ Proyecto H'),
            elemento('span', 'haku-comparacion-sites-periodo', periodoCancelaciones(result.q)));
        cabecera.append(titulo);
        const seccion = elemento('section', 'haku-comparacion-sites-seccion');
        const api = root.HAIKU_LIBRO_CANCELACIONES_V1;
        if (result.cancelaciones_aviso) seccion.append(elemento('p','haiku-versiones-aviso',result.cancelaciones_aviso));
        if (sinCancelaciones(result)) seccion.append(elemento('p','haiku-versiones-meta','No encontré anotaciones de cancelación para este período.'));
        api?.adjuntar(seccion,result,result.generacion);
        api?.adjuntarResueltas(seccion,result);
        api?.adjuntarRevision(seccion,result);
        const pie = elemento('footer','haku-comparacion-sites-pie');
        const estado = elemento('span');
        estado.setAttribute('role','status');
        const revalidar = elemento('button','libro-reserva-boton secundario','Revalidar cancelaciones');
        revalidar.type = 'button';
        revalidar.addEventListener('click', async () => {
            if (revalidar.disabled) return;
            revalidar.disabled = true;
            estado.textContent = 'Comprobando cancelaciones…';
            try { renderizarCancelaciones(out,await consultar(result.q.texto)); }
            catch (error) { estado.textContent = error.message; }
            finally { revalidar.disabled = false; }
        });
        pie.append(estado,revalidar);
        out.append(cabecera,seccion,pie);
    }

    async function comprobarCambioServicioLibro(caso,{libro=root.HAIKU_LIBRO_RESERVA_V1,cliente=root.haikuSupabase,
        permiso=p=>root.haikuTienePermiso?.(p)===true,
        finanzas=(s,c)=>root.HAIKU_ASISTENTE_SERVICIOS_CORTESIA_V1?.cargarFinanzas(s,{cliente:c,completo:true})}={}){
        const requerido=caso.accion==='reprogramar_servicio'?'servicios.editar':'servicios.cancelar';
        if(!permiso(requerido))throw Error('No tienes el permiso '+requerido+'.');
        const lectura=await libro.crearLectura(),estado=lectura.estado(),r=caso.reserva;
        const hoja=r.hoja||r.coordenadas_origen?.hoja;
        const data=await lectura.consultarHoja(hoja,'actual','semantica');
        if(data?.cobertura?.geometria!==true)throw Error('La lectura del Libro es incompleta. Se conserva el pendiente.');
        const candidatas=(data.reservas||[]).filter(x=>identidad(r,x).confirmable&&mismasFechas(r,x)&&Number(r.cabana)===Number(x.cabana));
        if(candidatas.length!==1||firmaFuente(candidatas[0].servicios||[])!==firmaFuente(r.servicios||[]))
            throw Error('La reserva o sus servicios cambiaron en el Libro. Vuelve a revisar la propuesta.');
        const comp=await compararSistema(candidatas,cliente,{desde:r.fecha_checkin,hasta:r.fecha_checkout,incluirFinanzas:false,incluirServicios:true});
        const actual=comp.cambiosLibro?.find(x=>x.id===caso.id);
        if(comp[0]?.estado!=='asociada'||comp[0].sistema.id!==caso.sistema.estadia_id||!actual||
            firmaFuente([actual.tipo,actual.antes,actual.despues,actual.sistema.actualizado_en])!==
            firmaFuente([caso.tipo,caso.antes,caso.despues,caso.sistema.actualizado_en]))
            throw Error('Proyecto H cambió o la asociación ya no es inequívoca. Vuelve a revisar.');
        if(caso.accion==='reprogramar_servicio'){
            const f=await finanzas(actual.sistema,cliente);
            if(!f||!Array.isArray(f.aplicaciones)||!Array.isArray(f.ajustes)||!Array.isArray(f.estados))
                throw Error('No pude comprobar las finanzas del servicio. Revisa en Servicios antes de actuar.');
            if(f.aplicaciones.length||f.ajustes.length||f.estados.some(x=>Number(x.aplicado_neto)>0))
                throw Error('El servicio tiene pagos o ajustes históricos. Requiere revisión manual en Servicios antes de reprogramarlo.');
        }
        if(libro.estado().generacion!==estado.generacion||libro.estado().version!==estado.version)
            throw Error('Llegó otra versión del Libro. Vuelve a revisar antes de guardar.');
        return {caso:actual,estadia:comp[0].sistema,generacion:estado.generacion};
    }
    async function prepararCambioServicioLibro(caso,{cliente=root.haikuSupabase,paraLote=false}={}){
        const comprobar=()=>comprobarCambioServicioLibro(caso,{cliente});
        const e=paraLote?null:(await comprobar()).estadia,s=caso.sistema,r=caso.reserva;
        if(caso.accion==='revisar_cancelacion_servicio'){
            const api=root.HAIKU_ASISTENTE_SERVICIOS_CANCELACION_V1;
            if(!api?.preparar)throw Error('La cancelación de servicios no está disponible.');
            const propuesta=await api.preparar({accion:'CANCELAR_SERVICIO_EXISTENTE',intencion:'CANCELAR_SERVICIO_EXISTENTE',
                cabana:Number(r.cabana),fecha:s.fecha_servicio,hora:String(s.hora_inicio||'').slice(0,5),
                codigos_servicio:[s.catalogo_servicios.codigo],errores:[]},{cliente,
                buscar:async(q,o)=>(await api.buscarServicios(q,o)).filter(x=>x.id===s.id),antesDeConfirmar:comprobar});
            if(paraLote&&propuesta.estado==='already_cancelled')return null;
            if(propuesta.estado!=='propuesta')throw Error(propuesta.elegibilidad?.razones?.join(' · ')||propuesta.mensaje);
            let releer=false;
            return {texto:'Cancela el servicio registrado en Proyecto H.',requiereMotivo:true,
                firma:firmaFuente([caso.antes,propuesta.p_estado_esperado]),guardar:async motivo=>{
                const razon=paraLote?'Retiro verificado en el Libro de Reservas.':motivo;
                const r=releer?await api.verificarEstado(propuesta):await api.confirmar(propuesta,razon);
                if(paraLote&&r.estado==='already_cancelled')return 'ya_coincide';
                releer=['incierto','sincronizando'].includes(r.estado);
                if(r.estado!=='realizado')throw Error(r.mensaje||'La cancelación sigue pendiente.');
                return r.mensaje;
            }};
        }
        const api=root.HAIKU_ASISTENTE_OPERACIONES_SUPABASE_V1;
        if(!api)throw Error('La reprogramación de servicios no está disponible.');
        const propuesta=await api.preparar({accion:'reprogramar',servicioId:s.id,
            servicio:S.normalizar(s.catalogo_servicios.nombre||s.catalogo_servicios.codigo),
            cabana:r.cabana,fecha:s.fecha_servicio,horaOriginal:String(s.hora_inicio||'').slice(0,5),
            nuevo:{fecha:caso.despues.fecha,hora:caso.despues.hora}},async()=>[
            {id:e.id,reserva_id:e.reserva_id,cabanas:{numero:e.cabana},reservas:{titular_nombre:e.titular,estado_reserva:e.estado_reserva},
                fecha_ingreso:e.fecha_checkin,fecha_salida:e.fecha_checkout}]);
        if(!propuesta.guardar)throw Error('Este horario requiere revisión en Servicios.');
        return {texto:propuesta.detalle,guardar:async()=>{await comprobar();return propuesta.guardar();}};
    }

    async function prepararCambioDatosEnLinea(caso,result,cliente=root.haikuSupabase){
        const traslado=caso.accion==='revisar_traslado'?caso.sistema:null;
        const filas=Array.from(result.comparacion).filter(x=>x.estado==='asociada'&&x.sistema?.reserva_id===caso.sistema?.reserva_id);
        const ids=new Set(filas.map(x=>x.libro.id));
        const proyectar=r=>({...r,pagos:[],pagos_sin_asociacion:[]});
        const reservas=(traslado?[caso.reserva]:result.reservas.filter(r=>ids.has(r.id))).map(proyectar);
        if(!reservas.length)throw Error('No pude localizar esta reserva. Vuelve a comparar.');
        const fechas=[caso.sistema.fecha_checkin,caso.sistema.fecha_checkout,
            ...reservas.flatMap(r=>[r.fecha_checkin,r.fecha_checkout])].filter(Boolean).sort();
        const entrada={...result,reservas,[PROYECCION_FUENTE]:proyectar,traslado,cambioEnLinea:caso,
            q:{desde:fechas[0],hasta:fechas.at(-1),focal:true,incluirFinanzas:false,incluirServicios:false}};
        const decisiones=new Map(),aprobados=new Set();
        const plan=await prepararIncorporacion(entrada,decisiones,aprobados,cliente);
        const [item]=plan.items;
        if(!item?.seleccionado)throw Error('El cambio ya coincide o necesita revisión. Vuelve a comparar.');
        const [observaciones]=item.cambios.filter(x=>x.campo===etiquetasActualizacion.observaciones);
        const texto=observaciones?'Actualiza las notas importadas de esta reserva.':traslado?item.aviso:
            item.cambios.map(x=>x.campo+': '+(x.anterior??'sin dato')+' → '+(x.libro??'sin dato')).join(' · ');
        return {texto,guardar:async()=>{
            const r=await confirmarIncorporacion(entrada,decisiones,aprobados,plan,cliente);
            if(Number(r.resultado.actualizaciones)!==1)throw Error('Proyecto H no confirmó este cambio. Vuelve a comparar.');
            return 'Incorporado en Proyecto H.';
        }};
    }

    async function prepararAccionCambioLibro(caso,result){
        if(['revisar_cancelacion_servicio','reprogramar_servicio'].includes(caso.accion))return prepararCambioServicioLibro(caso);
        if(caso.accion==='incorporar_servicio'){
            return root.HAIKU_LIBRO_SERVICIOS_SCOPE_V2.prepararServicioEnLinea(
                {reservas:[caso.reserva],generacion:result.generacion},caso.id,caso.sistema.id);
        }
        if(caso.accion==='incorporar_cancelacion'){
            const api=root.HAIKU_LIBRO_CANCELACIONES_V1,propuesta=await api.preparar(caso.cancelacion,result.generacion);
            return {confirmacionPropia:true,guardar:async()=>{
                const r=await api.confirmar(propuesta);
                return ['cancelada','ya_coincide','sin_cambios'].includes(r?.estado)?'Cancelación confirmada en Proyecto H.':null;
            }};
        }
        return prepararCambioDatosEnLinea(caso,result);
    }

    function incorporarCambioEnLinea({boton,acciones,vista,preparar,elemento,caso}){
        async function ejecutar(propuesta,motivo,confirmar){
            boton.disabled=true;
            if(confirmar)confirmar.disabled=true;
            try{
                const mensaje=await propuesta.guardar(motivo);
                if(!mensaje){boton.disabled=false;return;}
                const ok=elemento('p','haku-retiros-libro__confirmado',mensaje);ok.setAttribute('role','status');
                vista.replaceChildren(ok);boton.textContent='Incorporado';
                root.dispatchEvent?.(new root.CustomEvent('haiku:libro-incorporado',{detail:{reservaId:caso.sistema?.reserva_id}}));
            }catch(error){
                aviso(error);
                if(confirmar)confirmar.disabled=false;else boton.disabled=false;
            }
        }
        function aviso(error){
            vista.querySelector('[role="alert"]')?.remove();
            const mensaje=elemento('p','haiku-incorporacion-error',error.message);mensaje.setAttribute('role','alert');vista.append(mensaje);
        }
        boton.addEventListener('click',async()=>{
            if(boton.disabled)return;
            boton.disabled=true;vista.replaceChildren(elemento('p','','Comprobando este cambio…'));
            try{
                const propuesta=await preparar(caso);
                vista.replaceChildren();
                if(propuesta.confirmacionPropia){await ejecutar(propuesta);return;}
                if(propuesta.texto)vista.append(elemento('p','',propuesta.texto));
                const controles=elemento('div',acciones.className);
                const confirmar=elemento('button','haku-retiros-boton haku-retiros-boton--primario','Confirmar incorporación');
                const volver=elemento('button','haku-retiros-boton','Volver');
                confirmar.type=volver.type='button';
                let motivo;
                if(propuesta.requiereMotivo){
                    const label=elemento('label','haku-retiros-libro__motivo','Motivo de la cancelación');
                    motivo=elemento('input');motivo.type='text';label.append(motivo);vista.append(label);
                    confirmar.disabled=true;
                    motivo.addEventListener('input',()=>{confirmar.disabled=!motivo.value.trim();});
                }
                volver.addEventListener('click',()=>{vista.replaceChildren();boton.disabled=false;boton.focus?.();});
                confirmar.addEventListener('click',async()=>{
                    if(confirmar.disabled)return;
                    volver.disabled=true;if(motivo)motivo.disabled=true;
                    await ejecutar(propuesta,motivo?.value.trim(),confirmar);
                    volver.disabled=false;if(motivo)motivo.disabled=false;
                });
                controles.append(confirmar,volver);vista.append(controles);
            }catch(error){vista.replaceChildren();aviso(error);boton.disabled=false;}
        });
    }

    function renderizarCambiosLibro(out,cambios=[],{soloLectura=false,preparar,documento=root.document,compacto=false}={}){
        if(!cambios.length)return;
        const elemento=(tag,clase,texto)=>{const e=documento.createElement(tag);if(clase)e.className=clase;if(texto!==undefined)e.textContent=String(texto);return e;};
        const seccion=elemento(compacto?'section':'details','haku-retiros-libro'+
            (compacto?'':' haiku-comparacion-acordeon haku-franja--normal haku-icono--intercambio'));
        if(!compacto){
            const summary=elemento('summary');
            const total=elemento('span','haku-comparacion-fila-cantidad',cambios.length);
            total.setAttribute('aria-label',`${cambios.length} cambios`);
            summary.append(elemento('span','haku-comparacion-fila-titulo','Cambios detectados'),total);
            seccion.append(summary);
        }
        const lista=elemento('div','haku-retiros-libro__lista');seccion.append(lista);
        const estados={full_day:'Full Day',fullday:'Full Day',alojamiento:'Alojamiento',sin_checkin:'Sin check-in',
            checked_out:'Check-out realizado',cancelada:'Cancelada',hospedada:'Hospedada',confirmada:'Confirmada',pendiente:'Pendiente',
            confirmada_por_color:'Confirmada',pendiente_por_color:'Pendiente',no_determinado:'Por determinar'};
        const fecha=v=>/^\d{4}-\d{2}-\d{2}$/.test(v||'')?fechaBreve(v,true):v;
        const valor=v=>v==null?'':Array.isArray(v)?v.map(valor).filter(Boolean).join('\n'):
            typeof v==='object'?[
                v.cabana!=null?`CAB ${v.cabana}`:null,v.entrada&&v.salida?`${fecha(v.entrada)} → ${fecha(v.salida)}`:null,
                [fecha(v.fecha_servicio||v.fecha),v.hora].filter(Boolean).join(' · '),v.concepto,v.cantidad>1?`Cantidad: ${v.cantidad}`:null,v.texto||v.texto_original,v.tipo&&estados[v.tipo]
            ].filter(Boolean).join('\n'):estados[v]||String(fecha(v));
        const grupos=new Map();
        for(const c of cambios){const r=c.reserva||{},clave=JSON.stringify([r.id||r.origen?.celda||r.coordenadas_origen?.celda,
            r.titular,r.cabana,r.fecha_checkin,r.fecha_checkout]);if(!grupos.has(clave))grupos.set(clave,[]);grupos.get(clave).push(c);}
        for(const grupo of grupos.values()){
            const r=grupo[0].reserva||{},card=elemento(compacto?'div':'details','haku-retiros-libro__caso');
            if(!compacto){
                const summary=elemento('summary');
                const identidad=elemento('span','haku-retiros-libro__identidad');
                identidad.append(elemento('strong','',r.titular||'Reserva'),
                    elemento('small','',[`CAB ${r.cabana??'—'}`,r.fecha_checkin&&r.fecha_checkout?
                        `${fecha(r.fecha_checkin)} → ${fecha(r.fecha_checkout)}`:null].filter(Boolean).join(' · ')));
                const total=elemento('span','haku-comparacion-fila-cantidad',grupo.length);
                total.setAttribute('aria-label',`${grupo.length} cambios`);
                summary.append(identidad,total); card.append(summary);
            }
            for(const c of grupo){
            const tipo=({retirado:'Retirado',agregado:'Agregado',modificado:'Modificado',cancelacion:'Cancelación',revision:'Requiere revisión'})[c.tipo]||'Requiere revisión';
            const detalle=elemento(compacto?'details':'div','haku-retiros-libro__detalle');card.append(detalle);
            const campo=({notas_importantes:'Notas del Libro',observaciones_libro:'Detalles del Libro',pagos_pendientes:'Notas de cobro',
                servicios:'Servicios',reserva:'Reserva',huespedes_total:'Huéspedes',huespedes_grupo:'Huéspedes del grupo',adultos:'Adultos',ninos:'Niños',mascotas:'Mascotas',
                tipo_estadia:'Tipo de estadía',estado_estadia:'Estado de la estadía'})[c.campo]||'Datos de la reserva';
            const encabezado=elemento(compacto?'summary':'div','haku-retiros-libro__encabezado');
            encabezado.append(elemento('strong','',campo),elemento('span','haku-retiros-libro__estado',tipo));
            encabezado.dataset.tipo=c.tipo||'revision';
            detalle.append(encabezado);
            const notas=['notas_importantes','observaciones_libro','pagos_pendientes'].includes(c.campo);
            const cambiosNota=notas&&c.tipo!=='revision'&&(c.agregados?.length||c.retirados?.length);
            const origen=c.libroAnterior?'Libro anterior':'Proyecto H';
            const historia=cambiosNota?[['Se retira del bloque importado',c.retirados],['Se agrega desde el Libro',c.agregados]]:
                [[c.tipo==='retirado'?'Retirado del Libro':origen,c.antes],
                    [c.tipo==='revision'?'Posible dato del Libro':'Libro vigente',c.despues]];
            const bloques=historia.map(([titulo,dato])=>[titulo,valor(dato)]).filter(([,texto])=>texto);
            if(bloques.length){
                const par=elemento('div','haku-retiros-libro__par');
                for(const [titulo,texto]of bloques){
                    const lado=elemento('div');lado.append(elemento('strong','',titulo),elemento('p','',texto));par.append(lado);
                }
                detalle.append(par);
            }
            if(c.tipo==='revision'&&!valor(c.despues))
                detalle.append(elemento('p','haku-retiros-libro__pendiente','Sin coincidencia verificada en el Libro.'));
            if(c.motivo)detalle.append(elemento('p','',c.motivo));
            if(soloLectura){const a=elemento('a','','Abrir panel para incorporar');a.href='panel.html';detalle.append(a);}
            else{
                const acciones=elemento('div','haku-retiros-libro__acciones');
                detalle.append(acciones);
                if(c.sistema?.reserva_id){
                    const b=elemento('button','haku-retiros-boton','Ver reserva');b.type='button';
                    b.addEventListener('click',()=>root.HAIKU_INSPECTOR_V1?.abrirReserva(c.sistema.reserva_id,null,
                        {estadiaId:c.sistema.estadia_id||c.sistema.id,numeroCabana:String(c.antes?.cabana??r.cabana)}));
                    acciones.append(b);
                }
                const servicio=['revisar_cancelacion_servicio','reprogramar_servicio'].includes(c.accion);
                const accion=preparar&&['revisar_notas','revisar_traslado','incorporar_servicio','incorporar_cancelacion'].includes(c.accion)?preparar:
                    servicio?prepararCambioServicioLibro:null;
                if(accion){
                    const boton=elemento('button','haku-retiros-boton haku-retiros-boton--primario','Incorporar');
                    boton.type='button';boton.dataset.hakuCambioIncorporar=c.accion;
                    const vista=elemento('div','haku-retiros-libro__confirmacion');acciones.append(boton);detalle.append(vista);
                    incorporarCambioEnLinea({boton,acciones,vista,preparar:accion,elemento,caso:c});
                }
            }
            }
            lista.append(card);
        }
        out.append(seccion);
    }
    function renderizarComparacion(out, result, ui = {}) {
        if (result.q.solo_cancelaciones) {
            renderizarCancelaciones(out,result);
            return;
        }
        const comp = result.comparacion;
        const meta = comp.meta || {};
        const grupos = comp.grupos || [];
        const modelo = modeloPresentacionComparacion(result);
        const { faltantes, ambiguas, diferencias, pagosFaltan, pagosRevisar, pagosActualizar, pagosExistentes,
            serviciosRevisar, serviciosPreparables, notasPreparables, notasRevisar, advertenciasInformativas } = modelo;

        if (result.q.solo_pagos) {
            renderizarSoloPagos(out, result);
            mostrarReservasPorIdentificar(out, modelo.reservasPorIdentificar);
        }
        else {
        out.className = "haiku-asistente-preview haku-comparacion-compacta haku-comparacion-sites";
        out.replaceChildren();
        if (result.q.texto) out.dataset.haikuLibroConsulta = result.q.texto;
        else delete out.dataset.haikuLibroConsulta;

        const cabecera = elemento("header", "haku-comparacion-sites-cabecera");
        const textoCab = document.createElement("div");
        textoCab.append(
            elemento("span", "haku-comparacion-sites-ceja", "LIBRO · COMPARACIÓN SEGURA"),
            elemento("strong", "haku-comparacion-sites-titulo", "Libro de Reserva ↔ Proyecto H"),
            elemento("span", "haku-comparacion-sites-periodo", `Período comparado · ${result.q.desde} al ${result.q.hasta}`)
        );
        cabecera.append(textoCab, elemento("span", "haku-comparacion-sites-lectura", root.HAIKU_LIBRO_RESOLUCIONES_V1 && result.reservas.some(root.HAIKU_LIBRO_RESOLUCIONES_V1.resolvers.ocupacion.necesita) ? "Revisión de datos" : "Sólo lectura"));
        out.append(cabecera);

        const resumen = elemento("section", "haku-comparacion-sites-resumen");
        const coincidencias = elemento("div", "haku-comparacion-sites-coincidencias");
        coincidencias.append(
            elemento("strong", "haku-comparacion-sites-fraccion", `${modelo.contadores.estadiasAsociadas} / ${modelo.contadores.estadiasValidas}`),
            elemento("span", "", "Estancias del Libro coinciden"),
            elemento("small", "", `${meta.estadias_libro ?? 0} estadías · ${meta.ambiguas ?? 0} por decidir`)
        );
        resumen.append(coincidencias);
        const grid = elemento("div", "haiku-asistente-preview-grid haku-comparacion-sites-metricas");
        agregarDato(grid, "Libro", `${meta.libro ?? 0} reservas`);
        agregarDato(grid, "Proyecto H", `${meta.proyecto ?? 0} visibles`);
        agregarDato(grid, "Faltan", `${meta.faltantes ?? 0} reservas`);
        resumen.append(grid);
        out.append(resumen);
        mostrarReservasPorIdentificar(out, modelo.reservasPorIdentificar);
        out.append(elemento("p", "haku-comparacion-sites-alcance", "La comparación considera los registros accesibles con tu sesión."));
        if (ui.revalidado) {
            const estado = elemento("p", "haku-comparacion-sites-estado", `Revalidación completada · ${ui.revalidado}. ${meta.asociadas ?? 0} reservas asociadas; ${meta.pagos_faltantes ?? 0} pagos nuevos seguros; ${meta.ambiguas ?? 0} por decidir. Las decisiones recordadas que sigan siendo compatibles se vuelven a validar. Sólo vista previa.`);
            estado.setAttribute("role", "status");
            out.append(estado);
        }
        if (ui.reagendaGuardada) {
            const estado = elemento('p','haku-comparacion-sites-estado','Decisión guardada. La reserva vigente quedó revisada.');
            estado.setAttribute('role','status');
            out.append(estado);
        }

        const avisoPagos = elemento("div", "haku-comparacion-sites-aviso-pagos");
        avisoPagos.append(
            elemento("strong", "", `${pagosRevisar.length} pagos requieren revisión${pagosActualizar.length ? ` · ${pagosActualizar.length} actualizaciones de pagos existentes` : ''}`),
            elemento("span", "", pagosActualizar.length ? 'Los pagos a actualizar ya están registrados; revisa la diferencia, no los incorpores otra vez.' : "La coincidencia de reservas no cierra la revisión de pagos."),
            elemento("small", "", `Nuevos seguros: ${meta.pagos_faltantes ?? 0} · Requieren decisión: ${pagosRevisar.length} · Actualizaciones: ${pagosActualizar.length} · Ya registrados: ${pagosExistentes.length}`)
        );
        out.append(avisoPagos);

        if (advertenciasInformativas.length) {
            const avisos = elemento("section", "haku-comparacion-sites-avisos");
            const encabezado = elemento("div", "haku-comparacion-sites-seccion-cabecera");
            encabezado.append(elemento("strong", "", "Advertencias informativas"));
            const detalles = elemento("details", "haku-comparacion-sites-advertencias");
            detalles.append(elemento("summary", "", "Ver advertencia"));
            const lista = document.createElement("ul");
            [...new Set(advertenciasInformativas)].forEach(aviso => lista.append(elemento("li", "", aviso)));
            detalles.append(lista);
            encabezado.append(detalles);
            avisos.append(encabezado);
            out.append(avisos);
        }

        const revision = elemento("section", "haku-comparacion-sites-seccion");
        const revisionTitulo = elemento("div", "haku-comparacion-sites-seccion-cabecera");
        revisionTitulo.append(elemento("strong", "", "Requieren revisión"), elemento("small", "", "Abre una categoría para ver su detalle"));
        revision.append(revisionTitulo);
        if(comp.cambiosLibro?.length){
            const cambios=elemento('section','haku-comparacion-sites-seccion haku-retiros-libro-seccion');
            renderizarCambiosLibro(cambios,comp.cambiosLibro,{preparar:caso=>prepararAccionCambioLibro(caso,result)});
            out.append(cambios);
        }
        root.HAIKU_LIBRO_RESOLUCIONES_V1?.adjuntar(revision, result.reservas, result.generacion, async () => {
            const contexto=await verificarFuenteConsulta(result);
            const reservas = await root.HAIKU_LIBRO_RESOLUCIONES_V1.efectivos(reservasVigentes(result,contexto), result.generacion,undefined,()=>estadoFuente(result));
            const comparacion = await compararSistema(reservas, root.haikuSupabase, result.q);
            await verificarFuenteConsulta(result);
            renderizarComparacion(out, {...result, comparacion}, ui);
        },result.comparacion,verificadorFuenteConsulta(result));
        root.HAIKU_LIBRO_CANCELACIONES_V1?.adjuntarRevision(revision, result);
        agregarDetalles(revision, "Reservas con diferencias",
            diferencias.map(g => `${descripcionGrupo(g)} — ${g.diferencias.join("; ")}`), "normal", "reserva");
        if (modelo.cambiosCabana.length) agregarDetalles(revision, "Cambios de cabaña por revisar",
            modelo.cambiosCabana.map(g => `${descripcionGrupoPregunta(g)}. ${g.pregunta}`), "revision", "reserva");
        agregarDetalles(revision, "Pagos que requieren revisión",
            pagosRevisar.map(x => [x.reserva.titular, x.pago.tipo_movimiento, money(x.pago.monto),
                x.motivos?.[0] || x.diferencias?.[0]].filter(Boolean).join(' · ')), "revision", "pago");
        if (pagosActualizar.length) agregarDetalles(revision, "Pagos existentes por actualizar",
            pagosActualizar.map(x => `${x.reserva.titular} · ${money(x.pago.monto)} · Ya registrado; no es un pago nuevo. ` +
                (x.actualizacionExistente.cambios.map(c => typeof c === 'string' ? c : `${c.campo}: Proyecto H ${c.anterior ?? 'sin dato'} / Libro ${c.libro ?? 'sin dato'}`).join('; ') || 'Revisar datos del comprobante.') +
                (x.actualizacionExistente.motivos.length ? ' · ' + x.actualizacionExistente.motivos.join(' · ') : '')), "revision", "pago");
        const detalleServicios = agregarDetalles(revision, "Servicios que requieren revisión",
            serviciosRevisar.map(x => `${x.reserva.titular} · ${x.servicio.concepto} · ${x.servicio.texto_original}` + (x.canonico ? ` · ${x.razon}` : '')), "revision", "servicio",
            comp.criterioServiciosNotas === 'operativo_v2' ? 'No hay servicios que requieran revisión.' : 'No hay avisos en la comparación preliminar.');
        if (serviciosPreparables.length) agregarDetalles(revision, "Servicios preparados para incorporar",
            serviciosPreparables.map(x => `${x.reserva.titular} · ${x.servicio.concepto} · ${x.servicio.texto_original}`), "normal", "servicio");
        if (notasPreparables.length) agregarDetalles(revision, "Notas por incorporar",
            notasPreparables.map(x => `${x.reserva.titular} · Nota de la reserva · ${x.texto}`), "normal", "servicio");
        if (notasRevisar.length) agregarDetalles(revision, "Notas que requieren revisión",
            notasRevisar.map(x => `${x.reserva.titular} · ${x.texto} · ${x.razon}`), "revision", "servicio");
        if (comp.criterioServiciosNotas === 'no_disponible') detalleServicios.append(elemento('p','haku-fila-detalle',
            'No está disponible la revisión operativa común. Estos avisos de servicios son preliminares; no acreditan que falten registros.'));
        if (!meta.libro && meta.libro_detectadas) agregarLista(revision, "Revisar lectura del Libro",
            [`El lector encontró ${meta.libro_detectadas} filas de reserva, pero ninguna pasó la validación estructural. No se interpreta como Libro vacío.`], { alerta: true });
        agregarDetalles(revision, "Posibles faltantes / modificaciones",
            ambiguas.filter(g => !modelo.cambiosCabana.includes(g)).map(g => `${descripcionGrupo(g)} — ${g.categoria.replaceAll("_", " ")} · confianza ${g.confianza}. ${g.pregunta}`), "revision", "reserva");
        if (pagosFaltan.length) agregarLista(revision,
            `Pagos nuevos seguros en esta consulta (${pagosFaltan.length})`,
            pagosFaltan.map(descripcionPagoNuevoSeguro), { alerta: true, tono: "normal", formato: "pago" });
        out.append(revision);

        const contexto = elemento("section", "haku-comparacion-sites-seccion");
        const contextoTitulo = elemento("div", "haku-comparacion-sites-seccion-cabecera");
        contextoTitulo.append(elemento("strong", "", "Contexto y trazabilidad"), elemento("small", "", "Registros complementarios"));
        contexto.append(contextoTitulo);
        const bloqueos = elemento("div", "haku-comparacion-sites-bloqueos");
        contexto.append(bloqueos);
        root.HAIKU_LIBRO_BLOQUEOS_V1?.renderizar(bloqueos, result.bloqueos_comparacion, result.generacion);
        root.HAIKU_LIBRO_CANCELACIONES_V1?.adjuntarResueltas(contexto, result);
        const detallePagosExistentes = agregarDetalles(contexto, 'Pagos · Ya registrados',
            pagosExistentes.map(descripcionPagoExistente), 'normal', 'pago');
        detallePagosExistentes?.querySelectorAll('li').forEach((fila, i) =>
            fila.append(accionInspectorReserva(identidadInspectorMovimiento(pagosExistentes[i], comp))));
        agregarLista(contexto, `Reservas que faltan (${faltantes.length})`,
            faltantes.map(g => `${descripcionGrupo(g)} · confianza ${g.confianza}`),
            { alerta: true, vacio: modelo.reservasPorIdentificar.length ? 'La comparación está incompleta: quedan reservas por identificar.' : "No encontré reservas claramente faltantes.", tono: "faltante", formato: "reserva" });
        agregarDetalles(contexto, "Detalles técnicos XLSX", grupos.flatMap(g => g.items.flatMap(x => [
            x.libro.titular + " · " + source(x.libro.coordenadas_origen),
            ...[...x.libro.pagos, ...x.libro.pagos_sin_asociacion].map(p => x.libro.titular + " · " + source(p.origen))
        ])), "neutro");
        agregarDetalles(contexto, "Grupos / multicabaña", grupos.filter(g => g.cabanas.length > 1).map(g =>
            descripcionGrupo(g) + " · " + g.categoria.replaceAll("_", " ") + " · confianza " + g.confianza), "revision", "reserva");
        root.HAIKU_LIBRO_CANCELACIONES_V1?.adjuntar(contexto, result, result.generacion);
        out.append(contexto);
        decorarAcordeonesComparacion(out);
        }
        const decisiones = ui.decisiones || new Map();
        const aprobados = ui.aprobados || new Set();
        const vista = elemento("div");
        let preguntas = null;
        if (ambiguas.length && (!result.q.solo_pagos || result.q.abonosAviso)) {
            preguntas = elemento("div", "haiku-asistente-preview-lista" + (ui.preguntasAbiertas ? " haiku-reconciliacion-abierto" : ""));
            preguntas.append(elemento("strong", "", "Preguntas necesarias · sólo para esta vista previa"));
            ambiguas.forEach(g => {
                const modelo = preguntaPresentacion(g);
                const label = elemento("label", "", descripcionGrupoPregunta(g) + ". ¿Cómo quieres tratar esta reserva?");
                label.style.display = "block";
                label.append(elemento("p", "", modelo.razon));
                modelo.avisos.forEach(a => label.append(elemento("p", "", "⚠️ Advertencia del Libro: " + a)));
                modelo.comparaciones.forEach(c => {
                    label.append(elemento("p", "", c.razon));
                    const tabla = elemento("table");
                    tabla.setAttribute("aria-label", "Comparación Libro vs Proyecto H");
                    const cabecera = elemento("tr");
                    ["Campo", "Libro", "Proyecto H", "Resultado"].forEach(t => cabecera.append(elemento("th", "", t)));
                    tabla.append(cabecera);
                    c.campos.forEach(f => {
                        const fila = elemento("tr");
                        [f.campo, f.libro || "—", f.proyecto || "—", f.estado].forEach(t => fila.append(elemento("td", "", String(t))));
                        tabla.append(fila);
                    });
                    const scroll = elemento("div");
                    scroll.style.overflowX = "auto";
                    scroll.append(tabla); label.append(scroll);
                });
                const select = elemento("select");
                modelo.opciones.forEach(o => {
                    const texto = o.texto + (o.destino ? " · " + o.destino : "") + " — " + o.efecto;
                    select.append(new Option(texto, o.valor));
                    label.append(elemento("p", "", texto));
                });
                select.selectedIndex = Math.max(0, modelo.opciones.findIndex(o => o.valor === decisiones.get(g.clave)?.valor));
                // La opción visible es una decisión válida incluso sin cambiar el
                // selector. Se conserva también durante la revalidación del plan.
                decisiones.set(g.clave, modelo.opciones[select.selectedIndex]);
                const fila = g.items[0];
                const guardar = g.items.length === 1 && fila.identidadReagenda &&
                    modelo.opciones.some(o => o.categoria === 'mantener_activa') && root.haikuTienePermiso?.('reservas.crear') === true
                    ? elemento('button','libro-reserva-boton secundario','Guardar como vigente') : null;
                const eligioMantenerActiva = () => modelo.opciones[select.selectedIndex]?.categoria === 'mantener_activa';
                select.addEventListener("change", () => {
                    decisiones.set(g.clave, modelo.opciones[select.selectedIndex]);
                    if (guardar) {
                        guardar.hidden = !eligioMantenerActiva();
                        if (!guardar.hidden) { vista.replaceChildren(); return; }
                    }
                    vista.replaceChildren(avisoDecisionActualizada());
                });
                label.append(select);
                if (guardar) {
                    guardar.type = 'button'; guardar.hidden = !eligioMantenerActiva();
                    guardar.addEventListener('click',async () => {
                        if (guardar.disabled || !eligioMantenerActiva()) return;
                        guardar.disabled = select.disabled = true;
                        guardar.textContent = 'Guardando…';
                        let guardada = false;
                        try {
                            await confirmarReagendaConsulta(result,fila);
                            guardada = true;
                            const actualizado = result[ENTRADA_ESTRUCTURADA] ? await revalidarEntradaEstructurada(result) : await consultar(result.q.texto);
                            if (out.contains(guardar)) renderizarComparacion(out,actualizado,{...ui,decisiones,aprobados,
                                preguntasAbiertas:true,reagendaGuardada:true});
                        } catch (error) {
                            const aviso = elemento('p','',guardada ? 'Decisión guardada. Revalida para actualizar la vista.' : error.message);
                            aviso.setAttribute('role','status'); vista.replaceChildren(aviso);
                        } finally {
                            guardar.disabled = select.disabled = false;
                            guardar.textContent = 'Guardar como vigente';
                        }
                    });
                    label.append(guardar);
                }
                preguntas.append(label);
            });
            out.append(preguntas);
            root.HAIKU_LIBRO_RECONCILIACION_UX_V1?.aplicar?.(preguntas);
        }
        const contextoComprobante = {generacion:result.generacion,usuario:usuariosComparacion.get(comp)};
        if (ui.planAnterior && JSON.stringify(ui.planAnterior.contextoSeleccion) === JSON.stringify(contextoComprobante)) {
            const comprobante = renderizarComprobanteActualizaciones(ui.planAnterior);
            if (comprobante) out.replaceChildren(comprobante,...Array.from(out.children));
        }
        const preparar = elemento("button", "libro-reserva-boton secundario", "Preparar incorporación");
        preparar.type = "button";
        preparar.addEventListener("click", async () => {
            if (preparar.disabled) return;
            preparar.disabled = true; preparar.textContent = "Preparando…";
            preparar.setAttribute("aria-busy", "true");
            refrescar.disabled = true;
            out.querySelectorAll("select").forEach(s => s.disabled = true);
            vista.replaceChildren(elemento("p", "", "Revalidando reservas y pagos contra Proyecto H…"));
            try {
                const plan = restaurarSeleccionIncorporacion(await prepararIncorporacion(result, decisiones, aprobados),ui.planAnterior);
                if (!out.isConnected && out.isConnected !== undefined) return;
                let planEnVista = plan;
                const avisarConComprobante = texto => {
                    const comprobante = renderizarComprobanteActualizaciones(planEnVista);
                    out.replaceChildren(...(comprobante ? [comprobante] : []),elemento('p','',texto));
                };
                const volver = async () => {
                    try {
                        const comparacion = await compararSistema(result.reservas,root.haikuSupabase,result.q);
                        renderizarComparacion(out,{...result,comparacion},{decisiones,aprobados,planAnterior:planEnVista,
                            revalidado:new Date().toLocaleTimeString('es-CL')});
                    } catch (e) {
                        avisarConComprobante('No se pudo actualizar la comparación: '+e.message+'. Vuelve a comprobar los pagos antes de continuar.');
                        const reintentar = elemento('button','libro-reserva-boton secundario','Volver a comparar con datos actuales');
                        reintentar.type = 'button'; reintentar.addEventListener('click',volver); out.append(reintentar);
                    }
                };
                let incorporar;
                let identidadActualizada = false;
                const aprobar = async ids => {
                    const lista = Array.isArray(ids) ? ids : [ids];
                    const vista=capturarVistaAprobaciones(out), desbloquear=bloquearVistaMientrasRevalida(out);
                    lista.forEach(id => aprobados.add(id));
                    try {
                        // No sustituir la vista por «Revalidando» y plegar los pagos.
                        const nuevo = restaurarSeleccionIncorporacion(await prepararIncorporacion(result, decisiones, aprobados),planEnVista);
                        nuevo.items.filter(i => lista.includes(i.id) && i.categoria === 'pagos' && !i.motivos.length && !i.etapaSiguiente)
                            .forEach(i => { i.seleccionado = true; });
                        if (identidadActualizada) nuevo.etapaAnteriorCompletada = true;
                        const distribucion = nuevo.items.find(item => lista.includes(item.id))?.distribucionManual;
                        if (distribucion && distribucion.ids.every(id => nuevo.items.find(item => item.id === id)?.payload?.aprobado_manualmente === true)) {
                            nuevo.focoPagos = true;
                            nuevo.focoComprobanteId = distribucion.id;
                            nuevo.items.forEach(item => {
                                item.seleccionado = item.distribucionManual?.id === distribucion.id &&
                                    item.payload?.aprobado_manualmente === true && !item.motivos.length;
                            });
                        }
                        planEnVista = nuevo;
                        if (out.isConnected === false) return;
                        renderizarIncorporacion(out, nuevo, volver, aprobar, incorporar);
                        restaurarVistaAprobaciones(out,vista);
                    } catch (e) {
                        lista.forEach(id => aprobados.delete(id)); await volver();
                        out.append(elemento('p', '', 'No se pudo revalidar: ' + e.message));
                    } finally {desbloquear();}
                };
                incorporar = async planActual => {
                    const ejecucion = await confirmarIncorporacion(result, decisiones, aprobados, planActual);
                    const actualizacionesSeleccionadas = planActual.items.some(i => i.seleccionado && i.payload?.tipo === 'reserva_actualizar');
                    const altasDuranteIdentidad = planActual.etapa === 'actualizar_identidad' && planActual.items.some(i => i.seleccionado && i.categoria === 'nuevas');
                    if (!actualizacionesSeleccionadas && !altasDuranteIdentidad) {
                        comprobantesActualizaciones.delete(planActual); // la operación final ya terminó este flujo
                        return ejecucion;
                    }
                    aprobados.clear();
                    let siguientePlan;
                    try {
                        siguientePlan = restaurarSeleccionIncorporacion(await prepararIncorporacion(result, decisiones, aprobados),planActual);
                    } catch (_) {
                        return { ...ejecucion, avisoRevalidacion:'Proyecto H ya confirmó la operación. No se pudo volver a leer los pagos; vuelve a la comparación para comprobarlos antes de continuar. No reenvíes las actualizaciones.' };
                    }
                    identidadActualizada = planActual.etapa === 'actualizar_identidad' && siguientePlan.etapa !== 'actualizar_identidad' &&
                        !siguientePlan.items.some(i => i.payload?.tipo === 'reserva_actualizar' &&
                            ['titular_nombre','titular_numero_documento','titular_tipo_documento'].some(c => c in (i.payload.reserva?.despues || {})));
                    if (identidadActualizada) siguientePlan.etapaAnteriorCompletada = true;
                    siguientePlan.actualizacionesConfirmadas = Number(ejecucion.resultado.actualizaciones || 0);
                    if (ejecucion.cambiosDetectados?.length)
                        siguientePlan.reciboCambiosDetectados = [...(siguientePlan.reciboCambiosDetectados || []), ...ejecucion.cambiosDetectados];
                    planEnVista = siguientePlan;
                    return { ...ejecucion, siguientePlan };
                };
                aprobar.manualPago = async (planActual,id,accion) => {
                    const vista=capturarVistaAprobaciones(out), desbloquear=bloquearVistaMientrasRevalida(out);
                    try {
                        const nuevo = await resolverAprobacionManualPago(result,decisiones,aprobados,planActual,id,accion);
                        const seleccionadoManualmente = nuevo.items.find(i => i.id === id)?.seleccionado;
                        restaurarSeleccionIncorporacion(nuevo,planActual);
                        const itemManual = nuevo.items.find(i => i.id === id);
                        if (seleccionadoManualmente && itemManual && !itemManual.motivos.length && !itemManual.etapaSiguiente)
                            itemManual.seleccionado = true;
                        if (out.isConnected === false || accion.vistaVigente?.() === false) return nuevo;
                        if (identidadActualizada) nuevo.etapaAnteriorCompletada = true;
                        continuarVistaManualPago(planActual,nuevo,id,accion);
                        planEnVista = nuevo;
                        renderizarIncorporacion(out,nuevo,volver,aprobar,incorporar);
                        restaurarVistaAprobaciones(out,vista);
                        return nuevo;
                    } finally {desbloquear();}
                };

                aprobar.refrescarTrasPenalidad = async () => {
                    if(out.isConnected===false) return;
                    const vista=capturarVistaAprobaciones(out),desbloquear=bloquearVistaMientrasRevalida(out);
                    try {
                        const nuevo=restaurarSeleccionIncorporacion(
                            await prepararIncorporacion(result,decisiones,aprobados),planEnVista);
                        if(out.isConnected===false)return;
                        planEnVista=nuevo;
                        renderizarIncorporacion(out,nuevo,volver,aprobar,incorporar);
                        restaurarVistaAprobaciones(out,vista);
                        out.querySelector('.haku-incorporacion-sites-preparacion')?.append(
                            elemento('p','haiku-incorporacion-continuar','✓ Penalidad registrada en Proyecto H. El pago sigue pendiente de confirmar.'));
                    }catch(e){out.append(elemento('p','haiku-incorporacion-error','No se pudo actualizar la revisión: '+e.message));}
                    finally{desbloquear();}
                };
                aprobar.ampliarJacuzzi = async item => {
                    if(out.isConnected===false)return;
                    const estadoVista=capturarVistaAprobaciones(out),desbloquear=bloquearVistaMientrasRevalida(out);
                    let confirmada=false;
                    try {
                        const aplicada=await ampliarJacuzziDesdeLibro(item);
                        if(!aplicada)return;
                        confirmada=true;
                        limpiarRevisionTrasAmpliarJacuzzi(decisiones,aprobados,item.id);
                        const nuevo=restaurarSeleccionIncorporacion(
                            await prepararIncorporacion(result,decisiones,aprobados),planEnVista);
                        if(out.isConnected===false)return;
                        planEnVista=nuevo;
                        renderizarIncorporacion(out,nuevo,volver,aprobar,incorporar);
                        restaurarVistaAprobaciones(out,estadoVista);
                        out.querySelector('.haku-incorporacion-sites-preparacion')?.append(
                            elemento('p','haiku-incorporacion-continuar',
                                '✓ Jacuzzi ampliada. El abono adicional sigue pendiente: revísalo antes de confirmar.'));
                    }catch(e) {
                        if(!confirmada)throw e;
                        out.append(elemento('p','haiku-incorporacion-error',
                            'La Jacuzzi SÍ quedó ampliada, pero el listado no se actualizó: '+
                            e.message+'. Vuelve a comparar; no repitas la ampliación.'));
                    }finally{desbloquear();}
                };
                renderizarIncorporacion(out, plan, volver, aprobar, incorporar);
            } catch (error) {
                vista.replaceChildren(elemento("p", "", "No se pudo preparar: " + error.message + ". Reintenta; no hay una propuesta actualizada."));
                preparar.disabled = false; preparar.textContent = "Preparar incorporación";
                preparar.removeAttribute?.("aria-busy"); refrescar.disabled = false;
                out.querySelectorAll("select").forEach(s => s.disabled = false);
            }
        });
        const refrescar = elemento("button", "libro-reserva-boton secundario", "Revalidar contra Proyecto H");
        refrescar.type = "button";
        refrescar.addEventListener("click", async () => {
            const claveDetalle = d => {
                const clases = ` ${d.className || ""} `;
                const tipo = clases.includes(" haiku-comparacion-acordeon ") ? "seccion" :
                    clases.includes(" haku-pregunta-caso ") ? "caso" : null;
                const summary = d.querySelector("summary");
                const titulo = summary?.querySelector(".haku-comparacion-fila-titulo")?.textContent ||
                    summary?.textContent.replace(/ \(\d+\)$/, "");
                return tipo && titulo ? `${tipo}:${titulo}` : null;
            };
            const abiertos = new Set(Array.from(out.querySelectorAll("details[open]")).map(claveDetalle).filter(Boolean));
            const preguntasAbiertas = Boolean(out.querySelector(".haiku-reconciliacion-abierto"));
            refrescar.disabled = true; preparar.disabled = true;
            vista.replaceChildren(elemento("p", "", "Revalidando reservas, pagos y decisiones recordadas compatibles."));
            try {
                let actualizado;
                if (result[ENTRADA_ESTRUCTURADA]) actualizado = await revalidarEntradaEstructurada(result);
                else {
                    const nuevo = await consultar(result.q.texto);
                    actualizado = nuevo;
                }
                renderizarComparacion(out, actualizado, { preguntasAbiertas, planAnterior:ui.planAnterior,
                    revalidado: new Date().toLocaleTimeString("es-CL") });
                if (preguntasAbiertas) {
                    const preguntas = out.querySelector(".haiku-asistente-preview-lista.haiku-reconciliacion-abierto:has(> label)");
                    const cabeceraPreguntas = preguntas?.querySelector(":scope > strong");
                    if (preguntas && cabeceraPreguntas?.click) {
                        preguntas.classList.remove("haiku-reconciliacion-abierto");
                        cabeceraPreguntas.click();
                        if (!preguntas.classList.contains("haiku-reconciliacion-abierto")) {
                            preguntas.classList.add("haiku-reconciliacion-abierto");
                        }
                    }
                }
                out.querySelectorAll("details").forEach(d => {
                    const clave = claveDetalle(d);
                    if (clave) d.open = abiertos.has(clave);
                });
                out.querySelectorAll(".haku-pregunta-campos").forEach(d => { d.open = false; });
            }
            catch (error) {
                vista.replaceChildren(elemento("p", "", "No se pudo revalidar: " + error.message + ". El resultado anterior no está actualizado. Reintenta la revalidación."));
                refrescar.disabled = false;
            }
        });
        if (result.q.solo_pagos) {
            out.append(preparar, vista, refrescar);
            const pie = elemento("div", "haiku-asistente-preview-pie");
            pie.append(elemento("span", "", "No se modificó el Libro ni Supabase. Las asociaciones ambiguas y pagos sin identificador inequívoco quedan para revisión antes de cualquier incorporación."));
            out.append(pie);
        } else {
            out.append(vista);
            const pie = elemento("footer", "haku-comparacion-sites-pie");
            pie.append(elemento("span", "", "Revisa los casos antes de continuar."));
            const acciones = elemento("div", "haku-comparacion-sites-acciones");
            preparar.className = "libro-reserva-boton haku-comparacion-sites-preparar";
            acciones.append(refrescar, preparar);
            pie.append(acciones);
            out.append(pie);
            out.append(elemento("p", "haku-comparacion-sites-seguridad",
                root.HAIKU_LIBRO_RESOLUCIONES_V1 && result.reservas.some(root.HAIKU_LIBRO_RESOLUCIONES_V1.resolvers.ocupacion.necesita)
                    ? "El Libro no se modifica. Las resoluciones confirmadas se guardan por separado. Las reservas y pagos sólo se escriben al confirmar su incorporación; los demás conflictos siguen pendientes."
                    : "No se modificó el Libro ni Supabase. Las asociaciones ambiguas y pagos sin identificador inequívoco quedan para revisión antes de cualquier incorporación."));
        }
    }

    async function reanudarComparacionHistorica(out, texto) {
        if (!out?.isConnected || !out.matches(".haku-comparacion-sites")) {
            throw new Error("El informe anterior ya no está disponible. Genera el informe nuevamente.");
        }
        const result = await consultar(texto);
        if (!result.q.comparar || result.q.solo_pagos || result.q.solo_cancelaciones) {
            throw new Error("La consulta anterior ya no corresponde a esta comparación. Genera el informe nuevamente.");
        }
        renderizarComparacion(out, result);
        out.querySelector(".haku-comparacion-sites-preparar").click();
    }

    async function abrirPagosRegistrados({reservaId,fecha,cabana}) {
        if (!reservaId || !/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !/^\d{1,2}$/.test(cabana) ||
            ocupado || root.HAIKU_ASISTENTE?.procesando?.()) return false;
        root.HAIKU_ASISTENTE?.abrir?.();
        if (root.matchMedia?.("(max-width: 900px)").matches) root.HAIKU_PANELES_V1?.cerrarReserva?.();
        const mensajePago = mensaje("asistente", "Buscando los pagos registrados de la reserva…");
        try {
            const result = await consultar(`Libro: compara con Proyecto H CAB ${cabana} el ${fecha}`);
            const decisiones = new Map(), aprobados = new Set();
            const contenido = elemento("section", "haiku-asistente-preview haku-incorporacion-sites haku-pagos-registrados");
            const aprobar = { manualPago: async (plan, id, accion) =>
                pintar(await resolverAprobacionManualPago(result, decisiones, aprobados, plan, id, accion)) };
            const pintar = plan => {
                const items = plan.items.filter(item => item.pagoYaRegistrado &&
                    item.pagoSistema?.reserva_id === reservaId);
                const cabecera = elemento("header", "haku-registrados-cabecera");
                cabecera.append(elemento("strong", "", "Pagos ya registrados"),
                    elemento("span", "", `CAB ${cabana} · ${fechaBreve(fecha, true)}`));
                contenido.replaceChildren(cabecera);
                if (plan.resultadoAplicacionExistente?.ok) {
                    const r = plan.resultadoAplicacionExistente;
                    const comprobante = elemento("p", "haku-registrados-confirmacion", `Aplicación confirmada · ${money(r.aplicado_total_cargo)} aplicados · ${money(r.sin_aplicar)} sin aplicar.` +
                        (r.lecturaPendiente ? " Actualiza la ficha para ver el saldo vigente." : ""));
                    comprobante.setAttribute("role", "status");
                    contenido.append(comprobante);
                }
                for (const item of items) {
                    const pago = item.pagoSistema;
                    const datos = datosPagoIncorporacion(pago);
                    const fila = elemento("article", "haku-registrados-pago");
                    const resumen = elemento("div", "haku-registrados-resumen");
                    const identidad = elemento("div");
                    identidad.append(elemento("strong", "", datos.medio),
                        elemento("span", "", fechaBreve(fechaCalendarioChile(pago.fecha_pago), true)));
                    resumen.append(identidad, elemento("strong", "haku-registrados-monto", money(pago.monto)));
                    fila.append(resumen);
                    const estado = estadoPagoExistente(pago, contextoVisualPlanes.get(plan));
                    fila.append(elemento("p", "haku-registrados-estado", estado
                        ? `Aplicado ${money(estado.aplicado)} · Disponible ${money(estado.disponible)}`
                        : "Aplicaciones pendientes de comprobar"));
                    const origen = elemento("details", "haku-registrados-origen");
                    origen.append(elemento("summary", "", "Comprobante y origen"),
                        elemento("p", "", item.aviso));
                    if (datos.segundo[1] && datos.segundo[1] !== "Sin dato")
                        origen.append(datoIncorporacion(datos.segundo[0], datos.segundo[1]));
                    if (item.aplicacionExistente) fila.append(panelAplicacionExistente(item, plan, aprobar));
                    fila.append(origen);
                    contenido.append(fila);
                }
                if (!items.length) contenido.append(elemento("p", "", "El Libro vigente no permitió cotejar un pago registrado de esta reserva."));
            };
            const plan = await prepararIncorporacion(result, decisiones, aprobados, undefined, 0, false);
            if (mensajePago.isConnected === false) return false;
            pintar(plan);
            mensajePago.replaceChildren(contenido);
        } catch (error) {
            mensajePago.textContent = error.message || "No se pudieron comprobar los pagos registrados.";
        } finally {
            mensajePago.scrollIntoView?.({block:"start"});
            mensajePago.tabIndex = -1;
            mensajePago.focus({preventScroll:true});
        }
        return true;
    }

    function fechaBreve(fecha, anioCompleto = false) {
        const m = String(fecha || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
        return m ? `${m[3]}/${m[2]}/${anioCompleto === true ? m[1] : m[1].slice(2)}` : (fecha || "sin dato");
    }

    function datoIncorporacion(etiqueta, valor) {
        const dato = elemento("div", "haiku-incorporacion-dato");
        dato.append(elemento("span", "", etiqueta), elemento("strong", "", valor ?? "sin dato"));
        return dato;
    }

    function datosPagoIncorporacion(pago) {
        const medio = medioLibro(pago) || String(pago?.medio_pago || '').toLowerCase();
        const nombres = { transferencia:'Transferencia', webpay_credito:'WebPay Crédito', webpay_debito:'WebPay Débito',
            tarjeta_credito:'Tarjeta Crédito', tarjeta_debito:'Tarjeta Débito', tarjeta_sin_especificar:'Tarjeta (sin especificar)',
            airbnb_prepaid_card: 'Prepago Airbnb', efectivo:'Efectivo' };
        let segundo = ['Detalle', pago?.texto_original || pago?.concepto || 'Sin dato'];
        if (medio === 'transferencia') segundo = ['Glosa', pago?.texto_original || 'Sin dato'];
        else if (medio.startsWith('webpay_')) segundo = ['CodAut', pago?.codigo_autorizacion || 'Sin dato'];
        else if (medio.startsWith('tarjeta_')) segundo = ['Folio / Autorización', [pago?.folio && `Folio ${pago.folio}`, pago?.bovtar && `Autorización ${pago.bovtar}`].filter(Boolean).join(' · ') || 'Sin dato'];
        else if (medio === 'efectivo') segundo = ['Concepto', pago?.concepto || 'Sin dato'];
        else if (pago?.airbnb_liquidacion_pendiente) segundo = ['Concepto', 'Alojamiento'];
        return { codigoMedio:medio, medio:nombres[medio] || medio.replaceAll('_',' ') || 'Sin dato', segundo,
            fecha:fechaBreve(String(pago?.fecha_comprobante || pago?.fecha_pago || '').slice(0,10),!!pago?.ajuste_fecha_comprobante) };
    }

    function comprobanteRevisionPago(pago, datos, esCargoPenalidad) {
        const meta = elemento('div', 'haku-pago-comprobante');
        const campos = elemento('div', 'haku-pago-comprobante-campos');
        campos.append(
            esCargoPenalidad ? datoIncorporacion('Cargo indicado', money(pago.monto)) : datoIncorporacion('Medio', datos.medio),
            datoIncorporacion(esCargoPenalidad ? 'Fecha en Libro' : 'Fecha pago', datos.fecha)
        );
        meta.append(campos);
        if (datos.codigoMedio.startsWith('tarjeta_')) {
            const autorizacion = pago.bovtar || pago.codigo_autorizacion;
            if (pago.folio) campos.append(datoIncorporacion('Folio', pago.folio));
            if (autorizacion) campos.append(datoIncorporacion('Autorización', autorizacion));
            if (!pago.folio && !autorizacion) campos.append(datoIncorporacion('Folio / Autorización', 'Sin dato'));
        } else if (datos.codigoMedio.startsWith('webpay_')) {
            campos.append(datoIncorporacion('CodAut', datos.segundo[1]));
        } else if (datos.codigoMedio === 'airbnb_prepaid_card' && pago.desglose_airbnb) {
            const desglose = pago.desglose_airbnb;
            campos.append(datoIncorporacion('Pagó el huésped', money(desglose.total_viajero)));
            if (desglose.ganancias_anfitrion) campos.append(datoIncorporacion('Ganancias anfitrión', money(desglose.ganancias_anfitrion)));
        } else {
            const [etiqueta, valor] = datos.segundo;
            const glosa = etiqueta === 'Glosa' ? S.evidenciaTransferencia(pago)?.glosa_original : null;
            // El texto íntegro está disponible en el detalle de origen.
            if (etiqueta !== 'Detalle' || valor !== pago.texto_original) {
                const destino = etiqueta === 'Concepto' ? campos : meta;
                destino.append(datoIncorporacion(etiqueta, glosa || valor));
            }
        }
        return meta;
    }

    function panelAplicacionExistente(item,plan,aprobar) {
        const p=item.aplicacionExistente;
        const panel=elemento('details','haiku-incorporacion-aplicar-existente');
        panel.append(elemento('summary','','Aplicar pago existente'));
        const contenido=elemento('div','haku-aplicacion-contenido');
        const etiqueta=elemento('label','','Cargo de alojamiento de destino');
        const selector=elemento('select');selector.setAttribute('aria-label','Cargo de alojamiento de destino');
        if(p.cargos.length>1){const vacio=elemento('option','','Elige el cargo de alojamiento');vacio.value='';selector.append(vacio);}
        for(const cargo of p.cargos){const op=elemento('option','',cargo.concepto+' · '+money(cargo.saldo_cargo_esperado)+' pendientes');op.value=cargo.cargo_id;selector.append(op);}
        etiqueta.append(selector);contenido.append(etiqueta);
        contenido.append(elemento('p','haku-aplicacion-periodo',`CAB ${p.cabana} · ${fechaBreve(p.ingreso,true)} al ${fechaBreve(p.salida,true)}`));
        const datos=elemento('div','haiku-incorporacion-aplicar-existente-datos');contenido.append(datos);
        const confirmar=elemento('button','haiku-incorporacion-aprobar','Confirmar aplicación');confirmar.type='button';
        const actualizar=()=>{datos.replaceChildren();const c=p.cargos.find(c=>c.cargo_id===selector.value);confirmar.disabled=!c;
            if(!c){datos.append(elemento('p','','Hay varios destinos posibles. Elige el cargo antes de aplicar el dinero.'));return;}
            const monto=Math.min(p.disponible_esperado,c.saldo_cargo_esperado);
            datos.append(datoIncorporacion('Saldo del alojamiento',money(c.saldo_cargo_esperado)),
                datoIncorporacion('Pago disponible',money(p.disponible_esperado)),datoIncorporacion('Se aplicará',money(monto)),
                datoIncorporacion('Quedará sin aplicar',money(p.disponible_esperado-monto)));
        };
        selector.addEventListener('change',actualizar);actualizar();
        confirmar.addEventListener('click',()=>ejecutarAprobacionVisual(confirmar,async()=>{
            const c=p.cargos.find(c=>c.cargo_id===selector.value);if(!c)throw Error('Elige el cargo de alojamiento.');
            const cargoId=c.cargo_id,monto=Math.min(p.disponible_esperado,c.saldo_cargo_esperado);
            if(!(await root.HAIKU_DIALOGOS.confirmar(`Aplicar ${money(monto)} del pago registrado a ${c.concepto} · CAB ${p.cabana}. Saldo del cargo después de aplicar: ${money(c.saldo_cargo_esperado-monto)}. Importe sin aplicar: ${money(p.disponible_esperado-monto)}.`,
                {accion:'Aplicar pago existente',contexto:'Haku · Libro',peligro:false})))return;
            await aprobar.manualPago(plan,item.id,{tipo:'aplicar_pago_existente_v1',cargoId,confirmado:true,
                vigente:()=>panel.isConnected!==false,vistaVigente:()=>panel.isConnected!==false});
        },panel));
        const pie=elemento('footer','haku-aplicacion-pie');pie.append(confirmar);contenido.append(pie);panel.append(contenido);return panel;
    }

    function movimientosLibroIncorporacion(movimientos,plan) {
        const estados = {
            en_sistema: 'Ya existe en Proyecto H',
            nuevo_seguro: 'Pago nuevo seguro',
            revisar: 'Requiere revisión',
            diferente: 'Con diferencias'
        };
        const seccion = elemento('section', 'haiku-incorporacion-movimientos-libro');
        seccion.append(elemento('strong', 'haiku-incorporacion-movimientos-titulo', 'MOVIMIENTOS DEL LIBRO RELACIONADOS'));
        const lista = elemento('div', 'haiku-incorporacion-movimientos-lista');
        for (const movimiento of movimientos || []) {
            const pago = movimiento.pago || {};
            const item=plan?.items.find(i=>i.pagoLibro===pago&&!i.id.endsWith(':comprobante'));
            const estado=item?.categoria==='dudosos'?'revisar':movimiento.estado;
            const datos = datosPagoIncorporacion(pago);
            const tarjeta = elemento('div', `haiku-incorporacion-movimiento haiku-incorporacion-movimiento--${estado || 'revisar'}`);
            const cabecera = elemento('div', 'haiku-incorporacion-movimiento-cabecera');
            cabecera.append(
                elemento('strong', 'haiku-incorporacion-movimiento-monto', money(pago.monto)),
                elemento('span', 'haiku-incorporacion-movimiento-estado', estados[estado] || 'Requiere revisión')
            );
            const meta = elemento('div', 'haiku-incorporacion-meta-item haiku-incorporacion-meta-item--movimiento-libro');
            meta.append(
                datoIncorporacion('Medio', datos.medio),
                datoIncorporacion(datos.segundo[0], datos.segundo[1]),
                datoIncorporacion('Fecha pago', datos.fecha)
            );
            tarjeta.append(cabecera, meta);
            if(item?.pagoYaRegistrado&&item.aviso)tarjeta.append(elemento('p','haiku-incorporacion-propuesta',item.aviso));
            if (pago.concepto && datos.segundo[0] !== 'Concepto') {
                tarjeta.append(elemento('p', 'haiku-incorporacion-movimiento-concepto', 'Concepto: ' + pago.concepto));
            }
            if (movimiento.diferencias?.length) {
                tarjeta.append(elemento('p', 'haiku-incorporacion-movimiento-diferencias', movimiento.diferencias.join(' · ')));
            }
            lista.append(tarjeta);
        }
        if (!lista.children.length) {
            lista.append(elemento('p', 'haiku-incorporacion-movimientos-vacio', 'Sin movimientos financieros relacionados en esta consulta.'));
        }
        seccion.append(lista);
        return seccion;
    }

    function valorCambioIncorporacion(campo, valor, compacto) {
        if (valor === null || valor === undefined || valor === '') return 'sin dato';
        if (compacto) {
            if (campo === 'Estado de estadía' || campo === 'Estado de reserva')
                return root.HAIKU_RESERVA_ESTADO_MANUAL_V1?.etiqueta(valor) || String(valor);
            if (campo === 'Cabaña') return `CAB ${valor}`;
            if (campo === 'Check-In' || campo === 'Check-Out') return fechaBreve(valor, true);
            if (campo === 'Tipo de estadía') return ({ full_day:'Full Day', fullday:'Full Day', alojamiento:'Alojamiento' })[valor] || String(valor);
        }
        if (campo === 'Fecha de pago') {
            const fecha = fechaCalendarioChile(valor);
            if (/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return fechaBreve(fecha, true);
        }
        return String(valor);
    }

    function listaCambiosIncorporacion(item, titulo = null, compacta = false) {
        if (!item.cambios?.length) return null;
        const contenedor = elemento('div', compacta ? 'haku-actualizacion-libro__detalle' : titulo ? 'haiku-incorporacion-cambios-propuestos' : '');
        if (titulo) contenedor.append(elemento('strong', 'haiku-incorporacion-cambios-titulo', titulo));
        const cambios = elemento('ul','haiku-incorporacion-cambios');
        const detallesNotas = [];
        if (compacta) cambios.setAttribute('role', 'list');
        const bloqueNotas = (tituloBloque, fragmentos, clase, retiradas) => {
            const bloque = elemento('section', `haiku-incorporacion-notas-fuente ${clase}`);
            if (tituloBloque) bloque.append(elemento('h4', '', tituloBloque));
            if (!fragmentos.length) bloque.append(elemento('p', 'haiku-incorporacion-notas-vacio', 'Sin información.'));
            else {
                const lista = elemento('ul');
                for (const fragmento of fragmentos) {
                    const nota = elemento('li', '', fragmento);
                    if (retiradas?.has(fragmento)) nota.append(elemento('span', 'haku-actualizacion-libro__nota-retirada', ' Se retira'));
                    lista.append(nota);
                }
                bloque.append(lista);
            }
            return bloque;
        };
        for (const c of item.cambios) {
            if (c.campo === 'Notas y detalles del Libro') {
                const actuales = fragmentosObservaciones(c.anterior);
                const clavesActuales = new Set(actuales.map(claveFragmentoObservacion));
                const propuestas = fragmentosObservaciones(c.libro);
                const nuevas = propuestas.filter(x => !clavesActuales.has(claveFragmentoObservacion(x)));
                const notas = elemento('details', 'haiku-incorporacion-notas-comparacion');
                const contenido = elemento('div', 'haiku-incorporacion-notas-contenido');
                const retiradas = new Set();
                if (compacta) {
                    const clavesPropuestas = new Set(propuestas.map(claveFragmentoObservacion));
                    for (const nota of actuales) {
                        if (!clavesPropuestas.has(claveFragmentoObservacion(nota))) retiradas.add(nota);
                    }
                }
                const cuenta = [
                    nuevas.length ? `${nuevas.length} añadida${nuevas.length === 1 ? '' : 's'}` : '',
                    retiradas.size ? `${retiradas.size} retirada${retiradas.size === 1 ? '' : 's'}` : ''
                ].filter(Boolean).join(' · ');
                const resumen = compacta ? ['Notas del Libro', cuenta].filter(Boolean).join(' · ') : c.campo;
                if (!compacta || actuales.length) contenido.append(
                    bloqueNotas('Proyecto H actual', actuales, 'haiku-incorporacion-notas-fuente--actual', retiradas));
                if (!compacta || nuevas.length) contenido.append(
                    bloqueNotas(compacta && !actuales.length ? '' : 'Notas nuevas del Libro', nuevas, 'haiku-incorporacion-notas-fuente--libro'));
                if (compacta && !nuevas.length && !retiradas.size) contenido.append(
                    bloqueNotas('Libro propuesto', propuestas, 'haiku-incorporacion-notas-fuente--libro'));
                notas.append(elemento('summary','',resumen),contenido);
                if (compacta) detallesNotas.push(notas);
                else {
                    const fila = elemento('li');
                    fila.append(notas);
                    cambios.append(fila);
                }
                continue;
            }
            const anterior = valorCambioIncorporacion(c.campo, c.anterior, compacta);
            const propuesto = valorCambioIncorporacion(c.campo, c.libro, compacta);
            const fila = elemento('li', compacta ? 'haku-actualizacion-libro__cambio' : '');
            const flecha = elemento('span','haku-cambio-flecha','→');
            if (compacta) {
                fila.setAttribute('aria-label', `${c.campo}. Proyecto H: ${anterior}. Libro: ${propuesto}.`);
                flecha.setAttribute('aria-hidden','true');
            }
            fila.append(elemento('strong','haku-cambio-campo',c.campo + (compacta ? '' : ':')),
                elemento('span','haku-cambio-actual',anterior), flecha, elemento('span','haku-cambio-libro',propuesto));
            cambios.append(fila);
        }
        if (cambios.children.length) {
            if (compacta) {
                const columnas = elemento('div','haku-actualizacion-libro__columnas');
                columnas.setAttribute('aria-hidden','true');
                columnas.append(...['Campo','Proyecto H','Libro'].map(c => elemento('span','',c)));
                const datos = elemento('div','haku-actualizacion-libro__valores');
                datos.append(columnas,cambios);
                contenedor.append(datos);
            } else contenedor.append(cambios);
        }
        contenedor.append(...detallesNotas);
        return contenedor;
    }

    function periodoActualizacion(periodo) {
        const [inicio, fin] = String(periodo || '').split(' → ');
        if (!fin || inicio === fin) return inicio;
        if (/^\d{2}\/\d{2}\/\d{2}$/.test(inicio) && /^\d{2}\/\d{2}\/\d{2}$/.test(fin) && inicio.slice(-2) === fin.slice(-2))
            return `${inicio.slice(0,5)}–${fin}`;
        return periodo;
    }

    function presentacionIncorporacion(item) {
        const partes = String(item.texto || "").split(" · ");
        const esReserva = /^CAB\s/i.test(partes[0] || "");
        const estadias = item.payload?.estadias || [];
        const reserva = item.payload?.reserva;
        const titular = reserva?.titular_nombre || (esReserva ? partes[1] : partes[0]) || "Sin titular";
        const cabana = esReserva ? partes[0] : partes.find(p => /^CAB\s/i.test(p));
        const monto = !esReserva ? partes.find(p => /^\$|monto no determinado/i.test(p)) : null;
        const concepto = !esReserva ? partes[3] : null;
        const periodo = esReserva && partes[2] ? partes[2].replace(/\d{4}-\d{2}-\d{2}/g, fechaBreve) : null;
        const tipo = esReserva ? partes[3] : null;
        const etiquetasEstado = {
            nuevas: "Crear reserva", estadias: "Añadir estadía", asociadas: "Ya asociada", actualizaciones: "Actualizar con Libro",
            pagos: "Pago preparado", dudosos: "Revisar pago", pendientes: "Pendiente", omitidos: "Omitido", cambios_detectados: "Listo"
        };
        let detalle = "";
        if (item.categoria === 'actualizaciones') detalle = 'El Libro tiene prioridad: se guardarán estos cambios sólo al confirmar.';
        if (item.categoria === "nuevas") detalle = `Se propone una sola reserva con ${estadias.length} estadía${estadias.length === 1 ? "" : "s"}. Estado: ${[...new Set(estadias.map(e => e.datos.estado_estadia || 'pendiente'))].join(', ')}.`;
        if (item.categoria === "estadias") detalle = `Se propone añadir ${estadias.length} estadía${estadias.length === 1 ? "" : "s"} a la reserva existente.`;
        if (item.categoria === "asociadas") detalle = "La reserva ya está asociada. No se creará otra.";
        if (item.categoria === "pagos") detalle = item.payload?.reserva_ref ? "Se asociará cuando se cree la reserva seleccionada." : "Pago listo para incorporar.";
        if (item.categoria === "dudosos" && !item.motivos.length) detalle = "Este movimiento necesita revisión antes de poder prepararse.";
        if (item.categoria === "pendientes") detalle = "No se incorporará mientras siga pendiente.";
        if (item.categoria === "omitidos") detalle = item.pagoYaRegistrado ? "El pago ya está registrado en Proyecto H." :
            /Ya existe un pago/i.test(item.texto) ? "Ya existe un pago con este identificador." :
            /estadías ya existen/i.test(item.texto) ? "La estadía ya existe en Proyecto H." : "Se omitió para evitar un posible duplicado.";
        let estado = item.etapaSiguiente ? 'Paso 2 · después del titular' :
            item.pagoYaRegistrado && item.categoria === 'omitidos' ? 'Ya registrado' : etiquetasEstado[item.categoria] || "Revisar";
        if (item.transferenciaRepartida) {
            estado = 'Transferencia repartida';
        } else if (item.pagoLibro?.airbnb_liquidacion_pendiente) {
            estado = 'Liquidación pendiente';
        } else if (item.ampliacionJacuzzi) {
            estado = 'Ampliar Jacuzzi';
            detalle = 'Primero actualiza la misma Jacuzzi para reflejar las personas extra y generar el saldo correcto. Después revisa el segundo pago; el primero se conserva.';
        } else if(item.penalidadComprobanteRegistrado){
            estado='Comprobante registrado';detalle='El pago ya existe. Revisa sus aplicaciones; no se volverá a registrar ni se cambiará el ajuste.';
        } else if (item.penalidadPagoPendiente) {
            estado = item.categoria==='pagos' ? 'Pago de penalidad preparado' : 'Aprobar pago de penalidad';
            detalle = item.categoria==='pagos'
                ? 'Comprobante aprobado. Confirma la incorporación para registrar el abono en Proyecto H.'
                : 'El Libro acredita un comprobante recibido. Revisa el cargo destino y aprueba el pago por separado del ajuste.';
        } else if (item.penalidadRegistrada) {
            estado = 'Penalidad registrada';
            detalle = 'El cargo del 10% ya está guardado en Proyecto H. Su abono sigue pendiente de comprobar; no se genera un pago nuevo.';
        } else if (item.pagoLibro?.tipo_movimiento === 'penalidad') {
            estado = 'Revisar penalidad';
            detalle = item.penalidadComparacion?.estado==='revision'?'Revisa las diferencias del ajuste ya registrado. El comprobante de pago se evalúa por separado.':
                'Es un cargo por confirmar, no un pago. Elige Modificación o Cancelación y revisa el importe antes de aplicar el ajuste.';
        }
        if (item.etapaSiguiente) detalle = 'Primero se guardarán el titular y RUT del Libro. Haku revalidará Proyecto H y habilitará este pago en el paso siguiente.';
        return { titular, cabana, monto, concepto, periodo, tipo, estado, detalle, estadias, reserva };
    }

    async function ejecutarAprobacionVisual(boton, accion, contenedor, textoProgreso = "Aprobando…") {
        if (boton.disabled) return;
        const etiqueta = boton.textContent;
        boton.disabled = true;
        boton.textContent = textoProgreso;
        boton.setAttribute("aria-busy", "true");
        try {
            await accion();
        } catch (error) {
            contenedor.append(elemento("p", "haiku-incorporacion-error", "No se pudo aprobar: " + (error.message || "error desconocido")));
        } finally {
            if (boton.isConnected !== false) {
                boton.disabled = false;
                boton.textContent = etiqueta;
                boton.removeAttribute?.("aria-busy");
            }
        }
    }

    function evidenciaServicioManualPago(item, aplicacion) {
        const alias = {huevos:'huevos?',pan:'pan(?:es)?',queque:'queques?'}[aplicacion?.concepto_canon];
        if (!alias) return {cantidad:null,fecha:''};
        const padre = item.pagoLibro, fuente = padre.aplicaciones_libro?.[aplicacion.indice] || padre;
        const cantidades = new Set(); let ambigua = false;
        for (const texto of new Set([fuente.concepto,fuente.texto_original || padre.texto_original].filter(Boolean))) {
            const matches = Array.from(String(texto).matchAll(new RegExp(`\\b([1-9]\\d*)\\s+${alias}\\b`,'gi')))
                .filter(m => !/[\d$.,-]/.test(texto[m.index-1] || '') &&
                    !/(?:\$|\b(?:folio|bovtar|bove|codaut|total|monto|precio)\s*:?)\s*$/i.test(texto.slice(0,m.index)));
            if (matches.length > 1) ambigua = true;
            matches.forEach(m => cantidades.add(Number(m[1])));
        }
        const cantidad = !ambigua && cantidades.size === 1 ? [...cantidades][0] : null;
        const campos = [fuente.fecha_comprobante,fuente.fecha_movimiento,fuente.origen?.fechaISO,fuente.origen?.fecha].filter(Boolean);
        if (!campos.length) campos.push(...[fuente.fecha_bloque,aplicacion.fecha].filter(Boolean));
        const fechas = campos.map(v => {
            const t = String(v).trim(), m = t.match(/^(\d{2})[-/](\d{2})[-/](\d{4})$/);
            const iso = m ? `${m[3]}-${m[2]}-${m[1]}` : t;
            return /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number.isFinite(Date.parse(iso)) &&
                new Date(iso).toISOString().slice(0,10) === iso ? iso : null;
        });
        return {cantidad:Number.isSafeInteger(cantidad) && cantidad > 0 ? cantidad : null,
            fecha:fechas.length && fechas.every(Boolean) && new Set(fechas).size === 1 ? fechas[0] : ''};
    }

    // Estado de presentación, separado de decisiones, aprobaciones y payloads.
    const revisionesVisualesManualPago = new WeakMap();

    function continuarVistaManualPago(anterior, nuevo, id, accion) {
        if (accion.tipo === DEFINIR_MEDIO_PAGO || nuevo.revisionManualCancelada) return;
        const item = nuevo.items.find(i => i.id === id);
        if (!item?.manualPago) return;
        const previa = revisionesVisualesManualPago.get(anterior);
        const faltan = item.manualPago.aplicaciones.some(a => a.estado === 'sin_destino');
        const aprobado = item.categoria === 'pagos' && item.payload?.aprobado_manualmente === true && !item.motivos.length;
        revisionesVisualesManualPago.set(nuevo, {itemId:id,activo:true,
            paso:faltan ? 'servicio' : accion.tipo === 'crear_servicio_faltante' ? 'confirmar' : aprobado ? 'aprobado' : 'confirmar',
            catalogo:previa?.catalogo || []});
    }

    function iconoRevisionManual(nombre) {
        const img = elemento('img','haiku-manual-icono');
        img.src = './assets/icons/haku-pagos-manual/' + nombre + '.svg';
        const lado = {card:18,info:20,check:20}[nombre];
        img.width = lado; img.height = lado;
        img.alt = ''; img.setAttribute('aria-hidden','true');
        return img;
    }

    function fechaRevisionManual(valor) {
        const fecha = String(valor || '').slice(0,10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha)) return '';
        const [ano,mes,dia] = fecha.split('-');
        return dia + ' ' + ['ene','feb','mar','abr','may','jun','jul','ago','sep','oct','nov','dic'][Number(mes)-1] + ' ' + ano;
    }

    function filaRevisionManual(etiqueta, valor, clase = '') {
        const fila = elemento('div','haiku-manual-fila ' + clase);
        fila.append(elemento('span','',etiqueta),elemento('strong','',valor));
        return fila;
    }

    function resumenRevisionManual(item, p, compacto = false) {
        const tarjeta = elemento('section','haiku-manual-resumen haiku-manual-resumen--pago' + (compacto ? ' haiku-manual-resumen--confirmado' : ''));
        const cabecera = elemento('div','haiku-manual-fila');
        cabecera.append(elemento('strong','',p.titular),elemento('span','haiku-manual-badge','CAB ' + p.cabana));
        const montos = elemento('div','haiku-manual-fila haiku-manual-monto-medio');
        const medio = elemento('span','haiku-manual-medio');
        medio.append(iconoRevisionManual('card'),elemento('span','',datosPagoIncorporacion(item.pagoLibro).medio));
        montos.append(elemento('strong','haiku-manual-monto',money(item.pagoLibro.monto).replace(/\s*CLP$/,'')),medio);
        tarjeta.append(cabecera,elemento('p','haiku-manual-caption','Check-in · ' + fechaRevisionManual(p.ingreso)));
        if (!compacto) tarjeta.append(montos);
        return tarjeta;
    }

    function destinosRevisionManual(item, p, plan, compacto = false) {
        const contenedor = elemento('section','haiku-manual-destinos');
        if (!compacto) contenedor.append(elemento('h4','haiku-manual-ceja','DESTINO DEL PAGO'));
        const comp = contextoVisualPlanes.get(plan);
        for (const a of p.aplicaciones) {
            const servicio = a.cargo?.servicio || comp?.snapshot?.finanzas?.servicios?.find(s => s.id === a.cargo?.servicio_id);
            const tarjeta = elemento('div',compacto ? 'haiku-manual-servicio-confirmado haiku-manual-divider' : 'haiku-manual-destino');
            const nombre = elemento('div','haiku-manual-fila');
            const etiqueta = servicio?.catalogo_servicios?.nombre || a.cargo?.concepto || a.concepto;
            nombre.append(elemento('strong','',etiqueta));
            if (!compacto) nombre.append(elemento('strong','haiku-manual-destino-monto',money(a.monto)));
            else if (a.estado === 'destino_unico') nombre.append(iconoRevisionManual('check'));
            tarjeta.append(nombre);
            if (servicio) {
                const unidad = servicio.catalogo_servicios?.unidad;
                tarjeta.append(elemento('p','haiku-manual-caption',[
                    fechaRevisionManual(servicio.fecha_servicio),
                    servicio.cantidad != null ? String(servicio.cantidad) + (unidad ? ' ' + unidad : ' · cantidad') : ''
                ].filter(Boolean).join(' · ')));
            }
            if (!compacto && a.concepto && a.concepto !== etiqueta)
                tarjeta.append(elemento('p','haiku-manual-caption','Libro · ' + a.concepto));
            contenedor.append(tarjeta);
        }
        return contenedor;
    }

    function evidenciaRevisionManual(item, titulo) {
        const evidencia = elemento('details','haiku-manual-evidencia');
        evidencia.append(elemento('summary','',titulo),
            elemento('p','haiku-manual-caption','Origen ' + source(item.pagoLibro.origen)),
            elemento('pre','',item.pagoLibro.texto_original));
        return evidencia;
    }

    function comprobanteRevisionManual(item) {
        const p = item.pagoLibro, bloque = elemento('section','haiku-manual-comprobante');
        bloque.append(elemento('h4','haiku-manual-ceja','COMPROBANTE'));
        const ids = elemento('div','haiku-manual-dos-columnas');
        for (const [etiqueta,valor] of [['Folio',p.folio],['Autorización',p.codigo_autorizacion]]) {
            if (!valor) continue;
            const dato = elemento('div','haiku-manual-identificador');
            dato.append(elemento('span','',etiqueta),elemento('strong','',valor)); ids.append(dato);
        }
        bloque.append(ids);
        for (const [etiqueta,valor] of [['BOVE',p.bove],['BOVTAR',p.bovtar],['Fecha del pago',fechaRevisionManual(p.fecha_comprobante)]]) {
            if (valor) bloque.append(filaRevisionManual(etiqueta,valor));
        }
        bloque.append(evidenciaRevisionManual(item,'Ver origen · ' + source(p.origen)));
        return bloque;
    }

    function avisoRevisionManual(titulo, texto, tono = 'seguro') {
        const aviso = elemento('div','haiku-manual-aviso haiku-manual-aviso--' + tono);
        const contenido = elemento('div');
        contenido.append(elemento('strong','',titulo),elemento('p','',texto));
        aviso.append(iconoRevisionManual(tono === 'seguro' ? 'check' : 'info'),contenido);
        return aviso;
    }

    function panelConfirmacionAirbnb(item,plan,aprobar) {
        const p = item.manualPago, decision = item.decisionPagoManual;
        const aprobado = item.categoria === 'pagos' && item.payload?.aprobado_manualmente === true && !item.motivos.length;
        const bloque = elemento('div','haiku-incorporacion-manual-pago');
        const abrir = elemento('button','haiku-incorporacion-manual-accion','Aprobación manual'); abrir.type = 'button';
        const panel = elemento('section','haiku-incorporacion-manual-pago-panel');
        const revision = {itemId:item.id,activo:revisionesVisualesManualPago.get(plan)?.itemId === item.id &&
            revisionesVisualesManualPago.get(plan)?.activo === true};
        panel.hidden = !revision.activo; panel.dataset.paso = aprobado ? 'aprobado' : '1';
        abrir.setAttribute('aria-expanded',String(revision.activo));
        const contenido = elemento('div','haiku-manual-contenido'), pie = elemento('footer','haiku-manual-pie');
        const boton = (texto,clase,accion) => {
            const b = elemento('button','haiku-incorporacion-manual-accion ' + clase,texto); b.type = 'button';
            if (accion) b.addEventListener('click',accion); return b;
        };
        let versionRevision = 0, fecha, referencia, confirmacion, guardar, validar;
        const cerrar = () => {
            versionRevision++; revision.activo = false; panel.hidden = true; abrir.setAttribute('aria-expanded','false');
            if (fecha) fecha.value = '';
            if (referencia) referencia.value = item.pagoLibro.referencia_externa || '';
            if (confirmacion) confirmacion.checked = false;
            validar?.();
        };
        abrir.addEventListener('click',() => {
            if (revision.activo) { cerrar(); return; }
            revision.activo = true; panel.hidden = false; abrir.setAttribute('aria-expanded','true');
            revisionesVisualesManualPago.set(plan,revision);
        });
        const cabecera = elemento('header','haiku-manual-cabecera');
        cabecera.append(elemento('span','haiku-manual-badge' + (aprobado ? '' : ' haiku-manual-badge--revision'),aprobado ? 'Listo para incorporar' : 'Revisión manual'),
            elemento('h3','',aprobado ? 'Confirmación Airbnb completada' : 'Completar confirmación Airbnb'),
            elemento('p','',aprobado ? 'El pago se registrará al confirmar la incorporación.' :
                'Completa la fecha real a partir del correo de confirmación del pago.'));
        contenido.append(cabecera,resumenRevisionManual(item,p));
        const ajusteTarifa = plan.items.find(i => i.payload?.tipo === 'tarifa_airbnb_libro' && item.dependeDe.includes(i.id))?.payload;
        if (ajusteTarifa) contenido.append(filaRevisionManual('Alojamiento según el Libro',
            money(ajusteTarifa.total_actual) + ' → ' + money(ajusteTarifa.total_objetivo)));
        if (aprobado) {
            contenido.append(filaRevisionManual('Fecha real del pago',fechaRevisionManual(decision.fechaPago)),
                filaRevisionManual('Referencia Airbnb / externa',decision.referenciaExterna || 'No proporcionada'),
                evidenciaRevisionManual(item,'Ver detalle económico y origen del Libro'),
                avisoRevisionManual('Confirmación recibida','Disponible en Pagos preparados. El pago aún no se ha registrado.'));
            pie.append(boton('Volver a revisión','haiku-manual-primario',cerrar));
        } else {
            contenido.append(evidenciaRevisionManual(item,'Ver detalle económico y origen del Libro'));
            const formulario = elemento('div','haiku-manual-formulario haiku-manual-formulario--airbnb');
            const campo = (texto,tipo) => {
                const label = elemento('label','haiku-incorporacion-manual-campo',texto), input = elemento('input');
                input.type = tipo; label.append(input); formulario.append(label); return input;
            };
            // Siempre vacía: ninguna fecha del Libro, de la reserva o del reloj
            // constituye la confirmación posterior aportada por el operador.
            fecha = campo('Fecha real del pago *','date'); fecha.value = ''; fecha.required = true;
            referencia = campo('Referencia Airbnb / externa (opcional, sólo si existe en el correo)','text');
            referencia.value = item.pagoLibro.referencia_externa || '';
            confirmacion = campo(item.pagoLibro.desglose_airbnb
                ? 'El comprobante de Airbnb confirma el abono de ' + money(item.pagoLibro.monto)
                : 'He recibido la confirmación de pago de Airbnb','checkbox');
            confirmacion.required = true;
            const aviso = elemento('p','haiku-manual-validacion'); aviso.setAttribute('role','status'); aviso.setAttribute('aria-live','polite');
            guardar = boton('Completar confirmación Airbnb','haiku-manual-primario');
            let guardando = false;
            validar = () => { guardar.disabled = guardando || !fechaConfirmacionAirbnbValida(fecha.value) || !confirmacion.checked; };
            for (const input of [fecha,confirmacion]) { input.addEventListener('input',validar); input.addEventListener('change',validar); }
            guardar.addEventListener('click',async () => {
                validar(); if (guardar.disabled) return;
                guardando = true; validar(); aviso.textContent = 'Revalidando Proyecto H…';
                const version = versionRevision;
                try { await aprobar.manualPago(plan,item.id,{tipo:CONFIRMACION_AIRBNB,fecha:fecha.value,
                    referencia:referencia.value,confirmacionRecibida:confirmacion.checked,
                    vigente:() => revision.activo && versionRevision === version}); }
                catch (e) { aviso.textContent = e.message; guardando = false; validar(); }
            });
            validar(); contenido.append(formulario,aviso);
            pie.append(filaRevisionManual('Total a preparar',money(item.pagoLibro.monto)),guardar,
                boton('Cancelar revisión','haiku-manual-secundario',cerrar));
        }
        panel.append(contenido,pie); bloque.append(abrir,panel); return bloque;
    }

    function panelDefinirMedioPago(item,plan,aprobar,cambiar = false) {
        const p = item.resolucionMedio || item.manualPago;
        const bloque = elemento('div','haiku-incorporacion-manual-pago');
        const abrir = elemento('button','haiku-incorporacion-manual-accion',cambiar ? 'Cambiar medio de pago' : 'Aprobación manual');
        abrir.type = 'button'; abrir.setAttribute('aria-expanded','false');
        const panel = elemento('section','haiku-incorporacion-manual-pago-panel'); panel.hidden = true; panel.dataset.paso = 'medio';
        const contenido = elemento('div','haiku-manual-contenido'), pie = elemento('footer','haiku-manual-pie');
        const cabecera = elemento('header','haiku-manual-cabecera');
        cabecera.append(elemento('h3','','Definir medio de pago'),
            elemento('p','haiku-manual-caption',cambiar ? 'Selecciona el medio acreditado por el comprobante. El cambio requiere una nueva aprobación del pago.' :
                'Selecciona el medio acreditado por el comprobante. Después podrás aprobar el pago.'));
        contenido.append(cabecera,resumenRevisionManual(item,p));
        const evidencia = evidenciaRevisionManual({...item,pagoLibro:p.original},'Evidencia original del Libro');
        const campo = elemento('label','haiku-incorporacion-manual-campo'); campo.append(elemento('span','','Medio de pago'));
        const selector = elemento('select'); selector.setAttribute('aria-label','Medio de pago'); selector.required = true;
        const vacio = elemento('option','','Selecciona un medio'); vacio.value = ''; selector.append(vacio);
        for (const [valor,etiqueta] of Object.entries(root.HAIKU_LIBRO_PAGOS_CANON_V1.mediosCanonicos)) {
            const opcion = elemento('option','',etiqueta); opcion.value = valor; selector.append(opcion);
        }
        selector.value = ''; campo.append(selector); contenido.append(campo,evidencia);
        const aviso = elemento('p','haiku-manual-validacion'); aviso.setAttribute('role','status'); contenido.append(aviso);
        const confirmar = elemento('button','haiku-incorporacion-manual-accion haiku-manual-primario','Confirmar medio y revalidar');
        confirmar.type = 'button'; confirmar.disabled = true;
        const cancelar = elemento('button','haiku-incorporacion-manual-accion haiku-manual-secundario','Cancelar revisión'); cancelar.type = 'button';
        let activo = false, guardando = false;
        const cerrar = () => {activo = false; panel.hidden = true; selector.value = ''; confirmar.disabled = true; abrir.setAttribute('aria-expanded','false');};
        abrir.addEventListener('click',() => {
            if (activo) cerrar(); else {activo = true; panel.hidden = false; abrir.setAttribute('aria-expanded','true');}
        });
        cancelar.addEventListener('click',cerrar);
        selector.addEventListener('change',() => {confirmar.disabled = guardando || !Object.hasOwn(root.HAIKU_LIBRO_PAGOS_CANON_V1.mediosCanonicos,selector.value);});
        confirmar.addEventListener('click',async () => {
            if (guardando || confirmar.disabled || !activo) return;
            guardando = true; confirmar.disabled = true; selector.disabled = true; confirmar.setAttribute('aria-busy','true');
            try {await aprobar.manualPago(plan,item.id,{tipo:DEFINIR_MEDIO_PAGO,medio:selector.value,vigente:() => activo});}
            catch (e) {aviso.textContent = e.message;}
            finally {guardando = false; selector.disabled = false; confirmar.disabled = !activo || !selector.value; confirmar.removeAttribute?.('aria-busy');}
        });
        pie.append(confirmar,cancelar); panel.append(contenido,pie); bloque.append(abrir,panel); return bloque;
    }

    function panelRevisionAdminPago(item,plan,aprobar) {
        const p = item.manualPago, d = item.decisionPagoManual;
        const aprobado = item.categoria === 'pagos' && d?.tipo === REVISION_ADMIN_PAGO;
        const bloque = elemento('div','haiku-incorporacion-manual-pago');
        const abrir = elemento('button','haiku-incorporacion-manual-accion','Aprobación manual'); abrir.type = 'button';
        const panel = elemento('section','haiku-incorporacion-manual-pago-panel');
        const revision = {itemId:item.id,activo:revisionesVisualesManualPago.get(plan)?.itemId === item.id &&
            revisionesVisualesManualPago.get(plan)?.activo === true};
        panel.hidden = !revision.activo; panel.dataset.paso = aprobado ? 'aprobado' : '1';
        abrir.setAttribute('aria-expanded',String(revision.activo));
        const contenido = elemento('div','haiku-manual-contenido'), pie = elemento('footer','haiku-manual-pie');
        const cabecera = elemento('header','haiku-manual-cabecera');
        cabecera.append(elemento('span','haiku-manual-badge',aprobado ? 'Listo para incorporar' : 'Revisión del administrador'),
            elemento('h3','',p.caso === 'efectivo_servicio' ? 'Confirmar pago en efectivo' : 'Confirmar cabaña del pago'),
            elemento('p','',p.titular + ' · Cabaña ' + p.cabana + ' · ' + money(item.pagoLibro.monto)),
            elemento('p','',p.caso === 'efectivo_servicio' ? 'El efectivo se asociará al servicio pendiente indicado.' :
                'El concepto indica cabaña ' + p.cabConcepto + '. Confirma que este abono corresponde a cabaña ' + p.cabana + '.'));
        contenido.append(cabecera,elemento('p','', 'Fecha del pago: ' + fechaRevisionManual(item.pagoLibro.fecha_comprobante)),
            evidenciaRevisionManual(item,'Ver evidencia original'));
        for (const a of p.aplicaciones) contenido.append(elemento('p','',
            (a.cargo?.concepto || a.concepto || 'Servicio') + ' · ' + money(a.monto)));
        const aviso = elemento('p','haiku-manual-validacion'); aviso.setAttribute('role','status');
        let motivo, check, guardar, ocupado = false, version = 0;
        const cerrar = () => { version++; revision.activo = false; panel.hidden = true; abrir.setAttribute('aria-expanded','false');
            if(check) check.checked = false; validar(); };
        const validar = () => { if(guardar) guardar.disabled = ocupado || !!p.bloqueo || !check.checked ||
            motivo.value.trim().length < 8 || motivo.value.trim().length > 500; };
        abrir.addEventListener('click',() => { if(revision.activo) cerrar(); else {revision.activo = true; panel.hidden = false;
            abrir.setAttribute('aria-expanded','true'); revisionesVisualesManualPago.set(plan,revision);} });
        if(aprobado) contenido.append(avisoRevisionManual('Revisión confirmada',
            d.auditoria.motivo + '. El pago aún debe registrarse mediante la confirmación final de incorporación.'));
        else {
            const label = elemento('label','haiku-incorporacion-manual-campo','Motivo de la confirmación');
            motivo = elemento('input'); motivo.type = 'text'; motivo.value = ''; motivo.maxLength = 500;
            motivo.setAttribute('aria-label','Motivo de la confirmación'); label.append(motivo); contenido.append(label);
            const aceptar = elemento('label','haiku-incorporacion-manual-campo'); check = elemento('input'); check.type = 'checkbox';
            check.setAttribute('aria-label','Confirmo la recepción y el destino del pago');
            aceptar.append(check,elemento('span','',p.caso === 'efectivo_servicio' ?
                'Confirmo que se recibió este efectivo y corresponde al servicio indicado.' :
                'Confirmo que se recibió esta transferencia y corresponde a cabaña ' + p.cabana + '.'));
            contenido.append(aceptar); guardar = elemento('button','haiku-incorporacion-manual-accion haiku-manual-primario','Confirmar revisión'); guardar.type = 'button';
            motivo.addEventListener('input',validar); check.addEventListener('change',validar);
            aviso.textContent = p.bloqueo || '';
            guardar.addEventListener('click',async () => {
                if(guardar.disabled || !revision.activo || ocupado) return;
                ocupado = true; validar(); const vigente = version;
                try { await aprobar.manualPago(plan,item.id,{tipo:REVISION_ADMIN_PAGO,motivo:motivo.value.trim(),confirmado:check.checked,cabana:p.cabana,
                    vigente:() => revision.activo && version === vigente && bloque.isConnected !== false}); }
                catch(e) { if(version === vigente && bloque.isConnected !== false) aviso.textContent = e.message; }
                finally { ocupado = false; validar(); }
            });
            pie.append(guardar); validar();
        }
        const volver = elemento('button','haiku-incorporacion-manual-accion haiku-manual-secundario','Volver a pagos'); volver.type = 'button';
        volver.addEventListener('click',cerrar); pie.append(volver); contenido.append(aviso);
        panel.append(contenido,pie); bloque.append(abrir,panel); return bloque;
    }

    function panelAprobacionManualPago(item, plan, aprobar) {
        if (item.manualPago.tipo === REVISION_ADMIN_PAGO) return panelRevisionAdminPago(item,plan,aprobar);
        if (item.manualPago.tipo === DEFINIR_MEDIO_PAGO) return panelDefinirMedioPago(item,plan,aprobar);
        if (item.manualPago.tipo === CONFIRMACION_AIRBNB) return panelConfirmacionAirbnb(item,plan,aprobar);
        const p = item.manualPago, bloque = elemento('div','haiku-incorporacion-manual-pago');
        let versionRevision = 0;
        let revision = revisionesVisualesManualPago.get(plan);
        if (revision?.itemId !== item.id) revision = {itemId:item.id,activo:false,catalogo:[]};
        const confirmado = revision.paso === 'aprobado';
        const servicioFaltante = p.tipo === 'crear_servicio_faltante';
        const distribucion = p.tipo === 'distribucion_comprobante' && !p.distribucionConfirmada;
        const abrir = elemento('button','haiku-incorporacion-manual-accion','Aprobación manual');
        abrir.type = 'button'; abrir.setAttribute('aria-expanded',String(revision.activo));
        const panel = elemento('section','haiku-incorporacion-manual-pago-panel'); panel.hidden = !revision.activo;
        panel.dataset.paso = confirmado ? 'aprobado' : servicioFaltante || distribucion ? '1' : '2';
        const contenido = elemento('div','haiku-manual-contenido'), pie = elemento('footer','haiku-manual-pie');
        const boton = (texto,clase,accion) => {
            const b = elemento('button','haiku-incorporacion-manual-accion ' + clase,texto);
            b.type = 'button'; if (accion) b.addEventListener('click',accion); return b;
        };
        const cerrarPanel = () => {
            versionRevision++;
            revision.activo = false; panel.hidden = true; abrir.setAttribute('aria-expanded','false');
            for (const input of panel.querySelectorAll('input')) if (input.type === 'checkbox') input.checked = false;
        };
        const estado = elemento('div','haiku-manual-estado');
        estado.append(elemento('span','haiku-manual-badge' + (panel.dataset.paso === '1' ? ' haiku-manual-badge--revision' : ''),
            confirmado ? 'Pago seguro' : panel.dataset.paso === '1' ? 'Revisión manual' : 'Listo para confirmar'));
        if (!confirmado) estado.append(elemento('span','haiku-manual-caption','Paso ' + panel.dataset.paso + ' de 2'));
        const cabecera = elemento('header','haiku-manual-cabecera');
        cabecera.append(estado,elemento('h3','',confirmado ? 'Asociación y pago aprobados' : servicioFaltante ? 'Asociar el servicio' :
            distribucion ? 'Confirmar distribución' : 'Confirmar asociación y pago'),
            elemento('p','',confirmado ? 'Disponible en Pagos seguros. Se registrará al confirmar la incorporación.' : servicioFaltante ?
                'Falta el servicio en Haku. Créalo y vincula este pago.' : distribucion ?
                'Revisa las aplicaciones del comprobante.' : 'Confirma el destino y el monto para dejar el pago listo.'));
        contenido.append(cabecera);
        if (p.distribucionConfirmada || distribucion) contenido.append(elemento('p','haiku-manual-progreso',
            'Aplicaciones resueltas ' + p.aplicaciones.filter(a => a.estado === 'destino_unico').length + ' de ' + p.aplicaciones.length));
        const aviso = elemento('p','haiku-manual-validacion'); aviso.setAttribute('role','status');
        aviso.setAttribute('aria-live','polite');
        let selector, leer, actualizarPrecio, catalogoLeido = revision.catalogo || [];
        const cargarCatalogo = async () => {
            if (!servicioFaltante || selector.children.length > 1) return;
            try {
                if (!catalogoLeido.length) catalogoLeido = await catalogoManualPago();
                revision.catalogo = catalogoLeido;
                for (const c of catalogoLeido) {
                    const canon = D.conceptoCanon([c.codigo,c.nombre,c.categoria].join(' '));
                    if (!p.aplicaciones.some(a => a.estado === 'sin_destino' && (a.concepto_canon === canon ||
                        a.concepto_canon === 'tinaja' && ['tinaja_tonel','tinaja_jacuzzi'].includes(canon)))) continue;
                    const opcion = elemento('option','',c.nombre); opcion.value = c.codigo; selector.append(opcion);
                }
                if (selector.children.length === 1) aviso.textContent = 'No hay un servicio compatible en el catálogo real.';
                actualizarPrecio?.();
            } catch (e) { aviso.textContent = e.message; }
        };
        abrir.addEventListener('click',async () => {
            versionRevision++;
            revision.activo = !revision.activo; revisionesVisualesManualPago.set(plan,revision);
            panel.hidden = !revision.activo; abrir.setAttribute('aria-expanded',String(revision.activo));
            if (revision.activo) await cargarCatalogo();
        });
        if (confirmado) {
            const resumen = resumenRevisionManual(item,p,true);
            resumen.append(destinosRevisionManual(item,p,plan,true),filaRevisionManual('Pago aprobado',money(item.pagoLibro.monto),'haiku-manual-divider'),
                filaRevisionManual('Medio',datosPagoIncorporacion(item.pagoLibro).medio));
            if (item.pagoLibro.folio) resumen.append(filaRevisionManual('Folio',item.pagoLibro.folio));
            contenido.append(resumen);
            pie.append(boton('Volver a revisión','haiku-manual-primario',cerrarPanel));
            const identidad = identidadInspectorItem(item,contextoVisualPlanes.get(plan));
            if (identidad) pie.append(accionInspectorReserva(identidad));
            panel.append(contenido,pie); bloque.append(abrir,panel); return bloque;
        }
        contenido.append(resumenRevisionManual(item,p));
        const guardar = boton(servicioFaltante ? 'Guardar servicio y continuar' : distribucion ?
            'Confirmar distribución' : 'Confirmar asociación y pago','haiku-manual-primario');
        const totalPie = filaRevisionManual(servicioFaltante ? 'Total a asociar' : 'Total a confirmar',money(item.pagoLibro.monto));
        if (servicioFaltante) {
            const formulario = elemento('div','haiku-manual-formulario haiku-manual-formulario--servicio');
            contenido.append(formulario);
            const campo = (nombre,tipo,valor='',destino=formulario) => {
                const label = elemento('label','haiku-incorporacion-manual-campo',nombre);
                const input = elemento(tipo === 'select' ? 'select' : 'input');
                if (tipo !== 'select') input.type = tipo;
                input.value = valor; input.setAttribute('aria-label',nombre); label.append(input); destino.append(label); return input;
            };
            const origenServicio = elemento('div','haiku-manual-dos-columnas haiku-manual-eleccion');
            formulario.append(origenServicio);
            const parte = campo('Aplicación a resolver','select','',origenServicio);
            const elegirParte = elemento('option','','Elige la aplicación'); elegirParte.value = ''; parte.append(elegirParte);
            p.aplicaciones.filter(a => a.estado === 'sin_destino').forEach(a => {
                const o = elemento('option','',a.concepto + ' · ' + money(a.monto)); o.value = String(a.indice); parte.append(o);
            });
            selector = campo('Servicio del catálogo','select','',origenServicio);
            const elegir = elemento('option','','Elige un servicio'); elegir.value = ''; selector.append(elegir);
            const columnas = elemento('div','haiku-manual-dos-columnas'); formulario.append(columnas);
            const fecha = campo('Fecha del servicio','date','',columnas), cantidad = campo('Cantidad','number','',columnas);
            // La RPC y public.servicios.cantidad utilizan integer, incluso cuando
            // el catálogo expresa el servicio en horas.
            cantidad.min = '1';
            cantidad.step = '1';
            const precio = campo('Precio unitario CLP','number','',columnas), personas = campo('Personas','number','',columnas);
            const hora = campo('Hora cuando corresponda','time','',columnas);
            const detallePrecio = elemento('p','haiku-incorporacion-manual-precio haiku-manual-caption'); formulario.append(detallePrecio);
            const confirmarPrecio = campo('Confirmo el precio manual y el total exacto del Libro','checkbox');
            confirmarPrecio.checked = false;
            const cobro = campo('Tipo de cobro','select','',columnas);
            for (const [valor,texto] of [['','Elige tipo de cobro'],['normal','Normal']]) {
                const o = elemento('option','',texto); o.value = valor; cobro.append(o);
            }
            const totalServicio = filaRevisionManual('Total del servicio','Completa precio y cantidad','haiku-manual-total');
            const totales = elemento('div','haiku-manual-totales');
            totales.append(totalServicio,totalPie); formulario.append(totales);
            contenido.append(evidenciaRevisionManual(item,'Ver comprobante y origen'));
            const productoElegido = () => {
                const productos = catalogoLeido.filter(c => c.codigo === selector.value);
                return productos.length === 1 ? productos[0] : null;
            };
            const mostrarCampo = (input,visible) => {
                input.parentElement.hidden = !visible; input.parentElement.style.display = visible ? '' : 'none';
                input.disabled = !visible;
            };
            let precioSugerido = null, dividirMasajes = false;
            let alternarMasajes, desglose, fechaMasajes, filasMasajes, confirmarMasajes, totalMasajes, importeLibroMasajes;
            if (p.permiteDosMasajes && p.aplicaciones.some(a => a.estado === 'sin_destino' && a.concepto_canon === 'masaje')) {
                alternarMasajes = boton('Separar en dos masajes','haiku-manual-secundario',() => {
                    dividirMasajes = !dividirMasajes;
                    if (dividirMasajes && !fechaMasajes.value) fechaMasajes.value = fecha.value;
                    actualizarPrecio();
                    if (dividirMasajes) filasMasajes[0].codigo.focus?.();
                });
                alternarMasajes.setAttribute('aria-expanded','false'); alternarMasajes.hidden = true;
                alternarMasajes.style.justifySelf = 'start';
                formulario.insertBefore(alternarMasajes,columnas);
                desglose = elemento('div','haiku-manual-formulario');
                desglose.hidden = true;
                formulario.insertBefore(desglose,totalServicio.parentElement);
                fechaMasajes = campo('Fecha de ambos masajes','date','',desglose);
                const columnasMasajes = elemento('div','haiku-manual-dos-columnas');
                columnasMasajes.style.gridTemplateColumns = 'repeat(auto-fit, minmax(min(100%, 190px), 1fr))';
                desglose.append(columnasMasajes);
                filasMasajes = [1,2].map(n => {
                    const fila = elemento('div','haiku-manual-formulario');
                    columnasMasajes.append(fila);
                    const codigo = campo('Masaje '+n,'select','',fila);
                    const elegirMasaje = elemento('option','','Elige un masaje'); elegirMasaje.value = ''; codigo.append(elegirMasaje);
                    const datosMasaje = elemento('div','haiku-manual-dos-columnas');
                    fila.append(datosMasaje);
                    const importe = campo('Precio masaje '+n+' CLP','number','',datosMasaje);
                    importe.min = '1'; importe.step = '1';
                    const horario = campo('Hora masaje '+n,'time','',datosMasaje);
                    codigo.addEventListener('change',() => {
                        const producto = catalogoLeido.find(c => c.codigo === codigo.value);
                        importe.value = producto?.precio_base > 0 ? String(producto.precio_base) : '';
                        confirmarMasajes.checked = false;
                        actualizarPrecio();
                    });
                    importe.addEventListener('input',() => {
                        confirmarMasajes.checked = false;
                        actualizarPrecio();
                    });
                    horario.addEventListener('input',() => actualizarPrecio());
                    return {codigo,importe,horario};
                });
                fechaMasajes.min = p.ingreso; fechaMasajes.max = p.salida;
                fechaMasajes.addEventListener('input',() => actualizarPrecio());
                confirmarMasajes = campo('Confirmo los precios cobrados y el total del Libro','checkbox','',desglose);
                confirmarMasajes.addEventListener('change',() => actualizarPrecio());
                totalMasajes = filaRevisionManual('Suma de masajes','Por calcular','haiku-manual-total');
                importeLibroMasajes = filaRevisionManual('Importe del Libro','Por definir');
                const totalesMasajes = elemento('div','haiku-manual-totales');
                totalesMasajes.append(totalMasajes,importeLibroMasajes);
                desglose.append(totalesMasajes);
            }
            const leerMasajes = () => filasMasajes.map(({codigo,importe,horario}) =>
                ({codigo:codigo.value,precio:Number(importe.value),hora:horario.value}));
            actualizarPrecio = () => {
                const aplicacion = p.aplicaciones.find(a => String(a.indice) === parte.value);
                if (p.permiteDosMasajes && alternarMasajes) {
                    const visible = aplicacion?.concepto_canon === 'masaje';
                    if (!visible) dividirMasajes = false;
                    alternarMasajes.hidden = !visible;
                    alternarMasajes.textContent = dividirMasajes ? 'Volver a un servicio' : 'Separar en dos masajes';
                    alternarMasajes.setAttribute('aria-expanded',String(dividirMasajes));
                    desglose.hidden = !dividirMasajes;
                    columnas.hidden = detallePrecio.hidden = totales.hidden = dividirMasajes;
                    origenServicio.style.gridTemplateColumns = dividirMasajes ? 'minmax(0, 1fr)' : '';
                    mostrarCampo(selector,!dividirMasajes);
                    guardar.textContent = dividirMasajes ? 'Guardar ambos masajes y continuar' : 'Guardar servicio y continuar';
                }
                if (p.permiteDosMasajes && dividirMasajes) {
                    mostrarCampo(confirmarPrecio,false);
                    for (const {codigo} of filasMasajes) if (codigo.children.length === 1) {
                        for (const c of catalogoLeido.filter(c => codigoMasajeManual(c.codigo))) {
                            const o = elemento('option','',c.nombre); o.value = c.codigo; codigo.append(o);
                        }
                    }
                    const masajes = leerMasajes();
                    const completos = masajes.every(m => m.codigo && Number.isSafeInteger(m.precio) && m.precio > 0 && horaServicioManual(m.hora));
                    const distintos = masajes[0].codigo !== masajes[1].codigo;
                    const suma = masajes.reduce((n,m) => n+m.precio,0), diferencia = aplicacion.monto-suma;
                    const manual = masajes.some(m => m.codigo && m.precio > 0 &&
                        m.precio !== Number(catalogoLeido.find(c => c.codigo === m.codigo)?.precio_base));
                    const fechaValida = fechaMasajes.value >= p.ingreso && fechaMasajes.value <= p.salida;
                    mostrarCampo(confirmarMasajes,manual);
                    totalMasajes.querySelector('strong').textContent = suma > 0 ? money(suma) : 'Por calcular';
                    importeLibroMasajes.querySelector('strong').textContent = money(aplicacion.monto);
                    guardar.disabled = !(completos && distintos && fechaValida && diferencia === 0 && (!manual || confirmarMasajes.checked));
                    aviso.textContent = !completos ? 'Completa el tipo, la hora y el precio de cada masaje.' :
                        !distintos ? 'Elige dos servicios distintos del catálogo.' :
                        !fechaValida ? 'Selecciona la fecha real de los masajes dentro de la estadía.' :
                        diferencia > 0 ? 'Faltan '+money(diferencia)+' para completar el importe del Libro.' :
                        diferencia < 0 ? 'La suma supera el importe del Libro en '+money(-diferencia)+'.' :
                        manual && !confirmarMasajes.checked ? 'Confirma los precios cobrados.' : '';
                    return;
                }
                const producto = productoElegido(), sinPersonas = personasNoAplicanPagoManual(producto);
                mostrarCampo(personas,Boolean(producto) && !sinPersonas); personas.required = Boolean(producto) && !sinPersonas;
                if (sinPersonas) personas.value = '';
                hora.required = producto?.requiere_horario === true;
                mostrarCampo(hora,hora.required);
                const total = Number(precio.value)*Number(cantidad.value);
                const exacto = precioCatalogoExactoPagoManual(producto,Number(cantidad.value),Number(precio.value),aplicacion?.monto);
                const totalExacto = Boolean(aplicacion && producto && Number.isSafeInteger(total) && total > 0 && total === aplicacion.monto);
                mostrarCampo(confirmarPrecio,Boolean(producto && aplicacion && precio.value && !exacto));
                detallePrecio.textContent = producto ? 'Precio de catálogo · ' + money(Number(producto.precio_base)) +
                    (precio.value && Number(precio.value) !== Number(producto.precio_base) ? ' · El precio unitario difiere' : '') : '';
                totalServicio.querySelector('strong').textContent = precio.value && cantidad.value ? money(total) : 'Por calcular';
                totalPie.querySelector('strong').textContent = aplicacion ? money(aplicacion.monto) : 'Por definir';
                // Sólo habilitación visual; el resolutor conserva la validación final.
                const entero = v => Number.isSafeInteger(Number(v)) && Number(v) > 0;
                const fechaValida = /^\d{4}-\d{2}-\d{2}$/.test(fecha.value) && fecha.value >= p.ingreso && fecha.value <= p.salida;
                const personasValidas = sinPersonas || personas.value !== '' && Number.isSafeInteger(Number(personas.value)) &&
                    Number(personas.value) >= 0 && (producto?.capacidad_maxima == null || Number(personas.value) <= producto.capacidad_maxima);
                const horaValida = !hora.value && !hora.required || /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(hora.value);
                guardar.disabled = !(aplicacion && producto && fechaValida && entero(cantidad.value) && entero(precio.value) &&
                    Number.isSafeInteger(total) && total === aplicacion.monto && personasValidas && horaValida &&
                    cobro.value === 'normal' && (exacto || confirmarPrecio.checked));
                const cantidadFraccionaria = cantidad.value.trim() !== '' &&
                    Number.isFinite(Number(cantidad.value)) && !Number.isInteger(Number(cantidad.value));
                aviso.textContent = cantidadFraccionaria
                    ? producto?.unidad === 'hora'
                        ? 'Cantidad ' + cantidad.value + ' no se puede guardar: Haku admite horas enteras. Si necesitas registrar sólo el cobro de ' +
                            (aplicacion ? money(aplicacion.monto) : 'este importe') +
                            ', puedes usar Cantidad 1 y ese importe como precio manual. La duración fraccionaria no quedará representada.'
                        : 'Cantidad debe ser un número entero mayor que cero; no se admiten fracciones de unidad.'
                    : aplicacion && producto && !fechaValida
                        ? 'Selecciona la fecha real del servicio ' + (p.ingreso === p.salida
                            ? 'el ' + fechaRevisionManual(p.ingreso)
                            : 'entre ' + fechaRevisionManual(p.ingreso) + ' y ' + fechaRevisionManual(p.salida)) +
                            '. La fecha del comprobante puede ser distinta.'
                    : aplicacion && producto && precio.value && cantidad.value && !totalExacto
                        ? 'El total del servicio debe coincidir con el importe del Libro.'
                    : producto && !personasValidas ? 'Completa Personas con un valor válido.'
                    : !horaValida ? 'Completa una hora válida.' : '';
            };
            for (const input of [parte,selector,cantidad,precio,personas,fecha,hora,cobro,confirmarPrecio]) {
                const cambiar = () => {
                    if (input !== confirmarPrecio && input !== cobro) confirmarPrecio.checked = false;
                    if (input === parte) {
                        const evidencia = evidenciaServicioManualPago(item,p.aplicaciones.find(a => String(a.indice) === parte.value));
                        // La fecha del comprobante puede ser posterior a la estadía:
                        // no usarla como fecha del servicio si queda fuera del rango.
                        fecha.value = evidencia.fecha >= p.ingreso && evidencia.fecha <= p.salida ? evidencia.fecha : '';
                        cantidad.value = evidencia.cantidad === null ? '' : String(evidencia.cantidad);
                    }
                    if (input === precio) precioSugerido = null;
                    if (input === selector) {
                        const producto = productoElegido();
                        if (producto?.unidad === 'unidad' && Number(producto.precio_base) > 0 &&
                            (!precio.value || precio.value === precioSugerido)) {
                            precio.value = precioSugerido = String(producto.precio_base);
                        }
                    }
                    actualizarPrecio();
                };
                input.addEventListener('input',cambiar); input.addEventListener('change',cambiar);
            }
            actualizarPrecio();
            leer = () => dividirMasajes ? {tipo:p.tipo,indice:Number(parte.value),fecha:fechaMasajes.value,
                masajes:leerMasajes(),precioManualConfirmado:confirmarMasajes.checked} : ({
                tipo:p.tipo,indice:parte.value === '' ? null : Number(parte.value),codigo:selector.value,fecha:fecha.value,
                cantidad:cantidad.value,personas:personasNoAplicanPagoManual(productoElegido()) ? 0 : personas.value,
                precio:precio.value,hora:hora.value,tipoCobro:cobro.value,
                precioManualConfirmado:confirmarPrecio.checked});
        } else {
            contenido.append(destinosRevisionManual(item,p,plan),comprobanteRevisionManual(item));
            const suma = p.aplicaciones.reduce((n,a) => n+a.monto,0);
            guardar.disabled = suma !== item.pagoLibro.monto;
            contenido.append(avisoRevisionManual(distribucion ? 'Un solo comprobante' : 'Los montos coinciden',
                distribucion ? 'Confirma la distribución y resuelve cada servicio faltante.' : 'Comprobante y servicio: ' + money(suma) + '.',
                distribucion ? 'revision' : 'seguro'));
            leer = () => ({tipo:p.tipo});
        }
        let guardandoRevision = false;
        guardar.addEventListener('click',async () => {
            if (guardandoRevision) return;
            actualizarPrecio?.();
            if (guardar.disabled) return;
            guardandoRevision = true; guardar.disabled = true; aviso.textContent = 'Revalidando Proyecto H…'; guardar.setAttribute('aria-busy','true');
            revisionesVisualesManualPago.set(plan,revision);
            const version = versionRevision;
            try { await aprobar.manualPago(plan,item.id,{...leer(),
                vigente:() => revision.activo && versionRevision === version && bloque.isConnected !== false,
                vistaVigente:() => bloque.isConnected !== false}); }
            catch (e) { if (versionRevision === version && bloque.isConnected !== false) aviso.textContent = e.message; }
            finally {
                guardandoRevision = false;
                const mensaje = aviso.textContent;
                if (actualizarPrecio) actualizarPrecio(); else guardar.disabled = false;
                if (mensaje !== 'Revalidando Proyecto H…') aviso.textContent = mensaje;
                guardar.removeAttribute?.('aria-busy');
            }
        });
        if (!servicioFaltante && distribucion) pie.append(totalPie);
        pie.append(guardar,boton(servicioFaltante || distribucion ? 'Cancelar revisión' : 'Volver a editar','haiku-manual-secundario',cerrarPanel));
        contenido.append(aviso); panel.append(contenido,pie); bloque.append(abrir,panel);
        if (revision.activo) cargarCatalogo();
        return bloque;
    }

    // Ofrecer un resolver no equivale a que el pago ya pueda aprobarse.
    // La fecha pendiente de Airbnb debe seguir bloqueando selección/incorporación.
    function resolucionManualDisponible(item) {
        if (!item?.manualPago || item.categoria !== 'dudosos') return false;
        if (item.manualPago.tipo !== CONFIRMACION_AIRBNB) return true;
        if (item.payload?.argumentos?.p_fecha_pago || item.decisionPagoManual?.confirmacionRecibida) return false;
        const estado = root.HAIKU_LIBRO_RESERVA_V1?.estado?.();
        if (item.manualPago.version !== estado?.version) return false;
        const propuesta = propuestaConfirmacionAirbnb(item, contextoVisualItems.get(item), estado.generacion);
        return Boolean(propuesta && ['generacion','version','reservaId','estadiaId','firma']
            .every(campo => propuesta[campo] === item.manualPago[campo]));
    }

    function contextoRevisionPago(item) {
        const bloque = elemento("section", "haku-pago-contexto");
        const revision = item.revisionPago;
        if (revision) {
            bloque.append(elemento("strong", "haku-pago-contexto-titulo", revision.concepto));
            const datos = elemento("div", "haku-pago-contexto-datos");
            datos.append(datoIncorporacion("Destino", revision.destino),
                datoIncorporacion("Saldo del cargo", revision.saldo));
            bloque.append(datos, elemento("p", "", revision.comprobacion));
            if (revision.cargoId) {
                const tecnico = elemento("details", "haku-pago-contexto-tecnico");
                tecnico.append(elemento("summary", "", "Identificador del cargo"),
                    elemento("p", "", revision.cargoId));
                bloque.append(tecnico);
            }
        } else {
            const frases = String(item.aviso || "").split(/(?<=\.)\s+(?=[A-ZÁÉÍÓÚÑ¿¡])/u);
            bloque.append(elemento("strong", "haku-pago-contexto-titulo", "Contexto del pago"));
            const lista = elemento("ul", "haku-pago-contexto-lista");
            for (const frase of frases.filter(Boolean)) lista.append(elemento("li", "", frase));
            bloque.append(lista);
        }
        return bloque;
    }

    // También permite montar los detalles restaurados antes de recuperar el desplazamiento.
    const contenidoPendientePorPago = new WeakMap();

    function renderizarItemIncorporacion(item, controles, actualizar, aprobar, comparacion, plan, confirmarTitular) {
        const vista = presentacionIncorporacion(item);
        const esPagoLibro = Boolean(item.pagoLibro);
        const actualizacionReserva = item.categoria === 'actualizaciones' && ['reserva_actualizar','tarifa_airbnb_libro'].includes(item.payload?.tipo);
        const fila = elemento("article", `haiku-incorporacion-item haiku-incorporacion-item--${item.categoria}`);
        if (actualizacionReserva) fila.className += ' haku-actualizacion-libro';
        if (esPagoLibro) {
            fila.dataset.haikuPagoOrigenHoja = item.pagoLibro?.origen?.hoja || "";
            fila.dataset.haikuPagoOrigenCelda = item.pagoLibro?.origen?.celda || "";
            fila.dataset.haikuPagoLibroTexto = item.pagoLibro?.texto_original || "";
            fila.dataset.haikuPagoUiV1 = "1";
        }
        const cabecera = elemento("div", "haiku-incorporacion-item-cabecera");
        const label = elemento(item.pagoYaRegistrado || item.categoria === 'dudosos' ? "div" : "label", "haiku-incorporacion-seleccion");
        if (!item.pagoYaRegistrado) {
            const check = elemento("input");
            check.type = "checkbox";
            check.checked = item.seleccionado;
            check.setAttribute("aria-label", `Seleccionar ${vista.titular}`);
            controles.set(item.id, check);
            check.addEventListener("change", () => { item.seleccionado = check.checked; actualizar(); });
            label.append(check);
        }
        const identidad = elemento("span", "haiku-incorporacion-identidad");
        const contexto = item.esCambioDetectado ? [vista.cabana, item.etiquetaCambio] : actualizacionReserva ? [vista.cabana, periodoActualizacion(vista.periodo), vista.tipo] :
            [vista.cabana, vista.monto, esPagoLibro && item.pagoLibro?.fecha_bloque ? `Check-in ${fechaBreve(item.pagoLibro.fecha_bloque)}` : null];
        identidad.append(elemento("strong", "", vista.titular), elemento("small", "", contexto.filter(Boolean).join(" · ")));
        label.append(identidad);
        cabecera.append(label);
        if (!actualizacionReserva || item.etapaSiguiente) cabecera.append(
            elemento("span", `haiku-incorporacion-estado haiku-incorporacion-estado--${item.categoria}`, vista.estado));
        if (esPagoLibro && item.categoria === 'dudosos') {
            fila.className += ' haku-pago-revisar-fila';
            const desplegable = elemento('details', 'haku-pago-revisar');
            desplegable.dataset.hakuPagoId = item.id;
            const resumen = elemento('summary', 'haku-pago-revisar-resumen');
            const flecha = elemento('span', 'haku-pago-revisar-flecha', '⌄');
            flecha.setAttribute('aria-hidden', 'true');
            resumen.append(cabecera, flecha);
            desplegable.append(resumen);
            fila.append(desplegable);

            const montar = () => {
                if (!desplegable.open || !contenidoPendientePorPago.has(desplegable)) return;
                const contenido = elemento('div', 'haku-pago-revisar-contenido');
                renderizarContenidoIncorporacion(contenido, item, vista, actualizar, aprobar, comparacion, plan, actualizacionReserva);
                desplegable.append(contenido);
                contenidoPendientePorPago.delete(desplegable);
                desplegable.removeEventListener?.('toggle', montar);
            };
            contenidoPendientePorPago.set(desplegable, montar);
            desplegable.addEventListener('toggle', montar);
            const revision = revisionesVisualesManualPago.get(plan);
            if (revision?.itemId === item.id && revision.activo === true) {
                desplegable.open = true;
                montar();
            }
        } else {
            fila.append(cabecera);
            renderizarContenidoIncorporacion(fila, item, vista, actualizar, aprobar, comparacion, plan, actualizacionReserva);
        }
        if (item.titularPorRut) {
            const titular = item.titularPorRut;
            if (titular.confirmado) {
                fila.append(elemento('p','haiku-incorporacion-propuesta',`Ficha confirmada por RUT · ${titular.nombreFicha}`));
            } else {
                const nombres = elemento('div','haiku-incorporacion-meta-item');
                nombres.append(datoIncorporacion('Nombre en Libro',titular.nombreLibro),
                    datoIncorporacion('Ficha con el mismo RUT',titular.nombreFicha));
                fila.append(nombres);
                if (confirmarTitular) {
                    const usar = elemento('button','libro-reserva-boton secundario','Confirmar mismo titular');
                    usar.type = 'button';
                    usar.addEventListener('click',() => ejecutarAprobacionVisual(usar,
                        () => confirmarTitular(item.id),fila,'Comprobando…'));
                    fila.append(usar);
                }
            }
        }
        return fila;
    }

    function renderizarContenidoIncorporacion(fila, item, vista, actualizar, aprobar, comparacion, plan, actualizacionReserva) {
        const esPagoLibro = Boolean(item.pagoLibro);
        const esPagoActualizacion = item.payload?.tipo === 'pago_actualizar' && esPagoLibro;
        if (item.aviso&&!item.destinoFinanciero?.aplicaciones?.some(a=>a.excedente>0)) {
            fila.append(esPagoLibro && item.categoria === 'dudosos'
                ? contextoRevisionPago(item) : elemento('p','haiku-incorporacion-propuesta',item.aviso));
        }
        if (item.cambios?.length && !esPagoActualizacion) fila.append(listaCambiosIncorporacion(item, null, actualizacionReserva));
        if(item.reprogramacion){
            const api=root.HAIKU_REPROGRAMACION_V1,r=item.reprogramacion;
            fila.append(api.renderizar(r.propuesta,r.decisiones,nuevo=>{
                Object.assign(r.decisiones,nuevo);item.motivos=item.motivos.filter(m=>m!==MOTIVO_REPROGRAMACION);
                if(!api.valida(r.propuesta,r.decisiones)){item.motivos.push(MOTIVO_REPROGRAMACION);item.seleccionado=false;}
                actualizar();
            }));
        }

        if (esPagoLibro) {
            const datos = datosPagoIncorporacion(item.decisionPagoManual?.tipo === CONFIRMACION_AIRBNB
                ? {...item.pagoLibro,fecha_comprobante:item.decisionPagoManual.fechaPago} : item.pagoLibro);
            const esCargoPenalidad = item.pagoLibro.tipo_movimiento === 'penalidad' && !item.penalidadPagoPendiente &&
                !item.penalidadComprobanteRegistrado && !item.id.endsWith(':comprobante');
            if (item.categoria === 'dudosos') {
                fila.append(comprobanteRevisionPago(item.pagoLibro, datos, esCargoPenalidad));
            } else {
                const meta = elemento('div', 'haiku-incorporacion-meta-item haiku-incorporacion-meta-item--pago-detalle');
                meta.append(esCargoPenalidad ? datoIncorporacion('Cargo indicado', money(item.pagoLibro.monto)) : datoIncorporacion('Medio', datos.medio),
                    datoIncorporacion(datos.segundo[0], datos.segundo[1]),
                    datoIncorporacion(esCargoPenalidad ? 'Fecha en Libro' : 'Fecha pago', datos.fecha));
                fila.append(meta);
            }
            if (item.categoria === 'dudosos' && item.pagoLibro.texto_original) {
                const comprobante = elemento('details', 'haku-pago-contexto-tecnico');
                comprobante.append(elemento('summary', '', 'Ver texto completo del Libro'),
                    elemento('p', '', item.pagoLibro.texto_original));
                fila.append(comprobante);
            }
            if (item.transferenciaRepartida) {
                const reparto = elemento('div', 'haiku-incorporacion-meta-item haiku-incorporacion-meta-item--pago-detalle');
                for (const parte of item.transferenciaRepartida.partes) {
                    const concepto = parte.tipo_movimiento === 'alojamiento' ? 'Alojamiento' : parte.concepto.trim();
                    reparto.append(datoIncorporacion(concepto, money(parte.monto)));
                }
                fila.append(reparto);
            }
            if (item.pagoLibro.airbnb_liquidacion_pendiente) {
                const origen = item.pagoLibro.origen;
                const detalle = elemento('details', 'haiku-incorporacion-notas');
                detalle.append(elemento('summary', '', 'Ver desglose del Libro'),
                    elemento('p', '', [item.pagoLibro.texto_original, origen?.hoja && origen?.celda ? `Libro · ${origen.hoja} ${origen.celda}` : '']
                        .filter(Boolean).join('\n')));
                fila.append(detalle);
            }
            const ajusteFecha = item.pagoLibro.ajuste_fecha_comprobante;
            if (ajusteFecha) {
                const accion = ajusteFecha.motivo === 'anio_omitido' ? 'completado' : 'corregido';
                fila.append(elemento('p','haiku-incorporacion-propuesta',
                    `Año ${accion} según la reserva · Libro «${ajusteFecha.texto_original}»`));
            }
            if (esPagoActualizacion) fila.append(listaCambiosIncorporacion(item, 'Cambios propuestos por el Libro'));
        } else if (vista.estadias.length) {
            const lista = elemento("div", "haiku-incorporacion-estadias");
            for (const estadia of vista.estadias) {
                const periodo = `${fechaBreve(estadia.datos.fecha_ingreso)} → ${fechaBreve(estadia.datos.fecha_salida)}`;
                const tipo = estadia.datos.tipo_estadia === "fullday" ? "Full Day" : `${estadia.noches} noche${estadia.noches === 1 ? "" : "s"}`;
                const tarjeta = elemento("div", "haiku-incorporacion-estadia");
                tarjeta.append(
                    datoIncorporacion("Cabaña", `CAB ${estadia.cabana_numero}`),
                    datoIncorporacion("Fechas", periodo),
                    datoIncorporacion("Tipo", tipo),
                    datoIncorporacion("Huéspedes", `${ocupacionVisible(estadia.datos)} · ${estadia.datos.mascotas ?? "?"} masc.`)
                );
                if (estadia.datos.tipo_estadia === 'fullday' && estadia.tarifas?.[estadia.datos.fecha_ingreso] != null) {
                    tarjeta.append(datoIncorporacion('Tarifa Full Day', money(estadia.tarifas[estadia.datos.fecha_ingreso])));
                }
                lista.append(tarjeta);
            }
            fila.append(lista);
        } else if (!actualizacionReserva && (vista.monto || vista.cabana)) {
            const meta = elemento("div", "haiku-incorporacion-meta-item");
            if (vista.monto) meta.append(datoIncorporacion("Monto", vista.monto));
            if (vista.concepto) meta.append(datoIncorporacion("Concepto", vista.concepto));
            if (!vista.monto && vista.cabana) meta.append(datoIncorporacion("Cabaña", vista.cabana));
            if (vista.periodo) meta.append(datoIncorporacion("Fechas", vista.periodo));
            if (vista.tipo) meta.append(datoIncorporacion("Tipo", vista.tipo));
            const bloque = item.payload?.datos_origen?.fecha_bloque;
            if (bloque) meta.append(datoIncorporacion("Bloque Check-In", fechaBreve(bloque)));
            fila.append(meta);
        }

        if (vista.reserva && !actualizacionReserva) {
            const contacto = elemento("div", "haiku-incorporacion-contacto");
            contacto.append(
                datoIncorporacion("Documento", vista.reserva.titular_numero_documento || "sin dato"),
                datoIncorporacion("Correo", vista.reserva.correo_contacto || "sin dato"),
                datoIncorporacion("Teléfono", vista.reserva.telefono_contacto || "sin dato")
            );
            fila.append(contacto);
        }

        if (item.categoria === 'asociadas' && Array.isArray(item.movimientosLibro)) {
            fila.append(movimientosLibroIncorporacion(item.movimientosLibro,plan));
        }

        const desgloseAirbnb = item.pagoLibro?.desglose_airbnb;
        const tarifaAirbnb = comparacion?.snapshot?.tarifasAirbnb?.get(item.pagoLibro);
        const confirmarAbonoAirbnb = item.categoria === 'dudosos' && item.manualPago?.tipo === CONFIRMACION_AIRBNB &&
            (desgloseAirbnb || tarifaAirbnb) && !item.pagoLibro.advertencias?.length;
        const importeAirbnbDifiere = desgloseAirbnb && ![desgloseAirbnb.total_viajero, desgloseAirbnb.ganancias_anfitrion].includes(item.pagoLibro.monto);
        const motivosRevisionPago = confirmarAbonoAirbnb
            ? [(importeAirbnbDifiere && !tarifaAirbnb ? 'El monto del Libro difiere del desglose. ' : '') +
                'Confirma el monto y la fecha real con el comprobante de abono de Airbnb.']
            : item.categoria === 'dudosos' && item.motivos.includes(APROBACION_MANUAL_PAGO) ? item.motivosRevisionPago || [] : [];
        const origenPago = item.pagoLibro?.origen;
        const detalle = item.transferenciaRepartida ? `Libro · ${origenPago.hoja} ${item.transferenciaRepartida.partes.map(p => p.origen.celda).join(', ')}` :
            motivosRevisionPago.length ?
            origenPago?.hoja && origenPago.celda ? `Libro · ${origenPago.hoja} ${origenPago.celda}` : '' :
            actualizacionReserva && !item.etapaSiguiente ? '' : vista.detalle;
        if (item.pagoYaRegistrado) {
            if (item.aplicacionExistente && aprobar?.manualPago) fila.append(panelAplicacionExistente(item, plan, aprobar));
        } else if (detalle) fila.append(elemento("p", "haiku-incorporacion-propuesta", detalle));
        const movimiento=comparacion?.pagosDetalle?.find(x=>x.pago===item.pagoLibro);
        const franja=franjaDiferenciaPago(movimiento,comparacion);
        if (franja) fila.append(franja);
        const motivosVisibles = new Set([...motivosRevisionPago, ...item.motivos.filter(motivo =>
            !(item.reprogramacion&&motivo===MOTIVO_REPROGRAMACION)&&
            !(confirmarAbonoAirbnb && motivo === FALTA_FECHA_COMPROBANTE) &&
            !((motivosRevisionPago.length || esPagoLibro && item.motivos.length > 1) && motivo === APROBACION_MANUAL_PAGO) &&
            !(franja && motivo === 'Hay otro pago con la misma reserva y monto, pero sin identificador fuerte; revisa ambos antes de aprobar.'))]);
        const fechaComprobante = item.pagoLibro?.fecha_comprobante, ingreso = item.pagoLibro?.fecha_bloque;
        if (item.categoria === 'dudosos' && /^\d{4}-\d{2}-\d{2}$/.test(fechaComprobante || '') &&
            /^\d{4}-\d{2}-\d{2}$/.test(ingreso || '') && fechaComprobante !== ingreso && fechaComprobante.slice(5) === ingreso.slice(5)) {
            motivosVisibles.add(`La fecha del comprobante en el Libro es ${fechaBreve(fechaComprobante,true)} y el ingreso es ${fechaBreve(ingreso,true)}. Verifica el año del comprobante.`);
        }
        if (motivosVisibles.size) {
            const avisos = elemento("ul", "haiku-incorporacion-avisos");
            motivosVisibles.forEach(motivo => avisos.append(elemento("li", "", motivo)));
            if (esPagoLibro && item.categoria === 'dudosos') {
                const revision = elemento("section", "haku-pago-revision-motivos");
                revision.append(elemento("strong", "haku-pago-contexto-titulo", "Para continuar"), avisos);
                fila.append(revision);
            } else fila.append(avisos);
        }
        if (!actualizacionReserva && vista.reserva?.observaciones) {
            const notas = elemento("details", "haiku-incorporacion-notas");
            notas.append(elemento("summary", "", "Ver notas y solicitudes"), elemento("p", "", vista.reserva.observaciones));
            fila.append(notas);
        }
        if(item.precioServicioManual&&aprobar?.manualPago){
            const p=item.precioServicioManual, detalles=elemento('details','haiku-incorporacion-notas haku-precio-cargo');
            detalles.append(elemento('summary','','Revisar precio final autorizado de este cargo'),
                elemento('p','',`Cargo ${p.cargo_id} · ${money(p.monto_ajustado)} → ${money(p.precio_final)}. Ajuste ${money(p.precio_final-p.monto_ajustado)}. El catálogo y el comprobante se conservan.`));
            const motivo=elemento('input'),autorizacion=elemento('input'),check=elemento('input');
            motivo.type=autorizacion.type='text';check.type='checkbox';motivo.maxLength=autorizacion.maxLength=500;
            motivo.setAttribute('aria-label','Motivo del ajuste de precio');motivo.placeholder='Motivo del ajuste';
            autorizacion.setAttribute('aria-label','Evidencia independiente de autorización del precio');autorizacion.placeholder='Quién autorizó el precio final, cuándo y dónde consta';
            const label=elemento('label','','Confirmo el precio final autorizado; el recibo por sí solo no acredita ese precio.');label.prepend(check);
            const guardar=elemento('button','haiku-incorporacion-aprobar','Confirmar ajuste de este cargo');guardar.type='button';
            guardar.addEventListener('click',()=>ejecutarAprobacionVisual(guardar,()=>aprobar.manualPago(plan,item.id,
                {tipo:'precio_cargo_libro_v1',motivo:motivo.value,autorizacion:autorizacion.value,confirmado:check.checked}),fila,'Confirmando ajuste…'));
            const campos=elemento('div','haku-precio-cargo-campos');campos.append(motivo,autorizacion,label,guardar);
            detalles.append(campos);fila.append(detalles);
        }
        if (item.ampliacionJacuzzi && aprobar?.ampliarJacuzzi) {
            const ajuste=item.ampliacionJacuzzi;
            const revisar=elemento('button','haiku-incorporacion-aprobar',
                'Añadir '+ajuste.adicionales+' persona'+(ajuste.adicionales===1?'':'s')+' y habilitar pago');
            revisar.type='button';
            revisar.addEventListener('click',()=>ejecutarAprobacionVisual(revisar,
                () => aprobar.ampliarJacuzzi(item),fila,'Actualizando Jacuzzi…'));
            fila.append(revisar);
        }
        if (item.penalidadManual) {
            const revisar = elemento('button','haiku-incorporacion-aprobar','Revisar penalidad 10%');
            revisar.type = 'button';
            let avisoPendiente=null;
            revisar.addEventListener('click',()=>ejecutarAprobacionVisual(revisar,async()=>{
                const abrir=root.HAIKU_AJUSTES_CARGO_V2?.abrirParaReserva;
                if(typeof abrir!=='function')throw Error('El formulario de ajustes aún no está disponible. Recarga Haku.');
                if(avisoPendiente)root.removeEventListener?.('haiku:libro-penalidad-registrada',avisoPendiente);
                const id=item.penalidadManual.reservaId,monto=item.penalidadManual.montoLibro;
                avisoPendiente=evento=>{
                    if(evento.detail?.reservaId!==id || Number(evento.detail?.monto)!==monto)return;
                    root.removeEventListener?.('haiku:libro-penalidad-registrada',avisoPendiente);
                    avisoPendiente=null;
                    if(fila.isConnected!==false)Promise.resolve(aprobar?.refrescarTrasPenalidad?.())
                        .catch(error=>fila.append(elemento('p','haiku-incorporacion-error',error.message)));
                };
                root.addEventListener?.('haiku:libro-penalidad-registrada',avisoPendiente);
                try{await abrir(item.penalidadManual);}
                catch(e){root.removeEventListener?.('haiku:libro-penalidad-registrada',avisoPendiente);
                    avisoPendiente=null;throw e;}
            },fila,'Abriendo ajuste…'));
            fila.append(revisar);
        }
        const revisionManualVisible = item.manualPago && item.categoria !== 'dudosos' &&
            revisionesVisualesManualPago.get(plan)?.itemId === item.id;
        if (aprobar?.manualPago && (resolucionManualDisponible(item) || revisionManualVisible)) {
            fila.append(panelAprobacionManualPago(item,plan,aprobar));
        } else if (item.aprobable && aprobar) {
            const boton = elemento("button", "haiku-incorporacion-aprobar", item.etiquetaAprobacion || "Aprobar este pago");
            boton.type = "button";
            boton.addEventListener("click", () => ejecutarAprobacionVisual(boton, () => aprobar(item.id), fila));
            fila.append(boton);
        }
        if (item.medioPagoManual && item.resolucionMedio && aprobar?.manualPago)
            fila.append(panelDefinirMedioPago(item,plan,aprobar,true));
        if (esPagoLibro) fila.append(accionInspectorReserva(identidadInspectorItem(item, comparacion)));
    }

    function extractosNotaCambiada(antes, guardado) {
        const a = antes.split(/\s+/), b = guardado.split(/\s+/);
        const limite = Math.min(a.length,b.length), contexto = 4;
        let inicio = 0, fin = 0;
        while (inicio < limite && a[inicio] === b[inicio]) inicio++;
        while (fin < limite - inicio && a.at(-1 - fin) === b.at(-1 - fin)) fin++;
        if (inicio <= contexto && fin <= contexto) return [antes,guardado];
        return [a,b].map(palabras => {
            const desde = Math.max(0,inicio - contexto), hasta = palabras.length - Math.max(0,fin - contexto);
            return `${desde ? '… ' : ''}${palabras.slice(desde,hasta).join(' ')}${hasta < palabras.length ? ' …' : ''}`;
        });
    }

    function notasResultadoIncorporacion(cambio) {
        const {anterior,libro,tieneAnterior} = cambio;
        const limpiar = valor => String(valor ?? '').replace(/\[\/?DATOS DEL LIBRO\]/gi,'').trim();
        const diferencias=diferenciasObservaciones(anterior,libro);
        const añadidas=tieneAnterior?diferencias.añadidas:[], retiradas=diferencias.retiradas;
        const notas = elemento('details','haku-comprobante-notas');
        const cuenta = [
            añadidas.length ? `${añadidas.length} añadida${añadidas.length === 1 ? '' : 's'}` : '',
            retiradas.length ? `${retiradas.length} retirada${retiradas.length === 1 ? '' : 's'}` : ''
        ].filter(Boolean);
        notas.append(elemento('summary','',['Notas del Libro',...cuenta].join(' · ')));
        const bloque = (etiqueta,clase) => {
            const contenedor = elemento('section',`haku-comprobante-nota haku-comprobante-${clase}`);
            contenedor.append(elemento('strong','',etiqueta));
            return contenedor;
        };
        const completo = elemento('div','haku-comprobante-notas-pares');
        const notaAnterior = bloque('Antes','antes'), notaGuardada = bloque('Guardado','guardado');
        notaAnterior.append(elemento('p','',tieneAnterior ? limpiar(anterior) || 'sin dato' : 'No disponible'));
        notaGuardada.append(elemento('p','',limpiar(libro) || 'sin dato'));
        completo.append(notaAnterior,notaGuardada);
        if (!cuenta.length) {
            notas.append(completo);
            return notas;
        }
        const resumen = elemento('div','haku-comprobante-notas-pares');
        const par = retiradas.length === 1 && añadidas.length === 1 ? extractosNotaCambiada(retiradas[0],añadidas[0]) : null;
        for (const [fragmentos,etiqueta,clase] of [
            [par ? [par[0]] : retiradas,'Antes · retirada','antes'],
            [par ? [par[1]] : añadidas,'Guardado · añadida','guardado']
        ]) {
            if (!fragmentos.length) continue;
            const fuente = bloque(etiqueta + (fragmentos.length === 1 ? '' : 's'),clase);
            const lista = elemento('ul');
            lista.setAttribute('role','list');
            lista.append(...fragmentos.map(n => elemento('li','',n)));
            fuente.append(lista);
            resumen.append(fuente);
        }
        const mas = elemento('details','haku-comprobante-notas');
        mas.append(elemento('summary','','Ver notas completas'),completo);
        notas.append(resumen,mas);
        return notas;
    }

    function cambiosResultadoIncorporacion(cambios) {
        const contenedor = elemento('div','haku-comprobante-cambios');
        const campos = elemento('ul','haku-comprobante-campos');
        campos.setAttribute('role','list');
        const columnas = elemento('div','haku-comprobante-columnas');
        columnas.setAttribute('aria-hidden','true');
        columnas.append(elemento('span','','Campo'),elemento('span','haku-comprobante-antes','Antes'),
            elemento('span','haku-comprobante-guardado','Guardado'));
        const valor = (campo,v) => {
            if (v == null || v === '') return 'sin dato';
            if (campo === 'Medio de pago') return root.HAIKU_LIBRO_PAGOS_CANON_V1?.mediosCanonicos?.[v] || datosPagoIncorporacion({medio_pago:v}).medio;
            if (campo === 'Monto' && Number.isFinite(Number(v))) return `$${Number(v).toLocaleString('es-CL')}`;
            if (campo === 'Fecha de pago') {
                const diaUtc = String(v).match(/^(\d{4}-\d{2}-\d{2})[T ]00:00:00(?:\.0+)?(?:Z|[+-]00(?::?00)?)$/);
                if (diaUtc) return fechaBreve(diaUtc[1],true);
            }
            return valorCambioIncorporacion(campo,v,true);
        };
        const dato = (clase,etiqueta,contenido) => {
            const span = elemento('span',`haku-comprobante-dato haku-comprobante-${clase}`);
            span.append(elemento('span','haku-comprobante-etiqueta',etiqueta),elemento('span','haku-comprobante-valor',contenido));
            return span;
        };
        const notas = [];
        for (const cambio of cambios) {
            if (cambio.campo === etiquetasActualizacion.observaciones) {
                notas.push(notasResultadoIncorporacion(cambio));
                continue;
            }
            const fila = elemento('li','haku-comprobante-campo');
            fila.append(elemento('strong','',cambio.campo),
                dato('antes','Antes',cambio.tieneAnterior ? valor(cambio.campo,cambio.anterior) : 'No disponible'),
                dato('guardado','Guardado',valor(cambio.campo,cambio.libro)));
            campos.append(fila);
        }
        if (campos.children.length) contenedor.append(columnas,campos);
        contenedor.append(...notas);
        return contenedor;
    }

    function grupoResultadoIncorporacion(clave, etiqueta, cantidad, items = []) {
        const grupo = elemento('details','haiku-comparacion-acordeon haku-incorporacion-final-grupo');
        grupo.dataset.categoria = clave;
        grupo.open = cantidad > 0 && !['omitidos','cambios'].includes(clave);
        grupo.append(elemento('summary','',`${etiqueta} (${cantidad})`));
        const lista = elemento('ul','haku-incorporacion-final-lista');
        for (const item of items) {
            const fila = elemento('li','haku-incorporacion-final-item' + (clave === 'actualizaciones' ? ' haku-incorporacion-final-item--actualizacion' : ''));
            const cabeceraItem = elemento('div','haku-incorporacion-final-item-cabecera');
            cabeceraItem.append(elemento('strong','',item.titular),
                elemento('span','haku-incorporacion-final-estado' + (clave === 'omitidos' ? ' haku-incorporacion-final-estado--omitido' : ''),item.estado));
            fila.append(cabeceraItem);
            const datos = [item.cabana,clave === 'actualizaciones' ? periodoActualizacion(item.periodo) : item.periodo];
            if (clave === 'cambios') datos.push(item.descripcion);
            if (clave === 'pagos') {
                if (item.monto != null) datos.push(money(item.monto));
                if (item.fecha) datos.push(fechaBreve(String(item.fecha).slice(0,10)));
                if (item.concepto) datos.push(item.concepto);
            }
            if (datos.some(Boolean)) fila.append(elemento('p','',datos.filter(Boolean).join(' · ')));
            const descripcion = clave === 'cambios' ? item.motivo : item.descripcion || item.motivo;
            if (item.cambios?.length && clave === 'actualizaciones') fila.append(cambiosResultadoIncorporacion(item.cambios));
            else if (descripcion) fila.append(elemento('p','',descripcion));
            else if (clave === 'actualizaciones') fila.append(elemento('p','','Datos actualizados con el Libro.'));
            if (item.identidad) fila.append(accionInspectorReserva(item.identidad));
            lista.append(fila);
        }
        if (!cantidad) lista.append(elemento('li','haku-incorporacion-final-vacio','Sin elementos en esta operación.'));
        else if (items.length < cantidad) lista.append(elemento('li','haku-incorporacion-final-vacio',
            `${cantidad - items.length} ${cantidad - items.length === 1 ? 'elemento sin detalle individual disponible.' : 'elementos sin detalle individual disponible.'}`));
        grupo.append(lista);
        return grupo;
    }

    function renderizarComprobanteActualizaciones(plan) {
        const comprobantes = comprobantesActualizaciones.get(plan) || [];
        const cambios = plan.reciboCambiosDetectados || [];
        if (!comprobantes.length && !cambios.length) return null;
        const cantidad = comprobantes.reduce((n,c) => n + c.cantidad,0);
        const omitidos = comprobantes.reduce((n,c) => n + c.omitidos,0);
        const bloque = elemento('section','haku-incorporacion-resultado haku-incorporacion-actualizacion-completada');
        const cabecera = elemento('div','haiku-incorporacion-cabecera haku-incorporacion-resultado-cabecera');
        const titulo = elemento('div');
        const porVerificar = cambios.some(i => i.estado === 'Por verificar');
        titulo.append(elemento('span','','LIBRO ↔ PROYECTO H'),
            elemento('strong','', porVerificar ? 'Resultado de la incorporación' :
                comprobantes.length ? 'Actualización completada' : 'Incorporación completada'));
        cabecera.append(titulo,elemento('span','haiku-incorporacion-modo',porVerificar ? 'Revisa el resultado' : 'Guardado'));
        const mensaje = elemento('p','haiku-incorporacion-aviso haku-incorporacion-resultado-mensaje',
            comprobantes.length ? `${cantidad} ${cantidad === 1 ? 'actualización confirmada' : 'actualizaciones confirmadas'} por Proyecto H. Este comprobante corresponde a los datos guardados; los pagos conservan su revisión y confirmación propias.` :
                porVerificar ? 'Revisa el resultado de cada caso.' : 'Proyecto H confirmó la incorporación.');
        const resumen = elemento('div','haiku-incorporacion-resumen haku-incorporacion-resultado-resumen');
        for (const [numero,etiqueta] of [[cantidad,'Actualizaciones del Libro'],[omitidos,'Omitidos']]) {
            const tarjeta = elemento('div','haiku-incorporacion-indicador haku-incorporacion-resultado-indicador');
            tarjeta.append(elemento('strong','',String(numero)),elemento('span','',etiqueta)); resumen.append(tarjeta);
        }
        const detalle = elemento('section','haku-incorporacion-final-detalle');
        detalle.append(elemento('h4','',comprobantes.length ? 'Detalle de las actualizaciones' : 'Detalle de esta incorporación'));
        if (comprobantes.length) detalle.append(grupoResultadoIncorporacion('actualizaciones','Actualizaciones confirmadas',cantidad,comprobantes.flatMap(c => c.actualizaciones)));
        agregarCambiosDetectados(detalle,cambios);
        if (omitidos) detalle.append(grupoResultadoIncorporacion('omitidos','Omitidos',omitidos,comprobantes.flatMap(c => c.omitidosDetalle)));
        bloque.append(cabecera,mensaje,...(comprobantes.length ? [resumen] : []),detalle);
        return bloque;
    }

    function agregarCambiosDetectados(detalle, items = []) {
        const guardados = items.filter(i => i.estado === 'Incorporado');
        const omitidos = items.filter(i => i.estado === 'Ya coincide');
        const pendientes = items.filter(i => i.estado === 'Por verificar');
        if (guardados.length) detalle.append(grupoResultadoIncorporacion('cambios','Cambios detectados incorporados',guardados.length,guardados));
        if (omitidos.length) detalle.append(grupoResultadoIncorporacion('omitidos','Cambios que ya coinciden',omitidos.length,omitidos));
        if (pendientes.length) detalle.append(grupoResultadoIncorporacion('pendientes','Cambios por verificar',pendientes.length,pendientes));
    }

    function renderizarResultadoIncorporacion(out, ejecucion, volver) {
        const r = ejecucion.resultado;
        out.className = "haiku-asistente-preview haiku-incorporacion haku-incorporacion-resultado";
        const cabecera = elemento("div", "haiku-incorporacion-cabecera haku-incorporacion-resultado-cabecera");
        const titulo = elemento("div");
        const porVerificar = ejecucion.cambiosDetectados?.some(i => i.estado === 'Por verificar');
        titulo.append(elemento("span", "", "LIBRO ↔ PROYECTO H"),
            elemento("strong", "", porVerificar ? "Resultado de la incorporación" : "Incorporación completada"));
        cabecera.append(titulo, elemento("span", "haiku-incorporacion-modo", porVerificar ? "Revisa el resultado" : "Guardado"));
        const mensaje = elemento("p", "haiku-incorporacion-aviso haku-incorporacion-resultado-mensaje", porVerificar ? "Hay cambios por verificar. Revisa el resultado de cada caso antes de volver a comparar." : "Proyecto H confirmó la operación completa. El Libro original no fue modificado.");
        const resumen = elemento("div", "haiku-incorporacion-resumen haku-incorporacion-resultado-resumen");
        for (const [cantidad, etiqueta] of [
            [r.reservas_creadas || 0, "Reservas"],
            [r.estadias_agregadas || 0, "Estadías"],
            [r.pagos_creados || 0, "Pagos"],
            [r.actualizaciones || 0, "Actualizaciones del Libro"],
            [(r.omitidos || 0) + (ejecucion.omitidosAlRevalidar || 0), "Omitidos"]
        ]) {
            const tarjeta = elemento("div", "haiku-incorporacion-indicador haku-incorporacion-resultado-indicador");
            tarjeta.append(elemento("strong", "", String(cantidad)), elemento("span", "", etiqueta));
            resumen.append(tarjeta);
        }
        out.replaceChildren(cabecera, mensaje, resumen);
        if (ejecucion.avisoRevalidacion) out.append(elemento('p','haiku-incorporacion-aviso',ejecucion.avisoRevalidacion));
        if (r.reintento) out.append(elemento("p", "haiku-incorporacion-propuesta", "La confirmación ya se había completado; se recuperó el mismo resultado sin duplicar datos."));
        if ((r.omitidos || 0) + (ejecucion.omitidosAlRevalidar || 0) > 0) out.append(elemento("p", "haiku-incorporacion-propuesta", "Los elementos que aparecieron entretanto o coincidían con datos existentes fueron omitidos."));
        const detalle = elemento('section','haku-incorporacion-final-detalle');
        detalle.append(elemento('h4','','Detalle de esta incorporación'));
        for (const [clave,etiqueta,cantidad] of [
            ['reservas','Reservas incorporadas',r.reservas_creadas || 0],
            ['estadias','Estadías añadidas',r.estadias_agregadas || 0],
            ['pagos','Pagos incorporados',r.pagos_creados || 0],
            ['actualizaciones','Actualizaciones del Libro',r.actualizaciones || 0],
            ['omitidos','Omitidos',(r.omitidos || 0) + (ejecucion.omitidosAlRevalidar || 0)]
        ]) {
            detalle.append(grupoResultadoIncorporacion(clave,etiqueta,cantidad,ejecucion.detalle?.[clave]));
        }
        agregarCambiosDetectados(detalle,ejecucion.cambiosDetectados);
        out.append(detalle);
        const acciones = elemento("div", "haiku-incorporacion-acciones");
        const boton = elemento("button", "libro-reserva-boton secundario", "Volver a la comparación");
        boton.type = "button";
        boton.addEventListener("click", volver);
        acciones.append(boton); out.append(acciones);
    }

    async function ampliarJacuzziDesdeLibro(item,cliente=root.haikuSupabase) {
        const p=item?.ampliacionJacuzzi;
        if (!p || !cliente?.rpc ||
            root.haikuTienePermiso?.('servicios.editar')!==true ||
            root.haikuTienePermiso?.('pagos.registrar')!==true)
            throw Error('No hay una propuesta vigente o faltan permisos de servicios y pagos.');
        if(!(await root.HAIKU_DIALOGOS.confirmar('¿Ampliar la misma Jacuzzi a '+p.personasFinales+' personas, con total '+
            money(p.totalFinal)+'? Se conserva el pago inicial y se genera un saldo de '+
            money(p.montoAdicional)+'. El segundo pago NO se registrará hasta aprobarlo y confirmar la incorporación.', {"accion":"Ampliar Jacuzzi","contexto":"Haku · Servicios","peligro":false}))) return null;
        const {data,error}=await cliente.rpc('haiku_libro_ampliar_jacuzzi_v1',{
            p_reserva_id:p.reservaId,
            p_estadia_id:p.estadiaId,
            p_servicio_id:p.servicioId,
            p_adicionales:p.adicionales,
            p_estado_esperado:p.esperado,
            p_origen:p.origen
        });
        if(error)throw error;
        if(data?.ok!==true || data.servicio_id!==p.servicioId ||
            Number(data.total)!==p.totalFinal || Number(data.personas_finales)!==p.personasFinales)
            throw Error('La respuesta del ajuste no confirmó los datos esperados. Vuelve a comparar antes de reintentar.');
        return data;
    }

    function limpiarRevisionTrasAmpliarJacuzzi(decisiones,aprobados,itemId) {
        decisiones.delete(claveDecisionPago(itemId));
        aprobados.delete(itemId);
        revisionesPagoManual.get(decisiones)?.delete(itemId);
        registroMedios(decisiones)?.delete(itemId);
    }

    // Los desplegables y el scroll son estado visual: no forman parte del pago.
    function capturarVistaAprobaciones(out) {
        const abiertas = Array.from(out.querySelectorAll('details.haiku-incorporacion-seccion'))
            .filter(seccion => seccion.open)
            .map(seccion => String(seccion.className || '').match(/\bhaiku-incorporacion-seccion--([a-z]+)\b/)?.[1])
            .filter(Boolean);
        const contenedor = out.closest?.('.haiku-asistente-mensajes') || null;
        const categoriaAncla = abiertas.includes('dudosos') ? 'dudosos' :
            abiertas.includes('pagos') ? 'pagos' : abiertas.includes('registrados') ? 'registrados' : null;
        const ancla = categoriaAncla
            ? out.querySelector('.haiku-incorporacion-seccion--' + categoriaAncla + ' > summary') : null;
        return {
            abiertas, contenedor, categoriaAncla,
            pagosAbiertos:Array.from(out.querySelectorAll('details.haku-pago-revisar'))
                .filter(pago => pago.open).map(pago => pago.dataset.hakuPagoId),
            scrollTop: contenedor?.scrollTop ?? null,
            anclaTop: ancla?.getBoundingClientRect?.().top ?? null
        };
    }

    function restaurarVistaAprobaciones(out, vista) {
        if (!vista) return;
        const abiertas = new Set(vista.abiertas);
        out.querySelectorAll('details.haiku-incorporacion-seccion').forEach(seccion => {
            const categoria = String(seccion.className || '').match(/\bhaiku-incorporacion-seccion--([a-z]+)\b/)?.[1];
            if (abiertas.has(categoria)) seccion.open = true;
        });
        const pagosAbiertos = new Set(vista.pagosAbiertos || []);
        out.querySelectorAll('details.haku-pago-revisar').forEach(pago => {
            if (!pagosAbiertos.has(pago.dataset.hakuPagoId)) return;
            pago.open = true;
            contenidoPendientePorPago.get(pago)?.();
        });
        const contenedor = vista.contenedor;
        if (!contenedor || contenedor.isConnected === false || !Number.isFinite(vista.scrollTop)) return;
        contenedor.scrollTop = vista.scrollTop;
        if (!vista.categoriaAncla || !Number.isFinite(vista.anclaTop)) return;
        const ancla = out.querySelector('.haiku-incorporacion-seccion--' + vista.categoriaAncla + ' > summary');
        const nuevoTop = ancla?.getBoundingClientRect?.().top;
        // Compensar los pagos aprobados que ahora aparecen en otra categoría.
        if (Number.isFinite(nuevoTop)) contenedor.scrollTop += nuevoTop - vista.anclaTop;
    }

    function bloquearVistaMientrasRevalida(out) {
        const busyAnterior = out.getAttribute?.('aria-busy') ?? null;
        const inerteAnterior = out.inert === true;
        out.inert = true;
        out.setAttribute('aria-busy', 'true');
        return () => {
            out.inert = inerteAnterior;
            if (busyAnterior === null) out.removeAttribute('aria-busy');
            else out.setAttribute('aria-busy', busyAnterior);
        };
    }

    function renderizarIncorporacion(out, plan, volver, aprobar, incorporar) {
        out.className = "haiku-asistente-preview haiku-incorporacion haku-incorporacion-sites";
        out.replaceChildren();
        const cabecera = elemento("header", "haku-incorporacion-sites-cabecera");
        const titulo = elemento("div", "haku-incorporacion-sites-titulos");
        const etapaIdentidad = plan.etapa === 'actualizar_identidad';
        const pagosHabilitados = plan.items.some(i => i.categoria === 'pagos' && !i.motivos.length);
        const etapaPagos = plan.etapaAnteriorCompletada || plan.focoPagos;
        const escrituraActiva = plan.escrituraHabilitada === true &&
            !plan.permisos.some(permiso => root.haikuTienePermiso?.(permiso) === false);
        titulo.append(elemento("span", "haku-incorporacion-sites-ceja", "LIBRO · INCORPORACIÓN SEGURA"),
            elemento("strong", "haku-incorporacion-sites-titulo", plan.actualizarEstadiasPrimero ? 'Paso 1 · Corregir reservas primero' : etapaIdentidad ? pagosHabilitados ? 'Revisar pagos · identidades pendientes' : "Paso 1 de 2 · Actualizar titular y RUT" :
                plan.etapaAnteriorCompletada ? "Paso 2 de 2 · Aprobar pagos" : plan.focoPagos ? "Aprobar comprobante de pago" : "Confirmar incorporación"));
        const controlesCabecera = elemento("div", "haku-incorporacion-sites-cabecera-controles");
        controlesCabecera.append(elemento("span", "haiku-incorporacion-modo haku-incorporacion-sites-modo" +
            (escrituraActiva ? "" : " haku-incorporacion-sites-modo--bloqueado"), escrituraActiva ? "Escritura habilitada" : "Escritura bloqueada"));
        const cerrarHaku = document.getElementById?.("haiku-asistente-cerrar");
        let cerrarVista = null;
        if (cerrarHaku) {
            cerrarVista = elemento("button", "haku-incorporacion-sites-cerrar", "×");
            cerrarVista.type = "button";
            cerrarVista.setAttribute("aria-label", "Cerrar Haku");
            cerrarVista.addEventListener("click", () => cerrarHaku.click());
            controlesCabecera.append(cerrarVista);
        }
        cabecera.append(titulo, controlesCabecera);
        const preparacion = elemento("section", "haku-incorporacion-sites-preparacion");
        preparacion.append(elemento("span", "haku-incorporacion-sites-ceja", "PREPARACIÓN"),
            elemento("strong", "", "Confirmar incorporación"));
        const aviso = elemento("p", "haiku-incorporacion-aviso haiku-asistente-preview-resumen", plan.actualizarEstadiasPrimero ?
            'Primero se corrigen las cabañas y fechas. Después se vuelve a comprobar la disponibilidad y se habilitan las nuevas reservas, sin repetir los cambios confirmados.' : etapaIdentidad ?
            "Confirma las actualizaciones válidas de cada reserva. Un documento de otro huésped queda pendiente de revisión humana. Cada pago relacionado permanece bloqueado hasta confirmar sus cambios y volver a comprobar su destino; los pagos y las reservas nuevas independientes pueden continuar." :
            plan.etapaAnteriorCompletada ? "Titular y RUT actualizados. Haku volvió a leer Proyecto H: los abonos que ya existen quedan omitidos y ahora puedes revisar únicamente los pagos pendientes." :
            plan.focoPagos ? "El titular y RUT ya coinciden. Si Bofore continúa en cambios del Libro es sólo por adultos, estado u otros datos opcionales; esos cambios no bloquean el comprobante ni se seleccionan automáticamente." :
            "El Libro de Reservas tiene prioridad. Revisa el antes y el después: se conservan los comentarios manuales y los datos no determinados; los retiros verificados del bloque importado se detallan en la vista previa. " +
                (plan.items.some(i => i.categoria === 'cambios_detectados') ? "Se guardarán los elementos seleccionados después de verificar cada cambio." :
                    "Sólo se guardará tu selección en una sola operación segura."));
        preparacion.append(aviso);
        const cambiosParciales = elemento('div','haku-incorporacion-resultado haku-incorporacion-cambios-parciales');
        cambiosParciales.hidden = true; preparacion.append(cambiosParciales);
        if(plan.resultadoPrecioCargo?.ok===true)preparacion.append(elemento('p','haiku-incorporacion-propuesta',
            `Ajuste confirmado en el cargo ${plan.resultadoPrecioCargo.cargo_id}: ${money(plan.resultadoPrecioCargo.ajuste)}. Precio final ${money(plan.resultadoPrecioCargo.precio_final)}. El pago requiere su confirmación independiente.`));
        if(plan.resultadoAplicacionExistente?.ok===true){
            const r=plan.resultadoAplicacionExistente;
            const aviso=elemento('p','haiku-incorporacion-propuesta',`Aplicación confirmada · Pago original ${r.pago_id}: ${money(r.aplicado_total_cargo)} aplicados al cargo ${r.cargo_id}. Sin aplicar: ${money(r.sin_aplicar)}. Saldo del alojamiento: ${money(r.saldo_cargo)}.`+
                (r.lecturaPendiente?' Falta releer el estado actual; vuelve a comparar.':''));
            aviso.setAttribute('role','status');preparacion.append(aviso);
        }
        for (const item of plan.items.filter(i=>i.cambioFuente)) {
            const c=item.cambioFuente, card=elemento('section','haiku-incorporacion-item');
            card.append(elemento('strong','',`CAB ${c.anterior.cabana} · ${c.anterior.titular}`),
                elemento('p','haiku-incorporacion-aviso',c.motivo));
            if(c.actual) {
                const usar=elemento('button','libro-reserva-boton secundario','Usar datos actuales');usar.type='button';
                usar.addEventListener('click',async()=>{
                    if(usar.disabled)return;usar.disabled=true;usar.textContent='Actualizando…';
                    try {
                        await plan.usarFuenteActual(c,card);
                    } catch(error) {usar.disabled=false;usar.textContent='Reintentar';card.append(elemento('p','',error.message));}
                });
                card.append(usar);
            }
            preparacion.append(card);
        }
        if (plan.actualizacionesConfirmadas) preparacion.append(elemento('p','haiku-incorporacion-continuar',
            `${plan.actualizacionesConfirmadas} actualización(es) confirmada(s). Haku volvió a comprobar los pagos. Los conflictos restantes siguen pendientes; selecciona los pagos habilitados que quieras registrar.`));
        if (plan.avisoTitularRut) {
            const aviso = elemento('p','haiku-incorporacion-aviso',plan.avisoTitularRut);
            aviso.setAttribute('role','status');
            preparacion.append(aviso);
        }
        const cifras = elemento("div", "haku-incorporacion-sites-cifras");
        const cifraListos = elemento("strong", "", "0");
        const cifraRevision = elemento("strong", "", "0");
        const listos = elemento("div", "haku-incorporacion-sites-cifra haku-incorporacion-sites-cifra--listos");
        listos.append(cifraListos, elemento("span", "", "elementos listos"));
        const revision = elemento("div", "haku-incorporacion-sites-cifra haku-incorporacion-sites-cifra--revision");
        revision.append(cifraRevision, elemento("span", "", "pagos para revisar"));
        cifras.append(listos, revision);
        const resumen = elemento("div", "haiku-incorporacion-resumen haku-incorporacion-sites-matriz");
        const comprobante = renderizarComprobanteActualizaciones(plan);
        out.replaceChildren(...(comprobante ? [comprobante] : []),cabecera,preparacion,cifras,resumen);

        const resumenCambios = elemento("p", "haiku-incorporacion-continuar");
        if (plan.items.some(i => i.categoria === 'cambios_detectados')) preparacion.append(resumenCambios);
        const cancelaciones = elemento("section", "haku-incorporacion-sites-cancelaciones");
        root.HAIKU_LIBRO_CANCELACIONES_V1?.adjuntar(cancelaciones, plan, plan.generacion);

        const indicadores = {};
        for (const [clave, etiqueta] of [["nuevas", "Reservas"], ["estadias", "Estadías"], ["actualizaciones", "Actualizaciones"], ["pagos", "Pagos"], ["dudosos", "Dudosos"], ["pendientes", "Pendientes"]]) {
            const tarjeta = elemento("div", "haiku-incorporacion-indicador haku-incorporacion-sites-metrica");
            indicadores[clave] = elemento("strong", "", "0");
            tarjeta.append(indicadores[clave], elemento("span", "", etiqueta));
            resumen.append(tarjeta);
        }

        const controles = new Map();
        const contenidosCategoria = new Map();
        let conteoGrupoListos = null;
        let confirmar = null, guardando = false, volverAComparar = false, seleccionAlConflicto = null;
        const idsEtapa = new Set(plan.actualizacionesIdentidad || []);
        const confirmacionPendiente = () => !!plan.solicitudPendiente && !plan.solicitudPendiente.confirmada;
        const confirmarTitular = escrituraActiva && plan.confirmarTitularPorRut ? async id => {
            if (guardando || confirmacionPendiente()) return;
            const inicio = out.firstElementChild;
            const vista = capturarVistaAprobaciones(out);
            const desbloquear = bloquearVistaMientrasRevalida(out);
            try {
                const siguiente = await plan.confirmarTitularPorRut(id);
                if (out.isConnected === false || out.firstElementChild !== inicio) return;
                if (siguiente.items.some(item => item.id === id && item.titularPorRut?.confirmado)) vista.abiertas.push('nuevas');
                renderizarIncorporacion(out,siguiente,volver,aprobar,incorporar);
                restaurarVistaAprobaciones(out,vista);
            } finally {
                desbloquear();
            }
        } : null;
        const correspondeEtapa = item => !item.etapaSiguiente;
        const firmaSeleccionActual = () => JSON.stringify(plan.items.filter(i => i.seleccionado).map(i => i.id).sort());
        const esElegible = item => !item.motivos.length && CATEGORIAS_GUARDABLES.includes(item.categoria) &&
            correspondeEtapa(item) && item.dependeDe.every(id => plan.items.find(x => x.id === id)?.seleccionado);
        const seleccionados = () => plan.items.filter(item => item.seleccionado && esElegible(item));
        const incorporacionDirecta = seleccion => !etapaIdentidad && !plan.focoPagos &&
            seleccion.some(i => i.esCambioDetectado || (plan.permiteLoteCambios && i.categoria === 'actualizaciones')) &&
            seleccion.every(i => (i.esCambioDetectado || i.categoria !== 'pagos') &&
                !i.pagoLibro && !i.reprogramacion && !i.decisionPagoManual &&
                !['titular_nombre','titular_numero_documento','titular_tipo_documento']
                    .some(campo => campo in (i.payload?.reserva?.despues || {})) &&
                !(i.payload?.estadias || []).some(e => e.resolucion_manual));
        const actualizar = () => {
            for (const item of plan.items) {
                const control = controles.get(item.id);
                if (!control) continue;
                const dependencia = item.dependeDe.some(id => !plan.items.find(x => x.id === id)?.seleccionado);
                const noElegible = !!item.motivos.length || dependencia || !correspondeEtapa(item) || !CATEGORIAS_GUARDABLES.includes(item.categoria);
                control.disabled = guardando || confirmacionPendiente() || !escrituraActiva || noElegible;
                if (noElegible) { control.checked = false; item.seleccionado = false; }
                else control.checked = item.seleccionado;
            }
            indicadores.nuevas.textContent = plan.items.filter(i => i.categoria === "nuevas" && i.seleccionado).length;
            indicadores.estadias.textContent = plan.items.filter(i => i.categoria === "estadias" && i.seleccionado).reduce((n, i) => n + (i.payload?.estadias?.length || 0), 0);
            indicadores.actualizaciones.textContent = plan.items.filter(i => i.categoria === "actualizaciones" && i.seleccionado).length;
            indicadores.pagos.textContent = plan.items.filter(i => i.categoria === "pagos" && i.seleccionado).length;
            indicadores.dudosos.textContent = plan.items.filter(i => i.categoria === "dudosos").length;
            indicadores.pendientes.textContent = plan.items.filter(i => i.categoria === "pendientes" || i.motivos.length && i.categoria !== "dudosos").length;
            cifraListos.textContent = String(plan.items.filter(esElegible).length);
            cifraRevision.textContent = indicadores.dudosos.textContent;
            if (conteoGrupoListos) conteoGrupoListos.textContent = `${cifraListos.textContent} elemento${cifraListos.textContent === "1" ? "" : "s"}`;
            const seleccion = seleccionados();
            resumenCambios.textContent = [
                ['cancelar_reserva', 'reserva por cancelar', 'reservas por cancelar'],
                ['cancelar_servicio', 'servicio por cancelar', 'servicios por cancelar'],
                ['agregar_servicio', 'servicio por agregar', 'servicios por agregar']
            ].map(([tipo, singular, plural]) => {
                const n = seleccion.filter(i => i.tipoCambio === tipo).length;
                return n && `${n} ${n === 1 ? singular : plural}`;
            }).filter(Boolean).join(' · ');
            resumenCambios.hidden = !resumenCambios.textContent;
            if (confirmar) {
                if (volverAComparar && seleccionAlConflicto !== firmaSeleccionActual()) volverAComparar = false;
                const cantidad = seleccion.length;
                const comprobanteFoco = plan.focoComprobanteId ? plan.items.find(item => item.distribucionManual?.id === plan.focoComprobanteId)?.distribucionManual : null;
                confirmar.disabled = guardando || !escrituraActiva || (!volverAComparar && cantidad === 0);
                if (!guardando) confirmar.textContent = volverAComparar ? "Volver a comparar con datos actuales" : confirmacionPendiente() ? 'Reintentar confirmación' : etapaIdentidad && cantidad && seleccionados().every(i => idsEtapa.has(i.id)) ? "Actualizar titular y RUT" :
                    comprobanteFoco && cantidad ? `Registrar comprobante de ${money(comprobanteFoco.total)}` :
                    incorporacionDirecta(seleccion) && cantidad === Number(cifraListos.textContent) ? `Incorporar todo lo seguro (${cantidad})` :
                    incorporacionDirecta(seleccion) ? `Incorporar ${cantidad} elemento${cantidad === 1 ? " seguro" : "s seguros"}` :
                    cantidad ? `Continuar con ${cantidad} elemento${cantidad === 1 ? "" : "s"} listo${cantidad === 1 ? "" : "s"}` :
                    plan.focoPagos ? "Aprueba el comprobante completo" : "Selecciona al menos un elemento listo";
            }
        };

        const grupos = [
            ["listos", "Listos para incorporar", [
                ["nuevas", "Reservas nuevas", "＋"],
                ["actualizaciones", "Cambios detectados", "⇄"],
                ["estadias", "Estadías a añadir", "▣"],
                ["pagos", "Pagos preparados", "▤"]
            ]],
            ["decision", "Requieren decisión", [
                ["dudosos", "Pagos para revisar", "!"],
                ["pendientes", "Casos pendientes", "!"]
            ]],
            ["trazabilidad", "Ya conciliados y trazabilidad", [
                ["asociadas", "Reservas ya asociadas", "✓"],
                ["registrados", "Pagos ya registrados", "▤"],
                ["omitidos", "Ya existe / omitido", "⊘"]
            ]]
        ];
        const subtitulos = {listos:"0 elementos",decision:"Revisión manual",trazabilidad:"Sin duplicar registros"};
        for (const [claveGrupo, tituloGrupo, categorias] of grupos) {
            const grupo = elemento("section", `haku-incorporacion-sites-grupo haku-incorporacion-sites-grupo--${claveGrupo}`);
            const cabeceraGrupo = elemento("div", "haku-incorporacion-sites-grupo-cabecera");
            const subtitulo = elemento("span", "", subtitulos[claveGrupo]);
            if (claveGrupo === "listos") conteoGrupoListos = subtitulo;
            cabeceraGrupo.append(elemento("strong", "", tituloGrupo), subtitulo);
            grupo.append(cabeceraGrupo);
            for (const [categoria, tituloSeccion, icono] of categorias) {
                const items = plan.items.filter(i => categoria === 'registrados'
                    ? i.categoria === 'omitidos' && i.pagoYaRegistrado
                    : !i.cambioFuente && (i.categoria === categoria || (categoria === 'actualizaciones' && i.categoria === 'cambios_detectados')) &&
                        (categoria !== 'omitidos' || !i.pagoYaRegistrado));
                if (categoria === 'registrados' && !items.length) continue;
                const seccion = elemento("details", `haiku-incorporacion-seccion haiku-incorporacion-seccion--${categoria} haku-incorporacion-sites-fila`);
                const revisionManual = revisionesVisualesManualPago.get(plan);
                if (revisionManual?.activo && items.some(item => item.id === revisionManual.itemId)) seccion.open = true;
                const summary = elemento("summary", "haku-incorporacion-sites-fila-cabecera");
                summary.append(elemento("span", "haku-incorporacion-sites-fila-icono", icono),
                    elemento("span", "haku-incorporacion-sites-fila-titulo", tituloSeccion),
                    elemento("strong", "haku-incorporacion-sites-fila-cantidad", String(items.length)),
                    elemento("span", "haku-incorporacion-sites-fila-flecha", "⌄"));
                seccion.append(summary);
                const contenido = elemento("div", "haiku-incorporacion-lista haku-incorporacion-sites-fila-detalle");
                if (categoria === "actualizaciones" && items.some(item => item.payload?.tipo === "reserva_actualizar"))
                    contenido.append(elemento("p", "haku-actualizacion-libro__guia", "Los cambios seleccionados se guardan al confirmar."));
                if (!items.length) contenido.append(elemento("p", "haiku-incorporacion-vacio", "Sin elementos en esta categoría."));
                else items.forEach(item => contenido.append(renderizarItemIncorporacion(item, controles, actualizar, aprobar,
                    contextoVisualPlanes.get(plan),plan,confirmarTitular)));
                seccion.append(contenido);
                contenidosCategoria.set(categoria, contenido);
                grupo.append(seccion);
            }
            out.append(grupo);
        }
        if (cancelaciones.children.length) out.querySelector(".haku-incorporacion-sites-grupo--decision")?.append(cancelaciones);
        actualizar();

        const ayuda = elemento("details", "haiku-incorporacion-ayuda haku-incorporacion-sites-fila");
        const permisos = plan.permisos.map(p => p + " · " + (root.haikuTienePermiso?.(p) === true ? "disponible" : "por verificar"));
        ayuda.append(elemento("summary", "", "Información de la incorporación"));
        const listaAyuda = elemento("ul");
        listaAyuda.append(elemento("li", "", "Los pagos se revisan bajo el bloque del día de Check-In."));
        listaAyuda.append(elemento("li", "", "Los datos desconocidos permanecen como “sin dato”."));
        permisos.forEach(p => listaAyuda.append(elemento("li", "", `Permiso ${p}`)));
        ayuda.append(listaAyuda);
        const infoSummary = ayuda.querySelector("summary");
        if (infoSummary) {
            infoSummary.className = "haku-incorporacion-sites-fila-cabecera";
            infoSummary.replaceChildren(elemento("span", "haku-incorporacion-sites-fila-icono", "▤"),
                elemento("span", "haku-incorporacion-sites-fila-titulo", "Información de la incorporación"),
                elemento("strong", "haku-incorporacion-sites-fila-cantidad", "i"),
                elemento("span", "haku-incorporacion-sites-fila-flecha", "⌄"));
        }
        out.querySelector(".haku-incorporacion-sites-grupo--trazabilidad")?.append(ayuda);

        const elegiblesAhora = plan.items.filter(item => !item.motivos.length && correspondeEtapa(item) && CATEGORIAS_GUARDABLES.includes(item.categoria) &&
            (!plan.focoPagos || item.categoria === 'pagos') &&
            (!plan.focoComprobanteId || item.distribucionManual?.id === plan.focoComprobanteId));
        const aprobables = plan.items.filter(item => item.categoria === "dudosos" && item.aprobable && !item.distribucionManual && !item.manualPago);
        const distribuciones = [...new Map(plan.items.filter(item => item.distribucionManual)
            .map(item => [item.distribucionManual.id, item.distribucionManual])).values()];
        const comprobantesAprobables = distribuciones.map(distribucion => ({
            distribucion,
            items:distribucion.ids.map(id => plan.items.find(item => item.id === id)).filter(Boolean)
        })).filter(grupo => grupo.items.length === grupo.distribucion.ids.length &&
            grupo.items.every(item => item.payload?.aprobado_manualmente === true || item.aprobable) &&
            grupo.items.some(item => item.aprobable));
        const pendientes = plan.items.filter(item => item.categoria === "pendientes" || item.motivos.length && item.categoria !== "dudosos");
        const atajosListos = elemento("div", "haiku-incorporacion-atajos haku-incorporacion-sites-atajos-listos");
        const atajos = elemento("div", "haiku-incorporacion-atajos haku-incorporacion-sites-atajos-revision");
        if (elegiblesAhora.length) {
            const seleccionar = elemento("button", "haiku-incorporacion-atajo", "Seleccionar todo lo listo");
            seleccionar.type = "button";
            seleccionar.addEventListener("click", () => {
                if (guardando || confirmacionPendiente()) return;
                elegiblesAhora.forEach(item => { item.seleccionado = true; });
                actualizar();
            });
            atajosListos.append(seleccionar);
        }
        if (aprobar) for (const grupo of comprobantesAprobables) {
            const aprobarComprobante = elemento("button", "haiku-incorporacion-atajo haiku-incorporacion-atajo--aprobar",
                `Aprobar comprobante completo · ${money(grupo.distribucion.total)}`);
            aprobarComprobante.type = "button";
            aprobarComprobante.title = grupo.distribucion.tipo === 'grupo_alojamiento_penalidad' ?
                "Aprueba juntas las dos partes de alojamiento y la penalidad; el servidor volverá a validar el saldo exacto." :
                "Aprueba juntas todas las partes del mismo comprobante.";
            aprobarComprobante.addEventListener("click", () => ejecutarAprobacionVisual(aprobarComprobante,
                () => aprobar(grupo.items.filter(item => item.aprobable).map(item => item.id)), atajos));
            atajos.append(aprobarComprobante);
        }
        if (aprobables.length && aprobar) {
            const aprobarTodos = elemento("button", "haiku-incorporacion-atajo haiku-incorporacion-atajo--aprobar", `Aprobar ${aprobables.length} pago${aprobables.length === 1 ? "" : "s"} revisable${aprobables.length === 1 ? "" : "s"}`);
            aprobarTodos.type = "button";
            aprobarTodos.title = "Incluye sólo pagos cuyo único requisito pendiente es tu aprobación manual.";
            aprobarTodos.addEventListener("click", () => ejecutarAprobacionVisual(aprobarTodos,
                () => aprobar(aprobables.map(item => item.id)), atajos));
            atajos.append(aprobarTodos);
        }
        if (atajosListos.children.length) out.querySelector(".haku-incorporacion-sites-grupo--listos")?.append(atajosListos);
        if (atajos.children.length) contenidosCategoria.get("dudosos")?.append(atajos);
        if (pendientes.length) out.querySelector(".haku-incorporacion-sites-grupo--decision")?.append(
            elemento("p", "haiku-incorporacion-continuar", `${pendientes.length} caso${pendientes.length === 1 ? "" : "s"} pendiente${pendientes.length === 1 ? "" : "s"} quedará${pendientes.length === 1 ? "" : "n"} fuera. Puedes continuar con los elementos listos.`));

        const acciones = elemento("footer", "haiku-incorporacion-acciones haku-incorporacion-sites-pie");
        const atras = elemento("button", "libro-reserva-boton secundario", "Volver");
        atras.type = "button";
        atras.addEventListener("click", volver);
        confirmar = elemento("button", "libro-reserva-boton", "Continuar con los elementos listos");
        confirmar.type = "button";
        confirmar.addEventListener("click", async () => {
            if (guardando || confirmar.disabled) return;
            if (volverAComparar) {
                confirmar.disabled = true;
                confirmar.textContent = 'Actualizando comparación…';
                await volver();
                return;
            }
            const seleccion = seleccionados();
            const nuevas = seleccion.filter(i => i.categoria === "nuevas").length;
            const estadias = seleccion.filter(i => i.categoria === "estadias").reduce((n, i) => n + (i.payload?.estadias?.length || 0), 0);
            const pagos = seleccion.filter(i => i.categoria === "pagos").length;
            if (!seleccion.length) return;
            const comprobanteFoco = plan.focoComprobanteId ? seleccion.find(item => item.distribucionManual?.id === plan.focoComprobanteId)?.distribucionManual : null;
            const multicabana = comprobanteFoco?.tipo === 'webpay_multicabana' ? comprobanteFoco : null;
            const detalleMulticabana = multicabana?.componentes
                .map(parte => `CAB ${parte.cabana} · ${money(parte.monto)}`).join('\n');
            const texto = etapaIdentidad ?
                `Se actualizarán el titular y RUT en ${seleccion.filter(i => idsEtapa.has(i.id)).length} reserva(s) exacta(s), se incorporarán ${nuevas} reserva(s) nueva(s) independiente(s) y ${pagos} pago(s) ya habilitado(s). Los pagos con actualizaciones pendientes siguen bloqueados. ¿Confirmas esta selección?` :
                multicabana ? `Confirma un WebPay de ${money(multicabana.total)} y su reparto.\n${detalleMulticabana}` +
                    (multicabana.total_declarado != null && multicabana.total_declarado !== multicabana.total ?
                        `\nLa glosa del Libro dice ${money(multicabana.total_declarado)}. Confirma que el comprobante respalda ${money(multicabana.total)}.` : '') :
                comprobanteFoco?.tipo === 'grupo_alojamiento_penalidad' ? `Se registrará un único comprobante de ${money(comprobanteFoco.total)}. Proyecto H volverá a validar el grupo, el ajuste del 10% y que el saldo quede exactamente en cero. ¿Confirmas?` :
                comprobanteFoco ? `Se registrará un único comprobante de ${money(comprobanteFoco.total)} con el reparto aprobado. ¿Confirmas?` :
                `Se incorporarán ${nuevas} reserva(s), ${estadias} estadía(s) y ${pagos} pago(s), además de ${seleccion.filter(i => i.categoria === "actualizaciones").length} actualización(es) con los datos del Libro. Proyecto H volverá a comprobar duplicados antes de guardar. ¿Confirmas?`;
            if (!incorporacionDirecta(seleccion)) {
                const cambios = seleccion.filter(i => i.esCambioDetectado).map(i => i.etiquetaCambio + ' · ' + i.texto);
                const detalle = cambios.length ? texto + '\n\n' + cambios.join('\n') : texto;
                guardando = true;
                actualizar();
                try {
                    if (!(await root.HAIKU_DIALOGOS.confirmar(detalle, {"accion":"Incorporar selección","contexto":"Haku · Libro","peligro":!!cambios.length}))) return;
                } finally {
                    guardando = false;
                    actualizar();
                }
            }
            guardando = true; atras.disabled = true;
            if (cerrarVista) cerrarVista.disabled = true;
            confirmar.setAttribute("aria-busy", "true");
            actualizar();
            confirmar.textContent = "Revalidando y guardando…";
            aviso.textContent = etapaIdentidad ? "Guardando titular y RUT antes de volver a comprobar los pagos…" : "Comprobando cambios recientes y ejecutando la incorporación completa…";
            try {
                const ejecucion = await incorporar(plan);
                // La memoria vuelve a consultar H en segundo plano. Un fallo
                // de lectura no debe provocar un reintento de la escritura.
                void Promise.resolve().then(() => root.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.()).catch(() => {});
                if (!ejecucion.siguientePlan) renderizarResultadoIncorporacion(out, ejecucion, volver);
                await Promise.allSettled([
                    Promise.resolve().then(() => root.haikuSincronizarReservasSupabase?.()),
                    Promise.resolve().then(() => root.haikuCargarAbonosSupabase?.()),
                    Promise.resolve().then(() => root.haikuCargarSaldosCheckinSupabase?.())
                ]);
                // La escritura ya fue confirmada. Publicar una generación nueva
                // para el día visible, incluso si los refresh anteriores delegaron.
                await Promise.allSettled([
                    Promise.resolve().then(() => root.HAIKU_RESUMEN_REFRESH_V1?.activo()
                        ? root.HAIKU_RESUMEN_REFRESH_V1.solicitar(undefined, {
                            categoria: "Libro", evento: "incorporación confirmada", tipo: "externo"
                        }) : undefined)
                ]);
                if (ejecucion.siguientePlan) renderizarIncorporacion(out, ejecucion.siguientePlan, volver, aprobar, incorporar);
            } catch (error) {
                guardando = false; atras.disabled = confirmacionPendiente();
                if (cerrarVista) cerrarVista.disabled = confirmacionPendiente();
                confirmar.removeAttribute?.("aria-busy");
                const cambiosConfirmados = (error.haikuCambiosDetectados || []).filter(i => ['Incorporado','Ya coincide'].includes(i.estado));
                if (error.planActual?.items.some(i=>i.cambioFuente) && !cambiosConfirmados.length) {
                    const nuevo=restaurarSeleccionIncorporacion(error.planActual,plan);
                    contextoVisualPlanes.set(plan,contextoVisualPlanes.get(nuevo));
                    Object.assign(plan,nuevo);
                    renderizarIncorporacion(out,plan,volver,aprobar,incorporar);
                    return;
                }
                volverAComparar = error.haikuConflictoDatos === true;
                seleccionAlConflicto = firmaSeleccionActual();
                confirmar.textContent = volverAComparar ? "Volver a comparar con datos actuales" : "Reintentar confirmación";
                const serviciosParciales = error.haikuPagosConfirmados === undefined
                    ? resumenResultadosServicios4C(plan.solicitudPendiente?.servicios) : error;
                const parciales = [];
                if (cambiosConfirmados.length) {
                    const n = cambiosConfirmados.length, soloCancelaciones = cambiosConfirmados.every(i => i.tipoCambio === 'cancelar_reserva');
                    parciales.push(n === 1 ? soloCancelaciones ? '1 cancelación ya confirmada' : '1 cambio ya confirmado' :
                        `${n} ${soloCancelaciones ? 'cancelaciones ya confirmadas' : 'cambios ya confirmados'}`);
                }
                cambiosParciales.replaceChildren();
                agregarCambiosDetectados(cambiosParciales,error.haikuCambiosDetectados);
                cambiosParciales.hidden = !cambiosParciales.children.length;
                if (serviciosParciales.haikuPagosConfirmados) parciales.push(`${serviciosParciales.haikuPagosConfirmados} pago(s) de servicios creado(s) y confirmado(s)`);
                if (serviciosParciales.haikuPagosOmitidos) parciales.push(`${serviciosParciales.haikuPagosOmitidos} pago(s) de servicios omitido(s) porque ya existían`);
                if (serviciosParciales.haikuPagosInciertos) parciales.push(`${serviciosParciales.haikuPagosInciertos} operación(es) de servicios con resultado incierto; podrían haberse ejecutado`);
                const resumenParcial = parciales.length ? parciales.join('; ') + '. ' : '';
                aviso.textContent = volverAComparar
                    ? (resumenParcial ? resumenParcial + 'No se confirmó el lote restante: ' : "No se guardó nada: ") +
                        (error.message || "Proyecto H cambió") + ". Vuelve a comparar para identificar los casos pendientes, o desmarca las actualizaciones que requieren revisión y confirma una selección independiente. Haku conserva las selecciones compatibles y vuelve a comprobar cada pago."
                    : "No se pudo confirmar: " + resumenParcial + (error.message || "error desconocido") + ". No cierres esta vista; el reintento de red usa la misma operación para evitar duplicados.";
                actualizar();
            }
        });
        actualizar();
        acciones.append(atras, confirmar);
        out.append(acciones);
    }

    function avisarVersionAnterior(out) {
        if (!out || out.dataset?.haikuTitularesOrigen === "proyecto" || out.querySelector?.('[data-haiku-libro-aviso-version]')) return;
        const aviso = document.createElement('p');
        aviso.className = 'haiku-libro-nota';
        aviso.dataset.haikuLibroAvisoVersion = '1';
        aviso.textContent = out.dataset.haikuTitularesOrigen === "libro" ?
            "El Libro cargado cambió. Repite la consulta para ver la nueva versión." :
            'Llegó una actualización del Libro. Puedes continuar: comprobaré los datos de esta consulta al incorporar.';
        out.appendChild(aviso);
    }

    async function enviar(texto) {
        ocupado = true;
        const campo = document.getElementById("haiku-asistente-texto"), boton = document.getElementById("haiku-asistente-enviar");
        campo.disabled = true;
        boton.disabled = true;
        campo.value = "";
        campo.dispatchEvent(new Event("input", { bubbles: true }));
        mensaje("usuario", texto);
        const out = mensaje("asistente", intencionTitulares(texto)?.proyecto ? "Consultando titulares en Proyecto H…" : "Leyendo la estructura del Libro local…");
        try {
            const result = await consultar(texto);
            if (result.q.titulares) renderizarTitulares(out, result);
            else if (result.q.versiones) renderizarVersiones(out, result);
            else if (result.q.comparar) renderizarComparacion(out, result);
            else renderizarConsultaLibro(out, result);
            if (result.generacion !== undefined && result.generacion !== root.HAIKU_LIBRO_RESERVA_V1?.estado?.().generacion) avisarVersionAnterior(out);
        } catch (error) {
            out.className = "haiku-asistente-mensaje haiku-asistente-mensaje--asistente";
            out.textContent = error.message || "No pude completar la lectura del Libro.";
        } finally {
            ocupado = false;
            campo.disabled = false;
            campo.dispatchEvent(new Event("input", { bubbles: true }));
            out.scrollIntoView({ block: "nearest" });
        }
    }

    function interceptar(event) {
        const target = event.type === "click"
            ? event.target?.closest?.("#haiku-asistente-enviar")
            : event.target?.id === "haiku-asistente-texto" && (event.ctrlKey || event.metaKey) && event.key === "Enter";
        if (!target) return;
        const texto = document.getElementById("haiku-asistente-texto")?.value.trim();
        if (!esLibro(texto)) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        if (ocupado || root.HAIKU_ASISTENTE?.procesando?.()) return;
        if (document.querySelector("#haiku-asistente-adjuntos .haiku-asistente-adjunto")) {
            mensaje("asistente", "Para consultar el Libro, retira las capturas adjuntas. Usaré el XLSX cargado en Libro de Reserva.");
            return;
        }
        enviar(texto);
    }

    root.addEventListener("click", interceptar, true);
    root.addEventListener("keydown", interceptar, true);
    root.addEventListener("haiku:libro-version-cargada", () => {
        document.querySelectorAll('[data-haiku-libro-respuesta="1"]:not(.haiku-asistente-mensaje--usuario)').forEach(avisarVersionAnterior);
    });

    const acciones = document.querySelector("#seccion-libro-reserva .libro-reserva-acciones");
    const nota = document.querySelector("#seccion-libro-reserva .libro-reserva-nota span:last-child");
    if (nota) nota.textContent = "Haku puede consultar esta copia local sin modificar el original ni guardarla en Google o Supabase. En PC se conservan como máximo el Libro actual y el anterior; Quitar libro de memoria borra ambos.";

    if (acciones) {
        const boton = document.createElement("button");
        boton.type = "button";
        boton.className = "libro-reserva-boton secundario";
        boton.textContent = "Consultar Libro con Haku";
        boton.addEventListener("click", () => {
            root.HAIKU_ASISTENTE?.abrir?.();
            const campo = document.getElementById("haiku-asistente-texto");
            if (campo) {
                campo.value = "Libro: ";
                campo.dispatchEvent(new Event("input", { bubbles: true }));
                campo.focus();
            }
        });
        acciones.append(boton);
    }
})(typeof window !== "undefined" ? window : globalThis);

