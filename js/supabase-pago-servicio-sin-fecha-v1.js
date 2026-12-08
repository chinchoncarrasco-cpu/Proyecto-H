(() => {
    "use strict";
    const medios = {
        transferencia: "Transferencia", tarjeta_credito: "Tarjeta Crédito",
        tarjeta_debito: "Tarjeta Débito", tarjeta_sin_especificar: "Tarjeta (sin especificar)",
        webpay_credito: "WebPay Crédito", webpay_debito: "WebPay Débito", efectivo: "Efectivo"
    };
    const dinero = monto => "$" + Number(monto).toLocaleString("es-CL");
    const fechaChile = valor => valor ? new Intl.DateTimeFormat("es-CL", {
        timeZone: "America/Santiago", dateStyle: "short"
    }).format(new Date(valor.length === 10 ? valor + "T12:00:00Z" : valor)) : "";
    const permite = () => ["pagos.registrar", "pagos.verificar"].every(p => window.haikuTienePermiso?.(p) === true);

    function nodo(tag, texto) {
        const el = document.createElement(tag);
        el.textContent = texto;
        return el;
    }

    function montar(contenedor, reserva, estadia, refrescarFicha) {
        if (!contenedor || !reserva?.id || !estadia?.id) return;
        const anterior = contenedor.querySelector("[data-pago-servicio-sin-fecha]");
        const puedeVer = window.haikuTienePermiso?.("pagos.ver") === true;
        const vigente = ![reserva.estado_reserva, estadia.estado_estadia].some(e => ["cancelada", "no_show"].includes(e));
        const clave = reserva.id + ":" + estadia.id + ":" + permite();
        if (puedeVer && vigente && anterior?.dataset.identidad === clave) return;
        anterior?.remove();
        if (!puedeVer || !vigente) return;

        const datosReserva = { p_reserva_id: reserva.id, p_estadia_id: estadia.id };
        const panel = document.createElement("details");
        panel.className = "haiku-pago-servicio-sin-fecha";
        panel.dataset.pagoServicioSinFecha = "";
        panel.dataset.identidad = clave;
        panel.innerHTML = `
            <summary>Pagos de servicio sin fecha</summary>
            <div class="haiku-pago-servicio-pendientes" aria-live="polite"></div>
            <form>
                <fieldset>
                    <legend>Registrar pago de servicio</legend>
                    <div class="haiku-pago-servicio-campos">
                        <label>Concepto<input name="concepto" required maxlength="150" placeholder="Ej. Masaje"></label>
                        <label>Monto en pesos<input name="monto" type="number" min="1" step="1" inputmode="numeric" required></label>
                        <label>Fecha de registro<select name="origen"><option value="libro">Check-in del Libro</option>
                            <option value="comprobante">Fecha del comprobante</option></select></label>
                        <label data-fecha-comprobante hidden>Fecha del comprobante<input name="fecha" type="date"></label>
                        <label>Medio de pago<select name="medio" required><option value="">Seleccionar…</option></select></label>
                        <label data-comprobante="glosa" hidden>Glosa bancaria<input name="glosa" maxlength="400"></label>
                        <label data-comprobante="folio" hidden>Folio<input name="folio" maxlength="64"></label>
                        <label data-comprobante="bovtar" hidden>BOVTAR<input name="bovtar" maxlength="64"></label>
                        <label data-comprobante="codaut" hidden>Código de autorización<input name="codaut" maxlength="64"></label>
                    </div>
                    <p data-fecha-ingreso></p>
                    <button type="submit">Guardar pago por asociar</button>
                </fieldset>
            </form>
            <p data-pago-servicio-estado role="status" aria-live="polite"></p>`;
        contenedor.append(panel);

        const lista = panel.querySelector(".haiku-pago-servicio-pendientes");
        const form = panel.querySelector("form");
        const fieldset = form.querySelector("fieldset");
        const campos = form.elements;
        const estado = panel.querySelector("[data-pago-servicio-estado]");
        const ingreso = panel.querySelector("[data-fecha-ingreso]");
        let enCurso = false;
        let leido = false;
        let intento = null;
        campos.medio.append(...Object.entries(medios).map(([value, label]) => new Option(label, value)));
        form.hidden = !permite();
        ingreso.textContent = "Fecha de registro en el Libro · " + fechaChile(estadia.fecha_ingreso);

        function actualizarCampos() {
            const libro = campos.origen.value === "libro";
            campos.fecha.required = !libro;
            campos.fecha.disabled = libro;
            campos.fecha.closest("label").hidden = libro;
            ingreso.hidden = !libro;
            const medio = campos.medio.value;
            const visibles = {
                glosa: medio === "transferencia",
                folio: medio.startsWith("tarjeta_"),
                bovtar: medio.startsWith("tarjeta_"),
                codaut: medio.startsWith("webpay_")
            };
            for (const [campo, mostrar] of Object.entries(visibles)) {
                const input = campos[campo];
                input.required = mostrar;
                input.disabled = !mostrar;
                input.closest("label").hidden = !mostrar;
            }
        }

        async function rpc(nombre, args = {}) {
            const resultado = await window.haikuSupabase.rpc(nombre, { ...datosReserva, ...args });
            if (resultado.error) throw resultado.error;
            return resultado.data;
        }

        function actualizarBloqueo() {
            fieldset.disabled = enCurso || !leido;
            lista.querySelectorAll("select, button").forEach(control => { control.disabled = enCurso; });
        }

        async function cargar() {
            const detalle = await rpc("haiku_pagos_servicio_sin_fecha_v1");
            leido = true;
            lista.replaceChildren();
            if (!detalle.pagos.length) lista.append(nodo("p", "Sin pagos de servicios por asociar."));
            for (const pago of detalle.pagos) {
                const fila = document.createElement("div");
                fila.className = "haiku-pago-servicio-fila";
                fila.append(nodo("strong", pago.concepto + " · " + dinero(pago.disponible) + " por asociar"));
                const origen = pago.fuente_fecha === "ingreso_libro" ? "Check-in del Libro" : "Fecha registrada";
                fila.append(nodo("small", `${origen} · ${fechaChile(pago.fecha_pago)} · ${medios[pago.medio_pago] || pago.medio_pago}`));
                if (permite() && detalle.cargos.length) {
                    const elegir = document.createElement("select");
                    elegir.setAttribute("aria-label", "Cargo para " + pago.concepto);
                    elegir.append(new Option("Seleccionar servicio…", ""));
                    for (const cargo of detalle.cargos) {
                        const cuando = [fechaChile(cargo.fecha_servicio), String(cargo.hora || "").slice(0, 5)].filter(Boolean).join(" ");
                        elegir.append(new Option([cargo.concepto, cuando, dinero(cargo.saldo)].filter(Boolean).join(" · "), cargo.id));
                    }
                    const asociar = nodo("button", "Aplicar pago");
                    asociar.type = "button";
                    asociar.addEventListener("click", () => {
                        const cargo = detalle.cargos.find(c => c.id === elegir.value);
                        if (!cargo) { estado.textContent = "Selecciona el servicio al que corresponde el pago."; elegir.focus(); return; }
                        void cambiar(async () => {
                            const resultado = await rpc("haiku_asociar_pago_servicio_sin_fecha_v1", {
                                p_pago_id: pago.id, p_cargo_id: cargo.id,
                                p_disponible_esperado: pago.disponible, p_saldo_esperado: cargo.saldo
                            });
                            return `${dinero(resultado.aplicado)} aplicados a ${cargo.concepto}.`;
                        });
                    });
                    const acciones = document.createElement("div");
                    acciones.className = "haiku-pago-servicio-acciones";
                    acciones.append(elegir, asociar);
                    fila.append(acciones);
                }
                lista.append(fila);
            }
        }

        async function cambiar(operacion) {
            if (enCurso || !permite() || !panel.isConnected) return;
            enCurso = true;
            actualizarBloqueo();
            estado.textContent = "Guardando…";
            try {
                estado.textContent = await operacion();
                void Promise.allSettled([
                    refrescarFicha?.(reserva.id),
                    window.HAIKU_PAGOS_REFRESH_V1?.escrituraConfirmada("pago de servicio por asociar")
                ]);
                try { await cargar(); }
                catch { estado.textContent += " Cierra y abre el detalle para actualizarlo."; }
            } catch (error) {
                estado.textContent = error?.message || "No se pudo guardar el pago.";
                try { await cargar(); } catch { /* Conserva el error del registro. */ }
            } finally {
                enCurso = false;
                actualizarBloqueo();
            }
        }

        form.addEventListener("change", actualizarCampos);
        form.addEventListener("submit", evento => {
            evento.preventDefault();
            const entrada = Object.fromEntries(new FormData(form));
            const comprobante = Object.fromEntries(["glosa","folio","bovtar","codaut"]
                .filter(campo => entrada[campo]?.trim()).map(campo => [campo, entrada[campo].trim()]));
            if (entrada.origen === "libro") comprobante.fecha_ingreso_esperada = estadia.fecha_ingreso;
            const args = {
                p_concepto: entrada.concepto?.trim(), p_monto: Number(entrada.monto),
                p_fecha_pago: entrada.origen === "libro" ? null : entrada.fecha, p_medio: entrada.medio,
                p_comprobante: comprobante
            };
            const firma = JSON.stringify(args);
            void cambiar(async () => {
                if (intento?.firma !== firma) intento = { firma, id: crypto.randomUUID() };
                await rpc("haiku_registrar_pago_servicio_sin_fecha_v1", { ...args, p_pago_id: intento.id });
                intento = null;
                form.reset();
                actualizarCampos();
                return "Pago guardado. Quedó por asociar al servicio.";
            });
        });
        panel.addEventListener("toggle", async () => {
            if (!panel.open || enCurso) return;
            enCurso = true;
            actualizarBloqueo();
            try { await cargar(); estado.textContent = ""; }
            catch (error) {
                leido = false;
                estado.textContent = error?.message || "No se pudieron consultar los pagos.";
            } finally { enCurso = false; actualizarBloqueo(); }
        });
        actualizarCampos();
        actualizarBloqueo();
    }

    window.HAIKU_PAGO_SERVICIO_SIN_FECHA = Object.freeze({ montar });
})();
