const wordNS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const relacionesNS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

export function nodo(tag, texto, clase) {
    const elemento = document.createElement(tag);
    if (texto != null) elemento.textContent = texto;
    if (clase) elemento.className = clase;
    return elemento;
}

export function boton(texto, accion, clase) {
    const elemento = nodo("button", texto, clase);
    elemento.type = "button";
    elemento.addEventListener("click", accion);
    return elemento;
}

let zipListo;
function cargarZip() {
    if (window.JSZip) return Promise.resolve(window.JSZip);
    if (!zipListo) zipListo = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = new URL("./turnos-jszip.min.js",import.meta.url);
        script.onload = () => window.JSZip ? resolve(window.JSZip) : reject(new Error("Lector Word no disponible."));
        script.onerror = () => reject(new Error("No se pudo cargar el lector Word."));
        document.head.append(script);
    }).catch(error => { zipListo = null; throw error; });
    return zipListo;
}

function xml(texto) {
    const arbol = new DOMParser().parseFromString(texto, "application/xml");
    if (arbol.querySelector("parsererror")) throw new Error("El documento contiene XML inválido.");
    return arbol;
}

const hijoWord = (elemento, nombre) => [...(elemento?.children || [])].find(hijo =>
    hijo.namespaceURI === wordNS && hijo.localName === nombre);
const atributoWord = (elemento, nombre = "val") => elemento?.getAttributeNS(wordNS, nombre) ?? null;
const normalizarTitulo = texto => texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
function formatoWord(props, tag) {
    const marca = hijoWord(props, tag);
    return marca && !["0","false","off","none"].includes(atributoWord(marca));
}

function esquemaWord(estilosXml) {
    const estilos = new Map();
    if (estilosXml) {
        for (const estilo of xml(estilosXml).getElementsByTagNameNS(wordNS, "style")) {
            if (atributoWord(estilo, "type") === "paragraph") estilos.set(atributoWord(estilo, "styleId"), estilo);
        }
    }

    function nivel(props) {
        const valor = atributoWord(hijoWord(props, "outlineLvl"));
        return /^[0-9]$/.test(valor ?? "") ? Number(valor) + 1 : null;
    }

    return parrafo => {
        const props = hijoWord(parrafo, "pPr");
        const directo = nivel(props);
        if (directo != null) return directo;
        let id = atributoWord(hijoWord(props, "pStyle"));
        const vistos = new Set();
        while (id && !vistos.has(id)) {
            vistos.add(id);
            const estilo = estilos.get(id);
            const heredado = nivel(hijoWord(estilo, "pPr"));
            if (heredado != null) return heredado;
            const nombre = atributoWord(hijoWord(estilo, "name")) ?? "";
            for (const candidato of [id, nombre]) {
                const clave = normalizarTitulo(candidato.trim());
                const encabezado = clave.match(/^(?:heading|titulo|encabezado)\s*([1-9])$/);
                if (encabezado) return Number(encabezado[1]);
                if (clave === "title" || clave === "titulo") return 1;
                if (clave === "subtitle" || clave === "subtitulo") return 2;
            }
            id = atributoWord(hijoWord(estilo, "basedOn"));
        }
        return null;
    };
}

function inferirNivel(parrafo, texto) {
    if (texto.length > 140) return null;
    if (/^paso\s+\d+\b/i.test(texto)) return 1;
    const palabras = texto.match(/\p{L}{2,}/gu) || [];
    if (palabras.length < 2 || !/\p{Lu}/u.test(texto)) return null;
    const tramos = [...parrafo.getElementsByTagNameNS(wordNS, "r")].filter(r =>
        [...r.getElementsByTagNameNS(wordNS, "t")].some(t => t.textContent.trim()));
    if (!tramos.length || !tramos.every(r => {
        const formato = hijoWord(r, "rPr");
        return formatoWord(formato, "b") || formatoWord(formato, "u");
    })) return null;
    const negritaSubrayada = tramos.every(r => {
        const formato = hijoWord(r, "rPr");
        return formatoWord(formato, "b") && formatoWord(formato, "u");
    });
    if (negritaSubrayada) return 1;
    return texto === texto.toLocaleUpperCase("es") ? 2 : null;
}

