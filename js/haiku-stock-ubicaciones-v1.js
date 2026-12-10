(() => {
    "use strict";

    const raiz = document.querySelector("#seccion-inventario");
    const panel = raiz?.querySelector("[data-stock-panel]");
    if (!panel) return;
    const tabs = raiz.querySelector("[data-stock-tabs]");
    const general = raiz.querySelector("[data-inv-contenido]");
    const dialogo = raiz.querySelector("[data-stock-dialogo]");
    const avisoGuardado = raiz.querySelector("[data-stock-aviso]");
    const menu = document.querySelector('[data-seccion="inventario"]');
    const permitida = () => Boolean(window.haikuSesion?.auth?.id && window.haikuTienePermiso?.("inventario.ver"));
    const activa = () => permitida() && raiz.classList.contains("activa") && vista !== "general";
    const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
    const normalizar = v => String(v).normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();
    const numero = n => new Intl.NumberFormat("es-CL").format(n);
    function idSolicitud() {
        if (crypto.randomUUID) return crypto.randomUUID();
        const bits = crypto.getRandomValues(new Uint8Array(16));
        bits[6] = (bits[6] & 15) | 64;
        bits[8] = (bits[8] & 63) | 128;
        const hex = Array.from(bits, n => n.toString(16).padStart(2,"0")).join("");
        return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join("-");
    }
    const fecha = new Intl.DateTimeFormat("es-CL", {timeZone:"America/Santiago", dateStyle:"short", timeStyle:"short"});
    const destinos = {
        recepcion:"Recepción", bodega:"Bodega de Lavandería", limpia:"Ropa limpia", sucia:"Ropa sucia",
        lavadora1:"Lavadora 1", lavadora2:"Lavadora 2", lavadora3:"Lavadora 3", secando:"Secando", sin_ubicar:"Sin ubicar",
    };
    const naifi = "bodega_naifi";
    const lugaresExternos = {externo:"Fuera de Haiku", [naifi]:"Bodega de la Sra. Naifi"};
    const maquinas = ["lavadora1", "lavadora2", "lavadora3"];
    const etapas = ["limpia", "sucia", ...maquinas, "secando"];
    const recepcion = ["LEN30","LEN32","PL23","PL28","PL29","REC01","REC02","AB01","AB04","AB02","REC03","REC04",
        "REC05","IC11","IC04","IC10","REC06","REC07","REC08","REC09","REC10","REC11","REC12","REC13","REC14",
        "REC15","REC16","PL12","REC17","MC07","REC18","MC12","REC19","REC20","REC21","REC22"];

    let vista = "lugares", lugar = "recepcion", sesion = "", datos = null, error = "", version = 0;
    let cantidades = new Map(), articulos = new Map(), destinosPrestamo = new Map();
    let operacion = null, guardando = false, avisoTimer;
    let operacionPendiente = null, mostrarUltimoMovimiento = false;
    let filtroEstado = "", filtroSector = "";
    const ordenarNombres = new Intl.Collator("es-CL", {sensitivity:"base",numeric:true});
    const saldo = (codigo, ubicacion) => cantidades.get(ubicacion)?.get(codigo);
    const cabanas = () => (datos?.cabanas || []).map(n => "cab:" + n);
    const sitio = id => destinos[id] || lugaresExternos[id] || (id?.startsWith("cab:") ? "CAB " + id.slice(4)
        : destinosPrestamo.has(id) ? "Huéspedes · CAB " + destinosPrestamo.get(id).cabana : id?.startsWith("estadia:") ? "Huéspedes" : "");
    const btn = (accion, nombre, valor = "", primario = false, imagen = "") =>
        `<button type="button" class="inv-boton" data-stock-accion="${accion}" value="${esc(valor)}" ${primario ? "data-primario" : ""}>${imagen ? icono(imagen) : ""}${esc(nombre)}</button>`;
    const opciones = (valores, seleccionado, texto = sitio) => valores.map(id =>
        `<option value="${esc(id)}" ${id === seleccionado ? "selected" : ""}>${esc(texto(id))}</option>`).join("");
    const piezas = ubicacion => [...(cantidades.get(ubicacion) || [])].filter(([codigo, n]) => n > 0 && articulos.has(codigo));
    const total = ubicacion => piezas(ubicacion).reduce((suma, [, n]) => suma + n, 0);

    function catalogar() {
        articulos = new Map((datos.articulos || []).map(a => [a.codigo, a]));
        cantidades = new Map();
        for (const {codigo, ubicacion, cantidad} of datos.saldos) {
            if (!cantidades.has(ubicacion)) cantidades.set(ubicacion, new Map());
            cantidades.get(ubicacion).set(codigo, Number(cantidad));
        }
        destinosPrestamo = new Map(datos.prestamos.map(p => [p.ubicacion, p]));
    }

    async function cargar() {
        if (!activa()) return;
        const token = ++version;
        try {
            const respuesta = await window.haikuSupabase.rpc("haiku_stock_leer_v1", {p_vista:"todo"});
            if (token !== version || !activa()) return;
            if (respuesta.error) throw respuesta.error;
            datos = respuesta.data;
            catalogar();
            error = "";
        } catch (e) {
            if (token !== version) return;
            if (e.code === "42501") datos = null;
            error = "No se pudo cargar el stock por ubicación.";
        }
        if (activa()) {
            renderizar();
            if (datos && operacionPendiente) {
                const {tipo,codigo} = operacionPendiente;
                operacionPendiente = null;
                abrirOperacion(tipo,"",codigo);
            }
        }
    }

    function lista(ubicacion) {
        const filas = piezas(ubicacion);
        if (!filas.length) return '<p class="stock-secundario">Sin unidades registradas.</p>';
        return `<ul class="stock-lista">${filas.map(([codigo, n]) =>
            `<li><span>${esc(articulos.get(codigo).descripcion)}</span><strong>${numero(n)}</strong></li>`).join("")}</ul>`;
    }

    const iconos = {
        articulos: "assets/inventario/articulos.svg",
        disponibles: "assets/inventario/disponibles.svg",
        criticos: "assets/inventario/criticos.svg",
        agotados: "assets/inventario/agotados.svg",
        buscar: "assets/inventario/buscar.svg",
        agregar: "assets/inventario/agregar.svg",
    };
    const icono = nombre => `<span class="inv-icono stock-icono" aria-hidden="true" style="mask-image:url('${iconos[nombre]}')"></span>`;

    function articulosDelLugar() {
        const claves = lugar === "recepcion"
            ? [...new Set([...recepcion, ...(cantidades.get(lugar)?.keys() || [])])]
            : lugar === "bodega" ? [...articulos.keys()] : [...(cantidades.get(lugar)?.keys() || [])];
        return claves.map(codigo => articulos.get(codigo)).filter(Boolean).map(articulo => {
            const cantidad = saldo(articulo.codigo, lugar);
            const meta = lugar === "recepcion" && ["LEN30","LEN32"].includes(articulo.codigo) ? 16 : null;
            if (cantidad === undefined) return {...articulo, cantidad, meta, estado:"Por contar", tono:"Pendiente", filtro:"contar"};
            if ((meta !== null && cantidad < meta) || cantidad === 0) return {
                ...articulo, cantidad, meta, estado:meta ? `Faltan ${meta - cantidad}` : "Agotado",
                tono:cantidad === 0 ? "Agotado" : "Crítico", filtro:"reponer",
            };
            return {...articulo, cantidad, meta, estado:meta ? "Meta cumplida" : "Disponible", tono:"Disponible", filtro:"disponible"};
        });
    }

    function resumenLugar(items) {
        const tarjetas = [
            ["", "Artículos", "articulos", "total"],
            ["disponible", "Disponibles", "disponibles", "Disponible"],
            ["reponer", "Por reponer", "criticos", "Crítico"],
            ["contar", "Por contar", "agotados", "Pendiente"],
        ];
        return `<div class="inv-metricas stock-metricas" role="group" aria-label="Filtrar artículos por estado">
            ${tarjetas.map(([filtro,label,imagen,tono]) => {
                const n = filtro ? items.filter(item => item.filtro === filtro).length : items.length;
                return `<button type="button" class="inv-metrica" data-stock-accion="filtrar-estado" value="${filtro}"
                    data-estado="${tono}" aria-pressed="${filtroEstado === filtro}">
                    <span class="inv-metrica-icono">${icono(imagen)}</span>
                    <span><span class="inv-subtexto">${label}</span><strong>${numero(n)}</strong></span>
                </button>`;
            }).join("")}
        </div>`;
    }

    function filaLugar(articulo, compacta = false) {
        const {codigo, descripcion, categoria, cantidad, meta, estado, tono, filtro} = articulo;
        const atributos = `data-stock-fila="${esc(normalizar([descripcion,codigo,categoria,articulo.sector].join(" ")))}" data-stock-estado="${filtro}"`;
        const chip = `<span class="inv-estado" data-estado="${tono}">${esc(estado)}</span>`;
        const unidades = cantidad === undefined ? "—" : numero(cantidad);
        if (compacta) return `<li class="stock-fila-compacta" ${atributos}>
            <div><strong>${esc(descripcion)}</strong><small class="inv-subtexto">${esc(codigo)}</small></div>
            <div class="stock-cantidad"><strong aria-label="Stock ${unidades}">${unidades}</strong>
                ${meta === null ? "" : `<small class="inv-subtexto">Meta ${numero(meta)}</small>`}</div>
            ${chip}
        </li>`;
        return `<tr ${atributos}><td class="inv-texto-tabla">${esc(codigo)}</td>
            <td><strong>${esc(descripcion)}</strong></td>
            <td class="inv-num"><strong>${unidades}</strong></td>
            <td class="inv-num inv-texto-tabla">${meta ?? "—"}</td><td>${chip}</td></tr>`;
    }

    function agruparSectores(items) {
        const grupos = new Map((datos.sectores || []).map(sector => [sector,[]]));
        for (const item of items) {
            const sector = item.sector || item.categoria;
            if (!grupos.has(sector)) grupos.set(sector,[]);
            grupos.get(sector).push(item);
        }
        return [...grupos].filter(([, grupo]) => grupo.length).map(([sector,grupo]) =>
            [sector, grupo.sort((a,b) => ordenarNombres.compare(a.descripcion,b.descripcion))]);
    }

    function verLugar(historialAbierto) {
        const lugares = ["recepcion","bodega",naifi,"limpia","sucia",...cabanas(),"sin_ubicar"];
        const selector = `<select class="inv-control" name="stock-lugar" aria-label="Ubicación">${opciones(lugares,lugar)}</select>`;
        if (lugar === naifi) return verEntregasNaifi(selector,historialAbierto);
        const items = articulosDelLugar();
        const grupos = agruparSectores(items);
        if (!grupos.some(([sector]) => sector === filtroSector)) filtroSector = "";
        return `${resumenLugar(items)}
        <div class="inv-tarjeta stock-inventario">
            <div class="inv-filtros stock-filtros">
                ${selector}
                <label class="inv-campo-buscar">${icono("buscar")}
                    <input class="inv-control" type="search" name="stock-buscar" aria-label="Buscar artículo" placeholder="Buscar por nombre o código…" autocomplete="off">
                </label>
                ${grupos.length > 1 ? `<select class="inv-control" name="stock-sector" aria-label="Sector">
                    ${opciones(["",...grupos.map(([sector]) => sector)],filtroSector,sector => sector || "Todos los sectores")}
                </select>` : ""}
            </div>
            ${datos.puede_gestionar ? botonesLugar(lugar) : ""}
            ${items.length ? `<div class="inv-tabla-wrap stock-tabla"><table class="inv-tabla" aria-label="Stock en ${esc(sitio(lugar))}"><thead>
                <tr><th scope="col">Código</th><th scope="col">Artículo</th>
                <th scope="col" class="inv-num">Stock</th><th scope="col" class="inv-num">Meta</th><th scope="col">Estado</th></tr>
                </thead>${grupos.map(([sector,grupo]) => `<tbody data-stock-sector="${esc(sector)}">
                    <tr class="inv-sector"><th scope="rowgroup" colspan="5">${esc(sector)}</th></tr>
                    ${grupo.map(item => filaLugar(item)).join("")}</tbody>`).join("")}</table></div>
                <div class="inv-lista-movil stock-lista-compacta" aria-label="Artículos en ${esc(sitio(lugar))}">
                    ${grupos.map(([sector,grupo]) => `<section data-stock-sector="${esc(sector)}">
                        <h2 class="stock-sector-titulo">${esc(sector)}</h2>
                        <ul>${grupo.map(item => filaLugar(item,true)).join("")}</ul></section>`).join("")}</div>
                <p class="inv-vacio" data-stock-sin-resultados role="status" hidden>Sin coincidencias.</p>`
                : '<p class="inv-vacio">Todavía no hay stock registrado en este lugar.</p>'}
        </div>`;
    }

    function verEntregasNaifi(selector, historialAbierto) {
        const {articulos:entregados = [], historial:entregas = []} = datos.entregas_naifi || {};
        return `<div class="inv-tarjeta stock-inventario">
            <div class="inv-filtros stock-filtros">${selector}</div>
            ${datos.puede_gestionar ? `<div class="inv-acciones stock-acciones-lugar">
                ${btn("entregar-naifi","Entregar a su bodega",naifi,true,"agregar")}
                ${btn("movimiento","Recibir desde su bodega",naifi)}
            </div>` : ""}
            <h2>Entregas a la Sra. Naifi</h2>
            <p class="stock-secundario">Total histórico entregado por Haiku.</p>
            ${entregados.length ? `<ul class="stock-lista" aria-label="Unidades entregadas por artículo">
                ${entregados.map(a => `<li><span>${esc(a.descripcion)}</span><strong>${numero(a.cantidad)}</strong></li>`).join("")}</ul>`
                : '<p class="inv-vacio">Todavía no hay entregas registradas.</p>'}
            ${historial(historialAbierto,entregas,"Últimas entregas a su bodega")}
        </div>`;
    }

    function botonesLugar(id) {
        if (id === "sin_ubicar" && !total(id)) return "";
        const mover = btn("movimiento","Registrar movimiento",id,true,"agregar");
        if (id === "sin_ubicar") return `<div class="inv-acciones stock-acciones-lugar">${mover}</div>`;
        const lavado = id === "sucia" ? maquinas.map((maq,i) => btn("cargar","Cargar lavadora " + (i + 1),maq)).join("") : "";
        const recoger = id.startsWith("cab:") ? btn("recoger","Recoger ropa sucia",id) : "";
        return `<div class="inv-acciones stock-acciones-lugar">
            ${mover}${btn("conteo","Registrar conteo",id)}${lavado}${recoger}
        </div>`;
    }

    function tarjeta(ubicacion) {
        const cantidad = total(ubicacion);
        const lavadora = maquinas.includes(ubicacion);
        const etiqueta = lavadora ? cantidad ? `Lavando · ${numero(cantidad)}` : "Libre"
            : `${numero(cantidad)} ${cantidad === 1 ? "unidad" : "unidades"}`;
        let acciones = "";
        if (datos.puede_gestionar) {
            if (lavadora) acciones = cantidad
                ? btn("secar","Pasar a secado",ubicacion,true) + btn("descargar","Volver a ropa sucia",ubicacion)
                : btn("cargar","Cargar lavadora",ubicacion,true);
            if (ubicacion === "secando" && cantidad) acciones = btn("terminar","Pasar a ropa limpia",ubicacion,true) + btn("descargar","Volver a ropa sucia",ubicacion);
            if (ubicacion === "sucia") acciones = btn("conteo","Registrar conteo",ubicacion);
            if (ubicacion === "limpia") acciones = btn("conteo","Registrar conteo",ubicacion) + btn("movimiento","Registrar movimiento",ubicacion);
        }
        return `<article class="stock-tarjeta">
            <header><h2>${sitio(ubicacion)}</h2><span>${etiqueta}</span></header>
            <details><summary>Ver artículos</summary>${lista(ubicacion)}</details>
            ${acciones ? `<div class="stock-acciones">${acciones}</div>` : ""}
        </article>`;
    }

    function lavanderia() {
        return `<div class="stock-acciones">${btn("lugar","Ver stock de bodega","bodega")}</div>
            <div class="stock-maquinas">${[...maquinas,"secando","sucia","limpia"].map(tarjeta).join("")}</div>`;
    }

    function huespedes() {
        const fichas = datos.prestamos.map(p => `<article class="stock-tarjeta">
            <header><h2>CAB ${esc(p.cabana)}</h2><span>Salida ${esc(p.salida.split("-").reverse().join("/"))}</span></header>
            ${lista(p.ubicacion)}</article>`);
        return `<p class="stock-secundario">Registra entregas desde <strong>Préstamos</strong> en la estadía y devoluciones desde la revisión de salida.</p>
            <div class="stock-acciones">${btn("reservas","Ir a Reservas")}${btn("cabanas","Ir a Cabañas")}</div>
            ${fichas.length ? `<div class="stock-maquinas">${fichas.join("")}</div>` : '<p class="stock-secundario">Sin entregas contabilizadas pendientes de devolución.</p>'}`;
    }

    function historial(abierto, movimientos = datos.historial, titulo = "Últimos movimientos por lugar") {
        if (!movimientos.length) return "";
        return `<details class="stock-historial" ${abierto ? "open" : ""}><summary>${titulo}</summary>
            <ul class="stock-lista">${movimientos.map(m => {
                const conteo = m.accion === "conteo" || (!m.accion && m.motivo === "Conteo");
                const origen = sitio(m.origen) || m.referencia_externa || "Procedencia sin registrar";
                const destino = sitio(m.destino) || m.referencia_externa || "Destino sin registrar";
                const ruta = conteo ? `Conteo físico en ${destino}` : `Desde ${origen} → Hacia ${destino}`;
                const momento = m.fecha_movimiento?.split("-").reverse().join("/") || fecha.format(new Date(m.creado_en));
                return `<li><div>
                    <strong>${esc(m.descripcion || articulos.get(m.codigo)?.descripcion || m.codigo)}</strong>
                    <small class="stock-ruta-historial">${esc(ruta)}</small>
                    <small>${esc([momento,m.motivo,m.responsable].filter(Boolean).join(" · "))}</small>
                </div><strong>${numero(m.cantidad)}</strong></li>`;
            }).join("")}</ul></details>`;
    }

    function renderizar() {
        const modoGeneral = vista === "general";
        tabs.hidden = !permitida();
        general.hidden = !modoGeneral;
        panel.hidden = modoGeneral;
        for (const boton of tabs.querySelectorAll("[data-stock-vista]")) boton.setAttribute("aria-pressed", String(boton.dataset.stockVista === vista));
        if (!activa()) return;
        const busqueda = panel.querySelector('[name="stock-buscar"]');
        const texto = busqueda?.value || "";
        const tieneFoco = busqueda && document.activeElement === busqueda;
        const cursor = tieneFoco ? [busqueda.selectionStart,busqueda.selectionEnd] : null;
        const focoSelector = panel.contains(document.activeElement) && ["stock-lugar","stock-sector"].includes(document.activeElement.name)
            ? document.activeElement.name : "";
        const titulo = {lugares:"Stock por lugar",lavanderia:"Lavandería",huespedes:"Con huéspedes"}[vista];
        const vistaNaifi = vista === "lugares" && lugar === naifi;
        const historialAbierto = mostrarUltimoMovimiento || panel.querySelector(".stock-historial")?.open;
        mostrarUltimoMovimiento = false;
        panel.innerHTML = `<header class="inv-cabecera"><h1 id="stock-titulo">${titulo}</h1>${btn("actualizar","Actualizar")}</header>
            ${error ? `<p role="alert">${esc(error)}</p>` : ""}
            ${datos ? ({lugares:verLugar,lavanderia,huespedes}[vista](historialAbierto) + (vistaNaifi ? "" : historial(historialAbierto)))
            : (error ? "" : '<p class="stock-secundario" role="status">Cargando stock…</p>')}`;
        const input = panel.querySelector('[name="stock-buscar"]');
        if (input) {
            input.value = texto;
            filtrarLista(texto);
            if (tieneFoco) {
                input.focus({preventScroll:true});
                input.setSelectionRange(...cursor);
            }
            if (focoSelector) panel.querySelector(`[name="${focoSelector}"]`)?.focus({preventScroll:true});
        }
    }

    function filtrarLista(texto) {
        const filtro = normalizar(texto);
        let hayResultados = false;
        for (const grupo of panel.querySelectorAll("[data-stock-sector]")) {
            let grupoVisible = false;
            if (!filtroSector || grupo.dataset.stockSector === filtroSector) {
                for (const fila of grupo.querySelectorAll("[data-stock-fila]")) {
                    const coincide = fila.dataset.stockFila.includes(filtro) &&
                        (!filtroEstado || fila.dataset.stockEstado === filtroEstado);
                    fila.hidden = !coincide;
                    grupoVisible ||= coincide;
                }
            }
            grupo.hidden = !grupoVisible;
            hayResultados ||= grupoVisible;
        }
        const mensaje = panel.querySelector("[data-stock-sin-resultados]");
        if (mensaje) {
            mensaje.hidden = hayResultados;
            panel.querySelector(".stock-tabla").hidden = !hayResultados;
            panel.querySelector(".stock-lista-compacta").hidden = !hayResultados;
        }
    }

    function abrirVista(nueva, ubicacion) {
        vista = nueva;
        raiz.setAttribute("aria-labelledby", vista === "general" ? "inventario-titulo" : "stock-titulo");
        if (ubicacion && ubicacion !== lugar) {
            lugar = ubicacion;
            filtroEstado = "";
            filtroSector = "";
        }
        renderizar();
        if (vista === "general") document.dispatchEvent(new Event("haiku:inventario-general-abierto"));
        else cargar();
    }

    const ubicacionesInventario = () => ["recepcion","bodega","limpia","sucia",...cabanas()];

    function destinosDesde(origen) {
        if (maquinas.includes(origen)) return ["secando","sucia"];
        if (origen === "secando") return ["limpia","sucia"];
        if (origen === "sucia") return [...maquinas,naifi,"externo"];
        const dentro = ubicacionesInventario().filter(id => id !== origen);
        if (Object.hasOwn(lugaresExternos,origen)) return dentro;
        return origen ? [...dentro,naifi,"externo"] : [...dentro,...maquinas,"secando",naifi,"externo"];
    }

    function disponibles(op) {
        if (!op.accion) return [];
        const {accion, origen, destino} = op;
        const soloLenceria = etapas.includes(origen) || etapas.includes(destino);
        return [...articulos.values()].filter(a => (!soloLenceria || a.categoria === "Lencería") &&
            (!["traslado","salida"].includes(accion) || saldo(a.codigo,origen) > 0));
    }

    function actualizarRuta() {
        const op = operacion, form = dialogo.querySelector("form");
        const desde = form.elements.origen.value;
        const selector = form.elements.destino;
        const valorAnterior = selector.value;
        const destinosValidos = destinosDesde(desde);
        const hacia = destinosValidos.includes(valorAnterior) ? valorAnterior : "";
        selector.innerHTML = '<option value="">Seleccionar destino</option>' + opciones(destinosValidos,hacia);
        selector.value = hacia;
        const origenExterno = Object.hasOwn(lugaresExternos,desde);
        const destinoExterno = Object.hasOwn(lugaresExternos,hacia);
        op.origen = origenExterno ? "" : desde;
        op.destino = destinoExterno ? "" : hacia;
        op.accion = !desde || !hacia ? "" : origenExterno ? "entrada" : destinoExterno ? "salida" : "traslado";
        op.referencia = desde === naifi || hacia === naifi ? sitio(naifi) : "";
        const detalle = desde === "externo" ? "Procedencia externa" : hacia === "externo" ? "Destino externo" : "";
        const etiqueta = form.querySelector("[data-stock-referencia]");
        etiqueta.hidden = !detalle;
        etiqueta.querySelector("span").textContent = detalle;
        form.elements.referencia_externa.required = Boolean(detalle);
        form.elements.referencia_externa.disabled = !detalle;
        form.elements.referencia_externa.placeholder = desde === "externo" ? "Nombre del proveedor o lugar" : "Lugar o motivo de la salida";
        if (!detalle) form.elements.referencia_externa.value = "";
        form.elements.buscar.disabled = !op.accion;

        if (op.accion) {
            const validos = new Set(disponibles(op).map(a => a.codigo));
            for (const codigo of op.items.keys()) if (!validos.has(codigo)) op.items.delete(codigo);
        }
        mostrarItems();
    }

    function abrirOperacion(tipo, ubicacion, codigo = "", destinoInicial = "") {
        if (!datos?.puede_gestionar || dialogo.open) return;
        const articuloContado = tipo === "conteo" && !ubicacion ? articulos.get(codigo) : null;
        if (tipo === "conteo" && !ubicacion && !articuloContado) return;
        const flujos = {
            cargar:["sucia",ubicacion,"Iniciar lavado"],
            secar:[ubicacion,"secando","Pasar a secado"],
            secado_total:[ubicacion,"limpia","Terminar secado"],
            descargar:[ubicacion,"sucia","Volver a ropa sucia"],
            recoger:[ubicacion,"sucia","Recoger ropa sucia"],
        };
        const flujo = flujos[tipo];
        operacion = {
            accion:flujo ? "traslado" : tipo === "conteo" ? "conteo" : "", tipo,
            origen:flujo?.[0] || "",
            destino:flujo?.[1] || (tipo === "conteo" ? ubicacion : ""),
            titulo:flujo?.[2] || (tipo === "conteo" ? "Registrar conteo físico" : "Registrar movimiento"),
            items:new Map(), esperado:{}, solicitud:null, referencia:"", articuloContado,
        };
        const op = operacion;
        if (["secar","secado_total","descargar"].includes(tipo)) {
            for (const [codigo, n] of piezas(op.origen)) op.items.set(codigo,n);
        }
        const editable = tipo === "movimiento";
        dialogo.innerHTML = `<form>
            <div class="inv-cabecera"><h2 id="stock-dialogo-titulo">${esc(op.titulo)}</h2>${btn("cerrar","Cerrar")}</div>
            ${editable ? `<div class="inv-dos-campos stock-ruta">
                <label>Desde <select class="inv-control" name="origen" required>
                    <option value="">Seleccionar origen</option>
                    ${opciones([...ubicacionesInventario(),...maquinas,"secando","sin_ubicar",naifi,"externo"],ubicacion)}
                </select></label>
                <label>Hacia <select class="inv-control" name="destino" required>${opciones(destinosDesde(ubicacion),destinoInicial || "")}</select></label>
            </div>
            <label data-stock-referencia hidden><span></span><input class="inv-control" name="referencia_externa" maxlength="160"></label>`
            : flujo ? `<p class="stock-secundario">Desde ${esc(sitio(op.origen))} → Hacia ${esc(sitio(op.destino))}</p>`
            : articuloContado ? `<p><strong>${esc(articuloContado.descripcion)}</strong></p>
                <label>Ubicación <select class="inv-control" name="lugar-conteo" required>
                    <option value="">Seleccionar ubicación</option>
                    ${opciones(ubicacionesInventario().filter(id => !etapas.includes(id) || articuloContado.categoria === "Lencería"),"")}
                </select></label>`
            : `<p class="stock-secundario">${esc(sitio(op.destino))} · Ingresa la cantidad física de cada artículo.</p>`}
            ${articuloContado ? "" : `<label>Buscar artículo <input type="search" name="buscar" class="inv-control" placeholder="Nombre o código" value="${esc(codigo)}" autocomplete="off"></label>
            <div class="stock-resultados" data-stock-resultados></div>`}
            <div data-stock-items></div>
            ${editable ? `<details><summary>Fecha y responsable</summary><div class="inv-dos-campos">
                <label>Fecha <input name="fecha" type="date" class="inv-control" min="1900-01-01" max="9999-12-31"></label>
                <label>Responsable <input name="responsable" class="inv-control" maxlength="120"></label>
            </div></details>` : ""}
            <label>Nota opcional <input name="nota" class="inv-control" maxlength="1000"></label>
            <p role="alert" hidden></p>
            <div class="stock-acciones"><button type="submit" class="inv-boton" data-primario>Guardar</button></div>
        </form>`;
        if (editable) {
            dialogo.querySelector('[name="destino"]').value = destinoInicial;
            actualizarRuta();
        }
        else mostrarItems();
        dialogo.showModal();
        dialogo.querySelector(editable ? (ubicacion ? '[name="destino"]' : '[name="origen"]')
            : articuloContado ? '[name="lugar-conteo"]' : '[name="buscar"]').focus();
    }

    function mostrarResultados() {
        const op = operacion;
        const resultados = dialogo.querySelector("[data-stock-resultados]");
        if (!resultados) return;
        if (!op.accion) {
            resultados.textContent = "Selecciona Desde y Hacia para elegir los artículos.";
            return;
        }
        const filtro = normalizar(dialogo.querySelector('[name="buscar"]').value);
        const lista = disponibles(op).filter(a => !op.items.has(a.codigo) && normalizar([a.descripcion,a.codigo,a.sector].join(" ")).includes(filtro));
        const sugeridos = op.destino === "recepcion" ? lista.sort((a,b) => Number(recepcion.includes(b.codigo)) - Number(recepcion.includes(a.codigo))) : lista;
        resultados.innerHTML = sugeridos.slice(0,6).map(a =>
            btn("agregar-item", a.descripcion + (op.origen ? " · " + (saldo(a.codigo,op.origen) || 0) : ""), a.codigo)).join("")
            || '<p class="stock-secundario">No hay artículos para agregar.</p>';
    }

    function mostrarItems() {
        const op = operacion;
        dialogo.querySelector("[data-stock-items]").innerHTML = op.accion ? [...op.items].map(([codigo,n]) => {
            const articulo = articulos.get(codigo);
            const actual = saldo(codigo,op.origen || op.destino);
            return `<div class="stock-item">
                <label><span>${esc(op.articuloContado ? "Cantidad encontrada" : articulo.descripcion)}<small>${actual === undefined ? "Por contar" : numero(actual) + " en este lugar"}</small></span>
                <input type="number" inputmode="numeric" class="inv-control" name="cantidad-${esc(codigo)}"
                    min="${op.accion === "conteo" ? 0 : 1}" max="${op.origen ? Math.min(actual,9_999_999) : 9_999_999}" step="1"
                    value="${esc(n)}" required></label>${op.articuloContado ? "" : btn("quitar-item","Quitar",codigo)}
            </div>`;
        }).join("") : "";
        dialogo.querySelector('[type="submit"]').disabled = !op.items.size || !op.accion;
        mostrarResultados();
    }

    dialogo.addEventListener("submit", async event => {
        event.preventDefault();
        if (guardando || !operacion?.accion || !operacion.items.size) return;
        const op = operacion, formulario = event.target;
        const aviso = formulario.querySelector('[role="alert"]');
        const {elements} = formulario;
        const p_datos = {origen:op.origen || null,destino:op.destino || null,
            articulos:Object.fromEntries(op.items),esperado:op.esperado,nota:elements.nota.value,
            referencia_externa: op.referencia || (!elements.referencia_externa?.disabled && elements.referencia_externa?.value.trim()) || null,
            fecha:elements.fecha?.value || null,responsable:elements.responsable?.value.trim() || null};
        if (elements.referencia_externa?.required && !p_datos.referencia_externa) {
            aviso.textContent = "Ingresa la procedencia o el destino externo.";
            aviso.hidden = false;
            elements.referencia_externa.focus();
            return;
        }
        const firma = JSON.stringify(p_datos);
        if (op.solicitud?.firma !== firma) op.solicitud = {firma,id:idSolicitud()};
        guardando = true;
        aviso.hidden = true;
        const controles = formulario.querySelectorAll("button:not(:disabled),input:not(:disabled),select:not(:disabled)");
        controles.forEach(c => { c.disabled = true; });
        try {
            const {error:e} = await window.haikuSupabase.rpc("haiku_stock_guardar_v1",
                {p_accion:op.accion,p_datos,p_solicitud:op.solicitud.id});
            if (e) throw e;
            if (op !== operacion) return;
            dialogo.close();
            if (op.articuloContado) {
                lugar = op.destino;
                filtroEstado = "";
                filtroSector = "";
            }
            mostrarUltimoMovimiento = op.tipo === "movimiento";
            avisoGuardado.textContent = mostrarUltimoMovimiento ? "Movimiento guardado." : "Stock actualizado.";
            avisoGuardado.hidden = false;
            clearTimeout(avisoTimer);
            avisoTimer = setTimeout(() => { avisoGuardado.hidden = true; }, 4000);
            document.dispatchEvent(new Event("haiku:stock-actualizado"));
            await cargar();
        } catch (e) {
            if (op !== operacion) return;
            aviso.textContent = ["P0001","22023","22007","22008","42501"].includes(e.code) ? e.message : "No se pudo guardar. Revisa la conexión y vuelve a intentar.";
            aviso.hidden = false;
        } finally {
            if (op === operacion) {
                guardando = false;
                controles.forEach(c => { c.disabled = false; });
            }
        }
    });

    dialogo.addEventListener("cancel", e => { if (guardando) e.preventDefault(); });
    dialogo.addEventListener("click", e => {
        const b = e.target.closest("[data-stock-accion]");
        if (!b || guardando) return;
        const accion = b.dataset.stockAccion;
        if (accion === "cerrar") { dialogo.close(); return; }
        if (accion === "agregar-item") {
            const {origen,destino,items,esperado} = operacion;
            const actual = saldo(b.value,origen || destino);
            items.set(b.value,operacion.accion === "conteo" ? actual ?? "" : 1);
            if (operacion.accion === "conteo") esperado[b.value] = actual ?? null;
            mostrarItems();
            dialogo.querySelector('[name="cantidad-' + CSS.escape(b.value) + '"]')?.focus();
        }
        if (accion === "quitar-item") {
            operacion.items.delete(b.value);
            delete operacion.esperado[b.value];
            mostrarItems();
            dialogo.querySelector('[name="buscar"]').focus();
        }
    });
    dialogo.addEventListener("input", e => {
        if (e.target.name === "buscar") mostrarResultados();
        if (e.target.name.startsWith("cantidad-")) operacion.items.set(e.target.name.slice(9), e.target.value);
    });
    dialogo.addEventListener("change", e => {
        if (["origen","destino"].includes(e.target.name)) actualizarRuta();
        if (e.target.name === "lugar-conteo") {
            const op = operacion;
            const {codigo} = op.articuloContado;
            op.destino = e.target.value;
            op.esperado = op.destino ? {[codigo]:saldo(codigo,op.destino) ?? null} : {};
            op.items.clear();
            if (op.destino) op.items.set(codigo,"");
            mostrarItems();
            dialogo.querySelector('input[type="number"]')?.focus();
        }
    });
    tabs.addEventListener("click", e => {
        const nueva = e.target.closest("[data-stock-vista]")?.dataset.stockVista;
        if (nueva) abrirVista(nueva);
    });
    panel.addEventListener("click", e => {
        const b = e.target.closest("[data-stock-accion]");
        if (!b) return;
        const accion = b.dataset.stockAccion;
        if (accion === "filtrar-estado") {
            filtroEstado = b.value;
            for (const tarjeta of panel.querySelectorAll('[data-stock-accion="filtrar-estado"]')) {
                tarjeta.setAttribute("aria-pressed",String(tarjeta === b));
            }
            filtrarLista(panel.querySelector('[name="stock-buscar"]').value);
        } else if (accion === "actualizar") cargar();
        else if (accion === "lugar") abrirVista("lugares",b.value);
        else if (accion === "entregar-naifi") abrirOperacion("movimiento","","",naifi);
        else if (["reservas","cabanas"].includes(accion)) document.querySelector(`[data-seccion="${accion}"]`)?.click();
        else abrirOperacion(accion === "terminar" ? "secado_total" : accion,b.value);
    });
    panel.addEventListener("change", e => {
        if (e.target.name === "stock-lugar") {
            lugar = e.target.value;
            filtroEstado = "";
            filtroSector = "";
            renderizar();
        } else if (e.target.name === "stock-sector") {
            filtroSector = e.target.value;
            filtrarLista(panel.querySelector('[name="stock-buscar"]').value);
        }
    });
    panel.addEventListener("input", e => {
        if (e.target.name === "stock-buscar") filtrarLista(e.target.value);
    });

    function cambiarSesion() {
        const id = permitida() ? window.haikuSesion.auth.id : "";
        if (id !== sesion) {
            sesion = id;
            filtroEstado = "";
            filtroSector = "";
            ++version;
            datos = null;
            error = "";
            operacion = null;
            operacionPendiente = null;
            guardando = false;
            if (dialogo.open) dialogo.close();
            dialogo.replaceChildren();
            panel.replaceChildren();
            avisoGuardado.hidden = true;
        }
        renderizar();
        cargar();
    }

    function solicitarOperacion(tipo,codigo) {
        if (!permitida()) return;
        if (vista === "general" || !datos) {
            operacionPendiente = {tipo,codigo};
            abrirVista("lugares");
        } else abrirOperacion(tipo,"",codigo);
    }

    window.HAIKU_STOCK_UBICACIONES = Object.freeze({
    registrarMovimiento(codigo = "") { solicitarOperacion("movimiento",codigo); },
    registrarConteo(codigo) { solicitarOperacion("conteo",codigo); },
    abrir(ubicacion) {
        if (!permitida() || (!Object.hasOwn(destinos,ubicacion) && !/^cab:\d{1,2}$/.test(ubicacion)
            && ![naifi,"lavanderia"].includes(ubicacion))) return;
        menu?.click();
        if (ubicacion === "lavanderia") abrirVista("lavanderia");
        else abrirVista("lugares",ubicacion);
    }});
    new MutationObserver(cambiarSesion).observe(raiz,{attributes:true,attributeFilter:["class"]});
    window.addEventListener("haiku:auth-ready",cambiarSesion);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) cargar(); });
    document.addEventListener("haiku:stock-actualizado", () => { if (!guardando) cargar(); });
    document.addEventListener("haiku:inventario-actualizado",cargar);
    window.haikuSupabase?.auth.onAuthStateChange(evento => {
        if (evento !== "SIGNED_OUT") return;
        ++version;
        sesion = "";
        datos = null;
        operacion = null;
        operacionPendiente = null;
        guardando = false;
        if (dialogo.open) dialogo.close();
        dialogo.replaceChildren();
        panel.replaceChildren();
        tabs.hidden = true;
        avisoGuardado.hidden = true;
    });
    cambiarSesion();
})();
