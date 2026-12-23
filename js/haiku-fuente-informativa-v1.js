import { reconciliar } from './haiku-fuente-sync-v1.js';
import { respuestasIniciales } from "./haiku-fuente-textos-v1.js";
import { nodo, boton, desplegableLector, presentarArchivo } from "./haiku-fuente-visores-v1.js?v=4";

const seccion = document.getElementById("seccion-fuente-informativa");
const buscar = selector => seccion.querySelector(selector);
const vista = buscar(".fuente-vista");
const entrada = buscar(".fuente-buscar");
const lista = buscar(".fuente-lista");
const visor = buscar(".fuente-visor");
const paneles = buscar(".fuente-paneles");
const indice = buscar(".fuente-indice");
const grupoCanales = indice.querySelector(".fuente-canales");
const selectorArchivos = desplegableLector("Archivos");
const lectura = nodo("dialog", null, "fuente-lectura");
lectura.setAttribute("aria-labelledby", "fuente-documento-titulo");
vista.append(lectura);
const estado = buscar(".fuente-estado");
const agregar = buscar("[data-fuente-agregar]");
const archivos = buscar("[data-fuente-archivos]");
const dialogo = buscar(".fuente-edicion");
const formulario = dialogo.querySelector("form");
const acceso = document.getElementById("fuente-acceso");
const requiereCuentaMovil = Boolean(acceso && new URLSearchParams(location.search).get("haku-mobile") === "1");
const menu = document.querySelector('[data-seccion="fuente-informativa"]');
const modos = [...seccion.querySelectorAll("[data-fuente-modo]")];
const canales = [...seccion.querySelectorAll("[data-fuente-canal]")];
// La misma búsqueda se usa en el menú de archivos y en la barra de respuestas.
const resultados=nodo('div',null,'fuente-resultados');
entrada.before(resultados);
resultados.append(entrada,lista);
lista.id='fuente-resultados-lista';
entrada.setAttribute('aria-controls',lista.id);
function desplegar(abierto){
    if(paneles.classList.contains('fuente-paneles-documentos')){
        lista.hidden=false;
        entrada.removeAttribute('aria-expanded');
        return;
    }
    lista.hidden=!abierto;
    entrada.setAttribute('aria-expanded',String(abierto));
}
entrada.addEventListener('focus',()=>desplegar(true));
entrada.addEventListener('click',()=>desplegar(true));
entrada.addEventListener('input',()=>desplegar(true));
resultados.addEventListener('keydown',e=>{
    if(modo!=='respuestas'||e.isComposing)return;
    if(e.key==='Escape'&&!lista.hidden){
        e.preventDefault();entrada.focus();desplegar(false);
    }else if((e.key==='ArrowDown'||e.key==='ArrowUp')&&e.target===entrada){
        e.preventDefault();
        if(lista.hidden){desplegar(true);return;}
        const items=coincidencias();
        const actual=items.findIndex(item=>item.id===seleccionado);
        const siguiente=actual<0?0:Math.max(0,Math.min(items.length-1,actual+(e.key==='ArrowDown'?1:-1)));
        if(items[siguiente]&&siguiente!==actual){
            seleccionado=items[siguiente].id;
            render(items);
            lista.querySelector('button[aria-current="true"]')?.scrollIntoView({block:'nearest'});
        }
    }else if(e.key==='Enter'&&e.target===entrada&&!lista.hidden){
        e.preventDefault();
        if(!e.repeat)lista.querySelector('button[aria-current="true"]')?.click();
    }
});
function cerrarResultados(e){
    if(!lista.hidden&&!resultados.contains(e.target))desplegar(false);
}
document.addEventListener('pointerdown',cerrarResultados,true);
document.addEventListener('focusin',cerrarResultados,true);
const etiquetas = {whatsapp:"WhatsApp",meta:"Meta",comentarios:"Comentarios de anuncios",publicaciones:"Publicaciones"};
const formatos = {pdf:"PDF",docx:"Word",xlsx:"Excel"};
const formatosMime = {
    pdf:"application/pdf",
    docx:"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    xlsx:"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};