export function desplegableLector(etiqueta) {
    const menu = nodo("details", null, "fuente-menu-lector");
    const panel = nodo("div", null, "fuente-menu-contenido");
    menu.append(nodo("summary", etiqueta), panel);
    menu.addEventListener("toggle", () => {
        if (!menu.open) return;
        for (const otro of menu.parentElement?.querySelectorAll(".fuente-menu-lector[open]") ?? []) {
            if (otro !== menu) otro.open = false;
        }
    });
    return {menu, panel};
}

function agregarIndiceWord(host, titulos, acciones) {
    const lector=host.parentElement;
    const panel=nodo("aside",null,"fuente-indice-word");
    panel.id="fuente-esquema-docx";
    panel.setAttribute("aria-label","Índice del documento");
    const toggle=boton("Índice",()=>mostrar(panel.hidden));
    toggle.setAttribute("aria-controls",panel.id);
    const cerrar=boton("×",()=>{mostrar(false);toggle.focus({preventScroll:true});});
    cerrar.setAttribute("aria-label","Cerrar índice");
    const cabecera=nodo("div",null,"fuente-indice-cabecera");
    cabecera.append(nodo("strong","Índice"),cerrar);
    const nombre=nodo("strong",lector.closest(".fuente-visor").querySelector("h3")?.textContent||"Documento","fuente-nombre-word");
    nombre.title=nombre.textContent;
    panel.append(cabecera,nombre);
    lector.prepend(panel);
    acciones.insertBefore(toggle,acciones.children[1]);
    const flotante=()=>getComputedStyle(panel).position==="absolute";
    function mostrar(on){
        const borde=host.getBoundingClientRect().top;
        const visible=host.scrollTop>0 && [...host.querySelectorAll("p")].find(p=>p.getBoundingClientRect().bottom>borde);
        const y=visible && visible.getBoundingClientRect().top;
        panel.hidden=!on;
        toggle.setAttribute("aria-expanded",String(on));
        if(visible)host.scrollTop+=visible.getBoundingClientRect().top-y;
        if(on)seguir();
    }
    panel.onkeydown=e=>{
        if(e.key==="Escape"){e.preventDefault();e.stopPropagation();cerrar.click();}
    };
    const buscar = nodo("input", null, "fuente-buscar");
    buscar.type = "search";
    buscar.placeholder = "Buscar título…";
    buscar.setAttribute("aria-label", "Buscar título");
    const lista = nodo("nav", null, "fuente-titulos-word");
    lista.setAttribute("aria-label", "Títulos del documento");
    panel.append(buscar, lista);
    const repeticiones = new Map();
    let actual, destino;
    function marcar(control){
        if(actual===control)return;
        actual?.removeAttribute("aria-current");
        actual=control;
        actual.setAttribute("aria-current","location");
        if(panel.hidden||!lista.contains(actual))return;
        const r=actual.getBoundingClientRect(),zona=lista.getBoundingClientRect();
        if(r.top<zona.top)lista.scrollTop+=r.top-zona.top;
        else if(r.bottom>zona.bottom)lista.scrollTop+=r.bottom-zona.bottom;
    }
    function seguir(){
        if(panel.hidden||!filas.length)return;
        if(destino!=null && Math.abs(host.scrollTop-destino)<2)return;
        destino=null;
        const borde=host.getBoundingClientRect().top+36;
        let i=0,j=titulos.length;
        while(i<j){
            const m=(i+j)>>1;
            if(titulos[m].elemento.getBoundingClientRect().top<=borde)i=m+1;
            else j=m;
        }
        marcar(filas[Math.max(0,i-1)].control);
    }

    const filas = titulos.map(({elemento, texto, nivel}) => {
        const clave = normalizarTitulo(texto);
        const n = (repeticiones.get(clave) ?? 0) + 1;
        repeticiones.set(clave, n);
        const control = boton(n > 1 ? `${texto} (${n})` : texto, () => {
            marcar(control);
            if(flotante())mostrar(false);
            host.scrollTop+=elemento.getBoundingClientRect().top-host.getBoundingClientRect().top-14;
            destino=host.scrollTop;
            elemento.focus({preventScroll:true});
        });
        control.title=control.textContent;
        control.style.setProperty("--fuente-nivel", Math.min(nivel - 1, 3));
        return {clave, control};
    });

    function filtrar() {
        const consulta = normalizarTitulo(buscar.value.trim());
        const resultados = filas.filter(fila => fila.clave.includes(consulta));
        lista.replaceChildren(...resultados.map(fila => fila.control));
        if (!resultados.length) lista.append(nodo("p", "Sin títulos para esa búsqueda.", "fuente-vacia"));
    }
    buscar.addEventListener("input", filtrar);
    buscar.addEventListener("keydown", evento => {
        if (evento.key === "Enter") lista.querySelector("button")?.click();
    });
    filtrar();
    host.addEventListener("scroll",seguir,{passive:true});
    mostrar(!flotante());
}

