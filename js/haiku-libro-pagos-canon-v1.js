// ========================================
// HAKU · LIBRO · CANON DE PAGOS V1
// Capa conservadora previa a la conciliación Libro ↔ Proyecto H.
//
// Reglas:
// - BOVTAR sí identifica una transacción de tarjeta.
// - BOVE es un dato administrativo/tributario y NO demuestra un pago nuevo.
// - Conserva conjuntamente el canal WebPay y el tipo de tarjeta.
// - Reconstruye una transacción distribuida cuando sus aplicaciones comparten
//   identidad fuerte y contexto inequívoco. Si hay total declarado, exige suma exacta.
// - No inventa identidad para efectivo/transferencia sin referencia transaccional.
//
// Esta capa no escribe en Supabase ni modifica el XLSX. Sólo normaliza la
// copia semántica devuelta por Libro de Reserva antes de que Haku compare.
// ========================================
(function (root) {
    "use strict";

    let instalado = false;
    const mediosCanonicos = Object.freeze({
        transferencia:'Transferencia', tarjeta_credito:'Tarjeta de crédito', tarjeta_debito:'Tarjeta de débito',
        tarjeta_sin_especificar:'Tarjeta (sin especificar)',
        webpay_credito:'WebPay crédito', webpay_debito:'WebPay débito', efectivo:'Efectivo',
        airbnb_prepaid_card:'Airbnb Prepaid Card'
    });
    // La decisión explícita se aplica después de inferir desde el texto. Nunca
    // convierte una abreviatura en evidencia ni altera el objeto original.
    function pagoConMedioManual(pago, medio) {
        if (!Object.hasOwn(mediosCanonicos,medio)) throw Error('Selecciona un medio de pago válido.');
        if (medio === 'tarjeta_sin_especificar' && (!canonId(pago.folio) || !canonId(pago.bovtar) || pago.codigo_autorizacion))
            throw Error('Tarjeta (sin especificar) requiere Folio y BOVTAR del comprobante POS.');
        return {...corregirPago(structuredClone(pago)),medio_pago:medio};
    }

    function asegurarUiPagos() {
        if (!root.document) return;
        if (!document.getElementById("haiku-libro-pagos-ui-v1-script")) {
            const script = document.createElement("script");
            script.id = "haiku-libro-pagos-ui-v1-script";
            script.src = "js/haiku-libro-pagos-ui-v1.js?v=5";
            script.defer = true;
            document.head.appendChild(script);
        }
        if (!document.getElementById("haiku-libro-pagos-seleccion-v1-script")) {
            const seleccion = document.createElement("script");
            seleccion.id = "haiku-libro-pagos-seleccion-v1-script";
            seleccion.src = "js/haiku-libro-pagos-seleccion-v1.js?v=2";
            seleccion.defer = true;
            document.head.appendChild(seleccion);
        }
        if (!document.getElementById("haiku-libro-pagos-duplicados-v1-script")) {
            const duplicados = document.createElement("script");
            duplicados.id = "haiku-libro-pagos-duplicados-v1-script";
            duplicados.src = "js/haiku-libro-pagos-duplicados-v1.js?v=1";
            duplicados.defer = true;
            document.head.appendChild(duplicados);
        }
    }

    function normalizarTexto(valor) {
        return String(valor || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/\s+/g, " ")
            .trim();
    }

    function canonId(valor) {
        return String(valor || "").replace(/[^a-z0-9]/gi, "").toLowerCase();
    }

    function liquidacionAirbnbPendiente(texto) {
        return /\bpendiente\s+(?:por\s+|de\s+)?recibir\s+(?:la\s+)?(?:transf(?:erencia)?\.?|liquidacion|pago)\s+(?:de\s+)?airbnb\b/.test(normalizarTexto(texto));
    }

    function firmaComprobanteAirbnb(texto) {
        const t = normalizarTexto(texto);
        if (!/\bel viajero ha pagado\b/.test(t) && !liquidacionAirbnbPendiente(t)) return false;
        // Dos rótulos distintos del mismo comprobante; ni un canal, un monto
        // ni repetir una señal acreditan el medio. No agrega fecha o identidad.
        // Al pegar el correo, el importe puede quedar junto al rótulo.
        const desglose = [
            /\bcomision de servicio del viajero(?=\b|\d)/,
            /\bcomision de servicio del anfitrion(?=\b|\d)/,
            /\bimpuesto sobre el uso de la propiedad\b/,
            /\bprecio de la habitacion\b/,
            /\bcobro del anfitrion\b/,
            /\bganas(?=\b|\d)/
        ];
        return desglose.filter(senal => senal.test(t)).length >= 2;
    }

    function montoRotuladoAirbnb(texto, patron) {
        const coincidencias = [...texto.matchAll(patron)];
        const monto = coincidencias.length === 1 ? coincidencias[0][1] : '';
        if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+|\d{1,3}(?:,\d{3})+)$/.test(monto)) return null;
        const numero = Number(monto.replace(/[.,]/g, ''));
        return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
    }

    function desgloseComprobanteAirbnb(texto) {
        if (!firmaComprobanteAirbnb(texto)) return null;
        const secciones = normalizarTexto(texto).split(/\bcobro del anfitrion\b/);
        const totalViajero = montoRotuladoAirbnb(secciones[0], /\btotal\s*\(\s*clp\s*\)\s*:?\s*\$?\s*([\d.,]+)(?![\w.,])/g);
        if (!totalViajero) return null;
        const gananciasAnfitrion = secciones.length === 2 ? montoRotuladoAirbnb(secciones[1],
            /\bganas\s*:?\s*\$?\s*([\d.,]+)(?![\w.,]|\s*(?:usd\b|us\$|eur\b|€))/g) : null;
        return {total_viajero:totalViajero, ganancias_anfitrion:gananciasAnfitrion};
    }

    function medioDesdeTexto(pago) {
        const t = normalizarTexto(`${pago?.texto_original || ""} ${pago?.concepto || ""}`);
        if (/\b(?:airbnb\s+prepaid\s+card|prepaid\s+card\s+airbnb|prepago\s+(?:de\s+)?airbnb)\b/.test(t) || firmaComprobanteAirbnb(pago?.texto_original))
            return "airbnb_prepaid_card";
        const webpay = /\bweb\s*pay(?=\b|(?:x|por)\s*confirmar\b|confirmad[oa]\b)/.test(t);
        const debito = /\bdebito\b/.test(t);
        const tdc = /\btdc\b/.test(t);
        const credito = tdc || /\bcredito\b/.test(t);
        if (tdc && (debito || /\b(?:transf(?:erencia)?|efectivo)\b/.test(t))) return webpay ? "webpay" : null;
        if (debito) return webpay ? "webpay_debito" : "debito";
        if (credito) return webpay ? "webpay_credito" : "credito";
        if (/\btransf(?:erencia)?\b/.test(t)) return "transferencia";
        if (/\befectivo\b/.test(t)) return "efectivo";
        if (webpay) return "webpay";
        return pago?.medio_pago || null;
    }

    function claveTransaccionFuerte(pago) {
        if (medioDesdeTexto(pago) === "airbnb_prepaid_card") return null;
        const codAut = canonId(pago?.codigo_autorizacion);
        if (codAut) return `codaut:${codAut}`;
        const folio = canonId(pago?.folio), bovtar = canonId(pago?.bovtar);
        return folio && bovtar ? `voucher:${folio}:${bovtar}` : null;
    }

    function aplicarTarjetaPosSinTipo(pago) {
        if (!pago || pago.medio_pago || pago.codigo_autorizacion || pago.pago_recibido !== true ||
            pago.estado_pago !== 'registrado_en_libro' || pago.moneda !== 'CLP' ||
            !Number.isSafeInteger(pago.monto) || pago.monto <= 0 || pago.fecha_comprobante_variable ||
            !pago.origen?.hoja || !pago.origen?.celda || notaFinanciera(pago) ||
            (pago.clasificacion_financiera && pago.clasificacion_financiera !== 'pago_real')) return pago;
        const fila = pago.evidencia_financiera;
        if (fila?.sector !== 'pagos' || fila.estructura_fila !== 'fecha_detalle_concepto_monto' ||
            !['fecha','detalle','concepto','monto'].every(campo => fila.columnas_ocupadas?.[campo] === true) ||
            ![pago.folio,pago.bovtar].every(v => /^\d*[1-9]\d*$/.test(String(v || '').trim()))) return pago;
        const fecha = String(pago.fecha_comprobante || '');
        const comprobante = Date.parse(fecha + 'T12:00:00Z');
        if (!/^\d{4}-\d{2}-\d{2}$/.test(fecha) || !Number.isFinite(comprobante) ||
            new Date(comprobante).toISOString().slice(0,10) !== fecha) return pago;
        const texto = normalizarTexto(`${pago.texto_original || ''} ${pago.concepto || ''}`);
        if (/\b(?:web\s*pay|transf(?:erencia)?|efectivo|airbnb\s+prepaid\s+card|credito|debito|tdc|tdd|tc|td|reembols\w*|anulad\w*|rechazad\w*)\b/.test(texto)) return pago;
        return { ...pago, medio_pago:'tarjeta_sin_especificar', medio_pago_regla:'pos_sin_tipo_recepcion' };
    }

    function montoTotalDeclarado(pago) {
        const texto = String(pago?.texto_original || "");
        const coincidencia = texto.match(/\b(?:monto|total)\b\s*:?[ \t]*(?:clp)?[ \t]*\$?[ \t]*([\d.,]+)/i) ||
            texto.match(/\(\s*(?:clp\s*)?\$?\s*([\d.,]+)\s+total\s*\)/i);
        if (!coincidencia) return null;
        const numero = Number(coincidencia[1].replace(/[.,]/g, ""));
        return Number.isSafeInteger(numero) && numero > 0 ? numero : null;
    }

    function notaFinanciera(pago) {
        const texto = normalizarTexto(`${pago?.texto_original || ""} ${pago?.concepto || ""}`);
        return pago?.clasificacion_financiera === "nota_financiera" || pago?.tipo_movimiento === "penalidad" ||
            /\b(?:reembolso|reembolsar|devolucion|nota de credito)\b|\b(?:por|x) pagar\b|\bsaldo (?:restante|pendiente)\b|\bpor gestionar\b/.test(texto);
    }

    function pagoVigenteLibro(pago) {
        const estado = normalizarTexto(pago?.estado || pago?.estado_pago);
        return !/\b(?:anulado|cancelado|invalido)\b/.test(estado);
    }

    function conflicto(grupo, motivo, reemplazo) {
        for (const { pago, indice } of grupo) reemplazo.set(indice, { ...pago, conflicto_distribucion: motivo });
    }

    function agruparTransaccionesDistribuidas(pagos) {
        if (!Array.isArray(pagos) || pagos.length < 2) return pagos || [];
        const porId = new Map();
        pagos.forEach((pago, indice) => {
            if (!pagoVigenteLibro(pago) || notaFinanciera(pago)) return;
            const clave = claveTransaccionFuerte(pago);
            if (!clave) return;
            if (!porId.has(clave)) porId.set(clave, []);
            porId.get(clave).push({ pago, indice });
        });
        const reemplazo = new Map(), omitidos = new Set();
        for (const grupo of porId.values()) {
            if (grupo.length < 2) continue;
            const declarados = [...new Set(grupo.map(x => montoTotalDeclarado(x.pago)).filter(Number.isSafeInteger))];
            const suma = grupo.reduce((n, x) => n + (Number.isSafeInteger(Number(x.pago.monto)) ? Number(x.pago.monto) : 0), 0);
            const mismos = campo => {
                const valores = grupo.map(x => normalizarTexto(x.pago[campo])).filter(Boolean);
                return valores.length === grupo.length && new Set(valores).size === 1;
            };
            const conceptos = grupo.map(x => normalizarTexto(x.pago.concepto));
            const origenes = grupo.map(x => `${x.pago.origen?.hoja || ""}!${x.pago.origen?.celda || ""}`);
            const estados = grupo.map(x => normalizarTexto(x.pago.estado_pago));
            const estadoCompartido = estados.length === grupo.length && new Set(estados).size === 1 &&
                (estados[0] === 'registrado_en_libro' || estados[0] === 'por_confirmar');
            const recepcionCompatible = estados[0] === 'registrado_en_libro'
                ? grupo.every(x => x.pago.pago_recibido === true)
                : grupo.every(x => x.pago.pago_recibido !== true);
            const titular=grupo[0].pago.titular, S=root.HAIKU_LIBRO_SEMANTICA;
            const mismoTitular = S?.mismaPersona ? grupo.every(x=>S.mismaPersona(x.pago.titular,titular)) : mismos('titular');
            const compatibles = mismoTitular && ['cabana','fecha_bloque','fecha_comprobante','moneda','medio_pago'].every(mismos) &&
                grupo.every(x => Number.isSafeInteger(Number(x.pago.monto)) && Number(x.pago.monto) > 0 &&
                    x.pago.origen?.hoja && x.pago.origen?.celda && normalizarTexto(x.pago.concepto)) &&
                estadoCompartido && recepcionCompatible &&
                new Set(grupo.map(x => x.pago.origen.hoja)).size === 1 && new Set(origenes).size === grupo.length &&
                new Set(conceptos).size === grupo.length;
            if (!compatibles) { conflicto(grupo, 'Identificador compartido con contexto o aplicaciones incompatibles.', reemplazo); continue; }
            if (declarados.length > 1 || declarados.length === 1 && declarados[0] !== suma) {
                conflicto(grupo, 'La suma de aplicaciones no coincide con el total explícito del comprobante.', reemplazo); continue;
            }
            const total = declarados[0] || suma;
            const aplicaciones = grupo.map(({ pago }) => ({
                monto: Number(pago.monto), concepto: pago.concepto || null,
                tipo_movimiento: pago.tipo_movimiento || null, cabana: pago.cabana || null,
                fecha_bloque: pago.fecha_bloque || null, fecha_comprobante:pago.fecha_comprobante || null,
                origen: pago.origen || null, metadata_servicio: pago.servicio || pago.metadata_servicio || null
            }));
            const base = grupo[0].pago;
            const conceptosVisibles = [...new Set(aplicaciones.map(x => x.concepto).filter(Boolean))];
            const clave = claveTransaccionFuerte(base);
            reemplazo.set(grupo[0].indice, {
                ...base,
                monto: total,
                monto_total: total,
                total_declarado: declarados[0] || null,
                total_inferido: declarados.length === 0,
                concepto: conceptosVisibles.length ? conceptosVisibles.join(' + ') : base.concepto,
                tipo_movimiento: 'distribuido',
                texto_original: [...new Set(grupo.map(x => x.pago.texto_original).filter(Boolean))].join('\n'),
                origenes: grupo.map(x => x.pago.origen).filter(Boolean),
                aplicaciones_libro: aplicaciones,
                transaccion_distribuida: true,
                identificador_transaccion: clave,
                evidencia_agrupacion: { identificador_fuerte:clave, misma_reserva_contextual:true, fecha_compatible:true,
                    moneda_compatible:true, medio_compatible:true, origenes_distintos:true,
                    confirmacion_pago:estados[0] === 'registrado_en_libro' ? 'confirmado_en_libro' : 'requiere_pago_existente_en_proyecto_h',
                    total: declarados.length ? 'explicito_verificado' : 'suma_inferida_por_identidad_fuerte' }
            });
            grupo.slice(1).forEach(x => omitidos.add(x.indice));
        }
        return pagos.flatMap((pago, indice) => omitidos.has(indice) ? [] : [reemplazo.get(indice) || pago]);
    }

    function corregirPago(pago) {
        if (!pago || typeof pago !== "object") return pago;

        const copia = { ...pago };
        const bovtar = canonId(pago.bovtar);

        // El Libro usa tres identificadores con significados distintos:
        // BOVE es la boleta SII, BOVTAR es la autorización del voucher físico
        // y CodAut es la autorización de WebPay. Nunca copiamos uno sobre otro.
        copia.bove = pago.bove || null;
        copia.bove_administrativo = pago.bove || null;
        copia.medio_pago = medioDesdeTexto(pago);
        if (copia.medio_pago === 'airbnb_prepaid_card' && pago.moneda === 'CLP') {
            const desglose = desgloseComprobanteAirbnb(pago.texto_original);
            if (desglose) copia.desglose_airbnb = desglose;
        }
        if (copia.medio_pago === "airbnb_prepaid_card" && liquidacionAirbnbPendiente(pago.texto_original)) {
            copia.airbnb_liquidacion_pendiente = true;
            copia.estado_pago = "por_confirmar";
            copia.pago_recibido = null;
        }
        if (copia.medio_pago === "airbnb_prepaid_card" && !copia.referencia_externa) {
            const referencias = [...String(pago.texto_original || "").matchAll(
                /\b(?:referencia\s+(?:airbnb|cloudbeds|externa)|(?:airbnb|cloudbeds)\s+ref(?:erencia)?)\s*[:#]\s*([0-9A-Z][0-9A-Z._-]*)/gi
            )].map(m => m[1]);
            const unicas = [...new Set(referencias)];
            if (unicas.length === 1) copia.referencia_externa = unicas[0];
        }
        copia.identificador_pago = bovtar ? "bovtar" : (canonId(pago.codigo_autorizacion) ? "codigo_autorizacion" : null);

        return aplicarTarjetaPosSinTipo(copia);
    }

    function corregirResultado(resultado) {
        if (!resultado || typeof resultado !== "object") return resultado;

        const copia = typeof structuredClone === "function"
            ? structuredClone(resultado)
            : JSON.parse(JSON.stringify(resultado));

        if (Array.isArray(copia.pagos)) {
            copia.pagos = agruparTransaccionesDistribuidas(copia.pagos.map(corregirPago));
        }

        if (Array.isArray(copia.reservas)) {
            copia.reservas = copia.reservas.map(reserva => ({
                ...reserva,
                pagos: Array.isArray(reserva?.pagos) ? agruparTransaccionesDistribuidas(reserva.pagos.map(corregirPago)) : [],
                pagos_sin_asociacion: Array.isArray(reserva?.pagos_sin_asociacion)
                    ? agruparTransaccionesDistribuidas(reserva.pagos_sin_asociacion.map(corregirPago))
                    : []
            }));
        }

        return copia;
    }

    function envolverLectura(api) {
        if (!api || api.__haikuPagosCanonV1 || typeof api.consultarHoja !== 'function') return api;
        const corregir = (data, tipo = 'semantica') => tipo === 'semantica' ? corregirResultado(data)
            : tipo === 'semantica_lote' ? data.map(corregirResultado) : data;
        return Object.freeze({ ...api, __haikuPagosCanonV1: true,
            version: `${api.version || '1'}+pagos-canon-v1`,
            consultarHoja: async (...args) => corregir(await api.consultarHoja(...args), args[2]),
            ...(api.consultarHojas ? {consultarHojas: async (...args) => (await api.consultarHojas(...args)).map(corregirResultado)} : {}),
            // La copia estable debe conservar las mismas reglas que la fuente viva.
            ...(api.crearLectura ? {crearLectura: async (...args) => envolverLectura(await api.crearLectura(...args))} : {})
        });
    }

    function instalar() {
        if (instalado) return true;
        const api = root.HAIKU_LIBRO_RESERVA_V1;
        if (!api) return false;
        if (api.__haikuPagosCanonV1) {
            instalado = true;
            asegurarUiPagos();
            return true;
        }

        const consultarOriginal = api.consultarHoja?.bind(api);
        if (typeof consultarOriginal !== "function") return false;

        root.HAIKU_LIBRO_RESERVA_V1 = envolverLectura(api);
        instalado = true;
        asegurarUiPagos();
        console.info("HAKU · Canon de pagos del Libro V1 preparado.");
        return true;
    }

    // El cálculo también se usa sin UI; instalar sólo envuelve la fuente Web.
    const api = Object.freeze({ mediosCanonicos, pagoConMedioManual, corregirPago, aplicarTarjetaPosSinTipo,
        corregirResultado, medioDesdeTexto, firmaComprobanteAirbnb, liquidacionAirbnbPendiente, agruparTransaccionesDistribuidas, montoTotalDeclarado });
    root.HAIKU_LIBRO_PAGOS_CANON_V1 = api;
    if (typeof module !== "undefined" && module.exports) module.exports = api;
    if (!root.document) return;

    // `supabase-libro-reserva-v1.js` puede crear su API recién en
    // DOMContentLoaded. Este módulo se carga inmediatamente después; por eso no
    // debe rendirse si la API todavía no existe. Se instala en cuanto el Libro
    // termina de inicializarse y deja un retry corto como defensa adicional.
    if (!instalar()) {
        if (document.readyState === "loading") {
            document.addEventListener("DOMContentLoaded", instalar, { once: true });
        }
        let intentos = 0;
        const timer = setInterval(() => {
            intentos += 1;
            if (instalar() || intentos >= 40) clearInterval(timer);
        }, 50);
    }
})(typeof window !== "undefined" ? window : globalThis);
