(function () {
    "use strict";

    const FILAS_POR_PAGINA = 120;
    const MAX_COLUMNAS_VISOR = 250;
    const ZOOM_LIBRO_INICIAL = 80;
    let zoomLibro = ZOOM_LIBRO_INICIAL;
    const visoresConZoom = new WeakSet();
    function instalarZoomLibro(visor, tabla) {
        tabla.style.zoom = String(zoomLibro / 100);
        if (visoresConZoom.has(visor)) {
            const controles = document.getElementById?.('sites-libro-zoom-slot')?.querySelectorAll?.('button');
            if (controles?.length === 3) {
                controles[0].disabled = zoomLibro === 60;
                controles[1].disabled = false;
                controles[1].textContent = `${zoomLibro}%`;
                controles[2].disabled = zoomLibro === 160;
            }
            return;
        }
        visoresConZoom.add(visor);
        const barra = document.createElement('div');
        barra.className = 'libro-reserva-zoom';
        barra.setAttribute('aria-label', 'Zoom del Libro');
        const menos = document.createElement('button'), indicador = document.createElement('button'), mas = document.createElement('button');
        menos.textContent = '−'; mas.textContent = '+'; indicador.textContent = `${zoomLibro}%`;
        for (const b of [menos, indicador, mas]) { b.type = 'button'; b.className = 'libro-reserva-boton secundario'; }
        menos.setAttribute('aria-label','Alejar Libro'); mas.setAttribute('aria-label','Acercar Libro'); indicador.setAttribute('aria-label',`Restablecer zoom al ${ZOOM_LIBRO_INICIAL}%`);
        function ajustar(valor) {
            zoomLibro = Math.max(60, Math.min(160, valor));
            const actual = visor.querySelector('table');
            if (actual) actual.style.zoom = String(zoomLibro / 100);
            indicador.textContent = `${zoomLibro}%`; menos.disabled = zoomLibro === 60; mas.disabled = zoomLibro === 160;
        }
        menos.addEventListener('click',()=>ajustar(zoomLibro-10)); mas.addEventListener('click',()=>ajustar(zoomLibro+10)); indicador.addEventListener('click',()=>ajustar(ZOOM_LIBRO_INICIAL));
        visor.addEventListener('wheel',e=>{ if (!e.ctrlKey || !e.deltaY) return; e.preventDefault(); ajustar(zoomLibro+(e.deltaY<0?10:-10)); },{passive:false});
        const seccion = document.getElementById?.('seccion-libro-reserva');
        if (seccion) new MutationObserver(() => {
            if (seccion.classList.contains('activa')) ajustar(ZOOM_LIBRO_INICIAL);
        }).observe(seccion, { attributes: true, attributeFilter: ['class'] });
        barra.append(menos,indicador,mas);
        const espacioSites = document.getElementById?.('sites-libro-zoom-slot');
        if (espacioSites) espacioSites.replaceChildren(barra);
        else visor.before(barra);
    }
    const DESCARGA_LIBRO_URL = "https://docs.google.com/spreadsheets/d/1ZX4KqcdY6LORafrI6NkqwT3hGxrdK2rk/export?format=xlsx";
    const VERSION_QUERY = (() => {
        try {
            return new URL(document.currentScript?.src || location.href).search;
        } catch (_) {
            return "";
        }
    })();

    // Copias locales del panel, tanto en computador como en móvil.
    // La página de informe usa el mismo lector, exclusivamente en memoria, a cualquier ancho.
    const informeReadonly = document.getElementById?.("seccion-libro-reserva")?.dataset?.libroModo === "informe-readonly";
    // La burbuja nativa usa otra WebView: no debe rotar las copias del visor.
    const asistenteMovil = document.documentElement?.dataset?.hakuMobileAssistant === "1";
    const persistenciaLocal = !informeReadonly && !asistenteMovil;
    const memoriaDeSesion = asistenteMovil && !informeReadonly;
    let temporal;
    const cierresCancelacionSesion = new Set();
    const CLAVE_CIERRES_CANCELACION = "avisos_cancelacion_cerrados";
    let operacionLibro = 0;
    let colaLocal = Promise.resolve();
    let cargaLista = Promise.resolve();
    let persistenciaConfirmada = false;
    let colaConsulta = Promise.resolve();
    const cacheConsultas = new Map();
    const MAX_CACHE_CONSULTAS = 8;
    const cacheHuellas = new Map();
    let revisionMemoriaVisual = 0;

    const historialVacio = () => ({version: 1, cambios: []});
    const historialesLeidos = new WeakMap();
    const CLAVE_CAMBIOS = "cambios_detectados";
    const CLAVE_LEGADO = "propietario_historial_v1";
    let legadoComprobado = false;
    let panelConSesion = false;
    const memoriaCambiada = () => Object.assign(new Error(
        "El Libro o sus pendientes cambiaron durante la revisión. Vuelve a comprobarlos."
    ), {lecturaCambiada: true});

    function cuentaHistorial() {
        // El lector autónomo no instala los módulos de sesión del panel.
        panelConSesion ||= "haikuSesion" in window || "haikuSupabase" in window || "haikuTienePermiso" in window;
        if (!panelConSesion) return "";
        const sesion = window.haikuSesion, id = sesion?.auth?.id;
        if (typeof id !== "string" || !/^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(id) ||
            sesion.usuario?.activo !== true || !Array.isArray(sesion.roles) ||
            !sesion.roles.some(r => /^(administrador|admin)$/i.test(String(typeof r === "string" ? r : r?.codigo || r?.nombre).trim())) ||
            window.haikuTienePermiso?.("reservas.ver") !== true) return null;
        return id.toLowerCase();
    }

    // La WebView no comparte IndexedDB con el visor. Solo conserva el par de
    // versiones y los cambios de la sesión activa. Al volver a abrir, la cuenta
    // aporta las referencias que se deben verificar contra el Libro actual.
    function memoriaMovil() {
        if (!memoriaDeSesion) return;
        const cuenta = cuentaHistorial();
        if (temporal && cuenta !== temporal.cuenta) cerrarMemoriaMovil();
        if (cuenta && !temporal) temporal = {cuenta, historial: historialVacio(), cierres: new Set()};
        return temporal;
    }

    function comprobarSesionMovil(sesion) {
        if (memoriaDeSesion && sesion !== memoriaMovil()) throw memoriaCambiada();
    }

    function cerrarMemoriaMovil() {
        temporal = undefined;
        cierresCancelacionSesion.clear();
        cacheHuellas.clear();
        ++operacionLibro;
        limpiarMemoria();
    }

    async function historialLocal(accion, registro, control, cuenta = cuentaHistorial()) {
        if (cuenta === null && accion !== "borrar") {
            if (accion === "cerrar_aviso_cancelacion") throw memoriaCambiada();
            return accion === "leer_cierres_cancelacion" ? [] : registro;
        }
        if (cuenta && !legadoComprobado) {
            await copiaLocal("migrar_historial", null, null, cuenta);
            if (cuenta !== cuentaHistorial()) throw memoriaCambiada();
            legadoComprobado = true;
        }
        const resultado = await copiaLocal(accion, registro, control, cuenta);
        if (cuenta !== cuentaHistorial()) throw memoriaCambiada();
        return resultado;
    }

    function mismaCopiaGuardada(copia) {
        if (!persistenciaConfirmada || !archivoBuffer || !copia?.buffer) return false;
        if (archivoVersion && copia.version) return archivoVersion === copia.version;
        // Las copias antiguas y los navegadores sin Web Crypto pueden no tener huella.
        const a = new Uint8Array(copia.buffer), b = new Uint8Array(archivoBuffer);
        return a.length === b.length && a.every((valor, i) => valor === b[i]);
    }

    async function leerCambiosDetectados({comprobarCopia = false} = {}) {
        if (!persistenciaLocal) {
            const sesion = memoriaMovil();
            if (!sesion) return null;
            const registro = structuredClone(sesion.historial);
            historialesLeidos.set(registro, {generacion: operacionLibro, cuenta: sesion.cuenta, sesion});
            return registro;
        }
        const generacion = operacionLibro, cuenta = cuentaHistorial();
        const registro = await historialLocal("leer_cambios", null, comprobarCopia ? {generacion} : null, cuenta) ?? historialVacio();
        if (cuenta !== cuentaHistorial()) throw memoriaCambiada();
        historialesLeidos.set(registro, {generacion, cuenta});
        return registro;
    }

    async function guardarCambiosDetectados(registro, previo) {
        if (!persistenciaLocal) {
            const sesion = memoriaMovil();
            if (!sesion) return registro;
            for (const candidato of [previo, registro]) {
                const lectura = historialesLeidos.get(candidato);
                if (lectura && (lectura.sesion !== sesion || lectura.generacion !== operacionLibro)) throw memoriaCambiada();
            }
            if (previo !== undefined && JSON.stringify(previo ?? historialVacio()) !== JSON.stringify(sesion.historial))
                throw memoriaCambiada();
            sesion.historial = structuredClone(registro);
            historialesLeidos.set(registro, {generacion: operacionLibro, cuenta: sesion.cuenta, sesion});
            return registro;
        }
        const cuenta = cuentaHistorial();
        const lectura = historialesLeidos.get(previo);
        const origen = historialesLeidos.get(registro);
        if ((lectura && lectura.cuenta !== cuenta) || (origen && origen.cuenta !== cuenta)) throw memoriaCambiada();
        const generacion = lectura?.generacion ?? operacionLibro;
        const control = previo === undefined ? null : {
            generacion, esperado: JSON.stringify(previo ?? historialVacio())
        };
        const guardado = await historialLocal("guardar_cambios", structuredClone(registro), control, cuenta);
        if (cuenta !== cuentaHistorial()) throw memoriaCambiada();
        historialesLeidos.set(registro, {generacion, cuenta});
        historialesLeidos.set(guardado, {generacion, cuenta});
        return guardado;
    }

    function copiaLocal(accion, registro, control = null, cuenta) {
        const vigente = () => cuenta === undefined || cuenta === cuentaHistorial();
        const clave = nombre => cuenta ? nombre + ":" + cuenta : nombre;
        const tarea = colaLocal.then(() => new Promise((resolve, reject) => {
            if (!window.indexedDB) return reject(new Error("Almacenamiento local no disponible"));
            const apertura = window.indexedDB.open("haiku-libro-reserva-local", 1);
            let terminada = false;
            apertura.onupgradeneeded = () => {
                if (!apertura.result.objectStoreNames.contains("libro")) apertura.result.createObjectStore("libro");
            };
            apertura.onerror = () => reject(apertura.error);
            apertura.onblocked = () => {
                terminada = true;
                reject(new Error("Almacenamiento bloqueado por otra pestaña"));
            };
            apertura.onsuccess = () => {
                const db = apertura.result;
                if (terminada) { db.close(); return; }
                db.onversionchange = () => db.close();
                try {
                    if (!vigente()) throw memoriaCambiada();
                    const tx = db.transaction("libro", accion.startsWith("leer") ? "readonly" : "readwrite");
                    const almacen = tx.objectStore("libro");
                    const operacionCierre = accion === "leer_cierres_cancelacion" || accion === "cerrar_aviso_cancelacion";
                    // La cola ordena esta pestaña. Entre pestañas, verificar ambas
                    // lecturas y escribir en una sola transacción de IndexedDB.
                    const actual = control && almacen.get("actual");
                    const solicitud = operacionCierre ? almacen.get(clave(CLAVE_CIERRES_CANCELACION))
                        : accion === "migrar_historial" ? almacen.get(CLAVE_LEGADO)
                        : accion === "leer_cambios" || control ? almacen.get(clave(CLAVE_CAMBIOS))
                        : accion.startsWith("leer") ? almacen.get(accion === "leer_anterior" ? "anterior" : "actual")
                        : accion === "guardar_cambios" ? almacen.put(registro, clave(CLAVE_CAMBIOS))
                        : accion === "borrar" ? (cuenta === "" ? almacen.clear() : almacen.delete("actual")) : almacen.get("actual");
                    let actualizacion = false, conflicto = false;
                    if (accion === "migrar_historial") solicitud.onsuccess = () => {
                        if (solicitud.result !== undefined || !vigente()) return;
                        // Este turno de escritura abarca las dos claves y la marca.
                        // Ninguna otra cuenta puede reclamar el mismo historial.
                        const copias = [CLAVE_CAMBIOS, CLAVE_CIERRES_CANCELACION].map(nombre => ({
                            nombre, legado: almacen.get(nombre), propia: almacen.get(clave(nombre))
                        }));
                        copias[1].propia.onsuccess = () => {
                            if (!vigente()) { conflicto = true; return; }
                            for (const {nombre, legado, propia} of copias) {
                                if (legado.result === undefined || propia.result !== undefined) continue;
                                almacen.put(legado.result, clave(nombre));
                                almacen.delete(nombre);
                            }
                            almacen.put(cuenta, CLAVE_LEGADO);
                        };
                    };
                    if (accion === "borrar" && cuenta !== "") {
                        almacen.delete("anterior");
                        if (cuenta) {
                            almacen.delete(clave(CLAVE_CAMBIOS));
                            almacen.delete(clave(CLAVE_CIERRES_CANCELACION));
                        }
                    }
                    if (control) solicitud.onsuccess = () => {
                        conflicto = !vigente() || control.generacion !== operacionLibro || !mismaCopiaGuardada(actual.result);
                        if (accion === "guardar_cambios") {
                            conflicto ||= JSON.stringify(solicitud.result ?? historialVacio()) !== control.esperado;
                            if (!conflicto) almacen.put(registro, clave(CLAVE_CAMBIOS));
                        }
                    };
                    if (accion === "guardar") solicitud.onsuccess = () => {
                        const anterior = solicitud.result;
                        const a = anterior?.buffer ? new Uint8Array(anterior.buffer) : null;
                        const b = new Uint8Array(registro.buffer);
                        const identico = a && a.length === b.length && a.every((valor, i) => valor === b[i]);
                        if (identico) return; // Re-uploading the same bytes must not discard the previous version.
                        actualizacion = Boolean(anterior?.buffer);
                        if (anterior) almacen.put(anterior, "anterior");
                        almacen.put(registro, "actual");
                    };
                    if (accion === "cerrar_aviso_cancelacion") solicitud.onsuccess = () => {
                        const firmas = Array.isArray(solicitud.result) ? solicitud.result : [];
                        if (vigente() && !firmas.includes(registro)) almacen.put([...firmas, registro], clave(CLAVE_CIERRES_CANCELACION));
                    };
                    // A request's success alone does not guarantee that the write committed.
                    tx.oncomplete = () => { db.close();
                        if (conflicto || !vigente()) return reject(memoriaCambiada());
                        resolve(accion === "guardar" ? {actualizacion} :
                        accion === "guardar_cambios" ? registro : solicitud.result); };
                    tx.onabort = () => { db.close(); reject(tx.error || new Error("Operación local cancelada")); };
                    tx.onerror = () => {};
                } catch (error) { db.close(); reject(error); }
            };
        }));
        colaLocal = tarea.catch(() => {});
        return tarea;
    }

    async function quitarLibro() {
        const id = ++operacionLibro;
        limpiarMemoria();
        cacheHuellas.clear();
        cierresCancelacionSesion.clear();
        if (!persistenciaLocal) {
            temporal = undefined;
            notificarVistaLibro("eliminado", false);
            return;
        }
        actualizarEstado("Quitando libro…", "Borrando la copia de este navegador.");
        try {
            await historialLocal("borrar");
            if (id === operacionLibro) {
                const googleConectado = window.HAIKU_LIBRO_GOOGLE_V1?.estado?.().conectado === true;
                actualizarEstado("Sin archivo cargado", googleConectado
                    ? "Copias locales eliminadas. Google sigue conectado y puede volver a descargarlas."
                    : "Libro actual y anterior eliminados de la memoria y de este navegador.");
                void actualizarMemoriaVisual();
                notificarVistaLibro("eliminado", false);
            }
        } catch (_) {
            if (id !== operacionLibro) return;
            actualizarEstado("No se pudo borrar la copia local", "Vuelve a pulsar Quitar libro de memoria antes de recargar.");
            $("libro-reserva-quitar").disabled = false;
            void actualizarMemoriaVisual();
            notificarVistaLibro("error", false);
        }
    }

    async function restaurarLibro() {
        const id = operacionLibro;
        try {
            const registro = await copiaLocal("leer");
            if (id !== operacionLibro || !registro) {
                if (id === operacionLibro) void actualizarMemoriaVisual();
                return;
            }
            if (!(registro.buffer instanceof ArrayBuffer) || !registro.buffer.byteLength || !/\.xlsx$/i.test(registro.nombre)) {
                throw new Error("Copia local inválida");
            }
            await cargarArchivo({ name: registro.nombre, size: registro.buffer.byteLength,
                arrayBuffer: async () => registro.buffer }, true);
        } catch (_) {
            if (id !== operacionLibro) return;
            actualizarEstado("No se pudo recuperar el libro", "Carga el XLSX otra vez o pulsa Quitar libro de memoria para borrar la copia local.");
            $("libro-reserva-quitar").disabled = false;
            void actualizarMemoriaVisual();
        }
    }

    let archivoBuffer = null;
    let archivoVersion = null;
    let archivoNombre = "";
    let libroIndice = null;
    let hojaActual = "";
    let hojaCargada = null;
    let estilosCargados = [];
    let columnasCargadas = [];
    let filasCargadas = [];
    let combinacionesCargadas = [];
    let rangoCargado = null;
    let paginaActual = 0;
    let renderId = 0;
    let lectorWorker = null;
    let solicitudId = 0;
    const solicitudes = new Map();

    const $ = (id) => document.getElementById(id);

    function bytesLegibles(bytes) {
        if (!Number.isFinite(bytes) || bytes <= 0) return "";
        const unidades = ["B", "KB", "MB", "GB"];
        const indice = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), unidades.length - 1);
        const valor = bytes / Math.pow(1024, indice);
        return `${valor.toLocaleString("es-CL", { maximumFractionDigits: indice ? 1 : 0 })} ${unidades[indice]}`;
    }

    function fechaHoraActual() {
        return new Intl.DateTimeFormat("es-CL", {
            dateStyle: "short",
            timeStyle: "short"
        }).format(new Date());
    }

    function mostrarVacio(titulo, texto) {
        const visor = $("libro-reserva-visor");
        if (!visor) return;
        visor.replaceChildren();
        const contenedor = document.createElement("div");
        contenedor.className = "libro-reserva-vacio";
        const interior = document.createElement("div");
        const fuerte = document.createElement("strong");
        const parrafo = document.createElement("p");
        fuerte.textContent = titulo;
        parrafo.textContent = texto;
        interior.append(fuerte, parrafo);
        contenedor.appendChild(interior);
        visor.appendChild(contenedor);
    }

    function mostrarCargando(texto) {
        const visor = $("libro-reserva-visor");
        if (!visor) return;
        visor.replaceChildren();
        const estado = document.createElement("div");
        estado.className = "libro-reserva-cargando";
        estado.textContent = texto;
        visor.appendChild(estado);
    }

    function actualizarEstado(nombre, detalle) {
        const titulo = $("libro-reserva-estado-titulo");
        const texto = $("libro-reserva-estado-detalle");
        if (titulo) titulo.textContent = nombre;
        if (texto) texto.textContent = detalle;
    }

    function notificarVistaLibro(origen, cargado, restaurado = false, soloVerificacion = false) {
        window.dispatchEvent(new CustomEvent("haiku:libro-vista-actualizada", {
            detail: { origen, cargado, restaurado, soloVerificacion }
        }));
    }

    function actualizarPieVisor() {
        const pie = $("sites-libro-foot-left");
        if (pie) pie.textContent = hojaActual && archivoBuffer
            ? `${hojaActual} · copia local de solo lectura`
            : "Sin hoja seleccionada · solo lectura";
    }

    async function actualizarMemoriaVisual() {
        const titulo = $("sites-libro-memoria-titulo");
        const detalle = $("sites-libro-memoria-detalle");
        if (!titulo || !detalle) return;
        const revision = ++revisionMemoriaVisual;
        if (!persistenciaLocal) {
            titulo.textContent = archivoBuffer ? "Libro en esta pestaña" : "Sin copia local";
            detalle.textContent = "En este dispositivo la copia no persiste al recargar";
            return;
        }
        try {
            const actual = await copiaLocal("leer");
            const anterior = await copiaLocal("leer_anterior");
            if (revision !== revisionMemoriaVisual) return;
            if (archivoBuffer && !persistenciaConfirmada) {
                titulo.textContent = "Copia sin guardar";
                detalle.textContent = actual?.buffer
                    ? "La versión guardada anteriormente sigue disponible"
                    : "Esta carga no persistirá al recargar";
            } else {
                titulo.textContent = actual?.buffer ? "Libro disponible" : "Sin copia local";
                detalle.textContent = actual?.buffer
                    ? (anterior?.buffer ? "Copia actual y anterior en este navegador" : "Copia actual en este navegador")
                    : "Carga un XLSX para conservarlo en este navegador";
            }
        } catch (_) {
            if (revision !== revisionMemoriaVisual) return;
            titulo.textContent = "Memoria no disponible";
            detalle.textContent = "No se pudo consultar el almacenamiento local";
        }
    }

    function actualizarDescarga() {
        const boton = $("libro-reserva-descargar");
        if (!boton) return;
        if (archivoBuffer && archivoNombre) {
            boton.disabled = false;
            boton.textContent = "↓ Descargar versión actual";
            boton.title = "Descargar la copia XLSX cargada en este navegador";
        } else {
            boton.disabled = !DESCARGA_LIBRO_URL;
            boton.textContent = DESCARGA_LIBRO_URL ? "↓ Descargar XLSX oficial" : "Descarga no disponible";
            boton.title = DESCARGA_LIBRO_URL
                ? "Abrir la descarga oficial para cargar una copia local"
                : "Falta configurar el enlace del archivo oficial";
        }
    }

    function configurarDescarga() {
        const boton = $("libro-reserva-descargar");
        if (!boton) return;
        actualizarDescarga();
        boton.addEventListener("click", () => {
            if (archivoBuffer && archivoNombre) {
                const url = URL.createObjectURL(new Blob([archivoBuffer], {
                    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                }));
                const enlace = document.createElement("a");
                enlace.href = url;
                enlace.download = archivoNombre;
                document.body.appendChild(enlace);
                enlace.click();
                enlace.remove();
                setTimeout(() => URL.revokeObjectURL(url), 60_000);
            } else if (DESCARGA_LIBRO_URL) {
                window.open(DESCARGA_LIBRO_URL, "_blank", "noopener,noreferrer");
            }
        });
    }

    function destruirLector() {
        if (lectorWorker) lectorWorker.terminate();
        lectorWorker = null;
        solicitudes.forEach(({ reject }) => reject(new Error("LECTURA_CANCELADA")));
        solicitudes.clear();
    }

    function obtenerLector() {
        if (lectorWorker) return lectorWorker;
        lectorWorker = new Worker(`js/supabase-libro-reserva-worker-v1.js${VERSION_QUERY}`);
        lectorWorker.addEventListener("message", (evento) => {
            const respuesta = evento.data || {};
            const pendiente = solicitudes.get(respuesta.id);
            if (!pendiente) return;
            solicitudes.delete(respuesta.id);
            if (respuesta.ok) pendiente.resolve(respuesta.resultado);
            else pendiente.reject(new Error(respuesta.error || "No fue posible leer el XLSX"));
        });
        lectorWorker.addEventListener("error", (evento) => {
            const error = new Error(evento.message || "No fue posible iniciar el lector XLSX");
            solicitudes.forEach(({ reject }) => reject(error));
            solicitudes.clear();
            lectorWorker?.terminate();
            lectorWorker = null;
        });
        return lectorWorker;
    }

    function leerEnSegundoPlano(tipo, nombreHoja = "") {
        if (!archivoBuffer) return Promise.reject(new Error("No hay archivo cargado"));
        const id = ++solicitudId;
        const copia = archivoBuffer.slice(0);
        return new Promise((resolve, reject) => {
            solicitudes.set(id, { resolve, reject });
            obtenerLector().postMessage({ id, tipo, nombreHoja, buffer: copia }, [copia]);
        });
    }

    function limpiarMemoria(conservarVista = false) {
        persistenciaConfirmada = false;
        cacheConsultas.clear();
        window.dispatchEvent(new CustomEvent("haiku:libro-cambio"));
        renderId += 1;
        destruirLector();
        archivoBuffer = null;
        archivoVersion = null;
        archivoNombre = "";
        libroIndice = null;
        hojaActual = "";
        hojaCargada = null;
        estilosCargados = [];
        columnasCargadas = [];
        filasCargadas = [];
        combinacionesCargadas = [];
        rangoCargado = null;
        paginaActual = 0;
        if (conservarVista) {
            const selector = $("libro-reserva-hoja");
            if (selector) selector.disabled = true;
            actualizarPaginacion();
            return;
        }
        zoomLibro = ZOOM_LIBRO_INICIAL;
        const controlesZoom = $("sites-libro-zoom-slot")?.querySelectorAll?.("button");
        if (controlesZoom?.length === 3) {
            controlesZoom.forEach(boton => { boton.disabled = true; });
            controlesZoom[1].textContent = `${zoomLibro}%`;
        }
        actualizarDescarga();
        actualizarPieVisor();
        if (!persistenciaLocal) void actualizarMemoriaVisual();

        const entrada = $("libro-reserva-archivo");
        const selector = $("libro-reserva-hoja");
        const quitar = $("libro-reserva-quitar");
        if (entrada) entrada.value = "";
        if (selector) {
            selector.replaceChildren();
            selector.disabled = true;
        }
        if (quitar) quitar.disabled = true;
        actualizarPaginacion();
        actualizarEstado("Sin archivo cargado", persistenciaLocal ? "La copia se guarda sólo en este navegador; nunca en Supabase." : "Nada queda guardado en el navegador ni en Supabase.");
        const meta = $("libro-reserva-meta");
        if (meta) meta.textContent = "Selecciona un XLSX para detectar sus hojas reales.";
        mostrarVacio(
            "El libro se abrirá aquí, sólo para lectura",
            persistenciaLocal ? "La copia guardada se recupera al abrir. Con el Libro conectado, Haku busca la versión más reciente. También puedes cargar un XLSX. Quitar libro de memoria borra las copias locales." : "Descarga una copia XLSX del archivo oficial y selecciónala. El contenido se mantiene únicamente en la memoria temporal de esta pestaña."
        );
    }

    function metadatosHojas() {
        const estados = new Map();
        const hojas = libroIndice?.Workbook?.Sheets || [];
        hojas.forEach((item, indice) => {
            const nombre = item?.name || libroIndice?.SheetNames?.[indice];
            if (nombre) estados.set(nombre, Number(item?.Hidden || 0));
        });
        return estados;
    }

    function poblarSelector(preferida) {
        const selector = $("libro-reserva-hoja");
        if (!selector || !libroIndice) return;
        selector.replaceChildren();

        const estados = metadatosHojas();
        const visibles = libroIndice.SheetNames.filter((nombre) => !estados.get(nombre));
        const ocultas = libroIndice.SheetNames.filter((nombre) => estados.get(nombre));

        function agregarGrupo(etiqueta, nombres) {
            if (!nombres.length) return;
            const grupo = document.createElement("optgroup");
            grupo.label = etiqueta;
            nombres.forEach((nombre) => {
                const opcion = document.createElement("option");
                opcion.value = nombre;
                opcion.textContent = nombre;
                grupo.appendChild(opcion);
            });
            selector.appendChild(grupo);
        }

        agregarGrupo("Hojas visibles", visibles);
        agregarGrupo("Ocultas en el archivo", ocultas);
        selector.disabled = false;
        hojaActual = libroIndice.SheetNames.includes(preferida) ? preferida : visibles[0] || libroIndice.SheetNames[0] || "";
        selector.value = hojaActual;
    }

    function celdaCargada(fila, columna) {
        return hojaCargada?.get(`${fila}:${columna}`) || null;
    }

    function valorCelda(fila, columna) {
        return celdaCargada(fila, columna)?.valor || "";
    }

    function estiloCelda(fila, columna) {
        const id = celdaCargada(fila, columna)?.estiloId;
        return Number.isInteger(id) && id >= 0 ? (estilosCargados[id] || null) : null;
    }

    function mapaCombinaciones() {
        const inicios = new Map();
        const omitidas = new Set();
        combinacionesCargadas.forEach((rango) => {
            inicios.set(`${rango.s.r}:${rango.s.c}`, {
                rowSpan: rango.e.r - rango.s.r + 1,
                colSpan: rango.e.c - rango.s.c + 1
            });
            for (let fila = rango.s.r; fila <= rango.e.r; fila += 1) {
                for (let columna = rango.s.c; columna <= rango.e.c; columna += 1) {
                    if (fila !== rango.s.r || columna !== rango.s.c) omitidas.add(`${fila}:${columna}`);
                }
            }
        });
        return { inicios, omitidas };
    }

    const COLORES_INDICE = {
        0: "000000", 1: "FFFFFF", 2: "FF0000", 3: "00FF00",
        4: "0000FF", 5: "FFFF00", 6: "FF00FF", 7: "00FFFF",
        8: "000000", 9: "FFFFFF", 10: "FF0000", 11: "00FF00",
        12: "0000FF", 13: "FFFF00", 14: "FF00FF", 15: "00FFFF",
        16: "800000", 17: "008000", 18: "000080", 19: "808000",
        20: "800080", 21: "008080", 22: "C0C0C0", 23: "808080",
        24: "9999FF", 25: "993366", 26: "FFFFCC", 27: "CCFFFF",
        28: "660066", 29: "FF8080", 30: "0066CC", 31: "CCCCCC",
        32: "000080", 33: "FF00FF", 34: "FFFF00", 35: "00FFFF",
        36: "800080", 37: "800000", 38: "008080", 39: "0000FF",
        40: "00CCFF", 41: "CCFFFF", 42: "CCFFCC", 43: "FFFF99",
        44: "99CCFF", 45: "FF99CC", 46: "CC99FF", 47: "FFCC99",
        48: "3366FF", 49: "33CCCC", 50: "99CC00", 51: "FFCC00",
        52: "FF9900", 53: "FF6600", 54: "666699", 55: "969696",
        56: "003366", 57: "339966", 58: "003300", 59: "333300",
        60: "993300", 61: "993366", 62: "333399", 63: "333333"
    };

    const COLORES_TEMA = {
        0: "FFFFFF",
        1: "000000",
        2: "E7E6E6",
        3: "44546A",
        4: "4472C4",
        5: "ED7D31",
        6: "A5A5A5",
        7: "FFC000",
        8: "5B9BD5",
        9: "70AD47",
        10: "0563C1",
        11: "954F72"
    };

    function hexNormalizado(valor) {
        const limpio = String(valor || "").replace(/[^0-9a-f]/gi, "");
        if (limpio.length >= 6) return limpio.slice(-6).toUpperCase();
        return null;
    }

    function aplicarTint(hex, tint) {
        if (!hex || !Number.isFinite(tint) || tint === 0) return hex;
        const canales = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16));
        const ajustados = canales.map((canal) => {
            const valor = tint > 0
                ? canal + (255 - canal) * tint
                : canal * (1 + tint);
            return Math.max(0, Math.min(255, Math.round(valor)));
        });
        return ajustados.map((n) => n.toString(16).padStart(2, "0")).join("").toUpperCase();
    }

    function colorCss(color) {
        if (!color || color.auto) return null;
        let hex = hexNormalizado(color.rgb);
        if (!hex && Number.isInteger(color.indexed)) hex = COLORES_INDICE[color.indexed] || null;
        if (!hex && Number.isInteger(color.theme)) hex = COLORES_TEMA[color.theme] || null;
        if (!hex) return null;
        hex = aplicarTint(hex, Number(color.tint));
        return `#${hex}`;
    }

    function estiloBordeCss(borde) {
        if (!borde?.style) return null;
        const estilos = {
            hair: ["1px", "solid"],
            thin: ["1px", "solid"],
            medium: ["2px", "solid"],
            thick: ["3px", "solid"],
            double: ["3px", "double"],
            dashed: ["1px", "dashed"],
            dotted: ["1px", "dotted"],
            dashDot: ["1px", "dashed"],
            dashDotDot: ["1px", "dashed"],
            mediumDashed: ["2px", "dashed"],
            mediumDashDot: ["2px", "dashed"],
            mediumDashDotDot: ["2px", "dashed"]
        };
        const [ancho, tipo] = estilos[borde.style] || ["1px", "solid"];
        return `${ancho} ${tipo} ${colorCss(borde.color) || "#cfcfcf"}`;
    }

    function aplicarFuente(elemento, font) {
        if (!font) return;
        const color = colorCss(font.color);
        if (color) elemento.style.color = color;
        if (font.name) elemento.style.fontFamily = `"${String(font.name).replaceAll('"', "")}", Arial, sans-serif`;
        if (Number.isFinite(font.sz)) elemento.style.fontSize = `${Math.max(6, font.sz)}pt`;
        if (Object.prototype.hasOwnProperty.call(font, "bold")) elemento.style.fontWeight = font.bold ? "700" : "400";
        if (Object.prototype.hasOwnProperty.call(font, "italic")) elemento.style.fontStyle = font.italic ? "italic" : "normal";
        const decoraciones = [];
        if (font.underline) decoraciones.push("underline");
        if (font.strike) decoraciones.push("line-through");
        if (decoraciones.length) elemento.style.textDecoration = decoraciones.join(" ");
    }

    function aplicarEstiloCelda(elemento, estilo) {
        if (!estilo) return;

        const fill = estilo.fill;
        if (fill) {
            const patron = String(fill.patternType || "").toLowerCase();
            const fondo = colorCss(fill.fgColor) || colorCss(fill.bgColor);
            if (fondo && patron !== "none") elemento.style.backgroundColor = fondo;
        }

        aplicarFuente(elemento, estilo.font);

        const alineacion = estilo.alignment;
        if (alineacion) {
            if (["left", "center", "right", "justify"].includes(alineacion.horizontal)) {
                elemento.style.textAlign = alineacion.horizontal;
            }
            if (["top", "center", "bottom"].includes(alineacion.vertical)) {
                elemento.style.verticalAlign = alineacion.vertical === "center" ? "middle" : alineacion.vertical;
            }
            if (alineacion.wrapText) {
                elemento.style.whiteSpace = "pre-wrap";
                elemento.style.overflowWrap = "break-word";
            } else {
                elemento.style.whiteSpace = "nowrap";
            }
            if (Number.isFinite(alineacion.indent) && alineacion.indent > 0) {
                elemento.style.paddingLeft = `${4 + alineacion.indent * 8}px`;
            }
        }

        const border = estilo.border;
        if (border) {
            ["left", "right", "top", "bottom"].forEach((lado) => {
                const valor = estiloBordeCss(border[lado]);
                if (valor) elemento.style[`border${lado[0].toUpperCase()}${lado.slice(1)}`] = valor;
            });
        }
    }

    function dibujarContenidoCelda(elemento, datos) {
        const runs = Array.isArray(datos?.runs) ? datos.runs : [];
        if (!runs.length) {
            elemento.textContent = datos?.valor || "";
            return;
        }

        let agregados = 0;
        runs.forEach((run) => {
            const texto = String(run?.texto ?? "");
            if (!texto) return;
            const span = document.createElement("span");
            span.textContent = texto;
            aplicarFuente(span, run?.font || null);
            elemento.appendChild(span);
            agregados += 1;
        });

        if (!agregados) elemento.textContent = datos?.valor || "";
    }

    function anchoColumnaPx(columna) {
        if (!columna) return 72;
        if (Number.isFinite(columna.wpx) && columna.wpx > 0) return Math.max(2, columna.wpx);
        if (Number.isFinite(columna.wch) && columna.wch > 0) return Math.max(2, Math.round(columna.wch * 7 + 5));
        if (Number.isFinite(columna.width) && columna.width > 0) return Math.max(2, Math.round(columna.width * 7 + 5));
        return 72;
    }

    function letraColumna(indice) {
        let numero = indice + 1;
        let letras = "";
        while (numero > 0) {
            numero -= 1;
            letras = String.fromCharCode(65 + numero % 26) + letras;
            numero = Math.floor(numero / 26);
        }
        return letras;
    }

    function altoFilaPx(fila) {
        if (!fila) return null;
        if (Number.isFinite(fila.hpx) && fila.hpx > 0) return fila.hpx;
        if (Number.isFinite(fila.hpt) && fila.hpt > 0) return Math.round(fila.hpt * 96 / 72);
        return null;
    }

    function actualizarPaginacion() {
        const anterior = $("libro-reserva-pagina-anterior");
        const siguiente = $("libro-reserva-pagina-siguiente");
        const estado = $("libro-reserva-pagina-estado");
        if (!rangoCargado) {
            if (anterior) anterior.disabled = true;
            if (siguiente) siguiente.disabled = true;
            if (estado) estado.textContent = "";
            return;
        }
        const filas = rangoCargado.e.r - rangoCargado.s.r + 1;
        const paginas = Math.max(1, Math.ceil(filas / FILAS_POR_PAGINA));
        paginaActual = Math.min(Math.max(0, paginaActual), paginas - 1);
        const filaInicio = rangoCargado.s.r + paginaActual * FILAS_POR_PAGINA + 1;
        const filaFin = Math.min(rangoCargado.e.r + 1, filaInicio + FILAS_POR_PAGINA - 1);
        if (anterior) anterior.disabled = paginaActual === 0;
        if (siguiente) siguiente.disabled = paginaActual >= paginas - 1;
        if (estado) estado.textContent = `Filas ${filaInicio.toLocaleString("es-CL")}–${filaFin.toLocaleString("es-CL")} de ${(rangoCargado.e.r + 1).toLocaleString("es-CL")}`;
    }

    function resaltarCambios(anterior, nueva) {
        const firma = celda => [celda.innerHTML, celda.style.backgroundColor, celda.style.color,
            celda.style.fontWeight, celda.rowSpan, celda.colSpan].join("|");
        const celdas = tabla => tabla.querySelectorAll("td[data-fila][data-columna]");
        const clave = td => td.dataset.fila + ":" + td.dataset.columna;
        const antes = new Map();
        for (const td of celdas(anterior)) antes.set(clave(td), firma(td));
        const reducir = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
        for (const td of celdas(nueva)) {
            const previo = antes.get(clave(td));
            if (previo === firma(td) || (previo == null && !td.textContent.trim())) continue;
            const marca = "inset 0 0 0 3px #9a244b, inset 0 0 0 5px #ffe2a6";
            td.animate?.([{boxShadow:marca}, {boxShadow:marca,offset:reducir ? 1 : 0.7},
                {boxShadow:"none"}], 5500);
        }
    }

    function dibujarPagina(vista) {
        if (!hojaCargada || !rangoCargado) return;
        const rango = rangoCargado;
        const columnas = rango.e.c - rango.s.c + 1;
        const filas = rango.e.r - rango.s.r + 1;
        if (columnas > MAX_COLUMNAS_VISOR) {
            mostrarVacio(
                "Hoja demasiado ancha para una vista segura",
                `“${hojaActual}” contiene ${columnas.toLocaleString("es-CL")} columnas. No se dibujó para evitar congelar el equipo.`
            );
            return;
        }

        actualizarPaginacion();
        const filaInicio = rango.s.r + paginaActual * FILAS_POR_PAGINA;
        const filaFin = Math.min(rango.e.r, filaInicio + FILAS_POR_PAGINA - 1);
        const { inicios, omitidas } = mapaCombinaciones();

        const tabla = document.createElement("table");
        tabla.className = "libro-reserva-tabla libro-reserva-tabla--fiel";
        tabla.setAttribute("aria-label", `Hoja ${hojaActual}`);

        const grupoColumnas = document.createElement("colgroup");
        const columnaNumeros = document.createElement("col");
        columnaNumeros.className = "sites-libro-gutter";
        columnaNumeros.style.width = "42px";
        grupoColumnas.appendChild(columnaNumeros);
        for (let columna = rango.s.c; columna <= rango.e.c; columna += 1) {
            const col = document.createElement("col");
            const config = columnasCargadas[columna];
            const ancho = anchoColumnaPx(config);
            col.style.width = `${ancho}px`;
            col.style.minWidth = `${ancho}px`;
            if (config?.hidden) {
                col.style.width = "0px";
                col.style.minWidth = "0px";
                col.style.visibility = "collapse";
            }
            grupoColumnas.appendChild(col);
        }
        tabla.appendChild(grupoColumnas);

        const cabecera = document.createElement("thead");
        const filaCabecera = document.createElement("tr");
        const esquina = document.createElement("th");
        esquina.className = "sites-libro-corner";
        esquina.setAttribute("aria-label", "Número de fila y columna");
        filaCabecera.appendChild(esquina);
        for (let columna = rango.s.c; columna <= rango.e.c; columna += 1) {
            const encabezado = document.createElement("th");
            encabezado.className = "sites-libro-colhead";
            encabezado.scope = "col";
            encabezado.textContent = letraColumna(columna);
            filaCabecera.appendChild(encabezado);
        }
        cabecera.appendChild(filaCabecera);
        tabla.appendChild(cabecera);

        const cuerpo = document.createElement("tbody");

        for (let fila = filaInicio; fila <= filaFin; fila += 1) {
            const tr = document.createElement("tr");
            const configFila = filasCargadas[fila];
            const alto = altoFilaPx(configFila);
            if (alto) tr.style.height = `${alto}px`;
            if (configFila?.hidden) tr.hidden = true;

            const numeroFila = document.createElement("th");
            numeroFila.className = "sites-libro-rowhead";
            numeroFila.scope = "row";
            numeroFila.textContent = String(fila + 1);
            tr.appendChild(numeroFila);

            for (let columna = rango.s.c; columna <= rango.e.c; columna += 1) {
                const clave = `${fila}:${columna}`;
                if (omitidas.has(clave)) continue;

                const celda = document.createElement("td");
                const datos = celdaCargada(fila, columna);
                celda.dataset.fila = String(fila);
                celda.dataset.columna = String(columna);
                dibujarContenidoCelda(celda, datos);
                aplicarEstiloCelda(celda, estiloCelda(fila, columna));
                if (columna === rango.s.c) {
                    celda.classList.add('libro-reserva-primaria-fija');
                    if (!celda.style.backgroundColor || celda.style.backgroundColor === 'transparent') celda.style.backgroundColor = '#fff';
                }

                const union = inicios.get(clave);
                if (union) {
                    if (union.rowSpan > 1) celda.rowSpan = Math.min(union.rowSpan, filaFin - fila + 1);
                    if (union.colSpan > 1) celda.colSpan = union.colSpan;
                }
                tr.appendChild(celda);
            }
            cuerpo.appendChild(tr);
        }

        tabla.appendChild(cuerpo);
        const visor = $("libro-reserva-visor");
        if (!visor) return;
        const anterior = vista && paginaActual === vista.pagina && visor.querySelector("table");
        const top = visor.scrollTop, left = visor.scrollLeft;
        if (anterior) resaltarCambios(anterior, tabla);
        visor.replaceChildren(tabla);
        instalarZoomLibro(visor, tabla);
        visor.scrollTo({ top: anterior ? top : 0, left: anterior ? left : 0, behavior: "instant" });
        const meta = $("libro-reserva-meta");
        if (meta) {
            meta.textContent = `${libroIndice.SheetNames.length} hojas detectadas · “${hojaActual}” · ${filas.toLocaleString("es-CL")} filas × ${columnas.toLocaleString("es-CL")} columnas · formato visual del XLSX`;
        }
        actualizarPieVisor();
    }

    async function renderizarHoja(nombre, vista) {
        if (informeReadonly) return;
        if (!archivoBuffer || !nombre) return;
        const miRender = ++renderId;
        hojaActual = nombre;
        actualizarPieVisor();
        if (!vista) mostrarCargando(`Abriendo “${nombre}” y recuperando su formato…`);

        try {
            const resultado = await leerEnSegundoPlano("hoja", nombre);
            if (miRender !== renderId || !archivoBuffer) return;
            if (!resultado?.rango) {
                mostrarVacio("Hoja vacía", `“${nombre}” no contiene celdas visibles.`);
                return;
            }

            hojaCargada = new Map((resultado.celdas || []).map((celda) => [
                `${celda.r}:${celda.c}`,
                {
                    valor: celda.valor || "",
                    estiloId: Number(celda.estiloId),
                    runs: Array.isArray(celda.runs) ? celda.runs : null
                }
            ]));
            estilosCargados = resultado.estilos || [];
            columnasCargadas = resultado.columnas || [];
            filasCargadas = resultado.filas || [];
            combinacionesCargadas = resultado.combinaciones || [];
            rangoCargado = resultado.rango;
            paginaActual = vista?.pagina ?? 0;
            dibujarPagina(vista);
        } catch (error) {
            if (miRender !== renderId) return;
            if (!informeReadonly) console.error("LIBRO RESERVA · No fue posible abrir la hoja:", error);
            mostrarVacio("No fue posible mostrar esta hoja", "El archivo puede estar protegido, dañado o usar una característica no compatible.");
        }
    }

    async function cargarArchivo(archivo, restaurado = false, origen = "manual", avisarActualizacion = true) {
        if (!archivo) return;
        if (!/\.xlsx$/i.test(archivo.name)) {
            mostrarVacio("Formato no compatible", "Selecciona una copia descargada en formato .xlsx.");
            return;
        }

        const vista = origen === "google" && hojaActual && $("libro-reserva-visor")?.querySelector?.("table")
            ? {nombre:hojaActual, pagina:paginaActual} : null;
        const sesion = memoriaMovil();
        limpiarMemoria(Boolean(vista));
        const cargaId = ++operacionLibro;
        if ($("libro-reserva-quitar")) $("libro-reserva-quitar").disabled = false;
        if (!vista) mostrarCargando("Leyendo la copia local del libro…");
        try {
            const buffer = await archivo.arrayBuffer();
            if (cargaId !== operacionLibro) return;
            archivoBuffer = buffer;
            archivoNombre = archivo.name;
            // Huella de bytes; no altera el XLSX ni su interpretación semántica.
            let digest = null;
            try { digest = window.crypto?.subtle ? await window.crypto.subtle.digest('SHA-256', buffer) : null; }
            catch (_) { /* La lectura sigue disponible; las resoluciones fallan cerradas sin huella. */ }
            if (cargaId !== operacionLibro) return;
            archivoVersion = digest ? Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('') : null;
            const indice = await leerEnSegundoPlano("indice");
            if (cargaId !== operacionLibro) return;
            libroIndice = {
                SheetNames: indice.nombres || [],
                Workbook: { Sheets: indice.hojas || [] }
            };
            if (!libroIndice.SheetNames?.length) throw new Error("El archivo no contiene hojas");
            actualizarDescarga();
            let estadoLocal = "";
            let actualizacion = false;
            if (persistenciaLocal) {
                persistenciaConfirmada = restaurado;
                estadoLocal = " · copia local restaurada";
                if (!restaurado) {
                    actualizarEstado(archivoNombre, "Guardando copia en este navegador…");
                    try {
                        const guardado = await copiaLocal("guardar", { nombre: archivoNombre, buffer,
                            version: archivoVersion, guardado_en: new Date().toISOString() });
                        actualizacion = guardado.actualizacion;
                        if (cargaId === operacionLibro) persistenciaConfirmada = true;
                        estadoLocal = " · guardado en este navegador";
                    } catch (_) {
                        if (cargaId !== operacionLibro) return;
                        // A failed transaction leaves both previous snapshots intact.
                        estadoLocal = " · NO guardado: al recargar volverá la copia previamente guardada. Libera espacio y vuelve a cargar el XLSX";
                    }
                    if (cargaId !== operacionLibro) return;
                }
            }
            if (sesion) {
                comprobarSesionMovil(sesion);
                if (sesion.actual) {
                    if (archivoVersion && sesion.actual.version) actualizacion = archivoVersion !== sesion.actual.version;
                    else {
                        const a = new Uint8Array(sesion.actual.buffer), b = new Uint8Array(buffer);
                        actualizacion = a.length !== b.length || a.some((v,i) => v !== b[i]);
                    }
                    if (actualizacion) sesion.anterior = sesion.actual;
                }
                sesion.actual = {buffer, version: archivoVersion};
            }
            poblarSelector(vista?.nombre);
            const quitar = $("libro-reserva-quitar");
            if (quitar) quitar.disabled = false;
            actualizarEstado(
                archivoNombre,
                `${bytesLegibles(archivo.size)} · leído localmente ${fechaHoraActual()}${estadoLocal}`
            );
            void actualizarMemoriaVisual();
            notificarVistaLibro(origen, true, restaurado, !avisarActualizacion);
            const mismaHoja = vista && hojaActual === vista.nombre;
            if (mismaHoja) await renderizarHoja(hojaActual, vista);
            else renderizarHoja(hojaActual);
            if (cargaId !== operacionLibro) return;
            const consultaAbierta = window.HAIKU_ASISTENTE?.abierta?.() === true ||
                document.getElementById("haiku-asistente-panel")?.hidden === false;
            const parVigente = () => persistenciaConfirmada || (sesion && sesion === memoriaMovil() && sesion.actual?.buffer === buffer);
            if ((avisarActualizacion || consultaAbierta) && !restaurado && actualizacion && parVigente()) {
                const cargaGoogle = origen === "google";
                const detalle = {
                    generacion:cargaId,
                    nombre:archivoNombre,
                    tenia_anterior:true,
                    carga_manual:!cargaGoogle,
                    carga_automatica:cargaGoogle,
                    origen:cargaGoogle ? "google" : "manual"
                };
                // Siguiente tarea: cargarArchivo y listo() pueden finalizar antes del consumidor.
                setTimeout(() => {
                    if (cargaId === operacionLibro && parVigente() && libroIndice) {
                        window.dispatchEvent(new CustomEvent("haiku:libro-version-cargada", {detail:detalle}));
                    }
                }, 0);
            }
        } catch (error) {
            if (cargaId !== operacionLibro) return;
            if (!informeReadonly) console.error("LIBRO RESERVA · Archivo no válido:", error);
            limpiarMemoria();
            mostrarVacio("No fue posible leer el archivo", "Verifica que sea la copia XLSX correcta e inténtalo otra vez.");
            if (persistenciaLocal) {
                actualizarEstado("No fue posible leer el archivo", "La copia guardada anteriormente no se reemplazó. Puedes quitarla con el botón.");
                $("libro-reserva-quitar").disabled = false;
            }
            void actualizarMemoriaVisual();
            notificarVistaLibro("error", false);
        }
    }

    function asegurarCssFidelidad() {
        if (document.getElementById("haiku-libro-reserva-fidelidad-v1")) return;
        const link = document.createElement("link");
        link.id = "haiku-libro-reserva-fidelidad-v1";
        link.rel = "stylesheet";
        link.href = `css/supabase-libro-reserva-fidelidad-v1.css${VERSION_QUERY}`;
        document.head.appendChild(link);
    }

    function leerConsulta(buffer, nombre, tipo, conservar = false) {
        const copia = buffer.slice(0);
        const worker = new Worker(`js/supabase-libro-reserva-worker-v1.js${VERSION_QUERY}`);
        return new Promise((resolve, reject) => {
            const cancelar = () => terminar(new Error("El Libro cambió durante la consulta. Vuelve a preguntar."));
            const timer = setTimeout(() => terminar(new Error("La lectura tardó demasiado. Intenta una hoja más pequeña.")), 90000);
            function terminar(error, value) {
                clearTimeout(timer);
                if (!conservar) window.removeEventListener("haiku:libro-cambio", cancelar);
                worker.terminate();
                if (error) reject(error); else resolve(value);
            }
            if (!conservar) window.addEventListener("haiku:libro-cambio", cancelar, { once: true });
            worker.onmessage = event => event.data?.ok ? terminar(null, event.data.resultado) : terminar(new Error(event.data?.error || "No se pudo interpretar la hoja."));
            worker.onerror = () => terminar(new Error("No se pudo iniciar el lector del Libro."));
            worker.postMessage({ id: 1, tipo, nombreHoja: nombre, nombresHojas: ["huellas","semantica_lote"].includes(tipo) ? nombre : undefined, buffer: copia }, [copia]);
        });
    }

    // Una consulta conserva sus bytes y metadatos hasta terminar. No congela el
    // visor ni la fuente oficial: las escrituras siguen validando la generación viva.
    async function crearLectura() {
        let carga;
        do { carga = cargaLista; await carga; } while (carga !== cargaLista);
        const sesion = memoriaMovil();
        if (!archivoBuffer || !libroIndice) throw new Error("Carga primero un XLSX en Libro de Reserva.");
        const actual = archivoBuffer, hojas = [...libroIndice.SheetNames];
        const estado = {nombre:archivoNombre,generacion:operacionLibro,version:archivoVersion,cargado:true};
        const persistido = persistenciaConfirmada;
        // Se encola antes de que una nueva carga pueda reemplazar el par persistido.
        const anterior = persistenciaLocal && persistido ? copiaLocal("leer_anterior") : Promise.resolve(sesion?.anterior);
        // Una consulta sólo del Libro actual no depende del almacenamiento anterior.
        const anteriorSeguro = anterior.then(registro => ({registro}), error => ({error}));
        let cola = Promise.resolve();
        const cache = new Map();
        const prefijo=`${estado.generacion}:`;
        for(const [key,value] of cacheConsultas)if(key.startsWith(prefijo+'actual:semantica:'))cache.set(key.slice(prefijo.length),value);
        const consultar = (nombre, version = "actual", tipo = "semantica") => {
            const tarea = cola.then(async () => {
                if (!["semantica", "semantica_lote", "buscar", "buscar_bove", "indice", "indice_nombres", "huellas"].includes(tipo)) throw new Error("Consulta no válida");
                if (!["actual", "anterior"].includes(version)) throw new Error("Versión no válida");
                comprobarSesionMovil(sesion);
                const key = `${version}:${tipo}:${JSON.stringify(nombre)}`;
                if (cache.has(key)) return structuredClone(cache.get(key));
                let buffer = actual, versionBytes = estado.version;
                if (version === "anterior") {
                    if (!persistenciaLocal && !sesion && ["indice", "indice_nombres", "huellas"].includes(tipo)) return null;
                    if (!persistido && !sesion) throw new Error("El Libro actual no está guardado; no se puede comparar con la versión anterior.");
                    const previo = await anteriorSeguro;
                    comprobarSesionMovil(sesion);
                    if (previo.error) throw previo.error;
                    buffer = previo.registro?.buffer;
                    versionBytes = previo.registro?.version;
                    if (!buffer) {
                        if (["indice", "indice_nombres", "huellas"].includes(tipo)) return null;
                        throw new Error("Todavía no hay un Libro anterior. Carga una versión diferente para compararlas.");
                    }
                }
                // La copia que era actual pasa a ser la anterior. Sus huellas
                // siguen siendo válidas para los mismos bytes y las mismas hojas.
                const claveHuellas = tipo === "huellas" && versionBytes && JSON.stringify([versionBytes, nombre]);
                if (claveHuellas && cacheHuellas.has(claveHuellas)) return structuredClone(cacheHuellas.get(claveHuellas));
                const resultado = await leerConsulta(buffer, nombre, tipo, true);
                comprobarSesionMovil(sesion);
                if (claveHuellas && estado.generacion === operacionLibro && nombre.every(hoja => resultado.huellas?.[hoja]?.sha256)) {
                    if (cacheHuellas.size >= MAX_CACHE_CONSULTAS) cacheHuellas.delete(cacheHuellas.keys().next().value);
                    cacheHuellas.set(claveHuellas, resultado);
                }
                const guardarCache=(clave,valor,semantica)=>{
                    if(cache.size>=MAX_CACHE_CONSULTAS&&!cache.has(clave))cache.delete(cache.keys().next().value);
                    cache.set(clave,valor);
                    if(version==='actual'&&semantica&&actual===archivoBuffer&&estado.generacion===operacionLibro){
                        if(cacheConsultas.size>=MAX_CACHE_CONSULTAS&&!cacheConsultas.has(prefijo+clave))cacheConsultas.delete(cacheConsultas.keys().next().value);
                        cacheConsultas.set(prefijo+clave,valor);
                    }
                };
                if(tipo==='semantica_lote')for(const data of resultado)guardarCache(`${version}:semantica:${JSON.stringify(data.hoja)}`,data,true);
                else guardarCache(key,resultado,tipo==='semantica');
                return structuredClone(resultado);
            });
            cola = tarea.catch(() => {});
            return tarea;
        };
        return Object.freeze({
            listo: () => Promise.resolve(), estado: () => ({...estado}), listarHojas: () => [...hojas],
            consultarHoja: consultar,
            consultarHojas: async (nombres, version = 'actual') => {
                comprobarSesionMovil(sesion);
                if (!['actual','anterior'].includes(version)) throw new Error('Versión no válida');
                const seleccion=[...new Set(nombres)],salida=new Map();
                const faltantes=seleccion.filter(h=>{
                    const key=`${version}:semantica:${JSON.stringify(h)}`;
                    if(cache.has(key)){salida.set(h,structuredClone(cache.get(key)));return false;}
                    return true;
                });
                for(let i=0;i<faltantes.length;i+=8){
                    for(const data of await consultar(faltantes.slice(i,i+8),version,'semantica_lote'))salida.set(data.hoja,data);
                }
                comprobarSesionMovil(sesion);
                return seleccion.map(h=>salida.get(h));
            },
            consultarIndice: (version = "actual") => version === "actual"
                ? Promise.resolve({ nombres: [...hojas] }) : consultar("", version, "indice_nombres"),
            consultarHuellas: (version = "actual", nombres = []) => consultar([...nombres], version, "huellas"),
            buscarHojas: nombre => consultar(nombre, "actual", "buscar"),
            buscarHojasBove: numero => consultar(numero, "actual", "buscar_bove")
        });
    }

    function consultarHoja(nombre, version = "actual", tipo = "semantica") {
        if (!["semantica", "buscar", "buscar_bove", "indice", "indice_nombres", "huellas"].includes(tipo)) return Promise.reject(new Error("Consulta no válida"));
        if (!["actual", "anterior"].includes(version)) return Promise.reject(new Error("Versión no válida"));
        const consulta = colaConsulta.then(async () => {
            await cargaLista;
            const sesion = memoriaMovil();
            const id = operacionLibro;
            if (!archivoBuffer || !libroIndice) throw new Error("Carga primero un XLSX en Libro de Reserva.");
            if (version === "anterior" && ["indice", "indice_nombres", "huellas"].includes(tipo) && !persistenciaLocal && !sesion) return null;
            if (version === "anterior" && !persistenciaConfirmada && !sesion) throw new Error("El Libro actual no está guardado; no se puede comparar con la versión anterior.");
            const key = `${id}:${version}:${tipo}:${JSON.stringify(nombre)}`;
            if (cacheConsultas.has(key)) return structuredClone(cacheConsultas.get(key));
            const registro = version === "anterior" && persistenciaLocal ? await copiaLocal("leer_anterior") : sesion?.anterior;
            if (id !== operacionLibro) throw new Error("El Libro cambió durante la consulta. Vuelve a preguntar.");
            if (version === "anterior" && !registro?.buffer) {
                if (["indice", "indice_nombres", "huellas"].includes(tipo)) return null;
                throw new Error("Todavía no hay un Libro anterior. Carga una versión diferente para compararlas.");
            }
            const resultado = await leerConsulta(version === "anterior" ? registro.buffer : archivoBuffer, nombre, tipo);
            comprobarSesionMovil(sesion);
            if (id !== operacionLibro) throw new Error("El Libro cambió durante la consulta.");
            if (cacheConsultas.size >= MAX_CACHE_CONSULTAS) cacheConsultas.delete(cacheConsultas.keys().next().value);
            cacheConsultas.set(key, resultado);
            return structuredClone(resultado);
        });
        colaConsulta = consulta.catch(() => {});
        return consulta;
    }

    function iniciar() {
        if (!$("seccion-libro-reserva") || window.HAIKU_LIBRO_RESERVA_V1) return;
        asegurarCssFidelidad();
        if (memoriaDeSesion) {
            window.addEventListener?.("haiku:memoria-fin-sesion", cerrarMemoriaMovil);
            window.addEventListener?.("haiku:auth-ready", () => {
                if (temporal && temporal.cuenta !== cuentaHistorial()) cerrarMemoriaMovil();
            });
        }
        window.HAIKU_LIBRO_RESERVA_V1 = Object.freeze({
            version: "1.5.0",
            memoriaPersistente: persistenciaLocal,
            memoriaDeSesion,
            modo: informeReadonly ? "informe-readonly-solo-memoria" : "archivo-local-solo-lectura-estilo-xlsx-richtext",
            limpiar: quitarLibro,
            listo: () => cargaLista,
            cargarDesdeGoogle: archivo => {
                cargaLista = cargarArchivo(archivo, false, "google");
                return cargaLista;
            },
            // Sólo carga: no inicia el informe automático ni certifica procedencia.
            cargarDesdeGoogleParaVerificacion: archivo => {
                cargaLista = cargarArchivo(archivo, false, "google", false);
                return cargaLista;
            },
            listarHojas: () => [...(libroIndice?.SheetNames || [])],
            consultarIndice: (version = "actual") => consultarHoja("", version, "indice_nombres"),
            consultarHuellas: (version = "actual", nombres = []) => consultarHoja([...nombres], version, "huellas"),
            leerCambiosDetectados,
            guardarCambiosDetectados,
            leerAvisosCancelacionCerrados: async () => persistenciaLocal ? await historialLocal("leer_cierres_cancelacion") : [...(memoriaMovil()?.cierres ?? cierresCancelacionSesion)],
            cerrarAvisoCancelacion: informeReadonly ? undefined : async firma => {
                if (persistenciaLocal) await historialLocal("cerrar_aviso_cancelacion", firma);
                else (memoriaMovil()?.cierres ?? cierresCancelacionSesion).add(firma);
            },
            consultarHoja,
            crearLectura,
            buscarHojas: nombre => consultarHoja(nombre, "actual", "buscar"),
            buscarHojasBove: numero => consultarHoja(numero, "actual", "buscar_bove"),
            estado: () => ({ nombre: archivoNombre, generacion: operacionLibro, version: archivoVersion, cargado: !!libroIndice })
        });

        configurarDescarga();
        limpiarMemoria();
        void actualizarMemoriaVisual();

        const cargar = $("libro-reserva-cargar");
        const entrada = $("libro-reserva-archivo");
        const selector = $("libro-reserva-hoja");
        const quitar = $("libro-reserva-quitar");
        const anterior = $("libro-reserva-pagina-anterior");
        const siguiente = $("libro-reserva-pagina-siguiente");

        cargar?.addEventListener("click", () => entrada?.click());
        entrada?.addEventListener("change", () => { cargaLista = cargarArchivo(entrada.files?.[0]); });
        selector?.addEventListener("change", () => renderizarHoja(selector.value));
        quitar?.addEventListener("click", quitarLibro);
        if (persistenciaLocal) cargaLista = restaurarLibro();
        anterior?.addEventListener("click", () => {
            if (paginaActual <= 0) return;
            paginaActual -= 1;
            dibujarPagina();
        });
        siguiente?.addEventListener("click", () => {
            if (!rangoCargado) return;
            const paginas = Math.ceil((rangoCargado.e.r - rangoCargado.s.r + 1) / FILAS_POR_PAGINA);
            if (paginaActual >= paginas - 1) return;
            paginaActual += 1;
            dibujarPagina();
        });
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", iniciar, { once: true });
    } else {
        iniciar();
    }
})();