const imagenes = new Set(["image/jpeg","image/png","image/webp","image/gif"]);
const formato = archivo => archivo.name.split(".").pop().toLowerCase();
const identidad = () => {
    const id = window.haikuSesion?.auth?.id;
    return requiereCuentaMovil && id !== window.HAIKU_FUENTE_CUENTA_V1 ? undefined : id;
};
const buscarTexto = texto => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
const mib = 1024 * 1024;
let usuario, conexion, filas = [], seleccionado, respuestaEditada, recursos;
let modo = "respuestas", canal = "whatsapp", versionUsuario = 0;
let estadoTimer;

function mostrarEstado(texto) {
    clearTimeout(estadoTimer);
    estado.textContent = texto;
    estadoTimer = setTimeout(() => { estado.textContent = ""; }, 6500);
}

function abrirBase() {
    if (!conexion) conexion = new Promise((resolve, reject) => {
        const solicitud = indexedDB.open("haiku-fuente-informativa", 1);
        solicitud.onupgradeneeded = () => {
            const almacen = solicitud.result.createObjectStore("contenido", {keyPath:["usuario","id"]});
            almacen.createIndex("usuario","usuario");
        };
        solicitud.onsuccess = () => resolve(solicitud.result);
        solicitud.onerror = () => reject(solicitud.error);
    }).catch(error => { conexion = null; throw error; });
    return conexion;
}

async function operar(modoDB, accion) {
    const base = await abrirBase();
    return new Promise((resolve,reject) => {
        const transaccion = base.transaction("contenido", modoDB);
        const resultado = accion(transaccion.objectStore("contenido"));
        transaccion.oncomplete = () => resolve(resultado?.result);
        transaccion.onabort = () => reject(transaccion.error);
        transaccion.onerror = () => reject(transaccion.error);
    });
}

async function cargar(cuenta = usuario) {
    const turno = versionUsuario;
    const datos = await operar("readonly", almacen => almacen.index("usuario").getAll(cuenta));
    if (turno !== versionUsuario) return false;
    filas = datos;
    render();
    return true;
}

function contextoVisor() {
    const abortar = new AbortController();
    const limpiar = [];
    return {
        get activo() { return !abortar.signal.aborted; },
        signal: abortar.signal,
        limpiar(accion) { if (this.activo) limpiar.push(accion); else accion(); },
        url(blob) {
            const url = URL.createObjectURL(blob);
            this.limpiar(() => URL.revokeObjectURL(url));
            return url;
        },
        worker(worker) { this.limpiar(() => worker.terminate()); return worker; },
        cerrar() { abortar.abort(); limpiar.forEach(accion => accion()); },
    };
}

function elementos() {
    const locales = filas.filter(fila => !fila.eliminada && (modo === "documentos" ? fila.archivo : fila.canal === canal));
    if (modo === "respuestas" && canal === "whatsapp") {
        const cambios = new Map(filas.map(fila => [fila.id, fila]));
        const originales = respuestasIniciales.map(fila => cambios.get(fila.id) || fila)
            .filter(fila => !fila.eliminada);
        return [...originales, ...locales.filter(fila => !respuestasIniciales.some(r => r.id === fila.id))];
    }
    return locales;
}

