// ========================================
// HAIKU · SUPABASE · SINCRONIZACIÓN VISUAL V3
// Supabase = verdad comercial; datos operativos legacy se preservan durante transición
// ========================================

(() => {
    "use strict";

    const cliente = window.haikuSupabase;
    if (!cliente) return;

    let sincronizando = false;

    const CAMPOS_OPERATIVOS = [
        "aseo",
        "revisionAseo",
        "aseoIn",
        "aseoOut",
        "aseoEstado",
        "solicitudAseoExpress",
        "checklistAseoExpress",
        "detallesAseoExpress",
        "estadoRevision",
        "estadoFinal",
        "checklist",
        "detallesRevision",
        "ingreso",
        "checkout",
        "notaOperativa",
        "notaAseo",
        // El bloqueo es una capa comercial independiente de la reserva.
        // Si una cabaña tiene reserva + bloqueo el mismo día, estos campos
        // deben sobrevivir cuando el sync reconstruye la reserva desde Supabase.
        "bloqueoId",
        "bloqueoLegacyId",
        "bloqueoAutomatico",
        "bloqueoFechaInicio",
        "bloqueoFechaFin",
        "bloqueoMotivo",
        "bloqueoTipo",
        "bloqueoCreadoEn",
        "bloqueoEstadoAnterior",
        "bloqueoSincronizadoSupabase",
        "bloqueoSupabaseId"
    ];

    function sumarDias(fecha, dias) {
        const [a, m, d] = String(fecha).slice(0, 10).split("-").map(Number);
        const base = new Date(a, m - 1, d, 12, 0, 0);
        base.setDate(base.getDate() + dias);
        return [
            base.getFullYear(),
            String(base.getMonth() + 1).padStart(2, "0"),
            String(base.getDate()).padStart(2, "0")
        ].join("-");
    }

    function diferenciaDias(inicio, fin) {
        const a = new Date(`${String(inicio).slice(0, 10)}T12:00:00`);
        const b = new Date(`${String(fin).slice(0, 10)}T12:00:00`);
        return Math.max(0, Math.round((b - a) / 86400000));
    }

    function claveOperativa(fecha, numero) {
        return `${String(fecha).slice(0, 10)}::${String(numero)}`;
    }

    function capturarCamposOperativos(cache = datosPorFecha) {
        const mapa = new Map();

        try {
            Object.entries(cache || {}).forEach(([fecha, dia]) => {
                if (!dia?.cabanas) return;

                Object.entries(dia.cabanas).forEach(([numero, cab]) => {
                    if (!cab || !(cab.reservaId || cab.haikuFuente === "supabase")) return;

                    const guardado = {};

                    CAMPOS_OPERATIVOS.forEach(campo => {
                        if (Object.prototype.hasOwnProperty.call(cab, campo)) {
                            const valor = cab[campo];
                            guardado[campo] =
                                valor && typeof valor === "object"
                                    ? JSON.parse(JSON.stringify(valor))
                                    : valor;
                        }
                    });

                    if (Object.keys(guardado).length > 0) {
                        mapa.set(claveOperativa(fecha, numero), guardado);
                    }
                });
            });
        } catch (error) {
            console.warn("HAIKU · No fue posible capturar datos operativos antes del sync:", error);
        }

        return mapa;
    }

    function obtenerCamposOperativos(mapa, fecha, numero) {
        return mapa.get(claveOperativa(fecha, numero)) || {};
    }

    function tieneBloqueoOperativo(campos) {
        return Boolean(
            campos?.bloqueoSupabaseId ||
            campos?.bloqueoId
        );
    }

    function crearSalidaLibre(estadia, reserva, camposOperativos) {
        const salida = {
            haikuFuente: "supabase",
            salidaReservaId: reserva.id,
            salidaEstadiaId: estadia.id,
            estado: tieneBloqueoOperativo(camposOperativos)
                ? "bloqueada"
                : "sale-libre"
        };

        // La hora sigue mostrándose en el contexto de Día anterior, pero la
        // fila actual ya no conserva identidad ni detalles del huésped saliente.
        if (String(camposOperativos?.checkout || "").trim()) {
            salida.checkout = camposOperativos.checkout;
        }

        CAMPOS_OPERATIVOS
            .filter(campo => campo.startsWith("bloqueo"))
            .forEach(campo => {
                if (Object.prototype.hasOwnProperty.call(camposOperativos || {}, campo)) {
                    salida[campo] = camposOperativos[campo];
                }
            });

        return salida;
    }

    function esIngresoDeOtraReserva(cabana, fecha, reservaId) {
        return Boolean(
            cabana?.reservaId &&
            String(cabana.reservaId) !== String(reservaId) &&
            String(cabana.fechaIngresoReserva || "").slice(0, 10) === fecha
        );
    }

    async function obtenerReservasActivas() {
        const { data, error } = await cliente
            .from("reserva_estadias")
            .select(`
                id,reserva_id,fecha_ingreso,fecha_salida,adultos,ninos,huespedes_total,mascotas,
                tipo_estadia,estado_estadia,hora_ingreso_prevista,
                checkin_realizado_en,checkout_realizado_en,
                fullday_liberado_en,fullday_liberacion_motivo,
                reservas(
                    id,codigo_haiku,cloudbeds_id,titular_nombre,
                    titular_numero_documento,correo_contacto,telefono_contacto,
                    observaciones,estado_reserva
                ),
                cabanas!reserva_estadias_cabana_id_fkey(numero,nombre),
                estadia_noches(fecha,tarifa)
            `)
            .order("fecha_ingreso", { ascending: true });

        if (error) throw error;

        return (data || []).filter(estadia =>
            !["cancelada", "no_show"].includes(estadia.estado_estadia) &&
            !["cancelada", "no_show"].includes(estadia.reservas?.estado_reserva)
        );
    }

    async function obtenerAbonos(reservaIds) {
        if (reservaIds.length === 0) return new Map();

        const { data, error } = await cliente
            .from("pagos")
            .select("reserva_id,monto,medio_pago,estado,tipo_movimiento,etapa_operativa,fecha_pago")
            .in("reserva_id", reservaIds)
            .eq("estado", "confirmado")
            .eq("tipo_movimiento", "pago")
            .eq("etapa_operativa", "abono")
            .order("fecha_pago", { ascending: true });

        if (error) throw error;

        const mapa = new Map();
        (data || []).forEach(pago => {
            const actual = mapa.get(pago.reserva_id) || {
                total: 0,
                ultimoMedio: ""
            };
            actual.total += Number(pago.monto || 0);
            actual.ultimoMedio = pago.medio_pago || actual.ultimoMedio;
            mapa.set(pago.reserva_id, actual);
        });
        return mapa;
    }

    async function obtenerHuespedes(reservaIds) {
        if (reservaIds.length === 0) return new Map();

        const { data, error } = await cliente
            .from("reserva_huespedes")
            .select("reserva_id,huespedes(id,nombre,apellido,tipo_documento,numero_documento,telefono,correo)")
            .in("reserva_id", reservaIds);

        if (error) throw error;

        const mapa = new Map();
        (data || []).forEach(rel => {
            if (!mapa.has(rel.reserva_id)) mapa.set(rel.reserva_id, []);
            if (rel.huespedes) mapa.get(rel.reserva_id).push(rel.huespedes);
        });
        return mapa;
    }

    function limpiarReservasDelCache(cache = datosPorFecha) {
        try {
            Object.values(cache || {}).forEach(dia => {
                if (!dia?.cabanas) return;
                Object.keys(dia.cabanas).forEach(numero => {
                    const cab = dia.cabanas[numero];
                    if (cab?.reservaId || cab?.haikuFuente === "supabase") {
                        delete dia.cabanas[numero];
                    }
                });
            });
        } catch {}
    }

    function medioUI(valor) {
        const mapa = {
            transferencia: "Transferencia",
            webpay_credito: "WebPay Crédito",
            webpay_debito: "WebPay Débito",
            tarjeta_credito: "Tarjeta Crédito",
            tarjeta_debito: "Tarjeta Débito",
            tarjeta_sin_especificar: "Tarjeta (sin especificar)",
            airbnb_prepaid_card: "Airbnb Prepaid Card", efectivo: "Efectivo"
        };
        return mapa[valor] || "";
    }

    function escribirEstadiaEnCache(
        estadia,
        abonos,
        huespedesPorReserva,
        fichas,
        operativos,
        obtenerDia = obtenerDatosDia
    ) {
        const reserva = estadia.reservas || {};
        const cabana = estadia.cabanas || {};
        const numero = String(cabana.numero || "");
        if (!numero || !reserva.id) return;

        const nochesDB = Array.isArray(estadia.estadia_noches)
            ? estadia.estadia_noches
            : [];
        const tarifasNoches = {};
        nochesDB.forEach(noche => {
            tarifasNoches[String(noche.fecha).slice(0, 10)] = Number(noche.tarifa || 0);
        });

        const totalReserva = Object.values(tarifasNoches)
            .reduce((s, valor) => s + Number(valor || 0), 0);
        const infoAbono = abonos.get(reserva.id) || { total: 0, ultimoMedio: "" };
        const cantidadNoches = estadia.tipo_estadia === "fullday"
            ? 0
            : diferenciaDias(estadia.fecha_ingreso, estadia.fecha_salida);

        const huespedes = huespedesPorReserva.get(reserva.id) || [];
        const titularHuesped = huespedes.find(h =>
            String(h.numero_documento || "") === String(reserva.titular_numero_documento || "")
        ) || huespedes[0] || {};

        const acompanantes = huespedes.filter(h => h.id !== titularHuesped.id);

        const base = {
            haikuFuente: "supabase",
            reservaId: reserva.id,
            estadiaId: estadia.id,
            codigoHaiku: reserva.codigo_haiku || "",
            cloudbedsId: reserva.cloudbeds_id || "",
            titular: reserva.titular_nombre || "",
            huespedes_total: estadia.huespedes_total ?? null,
            adultos: Number(estadia.adultos || 0),
            ninos: Number(estadia.ninos || 0),
            mascotas: Number(estadia.mascotas || 0),
            noches: cantidadNoches,
            tipoEstadia: estadia.tipo_estadia || "alojamiento",
            fulldayLiberadoEn: estadia.fullday_liberado_en || null,
            fulldayLiberacionMotivo: estadia.fullday_liberacion_motivo || "",
            fechaOrigenReserva: String(estadia.fecha_ingreso).slice(0, 10),
            fechaIngresoReserva: String(estadia.fecha_ingreso).slice(0, 10),
            correo: reserva.correo_contacto || titularHuesped.correo || "",
            telefono: reserva.telefono_contacto || titularHuesped.telefono || "",
            rut: reserva.titular_numero_documento || titularHuesped.numero_documento || "",
            observaciones: reserva.observaciones || "",
            tarifasNoches,
            totalReserva,
            abono: Number(infoAbono.total || 0),
            montoAbono: Number(infoAbono.total || 0),
            abonoVerificado: Number(infoAbono.total || 0) > 0,
            medioPago: medioUI(infoAbono.ultimoMedio),
            estadoEstadia: String(estadia.estado_estadia || ""),
            estadoReserva: String(reserva.estado_reserva || ""),
            checkinRealizado: Boolean(estadia.checkin_realizado_en),
            checkinManual: Boolean(estadia.checkin_realizado_en),
            checkoutRealizado: Boolean(estadia.checkout_realizado_en),
            continuidadAutomatica: false
        };

        if (typeof obtenerDia === "function") {
            const ingreso = String(estadia.fecha_ingreso).slice(0, 10);

            if (estadia.tipo_estadia === "fullday") {
                // Un Full Day liberado sigue existiendo como reserva/historial,
                // pero deja de ocupar comercialmente la cabaña ese día.
                if (!estadia.fullday_liberado_en) {
                    const dia = obtenerDia(ingreso);
                    const op = obtenerCamposOperativos(operativos, ingreso, numero);
                    dia.cabanas[numero] = {
                        ...base,
                        ...op,
                        estado: tieneBloqueoOperativo(op) ? "bloqueada" : "fullday"
                    };
                }
            } else {
                for (let i = 0; i <= cantidadNoches; i++) {
                    const fecha = sumarDias(ingreso, i);
                    const dia = obtenerDia(fecha);
                    const existente = dia.cabanas?.[numero];
                    const op = obtenerCamposOperativos(operativos, fecha, numero);

                    if (i === cantidadNoches) {
                        // El checkout no ocupa el día de salida. Si no entra
                        // otra reserva, el tablero queda SALE / LIBRE y vacío.
                        // La noche anterior conserva la identidad del huésped.
                        if (esIngresoDeOtraReserva(existente, fecha, reserva.id)) {
                            dia.cabanas[numero] = {
                                ...existente,
                                estado: tieneBloqueoOperativo(op)
                                    ? "bloqueada"
                                    : "sale-ingresa"
                            };
                        } else {
                            dia.cabanas[numero] = crearSalidaLibre(
                                estadia,
                                reserva,
                                op
                            );
                        }
                        continue;
                    }

                    let estado = "continua";
                    if (i === 0) estado = "libre-ingresa";

                    if (
                        i === 0 &&
                        existente?.salidaReservaId &&
                        String(existente.salidaReservaId) !== String(reserva.id) &&
                        ["sale-libre", "bloqueada"].includes(existente.estado)
                    ) {
                        estado = "sale-ingresa";
                    }

                    dia.cabanas[numero] = {
                        ...base,
                        ...op,
                        // Mientras el bloqueo siga activo, el cache queda bloqueado.
                        // Así calendario.js no pierde la barra roja durante un sync.
                        estado: tieneBloqueoOperativo(op) ? "bloqueada" : estado,
                        continuidadAutomatica: i > 0
                    };
                }
            }
        }

        fichas[reserva.id] = {
            codigoHaiku: reserva.codigo_haiku || "",
            cloudbedsId: reserva.cloudbeds_id || "",
            titular: reserva.titular_nombre || "",
            rut: base.rut,
            telefono: base.telefono,
            correo: base.correo,
            observaciones: base.observaciones,
            totalReserva,
            tarifasNoches,
            numeroCabana: numero,
            fechaIngreso: base.fechaOrigenReserva,
            noches: cantidadNoches,
            tipoEstadia: base.tipoEstadia,
            fulldayLiberadoEn: base.fulldayLiberadoEn,
            fulldayLiberacionMotivo: base.fulldayLiberacionMotivo,
            huespedes_total: base.huespedes_total,
            adultos: base.adultos,
            ninos: base.ninos,
            mascotas: base.mascotas
        };

        for (let i = 0; i < 5; i++) {
            const h = acompanantes[i];
            fichas[reserva.id][`acompanante${i + 1}`] = h
                ? [h.nombre, h.apellido].filter(Boolean).join(" ")
                : "";
        }
    }

    async function prepararReservasResumen() {
        const estadias = await obtenerReservasActivas();
        const reservaIds = [...new Set(estadias.map(e => e.reserva_id).filter(Boolean))];
        const [abonos, huespedes] = await Promise.all([
            obtenerAbonos(reservaIds), obtenerHuespedes(reservaIds)
        ]);
        const cache = structuredClone(datosPorFecha || {});
        const operativos = capturarCamposOperativos(cache);
        limpiarReservasDelCache(cache);
        const obtenerDia = fecha => {
            if (!cache[fecha]) cache[fecha] = { encargado: "", notas: "", notasOperativas: [], cabanas: {}, servicios: [], pagos: [], mantencion: [], lavanderia: [] };
            if (!cache[fecha].cabanas) cache[fecha].cabanas = {};
            return cache[fecha];
        };
        const fichas = {};
        estadias.forEach(estadia => escribirEstadiaEnCache(
            estadia, abonos, huespedes, fichas, operativos, obtenerDia
        ));
        return { cache, fichas, cantidad: estadias.length };
    }

    function publicarReservasResumen(snapshot) {
        const { cache, fichas } = snapshot.datos.reservas;
        datosPorFecha = cache;
        localStorage.setItem("haikuFichaReservas", JSON.stringify(fichas));
        if (typeof guardarDatos === "function") guardarDatos();
        if (typeof cargarCabanasDia === "function") cargarCabanasDia(snapshot.fecha);
        if (typeof cargarDatosDia === "function") cargarDatosDia(snapshot.fecha);
        if (typeof generarCalendario === "function") generarCalendario();
    }

    window.HAIKU_RESUMEN_REFRESH_V1?.registrar("reservas", {
        orden: 10, preparar: prepararReservasResumen, publicar: publicarReservasResumen
    });

    async function sincronizarReservasSupabase(origen = {
        evento: "refresh explícito reservas", tipo: "externo"
    }) {
        if (window.HAIKU_RESUMEN_REFRESH_V1?.activo()) {
            return window.HAIKU_RESUMEN_REFRESH_V1.solicitar(undefined, {
                categoria: "reservas", ...origen
            });
        }
        if (sincronizando || !window.haikuSesion) return;
        sincronizando = true;

        try {
            const estadias = await obtenerReservasActivas();
            const reservaIds = [...new Set(estadias.map(e => e.reserva_id).filter(Boolean))];
            const [abonos, huespedes] = await Promise.all([
                obtenerAbonos(reservaIds),
                obtenerHuespedes(reservaIds)
            ]);

            if (window.HAIKU_RESUMEN_REFRESH_V1?.activo()) {
                return window.HAIKU_RESUMEN_REFRESH_V1.solicitar(undefined, {
                    categoria: "reservas", ...origen
                });
            }

            const operativos = capturarCamposOperativos();
            limpiarReservasDelCache();

            const fichas = {};
            estadias.forEach(estadia =>
                escribirEstadiaEnCache(estadia, abonos, huespedes, fichas, operativos)
            );

            localStorage.setItem("haikuFichaReservas", JSON.stringify(fichas));

            try {
                if (typeof guardarDatos === "function") guardarDatos();
            } catch {}

            // El caché ya quedó reconstruido; refrescar también el día que está
            // abierto para retirar de inmediato nombres y datos de salidas
            // antiguas que aún permanecían pintados en el DOM.
            try {
                if (
                    typeof cargarCabanasDia === "function" &&
                    typeof fechaSeleccionada !== "undefined" &&
                    fechaSeleccionada
                ) {
                    cargarCabanasDia(fechaSeleccionada);
                }
            } catch (error) {
                console.warn(
                    "HAIKU · El caché se limpió, pero no fue posible refrescar el resumen abierto:",
                    error
                );
            }

            try {
                if (typeof generarCalendario === "function") generarCalendario();
            } catch {}

            console.info(
                "HAIKU · Cache visual sincronizado desde Supabase V3:",
                estadias.length,
                "estadías; operación diaria y bloqueos preservados"
            );
        } catch (error) {
            console.error("HAIKU · No fue posible sincronizar cache visual V3:", error);
        } finally {
            sincronizando = false;
        }
    }

    window.haikuSincronizarReservasSupabase = sincronizarReservasSupabase;

    window.addEventListener("haiku:auth-ready", () => {
        setTimeout(() => sincronizarReservasSupabase({
            evento: "auth reservas", tipo: "interno_derivado"
        }), 50);
    });

    document.addEventListener("click", evento => {
        if (!evento.target.closest('[data-seccion="calendario"]')) return;
        setTimeout(() => sincronizarReservasSupabase({
            evento: "abrir calendario", tipo: "interno_derivado"
        }), 20);
    });

    setTimeout(() => {
        if (window.haikuSesion) sincronizarReservasSupabase({
            evento: "inicio reservas", tipo: "interno_derivado"
        });
    }, 100);

    console.info("HAIKU · Sincronización visual Supabase V3 preparada.");
})();