async function verWord(archivo, host, recursos, acciones) {
    const JSZip = await cargarZip();
    const paquete = await JSZip.loadAsync(await archivo.arrayBuffer());
    const documento = paquete.file("word/document.xml");
    if (!documento) throw new Error("El archivo no contiene un documento Word.");
    const cuerpo = xml(await documento.async("string")).getElementsByTagNameNS(wordNS, "body")[0];
    if (!cuerpo) throw new Error("El documento Word no tiene contenido.");
    const leerNivel = esquemaWord(await paquete.file("word/styles.xml")?.async("string"));
    const parrafos = [];
    const rel = await paquete.file("word/_rels/document.xml.rels")?.async("string");
    const imagenes = new Map();
    if (rel) for (const ref of xml(rel).getElementsByTagNameNS("*", "Relationship")) {
        if (!ref.getAttribute("Type")?.endsWith("/image") || ref.getAttribute("TargetMode") === "External") continue;
        const destino = new URL(ref.getAttribute("Target"), "https://docx.invalid/word/document.xml");
        if (destino.origin !== "https://docx.invalid" || !destino.pathname.startsWith("/word/media/")) continue;
        imagenes.set(ref.getAttribute("Id"), destino.pathname.slice(1));
    }
    const mime = { jpg:"image/jpeg", jpeg:"image/jpeg", png:"image/png", webp:"image/webp", gif:"image/gif", bmp:"image/bmp" };
    const urls = new Map();

    async function imagen(id) {
        const ruta = imagenes.get(id);
        const tipo = mime[ruta?.split(".").pop().toLowerCase()];
        const contenido = ruta && paquete.file(ruta);
        if (!tipo || !contenido) return null;
        if (!urls.has(id)) urls.set(id, recursos.url(new Blob([await contenido.async("arraybuffer")], {type:tipo})));
        const img = nodo("img");
        img.alt = "Imagen del documento";
        img.src = urls.get(id);
        img.loading = "lazy";
        return img;
    }

    async function representar(origen, destino) {
        const nombre = origen.localName;
        if (nombre === "t") { destino.append(document.createTextNode(origen.textContent)); return; }
        if (nombre === "br" || nombre === "cr") { destino.append(nodo("br")); return; }
        if (nombre === "tab") { destino.append(document.createTextNode("\t")); return; }
        if (nombre === "blip" || nombre === "imagedata") {
            const img = await imagen(origen.getAttributeNS(relacionesNS, nombre === "blip" ? "embed" : "id"));
            if (img) destino.append(img);
            return;
        }
        if (["pPr","rPr","tblPr","trPr","tcPr","sectPr","del","instrText"].includes(nombre)) return;
        const tags = {p:"p", tbl:"table", tr:"tr", tc:"td"};
        let elemento;
        if (tags[nombre]) elemento = nodo(tags[nombre]);
        if (nombre === "r") {
            const props = hijoWord(origen, "rPr");
            const negrita = formatoWord(props, "b"), cursiva = formatoWord(props, "i"), subrayado = formatoWord(props, "u");
            if (negrita || cursiva || subrayado) {
                elemento = nodo("span");
                if (negrita) elemento.style.fontWeight = "700";
                if (cursiva) elemento.style.fontStyle = "italic";
                if (subrayado) elemento.style.textDecoration = "underline";
            }
        }
        const contenido = elemento || destino;
        for (const hijo of origen.children) await representar(hijo, contenido);
        if (elemento) destino.append(elemento);
        if (nombre === "p") {
            const texto = elemento.textContent.replace(/\s+/g, " ").trim();
            if (texto) parrafos.push({origen, elemento, texto, nivel:leerNivel(origen)});
        }
    }

    const hoja = nodo("div", null, "fuente-pagina-word");
    await representar(cuerpo, hoja);
    if (!recursos.activo) return;
    let titulos = parrafos.filter(p => p.nivel != null && p.nivel <= 9);
    if (!titulos.length) {
        titulos = parrafos.filter(p => p.nivel == null && !p.elemento.closest("td"))
            .map(p => ({...p,nivel:inferirNivel(p.origen, p.texto)}))
            .filter(p => p.nivel != null);
    }
    for (const {elemento, nivel} of titulos) {
        elemento.classList.add("fuente-titulo-word");
        elemento.setAttribute("role", "heading");
        elemento.setAttribute("aria-level", String(nivel));
        elemento.tabIndex = -1;
    }
    host.parentElement.classList.add("fuente-lector-word");
    host.append(hoja);
    if (titulos.length) agregarIndiceWord(host, titulos, acciones);
}

