// ========================================
// HAIKU · FICHA SUPABASE V2
// Render directo: no depende del cache legacy para mostrar datos
// ========================================

(() => {
    "use strict";

    const cliente = window.haikuSupabase;
    if (!cliente) return;

    let cargando = false;
    let revisionBove = 0;
    const CAMPOS_BOVE = 'bove_cierre,bove_checkout';
    async function leerBoves(reservaId, reserva) {
        if (reserva && ['bove_cierre','bove_checkout'].every(k=>Object.hasOwn(reserva,k))) return reserva;
        const {data,error} = await cliente.from('reservas').select(CAMPOS_BOVE).eq('id',reservaId).single();
        if (error) throw error;
        return data || {};
    }
    function pintarBoves(reserva, error = false) {
        const cabecera = document.querySelector('#ficha-reserva-modal .ficha-reserva-cabecera > div');
        if (!cabecera) return;
        let bloque = document.getElementById('ficha-reserva-boves');
        if (!bloque) {
            bloque = document.createElement('aside'); bloque.id = 'ficha-reserva-boves';
            bloque.className = 'ficha-reserva-boves'; bloque.setAttribute('aria-label','BOVE registrados');
            bloque.setAttribute('aria-live','polite'); cabecera.appendChild(bloque);
        }
        bloque.replaceChildren();
        const numeros = new Map();
        for (const [campo,alcance] of [['bove_cierre','Alojamiento'],['bove_checkout','Servicios']]) {
            const valor = reserva?.[campo];
            const numero = typeof valor === 'string' || typeof valor === 'number' ? String(valor).trim() : '';
            if (numero) numeros.set(numero,[...(numeros.get(numero)||[]),alcance]);
        }
        bloque.hidden = !error && !numeros.size;
        if (error) { bloque.textContent = 'BOVE · No se pudo actualizar la lectura.'; return; }
        if (!numeros.size) return;
        const titulo = document.createElement('span'); titulo.className='ficha-bove-titulo'; titulo.textContent='BOVE'; bloque.appendChild(titulo);
        for (const [numero,alcances] of numeros) {
            const chip=document.createElement('span');chip.className='ficha-bove-chip';
            const etiqueta=document.createElement('span');etiqueta.textContent=alcances.join(' / ');
            const valor=document.createElement('strong');valor.textContent=numero;
            chip.append(etiqueta,valor);
            if (alcances.length===2) chip.title='El mismo número figura en los campos de alojamiento y servicios; no se infiere una boleta combinada.';
            bloque.appendChild(chip);
        }
    }
    window.addEventListener('haiku:bove-actualizado',async evento=>{
        const modal=document.getElementById('ficha-reserva-modal');
        const id=evento.detail?.reservaId;
        if (!id || !modal || modal.hidden || String(modal.dataset.reservaId)!==String(id)) return;
        const revision=++revisionBove;
        try {
            const boves=await leerBoves(id);
            if (revision===revisionBove && !modal.hidden && String(modal.dataset.reservaId)===String(id)) pintarBoves(boves);
        } catch (_) {
            if (revision===revisionBove && !modal.hidden && String(modal.dataset.reservaId)===String(id)) pintarBoves({},true);
        }
    });
    const estiloBove=document.createElement('style');
    estiloBove.textContent='#ficha-reserva-modal .ficha-reserva-boves{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-top:9px;font:11px/1.4 system-ui;color:#405c49}#ficha-reserva-modal .ficha-reserva-boves[hidden]{display:none}#ficha-reserva-modal .ficha-bove-titulo{font-size:10px;font-weight:750;letter-spacing:.05em;margin-right:2px}#ficha-reserva-modal .ficha-bove-chip{display:inline-flex;flex-wrap:wrap;align-items:center;gap:8px;padding:4px 8px;border:1px solid #d4e3d8;border-radius:8px;background:#f1f7f3;overflow-wrap:anywhere;max-width:100%}#ficha-reserva-modal .ficha-bove-chip strong{color:#245338;font-variant-numeric:tabular-nums}';
    document.head.appendChild(estiloBove);

    function fechaActual() {
        try { return String(fechaSeleccionada || "").slice(0,10); }
        catch { return ""; }
    }

    function dinero(valor) {
        return `$${Number(valor || 0).toLocaleString("es-CL")}`;
    }

    function formatearFecha(fecha) {
        if (!fecha) return "—";
        const [a,m,d] = String(fecha).slice(0,10).split("-");
        return a && m && d ? `${d}-${m}-${a.slice(-2)}` : String(fecha);
    }

    function diferenciaDias(inicio, fin) {
        const a = new Date(`${String(inicio).slice(0,10)}T12:00:00`);
        const b = new Date(`${String(fin).slice(0,10)}T12:00:00`);
        return Math.max(0, Math.round((b - a) / 86400000));
    }

    function reservaIdDeFila(fila) {
        if (!fila) return "";
        if (["libre-ingresa","sale-ingresa"].includes(fila.estado_operativo)) {
            return fila.ingreso_reserva_id || "";
        }
        if (fila.estado_operativo === "sale-libre") return "";
        if (fila.estado_operativo === "continua") return fila.continua_reserva_id || "";
        if (fila.estado_operativo === "fullday") return fila.fullday_reserva_id || "";
        return "";
    }

    async function resolverReserva(numeroCabana, fecha) {
        const { data, error } = await cliente.rpc("haiku_operacion_dia", { p_fecha: fecha });
        if (error) throw error;
        const fila = (data || []).find(item => Number(item.numero) === Number(numeroCabana));
        return { fila: fila || null, reservaId: reservaIdDeFila(fila) };
    }

    const cargosFicha = reservaId => cliente.from("vista_estado_cargos")
        .select("cargo_id,servicio_id,tipo_cargo,monto,monto_ajustado,estado,aplicado_neto,saldo_cargo,estado_pago")
        .eq("reserva_id", reservaId);
    const notasFicha = reservaId => cliente.from("notas")
        .select("id,fecha_operacion,texto,creado_en").eq("reserva_id", reservaId)
        .order("creado_en", { ascending: true });

    // Sólo para el resumen de la barra. El drawer vuelve a comprobar toda la reserva
    // antes de editar. Cada lectura usa el mismo ID, incluso en reservas multitramos.
    async function leerResumenCalendario(reservaId, signal) {
        if (!reservaId || !window.haikuSesion?.auth?.id || !window.haikuTienePermiso?.("reservas.ver")) return null;
        const consultas = [
            cliente.rpc("haiku_ficha_reserva_core", { p_reserva_id: reservaId }),
            cargosFicha(reservaId),
            notasFicha(reservaId),
            cliente.from("pagos").select("monto,tipo_movimiento,etapa_operativa,estado").eq("reserva_id", reservaId)
        ];
        const [core, cargos, notas, pagos] = await Promise.all(consultas.map(async consulta => {
            const { data, error } = await (signal ? consulta.abortSignal(signal) : consulta);
            if (error) throw error;
            return data;
        }));
        if (!core?.reserva) return null;
        if (![cargos, notas, pagos].every(Array.isArray)) throw new Error("Datos incompletos de la reserva.");
        return { ...core, cargos, notas, pagos };
    }

    async function cargarFicha(reservaId, { lecturaCompleta = false } = {}) {
        const { data: core, error: errorCore } = await cliente.rpc(
            "haiku_ficha_reserva_core",
            { p_reserva_id: reservaId }
        );
        if (errorCore) throw errorCore;
        if (!core?.reserva) return null;

        const [serviciosR, cargosR, notasR, solicitudesR, pagosR, bovesR] = await Promise.all([
            cliente
                .from("servicios")
                .select("id,estadia_id,fecha_servicio,hora_inicio,hora_fin,cantidad,total,tipo_cobro,estado_servicio,observaciones,reprogramacion_revision_v1,catalogo_servicios(codigo,nombre,categoria)")
                .eq("reserva_id", reservaId)
                .order("fecha_servicio", { ascending: true }),
            cargosFicha(reservaId),
            notasFicha(reservaId),
            cliente
                .from("solicitudes")
                .select("id,descripcion,estado,vence_en,creado_en")
                .eq("reserva_id", reservaId)
                .order("creado_en", { ascending: true }),
            cliente
                .from("pagos")
                .select("id,monto,tipo_movimiento,etapa_operativa,medio_pago,estado,fecha_pago,pago_origen_id,datos_origen,pago_aplicaciones(monto_aplicado)")
                .eq("reserva_id", reservaId)
                .order("fecha_pago", { ascending: true }),
            leerBoves(reservaId,core.reserva).then(data=>({data})).catch(error=>({error}))
        ]);

        [serviciosR,cargosR,notasR,solicitudesR,pagosR].forEach(r => {
            if (r.error) console.warn("HAIKU · Ficha V2 lectura parcial:", r.error);
        });
        if (lecturaCompleta &&
            [serviciosR,cargosR,notasR,solicitudesR,pagosR,bovesR].some(r => r.error)) {
            throw new Error("No se pudo verificar toda la ficha de esta reserva. Inténtalo de nuevo.");
        }

        return {
            ...core,
            boves: bovesR.data || {},
            errorBoves: Boolean(bovesR.error),
            servicios: serviciosR.data || [],
            cargos: cargosR.data || [],
            notas: notasR.data || [],
            solicitudes: solicitudesR.data || [],
            pagos: pagosR.data || []
        };
    }

    function nombreCompleto(huesped) {
        return [huesped?.nombre, huesped?.apellido].filter(Boolean).join(" ");
    }

    function obtenerTitular(ficha) {
        const huespedes = Array.isArray(ficha.huespedes) ? ficha.huespedes : [];
        return huespedes.find(h => h.es_titular) || {};
    }

    function prepararCacheEdicion(ficha) {
        const reserva = ficha.reserva;
        const estadia = ficha.estadias?.[0];
        if (!reserva || !estadia) return;

        const noches = (ficha.noches || []).filter(
            n => String(n.estadia_id) === String(estadia.id)
        );
        const tarifasNoches = {};
        noches.forEach(n => {
            tarifasNoches[String(n.fecha).slice(0,10)] = Number(n.tarifa || 0);
        });
        const totalReserva = Object.values(tarifasNoches)
            .reduce((s,v) => s + Number(v || 0), 0);
        const cantidadNoches = estadia.tipo_estadia === "fullday"
            ? 0
            : diferenciaDias(estadia.fecha_ingreso, estadia.fecha_salida);
        const titular = obtenerTitular(ficha);
        const acompanantes = (ficha.huespedes || []).filter(h => !h.es_titular);

        const base = {
            haikuFuente: "supabase",
            reservaId: reserva.id,
            titular: reserva.titular_nombre || "",
            estadiaId: estadia.id,
            ...cantidadesEstadia(estadia),
            noches: cantidadNoches,
            fechaOrigenReserva: String(estadia.fecha_ingreso).slice(0,10),
            fechaIngresoReserva: String(estadia.fecha_ingreso).slice(0,10),
            correo: reserva.correo_contacto || titular.correo || "",
            telefono: reserva.telefono_contacto || titular.telefono || "",
            rut: reserva.titular_numero_documento || titular.numero_documento || "",
            observaciones: reserva.observaciones || "",
            tarifasNoches,
            totalReserva,
            continuidadAutomatica: false
        };

        try {
            const numero = String(estadia.cabana_numero);
            const ingreso = String(estadia.fecha_ingreso).slice(0,10);
            if (typeof obtenerDatosDia === "function") {
                const dia = obtenerDatosDia(ingreso);
                dia.cabanas[numero] = {
                    ...(dia.cabanas?.[numero] || {}),
                    ...base,
                    estado: estadia.tipo_estadia === "fullday" ? "fullday" : "libre-ingresa"
                };
                if (typeof guardarDatos === "function") guardarDatos();
            }
        } catch {}

        const fichas = JSON.parse(localStorage.getItem("haikuFichaReservas") || "{}");
        fichas[reserva.id] = {
            titular: reserva.titular_nombre || "",
            rut: base.rut,
            telefono: base.telefono,
            correo: base.correo,
            observaciones: base.observaciones,
            numeroCabana: String(estadia.cabana_numero),
            fechaIngreso: base.fechaOrigenReserva,
            noches: cantidadNoches,
            estadiaId: estadia.id,
            huespedes_total: base.huespedes_total,
            adultos: base.adultos,
            ninos: base.ninos,
            mascotas: base.mascotas,
            totalReserva,
            tarifasNoches
        };
        for (let i=0; i<5; i++) {
            fichas[reserva.id][`acompanante${i+1}`] = acompanantes[i]
                ? nombreCompleto(acompanantes[i])
                : "";
        }
        localStorage.setItem("haikuFichaReservas", JSON.stringify(fichas));
    }

    function limpiarClasesEstado(el) {
        if (!el) return;
        el.classList.remove(
            "ficha-estado-hospedado",
            "ficha-estado-checkout",
            "ficha-estado-pendiente",
            "ficha-estado-confirmada",
            "ficha-estado-confirmacion-pendiente",
            "ficha-estado-cancelada",
            "ficha-estado-no-show"
        );
    }

    function pintarEstado(ficha) {
        const campo = document.getElementById("ficha-reserva-estado");
        if (!campo) return;
        limpiarClasesEstado(campo);

        const estadia = ficha.estadias?.[0] || {};
        const estadoReserva = String(ficha.reserva?.estado_reserva || "").toLowerCase();
        const estadoEstadia = String(estadia.estado_estadia || "").toLowerCase();
        // Cancelación y No-Show pertenecen a la reserva completa. Para los
        // estados operativos, cada cabaña manda sobre el estado general: una
        // reserva grupal puede tener CAB 2 hospedada y CAB 7 aún confirmada.
        const estado = ["cancelada", "no_show"].includes(estadoReserva)
            ? estadoReserva
            : estadoEstadia || estadoReserva || "pendiente";

        if (estado === "cancelada") {
            campo.textContent = "● Cancelada";
            campo.classList.add("ficha-estado-cancelada");
        } else if (estado === "no_show") {
            campo.textContent = "● No-Show";
            campo.classList.add("ficha-estado-no-show");
        } else if (estado === "checked_out" || estadia.checkout_realizado_en) {
            campo.textContent = "● Checked Out";
            campo.classList.add("ficha-estado-checkout");
        } else if (estado === "hospedada" || estadia.checkin_realizado_en) {
            campo.textContent = "● Hospedado";
            campo.classList.add("ficha-estado-hospedado");
        } else if (estado === "confirmada") {
            campo.textContent = "● Confirmada";
            campo.classList.add("ficha-estado-confirmada");
        } else {
            campo.textContent = "● Confirmación pendiente";
            campo.classList.add("ficha-estado-confirmacion-pendiente");
        }
    }

    function pintarPagos(ficha) {
        const resumen = (window.HAIKU_FINANZAS_RESUMEN_V1.detalle||window.HAIKU_FINANZAS_RESUMEN_V1.calcular)(
            ficha.cargos || [], ficha.pagos || []
        );
        const valores = {
            "ficha-pago-total": resumen.total,
            "ficha-pago-abono": resumen.abono,
            "ficha-pago-saldo": resumen.saldoNeto??resumen.saldo,
            "ficha-pago-servicios": resumen.servicios
        };
        Object.entries(valores).forEach(([id,valor]) => {
            const el = document.getElementById(id);
            if (el) el.textContent = dinero(valor);
        });
        const saldo=document.getElementById('ficha-pago-saldo');
        const etiquetaSaldo=saldo?.parentElement?.querySelector?.('span');
        if(etiquetaSaldo&&resumen.saldoNeto!==undefined)etiquetaSaldo.textContent='Saldo neto';
        let nota=document.getElementById('ficha-pago-aplicaciones-detalle');
        if(saldo&&resumen.sinAplicar>0){
            if(!nota){nota=document.createElement('small');nota.id='ficha-pago-aplicaciones-detalle';saldo.parentElement.append(nota);}
            nota.textContent=`Saldo de cargos ${dinero(resumen.saldoCargos)} · pagos sin aplicar ${dinero(resumen.sinAplicar)}.`+
                (resumen.saldoFavor>0?` Saldo a favor ${dinero(resumen.saldoFavor)}.`:' Revisa las aplicaciones antes de volver a cobrar.');
            nota.hidden=false;
        }else if(nota)nota.hidden=true;
    }

    function crearItemServicio(servicio) {
        const item = document.createElement("div");
        item.className = "ficha-servicio-item";
        const izquierda = document.createElement("span");
        const catalogo = servicio.catalogo_servicios || {};
        const partes = [];
        if (servicio.fecha_servicio) partes.push(formatearFecha(servicio.fecha_servicio));
        if (servicio.hora_inicio) partes.push(String(servicio.hora_inicio).slice(0,5));
        const nombre = catalogo.nombre || "Servicio";
        partes.push(Number(servicio.cantidad) > 1 ? `${servicio.cantidad} × ${nombre}` : nombre);
        if(window.HAIKU_REPROGRAMACION_V1?.revisionServicio(servicio))partes.push('Requiere revisión por reprogramación');
        izquierda.textContent = partes.join(" · ");
        const derecha = document.createElement("span");
        derecha.textContent = servicio.tipo_cobro === "cortesia"
            ? "🎁"
            : Number(servicio.total || 0) > 0 ? dinero(servicio.total) : "";
        item.append(izquierda,derecha);
        return item;
    }

    function pintarServicios(ficha) {
        const programados = document.getElementById("ficha-servicios-programados");
        const realizados = document.getElementById("ficha-servicios-realizados");
        const pendientes = document.getElementById("ficha-servicios-pendientes");
        if (!programados || !realizados || !pendientes) return;

        const cargosPorServicio = new Map((ficha.cargos || [])
            .filter(c => c.servicio_id && c.estado === "activo")
            .map(c => [c.servicio_id,c]));
        const lista = (ficha.servicios || []).filter(servicio =>
            !["cancelado", "cancelada", "anulado", "anulada", "no_show"]
                .includes(String(servicio.estado_servicio || "").toLowerCase())
        );
        const revision = lista.filter(s=>window.HAIKU_REPROGRAMACION_V1?.revisionServicio(s));
        const p = lista.filter(s => s.estado_servicio !== "realizado"&&!revision.includes(s));
        const r = lista.filter(s => s.estado_servicio === "realizado");
        const pp = lista.filter(s => {
            const c = cargosPorServicio.get(s.id);
            return s.tipo_cobro !== "cortesia" && Number(c?.saldo_cargo || 0) > 0;
        });

        [programados,realizados,pendientes].forEach(el => el.innerHTML = "");
        p.forEach(s => programados.appendChild(crearItemServicio(s)));
        r.forEach(s => realizados.appendChild(crearItemServicio(s)));
        pp.forEach(s => pendientes.appendChild(crearItemServicio(s)));
        let bloqueRevision=document.getElementById('ficha-servicios-revision');
        if(revision.length&&!bloqueRevision){bloqueRevision=document.createElement('section');bloqueRevision.id='ficha-servicios-revision';programados.parentElement.append(bloqueRevision);}
        if(bloqueRevision){bloqueRevision.replaceChildren();bloqueRevision.hidden=!revision.length;
            if(revision.length){const titulo=document.createElement('strong');titulo.textContent='Servicios · Requiere revisión';bloqueRevision.append(titulo,...revision.map(crearItemServicio));}}

        [["ficha-servicios-programados-contador",p.length],["ficha-servicios-realizados-contador",r.length],["ficha-servicios-pendientes-contador",pp.length]]
            .forEach(([id,n]) => { const el=document.getElementById(id); if(el) el.textContent=String(n); });
    }

    function pintarSolicitudes(ficha) {
        const cont = document.getElementById("ficha-reserva-solicitudes");
        const contador = document.getElementById("ficha-solicitudes-contador");
        if (!cont) return;
        if (contador) { contador.hidden = true; contador.textContent = ""; }
        const lista = ficha.solicitudes || [];
        cont.innerHTML = "";
        if (lista.length === 0) {
            cont.textContent = "Sin solicitudes pendientes.";
            return;
        }
        lista.forEach(s => {
            const fila = document.createElement("div");
            fila.className = "ficha-solicitud-item";
            fila.textContent = `${formatearFecha(s.vence_en?.slice(0,10) || s.creado_en?.slice(0,10))} · ${s.descripcion || ""}`;
            cont.appendChild(fila);
        });
    }

    function pintarNotas(ficha) {
        const cont = document.getElementById("ficha-reserva-notas");
        if (!cont) return;
        const lista = ficha.notas || [];
        cont.innerHTML = "";
        if (lista.length === 0) {
            cont.textContent = "Sin notas registradas.";
            return;
        }
        lista.forEach(n => {
            const fila = document.createElement("div");
            fila.className = "ficha-nota-item";
            fila.textContent = `${formatearFecha(n.fecha_operacion || n.creado_en?.slice(0,10))} · ${n.texto || ""}`;
            cont.appendChild(fila);
        });
    }

    function cantidadesEstadia(estadia) {
        return {
            huespedes_total: estadia.huespedes_total == null ? null : Number(estadia.huespedes_total),
            adultos: Number(estadia.adultos || 0),
            ninos: Number(estadia.ninos || 0),
            mascotas: Number(estadia.mascotas || 0)
        };
    }

    function mostrarOcupacion(modal, estadia) {
        const antes = cantidadesEstadia(estadia);
        const { huespedes_total, adultos, ninos, mascotas } = antes;
        const total = huespedes_total ?? (adultos + ninos);
        // El editor conserva la identidad y el valor leído, sin extraerlos del texto.
        if (modal) {
            modal.dataset.estadiaId = String(estadia.id || "");
            modal.dataset.ocupacionFicha = JSON.stringify({
                reservaId: modal.dataset.reservaId, estadiaId: modal.dataset.estadiaId,
                numeroCabana: modal.dataset.numeroCabana, tipo: estadia.tipo_estadia, antes
            });
        }
        const resumen = document.getElementById("ficha-reserva-ocupacion");
        if (resumen) {
            const personas = total === 1 ? "1 huésped" : total ? `${total} huéspedes` : "Sin ocupación indicada";
            resumen.textContent = adultos
                ? `${adultos} ADL · ${ninos} NIÑ · ${mascotas} MASC`
                : `${personas} · Sin desglose · ${mascotas} MASC`;
        }
        for (let i=1; i<=5; i++) {
            const campo = document.getElementById(`ficha-acompanante-${i}`);
            const fila = campo?.closest(".ficha-acompanante-fila");
            // No esconder un nombre ya registrado si se corrige el total.
            if (fila) fila.style.display = i < total || campo.value ? "" : "none";
        }
    }
    window.haikuMostrarOcupacionFichaV2 = mostrarOcupacion;

    function elegirTramo(ficha, numeroCabana, estadiaId) {
        const candidatas = (ficha.estadias || []).filter(e =>
            String(e.cabana_numero) === String(numeroCabana) &&
            (!estadiaId || String(e.id) === String(estadiaId)));
        if (candidatas.length !== 1) throw new Error("No se puede identificar una única estadía para esta cabaña.");
        const primera = candidatas[0];
        return { ...ficha, estadias: [primera, ...ficha.estadias.filter(e => e !== primera)] };
    }

    function pintarFicha(ficha) {
        const reserva = ficha.reserva;
        const estadia = ficha.estadias?.[0];
        if (!reserva || !estadia) return;

        const huespedes = Array.isArray(ficha.huespedes) ? ficha.huespedes : [];
        const titular = huespedes.find(h => h.es_titular) || {};
        const acompanantes = huespedes.filter(h => !h.es_titular);
        const cantidadNoches = estadia.tipo_estadia === "fullday"
            ? 0
            : diferenciaDias(estadia.fecha_ingreso, estadia.fecha_salida);
        const idVisible = reserva.codigo_haiku || reserva.cloudbeds_id || reserva.id;

        const textos = {
            "ficha-reserva-cabana": `CAB ${estadia.cabana_numero}`,
            "ficha-reserva-titular": reserva.titular_nombre || "Sin titular",
            "ficha-reserva-id": idVisible,
            "ficha-reserva-ingreso": formatearFecha(estadia.fecha_ingreso),
            "ficha-reserva-salida": formatearFecha(estadia.fecha_salida),
            "ficha-reserva-noches": cantidadNoches === 1 ? "◷ 1 noche" : `◷ ${cantidadNoches} noches`,
            "ficha-huesped-titular": reserva.titular_nombre || "Sin titular"
        };
        Object.entries(textos).forEach(([id,texto]) => {
            const el = document.getElementById(id);
            if (el) el.textContent = texto;
        });

        const modal = document.getElementById("ficha-reserva-modal");
        if (modal) {
            revisionBove++;
            modal.dataset.reservaId = reserva.id;
            modal.dataset.numeroCabana = String(estadia.cabana_numero);
            modal.dataset.reservaCancelada = reserva.estado_reserva === "cancelada" ? "true" : "false";
            modal.dataset.reservaNoShow = reserva.estado_reserva === "no_show" ? "true" : "false";
        }

        const superior = document.getElementById("ficha-reserva-acompanante-principal");
        if (superior) {
            if (acompanantes[0]) {
                superior.textContent = `Acompañante principal: ${nombreCompleto(acompanantes[0])}`;
                superior.hidden = false;
            } else {
                superior.textContent = "";
                superior.hidden = true;
            }
        }

        for (let i=1; i<=5; i++) {
            const campo = document.getElementById(`ficha-acompanante-${i}`);
            const h = acompanantes[i-1];
            if (campo) campo.value = h ? nombreCompleto(h) : "";
        }
        mostrarOcupacion(modal, estadia);

        const rut = document.getElementById("ficha-reserva-rut");
        const telefono = document.getElementById("ficha-reserva-telefono");
        if (rut) rut.value = reserva.titular_numero_documento || titular.numero_documento || "";
        if (telefono) telefono.value = reserva.telefono_contacto || titular.telefono || "";

        document.querySelectorAll("#ficha-reserva-modal .ficha-dato-editable").forEach(campo => {
            campo.readOnly = true;
            campo.tabIndex = -1;
        });

        const editar = document.getElementById("ficha-reserva-editar");
        if (editar) {
            editar.hidden = !window.haikuTienePermiso?.("reservas.editar");
            editar.disabled = false;
        }

        pintarEstado(ficha);
        pintarBoves(ficha.boves, ficha.errorBoves);
        pintarServicios(ficha);
        pintarPagos(ficha);
        window.HAIKU_PAGO_SERVICIO_SIN_FECHA?.montar(
            document.getElementById("ficha-pago-servicios")?.closest(".ficha-bloque"),
            reserva, estadia, window.haikuRefrescarFichaSupabaseV2
        );
        pintarSolicitudes(ficha);
        pintarNotas(ficha);
        window.HAIKU_CHECKOUT_UI_V2?.mountStayLoans(document.getElementById("ficha-reserva-notas")?.closest(".ficha-bloque"),
            (ficha.estadias || []).map(item => ({ id: item.id, number: item.cabana_numero })));

        if (modal) modal.hidden = false;

        console.info("HAIKU · Ficha V2 directa desde Supabase:", idVisible);
    }

    async function abrirFicha(numeroCabana, fecha) {
        if (!numeroCabana || !fecha || cargando) return;
        cargando = true;
        try {
            const { reservaId, fila } = await resolverReserva(numeroCabana, fecha);
            if (!reservaId) {
                window.HAIKU_DIALOGOS.aviso(`CAB ${numeroCabana} no tiene una reserva activa para ${fecha}.`);
                return;
            }
            const ficha = await cargarFicha(reservaId);
            if (!ficha) throw new Error("No se encontró la ficha en Supabase.");
            const clave = { continua:"continua_estadia_id", fullday:"fullday_estadia_id" }[fila.estado_operativo] || "ingreso_estadia_id";
            const elegida = elegirTramo(ficha, numeroCabana, fila[clave]);
            prepararCacheEdicion(elegida);
            pintarFicha(elegida);
        } catch (error) {
            console.error("HAIKU · No fue posible abrir Ficha V2:", error);
            window.HAIKU_DIALOGOS.aviso("No fue posible cargar la ficha desde Supabase.");
        } finally {
            cargando = false;
        }
    }

    document.addEventListener("click", evento => {
        const boton = evento.target.closest("[data-ficha-cabana]");
        if (!boton || !window.haikuSesion) return;
        evento.preventDefault();
        evento.stopPropagation();
        evento.stopImmediatePropagation();
        if (boton.closest("#seccion-resumen") &&
            window.HAIKU_RESUMEN_RESERVA_SITES_V1?.abrirDesdeBoton) {
            window.HAIKU_RESUMEN_RESERVA_SITES_V1.abrirDesdeBoton(boton);
            return;
        }
        abrirFicha(boton.dataset.fichaCabana, fechaActual());
    }, true);

    // En modo Supabase, los lápices rápidos no deben modificar sólo localStorage.
    // Los redirigimos al editor completo de la reserva.
    document.addEventListener("click", evento => {
        const rapido = evento.target.closest(
            "#ficha-reserva-modal [class*='editar'], #ficha-reserva-modal [data-editar-titular], #ficha-reserva-modal [data-editar-noches]"
        );
        if (!rapido || rapido.id === "ficha-reserva-editar") return;
        evento.preventDefault();
        evento.stopPropagation();
        evento.stopImmediatePropagation();
        document.getElementById("ficha-reserva-editar")?.click();
    }, true);

    window.haikuAbrirFichaSupabaseV2 = abrirFicha;
    window.haikuLeerResumenCalendarioV2 = leerResumenCalendario;
    // Lectura compartida por el drawer Sites: no abre ni modifica la ficha legacy.
    window.haikuLeerFichaSupabaseV2 = reservaId =>
        cargarFicha(reservaId, { lecturaCompleta: true });
    window.haikuPrepararEdicionFichaSupabaseV2 = (ficha, estadiaId) => {
        const estadias = Array.isArray(ficha?.estadias) ? ficha.estadias : [];
        const elegida = estadias.find(estadia => String(estadia.id) === String(estadiaId));
        if (!elegida || !ficha?.reserva) return false;
        prepararCacheEdicion({ ...ficha, estadias: [elegida, ...estadias.filter(e => e !== elegida)] });
        return true;
    };
    // Refresco por identidad: no resolver nuevamente por CAB/fecha tras guardar.
    window.haikuRefrescarFichaSupabaseV2 = async reservaId => {
        const modal = document.getElementById('ficha-reserva-modal');
        if (!reservaId || !modal || modal.hidden || modal.dataset.reservaId !== reservaId) return;
        const { numeroCabana, estadiaId, ocupacionFicha } = modal.dataset;
        const ficha = await cargarFicha(reservaId);
        if (ficha && !modal.hidden && modal.dataset.reservaId === reservaId && modal.dataset.ocupacionFicha === ocupacionFicha) {
            const elegida = elegirTramo(ficha, numeroCabana, estadiaId);
            prepararCacheEdicion(elegida);
            pintarFicha(elegida);
        }
    };
    console.info("HAIKU · Ficha Supabase V2 preparada.");
})();
