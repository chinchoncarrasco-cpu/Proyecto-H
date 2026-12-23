// ========================================
// HAIKU · FICHA · OCUPACIÓN RÁPIDA V1
// Restaura el lápiz rápido de ADL / NIÑ / MASC
// y persiste el cambio directamente en Supabase.
// ========================================

(() => {
    "use strict";

    const cliente = window.haikuSupabase;
    if (!cliente) return;

    let guardando = false;

    function puedeEditar() {
        return Boolean(
            window.haikuSesion &&
            (typeof window.haikuTienePermiso !== "function" ||
             window.haikuTienePermiso("reservas.editar"))
        );
    }

    function prepararBoton() {
        const botonOriginal = document.querySelector(".ficha-editar-ocupacion");
        const boton = botonOriginal || document.querySelector("[data-haiku-ocupacion-rapida]");
        if (!boton) return null;

        // supabase-ficha-v2 redirige cualquier clase que contenga "editar"
        // al asistente completo. Quitamos esas clases sólo en este lápiz.
        [...boton.classList].forEach(clase => {
            if (clase.includes("editar")) boton.classList.remove(clase);
        });

        boton.classList.add("haiku-ficha-ocupacion-rapida");
        boton.dataset.haikuOcupacionRapida = "1";
        boton.title = "Editar ocupación y mascotas";
        boton.setAttribute("aria-label", "Editar ocupación y mascotas");

        actualizarDisponibilidad();
        return boton;
    }

    function actualizarDisponibilidad() {
        const boton = document.querySelector("[data-haiku-ocupacion-rapida]");
        const modal = document.getElementById("ficha-reserva-modal");
        if (!boton || !modal) return;

        const historica =
            modal.dataset.reservaCancelada === "true" ||
            modal.dataset.reservaNoShow === "true";

        boton.hidden = !puedeEditar() || historica || !modal.dataset.estadiaId;
        boton.disabled = guardando;
    }

    function capacidadLocal(numeroCabana) {
        try {
            if (typeof catalogoCabanasReserva !== "undefined") {
                return Number(catalogoCabanasReserva[String(numeroCabana)]?.capacidad || 0);
            }
        } catch {}
        return 0;
    }

    function actualizarCache({ reservaId, numeroCabana, estadiaId }, valores) {
        try {
            // Una misma reserva puede contener varias cabañas o tramos.
            if (typeof datosPorFecha !== "undefined") {
                for (const dia of Object.values(datosPorFecha)) {
                    const c = dia?.cabanas?.[numeroCabana];
                    if (c?.reservaId === reservaId && c.estadiaId === estadiaId) Object.assign(c, valores);
                }
                if (typeof guardarDatos === "function") guardarDatos();
            }
            const fichas = JSON.parse(localStorage.getItem("haikuFichaReservas") || "{}");
            if (fichas[reservaId]?.estadiaId !== estadiaId) return;
            Object.assign(fichas[reservaId], valores);
            localStorage.setItem("haikuFichaReservas", JSON.stringify(fichas));
        } catch (error) {
            console.warn("HAIKU · No fue posible actualizar la copia de ocupación.", error);
        }
    }

    async function solicitarOcupacion({ antes, tipo, numeroCabana }, limite) {
        const contexto = `Reserva · CAB ${numeroCabana}`;
        // Las fichas con detalle lo conservan. Full Day requiere adultos.
        if (antes.adultos || antes.ninos || tipo !== "alojamiento") {
            return await window.HAIKU_DIALOGOS.ocupacion(antes, limite, contexto);
        }
        const max = limite || 32767;
        return window.HAIKU_DIALOGOS.formulario({
            titulo:"Editar ocupación", contexto, accion:"Guardar ocupación",
            campos:[
                {nombre:"huespedes_total", etiqueta:"Huéspedes totales", tipo:"number", min:1, max, obligatorio:true, valor:antes.huespedes_total},
                {nombre:"mascotas", etiqueta:"Mascotas", tipo:"number", min:0, max:32767, obligatorio:true, valor:antes.mascotas},
                {nombre:"adultos", etiqueta:"Adultos", tipo:"number", min:1, max, placeholder:"—"},
                {nombre:"ninos", etiqueta:"Niños", tipo:"number", min:0, max, placeholder:"—"}
            ],
            aviso:"Si solo conoces el total, deja adultos y niños en blanco." +
                (limite ? ` La cabaña admite hasta ${limite} huéspedes.` : ""),
            validar(v) {
                if (!v.adultos && !v.ninos) return null;
                if (!v.adultos || !v.ninos) return {
                    campo:v.adultos ? "ninos" : "adultos",
                    mensaje:"Completa ambos campos o deja los dos en blanco."
                };
                if (Number(v.adultos) + Number(v.ninos) !== Number(v.huespedes_total))
                    return {campo:"huespedes_total", mensaje:"La suma de adultos y niños debe coincidir con el total."};
                return null;
            }
        });
    }

    async function editarOcupacion() {
        if (guardando) return;
        const modal = document.getElementById("ficha-reserva-modal");
        const copia = modal?.dataset.ocupacionFicha;
        if (!copia || modal.hidden) return;
        const ficha = JSON.parse(copia);
        const { reservaId, estadiaId, numeroCabana, antes } = ficha;
        const vigente = () => modal.dataset.ocupacionFicha === copia && !modal.hidden &&
            modal.dataset.reservaId === reservaId && modal.dataset.estadiaId === estadiaId &&
            modal.dataset.numeroCabana === numeroCabana && modal.dataset.reservaCancelada !== "true" &&
            modal.dataset.reservaNoShow !== "true" && puedeEditar();
        if (!reservaId || !estadiaId || !vigente()) return;

        const capacidad = capacidadLocal(numeroCabana);
        const v = await solicitarOcupacion(ficha, capacidad);
        if (!v || !vigente() || guardando) return;
        const sinEdades = v.adultos === "" && v.ninos === "";
        const adultos = sinEdades ? null : Number(v.adultos);
        const ninos = sinEdades ? null : Number(v.ninos);
        const mascotas = Number(v.mascotas);
        const total = Number(v.huespedes_total ?? (adultos + ninos));
        const cantidad = n => Number.isInteger(n) && n >= 0 && n <= 32767;
        const desgloseValido = sinEdades
            ? ficha.tipo === "alojamiento" && !antes.adultos && !antes.ninos
            : cantidad(adultos) && adultos >= 1 && cantidad(ninos) && adultos + ninos === total;
        if (!desgloseValido || !cantidad(mascotas) || !cantidad(total) || total < 1 || (capacidad && total > capacidad)) {
            window.HAIKU_DIALOGOS.aviso("Revisa las cantidades y la capacidad de la cabaña.");
            return;
        }
        guardando = true;
        actualizarDisponibilidad();
        try {
            const { data, error } = await cliente.rpc("haiku_actualizar_ocupacion_estadia_v1", {
                p_reserva_id:reservaId, p_estadia_id:estadiaId, p_antes:antes,
                p_huespedes_total:sinEdades ? total : null,
                p_adultos:adultos, p_ninos:ninos, p_mascotas:mascotas
            });
            if (error) throw error;
            if (data?.estadia_id !== estadiaId || data?.reserva_id !== reservaId || data.estadias_actualizadas !== 1)
                throw Error("No se pudo verificar el cambio. Vuelve a abrir la ficha.");
            if (vigente()) {
                const valores = { adultos:data.adultos ?? 0, ninos:data.ninos ?? 0, mascotas:data.mascotas,
                    huespedes_total:data.huespedes_total };
                actualizarCache(ficha, valores);
                window.haikuMostrarOcupacionFichaV2(modal, { ...valores, id:estadiaId, tipo_estadia:ficha.tipo });
            }
            try { cargarCabanasDia?.(fechaSeleccionada); } catch {}
            try { actualizarResumenDia?.(fechaSeleccionada); } catch {}
            try { generarResumenOperativo?.(fechaSeleccionada); } catch {}
            Promise.resolve().then(() => window.haikuSincronizarReservasSupabase?.()).catch(() => {});
        } catch (error) {
            window.HAIKU_DIALOGOS.aviso(error?.message || "No fue posible guardar la ocupación.");
        } finally {
            guardando = false;
            actualizarDisponibilidad();
        }
    }

    document.addEventListener("click", evento => {
        const boton = evento.target.closest?.("[data-haiku-ocupacion-rapida]");
        if (!boton) return;
        evento.preventDefault();
        evento.stopPropagation();
        editarOcupacion();
    });

    function instalar() {
        prepararBoton();
        const modal = document.getElementById("ficha-reserva-modal");
        if (modal && modal.dataset.haikuOcupacionRapidaObservada !== "1") {
            modal.dataset.haikuOcupacionRapidaObservada = "1";
            new MutationObserver(() => {
                prepararBoton();
                actualizarDisponibilidad();
            }).observe(modal, {
                attributes: true,
                attributeFilter: ["hidden", "data-reserva-id", "data-estadia-id", "data-reserva-cancelada", "data-reserva-no-show"]
            });
        }
    }

    const estilo = document.createElement("style");
    estilo.textContent = `
        @media (min-width:601px) {
            html body .hk-dialogo-campos.varios:has(input[name="huespedes_total"]) {
                grid-template-columns:repeat(2,minmax(0,1fr));
            }
        }
        .haiku-ficha-ocupacion-rapida[hidden] {display:none}
        .haiku-ficha-ocupacion-rapida {
            width:18px;height:18px;flex:0 0 18px;
            display:inline-flex;align-items:center;justify-content:center;
            border:0;border-radius:50%;background:#edf5f0;color:#2f7653;
            font:inherit;font-size:10px;line-height:1;cursor:pointer;padding:0;
            transition:background .14s ease,color .14s ease,transform .14s ease;
        }
        .haiku-ficha-ocupacion-rapida:hover { background:#dcebe1;color:#184f34; }
        .haiku-ficha-ocupacion-rapida:active { transform:scale(.94); }
        .haiku-ficha-ocupacion-rapida:disabled { opacity:.5;cursor:wait; }
    `;
    document.head.appendChild(estilo);

    window.addEventListener("haiku:auth-ready", () => setTimeout(instalar, 120));
    window.addEventListener("load", () => setTimeout(instalar, 180));
    setTimeout(instalar, 240);

    window.HAIKU_FICHA_OCUPACION_RAPIDA_V1 = Object.freeze({
        instalar,
        editar: editarOcupacion
    });

    console.info("HAIKU · Ocupación rápida Supabase V1 preparada.");
})();