async function verExcel(archivo, host, recursos) {
    const lector = recursos.worker(new Worker(new URL("./supabase-libro-reserva-worker-v1.js", import.meta.url)));
    const buffer = await archivo.arrayBuffer();
    let id = 0;
    function leer(tipo, nombreHoja) {
        return new Promise((resolve, reject) => {
            const solicitud = ++id;
            const limpiar = () => {
                lector.removeEventListener("message", mensaje);
                lector.removeEventListener("error", fallo);
                recursos.signal.removeEventListener("abort", fallo);
            };
            const mensaje = ({data}) => {
                if (data.id !== solicitud) return;
                limpiar();
                if (data.ok) resolve(data.resultado);
                else reject(new Error(data.error));
            };
            const fallo = () => { limpiar(); reject(new Error("Lectura Excel interrumpida.")); };
            if (!recursos.activo) return fallo();
            recursos.signal.addEventListener("abort", fallo, {once:true});
            lector.addEventListener("message", mensaje);
            lector.addEventListener("error", fallo, {once:true});
            lector.postMessage({id:solicitud,tipo,nombreHoja,buffer});
        });
    }
    const {nombres, hojas} = await leer("indice");
    const visibles = nombres.filter(nombre => !hojas.find(hoja => hoja.name === nombre)?.Hidden);
    if (!visibles.length) throw new Error("El archivo no tiene hojas visibles.");
    const select = nodo("select");
    select.setAttribute("aria-label", "Hoja de Excel");
    visibles.forEach(nombre => select.append(nodo("option", nombre)));
    const controles = nodo("div", null, "fuente-navegar");
    const tablaHost = nodo("div");
    const paginacion = nodo("span");
    const anterior = boton("Filas anteriores", () => mostrar(pagina - 1, bloque));
    const siguiente = boton("Filas siguientes", () => mostrar(pagina + 1, bloque));
    const izquierda = boton("Columnas anteriores", () => mostrar(pagina, bloque - 1));
    const derecha = boton("Columnas siguientes", () => mostrar(pagina, bloque + 1));
    const navegacion = [anterior,siguiente,izquierda,derecha];
    controles.append(select, ...navegacion, paginacion);
    host.append(controles, tablaHost);
    let pagina, bloque, dato, turno = 0;
    const porPagina = 100, porBloque = 48;
    function tituloColumna(columna) {
        let letras = "";
        for (let n = columna + 1; n > 0; n = Math.floor((n - 1) / 26)) {
            letras = String.fromCharCode(65 + (n - 1) % 26) + letras;
        }
        return letras;
    }
    function mostrar(nuevaPagina, nuevoBloque) {
        pagina = nuevaPagina;
        bloque = nuevoBloque;
        if (!dato?.rango) {
            navegacion.forEach(control => { control.disabled = true; });
            paginacion.textContent = "";
            tablaHost.textContent = "Hoja vacía.";
            return;
        }
        const {s, e} = dato.rango;
        const inicio = s.r + pagina * porPagina;
        const fin = Math.min(inicio + porPagina - 1, e.r);
        const tabla = nodo("table");
        const filaTitulos = tabla.createTHead().insertRow();
        filaTitulos.append(nodo("th", "Fila"));
        const primeraColumna = s.c + bloque * porBloque;
        const ultimaColumna = Math.min(e.c, primeraColumna + porBloque - 1);
        const celdas = new Map(dato.celdas.filter(celda =>
            celda.r >= inicio && celda.r <= fin && celda.c >= primeraColumna && celda.c <= ultimaColumna)
            .map(celda => [celda.r + ":" + celda.c, celda.valor]));
        for (let c = primeraColumna; c <= ultimaColumna; c++) filaTitulos.append(nodo("th", tituloColumna(c)));
        const filas = tabla.createTBody();
        for (let r = inicio; r <= fin; r++) {
            const fila = filas.insertRow();
            fila.append(nodo("th", r + 1));
            for (let c = primeraColumna; c <= ultimaColumna; c++) fila.insertCell().textContent = celdas.get(r + ":" + c) ?? "";
        }
        const columnas = `${tituloColumna(primeraColumna)}–${tituloColumna(ultimaColumna)}`;
        paginacion.textContent = `Filas ${inicio + 1}–${fin + 1} de ${e.r + 1} · Columnas ${columnas}`;
        izquierda.hidden = derecha.hidden = e.c - s.c < porBloque;
        izquierda.disabled = bloque === 0;
        derecha.disabled = ultimaColumna >= e.c;
        tablaHost.replaceChildren(tabla);
        anterior.disabled = pagina === 0;
        siguiente.disabled = fin >= e.r;
    }
    async function cargarHoja() {
        const solicitud = ++turno;
        navegacion.forEach(control => { control.disabled = true; });
        paginacion.textContent = "";
        tablaHost.textContent = "Leyendo hoja…";
        try {
            const datos = await leer("hoja", select.value);
            if (!recursos.activo || solicitud !== turno) return;
            dato = datos;
            mostrar(0, 0);
        } catch {
            if (recursos.activo && solicitud === turno) tablaHost.textContent = "No se pudo leer esta hoja.";
        }
    }
    select.addEventListener("change", cargarHoja);
    await cargarHoja();
}

