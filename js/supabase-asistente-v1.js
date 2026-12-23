// ========================================
// HAIKU · ASISTENTE FLOTANTE V11
// Texto + capturas -> Edge Function -> vista previa estructurada.
// Reserva y abonos requieren confirmación humana y reutilizan RPC oficiales.
// Los lotes de 2 a 11 reservas se crean de forma atómica.
// ========================================
(() => {
    "use strict";

    if (document.querySelector(".haiku-asistente-root")) return;

    const cliente = window.haikuSupabase;
    if (!cliente) return;

    const MAX_ADJUNTOS = 6;
    const MAX_ARCHIVO_BYTES = 5 * 1024 * 1024;
    const MAX_TOTAL_BYTES = 12 * 1024 * 1024;
    const MIME_XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    const ACEPTAR_IMAGENES = "image/png,image/jpeg,image/webp";
    const ACEPTAR_INFORMES = "application/pdf,.pdf," + MIME_XLSX + ",.xlsx";

    const GRUPOS_GUIA = new Map([
        ["ingresos-manager", "manager"],
        ["proceso-reservas", "reservas"],
        ["recibir-pago", "pagos"],
        ["guia-sii", "sii"],
        ["guia-exportacion", "exportacion"]
    ]);

    const adjuntos = [];
    let selectorInformes = false;
    let modoInformes = false;
    let procesando = false;
    let guardandoReserva = false;
    let ultimaPreview = null;
    let cargaGuias = null, guiaSolicitada = null, estadoGuias = null;
    const recorteEnUrl = new URLSearchParams(location.search).get('captura-manager');
    let capturaPendiente = /^[a-z-]{1,40}$/.test(recorteEnUrl || '') ? recorteEnUrl : null;
    const urlGuias = new URL('haiku-guias-operativas-v1.js', document.currentScript?.src || new URL('js/supabase-asistente-v1.js', location.href));
    const versionGuias = new URL(document.currentScript?.src || location.href).searchParams.get('v');
    if (versionGuias) urlGuias.searchParams.set('v', versionGuias);

    const root = document.createElement("div");
    root.className = "haiku-asistente-root";
    root.hidden = true;
    root.innerHTML = `
        <div class="haiku-asistente-overlay" id="haiku-asistente-overlay" hidden></div>
        <section class="haiku-asistente-panel" id="haiku-asistente-panel" role="dialog" aria-modal="false" aria-labelledby="haiku-asistente-titulo" hidden>
            <header class="haiku-asistente-cabecera">
                <span class="haiku-asistente-marca" aria-hidden="true"><img src="assets/haku-cordillera-inverso.svg" width="29" height="29" alt=""></span>
                <div class="haiku-asistente-titulo">
                    <strong id="haiku-asistente-titulo">Haku</strong>
                    <span>Asistente operativo</span>
                </div>
                <div class="haiku-asistente-cabecera-acciones">
                    <button type="button" class="haiku-asistente-cerrar" id="haiku-asistente-cerrar" aria-label="Cerrar Haku">×</button>
                </div>
            </header>

            <div class="haiku-asistente-conversacion">
                <div class="haiku-asistente-bienvenida" id="haiku-asistente-bienvenida">
                    <strong>¿En qué te ayudo durante el turno?</strong>
                    <p>Consulta reservas y tareas, comparte una captura o adjunta un documento de apoyo.</p>
                    <div class="haiku-asistente-bienvenida-acciones" aria-label="Empezar con Haku">
                        <button type="button" data-haiku-accion-rapida="revisar-captura">Revisar captura</button>
                        <button type="button" data-haiku-accion-rapida="preparar-reserva">Preparar reserva</button>
                        <button type="button" data-haiku-accion-rapida="tareas-hoy">Tareas de hoy</button>
                    </div>
                </div>
                <div class="haiku-asistente-mensajes" id="haiku-asistente-mensajes" role="log" aria-label="Conversación con Haku" aria-live="polite" aria-relevant="additions text"></div>
            </div>

            <div class="haiku-asistente-pie">
                <details class="haiku-asistente-rapidas" id="haiku-asistente-rapidas">
                    <summary>Acciones rápidas<span class="haiku-asistente-rapidas-flecha" aria-hidden="true">⌄</span></summary>
                    <div class="haiku-asistente-rapidas-lista" aria-label="Acciones rápidas de Haku">
                        <button type="button" data-haiku-accion-rapida="ayuda">Ayuda</button>
                        <button type="button" data-haiku-accion-rapida="revisar-captura">Revisar captura</button>
                        <button type="button" data-haiku-accion-rapida="preparar-reserva">Preparar reserva</button>
                        <button type="button" data-haiku-accion-rapida="consultar-documento">Cloudbeds · Tarifas</button>
                        <button type="button" data-haiku-accion-rapida="informes-cloudbeds">Informes Cloudbeds</button>
                        <div class="haiku-asistente-rama-guia">
                            <button type="button" id="haiku-asistente-guia" aria-expanded="false" aria-controls="haiku-asistente-guias">Guía</button>
                            <div id="haiku-asistente-guias" class="haiku-asistente-guias" hidden>
                                <button type="button" data-haiku-accion-rapida="ingresos-manager">Ingresos Manager</button>
                                <button type="button" data-haiku-accion-rapida="proceso-reservas">Generar reserva</button>
                                <button type="button" data-haiku-accion-rapida="recibir-pago">Recibir pago</button>
                                <button type="button" data-haiku-accion-rapida="guia-sii">SII · Nota de crédito y factura</button>
                                <button type="button" data-haiku-accion-rapida="guia-exportacion">SII · Factura de exportación</button>
                            </div>
                        </div>
                        <button type="button" data-haiku-accion-rapida="tareas-hoy">Tareas de hoy</button>
                        <button type="button" data-haiku-accion-rapida="actualizacion">Información de actualización</button>
                        <button type="button" data-haiku-accion-rapida="libro">Comparar Libro mes actual con Proyecto H</button>
                        <button type="button" data-haiku-accion-rapida="libro-siguiente">Comparar Libro mes siguiente con Proyecto H</button>
                        <button type="button" data-haiku-accion-rapida="titulares">Titulares y cabañas del mes</button>
                        <button type="button" data-haiku-accion-rapida="pagos">Comparar pagos del mes actual</button>
                        <button type="button" data-haiku-accion-rapida="cancelaciones">Comparar cancelaciones del mes actual</button>
                        <button type="button" data-haiku-accion-rapida="servicios">Comparar servicios mes actual con Proyecto H</button>
                        <button type="button" data-haiku-accion-rapida="servicios-siguiente">Comparar servicios mes siguiente con Proyecto H</button>
                    </div>
                </details>
                <div class="haiku-asistente-compositor">
                <div class="haiku-asistente-adjuntos" id="haiku-asistente-adjuntos"></div>
                <textarea
                    class="haiku-asistente-texto"
                    id="haiku-asistente-texto"
                    placeholder="Escribe una consulta o instrucción…"
                    aria-label="Mensaje para el asistente"
                    enterkeyhint="send"
                ></textarea>

                <div class="haiku-asistente-acciones">
                    <button type="button" class="haiku-asistente-adjuntar" id="haiku-asistente-adjuntar">Adjuntar</button>
                    <span class="haiku-asistente-pista">Puedes pegar una captura aquí.</span>
                    <button type="button" class="haiku-asistente-enviar" id="haiku-asistente-enviar">Enviar</button>
                </div>

                <input id="haiku-asistente-archivos" type="file" accept="${ACEPTAR_IMAGENES},${ACEPTAR_INFORMES}" multiple hidden>
                </div>
            </div>
        </section>

        <button type="button" class="haiku-asistente-boton" id="haiku-asistente-boton" aria-label="Abrir Haku" aria-haspopup="dialog" aria-expanded="false"><img src="assets/haku-cordillera-inverso.svg" width="30" height="30" alt=""></button>
    `;
    document.body.appendChild(root);

    const panel = root.querySelector("#haiku-asistente-panel");
    const overlay = root.querySelector("#haiku-asistente-overlay");
    const boton = root.querySelector("#haiku-asistente-boton");
    const accesoChat = document.getElementById("haiku-acceso-chat");
    const cerrar = root.querySelector("#haiku-asistente-cerrar");
    const mensajes = root.querySelector("#haiku-asistente-mensajes");
    const campo = root.querySelector("#haiku-asistente-texto");
    const adjuntar = root.querySelector("#haiku-asistente-adjuntar");
    const pistaAdjuntos = root.querySelector(".haiku-asistente-pista");
    const archivosInput = root.querySelector("#haiku-asistente-archivos");
    const adjuntosWrap = root.querySelector("#haiku-asistente-adjuntos");
    const enviar = root.querySelector("#haiku-asistente-enviar");
    const rapidas = root.querySelector("#haiku-asistente-rapidas");
    const botonGuia = root.querySelector("#haiku-asistente-guia");
    const opcionesGuia = root.querySelector("#haiku-asistente-guias");
    const botonesRapidos = [...root.querySelectorAll("[data-haiku-accion-rapida]")];
    let focoAnterior = null;

    function notificarEstadoPanel() {
        window.dispatchEvent(new CustomEvent("haiku:panel-estado", {
            detail: { abierto: !panel.hidden }
        }));
    }

    function puedeCerrarConEscape() {
        const coordinador = window.HAIKU_PANELES_V1;
        if (typeof coordinador?.puedeCerrarHakuConEscape === "function") {
            return coordinador.puedeCerrarHakuConEscape();
        }

        const ficha = document.getElementById("ficha-reserva-modal");
        if (ficha && !ficha.hidden) return false;

        return ![...document.querySelectorAll('[role="dialog"][aria-modal="true"]')]
            .some(dialogo => dialogo !== panel
                && !dialogo.hidden
                && dialogo.getAttribute("aria-hidden") !== "true"
                && dialogo.getClientRects().length > 0);
    }

    function estaAutenticado() {
        return Boolean(window.haikuSesion?.auth || window.haikuSesion?.usuario);
    }

    function mostrarSiCorresponde() {
        const autenticado = estaAutenticado();
        if (!autenticado) cerrarPanel();
        root.hidden = !autenticado;
        if (accesoChat) accesoChat.hidden = !autenticado;
    }

    function abrirPanel(presentacion = "burbuja") {
        if (root.hidden) return;
        if (!panel.hidden) return;
        focoAnterior = document.activeElement;
        root.dataset.haikuPresentacion = presentacion;
        overlay.hidden = true;
        panel.hidden = false;
        boton.setAttribute("aria-expanded", "true");
        accesoChat?.setAttribute("aria-expanded", String(presentacion === "chat"));
        notificarEstadoPanel();
        requestAnimationFrame(() => { if (!panel.hidden) campo.focus(); });
    }

    function cerrarPanel() {
        if (panel.hidden) return;
        panel.hidden = true;
        overlay.hidden = true;
        boton.setAttribute("aria-expanded", "false");
        accesoChat?.setAttribute("aria-expanded", "false");
        notificarEstadoPanel();
        (focoAnterior?.isConnected ? focoAnterior : boton).focus?.();
        focoAnterior = null;
    }

    function alternarPanel() {
        panel.hidden ? abrirPanel() : cerrarPanel();
    }

    function scrollFinal() {
        requestAnimationFrame(() => {
            mensajes.scrollTop = mensajes.scrollHeight;
        });
    }

    function agregarMensaje(tipo, texto, claseExtra = "") {
        const div = document.createElement("div");
        div.className = `haiku-asistente-mensaje haiku-asistente-mensaje--${tipo}${claseExtra ? ` ${claseExtra}` : ""}`;
        div.textContent = texto;
        mensajes.appendChild(div);
        scrollFinal();
        return div;
    }

    function liberarAdjunto(adjunto) {
        if (adjunto.url) URL.revokeObjectURL(adjunto.url);
    }

    function formatoAdjunto(file) {
        if (file.type === "application/pdf" || /\.pdf$/i.test(file.name)) return "pdf";
        if (file.type === MIME_XLSX || /\.xlsx$/i.test(file.name)) return "xlsx";
        return /^image\/(png|jpeg|webp)$/i.test(file.type) ? "imagen" : null;
    }

    function usarInformes(texto) {
        const documentos = adjuntos.filter(a => a.formato !== "imagen");
        return modoInformes || documentos.length > 1 || documentos.some(a => a.formato === "xlsx") ||
            window.HAIKU_CLOUDBEDS_INFORMES_V1?.esSolicitud(texto) === true;
    }

    function renderizarAdjuntos() {
        adjuntosWrap.innerHTML = "";

        adjuntos.forEach((adjunto, indice) => {
            const item = document.createElement("div");
            item.className = "haiku-asistente-adjunto";

            const documento = adjunto.formato !== "imagen";
            const icono = document.createElement(documento ? "span" : "img");
            if (documento) {
                item.dataset.documento = adjunto.formato;
                icono.className = "haiku-asistente-adjunto-icono";
                icono.textContent = adjunto.formato.toUpperCase();
            } else {
                icono.src = adjunto.url;
                icono.alt = "";
            }
            const nombre = document.createElement("span");
            nombre.className = "haiku-asistente-adjunto-nombre";
            nombre.textContent = adjunto.file.name || `Imagen ${indice + 1}`;

            const quitar = document.createElement("button");
            quitar.type = "button";
            quitar.className = "haiku-asistente-quitar";
            quitar.textContent = "×";
            quitar.setAttribute("aria-label", `Quitar ${nombre.textContent}`);
            quitar.addEventListener("click", () => {
                if (procesando || guardandoReserva) return;
                const [eliminado] = adjuntos.splice(indice, 1);
                if (eliminado) liberarAdjunto(eliminado);
                if (!adjuntos.some(a => a.formato !== "imagen")) modoInformes = false;
                renderizarAdjuntos();
                actualizarEnviar();
            });

            item.append(icono, nombre, quitar);
            adjuntosWrap.appendChild(item);
        });
    }

    function limpiarAdjuntos() {
        adjuntos.forEach(liberarAdjunto);
        adjuntos.length = 0;
        modoInformes = false;
        archivosInput.value = "";
        renderizarAdjuntos();
    }

    function estaOcupado() {
        return procesando || guardandoReserva || window.HAIKU_LIBRO_CONSULTAS?.procesando?.() === true ||
            window.HAIKU_ASISTENTE_ACCIONES_V1?.procesando?.() === true ||
            window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1?.procesando?.() === true ||
            window.HAIKU_LIBRO_SERVICIOS_SCOPE_V2?.procesando?.() === true;
    }

    function actualizarEnviar() {
        const ocupado = estaOcupado();
        const vacio = !campo.value.trim() && adjuntos.length === 0;
        enviar.disabled = ocupado || vacio;
        adjuntar.disabled = ocupado;
        campo.disabled = ocupado;
        botonesRapidos.forEach(botonRapido => {
            botonRapido.disabled = ocupado && !GRUPOS_GUIA.has(botonRapido.dataset.haikuAccionRapida);
        });
        const informes = usarInformes(campo.value);
        enviar.textContent = procesando ? "Analizando…" : informes ? "Comparar" : "Enviar";
        if (informes) enviar.setAttribute("aria-label", enviar.textContent);
        else enviar.removeAttribute("aria-label");
        pistaAdjuntos.textContent = informes ? "Informes Cloudbeds · PDF o XLSX" : "Puedes pegar una captura aquí.";
    }

    function periodoCalendarioChile(desplazamiento = 0, instante = new Date()) {
        const partes = new Intl.DateTimeFormat("es-CL", {
            timeZone: "America/Santiago",
            month: "numeric",
            year: "numeric"
        }).formatToParts(instante);
        const mesActual = Number(partes.find(parte => parte.type === "month")?.value);
        const anioActual = Number(partes.find(parte => parte.type === "year")?.value);
        const primero = new Date(Date.UTC(anioActual, mesActual - 1 + desplazamiento, 1));
        const anio = primero.getUTCFullYear();
        const mes = primero.getUTCMonth() + 1;
        const iso = dia => `${anio}-${String(mes).padStart(2, "0")}-${String(dia).padStart(2, "0")}`;
        const ultimoDia = new Date(Date.UTC(anio, mes, 0)).getUTCDate();
        const nombreMes = new Intl.DateTimeFormat("es-CL", { timeZone: "UTC", month: "long" })
            .format(primero).toLocaleLowerCase("es-CL");
        return { inicioPeriodo: iso(1), finPeriodo: iso(ultimoDia), anio, mes,
            etiqueta: `${nombreMes} ${anio}` };
    }

    function textoAccionRapida(accion) {
        if (accion === "tareas-hoy") return "Haku, resumen del día";
        if (accion === "actualizacion") return "Haku, informe de actualización";
        if (accion === "titulares") return "Libro: titulares y cabañas del mes actual";
        const asunto = { libro: "las reservas", servicios: "servicios", pagos: "pagos", cancelaciones: "cancelaciones" }[accion.replace(/-siguiente$/, "")];
        if (typeof asunto !== "string") return "";
        const periodo = periodoCalendarioChile(accion.endsWith("-siguiente") ? 1 : 0);
        const fechaVisible = iso => iso.split("-").reverse().join("-");
        const rango = `(del ${fechaVisible(periodo.inicioPeriodo)} al ${fechaVisible(periodo.finPeriodo)})`;
        return `Libro: compara ${asunto} de ${periodo.etiqueta} ${rango} con Proyecto H`;
    }

    function cargarGuias() {
        if (window.HAIKU_GUIAS_OPERATIVAS_V1) return Promise.resolve(window.HAIKU_GUIAS_OPERATIVAS_V1);
        if (cargaGuias) return cargaGuias;
        cargaGuias = new Promise((resolve, reject) => {
            const script = document.createElement('script');
            script.src = urlGuias.href;
            script.onload = () => window.HAIKU_GUIAS_OPERATIVAS_V1
                ? resolve(window.HAIKU_GUIAS_OPERATIVAS_V1) : fallo();
            const fallo = () => { script.remove(); cargaGuias = null; reject(new Error('No se cargaron las guías.')); };
            script.onerror = fallo;
            document.head.appendChild(script);
        });
        return cargaGuias;
    }

    function mostrarGuia(grupo) {
        rapidas.open = false;
        if (window.HAIKU_GUIAS_OPERATIVAS_V1) { window.HAIKU_GUIAS_OPERATIVAS_V1.mostrar(grupo); return; }
        guiaSolicitada = grupo;
        if (!estadoGuias) estadoGuias = agregarMensaje('asistente', 'Abriendo guía…');
        cargarGuias().then(api => {
            if (!guiaSolicitada) return;
            const elegida = guiaSolicitada; guiaSolicitada = null;
            estadoGuias?.remove(); estadoGuias = null;
            api.mostrar(elegida);
        }).catch(() => {
            guiaSolicitada = null;
            if (estadoGuias) estadoGuias.textContent = 'No pude abrir la guía. Pulsa la acción rápida para reintentar.';
            estadoGuias = null;
        });
    }

    function abrirCapturaCompartida() {
        const bloqueado = () => document.documentElement.classList.contains('haiku-privacidad-bloqueada');
        if (!capturaPendiente || !estaAutenticado() || bloqueado()) return;
        const id = capturaPendiente;
        capturaPendiente = null;
        abrirPanel();
        void cargarGuias().then(api => {
            if (!estaAutenticado() || bloqueado()) {
                capturaPendiente = id;
                return;
            }
            if (!panel.hidden && !api.abrirCapturaManager(id)) {
                agregarMensaje('asistente', 'Esta captura está disponible para los perfiles de Haku con acceso a huéspedes y pagos.');
            }
        }).catch(() => {
            if (!panel.hidden) agregarMensaje('asistente', 'No se pudo abrir la captura. Recarga la página para reintentar.');
        });
    }

    function restaurarGuias(contenedor) {
        if (!contenedor?.querySelector('.haku-guia-operativa')) return;
        void cargarGuias().then(api => api.restaurar(contenedor)).catch(() => {
            console.warn('Haku: abre la acción rápida para recuperar la guía.');
        });
    }

    function mostrarAyuda() {
        rapidas.open = false;
        const ayuda = window.HAIKU_AYUDA_V1;
        if (!ayuda) {
            agregarMensaje("asistente", "Ayuda todavía no está disponible. Recarga Proyecto H.");
            return;
        }
        ayuda.mostrar({mensajes, campo, ejecutar:ejecutarAccionRapida, enviarComando});
    }

    function elegirArchivos(aceptar, informes = false) {
        selectorInformes = informes;
        archivosInput.accept = aceptar;
        archivosInput.click();
    }

    function enviarComando(texto) {
        if (!texto || campo.disabled || estaOcupado()) return false;
        campo.value = texto;
        campo.dispatchEvent(new Event("input", { bubbles: true }));
        rapidas.open = false;
        // El clic de Enviar permite que cada módulo de Haku atienda su comando.
        enviar.click();
        return true;
    }

    function ejecutarAccionRapida(accion) {
        const grupoGuia = GRUPOS_GUIA.get(accion);
        if (grupoGuia) {
            mostrarGuia(grupoGuia);
            return;
        }
        if (estaOcupado()) return;
        if (accion === "ayuda") { mostrarAyuda(); return; }
        if (accion === "revisar-captura" || accion === "consultar-documento" || accion === "informes-cloudbeds") {
            rapidas.open = false;
            const informes = accion === "informes-cloudbeds";
            elegirArchivos(informes ? ACEPTAR_INFORMES : accion === "consultar-documento" ? "application/pdf" : ACEPTAR_IMAGENES, informes);
            return;
        }
        if (accion === "preparar-reserva") {
            campo.value = "Haku, prepara una nueva reserva con la información que te indicaré.";
            campo.dispatchEvent(new Event("input", { bubbles: true }));
            rapidas.open = false;
            campo.focus();
            return;
        }
        enviarComando(textoAccionRapida(accion));
    }

    function bytesAdjuntos() {
        return adjuntos.reduce((total, item) => total + Number(item.file?.size || 0), 0);
    }

    function incorporarArchivos(files, informes = false) {
        if (procesando || guardandoReserva) return;
        let omitidos = 0;

        [...files].forEach(file => {
            const formato = formatoAdjunto(file);
            if (adjuntos.length >= MAX_ADJUNTOS || !formato || informes && formato === "imagen") {
                omitidos++;
                return;
            }

            if (file.size > (formato === "imagen" ? MAX_ARCHIVO_BYTES : MAX_TOTAL_BYTES) || bytesAdjuntos() + file.size > MAX_TOTAL_BYTES) {
                omitidos++;
                return;
            }

            adjuntos.push({
                file,
                formato,
                url: formato === "imagen" ? URL.createObjectURL(file) : null
            });
            if (informes) modoInformes = true;
        });

        archivosInput.value = "";
        renderizarAdjuntos();
        actualizarEnviar();

        if (omitidos) {
            agregarMensaje(
                "asistente",
                `No adjunté ${omitidos} archivos. ${informes ? "Usa PDF o XLSX de Cloudbeds." : "Usa PNG, JPG o WEBP (5 MB por imagen), PDF o XLSX."} Hasta 6 archivos y 12 MB en total.`,
                "haiku-asistente-mensaje--error"
            );
        }
    }

    function imagenesDesdePortapapeles(evento) {
        const portapapeles = evento.clipboardData;
        if (!portapapeles) return [];

        const desdeItems = [...(portapapeles.items || [])]
            .filter(item =>
                item.kind === "file" &&
                /^image\/(png|jpeg|webp)$/i.test(item.type || "")
            )
            .map(item => item.getAsFile())
            .filter(Boolean);

        if (desdeItems.length) return desdeItems;

        return [...(portapapeles.files || [])]
            .filter(file => /^image\/(png|jpeg|webp)$/i.test(file.type || ""));
    }

    function archivoADataUrl(file) {
        return new Promise((resolve, reject) => {
            const lector = new FileReader();
            lector.onload = () => resolve(String(lector.result || ""));
            lector.onerror = () => reject(new Error(`No pude leer ${file.name || "una imagen"}.`));
            lector.readAsDataURL(file);
        });
    }

    function textoValor(valor) {
        if (valor === null || valor === undefined || valor === "") return "—";
        return String(valor);
    }

    function fechaVisible(valor) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(valor || ""))) return textoValor(valor);
        const [y, m, d] = String(valor).split("-");
        return `${d}-${m}-${y}`;
    }

    function moneda(valor, monedaCodigo = "CLP") {
        if (valor === null || valor === undefined || valor === "" || !Number.isFinite(Number(valor))) return "—";
        if (monedaCodigo === "CLP") {
            return `$${Math.round(Number(valor)).toLocaleString("es-CL")}`;
        }
        return `${Number(valor).toLocaleString("es-CL")} ${monedaCodigo || ""}`.trim();
    }

    function enteroOpcional(valor) {
        if (valor === null || valor === undefined || valor === "") return null;
        const numero = Number(valor);
        return Number.isInteger(numero) ? numero : NaN;
    }

    function tarifasDesdeReserva(r) {
        const total = enteroOpcional(r?.monto_total);
        const productos = enteroOpcional(r?.productos_adicionales);
        const ingreso = String(r?.fecha_llegada || "");
        const salida = String(r?.fecha_salida || "");

        if (!Number.isInteger(total) || total <= 0) return {};
        if (Number.isInteger(productos) && productos > 0) return {};
        if (!/^\d{4}-\d{2}-\d{2}$/.test(ingreso) || !/^\d{4}-\d{2}-\d{2}$/.test(salida)) return {};

        const inicioMs = Date.parse(`${ingreso}T00:00:00Z`);
        const salidaMs = Date.parse(`${salida}T00:00:00Z`);
        const noches = Math.round((salidaMs - inicioMs) / 86400000);
        if (!Number.isInteger(noches) || noches <= 0) return {};

        const base = Math.floor(total / noches);
        const resto = total - (base * noches);
        if (base <= 0) return {};

        const tarifas = {};
        for (let i = 0; i < noches; i++) {
            const fecha = new Date(inicioMs + (i * 86400000)).toISOString().slice(0, 10);
            tarifas[fecha] = base + (i < resto ? 1 : 0);
        }
        return tarifas;
    }

    function etiquetaTipo(tipo) {
        if (tipo === "full_day") return "Full Day";
        if (tipo === "alojamiento") return "Alojamiento";
        return "Por confirmar";
    }

    function normalizarClave(texto) {
        return String(texto || "")
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, " ")
            .trim();
    }

    function pagosDesdePreview(preview) {
        const lista = Array.isArray(preview?.pagos)
            ? preview.pagos.filter(item => item && item.detectado !== false)
            : [];
        if (lista.length) return lista;

        const legado = preview?.pago;
        return legado?.detectado === true ? [legado] : [];
    }

    function reservasMultiplesDesdePreview(preview) {
        if (!Array.isArray(preview?.reservas)) return [];
        return preview.reservas.filter(item => item?.reserva && typeof item.reserva === "object");
    }

    function webpayDesdePago(p) {
        if (!p || p.detectado === false) return null;

        const medioTexto = normalizarClave(p.medio);
        let medioRpc = null;
        let medioEtiqueta = null;

        if (medioTexto.includes("webpay") && medioTexto.includes("debito")) {
            medioRpc = "webpay_debito";
            medioEtiqueta = "WebPay Débito";
        } else if (medioTexto.includes("webpay") && medioTexto.includes("credito")) {
            medioRpc = "webpay_credito";
            medioEtiqueta = "WebPay Crédito";
        }

        if (!medioRpc) return null;

        const monto = Number(p.monto);
        const codaut = String(p.codaut || "").trim();
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || ""))
            ? String(p.fecha)
            : null;

        return {
            medioRpc,
            medioEtiqueta,
            monto,
            codaut,
            fecha,
            valido: Boolean(
                Number.isFinite(monto) &&
                monto > 0 &&
                codaut &&
                fecha
            )
        };
    }

    function transferenciaDesdePago(p) {
        if (!p || p.detectado === false) return null;

        const medioTexto = normalizarClave(p.medio);
        if (!medioTexto.includes("transferencia")) return null;

        const monto = Number(p.monto);
        const glosa = String(p.glosa || "").trim();
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || ""))
            ? String(p.fecha)
            : null;

        return {
            medioRpc: "transferencia",
            medioEtiqueta: "Transferencia bancaria",
            monto,
            glosa,
            fecha,
            valido: Boolean(
                Number.isFinite(monto) &&
                monto > 0 &&
                glosa &&
                fecha
            )
        };
    }

    function tarjetaDesdePago(p) {
        if (!p || p.detectado === false) return null;

        const medioTexto = normalizarClave(p.medio);
        if (medioTexto.includes("webpay") || !medioTexto.includes("tarjeta")) return null;

        const tieneDebito = medioTexto.includes("debito");
        const tieneCredito = medioTexto.includes("credito");
        if (tieneDebito && tieneCredito) return null;

        let medioRpc = null;
        let medioEtiqueta = null;
        if (tieneDebito) {
            medioRpc = "tarjeta_debito";
            medioEtiqueta = "Tarjeta Débito";
        } else if (tieneCredito) {
            medioRpc = "tarjeta_credito";
            medioEtiqueta = "Tarjeta Crédito";
        } else if (medioTexto === "tarjeta (sin especificar)" || medioTexto === "tarjeta_sin_especificar") {
            medioRpc = "tarjeta_sin_especificar";
            medioEtiqueta = "Tarjeta (sin especificar)";
        }

        if (!medioRpc) return null;

        const monto = Number(p.monto);
        const folio = String(p.folio || "").trim();
        const bovtar = String(p.bovtar || "").trim();
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || ""))
            ? String(p.fecha)
            : null;

        return {
            medioRpc,
            medioEtiqueta,
            monto,
            folio,
            bovtar,
            fecha,
            valido: Boolean(
                Number.isFinite(monto) &&
                monto > 0 &&
                folio &&
                bovtar &&
                fecha
            )
        };
    }

    function efectivoDesdePago(p) {
        if (!p || p.detectado === false) return null;

        const medioTexto = normalizarClave(p.medio);
        if (!medioTexto.includes("efectivo")) return null;

        const monto = Number(p.monto);
        const fecha = /^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || ""))
            ? String(p.fecha)
            : null;

        return {
            medioRpc: "efectivo",
            medioEtiqueta: "Efectivo",
            monto,
            fecha,
            valido: Boolean(
                Number.isFinite(monto) &&
                monto > 0 &&
                fecha
            )
        };
    }

    function agregarDato(contenedor, etiqueta, valor) {
        if (valor === null || valor === undefined || valor === "") return;
        const fila = document.createElement("div");
        fila.className = "haiku-asistente-preview-dato";
        const small = document.createElement("span");
        small.textContent = etiqueta;
        const strong = document.createElement("strong");
        strong.textContent = textoValor(valor);
        fila.append(small, strong);
        contenedor.appendChild(fila);
    }

    function agregarLista(contenedor, titulo, elementos, clase = "") {
        if (!Array.isArray(elementos) || elementos.length === 0) return;
        const bloque = document.createElement("div");
        bloque.className = `haiku-asistente-preview-lista${clase ? ` ${clase}` : ""}`;
        const encabezado = document.createElement("strong");
        encabezado.textContent = titulo;
        const ul = document.createElement("ul");
        elementos.forEach(texto => {
            const li = document.createElement("li");
            li.textContent = String(texto || "");
            ul.appendChild(li);
        });
        bloque.append(encabezado, ul);
        contenedor.appendChild(bloque);
    }

    function problemasFinancieros(r, pagos) {
        const problemas = [];
        const total = enteroOpcional(r?.monto_total);
        const pagado = enteroOpcional(r?.monto_pagado);
        const saldo = enteroOpcional(r?.saldo_pendiente);
        const adicionales = enteroOpcional(r?.productos_adicionales);

        if (Number.isNaN(total)) problemas.push("Monto Total de Cloudbeds inválido.");
        if (Number.isNaN(pagado)) problemas.push("Monto pagado de Cloudbeds inválido.");
        if (Number.isNaN(saldo)) problemas.push("Saldo pendiente de Cloudbeds inválido.");
        if (Number.isNaN(adicionales)) problemas.push("Productos adicionales de Cloudbeds inválidos.");

        if (Number.isInteger(total) && total <= 0) problemas.push("Monto Total de Cloudbeds debe ser mayor que cero.");
        if (Number.isInteger(adicionales) && adicionales > 0) {
            problemas.push("Cloudbeds incluye productos adicionales; revisar antes de usar el Monto Total como alojamiento.");
        }

        if (Number.isInteger(total) && Number.isInteger(pagado) && Number.isInteger(saldo) && total - pagado !== saldo) {
            problemas.push("Monto Total, Monto pagado y Saldo pendiente de Cloudbeds no cuadran entre sí.");
        }

        const sumaPagos = pagos.reduce((suma, pago) => {
            const monto = Number(pago?.monto);
            return suma + (Number.isFinite(monto) && monto > 0 ? Math.round(monto) : 0);
        }, 0);

        if (Number.isInteger(pagado) && sumaPagos !== pagado) {
            problemas.push(`Los abonos detectados suman ${moneda(sumaPagos, "CLP")}, pero Cloudbeds muestra Monto pagado ${moneda(pagado, "CLP")}.`);
        }

        if (Number.isInteger(total) && sumaPagos > total) {
            problemas.push("Los abonos detectados superan el Monto Total de Cloudbeds.");
        }

        return problemas;
    }

    function airbnbDesdePago(p) {
        if (!p || p.detectado === false) return null;
        const medio = normalizarClave(p.medio);
        if (medio !== "airbnb_prepaid_card" && !/^airbnb\s+prepaid\s+card$/.test(medio)) return null;
        const monto = Number(p.monto);
        const fechaTexto = String(p.fecha || "");
        const interpretada = /^\d{4}-\d{2}-\d{2}$/.test(fechaTexto) ? new Date(`${fechaTexto}T12:00:00Z`) : null;
        const fecha = interpretada && !Number.isNaN(interpretada.getTime()) && interpretada.toISOString().slice(0,10) === fechaTexto ? fechaTexto : null;
        return { medioRpc: "airbnb_prepaid_card", medioEtiqueta: "Airbnb Prepaid Card", monto, fecha,
            referencia: String(p.referencia_externa || p.glosa || "").trim() || null,
            valido: Number.isFinite(monto) && monto > 0 && !!fecha };
    }

    function problemasParaCrear(preview) {
        const r = preview?.reserva || {};
        const pagos = pagosDesdePreview(preview);
        const problemas = [];

        if (r.tipo_estadia !== "alojamiento") {
            problemas.push("Por ahora el botón sólo crea reservas de alojamiento.");
        }
        if (!r.titular_nombre) problemas.push("Falta titular.");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.fecha_llegada || ""))) problemas.push("Falta fecha de llegada válida.");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(r.fecha_salida || ""))) problemas.push("Falta fecha de salida válida.");
        if (!Number.isInteger(Number(r.cabana)) || Number(r.cabana) < 1) problemas.push("Falta cabaña válida.");
        if (!String(r.cloudbeds_id || "").trim()) problemas.push("Falta ID de reserva Cloudbeds.");
        if (preview?.confianza === "baja") problemas.push("La confianza de lectura es baja.");
        if (pagos.length > 10) problemas.push("Se admiten como máximo 10 abonos por reserva.");

        problemas.push(...problemasFinancieros(r, pagos));

        pagos.forEach((p, indice) => {
            const prefijo = pagos.length > 1 ? `Abono ${indice + 1}: ` : "";
            const webpay = webpayDesdePago(p);
            const transferencia = transferenciaDesdePago(p);
            const tarjeta = tarjetaDesdePago(p);
            const efectivo = efectivoDesdePago(p);
            const airbnb = airbnbDesdePago(p);

            if (!airbnb && !webpay && !transferencia && !tarjeta && !efectivo) {
                problemas.push(`${prefijo}medio de pago no admitido automáticamente.`);
            } else if (airbnb) {
                if (!Number.isFinite(Number(p.monto)) || Number(p.monto) <= 0) problemas.push(`${prefijo}falta monto Airbnb Prepaid Card válido.`);
                if (!airbnb.fecha) problemas.push(`${prefijo}falta fecha válida del pago Airbnb Prepaid Card.`);
            } else if (webpay) {
                if (!Number.isFinite(Number(p.monto)) || Number(p.monto) <= 0) problemas.push(`${prefijo}falta monto WebPay válido.`);
                if (!String(p.codaut || "").trim()) problemas.push(`${prefijo}falta COD.AUT del WebPay.`);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || ""))) problemas.push(`${prefijo}falta fecha válida del WebPay.`);
            } else if (transferencia) {
                if (!Number.isFinite(Number(p.monto)) || Number(p.monto) <= 0) problemas.push(`${prefijo}falta monto de transferencia válido.`);
                if (!String(p.glosa || "").trim()) problemas.push(`${prefijo}falta Glosa de la transferencia.`);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || ""))) problemas.push(`${prefijo}falta fecha válida de la transferencia.`);
            } else if (tarjeta) {
                if (!Number.isFinite(Number(p.monto)) || Number(p.monto) <= 0) problemas.push(`${prefijo}falta monto de tarjeta válido.`);
                if (!String(p.folio || "").trim()) problemas.push(`${prefijo}falta Folio de la tarjeta.`);
                if (!String(p.bovtar || "").trim()) problemas.push(`${prefijo}falta BOVTAR de la tarjeta.`);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || ""))) problemas.push(`${prefijo}falta fecha válida del pago con tarjeta.`);
            } else if (efectivo) {
                if (!Number.isFinite(Number(p.monto)) || Number(p.monto) <= 0) problemas.push(`${prefijo}falta monto en efectivo válido.`);
                if (!/^\d{4}-\d{2}-\d{2}$/.test(String(p.fecha || ""))) problemas.push(`${prefijo}falta fecha válida del pago en efectivo.`);
            }
        });

        return problemas;
    }

    function nombresAcompanantes(preview) {
        if (!Array.isArray(preview?.acompanantes)) return [];
        return preview.acompanantes
            .map(item => String(item?.nombre || "").trim())
            .filter(Boolean);
    }

    function pagoParaRpc(p) {
        const airbnb = airbnbDesdePago(p);
        if (airbnb?.valido) return { medio: airbnb.medioRpc, monto: Math.round(airbnb.monto),
            fecha_pago: new Date(`${airbnb.fecha}T12:00:00`).toISOString(), glosa: airbnb.referencia,
            referencia_externa: airbnb.referencia, codaut: null, folio: null, bovtar: null };
        const webpay = webpayDesdePago(p);
        if (webpay?.valido) {
            return {
                medio: webpay.medioRpc,
                monto: Math.round(webpay.monto),
                fecha_pago: new Date(`${webpay.fecha}T12:00:00`).toISOString(),
                codaut: webpay.codaut,
                glosa: null,
                folio: null,
                bovtar: null
            };
        }

        const transferencia = transferenciaDesdePago(p);
        if (transferencia?.valido) {
            return {
                medio: "transferencia",
                monto: Math.round(transferencia.monto),
                fecha_pago: new Date(`${transferencia.fecha}T12:00:00`).toISOString(),
                codaut: null,
                glosa: transferencia.glosa,
                folio: null,
                bovtar: null
            };
        }

        const tarjeta = tarjetaDesdePago(p);
        if (tarjeta?.valido) {
            return {
                medio: tarjeta.medioRpc,
                monto: Math.round(tarjeta.monto),
                fecha_pago: new Date(`${tarjeta.fecha}T12:00:00`).toISOString(),
                codaut: null,
                glosa: null,
                folio: tarjeta.folio,
                bovtar: tarjeta.bovtar
            };
        }

        const efectivo = efectivoDesdePago(p);
        if (efectivo?.valido) {
            return {
                medio: "efectivo",
                monto: Math.round(efectivo.monto),
                fecha_pago: new Date(`${efectivo.fecha}T12:00:00`).toISOString(),
                codaut: null,
                glosa: null,
                folio: null,
                bovtar: null
            };
        }

        return null;
    }

    function previewIndividualDesdeEntrada(entrada) {
        return {
            tipo_operacion: "crear_reserva",
            confianza: entrada?.confianza || "baja",
            reserva: entrada?.reserva || {},
            pagos: Array.isArray(entrada?.pagos) ? entrada.pagos : [],
            acompanantes: Array.isArray(entrada?.acompanantes) ? entrada.acompanantes : [],
            faltantes: Array.isArray(entrada?.faltantes) ? entrada.faltantes : [],
            advertencias: Array.isArray(entrada?.advertencias) ? entrada.advertencias : []
        };
    }

    function problemasParaCrearLote(preview) {
        const reservas = reservasMultiplesDesdePreview(preview);
        const problemas = [];

        if (reservas.length < 2 || reservas.length > 11) {
            problemas.push("El lote debe contener entre 2 y 11 reservas.");
            return problemas;
        }

        const ids = new Map();
        reservas.forEach((entrada, indice) => {
            const individual = previewIndividualDesdeEntrada(entrada);
            const nombre = individual?.reserva?.titular_nombre || `Reserva ${indice + 1}`;
            problemasParaCrear(individual).forEach(problema => {
                problemas.push(`Reserva ${indice + 1} (${nombre}): ${problema}`);
            });

            const id = String(individual?.reserva?.cloudbeds_id || "").trim();
            if (id) {
                if (ids.has(id)) {
                    problemas.push(`ID Cloudbeds repetido dentro del lote: ${id}.`);
                } else {
                    ids.set(id, indice);
                }
            }
        });

        for (let i = 0; i < reservas.length; i++) {
            const a = reservas[i]?.reserva || {};
            for (let j = i + 1; j < reservas.length; j++) {
                const b = reservas[j]?.reserva || {};
                if (Number(a.cabana) !== Number(b.cabana)) continue;
                if (!/^\d{4}-\d{2}-\d{2}$/.test(String(a.fecha_llegada || "")) ||
                    !/^\d{4}-\d{2}-\d{2}$/.test(String(a.fecha_salida || "")) ||
                    !/^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha_llegada || "")) ||
                    !/^\d{4}-\d{2}-\d{2}$/.test(String(b.fecha_salida || ""))) continue;

                if (a.fecha_llegada < b.fecha_salida && b.fecha_llegada < a.fecha_salida) {
                    problemas.push(`CAB ${a.cabana} aparece ocupada por dos reservas del mismo lote en fechas superpuestas.`);
                }
            }
        }

        return [...new Set(problemas)];
    }

    function payloadReservaLote(entrada) {
        const individual = previewIndividualDesdeEntrada(entrada);
        const r = individual.reserva;
        const pagos = pagosDesdePreview(individual);
        const pagosRpc = pagos.map(pagoParaRpc);
        if (pagosRpc.some(item => !item)) {
            throw new Error(`La reserva de ${r.titular_nombre || "titular por revisar"} contiene un pago no válido.`);
        }

        return {
            titular_nombre: r.titular_nombre,
            cabana_numero: Number(r.cabana),
            fecha_ingreso: r.fecha_llegada,
            fecha_salida: r.fecha_salida,
            adultos: Math.max(0, Number(r.adultos ?? 1)),
            ninos: Math.max(0, Number(r.ninos ?? 0)),
            mascotas: Math.max(0, Number(r.mascotas ?? 0)),
            correo_contacto: r.correo || null,
            telefono_contacto: r.telefono || null,
            observaciones: r.observaciones || null,
            tarifas: tarifasDesdeReserva(r),
            acompanantes: nombresAcompanantes(individual),
            cloudbeds_id: String(r.cloudbeds_id || "").trim(),
            pagos: pagosRpc
        };
    }

    async function crearLoteDesdePreview(preview) {
        if (!window.haikuTienePermiso?.("reservas.crear")) {
            throw new Error("Tu usuario no tiene permiso para crear reservas.");
        }

        const reservas = reservasMultiplesDesdePreview(preview);
        const problemas = problemasParaCrearLote(preview);
        if (problemas.length) {
            throw new Error(problemas.join(" "));
        }

        const totalPagos = reservas.reduce(
            (total, entrada) => total + (Array.isArray(entrada?.pagos) ? entrada.pagos.filter(p => p && p.detectado !== false).length : 0),
            0
        );

        if (totalPagos > 0) {
            if (!window.haikuTienePermiso?.("pagos.registrar")) {
                throw new Error("Tu usuario no tiene permiso para registrar pagos.");
            }
            if (!window.haikuTienePermiso?.("pagos.verificar")) {
                throw new Error("Tu usuario no tiene permiso para verificar pagos.");
            }
        }

        const payload = reservas.map(payloadReservaLote);
        const { data, error } = await cliente.rpc(
            "haiku_crear_lote_reservas_asistente",
            { p_reservas: payload }
        );

        if (error) {
            if (error?.code === "23505" || /cloudbeds_id|reservas_cloudbeds_id_uidx/i.test(error?.message || "")) {
                throw new Error("Al menos una de las reservas de Cloudbeds ya existe en Proyecto H. No se guardó ninguna reserva del lote.");
            }
            throw error;
        }

        return data;
    }

    async function crearReservaDesdePreview(preview) {
        if (!window.haikuTienePermiso?.("reservas.crear")) {
            throw new Error("Tu usuario no tiene permiso para crear reservas.");
        }

        const problemas = problemasParaCrear(preview);
        if (problemas.length) {
            throw new Error(problemas.join(" "));
        }

        const r = preview.reserva;
        const cabana = Number(r.cabana);
        const pagos = pagosDesdePreview(preview);
        const tarifas = tarifasDesdeReserva(r);

        const { data: disponibles, error: errorDisponibilidad } = await cliente.rpc(
            "haiku_cabanas_disponibles",
            {
                p_fecha_ingreso: r.fecha_llegada,
                p_fecha_salida: r.fecha_salida,
                p_tipo_estadia: "alojamiento"
            }
        );

        if (errorDisponibilidad) throw errorDisponibilidad;

        const disponible = (disponibles || []).some(
            item => Number(item.numero) === cabana
        );

        if (!disponible) {
            throw new Error(`CAB ${cabana} ya no está disponible para ese rango.`);
        }

        const pagoUnico = pagos[0] || null;
        const webpay = webpayDesdePago(pagoUnico);
        const transferencia = transferenciaDesdePago(pagoUnico);
        const tarjeta = tarjetaDesdePago(pagoUnico);
        const efectivo = efectivoDesdePago(pagoUnico);
        const usarRpcAbonos = pagos.length > 1 || tarjeta?.valido || efectivo?.valido || airbnbDesdePago(pagoUnico)?.valido;

        if (usarRpcAbonos) {
            if (!window.haikuTienePermiso?.("pagos.registrar")) {
                throw new Error("Tu usuario no tiene permiso para registrar pagos.");
            }
            if (!window.haikuTienePermiso?.("pagos.verificar")) {
                throw new Error("Tu usuario no tiene permiso para verificar pagos.");
            }

            const pagosRpc = pagos.map(pagoParaRpc);
            if (pagosRpc.some(item => !item)) {
                throw new Error("Uno de los abonos no tiene un formato automático válido.");
            }

            const { data, error } = await cliente.rpc(
                "haiku_crear_reserva_con_abonos",
                {
                    p_titular_nombre: r.titular_nombre,
                    p_cabana_numero: cabana,
                    p_fecha_ingreso: r.fecha_llegada,
                    p_fecha_salida: r.fecha_salida,
                    p_adultos: Math.max(0, Number(r.adultos ?? 1)),
                    p_ninos: Math.max(0, Number(r.ninos ?? 0)),
                    p_mascotas: Math.max(0, Number(r.mascotas ?? 0)),
                    p_correo_contacto: r.correo || null,
                    p_telefono_contacto: r.telefono || null,
                    p_observaciones: r.observaciones || null,
                    p_tarifas: tarifas,
                    p_acompanantes: nombresAcompanantes(preview),
                    p_cloudbeds_id: String(r.cloudbeds_id).trim(),
                    p_pagos: pagosRpc
                }
            );

            if (error) {
                if (error?.code === "23505" || /cloudbeds_id|reservas_cloudbeds_id_uidx/i.test(error?.message || "")) {
                    throw new Error("Esta reserva de Cloudbeds ya existe en Proyecto H.");
                }
                throw error;
            }

            return {
                ...data,
                pago_confirmado: true,
                cantidad_pagos: pagos.length,
                monto_pago: pagos.reduce((total, p) => total + Number(p?.monto || 0), 0)
            };
        }

        if (webpay?.valido) {
            if (!window.haikuTienePermiso?.("pagos.registrar")) {
                throw new Error("Tu usuario no tiene permiso para registrar pagos.");
            }
            if (!window.haikuTienePermiso?.("pagos.verificar")) {
                throw new Error("Tu usuario no tiene permiso para verificar pagos.");
            }

            const fechaPagoIso = new Date(`${webpay.fecha}T12:00:00`).toISOString();
            const { data, error } = await cliente.rpc(
                "haiku_crear_reserva_con_webpay",
                {
                    p_titular_nombre: r.titular_nombre,
                    p_cabana_numero: cabana,
                    p_fecha_ingreso: r.fecha_llegada,
                    p_fecha_salida: r.fecha_salida,
                    p_adultos: Math.max(0, Number(r.adultos ?? 1)),
                    p_ninos: Math.max(0, Number(r.ninos ?? 0)),
                    p_mascotas: Math.max(0, Number(r.mascotas ?? 0)),
                    p_correo_contacto: r.correo || null,
                    p_telefono_contacto: r.telefono || null,
                    p_observaciones: r.observaciones || null,
                    p_tarifas: tarifas,
                    p_acompanantes: nombresAcompanantes(preview),
                    p_cloudbeds_id: String(r.cloudbeds_id).trim(),
                    p_webpay_monto: Math.round(webpay.monto),
                    p_webpay_medio: webpay.medioRpc,
                    p_webpay_codaut: webpay.codaut,
                    p_webpay_fecha_pago: fechaPagoIso
                }
            );

            if (error) {
                if (error?.code === "23505" || /cloudbeds_id|reservas_cloudbeds_id_uidx/i.test(error?.message || "")) {
                    throw new Error("Esta reserva de Cloudbeds ya existe en Proyecto H.");
                }
                throw error;
            }

            return {
                ...data,
                pago_confirmado: true,
                cantidad_pagos: 1,
                medio_pago: webpay.medioEtiqueta,
                monto_pago: webpay.monto,
                codaut: webpay.codaut
            };
        }

        if (transferencia?.valido) {
            if (!window.haikuTienePermiso?.("pagos.registrar")) {
                throw new Error("Tu usuario no tiene permiso para registrar pagos.");
            }
            if (!window.haikuTienePermiso?.("pagos.verificar")) {
                throw new Error("Tu usuario no tiene permiso para verificar pagos.");
            }

            const fechaPagoIso = new Date(`${transferencia.fecha}T12:00:00`).toISOString();
            const { data, error } = await cliente.rpc(
                "haiku_crear_reserva_con_transferencia",
                {
                    p_titular_nombre: r.titular_nombre,
                    p_cabana_numero: cabana,
                    p_fecha_ingreso: r.fecha_llegada,
                    p_fecha_salida: r.fecha_salida,
                    p_adultos: Math.max(0, Number(r.adultos ?? 1)),
                    p_ninos: Math.max(0, Number(r.ninos ?? 0)),
                    p_mascotas: Math.max(0, Number(r.mascotas ?? 0)),
                    p_correo_contacto: r.correo || null,
                    p_telefono_contacto: r.telefono || null,
                    p_observaciones: r.observaciones || null,
                    p_tarifas: tarifas,
                    p_acompanantes: nombresAcompanantes(preview),
                    p_cloudbeds_id: String(r.cloudbeds_id).trim(),
                    p_transferencia_monto: Math.round(transferencia.monto),
                    p_transferencia_glosa: transferencia.glosa,
                    p_transferencia_fecha_pago: fechaPagoIso
                }
            );

            if (error) {
                if (error?.code === "23505" || /cloudbeds_id|reservas_cloudbeds_id_uidx/i.test(error?.message || "")) {
                    throw new Error("Esta reserva de Cloudbeds ya existe en Proyecto H.");
                }
                throw error;
            }

            return {
                ...data,
                pago_confirmado: true,
                cantidad_pagos: 1,
                medio_pago: transferencia.medioEtiqueta,
                monto_pago: transferencia.monto,
                glosa: transferencia.glosa
            };
        }

        const { data, error } = await cliente.rpc(
            "haiku_crear_reserva",
            {
                p_titular_nombre: r.titular_nombre,
                p_cabana_numero: cabana,
                p_fecha_ingreso: r.fecha_llegada,
                p_fecha_salida: r.fecha_salida,
                p_adultos: Math.max(0, Number(r.adultos ?? 1)),
                p_ninos: Math.max(0, Number(r.ninos ?? 0)),
                p_mascotas: Math.max(0, Number(r.mascotas ?? 0)),
                p_correo_contacto: r.correo || null,
                p_telefono_contacto: r.telefono || null,
                p_rut: null,
                p_observaciones: r.observaciones || null,
                p_tarifas: tarifas,
                p_acompanantes: nombresAcompanantes(preview),
                p_tipo_estadia: "alojamiento",
                p_cloudbeds_id: String(r.cloudbeds_id).trim()
            }
        );

        if (error) {
            if (error?.code === "23505" || /cloudbeds_id|reservas_cloudbeds_id_uidx/i.test(error?.message || "")) {
                throw new Error("Esta reserva de Cloudbeds ya existe en Proyecto H.");
            }
            throw error;
        }

        return data;
    }

    async function refrescarDespuesDeCrear() {
        window.HAIKU_LIBRO_MEMORIA_V1?.actualizar?.();
        try {
            if (typeof window.haikuSincronizarReservasSupabase === "function") {
                await window.haikuSincronizarReservasSupabase();
            }
        } catch (error) {
            console.warn("HAIKU · Asistente: reserva creada, pero falló sincronización visual:", error);
        }

        try { await window.HAIKU_OPERACION_RESUMEN_FIX_V1?.refrescar?.(); } catch {}
        try { if (typeof window.cargarAbonosPagos === "function") await window.cargarAbonosPagos(); } catch {}
        try { if (typeof window.cargarSaldosCheckin === "function") await window.cargarSaldosCheckin(); } catch {}
        try { if (typeof generarCalendario === "function") generarCalendario(); } catch {}
    }

    function renderizarPreviewMultiple(preview) {
        ultimaPreview = preview;
        const reservas = reservasMultiplesDesdePreview(preview);

        const lote = document.createElement("article");
        lote.className = "haiku-asistente-preview haku-propuesta-compacta";

        const cabecera = document.createElement("div");
        cabecera.className = "haiku-asistente-preview-cabecera";
        const titulo = document.createElement("div");
        const marca = document.createElement("span");
        marca.textContent = "Vista previa del lote";
        const nombre = document.createElement("strong");
        nombre.textContent = `${reservas.length} reservas detectadas`;
        titulo.append(marca, nombre);

        const confianza = document.createElement("span");
        confianza.className = `haiku-asistente-confianza haiku-asistente-confianza--${preview?.confianza || "baja"}`;
        confianza.textContent = `Confianza ${preview?.confianza || "baja"}`;
        cabecera.append(titulo, confianza);
        lote.appendChild(cabecera);

        if (preview?.resumen) {
            const resumen = document.createElement("p");
            resumen.className = "haiku-asistente-preview-resumen";
            resumen.textContent = preview.resumen;
            lote.appendChild(resumen);
        }

        reservas.forEach((entrada, indice) => {
            const r = entrada?.reserva || {};
            const bloque = document.createElement("section");
            bloque.className = "haiku-asistente-preview-observacion";

            const encabezado = document.createElement("span");
            encabezado.textContent = `RESERVA ${indice + 1} DE ${reservas.length}`;
            const nombreReserva = document.createElement("p");
            nombreReserva.textContent = `${r.titular_nombre || "Titular por revisar"}${r.cabana ? ` · CAB ${r.cabana}` : ""}`;
            bloque.append(encabezado, nombreReserva);

            if (entrada?.resumen) {
                const resumenReserva = document.createElement("p");
                resumenReserva.textContent = entrada.resumen;
                bloque.appendChild(resumenReserva);
            }

            const datos = document.createElement("div");
            datos.className = "haiku-asistente-preview-grid";
            agregarDato(datos, "Tipo", etiquetaTipo(r.tipo_estadia));
            agregarDato(datos, "Llegada", fechaVisible(r.fecha_llegada));
            agregarDato(datos, "Salida", fechaVisible(r.fecha_salida));
            agregarDato(datos, "Cabaña", r.cabana ? `CAB ${r.cabana}` : null);
            agregarDato(datos, "Adultos", r.adultos);
            agregarDato(datos, "Noches", r.noches);
            agregarDato(datos, "ID Cloudbeds", r.cloudbeds_id);
            agregarDato(datos, "Correo", r.correo);
            agregarDato(datos, "Teléfono", r.telefono);
            agregarDato(datos, "Fuente", r.fuente);
            agregarDato(datos, "Total Cloudbeds", r.monto_total === null || r.monto_total === undefined ? null : moneda(r.monto_total, "CLP"));
            agregarDato(datos, "Pagado Cloudbeds", r.monto_pagado === null || r.monto_pagado === undefined ? null : moneda(r.monto_pagado, "CLP"));
            agregarDato(datos, "Saldo Cloudbeds", r.saldo_pendiente === null || r.saldo_pendiente === undefined ? null : moneda(r.saldo_pendiente, "CLP"));
            bloque.appendChild(datos);

            const pagos = Array.isArray(entrada?.pagos)
                ? entrada.pagos.filter(item => item && item.detectado !== false)
                : [];
            pagos.forEach((p, pagoIndice) => {
                const pago = document.createElement("div");
                pago.className = "haiku-asistente-preview-pago";
                const tituloPago = document.createElement("strong");
                tituloPago.textContent = pagos.length > 1
                    ? `Pago ${pagoIndice + 1} de ${pagos.length}`
                    : "Pago detectado";
                const grid = document.createElement("div");
                grid.className = "haiku-asistente-preview-grid";
                agregarDato(grid, "Monto", moneda(p.monto, p.moneda));
                agregarDato(grid, "Medio", p.medio === "airbnb_prepaid_card" ? "Airbnb Prepaid Card" : p.medio);
                agregarDato(grid, "Fecha", fechaVisible(p.fecha));
                agregarDato(grid, "Glosa", p.glosa);
                agregarDato(grid, "CodAut", p.codaut);
                agregarDato(grid, "Folio", p.folio);
                agregarDato(grid, "BOVTAR", p.bovtar);
                pago.append(tituloPago, grid);
                bloque.appendChild(pago);
            });

            if (Array.isArray(entrada?.acompanantes) && entrada.acompanantes.length) {
                const nombres = entrada.acompanantes.map(item => {
                    const n = item?.nombre || "Acompañante sin nombre";
                    return item?.documento ? `${n} · ${item.documento}` : n;
                });
                agregarLista(bloque, "Acompañantes", nombres);
            }

            agregarLista(bloque, "Datos faltantes", entrada?.faltantes, "haiku-asistente-preview-lista--faltantes");
            agregarLista(bloque, "Revisar", entrada?.advertencias, "haiku-asistente-preview-lista--alerta");
            lote.appendChild(bloque);
        });

        const totalPagos = reservas.reduce(
            (total, entrada) => total + (Array.isArray(entrada?.pagos) ? entrada.pagos.filter(p => p && p.detectado !== false).length : 0),
            0
        );
        const problemas = problemasParaCrearLote(preview);
        const tienePermisoReserva = window.haikuTienePermiso?.("reservas.crear") === true;
        const tienePermisoPago = totalPagos === 0 || (
            window.haikuTienePermiso?.("pagos.registrar") === true &&
            window.haikuTienePermiso?.("pagos.verificar") === true
        );
        const puedeCrear = problemas.length === 0 && tienePermisoReserva && tienePermisoPago;

        agregarLista(lote, "Requisitos para guardar", [
            ...problemas,
            ...(!tienePermisoReserva ? ["Tu cuenta necesita permiso para crear reservas."] : []),
            ...(!tienePermisoPago ? ["Tu cuenta necesita permisos para registrar y verificar abonos."] : [])
        ], "haiku-asistente-preview-lista--alerta");

        const pie = document.createElement("div");
        pie.className = "haiku-asistente-preview-pie";
        const estado = document.createElement("span");
        estado.textContent = "🔒 Nada guardado todavía. El lote se guardará completo o no se guardará nada.";
        const botonCrear = document.createElement("button");
        botonCrear.type = "button";
        botonCrear.disabled = !puedeCrear;
        botonCrear.textContent = puedeCrear
            ? `Confirmar ${reservas.length} reservas${totalPagos ? ` + ${totalPagos} ${totalPagos === 1 ? "abono" : "abonos"}` : ""}`
            : "Crear lote · revisar datos";

        if (problemas.length) botonCrear.title = problemas.join(" ");
        if (!tienePermisoReserva) botonCrear.title = "Tu usuario no tiene permiso para crear reservas.";
        if (totalPagos > 0 && !tienePermisoPago) botonCrear.title = "Tu usuario no tiene permisos para registrar y verificar los pagos del lote.";

        botonCrear.addEventListener("click", async () => {
            if (guardandoReserva || botonCrear.disabled) return;

            const confirmacion = `¿Confirmas crear ${reservas.length} reservas${totalPagos ? ` y registrar ${totalPagos} ${totalPagos === 1 ? "abono" : "abonos"}` : ""}?`;
            if (!(await window.HAIKU_DIALOGOS.confirmar(confirmacion, {"accion":"Crear reservas","contexto":"Haku · Reservas","peligro":false}))) return;

            const textoOriginal = botonCrear.textContent;
            guardandoReserva = true;
            actualizarEnviar();
            botonCrear.disabled = true;
            botonCrear.textContent = `Creando ${reservas.length} reservas…`;
            estado.textContent = "Validando y guardando el lote completo…";

            try {
                const resultado = await crearLoteDesdePreview(preview);
                await refrescarDespuesDeCrear();

                const cantidadReservas = Number(resultado?.cantidad_reservas || reservas.length);
                const cantidadPagos = Number(resultado?.cantidad_pagos || totalPagos);
                marca.textContent = "LOTE CREADO";
                estado.textContent = `✅ ${cantidadReservas} reservas${cantidadPagos ? ` y ${cantidadPagos} ${cantidadPagos === 1 ? "abono" : "abonos"}` : ""} guardados correctamente.`;
                botonCrear.textContent = `${cantidadReservas} reservas creadas`;
                botonCrear.disabled = true;
                lote.dataset.haikuLoteCreado = "1";

                agregarMensaje(
                    "asistente",
                    `Lote creado correctamente: ${cantidadReservas} reservas${cantidadPagos ? ` y ${cantidadPagos} ${cantidadPagos === 1 ? "abono" : "abonos"}` : ""}.`
                );
            } catch (error) {
                console.error("HAIKU · Asistente no pudo crear lote:", error);
                estado.textContent = `⚠️ No se guardó ninguna reserva del lote: ${error?.message || "error desconocido"}`;
                botonCrear.textContent = textoOriginal;
                botonCrear.disabled = !puedeCrear;
            } finally {
                guardandoReserva = false;
                actualizarEnviar();
                scrollFinal();
            }
        });

        pie.append(estado, botonCrear);
        lote.appendChild(pie);

        mensajes.appendChild(lote);
        scrollFinal();
        return lote;
    }

    function renderizarPreview(preview) {
        const reservasMultiples = reservasMultiplesDesdePreview(preview);
        if (reservasMultiples.length > 1) {
            return renderizarPreviewMultiple(preview);
        }

        ultimaPreview = preview;

        const card = document.createElement("article");
        card.className = "haiku-asistente-preview haku-propuesta-compacta";

        const cabecera = document.createElement("div");
        cabecera.className = "haiku-asistente-preview-cabecera";
        const titulo = document.createElement("div");
        const marca = document.createElement("span");
        marca.textContent = "Vista previa de reserva";
        const nombre = document.createElement("strong");
        nombre.textContent = preview?.reserva?.titular_nombre || "Reserva por revisar";
        titulo.append(marca, nombre);

        const confianza = document.createElement("span");
        confianza.className = `haiku-asistente-confianza haiku-asistente-confianza--${preview?.confianza || "baja"}`;
        confianza.textContent = `Confianza ${preview?.confianza || "baja"}`;
        cabecera.append(titulo, confianza);
        card.appendChild(cabecera);

        if (preview?.resumen) {
            const resumen = document.createElement("p");
            resumen.className = "haiku-asistente-preview-resumen";
            resumen.textContent = preview.resumen;
            card.appendChild(resumen);
        }

        const datos = document.createElement("div");
        datos.className = "haiku-asistente-preview-grid";
        const r = preview?.reserva || {};
        agregarDato(datos, "Tipo", etiquetaTipo(r.tipo_estadia));
        agregarDato(datos, "Llegada / fecha", fechaVisible(r.fecha_llegada));
        agregarDato(datos, "Salida", fechaVisible(r.fecha_salida));
        agregarDato(datos, "Cabaña", r.cabana ? `CAB ${r.cabana}` : null);
        agregarDato(datos, "Adultos", r.adultos);
        agregarDato(datos, "Niños", r.ninos);
        agregarDato(datos, "Mascotas", r.mascotas);
        agregarDato(datos, "Noches", r.noches);
        agregarDato(datos, "Documento", r.documento);
        agregarDato(datos, "ID Cloudbeds", r.cloudbeds_id);
        agregarDato(datos, "Nacionalidad", r.nacionalidad);
        agregarDato(datos, "Correo", r.correo);
        agregarDato(datos, "Teléfono", r.telefono);
        agregarDato(datos, "Fuente", r.fuente);
        agregarDato(datos, "Tarifa", r.plan_tarifa);
        agregarDato(datos, "Total Cloudbeds", r.monto_total === null || r.monto_total === undefined ? null : moneda(r.monto_total, "CLP"));
        agregarDato(datos, "Pagado Cloudbeds", r.monto_pagado === null || r.monto_pagado === undefined ? null : moneda(r.monto_pagado, "CLP"));
        agregarDato(datos, "Saldo Cloudbeds", r.saldo_pendiente === null || r.saldo_pendiente === undefined ? null : moneda(r.saldo_pendiente, "CLP"));
        card.appendChild(datos);

        if (r.observaciones) {
            const obs = document.createElement("div");
            obs.className = "haiku-asistente-preview-observacion";
            const label = document.createElement("span");
            label.textContent = "Observaciones detectadas";
            const texto = document.createElement("p");
            texto.textContent = r.observaciones;
            obs.append(label, texto);
            card.appendChild(obs);
        }

        const pagos = pagosDesdePreview(preview);
        pagos.forEach((p, indice) => {
            const pago = document.createElement("div");
            pago.className = "haiku-asistente-preview-pago";
            const encabezado = document.createElement("strong");
            encabezado.textContent = pagos.length > 1
                ? `Pago ${indice + 1} de ${pagos.length}`
                : "Pago detectado";
            const grid = document.createElement("div");
            grid.className = "haiku-asistente-preview-grid";
            agregarDato(grid, "Monto", moneda(p.monto, p.moneda));
            agregarDato(grid, "Medio", p.medio === "airbnb_prepaid_card" ? "Airbnb Prepaid Card" : p.medio);
            agregarDato(grid, "Fecha", fechaVisible(p.fecha));
            agregarDato(grid, "Glosa", p.glosa);
            agregarDato(grid, "CodAut", p.codaut);
            agregarDato(grid, "Folio", p.folio);
            agregarDato(grid, "BOVTAR", p.bovtar);
            pago.append(encabezado, grid);
            card.appendChild(pago);
        });

        if (Array.isArray(preview?.acompanantes) && preview.acompanantes.length) {
            const nombres = preview.acompanantes.map(item => {
                const n = item?.nombre || "Acompañante sin nombre";
                return item?.documento ? `${n} · ${item.documento}` : n;
            });
            agregarLista(card, "Acompañantes detectados", nombres);
        }

        agregarLista(card, "Datos faltantes", preview?.faltantes, "haiku-asistente-preview-lista--faltantes");
        agregarLista(card, "Revisar antes de continuar", preview?.advertencias, "haiku-asistente-preview-lista--alerta");

        const pie = document.createElement("div");
        pie.className = "haiku-asistente-preview-pie";
        const estado = document.createElement("span");
        estado.textContent = "🔒 Nada guardado todavía.";
        const botonCrear = document.createElement("button");
        botonCrear.type = "button";

        const problemas = problemasParaCrear(preview);
        const cantidadPagos = pagos.length;
        const pagosValidos = pagos.every(p =>
            webpayDesdePago(p)?.valido ||
            transferenciaDesdePago(p)?.valido ||
            tarjetaDesdePago(p)?.valido ||
            efectivoDesdePago(p)?.valido
        );
        const pagoValido = cantidadPagos > 0 && pagosValidos;
        const requierePago = cantidadPagos > 0;
        const tienePermisoReserva = window.haikuTienePermiso?.("reservas.crear") === true;
        const tienePermisoPago = !requierePago || (
            window.haikuTienePermiso?.("pagos.registrar") === true &&
            window.haikuTienePermiso?.("pagos.verificar") === true
        );
        const puedeCrear = problemas.length === 0 && tienePermisoReserva && tienePermisoPago;

        botonCrear.disabled = !puedeCrear;
        botonCrear.textContent = puedeCrear
            ? pagoValido
                ? `Confirmar reserva + ${cantidadPagos} ${cantidadPagos === 1 ? "abono" : "abonos"}`
                : "Confirmar y crear"
            : r.tipo_estadia === "full_day"
                ? "Vista previa de Full Day"
                : "Crear reserva · revisar datos";

        if (problemas.length) botonCrear.title = problemas.join(" ");
        if (!tienePermisoReserva) botonCrear.title = "Tu usuario no tiene permiso para crear reservas.";
        if (requierePago && !tienePermisoPago) botonCrear.title = "Tu usuario no tiene permisos para registrar y verificar este pago.";

        botonCrear.addEventListener("click", async () => {
            if (guardandoReserva || botonCrear.disabled) return;

            const confirmacion = pagoValido
                ? `¿Confirmas crear 1 reserva y registrar ${cantidadPagos} ${cantidadPagos === 1 ? "abono" : "abonos"}?`
                : "¿Confirmas crear 1 reserva?";

            if (!(await window.HAIKU_DIALOGOS.confirmar(confirmacion, {"accion":"Crear reserva","contexto":"Haku · Reservas","peligro":false}))) return;

            const textoOriginal = botonCrear.textContent;
            guardandoReserva = true;
            actualizarEnviar();
            botonCrear.disabled = true;
            botonCrear.textContent = pagoValido
                ? `Creando reserva + ${cantidadPagos} ${cantidadPagos === 1 ? "abono" : "abonos"}…`
                : "Creando reserva…";
            estado.textContent = "Validando disponibilidad antes de guardar…";

            try {
                const creada = await crearReservaDesdePreview(preview);
                await refrescarDespuesDeCrear();

                if (creada?.pago_confirmado) {
                    const cantidadGuardada = Math.max(1, Number(creada?.cantidad_pagos || cantidadPagos || 1));
                    const palabraAbono = cantidadGuardada === 1 ? "abono" : "abonos";
                    marca.textContent = cantidadGuardada === 1
                        ? "RESERVA + ABONO CREADOS"
                        : `RESERVA + ${cantidadGuardada} ABONOS CREADOS`;
                    const saldoTexto = Number.isFinite(Number(creada?.saldo_restante))
                        ? ` · saldo restante ${moneda(creada.saldo_restante, "CLP")}`
                        : "";
                    estado.textContent = `✅ Reserva y ${cantidadGuardada} ${palabraAbono} guardados correctamente${creada?.codigo_haiku ? ` · ${creada.codigo_haiku}` : ""}${saldoTexto}.`;
                    botonCrear.textContent = `Reserva + ${cantidadGuardada} ${palabraAbono} creados`;
                    agregarMensaje(
                        "asistente",
                        `Reserva de ${r.titular_nombre} creada en CAB ${r.cabana} y ${cantidadGuardada} ${palabraAbono} por ${moneda(creada.monto_pago, "CLP")} confirmados.`
                    );
                } else {
                    marca.textContent = "RESERVA CREADA";
                    estado.textContent = `✅ Reserva creada en Proyecto H${creada?.codigo_haiku ? ` · ${creada.codigo_haiku}` : ""}.`;
                    botonCrear.textContent = "Reserva creada";
                    agregarMensaje(
                        "asistente",
                        `Reserva de ${r.titular_nombre} creada correctamente en CAB ${r.cabana}.`
                    );
                }

                botonCrear.disabled = true;
                card.dataset.haikuReservaCreada = "1";
            } catch (error) {
                console.error("HAIKU · Asistente no pudo crear reserva:", error);
                estado.textContent = `⚠️ No se guardó la operación: ${error?.message || "error desconocido"}`;
                botonCrear.textContent = textoOriginal;
                botonCrear.disabled = false;
            } finally {
                guardandoReserva = false;
                actualizarEnviar();
                scrollFinal();
            }
        });

        agregarLista(card, "Requisitos para guardar", [
            ...problemas,
            ...(!tienePermisoReserva ? ["Tu cuenta necesita permiso para crear reservas."] : []),
            ...(!tienePermisoPago ? ["Tu cuenta necesita permisos para registrar y verificar abonos."] : [])
        ], "haiku-asistente-preview-lista--alerta");
        pie.append(estado, botonCrear);
        card.appendChild(pie);

        mensajes.appendChild(card);
        scrollFinal();
        return card;
    }

    async function detalleErrorFuncion(error) {
        try {
            const respuesta = error?.context;
            if (respuesta && typeof respuesta.clone === "function") {
                return await respuesta.clone().json();
            }
        } catch {}
        return null;
    }

    async function analizarReserva(mensaje, imagenes) {
        const { data, error } = await cliente.functions.invoke("haiku-asistente-reserva", {
            body: {
                mensaje,
                imagenes,
            },
        });

        if (error) {
            const detalle = await detalleErrorFuncion(error);
            const e = new Error(detalle?.error || error?.message || "No fue posible analizar las capturas.");
            e.code = detalle?.code || "FUNCTION_ERROR";
            throw e;
        }

        if (!data?.ok || !data?.preview) {
            const e = new Error(data?.error || "El asistente no devolvió una vista previa.");
            e.code = data?.code || "INVALID_PREVIEW";
            throw e;
        }

        return data;
    }

    async function compararInformes(archivos, texto) {
        const api = window.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1;
        if (!api) {
            agregarMensaje("asistente", "Informes Cloudbeds no se cargó. Recarga Proyecto H.", "haiku-asistente-mensaje--error");
            return;
        }
        if (!archivos.length || archivos.some(a => a.formato === "imagen")) {
            agregarMensaje("asistente", "Adjunta PDF de Reservas o Notas, o XLSX de Reservas por canal de reserva y origen, Transacciones o Cancelaciones para comparar con Proyecto H y el Libro.");
            return;
        }
        procesando = true;
        actualizarEnviar();
        agregarMensaje("usuario", texto || "Comparar Informes Cloudbeds").dataset.hakuInformesCloudbeds = "";
        const estado = agregarMensaje("asistente", "Leyendo informes Cloudbeds…", "haiku-asistente-mensaje--procesando");
        estado.dataset.hakuInformesCloudbeds = "";
        campo.value = "";
        limpiarAdjuntos();
        try {
            const modelo = await api.analizar(archivos.map(a => ({ file: a.file, tipo: a.formato })), cliente,
                () => { estado.textContent = "Comparando con Proyecto H y el Libro…"; });
            await api.montar(estado, modelo);
        } catch (error) {
            estado.classList.add("haiku-asistente-mensaje--error");
            estado.textContent = error?.message || "No pude completar la comparación.";
        } finally {
            estado.classList.remove("haiku-asistente-mensaje--procesando");
            procesando = false;
            actualizarEnviar();
            if (estado.isConnected) estado.scrollIntoView({ block: "start" });
        }
    }

    async function enviarMensaje() {
        if (estaOcupado()) return;

        const texto = campo.value.trim();
        if (!texto && adjuntos.length === 0) return;
        if (usarInformes(texto)) {
            await compararInformes([...adjuntos], texto);
            return;
        }

        const cantidad = adjuntos.length;
        const archivosActuales = adjuntos.map(item => item.file);
        if (adjuntos.some(a => a.formato === "pdf")) {
            if (archivosActuales.length !== 1) {
                agregarMensaje("asistente", "Para revisar Cloudbeds, deja sólo un PDF adjunto, sin imágenes.", "haiku-asistente-mensaje--error");
                return;
            }
            const lector = window.HAIKU_CLOUDBEDS_PDF_V1;
            if (!lector) { agregarMensaje("asistente", "No se cargó el lector local de PDF. Recarga el panel.", "haiku-asistente-mensaje--error"); return; }
            procesando = true; actualizarEnviar();
            const mensajePDF = agregarMensaje("usuario", texto || "Revisar PDF Cloudbeds");
            const estadoPDF = agregarMensaje("asistente", "Leyendo PDF Cloudbeds localmente…");
            campo.value = ""; limpiarAdjuntos();
            let limite;
            try {
                const archivo = archivosActuales[0];
                const formatos = window.HAIKU_CLOUDBEDS_INFORMES_V1;
                const informes = window.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1;
                const leer = async () => {
                    const bytes = await archivo.arrayBuffer();
                    if (!informes || !formatos || typeof lector.leerPaginasPDF !== "function") {
                        return { entradas: await lector.leerPDF(bytes) };
                    }
                    const paginas = await lector.leerPaginasPDF(bytes);
                    return formatos.esPDFNotas(paginas) || formatos.esPDFReservasPorCanal?.(paginas)
                        ? { documento: formatos.parsearPDF(paginas, archivo.name) }
                        : { entradas: lector.parsearPaginas(paginas) };
                };
                const { entradas, documento } = await Promise.race([leer(), new Promise((_, reject) => {
                    limite = setTimeout(() => reject(new Error("La lectura del PDF tardó demasiado.")), 45000);
                })]);
                clearTimeout(limite);
                if (documento) {
                    mensajePDF.dataset.hakuInformesCloudbeds = "";
                    estadoPDF.dataset.hakuInformesCloudbeds = "";
                    estadoPDF.textContent = "Comparando con Proyecto H y el Libro…";
                    await informes.montar(estadoPDF, await informes.analizar([], cliente, null, [documento]));
                    return;
                }
                estadoPDF.textContent = "Comparando con Proyecto H · sólo lectura…";
                const informe = await Promise.race([lector.consultar(entradas, cliente), new Promise((_, reject) => { limite = setTimeout(() => reject(new Error("La consulta tardó demasiado. Vuelve a intentarlo.")), 30000); })]);
                const tarifas = window.HAIKU_CLOUDBEDS_TARIFAS_V1;
                if (tarifas && typeof tarifas.preparar === "function" && typeof tarifas.montar === "function") {
                    estadoPDF.textContent = "Preparando Cloudbeds · Tarifas y comprobando TOTAL v31…";
                    const modelo = await tarifas.preparar(informe, cliente);
                    tarifas.montar(estadoPDF, modelo, cliente);
                } else {
                    estadoPDF.innerHTML = lector.renderizar(informe);
                }
            } catch (error) {
                estadoPDF.classList.add("haiku-asistente-mensaje--error");
                estadoPDF.textContent = `No pude completar el informe: ${error?.message || "PDF no soportado"}`;
            }
            finally { clearTimeout(limite); procesando = false; actualizarEnviar(); scrollFinal(); }
            return;
        }
        const instruccion = texto || "Analiza estas capturas y prepara una vista previa de la reserva.";

        procesando = true;
        actualizarEnviar();

        let imagenes;
        try {
            imagenes = await Promise.all(archivosActuales.map(archivoADataUrl));
        } catch (error) {
            procesando = false;
            actualizarEnviar();
            agregarMensaje("asistente", error?.message || "No pude preparar una de las imágenes.", "haiku-asistente-mensaje--error");
            return;
        }

        const partes = [];
        if (texto) partes.push(texto);
        if (cantidad) partes.push(`${cantidad} ${cantidad === 1 ? "imagen adjunta" : "imágenes adjuntas"}`);
        agregarMensaje("usuario", partes.join("\n\n") || "Analizar capturas");

        campo.value = "";
        limpiarAdjuntos();
        actualizarEnviar();

        const estado = agregarMensaje(
            "asistente",
            cantidad
                ? `Analizando ${cantidad} ${cantidad === 1 ? "captura" : "capturas"}…`
                : "Analizando la instrucción…",
            "haiku-asistente-mensaje--procesando"
        );

        try {
            const resultado = await analizarReserva(instruccion, imagenes);
            estado.classList.remove("haiku-asistente-mensaje--procesando");
            estado.textContent = resultado.preview?.resumen || "Análisis completado. Revisa los datos antes de continuar.";
            renderizarPreview(resultado.preview);
        } catch (error) {
            console.error("HAIKU · Asistente IA:", error);
            estado.classList.remove("haiku-asistente-mensaje--procesando");
            estado.classList.add("haiku-asistente-mensaje--error");

            if (error?.code === "OPENAI_API_KEY_NOT_CONFIGURED") {
                estado.textContent = "El asistente ya está conectado, pero falta configurar su clave privada de OpenAI en Supabase. No se envió ni guardó ninguna reserva.";
            } else {
                estado.textContent = `No pude completar el análisis: ${error?.message || "error desconocido"}`;
            }
        } finally {
            procesando = false;
            actualizarEnviar();
            scrollFinal();
        }
    }

    boton.addEventListener("click", alternarPanel);
    accesoChat?.addEventListener("click", () => {
        if (panel.hidden) abrirPanel("chat");
        else if (root.dataset.haikuPresentacion === "chat") cerrarPanel();
        else {
            root.dataset.haikuPresentacion = "chat";
            accesoChat.setAttribute("aria-expanded", "true");
            focoAnterior = accesoChat;
            campo.focus();
        }
    });
    cerrar.addEventListener("click", cerrarPanel);
    document.addEventListener("keydown", evento => {
        if (panel.hidden) return;
        if (evento.key === "Escape" && !evento.defaultPrevented && puedeCerrarConEscape()) {
            evento.preventDefault();
            cerrarPanel();
        }
    });
    botonGuia.addEventListener("click", () => {
        const abrir = opcionesGuia.hidden;
        opcionesGuia.hidden = !abrir;
        botonGuia.setAttribute("aria-expanded", String(abrir));
    });
    botonesRapidos.forEach(botonRapido => {
        botonRapido.addEventListener("click", () => ejecutarAccionRapida(botonRapido.dataset.haikuAccionRapida));
    });
    adjuntar.addEventListener("click", () => {
        if (!procesando && !guardandoReserva) {
            const informes = usarInformes(campo.value);
            elegirArchivos(informes ? ACEPTAR_INFORMES : `${ACEPTAR_IMAGENES},${ACEPTAR_INFORMES}`, informes);
        }
    });
    archivosInput.addEventListener("change", () => {
        incorporarArchivos(archivosInput.files || [], selectorInformes);
        selectorInformes = false;
    });
    campo.addEventListener("input", actualizarEnviar);
    campo.addEventListener("paste", evento => {
        if (procesando || guardandoReserva) return;

        const imagenes = imagenesDesdePortapapeles(evento);
        if (!imagenes.length) return;

        evento.preventDefault();
        incorporarArchivos(imagenes);
    });
    window.addEventListener("keydown", evento => {
        if (evento.target !== campo || evento.key !== "Enter" || evento.defaultPrevented ||
            evento.shiftKey || evento.ctrlKey || evento.metaKey || evento.altKey) return;

        // Enviar por el mismo botón conserva las rutas de consulta y adjuntos.
        evento.stopImmediatePropagation();
        if (evento.isComposing || evento.keyCode === 229) return;
        evento.preventDefault();
        if (!evento.repeat) enviar.click();
    }, true);
    campo.addEventListener("keydown", evento => {
        if ((evento.ctrlKey || evento.metaKey) && evento.key === "Enter") {
            evento.preventDefault();
            enviarMensaje();
        }
    });
    enviar.addEventListener("click", enviarMensaje);
    // Los documentos tienen su propia lectura y no pasan por acciones de escritura.
    function interceptarDocumentos(evento) {
        const accion = evento.type === "click" ? evento.target?.closest?.("#haiku-asistente-enviar") : evento.target === campo && (evento.ctrlKey || evento.metaKey) && evento.key === "Enter";
        if (!accion || !usarInformes(campo.value) && !adjuntos.some(a => a.formato !== "imagen")) return;
        evento.preventDefault(); evento.stopImmediatePropagation();
        void enviarMensaje();
    }
    window.addEventListener("click", interceptarDocumentos, true);
    window.addEventListener("keydown", interceptarDocumentos, true);

    window.addEventListener("haiku:auth-ready", () => {
        mostrarSiCorresponde();
        abrirCapturaCompartida();
    });
    window.addEventListener('haiku:privacidad-cambio', evento => {
        if (!evento.detail?.bloqueada) abrirCapturaCompartida();
    });

    if (cliente?.auth?.onAuthStateChange) {
        cliente.auth.onAuthStateChange(evento => {
            if (evento === "SIGNED_OUT") {
                mensajes.querySelectorAll("[data-haku-informes-cloudbeds]").forEach(n => n.remove());
                if (adjuntos.some(a => a.formato !== "imagen")) {
                    limpiarAdjuntos();
                    actualizarEnviar();
                }
                cerrarPanel();
                root.hidden = true;
            } else if (evento === "SIGNED_IN") {
                window.setTimeout(mostrarSiCorresponde, 0);
            }
        });
    }

    window.addEventListener("beforeunload", limpiarAdjuntos);

    window.HAIKU_ASISTENTE = {
        abrir: abrirPanel,
        cerrar: cerrarPanel,
        visible: () => !root.hidden,
        abierta: () => !panel.hidden,
        procesando: estaOcupado,
        restaurarGuias,
        mostrarAyuda,
        ultimaPreview: () => ultimaPreview,
        adjuntos: () => adjuntos.map(item => ({
            nombre: item.file.name,
            tipo: item.formato === "pdf" ? "application/pdf" : item.formato === "xlsx" ? MIME_XLSX : item.file.type,
            bytes: item.file.size
        }))
    };

    actualizarEnviar();
    mostrarSiCorresponde();
    abrirCapturaCompartida();

    console.info("HAIKU · Asistente flotante V11 preparado.");
})();