function coincidencias() {
    const consulta = buscarTexto(entrada.value.trim());
    if (modo === "respuestas") {
        // Los atajos pueden escribirse con o sin la barra inicial.
        const prefijo = consulta.replace(/^\//, "");
        return elementos().filter(item => buscarTexto(String(item.titulo ?? "").trim()).replace(/^\//, "").startsWith(prefijo));
    }
    return elementos().filter(item => buscarTexto([item.titulo,item.texto,item.formato].join(" ")).includes(consulta));
}

async function copiar(texto) {
    try {
        if (requiereCuentaMovil && window.HAIKU_MOVIL_COPIAR) await window.HAIKU_MOVIL_COPIAR(texto);
        else await navigator.clipboard.writeText(texto);
        mostrarEstado("Texto copiado.");
    } catch {
        const auxiliar = nodo("textarea");
        auxiliar.value = texto;
        auxiliar.style.position = "fixed";
        auxiliar.style.opacity = "0";
        vista.append(auxiliar);
        auxiliar.select();
        let copiado = false;
        try { copiado = document.execCommand("copy"); } catch {}
        auxiliar.remove();
        mostrarEstado(copiado ? "Texto copiado." : "Selecciona el texto de la vista y cópialo manualmente.");
    }
}

function botonCopiar(item) {
    const control = boton("", () => copiar(item.texto), "fuente-copia-fila");
    control.setAttribute("aria-label", "Copiar " + item.titulo);
    control.title = "Copiar texto";
    control.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 4H6a2 2 0 0 0-2 2v10"/></svg>';
    return control;
}

function mostrarLista(items) {
    lista.replaceChildren();
    for (const item of items) {
        const fila = nodo("div", null, "fuente-fila");
        const etiqueta = item.archivo ? formatos[item.formato] + " · " + item.titulo : item.titulo;
        const abrir = boton(etiqueta, () => {
            seleccionado = item.id;
            render(items, true);
            const foco = item.archivo ? selectorArchivos.menu.querySelector("summary")
                : entrada;
            foco?.focus({preventScroll:true});
            desplegar(false);
            if (item.archivo && matchMedia("(max-width: 700px)").matches) visor.scrollIntoView({block:"nearest"});
        });
        fila.append(abrir);
        const copia = item.texto ? botonCopiar(item) : null;
        if (copia) fila.append(copia);
        if (item.id === seleccionado) {
            if (modo === "respuestas" && copia) {
                copia.setAttribute("aria-current", "true");
                copia.setAttribute("aria-keyshortcuts", "Enter");
                copia.title = "Copiar texto (Enter)";
                copia.classList.add("fuente-primario");
            } else abrir.setAttribute("aria-current", "true");
        }
        lista.append(fila);
    }
    if (!items.length) {
        const aviso = entrada.value ? "No hay resultados para esa búsqueda."
            : modo === "documentos" ? "Agrega un PDF, Word (.docx) o Excel (.xlsx)." : "Aún no hay respuestas en este canal.";
        lista.append(nodo("p", aviso, "fuente-vacia"));
    }
}

function descarga(archivo, url, texto) {
    const enlace = nodo("a", texto, "fuente-descarga");
    enlace.download = archivo.name;
    enlace.href = url;
    return enlace;
}

async function borrar(item) {
    const cuenta = usuario, turno = versionUsuario;
    if (!cuenta || identidad() !== cuenta || !window.HAIKU_DIALOGOS) return;
    if (!await window.HAIKU_DIALOGOS.confirmar("¿Quitar «" + item.titulo + "» de tu cuenta y de los equipos sincronizados?",
        {contexto:"Fuente Informativa", accion:"Quitar", peligro:true})) return;
    if (cuenta !== usuario || identidad() !== cuenta || turno !== versionUsuario) return;
    const vigente = elementos().find(f => f.id === item.id);
    if (!vigente || vigente.eliminada || vigente.revision !== item.revision ||
        vigente.pendiente !== item.pendiente || seleccionado !== item.id) {
        mostrarEstado("El elemento cambió. Revísalo antes de quitarlo.");
        return;
    }
    try {
        await operar("readwrite", almacen => almacen.put({usuario:cuenta,id:item.id,eliminada:true,
            revision:item.revision,pendiente:crypto.randomUUID()}));
        if (cuenta === usuario && await cargar(cuenta)) { mostrarEstado("Elemento retirado."); sincronizarFuente(); }
    } catch {
        mostrarEstado("No se pudo quitar el elemento.");
    }
}

function ampliarDocumento(ampliar, devolverFoco = true) {
    if (lectura.open === ampliar) return;
    visor.querySelectorAll(".fuente-menu-lector[open]").forEach(menu => { menu.open = false; });
    const control = visor.querySelector("[data-fuente-ampliar]");
    const documento = visor.querySelector(".fuente-documento");
    const tope = documento?.scrollTop;
    const izquierda = documento?.scrollLeft;
    const borde = documento?.getBoundingClientRect().top;
    const parrafo = tope > 0 && [...documento.querySelectorAll(".fuente-pagina-word p")].find(p =>
        p.getBoundingClientRect().bottom > borde);
    const distancia = parrafo ? parrafo.getBoundingClientRect().top - borde : 0;
    if (ampliar) {
        lectura.append(visor);
        lectura.showModal();
    } else {
        lectura.close();
        paneles.append(visor);
    }
    if (control) {
        control.textContent = ampliar ? "Salir de pantalla completa" : "Pantalla completa";
        control.setAttribute("aria-pressed", String(ampliar));
        if (devolverFoco) control.focus({preventScroll:true});
    }
    if (documento) {
        if (parrafo) {
            documento.scrollTop += parrafo.getBoundingClientRect().top - documento.getBoundingClientRect().top - distancia;
        } else {
            documento.scrollTop = tope;
        }
        documento.scrollLeft = izquierda;
    }
}

lectura.addEventListener("cancel", evento => {
    evento.preventDefault();
    ampliarDocumento(false);
});

document.addEventListener("pointerdown", evento => {
    for (const menu of visor.querySelectorAll(".fuente-menu-lector[open]")) {
        if (!menu.contains(evento.target)) menu.open = false;
    }
});

visor.addEventListener("keydown", evento => {
    if (evento.key !== "Escape") return;
    const menu = visor.querySelector(".fuente-menu-lector[open]");
    if (!menu) return;
    evento.preventDefault();
    menu.open = false;
    menu.querySelector("summary").focus({preventScroll:true});
});

function mostrarVisor(item) {
    if (!item?.archivo) ampliarDocumento(false, false);
    recursos?.cerrar();
    const contexto = recursos = contextoVisor();
    visor.replaceChildren();
    const acciones = nodo("div", null, "fuente-acciones");
    const cabecera = nodo("div", null, "fuente-cabecera-visor");
    if (item) {
        const titulo = nodo("div");
        const nombre = nodo("h3", item.titulo);
        if (item.archivo) nombre.id = "fuente-documento-titulo";
        titulo.append(nodo("span", item.archivo ? formatos[item.formato] : etiquetas[item.canal], "fuente-tipo"), nombre);
        cabecera.append(titulo);
    }
    if (modo === "documentos") {
        selectorArchivos.menu.open = false;
        acciones.append(selectorArchivos.menu);
    }
    cabecera.append(acciones);
    if (item || modo === "documentos") visor.append(cabecera);
    if (!item) {
        visor.append(nodo("p", modo === "documentos" ? "Abre Archivos para agregar o seleccionar un documento."
            : "Selecciona una respuesta para ver y copiar el texto.", "fuente-vacia"));
        return;
    }
    if (item.archivo) {
        const blob = item.archivo.slice(0, item.archivo.size, formatosMime[item.formato]);
        const ampliar = boton(lectura.open ? "Salir de pantalla completa" : "Pantalla completa",
            () => ampliarDocumento(!lectura.open));
        ampliar.dataset.fuenteAmpliar = "";
        ampliar.setAttribute("aria-pressed", String(lectura.open));
        acciones.append(ampliar, descarga(item.archivo, contexto.url(blob), "Descargar"), boton("Quitar", () => borrar(item)));
        const lector = nodo("div", null, "fuente-lector");
        const documento = nodo("div", null, "fuente-documento");
        documento.tabIndex = 0;
        documento.setAttribute("role", "region");
        documento.setAttribute("aria-label", "Contenido del documento");
        const carga = nodo("p", "Abriendo documento…", "fuente-vacia");
        documento.append(carga);
        lector.append(documento);
        visor.append(lector);
        presentarArchivo(blob, item.formato, documento, contexto, acciones).then(() => carga.remove()).catch(() => {
            if (contexto.activo) documento.textContent = "No se pudo mostrar la vista previa. Puedes descargar el archivo desde aquí.";
        });
        return;
    }
    if (item.texto) {
        acciones.append(boton("Copiar texto", () => copiar(item.texto), "fuente-primario"));
        const texto = nodo("pre", item.texto, "fuente-texto");
        texto.tabIndex = 0;
        texto.setAttribute("aria-label", "Texto de " + item.titulo);
        visor.append(texto);
    }
    if (item.imagen) {
        const url = contexto.url(item.imagen);
        acciones.append(descarga(item.imagen, url, "Descargar imagen"));
        const imagen = nodo("img", null, "fuente-imagen");
        imagen.src = url;
        imagen.alt = "Imagen de " + item.titulo;
        visor.append(imagen);
    }
    acciones.append(boton("Editar", () => editar(item)), boton("Quitar", () => borrar(item)));
}

function render(items = coincidencias(), forzar = true, primero = false) {
    const previo = seleccionado;
    if (primero || !items.some(item => item.id === seleccionado)) seleccionado = items[0]?.id;
    mostrarLista(items);
    if (forzar || previo !== seleccionado) mostrarVisor(items.find(item => item.id === seleccionado));
}

function seleccionar(modoNuevo, canalNuevo = canal) {
    modo = modoNuevo;
    canal = canalNuevo;
    seleccionado = undefined;
    entrada.value = "";
    const docs = modo === "documentos";
    paneles.classList.toggle("fuente-paneles-documentos", docs);
    desplegar(false);
    if (docs) selectorArchivos.panel.append(indice);
    else paneles.prepend(indice);
    const etiqueta = docs ? "Buscar documento" : "Buscar respuesta o atajo";
    entrada.placeholder = etiqueta + "…";
    entrada.setAttribute("aria-label", etiqueta);
    grupoCanales.hidden = docs;
    agregar.textContent = docs ? "Agregar archivos" : canal === "publicaciones" ? "Nueva publicación" : "Nueva respuesta";
    modos.forEach(btn => btn.setAttribute("aria-pressed", String(btn.dataset.fuenteModo === modo)));
    canales.forEach(btn => btn.setAttribute("aria-pressed", String(btn.dataset.fuenteCanal === canal)));
    render();
}

function editar(item) {
    respuestaEditada = item;
    formulario.reset();
    buscar(".fuente-error-edicion").textContent = "";
    buscar("#fuente-edicion-titulo").textContent = item ? "Editar texto" : agregar.textContent;
    formulario.elements.titulo.value = item?.titulo ?? "";
    formulario.elements.texto.value = item?.texto ?? "";
    buscar(".fuente-borrar-imagen").hidden = !item?.imagen;
    dialogo.showModal();
}

formulario.addEventListener("submit", async evento => {
    evento.preventDefault();
    const cuenta = usuario;
    if (!cuenta) return;
    const campos = formulario.elements;
    const enviado = campos.imagen.files[0];
    const imagen = enviado || (!campos.borrarImagen.checked && respuestaEditada?.imagen) || null;
    const texto = campos.texto.value.trim();
    const titulo = campos.titulo.value.trim();
    const error = buscar(".fuente-error-edicion");
    if (enviado && (!imagenes.has(enviado.type) || enviado.size > 12 * mib)) {
        error.textContent = "Usa una imagen JPG, PNG, WebP o GIF de hasta 12 MB.";
        return;
    }
    if (!titulo || (!texto && !imagen)) {
        error.textContent = "Ingresa un título y agrega un texto o una imagen.";
        return;
    }
    const id = respuestaEditada?.id || crypto.randomUUID();
    const submit = formulario.querySelector('[type="submit"]');
    submit.disabled = true;
    try {
        await operar("readwrite", almacen => almacen.put({usuario:cuenta,id,canal,titulo,texto,imagen,revision:respuestaEditada?.revision,pendiente:crypto.randomUUID()}));
        if (cuenta !== usuario) return;
        entrada.value = "";
        seleccionado = id;
        dialogo.close();
        if (await cargar(cuenta)) { mostrarEstado("Guardado localmente. Sincronizando…"); sincronizarFuente(); }
    } catch {
        error.textContent = "No se pudo guardar. Revisa el espacio disponible del navegador.";
    } finally {
        submit.disabled = false;
    }
});

archivos.addEventListener("change", async () => {
    const cuenta = usuario;
    const elegidos = [...archivos.files];
    archivos.value = "";
    if (!cuenta || !elegidos.length) return;
    const validos = elegidos.filter(archivo => Object.hasOwn(formatos, formato(archivo)) && archivo.size > 0 && archivo.size <= 40 * mib);
    if (!validos.length) {
        mostrarEstado("Selecciona PDF, DOCX o XLSX de hasta 40 MB por archivo.");
        return;
    }
    const nuevos = validos.map(archivo => ({
        usuario:cuenta,
        id:crypto.randomUUID(),pendiente:crypto.randomUUID(),
        titulo:archivo.name,
        formato:formato(archivo),
        archivo,
    }));
    try {
        await operar("readwrite", almacen => nuevos.forEach(item => almacen.add(item)));
        if (cuenta !== usuario) return;
        if (modo === "documentos") {
            entrada.value = "";
            seleccionado = nuevos[0].id;
        }
        if (await cargar(cuenta)) mostrarEstado(`${nuevos.length} archivo(s) guardado(s).` +
            (nuevos.length < elegidos.length ? " Se omitieron los archivos inválidos o mayores a 40 MB." : ""));
        sincronizarFuente();
    } catch {
        mostrarEstado("No se pudieron guardar los archivos. Revisa el espacio del navegador.");
    }
});

let cerrarApuntes;
function sesion(id) {
    if (usuario === id) return;
    cerrarApuntes?.();
    ++versionUsuario;
    usuario = id;
    filas = [];
    ampliarDocumento(false, false);
    recursos?.cerrar();
    visor.replaceChildren();
    lista.replaceChildren();
    clearTimeout(estadoTimer);
    estado.textContent = "";
    respuestaEditada = undefined;
    formulario.reset();
    dialogo.close();
    if (menu) menu.hidden = !id;
    vista.hidden = !id;
    if (!id) return;
    seleccionar("respuestas", "whatsapp");
    cargar(id).then(ok=>{if(ok)sincronizarFuente();}).catch(() => mostrarEstado("No se pudo abrir el almacenamiento de este navegador."));
}

agregar.addEventListener("click", () => modo === "documentos" ? archivos.click() : editar());
buscar("[data-fuente-cancelar]").addEventListener("click", () => dialogo.close());
entrada.addEventListener("input", () => {
    const items = coincidencias();
    if (modo === "documentos") mostrarLista(items);
    else render(items, false, true);
});
modos.forEach(btn => btn.addEventListener("click", () => seleccionar(btn.dataset.fuenteModo)));
canales.forEach(btn => btn.addEventListener("click", () => seleccionar("respuestas", btn.dataset.fuenteCanal)));
function comprobarAcceso() {
    const id = identidad();
    if (acceso) {
        const otraCuenta = requiereCuentaMovil && window.haikuSesion?.auth?.id && window.HAIKU_FUENTE_CUENTA_V1 && !id;
        acceso.hidden = Boolean(id);
        acceso.querySelector("p").textContent = otraCuenta
            ? "Hay otra cuenta abierta. Inicia sesión con la misma cuenta que usas en la app."
            : "Inicia sesión en Haku para abrir Fuente Informativa.";
        acceso.querySelector("button").hidden = !otraCuenta;
    }
    sesion(id);
}

acceso?.querySelector("button").addEventListener("click", async event => {
    const boton = event.currentTarget;
    boton.disabled = true;
    try {
        const {error} = await window.haikuSupabase.auth.signOut({scope:"local"});
        if (error) throw error;
    } catch {
        acceso.querySelector("p").textContent = "No se pudo cerrar esta sesión. Inténtalo nuevamente.";
    } finally {
        boton.disabled = false;
    }
});
window.addEventListener("haiku:auth-ready", comprobarAcceso);
if (requiereCuentaMovil) window.addEventListener("haiku:fuente-cuenta-movil", comprobarAcceso);
window.haikuSupabase?.auth.onAuthStateChange((evento, session) => {
    if (evento === "SIGNED_OUT" || (usuario && evento === "SIGNED_IN" && session?.user?.id !== usuario)) {
        sesion(null);
        if (acceso) acceso.hidden = false;
    }
});
comprobarAcceso();

// The private workbook is independent of Fuente's per-browser document library.
const turnosButton = document.createElement('button');
turnosButton.type = 'button';
turnosButton.textContent = 'Turnos y masajes';
turnosButton.hidden = true;
turnosButton.setAttribute('aria-pressed','false');
buscar('.fuente-modos').append(turnosButton);
const turnosPanel = document.createElement('div');
turnosPanel.hidden = true;
turnosPanel.className='fuente-turnos';
paneles.after(turnosPanel);
function medirFuente(){
    if(!vista.getClientRects().length)return;
    const zona=paneles.hidden?turnosPanel:paneles;
    if(zona.hidden)return;
    const y=zona.getBoundingClientRect().top+window.scrollY;
    vista.style.setProperty('--fuente-alto',Math.max(320,Math.floor(innerHeight-y-8))+'px');
}
const medidasFuente=new ResizeObserver(medirFuente);
for(const zona of [vista,paneles,turnosPanel,buscar('.fuente-modos'),buscar('.fuente-encabezado')])medidasFuente.observe(zona);
window.addEventListener('resize',medirFuente);
const dispositivo = buscar('.fuente-dispositivo');
const avisoOriginal = dispositivo.textContent;
function verTurnos(on){
    turnosPanel.hidden = !on;
    paneles.hidden = on;
    dispositivo.textContent = on ? 'Copia privada editable · El Excel original se conserva sin cambios.' : avisoOriginal;
    turnosButton.setAttribute('aria-pressed',String(on));
    if(on) modos.forEach(b=>b.setAttribute('aria-pressed','false'));
}
modos.forEach(b=>b.addEventListener('click',()=>verTurnos(false)));
let turnoUsuario;
async function accesoTurnos(){
    const id=identidad();
    if(id===turnoUsuario && (!id||!turnosButton.hidden))return;
    turnoUsuario=id;
    if (!turnosPanel.hidden) verTurnos(false);
    turnosButton.hidden=true;
    turnosPanel.firstElementChild?.cleanup?.();
    turnosPanel.replaceChildren();
    if(!id||!window.haikuSupabase?.from)return;
    try{
        const {data}=await window.haikuSupabase.from('haiku_turnos_excel').select('revision').eq('propietario',id).maybeSingle();
        if(id===turnoUsuario&&data)turnosButton.hidden=false;
    }catch{}
}
turnosButton.onclick=async()=>{
    verTurnos(true);
    if(turnosPanel.firstElementChild?.tagName==='DIV')return turnosPanel.firstElementChild.refrescar?.();
    const host=document.createElement('div');
    turnosPanel.replaceChildren(host);
    host.textContent='Abriendo Turnos totales…';
    try {
        const editor=await import('./turnos-editor.js?v=7');
        if(host.isConnected)await editor.mount(host,turnoUsuario,window.haikuSupabase);
    }catch{
        if(host.isConnected){
            host.cleanup?.();
            host.remove();
            turnosPanel.textContent='No se pudo abrir la planilla. Comprueba tu conexión y vuelve a intentarlo. ';
            const retry=document.createElement('button');
            retry.type='button';
            retry.textContent='Reintentar';
            retry.onclick=()=>turnosButton.click();
            turnosPanel.append(retry);
        }
    }
};
window.addEventListener('haiku:auth-ready',accesoTurnos);
window.addEventListener('haiku:fuente-cuenta-movil',accesoTurnos);
menu?.addEventListener('click',accesoTurnos);
window.haikuSupabase?.auth.onAuthStateChange(event=>{
    if(event==='SIGNED_OUT'){
        turnoUsuario=undefined;
        turnosButton.hidden=true;
        turnosPanel.firstElementChild?.cleanup?.();
        turnosPanel.replaceChildren();
        verTurnos(false);
    }
});
accesoTurnos();

// Documentos personales separados de los archivos de consulta del navegador.
const wordBtn = nodo('button','Mis Word');
wordBtn.type = 'button';
wordBtn.setAttribute('aria-pressed','false');
turnosButton.before(wordBtn);
const wordPanel = nodo('div');
wordPanel.hidden = true;
turnosPanel.after(wordPanel);
let editorWord;
function ocultarWord() {
    editorWord?.ocultarMenu();
    wordPanel.hidden = true;
    wordBtn.setAttribute('aria-pressed','false');
}
cerrarApuntes = () => {
    editorWord?.cerrar();
    editorWord = null;
    wordPanel.replaceChildren();
    ocultarWord();
    paneles.hidden = false;
    dispositivo.textContent = avisoOriginal;
};
for (const boton of [...modos,turnosButton]) boton.addEventListener('click', ocultarWord);
wordBtn.onclick = async () => {
    const cuenta = usuario;
    if (!cuenta || identidad() !== cuenta) return;
    verTurnos(false);
    for (const b of modos) b.setAttribute('aria-pressed','false');
    paneles.hidden = true;
    wordBtn.setAttribute('aria-pressed','true');
    wordPanel.hidden = false;
    dispositivo.textContent = 'Documentos privados de tu cuenta.';
    if (editorWord) return editorWord.refrescar();
    wordPanel.textContent = 'Abriendo documentos…';
    try {
        const {montar} = await import('./haiku-word.js?v=8');
        if (usuario !== cuenta || editorWord) return;
        editorWord = montar(wordPanel,cuenta,window.haikuSupabase,identidad,wordBtn);
    } catch {
        if (usuario === cuenta) wordPanel.textContent = 'No se pudo abrir el editor. Pulsa Mis Word para reintentar.';
    }
};

// Store server acknowledgements only if this copy has not changed in another tab.
async function aplicarCambio(cuenta,id,previo,nuevo,copia) {
    await operar("readwrite",store=>{
        const req=store.get([cuenta,id]);
        req.onsuccess=()=>{
            const actual=req.result;
            if (Boolean(actual)!==Boolean(previo) || actual?.revision!==previo?.revision ||
                actual?.pendiente!==previo?.pendiente) {
                if(actual?.pendiente && previo?.pendiente && nuevo.revision===previo.pendiente && actual.revision===previo.revision)
                    store.put({...actual,revision:nuevo.revision});
                return;
            }
            if(copia) store.put(copia);
            store.put(nuevo);
        };
    });
}
let tareaFuente, repetirFuente=false;
function sincronizarFuente() {
    if(!usuario || usuario!==identidad())return;
    if(tareaFuente){repetirFuente=true;return tareaFuente;}
    const cuenta=usuario, turno=versionUsuario;
    const activo=()=>cuenta===usuario && turno===versionUsuario && identidad()===cuenta;
    tareaFuente=(async()=>{
        try {
            sincronizarBtn.disabled=true;
            sincronizarBtn.textContent='Sincronizando…';
            const locales=await operar('readonly',store=>store.index('usuario').getAll(cuenta));
            const resultado=await reconciliar({db:window.haikuSupabase, cuenta, locales, activo,
                aplicar:(...args)=>aplicarCambio(cuenta,...args)});
            if(!activo())return;
            const {errores,conflictos,subidas,recibidas}=resultado;
            const datos=await operar('readonly',store=>store.index('usuario').getAll(cuenta));
            if(!activo())return;
            const cambios=datos.length!==filas.length || datos.some((x,i)=>
                x.id!==filas[i]?.id || x.revision!==filas[i]?.revision || x.pendiente!==filas[i]?.pendiente);
            if(cambios) {
                filas=datos;
                if(!lectura.open)render();
            }
            sincronizarBtn.title=errores?'Hay cambios pendientes. Vuelve a intentar.':
                'Última sincronización '+new Date().toLocaleTimeString('es-CL');
            if(errores)mostrarEstado('Sincronización incompleta. Se conserva la copia local. Pulsa Reintentar.');
            else if(conflictos)mostrarEstado('Hay versiones diferentes. Revisa las respuestas y las copias antes de quitar alguna.');
            else if(subidas||recibidas)mostrarEstado('Sincronizado · '+subidas+' enviados · '+recibidas+' recibidos');
            return !errores;
        } catch {
            if(activo())mostrarEstado('Sin conexión con tu cuenta. Tus cambios locales siguen en este navegador.');
            return false;
        }
    })().then(ok=>{
        tareaFuente=null;
        sincronizarBtn.disabled=false;
        sincronizarBtn.textContent=ok||!activo()?'Sincronizar ahora':'Reintentar sincronización';
        if(repetirFuente){repetirFuente=false;return sincronizarFuente();}
        return ok;
    });
    return tareaFuente;
}
const sincronizarBtn=document.createElement('button');
sincronizarBtn.type='button';
sincronizarBtn.textContent='Sincronizar ahora';
buscar('.fuente-modos').append(sincronizarBtn);
async function actualizarFuente(manual=false) {
    if(!usuario||usuario!==identidad())return;
    if(manual)estado.textContent='';
    if(!wordPanel.hidden)await editorWord?.refrescar?.();
    if(!turnosPanel.hidden)await turnosPanel.firstElementChild?.refrescar?.();
    if(manual || (!paneles.hidden && !dialogo.open && !lectura.open)){
        const ok=await sincronizarFuente();
        if(manual && ok && !estado.textContent)mostrarEstado('Respuestas y documentos al día.');
    }
}
sincronizarBtn.onclick=()=>actualizarFuente(true);
function refrescarVisible(){
    if(!document.hidden && seccion.getClientRects().length)void actualizarFuente();
}
for(const evento of ['focus','online'])window.addEventListener(evento,refrescarVisible);
document.addEventListener('visibilitychange',refrescarVisible);
menu?.addEventListener('click',()=>setTimeout(refrescarVisible,100));
setInterval(refrescarVisible,20000);