async function verPDF(archivo, host, recursos) {
    const pdfjs = await import("../vendor/pdfjs/pdf.mjs");
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("../vendor/pdfjs/pdf.worker.mjs", import.meta.url).href;
    const bytes = await archivo.arrayBuffer();
    if (!recursos.activo) return;
    const tarea = pdfjs.getDocument({data:bytes, isEvalSupported:false, useSystemFonts:true});
    recursos.limpiar(() => tarea.destroy().catch(() => {}));
    const pdf = await tarea.promise;
    const controles = nodo("div", null, "fuente-navegar");
    const lienzo = nodo("canvas");
    const texto = nodo("pre", "", "fuente-texto");
    const detalles = nodo("details");
    detalles.append(nodo("summary", "Texto para seleccionar y copiar"), texto);
    const cuenta = nodo("span");
    const anterior = boton("Anterior", () => ver(numero - 1));
    const siguiente = boton("Siguiente", () => ver(numero + 1));
    controles.append(anterior, siguiente, cuenta);
    host.classList.add("fuente-pdf");
    host.append(controles, lienzo, detalles);
    let numero = 1;
    async function ver(pagina) {
        numero = pagina;
        cuenta.textContent = `Página ${numero} de ${pdf.numPages}`;
        anterior.disabled = siguiente.disabled = true;
        texto.textContent = "Leyendo página…";
        try {
            const hoja = await pdf.getPage(pagina);
            if (!recursos.activo) return;
            const original = hoja.getViewport({scale:1});
            const width = Math.max(440, Math.min(1380, host.clientWidth * (window.devicePixelRatio || 1)));
            const viewport = hoja.getViewport({scale:width / original.width});
            lienzo.width = Math.ceil(viewport.width);
            lienzo.height = Math.ceil(viewport.height);
            await hoja.render({canvasContext:lienzo.getContext("2d"),viewport}).promise;
            const contenido = await hoja.getTextContent();
            texto.textContent = contenido.items.map(item => (item.str || "") + (item.hasEOL ? "\n" : " ")).join("").trim()
                || "Esta página no contiene texto seleccionable.";
        } catch {
            if (recursos.activo) texto.textContent = "No se pudo leer esta página.";
        } finally {
            if (recursos.activo) {
                anterior.disabled = numero <= 1;
                siguiente.disabled = numero >= pdf.numPages;
            }
        }
    }
    await ver(1);
}

export async function presentarArchivo(archivo, formato, host, recursos, acciones) {
    if (formato === "docx") return verWord(archivo, host, recursos, acciones);
    if (formato === "xlsx") return verExcel(archivo, host, recursos);
    return verPDF(archivo, host, recursos);
}
