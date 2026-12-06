// ========================================
// HAIKU · ASEO OPERACIÓN SUPABASE V1
// ========================================
// Supabase es la fuente real para Aseo, Solicita y Aseo Express.
// La estructura legacy se conserva sólo como caché para no alterar la UI.

(() => {
    "use strict";

    const ZONA_HORARIA = "America/Santiago";
    const CATEGORIA_SOLICITUD = "aseo_express";
    const CAMPOS_SOLICITUD = "id,fecha_operativa,cabana_id,reserva_id,categoria,descripcion,estado";
    const TIPOS_SOLICITUD = Object.freeze({
        aseo_express: "Solicita Express",
        reposicion_carbon: "Reposición de Carbón",
        reposicion_lena: "Reposición de Leña",
        recambio_toallas: "Recambio de Toallas",
        recambio_sabanas: "Recambio de Sábanas",
        recambio_ropa_cama: "Recambio de Ropa Completa de Cama"
    });
    const CATEGORIA_CHECKLIST = "🧹 ASEO EXPRESS";
    const TIPO_REVISION_EXPRESS = "aseo_express";

    const NOMBRES_ITEMS = Object.freeze({
        losa: "Losa",
        llaveGas: "Llave de gas",
        te: "Té",
        cafe: "Café",
        teHierbas: "Té Hierbas",
        cama: "Cama",
        salamandra: "Salamandra",
        lena: "Leña",
        diario: "Diario",
        amenities: "Amenities",
        papelH: "Papel H.",
        toallas: "Toallas",
        wc: "WC",
        carbon: "Carbón",
        fogon: "Fogón",
        ventanas: "Ventanas"
    });

    const clavesPorNombre = new Map(
        Object.entries(NOMBRES_ITEMS).map(([clave, nombre]) => [nombre, clave])
    );

    const cabanasPorNumero = new Map();
    const itemsPorClave = new Map();
    const revisionesExpress = new Map();
    const editorExpress = () => window.HAIKU_REVISION_PLANTILLA_V1;
    const plantillaExpress = (fecha, numero) => editorExpress()?.contexto(fecha, numero, TIPO_REVISION_EXPRESS)?.plantilla;
    const areasExpress = [["kitchen", "Cocina"], ["bathroom", "Baño"], ["living", "Living/Cama"], ["terrace", "Terraza"]];
    let areasExpressBase;
    function itemsExpress(plantilla) {
        return plantilla ? new Map(plantilla.groups.flatMap(grupo => grupo.items
            .filter(item => item.active).map(item => [item.id, { id: item.itemId }]))) : itemsPorClave;
    }
    // Sólo lecturas remotas de esta sesión. No se restaura desde localStorage
    // y sobrevive a los productores que reconstruyen el objeto de la cabaña.
    const ciclosExpressVerificados = new Map();
    const colasEscritura = new Map();

    let inicializado = false;
    let hidratacionActual = null;
    let fechaHidratada = "";
    let temporizadorDetalles = null;
    let temporizadorRevisor = null;
    let temporizadorRefresco = null;
    let ultimaActualizacion = 0;
    let versionSolicitudes = 0;

    function cliente() {
        return window.haikuSupabase || null;
    }

    function fechaOperativa() {
        try {
            return typeof fechaSeleccionada !== "undefined" && fechaSeleccionada
                ? String(fechaSeleccionada).slice(0, 10)
                : "";
        } catch (_) {
            return "";
        }
    }

    function datosDia(fecha) {
        try {
            return typeof obtenerDatosDia === "function"
                ? obtenerDatosDia(fecha)
                : null;
        } catch (_) {
            return null;
        }
    }

    function guardarCache() {
        try {
            if (typeof guardarDatos === "function") guardarDatos();
        } catch (_) {}
    }

    function avisarResumenActualizado(fecha) {
        if (fecha !== fechaOperativa() || typeof CustomEvent !== "function") return;
        document.dispatchEvent?.(new CustomEvent("haiku:resumen-datos-actualizados", {
            detail: { fecha }
        }));
    }

    function invalidarExpressEnCache(fecha = "") {
        if (fecha) {
            for (const [clave, entrada] of ciclosExpressVerificados) {
                if (entrada.ciclo.fecha === fecha) ciclosExpressVerificados.delete(clave);
            }
        } else ciclosExpressVerificados.clear();
        let dias = [];
        try {
            if (typeof datosPorFecha !== "undefined" && datosPorFecha) {
                dias = fecha ? [datosPorFecha[fecha]] : Object.values(datosPorFecha);
            } else if (fecha || fechaOperativa()) {
                dias = [datosDia(fecha || fechaOperativa())];
            }
        } catch (_) {}
        let modificado = false;
        dias.forEach(dia => Object.values(dia?.cabanas || {}).forEach(cabana => {
            if (Object.hasOwn(cabana, "aseoExpressCiclo")) {
                delete cabana.aseoExpressCiclo;
                modificado = true;
            }
            if (Object.hasOwn(cabana, "estadoRevisionExpress")) {
                delete cabana.estadoRevisionExpress;
                modificado = true;
            }
        }));
        if (modificado) guardarCache();
    }

    function cabanaCache(fecha, numero, crear = true) {
        const dia = datosDia(fecha);
        if (!dia) return null;
        if (!dia.cabanas) dia.cabanas = {};
        if (!dia.cabanas[numero] && crear) dia.cabanas[numero] = {};
        return dia.cabanas[numero] || null;
    }

    function usuarioId() {
        return (
            window.haikuSesion?.usuario?.id ||
            window.haikuSesion?.auth?.id ||
            null
        );
    }

    function errorSiExiste(error) {
        if (error) throw error;
    }

    function encolar(clave, trabajo) {
        const anterior = colasEscritura.get(clave) || Promise.resolve();
        const siguiente = anterior
            .catch(() => {})
            .then(trabajo)
            .catch(error => {
                console.error("HAIKU · Error guardando Aseo en Supabase:", error);
                throw error;
            });

        colasEscritura.set(clave, siguiente);
        siguiente.finally(() => {
            if (colasEscritura.get(clave) === siguiente) {
                colasEscritura.delete(clave);
            }
        }).catch(() => {});
        return siguiente;
    }

    async function esperarEscrituras() {
        const pendientes = [...colasEscritura.values()];
        if (pendientes.length) await Promise.allSettled(pendientes);
    }

    function partesZona(fecha) {
        const partes = new Intl.DateTimeFormat("en-CA", {
            timeZone: ZONA_HORARIA,
            year: "numeric",
            month: "2-digit",
            day: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
            second: "2-digit",
            hourCycle: "h23"
        }).formatToParts(fecha);

        return Object.fromEntries(
            partes.filter(parte => parte.type !== "literal")
                .map(parte => [parte.type, Number(parte.value)])
        );
    }

    function fechaHoraSantiagoAISO(fecha, hora) {
        if (!fecha || !/^\d{2}:\d{2}$/.test(String(hora || ""))) return null;

        const [ano, mes, dia] = fecha.split("-").map(Number);
        const [horas, minutos] = hora.split(":").map(Number);
        const objetivoUTC = Date.UTC(ano, mes - 1, dia, horas, minutos, 0);
        let estimada = new Date(objetivoUTC);

        for (let intento = 0; intento < 3; intento++) {
            const partes = partesZona(estimada);
            const representadaUTC = Date.UTC(
                partes.year,
                partes.month - 1,
                partes.day,
                partes.hour,
                partes.minute,
                partes.second
            );
            estimada = new Date(estimada.getTime() + (objetivoUTC - representadaUTC));
        }

        return estimada.toISOString();
    }

    function horaSantiago(timestamp) {
        if (!timestamp) return "";
        try {
            return new Intl.DateTimeFormat("en-GB", {
                timeZone: ZONA_HORARIA,
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: "h23"
            }).format(new Date(timestamp));
        } catch (_) {
            return "";
        }
    }

    function estadoAseo(cabana) {
        if (cabana?.aseoIn) return cabana.aseoOut ? "completado" : "en_proceso";
        if (!cabana?.aseoOut && cabana?.aseoEstado === "no_requiere") return "no_requiere";
        return "pendiente";
    }

    function validarHorasAseo(cabana) {
        if (cabana?.aseoOut && !cabana?.aseoIn) {
            throw new Error("Registra IN antes de OUT. No se pueden dejar horas OUT sin IN.");
        }
        if (cabana?.aseoEstado === "no_requiere" && (cabana.aseoIn || cabana.aseoOut)) {
            throw new Error("No requiere es incompatible con horas de aseo. Revisa IN/OUT sin borrar el ciclo.");
        }
    }

    function tieneAseoLegacy(cabana) {
        return Boolean(
            String(cabana?.aseo || "").trim() ||
            String(cabana?.revisionAseo || "").trim() ||
            cabana?.aseoIn ||
            cabana?.aseoOut
        );
    }

    async function cargarReferencias({ soloCabanas = false, signal } = {}) {
        const supabase = cliente();
        if (!supabase) throw new Error("Cliente Supabase no disponible.");

        if (!cabanasPorNumero.size) {
            const consulta = supabase
                .from("cabanas")
                .select("id,numero")
                .eq("activa", true)
                .order("numero", { ascending: true });
            const { data, error } = await limitarConsulta(consulta, signal);
            errorSiExiste(error);
            (data || []).forEach(cabana => {
                cabanasPorNumero.set(String(cabana.numero), cabana);
            });
        }

        if (!soloCabanas && !itemsPorClave.size) {
            const { data, error } = await supabase
                .from("checklist_items")
                .select("id,nombre")
                .eq("categoria", CATEGORIA_CHECKLIST)
                .eq("activo", true);
            errorSiExiste(error);
            (data || []).forEach(item => {
                const clave = clavesPorNombre.get(item.nombre);
                if (clave) itemsPorClave.set(clave, item);
            });
        }
    }

    function payloadAseo(fecha, numero) {
        const cabana = cabanaCache(fecha, numero);
        const ref = cabanasPorNumero.get(String(numero));
        if (!cabana || !ref) return null;
        validarHorasAseo(cabana);

        return {
            fecha,
            cabana_id: ref.id,
            tipo_aseo: "salida",
            estado: estadoAseo(cabana),
            encargado_nombre: String(cabana.aseo || "").trim() || null,
            revisor_nombre: String(cabana.revisionAseo || "").trim() || null,
            iniciado_en: fechaHoraSantiagoAISO(fecha, cabana.aseoIn),
            completado_en: fechaHoraSantiagoAISO(fecha, cabana.aseoOut),
            creado_por: usuarioId()
        };
    }

    async function guardarAseoCompleto(fecha, numero) {
        await cargarReferencias();
        const payload = payloadAseo(fecha, numero);
        if (!payload) return null;

        const { data, error } = await cliente()
            .from("aseos")
            .upsert(payload, { onConflict: "fecha,cabana_id" })
            .select("id,fecha,cabana_id,estado,encargado_nombre,revisor_nombre,iniciado_en,completado_en")
            .single();
        errorSiExiste(error);
        return data;
    }

    function actualizarCampoLocal(fecha, numero, campo, valor) {
        const cabana = cabanaCache(fecha, numero);
        if (!cabana) return;
        cabana[campo] = valor;
        guardarCache();
    }

    function guardarCampoAseo(numero, campo, valor) {
        const fecha = fechaOperativa();
        if (!fecha || !numero) return Promise.resolve();

        const cabana = cabanaCache(fecha, String(numero));
        if (!cabana) return Promise.resolve();
        try {
            validarHorasAseo({ ...cabana, [campo]: valor });
        } catch (error) {
            return Promise.reject(error);
        }
        const anterior = cabana[campo];
        actualizarCampoLocal(fecha, String(numero), campo, valor);
        return encolar(`aseo:${fecha}:${numero}`, () => guardarAseoCompleto(fecha, String(numero)))
            .then(resultado => {
                avisarResumenActualizado(fecha);
                return resultado;
            })
            .catch(error => {
                if (cabana[campo] === valor) {
                    if (anterior === undefined) delete cabana[campo];
                    else cabana[campo] = anterior;
                    guardarCache();
                }
                throw error;
            });
    }

    function guardarEstadoAseo(numero, estado) {
        const fecha = fechaOperativa();
        const valor = String(estado || "");
        if (!fecha || !numero || !["pendiente", "no_requiere"].includes(valor)) {
            return Promise.reject(new Error("El estado de aseo se deriva de IN/OUT. Sólo No requiere es manual."));
        }
        const cabana = cabanaCache(fecha, String(numero));
        if (!cabana || cabana.aseoIn || cabana.aseoOut) {
            return Promise.reject(new Error("La cabaña tiene horas de aseo. Revisa IN/OUT antes de cambiar No requiere."));
        }
        if (cabana.aseoEstado === valor) return Promise.resolve();
        if (valor === "pendiente" && cabana.aseoEstado !== "no_requiere") {
            return Promise.reject(new Error("Pendiente sólo permite revertir No requiere sin un ciclo iniciado."));
        }
        const anterior = cabana.aseoEstado;
        cabana.aseoEstado = valor;
        guardarCache();
        return encolar(`aseo:${fecha}:${numero}`, async () => {
            await cargarReferencias();
            const ref = cabanasPorNumero.get(String(numero));
            if (!ref) throw new Error("Cabaña de aseo no reconocida.");
            const { data: existente, error: errorLectura } = await cliente().from("aseos")
                .select("id,iniciado_en,completado_en")
                .eq("fecha", fecha).eq("cabana_id", ref.id).maybeSingle();
            errorSiExiste(errorLectura);
            if (existente?.iniciado_en || existente?.completado_en) {
                throw new Error("La cabaña tiene horas de aseo en Supabase. Actualiza IN/OUT antes de cambiar No requiere.");
            }
            // La excepción manual sólo cambia estado; nunca sobreescribe horas.
            // El filtro protege también un IN registrado por otro dispositivo
            // entre la lectura anterior y esta escritura.
            const consulta = existente
                ? cliente().from("aseos").update({ estado: valor })
                    .eq("id", existente.id).is("iniciado_en", null).is("completado_en", null)
                : cliente().from("aseos").insert({ ...payloadAseo(fecha, String(numero)), estado: valor });
            const { data, error } = await consulta.select("id,estado").single();
            errorSiExiste(error);
            if (!data) throw new Error("El ciclo de aseo cambió. Actualiza los datos antes de continuar.");
            return data;
        })
            .then(resultado => {
                avisarResumenActualizado(fecha);
                return resultado;
            })
            .catch(error => {
                if (cabana.aseoEstado === valor) {
                    if (anterior === undefined) delete cabana.aseoEstado;
                    else cabana.aseoEstado = anterior;
                }
                guardarCache();
                throw error;
            });
    }

    function limitarConsulta(consulta, signal) {
        return signal && typeof consulta.abortSignal === "function" ? consulta.abortSignal(signal) : consulta;
    }

    function respuestaSolicitudIncierta(respuesta, signal) {
        return signal?.aborted || respuesta?.status === 0 || respuesta?.status >= 500 ||
            ["57014", "PGRST003"].includes(respuesta?.error?.code);
    }

    async function guardarSolicitud(fecha, numero, descripcion, categoria = CATEGORIA_SOLICITUD) {
        if (!Object.hasOwn(TIPOS_SOLICITUD, categoria)) throw new Error("Tipo de solicitud inválido.");
        descripcion = String(descripcion || "").trim() || TIPOS_SOLICITUD[categoria];
        const signal = globalThis.AbortSignal?.timeout?.(8_000);
        try {
            await cargarReferencias({ soloCabanas: true, signal });
        } catch (error) {
            if (signal?.aborted) throw new Error("No se pudo consultar la cabaña a tiempo. Intenta nuevamente.");
            throw error;
        }
        const ref = cabanasPorNumero.get(String(numero));
        const cabana = cabanaCache(fecha, String(numero));
        if (!ref) throw new Error("No se encontró la cabaña seleccionada.");

        const reservaId = /^[0-9a-f-]{36}$/i.test(String(cabana?.reservaId || ""))
            ? cabana.reservaId
            : null;

        const payload = {
            fecha_operativa: fecha,
            cabana_id: ref.id,
            reserva_id: reservaId,
            categoria,
            descripcion: descripcion.trim(),
            prioridad: "normal",
            estado: "pendiente",
            creado_por: usuarioId(),
            completado_por: null,
            completado_en: null,
            observacion_cierre: null
        };

        const consulta = cliente()
            .from("solicitudes")
            .upsert(payload, { onConflict: "fecha_operativa,cabana_id,categoria" })
            .select(CAMPOS_SOLICITUD);
        const respuesta = await limitarConsulta(consulta, signal).single();
        if (!respuestaSolicitudIncierta(respuesta, signal)) {
            errorSiExiste(respuesta.error);
            if (respuesta.data?.id) return respuesta.data;
        }
        // Una respuesta perdida puede llegar después de que la transacción se confirmó.
        const comprobacion = cliente().from("solicitudes").select(CAMPOS_SOLICITUD)
            .eq("fecha_operativa", fecha).eq("cabana_id", ref.id).eq("categoria", categoria);
        const confirmada = await limitarConsulta(comprobacion, globalThis.AbortSignal?.timeout?.(4_000)).maybeSingle();
        if (!confirmada.error && confirmada.data?.id && confirmada.data.estado === "pendiente" &&
            confirmada.data.descripcion === payload.descripcion &&
            (confirmada.data.reserva_id ?? null) === payload.reserva_id) return confirmada.data;
        throw new Error("No se pudo confirmar la solicitud. El detalle sigue aquí para que puedas reintentar.");
    }

    async function cancelarSolicitud(fecha, numero, categoria = CATEGORIA_SOLICITUD) {
        if (!Object.hasOwn(TIPOS_SOLICITUD, categoria)) throw new Error("Tipo de solicitud inválido.");
        const signal = globalThis.AbortSignal?.timeout?.(8_000);
        await cargarReferencias({ soloCabanas: true, signal });
        const ref = cabanasPorNumero.get(String(numero));
        if (!ref) return;

        const consulta = cliente()
            .from("solicitudes")
            .update({ estado: "cancelada" })
            .eq("fecha_operativa", fecha)
            .eq("cabana_id", ref.id)
            .eq("categoria", categoria);
        const { error } = await limitarConsulta(consulta, signal);
        errorSiExiste(error);
    }

    async function guardarSolicitudTipo(fecha, numero, categoria, descripcion = "", cancelar = false) {
        const usuario = usuarioId();
        if (!usuario || fecha !== fechaOperativa() || !/^(?:[1-9]|10|11)$/.test(String(numero))) {
            throw new Error("La fecha o la sesión cambió. Abre nuevamente la solicitud.");
        }
        if (!Object.hasOwn(TIPOS_SOLICITUD, categoria)) throw new Error("Tipo de solicitud inválido.");
        const resultado = await encolar(`solicitud:${fecha}:${numero}:${categoria}`, async () => {
            if (usuario !== usuarioId() || fecha !== fechaOperativa()) throw new Error("La fecha o la sesión cambió.");
            return cancelar ? cancelarSolicitud(fecha, numero, categoria) : guardarSolicitud(fecha, numero, descripcion, categoria);
        });
        if (usuario === usuarioId() && fecha === fechaOperativa()) {
            versionSolicitudes++;
            const local = cabanaCache(fecha, String(numero));
            if (local) {
                local.solicitudesTipos = (local.solicitudesTipos || []).filter(fila => fila.categoria !== categoria);
                if (!cancelar) local.solicitudesTipos.push(resultado);
                if (categoria === CATEGORIA_SOLICITUD) {
                    local.solicitudAseoExpress = cancelar ? "" : resultado.descripcion;
                    if (cancelar) {
                        ciclosExpressVerificados.delete(claveRevision(fecha, numero));
                        delete local.aseoExpressCiclo;
                    }
                }
                guardarCache();
            }
            // Refrescar la revisión y los demás datos fuera de la confirmación del formulario.
            if (hidratacionActual) void hidratacionActual.then(() => programarRefresco(0));
            else programarRefresco(0);
        }
        return resultado;
    }

    function claveRevision(fecha, numero) {
        return `${fecha}::${numero}`;
    }

    function obtenerCicloExpress(fecha, numero) {
        const entrada = ciclosExpressVerificados.get(claveRevision(fecha, numero));
        if (!cliente() || !usuarioId() || fecha !== fechaOperativa() ||
            fechaHidratada !== fecha || entrada?.usuarioId !== usuarioId()) return null;
        return entrada?.ciclo || null;
    }

    function cicloExpressVerificado(fecha, numero) {
        const ciclo = obtenerCicloExpress(fecha, numero);
        return ciclo?.verificado === true && ciclo.fecha === fecha && ciclo.existe === true;
    }

    function estadoVisualRevisionExpress(revision) {
        if (revision?.estado === "completada" && revision.resultado === "lista") return "lista";
        if (revision?.estado === "completada" && revision.resultado === "con_detalles") return "con-detalles";
        if (revision?.estado === "en_proceso") return "en_revision";
        return "pendiente";
    }

    async function obtenerRevisionExpress(fecha, numero, forzar = false) {
        const clave = claveRevision(fecha, numero);
        if (!forzar && revisionesExpress.has(clave)) {
            return revisionesExpress.get(clave);
        }

        await cargarReferencias();
        const ref = cabanasPorNumero.get(String(numero));
        if (!ref) return null;

        const { data, error } = await cliente()
            .from("revisiones_cabana")
            .select("id,fecha,cabana_id,plantilla_id,estado,resultado,observaciones,iniciado_en")
            .eq("fecha", fecha)
            .eq("cabana_id", ref.id)
            .eq("tipo_revision", TIPO_REVISION_EXPRESS)
            .neq("estado", "cancelada")
            .order("creado_en", { ascending: false })
            .limit(1)
            .maybeSingle();
        errorSiExiste(error);
        revisionesExpress.set(clave, data || null);
        return data || null;
    }

    async function asegurarRevisionExpress(fecha, numero) {
        await cargarReferencias();
        const ref = cabanasPorNumero.get(String(numero));
        if (!ref) throw new Error("Cabaña Aseo Express no reconocida.");
        const { data: solicitud, error: errorSolicitud } = await cliente()
            .from("solicitudes")
            .select("id,fecha_operativa,cabana_id,estado")
            .eq("fecha_operativa", fecha)
            .eq("cabana_id", ref.id)
            .eq("categoria", CATEGORIA_SOLICITUD)
            .neq("estado", "cancelada")
            .maybeSingle();
        errorSiExiste(errorSolicitud);
        if (!solicitud) {
            throw new Error("No existe solicitud vigente de Aseo Express para esta fecha y cabaña.");
        }

        // Verificar contra Supabase incluso si el caché local contiene una
        // revisión antigua: abrir la UI nunca crea una revisión nueva.
        let revision = await obtenerRevisionExpress(fecha, numero, true);
        if (revision) return revision;

        const payload = {
            fecha,
            cabana_id: ref.id,
            tipo_revision: TIPO_REVISION_EXPRESS,
            estado: "en_proceso",
            resultado: null,
            revisado_por: usuarioId(),
            iniciado_en: new Date().toISOString()
        };

        const { data, error } = await cliente()
            .from("revisiones_cabana")
            .insert(payload)
            .select("id,fecha,cabana_id,plantilla_id,estado,resultado,observaciones,iniciado_en")
            .single();

        if (error) {
            revisionesExpress.delete(claveRevision(fecha, numero));
            revision = await obtenerRevisionExpress(fecha, numero, true);
            if (revision) return revision;
            throw error;
        }

        revisionesExpress.set(claveRevision(fecha, numero), data);
        return data;
    }

    async function guardarItemExpress(fecha, numero, claveItem, marcado, version) {
        await cargarReferencias();
        const item = itemsExpress(plantillaExpress(fecha, numero)).get(claveItem);
        if (!item) throw new Error(`Ítem Aseo Express no configurado: ${claveItem}`);
        const revision = await asegurarRevisionExpress(fecha, numero);
        if ((revision.plantilla_id ?? null) !== version) {
            void hidratar(fecha, { pintar: true });
            throw new Error("La lista Express cambió. Vuelve a marcar el elemento en la lista actualizada.");
        }

        const { error } = await cliente()
            .from("revision_items")
            .upsert({
                revision_id: revision.id,
                checklist_item_id: item.id,
                estado: marcado ? "ok" : "pendiente",
                cantidad_esperada: 1,
                cantidad_encontrada: marcado ? 1 : 0,
                revisado_en: new Date().toISOString()
            }, { onConflict: "revision_id,checklist_item_id" });
        errorSiExiste(error);
    }

    async function guardarDetallesExpress(fecha, numero, detalles) {
        const revision = await asegurarRevisionExpress(fecha, numero);
        const { data, error } = await cliente()
            .from("revisiones_cabana")
            .update({ observaciones: detalles.trim() || null })
            .eq("id", revision.id)
            .select("id,fecha,cabana_id,plantilla_id,estado,resultado,observaciones,iniciado_en")
            .single();
        errorSiExiste(error);
        revisionesExpress.set(claveRevision(fecha, numero), data);
    }

    async function guardarEstadoRevisionExpress(numero, valorSolicitado) {
        const fecha = fechaOperativa();
        const numeroCabana = String(numero || "");
        const valor = String(valorSolicitado || "");
        if (!fecha || !numeroCabana || !["pendiente", "en_revision", "con-detalles", "lista"].includes(valor)) {
            throw new Error("Estado de revisión Express no reconocido.");
        }

        // Antes de escribir, releer la solicitud/revisión de esa fecha y
        // cabaña. Un texto o checklist del caché local no autoriza un ciclo.
        await hidratar(fecha, { pintar: false, origen: {
            evento: "validación previa Express", tipo: "externo"
        } });
        const cabana = cabanaCache(fecha, numeroCabana, false);
        if (!cicloExpressVerificado(fecha, numeroCabana)) {
            throw new Error("No existe un ciclo real de Aseo Express verificado para esta cabaña y fecha.");
        }

        const resultado = await encolar(`express:${fecha}:${numeroCabana}`, async () => {
            const revision = await asegurarRevisionExpress(fecha, numeroCabana);
            const ahora = new Date().toISOString();
            const completada = valor === "con-detalles" || valor === "lista";
            const detalles = localStorage.getItem("haikuAseoExpressCabana") === numeroCabana
                ? document.getElementById("aseo-express-detalles") : null;
            const payload = {
                estado: completada ? "completada" : valor === "en_revision" ? "en_proceso" : "pendiente",
                resultado: valor === "con-detalles" ? "con_detalles" : valor === "lista" ? "lista" : null,
                finalizado_en: completada ? ahora : null,
                revisado_por: usuarioId(),
                observaciones: String(detalles?.value ?? cabana?.detallesAseoExpress ?? "").trim() || null
            };
            const { data, error } = await cliente()
                .from("revisiones_cabana")
                .update(payload)
                .eq("id", revision.id)
                .eq("tipo_revision", TIPO_REVISION_EXPRESS)
                .select("id,fecha,cabana_id,plantilla_id,estado,resultado,observaciones,iniciado_en,finalizado_en,revisado_por")
                .single();
            errorSiExiste(error);
            if (!data) throw new Error("No se pudo verificar la revisión Express guardada.");
            revisionesExpress.set(claveRevision(fecha, numeroCabana), data);
            return data;
        });

        await hidratar(fecha, { pintar: true, origen: {
            evento: "escritura Express confirmada", tipo: "externo"
        } });
        if (fecha === fechaOperativa() && fechaHidratada !== fecha) {
            throw new Error("El estado Express se guardó, pero no se pudo verificar la lectura posterior.");
        }
        return resultado;
    }

    async function migrarLegacySiCorresponde(fecha, filasAseo) {
        const aseosPorCabana = new Map((filasAseo || []).map(fila => [String(fila.cabana_id), fila]));
        const incompatibles = [];
        let creadas = false;

        for (const [numero, ref] of cabanasPorNumero) {
            const local = cabanaCache(fecha, numero, false);
            if (!local) continue;

            if (!aseosPorCabana.has(String(ref.id)) && tieneAseoLegacy(local)) {
                try {
                    validarHorasAseo(local);
                } catch (error) {
                    // Conservar el registro local para corrección explícita sin
                    // impedir la lectura de las otras cabañas ni de Express.
                    incompatibles.push(numero);
                    console.warn("HAIKU · Horas de aseo legacy incompatibles:", { fecha, numero, error });
                    continue;
                }
                const creada = await guardarAseoCompleto(fecha, numero);
                if (creada) {
                    aseosPorCabana.set(String(ref.id), creada);
                    creadas = true;
                }
            }

        }
        return { incompatibles, creadas };
    }

    async function leerFecha(fecha) {
        const usuarioVerificado = usuarioId();
        const versionSolicitudesLeida = versionSolicitudes;
        await cargarReferencias();
        const supabase = cliente();

        const [aseosResp, solicitudesResp, revisionesResp, plantillas] = await Promise.all([
            supabase
                .from("aseos")
                .select("id,fecha,cabana_id,estado,encargado_nombre,revisor_nombre,iniciado_en,completado_en")
                .eq("fecha", fecha),
            supabase
                .from("solicitudes")
                .select(CAMPOS_SOLICITUD)
                .eq("fecha_operativa", fecha)
                .in("categoria", Object.keys(TIPOS_SOLICITUD)),
            supabase
                .from("revisiones_cabana")
                .select("id,fecha,cabana_id,plantilla_id,estado,resultado,observaciones,iniciado_en,creado_en")
                .eq("fecha", fecha)
                .eq("tipo_revision", TIPO_REVISION_EXPRESS)
                .neq("estado", "cancelada")
                .order("creado_en", { ascending: false }),
            editorExpress()?.leer(fecha, null, TIPO_REVISION_EXPRESS)
        ]);

        errorSiExiste(aseosResp.error);
        errorSiExiste(solicitudesResp.error);
        errorSiExiste(revisionesResp.error);

        const migracionLegacy = await migrarLegacySiCorresponde(
            fecha,
            aseosResp.data || []
        );

        // Releer sólo cuando la protección legacy creó filas nuevas.
        let [aseosFinal, solicitudesFinal, revisionesFinal] = [aseosResp, solicitudesResp, revisionesResp];
        if (migracionLegacy.creadas) {
            [aseosFinal, solicitudesFinal, revisionesFinal] = await Promise.all([
                supabase
                    .from("aseos")
                    .select("id,fecha,cabana_id,estado,encargado_nombre,revisor_nombre,iniciado_en,completado_en")
                    .eq("fecha", fecha),
                supabase
                    .from("solicitudes")
                    .select(CAMPOS_SOLICITUD)
                    .eq("fecha_operativa", fecha)
                    .in("categoria", Object.keys(TIPOS_SOLICITUD)),
                supabase
                    .from("revisiones_cabana")
                    .select("id,fecha,cabana_id,plantilla_id,estado,resultado,observaciones,iniciado_en,creado_en")
                    .eq("fecha", fecha)
                    .eq("tipo_revision", TIPO_REVISION_EXPRESS)
                    .neq("estado", "cancelada")
                    .order("creado_en", { ascending: false })
            ]);
        }
        errorSiExiste(aseosFinal.error);
        errorSiExiste(solicitudesFinal.error);
        errorSiExiste(revisionesFinal.error);

        const revisiones = [];
        const vista = new Set();
        (revisionesFinal.data || []).forEach(revision => {
            if (vista.has(String(revision.cabana_id))) return;
            vista.add(String(revision.cabana_id));
            revisiones.push(revision);
        });

        const idsRevision = revisiones.map(revision => revision.id);
        let items = [];
        if (idsRevision.length) {
            const { data, error } = await supabase
                .from("revision_items")
                .select("revision_id,checklist_item_id,estado")
                .in("revision_id", idsRevision);
            errorSiExiste(error);
            items = data || [];
        }

        return {
            usuarioVerificado,
            versionSolicitudesLeida,
            aseos: aseosFinal.data || [],
            aseosLegacyIncompatibles: migracionLegacy.incompatibles,
            solicitudes: solicitudesFinal.data || [],
            revisiones,
            items,
            plantillas
        };
    }

    function aplicarEnCache(fecha, remoto) {
        if (remoto.versionSolicitudesLeida !== versionSolicitudes) return false;
        const cabanaIdANumero = new Map(
            [...cabanasPorNumero.entries()].map(([numero, ref]) => [String(ref.id), numero])
        );
        const aseos = new Map(remoto.aseos.map(fila => [String(fila.cabana_id), fila]));
        const solicitudes = new Map();
        remoto.solicitudes.forEach(fila => {
            if ((fila.categoria || CATEGORIA_SOLICITUD) === CATEGORIA_SOLICITUD &&
                fila.estado !== "cancelada" && !solicitudes.has(String(fila.cabana_id))) {
                solicitudes.set(String(fila.cabana_id), fila);
            }
        });
        const revisiones = new Map(remoto.revisiones.map(fila => [String(fila.cabana_id), fila]));
        const itemsPorRevision = new Map();

        remoto.items.forEach(item => {
            if (!itemsPorRevision.has(String(item.revision_id))) {
                itemsPorRevision.set(String(item.revision_id), []);
            }
            itemsPorRevision.get(String(item.revision_id)).push(item);
        });

        for (const [cabanaId, numero] of cabanaIdANumero) {
            const local = cabanaCache(fecha, numero);
            if (!local) continue;
            local.solicitudesTipos = remoto.solicitudes.filter(fila => String(fila.cabana_id) === cabanaId && fila.estado !== "cancelada")
                .map(fila => ({ ...fila, categoria: fila.categoria || CATEGORIA_SOLICITUD }));

            const aseo = aseos.get(cabanaId);
            if (aseo || !remoto.aseosLegacyIncompatibles?.includes(numero)) {
                local.aseoEstado = aseo?.estado || "";
                local.aseo = aseo?.encargado_nombre || "";
                local.revisionAseo = aseo?.revisor_nombre || "";
                local.aseoIn = horaSantiago(aseo?.iniciado_en);
                local.aseoOut = horaSantiago(aseo?.completado_en);
            }

            const solicitudVigente = solicitudes.get(cabanaId) || null;
            if (solicitudVigente) {
                local.solicitudAseoExpress = solicitudVigente.descripcion || "";
            }

            // Una revisión aislada puede pertenecer a un ciclo histórico; sin
            // solicitud vigente no habilita ni se atribuye al bloque actual.
            const revision = solicitudVigente ? revisiones.get(cabanaId) : null;
            const anterior = plantillaExpress(fecha, numero);
            const plantilla = solicitudVigente && (remoto.plantillas
                ? editorExpress().plantillaDe(remoto.plantillas, numero, revision)
                : anterior && (!revision || anterior.version_id === revision.plantilla_id) ? anterior : null);
            editorExpress()?.publicar(fecha, numero, cabanaId, remoto.plantillas, plantilla || null, TIPO_REVISION_EXPRESS);
            local.aseoExpressCiclo = Object.freeze({
                fecha,
                verificado: true,
                existe: Boolean(solicitudVigente),
                solicitudId: solicitudVigente?.id || null,
                estadoSolicitud: solicitudVigente?.estado || null,
                revisionId: revision?.id || null,
                estadoRevision: revision?.estado || null,
                resultadoRevision: revision?.resultado || null
            });
            ciclosExpressVerificados.set(claveRevision(fecha, numero), {
                usuarioId: remoto.usuarioVerificado, ciclo: local.aseoExpressCiclo
            });
            local.estadoRevisionExpress = local.aseoExpressCiclo.existe
                ? estadoVisualRevisionExpress(revision)
                : null;
            revisionesExpress.set(claveRevision(fecha, numero), revision || null);
            if (revision) {
                local.detallesAseoExpress = revision.observaciones || "";
                local.checklistAseoExpress = {};

                const mapeo = itemsExpress(plantilla);
                (itemsPorRevision.get(String(revision.id)) || []).forEach(item => {
                    for (const [claveItem, refItem] of mapeo) {
                        if (String(refItem.id) === String(item.checklist_item_id)) {
                            local.checklistAseoExpress[claveItem] = item.estado === "ok";
                            break;
                        }
                    }
                });
            } else if (solicitudVigente) {
                // Una solicitud nueva sin revisión empieza vacía. Los datos
                // locales previos se conservan, pero no se atribuyen al ciclo.
                if ((local.detallesAseoExpress || Object.values(local.checklistAseoExpress || {}).some(Boolean)) &&
                    !local.aseoExpressLegacy) {
                    local.aseoExpressLegacy = {
                        detalles: local.detallesAseoExpress || "",
                        checklist: { ...local.checklistAseoExpress }
                    };
                }
                local.detallesAseoExpress = "";
                local.checklistAseoExpress = {};
            }
            if (solicitudVigente) {
                local.checklistAseoExpress = window.HAIKU_CHECKLIST_OPTIMISTA_V1
                    ?.aplicarCache("express", fecha, numero, local.checklistAseoExpress || {})
                    || local.checklistAseoExpress || {};
            }
        }

        guardarCache();
        return true;
    }

    function pintarAseo() {
        const fecha = fechaOperativa();
        if (!fecha) return;
        try {
            if (typeof actualizarResumenAseo === "function") {
                actualizarResumenAseo(fecha);
            }
        } catch (error) {
            console.warn("HAIKU · No fue posible refrescar la vista Aseo:", error);
        }
    }

    function pintarListaExpress(plantilla) {
        const host = document.getElementById("aseo-express-checklist");
        const version = plantilla?.version_id ?? "";
        if (!host || (host.dataset.templateVersion ?? "") === version) return;
        host.dataset.templateVersion = version;
        if (!plantilla) {
            if (areasExpressBase) host.replaceChildren(...areasExpressBase);
            return;
        }
        areasExpressBase ??= [...host.children];
        host.replaceChildren(...areasExpress.map(([id, nombre]) => {
            const area = document.createElement("div");
            area.className = "revision-area";
            const titulo = document.createElement("h4");
            titulo.textContent = nombre;
            area.append(titulo);
            for (const item of plantilla.groups.find(grupo => grupo.id === id)?.items ?? []) {
                if (!item.active) continue;
                const label = document.createElement("label");
                const check = document.createElement("input");
                check.type = "checkbox";
                check.dataset.aseoExpressItem = item.id;
                label.append(check, " " + item.label);
                area.append(label);
            }
            return area;
        }));
    }

    function pintarExpress(numero) {
        const fecha = fechaOperativa();
        const local = cabanaCache(fecha, String(numero), false) || {};
        pintarListaExpress(plantillaExpress(fecha, numero));

        document.querySelectorAll("[data-aseo-express-item]").forEach(check => {
            check.checked = window.HAIKU_CHECKLIST_OPTIMISTA_V1?.valor(
                "express", fecha, numero, check.dataset.aseoExpressItem,
                local.checklistAseoExpress?.[check.dataset.aseoExpressItem] === true
            ) ?? (local.checklistAseoExpress?.[check.dataset.aseoExpressItem] === true);
        });

        const detalles = document.getElementById("aseo-express-detalles");
        if (detalles) detalles.value = local.detallesAseoExpress || "";

        const solicitud = document.getElementById("aseo-express-solicitud");
        if (solicitud) {
            const texto = local.solicitudAseoExpress || "";
            solicitud.textContent = texto ? `📌 ${texto}` : "";
            solicitud.style.display = texto ? "" : "none";
        }
    }

    async function hidratar(fechaSolicitada = fechaOperativa(), opciones = {}) {
        const fecha = String(fechaSolicitada || "").slice(0, 10);
        if (!fecha || !cliente() || !window.haikuSesion) return;
        const origen = opciones.origen || {
            evento: "hidratación aseo derivada", tipo: "interno_derivado"
        };
        if (window.HAIKU_RESUMEN_REFRESH_V1?.activo() &&
            document.getElementById("seccion-resumen")?.classList.contains("activa")) {
            return window.HAIKU_RESUMEN_REFRESH_V1.solicitar(fecha, {
                categoria: "aseo operación", ...origen
            });
        }

        if (hidratacionActual) return hidratacionActual;
        const version = window.HAIKU_CHECKLIST_OPTIMISTA_V1?.version();

        hidratacionActual = (async () => {
            await esperarEscrituras();
            const remoto = await leerFecha(fecha);

            if (window.HAIKU_RESUMEN_REFRESH_V1?.activo() &&
                document.getElementById("seccion-resumen")?.classList.contains("activa")) {
                return window.HAIKU_RESUMEN_REFRESH_V1.solicitar(fecha, {
                    categoria: "aseo operación", ...origen
                });
            }

            // Si el usuario cambió de fecha durante la consulta, no pintamos
            // datos antiguos sobre la nueva fecha.
            if (fecha !== fechaOperativa() || remoto.usuarioVerificado !== usuarioId()) return;
            if (version !== undefined &&
                version !== window.HAIKU_CHECKLIST_OPTIMISTA_V1?.version()) return;

            if (!aplicarEnCache(fecha, remoto)) return;
            fechaHidratada = fecha;
            ultimaActualizacion = Date.now();

            if (opciones.pintar !== false) pintarAseo();
            avisarResumenActualizado(fecha);

            const abierta = localStorage.getItem("haikuAseoExpressCabana") || "";
            const panel = document.getElementById("aseo-express-individual");
            if (abierta && panel?.classList.contains("activa")) pintarExpress(abierta);

            console.info("HAIKU · Aseo sincronizado desde Supabase:", { fecha });
        })().catch(error => {
            if (fecha === fechaOperativa()) {
                invalidarExpressEnCache(fecha);
                fechaHidratada = "";
                // Cerrar un Express visible cuya autoridad dejó de ser
                // verificable; los controles no quedan habilitados por caché.
                pintarAseo();
            }
            console.error("HAIKU · No fue posible cargar Aseo desde Supabase:", error);
        }).finally(() => {
            hidratacionActual = null;
        });

        return hidratacionActual;
    }

    function programarRefresco(demora = 120) {
        clearTimeout(temporizadorRefresco);
        temporizadorRefresco = setTimeout(() => {
            hidratar(fechaOperativa());
        }, demora);
    }

    function instalarEventosAseo() {
        document.addEventListener("change", evento => {
            const objetivo = evento.target;

            const encargado = objetivo?.closest?.(".aseo-encargado-input");
            const hora = objetivo?.closest?.(".aseo-hora-input");
            if (encargado || hora) {
                // Este writer valida antes de tocar el caché. Los handlers legacy
                // no deben volver a aplicar una hora rechazada ni duplicar cambios.
                evento.stopImmediatePropagation?.();
                const input = encargado || hora;
                const fecha = fechaOperativa();
                const numero = encargado ? input.dataset.aseoEncargado : input.dataset.cabana;
                const campo = encargado ? "aseo" : input.dataset.aseoHora;
                const valor = encargado ? input.value.trim() : input.value;
                input.disabled = true;
                guardarCampoAseo(numero, campo, valor).catch(error => {
                    input.value = cabanaCache(fecha, numero, false)?.[campo] || "";
                    window.HAIKU_DIALOGOS.aviso(error.message || "No fue posible guardar el cambio de Aseo.");
                }).finally(() => {
                    input.disabled = false;
                    if (fecha === fechaOperativa()) pintarAseo();
                });
                return;
            }

            if (objetivo?.id === "aseo-express-estado") {
                const fecha = fechaOperativa();
                const numero = localStorage.getItem("haikuAseoExpressCabana") || "";
                const previo = cabanaCache(fecha, numero, false)?.estadoRevisionExpress || "pendiente";
                if (!numero || !cicloExpressVerificado(fecha, numero)) {
                    evento.stopImmediatePropagation?.();
                    objetivo.value = previo;
                    return;
                }
                objetivo.disabled = true;
                guardarEstadoRevisionExpress(numero, objetivo.value).catch(error => {
                    console.error("HAIKU · No fue posible guardar el estado de revisión Express:", error);
                    objetivo.value = previo;
                    window.HAIKU_DIALOGOS.aviso("No fue posible verificar o guardar la revisión de Aseo Express.");
                }).finally(() => {
                    objetivo.disabled = false;
                });
                return;
            }

            const check = objetivo?.closest?.("[data-aseo-express-item]");
            if (check) {
                const fecha = fechaOperativa();
                const numero = localStorage.getItem("haikuAseoExpressCabana") || "";
                if (!fecha || !numero) {
                    evento.stopImmediatePropagation?.();
                    return;
                }

                const local = cabanaCache(fecha, numero);
                if (!cicloExpressVerificado(fecha, numero)) {
                    evento.stopImmediatePropagation?.();
                    check.checked = local?.checklistAseoExpress?.[check.dataset.aseoExpressItem] === true;
                    return;
                }
                const claveItem = check.dataset.aseoExpressItem;
                const version = check.closest("#aseo-express-checklist")?.dataset.templateVersion
                    || revisionesExpress.get(claveRevision(fecha, numero))?.plantilla_id || null;
                const marcado = check.checked;
                const optimista = window.HAIKU_CHECKLIST_OPTIMISTA_V1;
                const pendiente = optimista?.iniciar("express", fecha, numero, claveItem, check);
                if (optimista && !pendiente) {
                    evento.stopImmediatePropagation?.();
                    return;
                }
                if (!local.checklistAseoExpress) local.checklistAseoExpress = {};
                local.checklistAseoExpress[claveItem] = marcado;
                guardarCache();

                encolar(`express:${fecha}:${numero}`, () =>
                    guardarItemExpress(
                        fecha,
                        numero,
                        claveItem,
                        marcado,
                        version
                    )
                ).then(() => {
                    optimista?.terminar(pendiente, true);
                }).catch(error => {
                    optimista?.terminar(pendiente, false);
                    if (!optimista) check.checked = !marcado;
                    window.HAIKU_DIALOGOS.aviso("No fue posible guardar este check de Aseo Express. Intenta nuevamente.");
                });
            }
        }, true);

        document.addEventListener("input", evento => {
            const revisor = evento.target?.closest?.(".aseo-revision-input");
            if (revisor) {
                const numero = revisor.dataset.revisionCabana;
                const valor = revisor.value;
                const fecha = fechaOperativa();
                actualizarCampoLocal(fecha, numero, "revisionAseo", valor);
                clearTimeout(temporizadorRevisor);
                temporizadorRevisor = setTimeout(() => {
                    encolar(`aseo:${fecha}:${numero}`, () =>
                        guardarAseoCompleto(fecha, numero)
                    ).catch(error => {
                        window.HAIKU_DIALOGOS.aviso(error.message || "No fue posible guardar el revisor de Aseo.");
                    });
                }, 350);
                return;
            }

            if (evento.target?.id === "aseo-express-detalles") {
                const fecha = fechaOperativa();
                const numero = localStorage.getItem("haikuAseoExpressCabana") || "";
                if (!fecha || !numero) {
                    evento.stopImmediatePropagation?.();
                    return;
                }

                const valor = evento.target.value;
                const local = cabanaCache(fecha, numero);
                if (!cicloExpressVerificado(fecha, numero)) {
                    evento.stopImmediatePropagation?.();
                    evento.target.value = local?.detallesAseoExpress || "";
                    return;
                }
                local.detallesAseoExpress = valor;
                guardarCache();

                clearTimeout(temporizadorDetalles);
                temporizadorDetalles = setTimeout(() => {
                    encolar(`express:${fecha}:${numero}`, () =>
                        guardarDetallesExpress(fecha, numero, valor)
                    );
                }, 400);
            }
        }, true);

        document.addEventListener("click", evento => {
            const guardar = evento.target?.closest?.("#guardar-solicita");
            if (guardar) {
                // El formulario por tipo espera la respuesta y conserva su borrador.
                if (document.getElementById("solicita-tipos")) return;
                const fecha = fechaOperativa();
                const numero = document.getElementById("solicita-cabana")?.value || "";
                const descripcion = document.getElementById("solicita-texto")?.value.trim() || "";
                if (!fecha || !numero || !descripcion) return;

                actualizarCampoLocal(fecha, numero, "solicitudAseoExpress", descripcion);
                encolar(`solicitud:${fecha}:${numero}`, () =>
                    guardarSolicitud(fecha, numero, descripcion)
                );
                return;
            }

            const eliminar = evento.target?.closest?.("[data-eliminar-solicita]");
            if (eliminar) {
                const fecha = fechaOperativa();
                const numero = eliminar.dataset.eliminarSolicita;
                if (!fecha || !numero) return;

                const cabana = cabanaCache(fecha, numero, false);
                const solicitudEliminada = String(cabana?.solicitudAseoExpress || "").trim();
                actualizarCampoLocal(fecha, numero, "solicitudAseoExpress", "");
                const escritura = encolar(`solicitud:${fecha}:${numero}`, () =>
                    cancelarSolicitud(fecha, numero)
                );
                if (solicitudEliminada) escritura.then(() => {
                    if (typeof registrarActividadHaiku !== "function") return;
                    registrarActividadHaiku({
                        tipo: "solicitud",
                        accion: "Solicitud eliminada",
                        reservaId: cabana?.reservaId || "",
                        numeroCabana: numero,
                        titular: cabana?.titular || "",
                        fechaOperacion: fecha,
                        detalle: solicitudEliminada
                    });
                }, () => {});
            }
        }, true);
    }

    function instalarPuenteExpress() {
        if (
            typeof window.abrirRevisionAseoExpress !== "function" ||
            window.abrirRevisionAseoExpress.__haikuAseoOperacionV1
        ) return;

        const original = window.abrirRevisionAseoExpress;
        function puente(numeroCabana, opciones = {}) {
            const fecha = fechaOperativa();
            const usuario = usuarioId();
            const cicloAnterior = obtenerCicloExpress(fecha, numeroCabana);
            const contexto = this;
            const argumentos = arguments;
            return Promise.resolve()
                .then(() => hidratar(fecha, { pintar: false }))
                .then(() => {
                    // Una lectura descartada (otra fecha, sesión o versión
                    // optimista) no puede habilitar una nueva apertura.
                    if (usuario !== usuarioId() || obtenerCicloExpress(fecha, numeroCabana) === cicloAnterior ||
                        !cicloExpressVerificado(fecha, numeroCabana) ||
                        (opciones.puedeAbrir && !opciones.puedeAbrir())) return false;
                    // El legacy sigue leyendo la proyección; reponerla desde
                    // la autoridad de sesión si otro productor la reconstruyó.
                    cabanaCache(fecha, numeroCabana).aseoExpressCiclo = obtenerCicloExpress(fecha, numeroCabana);
                    original.apply(contexto, argumentos);
                    pintarExpress(numeroCabana);
                    return true;
                });
        }
        puente.__haikuAseoOperacionV1 = true;
        window.abrirRevisionAseoExpress = puente;
    }

    function instalarRefrescos() {
        const botonCabanas = document.querySelector('.menu-item[data-seccion="cabanas"]');
        botonCabanas?.addEventListener("click", () => programarRefresco(0));

        window.addEventListener("focus", () => {
            if (Date.now() - ultimaActualizacion > 1500) programarRefresco(80);
        });

        document.addEventListener("visibilitychange", () => {
            if (!document.hidden) programarRefresco(80);
        });

        // Cambio de día y re-render de secciones se detectan sin intervenir
        // las funciones legacy de navegación.
        setInterval(() => {
            const fecha = fechaOperativa();
            if (window.haikuSesion && fecha && fecha !== fechaHidratada) {
                if (window.HAIKU_RESUMEN_REFRESH_V1?.enCurso()) return;
                programarRefresco(0);
            }
        }, 1000);
    }

    function iniciar() {
        if (inicializado || !cliente() || document.readyState === "loading") return;
        inicializado = true;

        window.HAIKU_RESUMEN_REFRESH_V1?.registrar("aseo", {
            orden: 60, obligatoria: false,
            preparar: async ({ fecha }) => {
                await esperarEscrituras();
                return leerFecha(fecha);
            },
            publicar: snapshot => {
                if (!snapshot.datos.aseo || snapshot.datos.aseo.usuarioVerificado !== usuarioId()) return;
                if (!aplicarEnCache(snapshot.fecha, snapshot.datos.aseo)) return;
                fechaHidratada = snapshot.fecha;
                ultimaActualizacion = Date.now();
                pintarAseo();
                window.HAIKU_ASEO_RESUMEN_SYNC_V1?.pintar?.(snapshot.fecha);
            }
        });
        // El caché local puede venir de otra sesión. Una proyección Express
        // sólo vuelve a estar verificada tras la lectura remota de este arranque.
        invalidarExpressEnCache();

        instalarEventosAseo();
        instalarPuenteExpress();
        instalarRefrescos();

        window.HAIKU_ASEO_OPERACION_V1 = Object.freeze({
            tiposSolicitud: TIPOS_SOLICITUD,
            guardarSolicitudTipo,
            hidratar,
            obtenerCicloExpress,
            guardarCampoAseo,
            guardarEstadoAseo,
            guardarEstadoRevisionExpress,
            fechaHoraSantiagoAISO,
            horaSantiago,
            esperarEscrituras,
            limpiarCache() {
                cabanasPorNumero.clear();
                itemsPorClave.clear();
                revisionesExpress.clear();
                ciclosExpressVerificados.clear();
                fechaHidratada = "";
            }
        });

        if (window.haikuSesion) hidratar(fechaOperativa());

        console.info("HAIKU · Aseo Operación Supabase V1 activo.");
    }

    // Se instalan antes del primer intento: el cliente emite en document y
    // auth en window. Ningún orden de esos eventos puede perder el arranque.
    document.addEventListener("haiku:supabase-ready", iniciar);
    window.addEventListener("haiku:auth-ready", () => {
        if (!inicializado) iniciar();
        else programarRefresco(0);
    });
    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", iniciar, { once: true });
    } else {
        iniciar();
    }
})();
