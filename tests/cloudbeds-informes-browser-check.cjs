const assert = require("node:assert/strict");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const { chromium } = require("playwright");

const raiz = path.join(__dirname, "..");
const estilosInforme = "/css/haku-cloudbeds-informes-v1.css";
const html = `<!doctype html><html lang="es"><head>
    <meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <link rel="stylesheet" href="/css/haiku-paleta-v1.css">
    <link rel="stylesheet" href="/css/supabase-asistente-v1.css">
    <link rel="stylesheet" href="/css/sites-asistente-v1.css">
    <link rel="stylesheet" href="/css/haku-mobile-assistant-v1.css">
    <style>body.haiku-panel-abierto .haiku-asistente-panel { width: min(470px, 100vw); }</style>
</head><body class="haiku-panel-abierto"><div class="haiku-asistente-root">
    <section class="haiku-asistente-panel"><div class="haiku-asistente-conversacion">
    <div id="mensajes" class="haiku-asistente-mensajes">
        <div id="informe" class="haiku-asistente-mensaje haiku-asistente-mensaje--asistente"></div>
    </div></div></section>
</div>
<script src="/js/haiku-cloudbeds-pdf-v1.js"></script>
<script src="/js/haiku-libro-semantica-v1.js"></script>
<script src="/js/haiku-cloudbeds-informes-v1.js"></script>
<script src="/js/supabase-asistente-cloudbeds-informes-v1.js"></script>
</body></html>`;

const servidor = http.createServer((req, res) => {
    const ruta = new URL(req.url, "http://localhost").pathname;
    if (ruta === "/") return res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(html);
    if (!/^\/(js|css)\/[a-z0-9.-]+$/.test(ruta)) return res.writeHead(404).end();
    const tipo = ruta.endsWith(".js") ? "text/javascript" : "text/css";
    try { res.writeHead(200, { "Content-Type": tipo }).end(fs.readFileSync(path.join(raiz, ruta))); }
    catch { res.writeHead(404).end(); }
});

async function preparar(page, tema, movil) {
    await page.evaluate(async ({ tema, movil }) => {
        const html = document.documentElement;
        html.dataset.haikuTema = tema;
        if (movil) {
            html.dataset.hakuMobileAssistant = "1";
            html.classList.add("haku-mobile-assistant-ready");
        }
        window.haikuTienePermiso = permiso => permiso === "pagos.registrar";
        window.operaciones = [];
        window.HAIKU_INSPECTOR_V1 = { abrirReserva: (id, boton, seleccion) => {
            operaciones.push({ id, seleccion });
            return true;
        } };
        window.HAIKU_LIBRO_CONSULTAS = { prepararPagoInformeCloudbeds: async ({ destino }) => ({
            destinos: [{ nombre: "Alojamiento", saldo: 150000 }], medio: "WebPay crédito",
            confirmar: () => new Promise(resolve => {
                operaciones.push({ destino });
                window.resolverPago = () => resolve({ creado: true });
            })
        }) };
        const fecha = "2026-11-07", salida = "2026-11-08";
        const filas = Array.from({ length: 44 }, (_, i) => [0, 1, 2].map(j => {
            const destino = { reservaId: "r"+i, estadiaId: "e"+i, cabana: i%11+1, fecha };
            const estado = ["falta", "por_verificar", "coincide"][j];
            return { tipo: "pago", titular: "Titular de prueba "+(i+1), id: "900000"+i,
                entrada: fecha, salida, cabana: destino.cabana, medio: "webpay crédito", credito: 75000,
                registradoEn: fecha, comprobante: { fecha: "2026-11-0"+(5+j) },
                proyecto: { estado, detalle: "Comparación de prueba" },
                libro: { estado: "coincide", detalle: "Coincide con el comprobante del Libro" },
                origenes: [{ archivo: "Transacciones.xlsx", hoja: "Sheet1", fila: i*3+j+1 }],
                destino, pagoIncorporable: j === 0 ? { destino } : null };
        })).flat();
        await HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.montar(document.querySelector("#informe"), {
            filas, documentos: [], errores: [], hojas: ["Nov26"], proyectoDisponible: true,
            fuenteLibro: { generacion: 1 }, autor: "operador"
        });
    }, { tema, movil });
}

async function prepararLote(page, tema, total = 3, soloUltima = false) {
    await page.evaluate(async ({tema,total,soloUltima}) => {
        document.documentElement.dataset.haikuTema = tema;
        window.haikuTienePermiso = () => true;
        const entrada = "2026-12-05", salida = "2026-12-06";
        const filas = [
            ["9000000000001","Titular uno",2,0,160000],
            ["9000000000002","Titular dos",3,80000,80000],
            ["9000000000003","Titular tres",4,0,160000],
        ].map(([id,titular,cabana,pagado,saldo],i) => ({
            tipo:"reserva",resumenReservas:true,desdeListado:true,id,titular,cabana,cabanas:[cabana],entrada,salida,
            estado:"confirmada",personas:2,noches:1,total:160000,pagado,saldo,devolucion:0,
            origenes:[{archivo:"Reservas.xlsx",hoja:"Sheet1",fila:i+2}]
        }));
        while (filas.length < total) {
            const i = filas.length;
            const fecha = dia => new Date(Date.UTC(2026,11,dia)).toISOString().slice(0,10);
            filas.push({...filas[0],id:String(9000000000001+i),titular:"Titular extra "+i,entrada:fecha(5+i),salida:fecha(6+i),origenes:[{archivo:"Reservas.xlsx",hoja:"Sheet1",fila:i+2}]});
        }
        if (soloUltima) for (const [i,f] of filas.entries()) {
            f.pagado=i===filas.length-1?0:80000;
            f.saldo=160000-f.pagado;
        }
        const hojas = [{hoja:"Dic26", cobertura:{geometria:true,pagos:true}, fechas:[...new Set(filas.flatMap(f=>[f.entrada,f.salida]))], reservas:[]}];
        window.HAIKU_LIBRO_RESERVA_V1 = {crearLectura:async()=>({
            listarHojas:()=>["Dic26"],consultarHojas:async()=>hojas,estado:()=>({generacion:1})
        })};
        window.escriturasLote = [];
        let creadas = [];
        const cliente = {
            auth:{getSession:async()=>({data:{session:{user:{id:"operador"}}}})},
            from(tabla) {
                const q={select:()=>q,in:()=>q,eq:()=>q,order:()=>q,gte:()=>q,lte:()=>q,abortSignal:()=>q,
                    range:async()=>({data:tabla==="reserva_estadias" ? creadas : []})};
                return q;
            },
            async rpc(nombre,args) {
                window.escriturasLote.push({nombre,args});
                creadas = args.p_reservas.map(r => ({
                    id:"estadia-"+r.cloudbeds_id, reserva_id:r.cloudbeds_id, fecha_ingreso:r.fecha_ingreso, fecha_salida:r.fecha_salida,
                    estado_estadia:r.estado_reserva, tipo_estadia:r.tipo_estadia, cabanas:{numero:r.cabana_numero},
                    reservas:{id:r.cloudbeds_id, cloudbeds_id:r.cloudbeds_id, titular_nombre:r.titular_nombre, estado_reserva:r.estado_reserva}
                }));
                return {data:{cantidad_reservas:creadas.length}};
            }
        };
        const documentos = [{archivo:"Reservas.xlsx",tipos:["reserva"],filtros:[],filas}];
        const modelo = await HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],cliente,null,documentos);
        modelo.filas[1].proyecto.diferencias=[{campo:"pagado",cloudbeds:"CLP $80.000",fuente:"CLP $0"}];
        await HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.montar(document.querySelector("#informe"),modelo,cliente);
    },{tema,total,soloUltima});
}

async function prepararPagosLote(page,tema){
    await page.evaluate(async tema=>{
        document.documentElement.dataset.haikuTema=tema;window.haikuTienePermiso=()=>true;
        window.escriturasPagos=[];window.preparacionesAutomaticas=0;
        const guardados=new Set(),entrada="2026-12-05",salida="2026-12-06";
        const filas=Array.from({length:3},(_,i)=>({tipo:"reserva",resumenReservas:true,desdeListado:true,id:String(9900000000000+i),titular:"Pago Titular "+(i+1),cabana:i+2,cabanas:[i+2],entrada,salida,estado:"confirmada",noches:1,total:160000,pagado:80000,saldo:80000,personas:2,devolucion:0,origenes:[{archivo:"Reservas.xlsx",hoja:"Sheet1",fila:i+2}]}));
        const reservas=filas.map((f,i)=>({id:"libro-"+i,titular:f.titular,cabana:f.cabana,tipo_estadia:"alojamiento",fecha_checkin:entrada,fecha_checkout:salida,noches:1,geometria_inequivoca:true,estado_confirmacion:"confirmada_por_color",cobertura_pagos:true,coordenadas_origen:{hoja:"Dic26",celda:"C"+(i+3)},pagos:[{tipo_movimiento:"alojamiento",clasificacion_financiera:"pago_real",estado_pago:"registrado_en_libro",pago_recibido:true,monto:80000,moneda:"CLP",fecha_comprobante:"2026-12-03",medio_pago:i===2?null:"transferencia",concepto:"Alojamiento",origen:{hoja:"Dic26",celda:"C"+(i+30)}}]}));
        window.cambiarMontoLibro=()=>{reservas[0].pagos[0].monto=81000;};
        window.HAIKU_LIBRO_RESERVA_V1={crearLectura:async()=>({listarHojas:()=>["Dic26"],estado:()=>({generacion:1}),consultarHojas:async()=>[{hoja:"Dic26",cobertura:{geometria:true,pagos:true},fechas:[entrada,salida],reservas}]})};
        window.HAIKU_LIBRO_CONSULTAS.prepararPagosInformeCloudbeds=async({reservas})=>{
            window.preparacionesAutomaticas++;
            const pagos=reservas.map(r=>{const p=r.pagos[0],n=Number(r.id.split("-")[1]);return {id:"pago-libro-"+n,origen:p.origen,monto:p.monto,fecha:p.fecha_comprobante,medio:p.medio_pago,concepto:p.concepto,estado:guardados.has(n)?"registrado":n===2?"pendiente":"listo",motivo:n===2?"Medio sin especificar":"",firma:r.id+"|"+p.monto,dependencias:[]};});
            return {pagos,confirmar:async ids=>{escriturasPagos.push(ids);for(const id of ids)guardados.add(Number(id.split("-").at(-1)));return {ids,resultado:{ok:true,pagos_creados:ids.length}};}};
        };
        const cliente={auth:{getSession:async()=>({data:{session:{user:{id:"operador"}}}})},from(tabla){const q={select:()=>q,in:()=>q,eq:()=>q,order:()=>q,gte:()=>q,lte:()=>q,abortSignal:()=>q,range:async()=>({data:tabla==="reserva_estadias"?filas.map((f,i)=>({id:"estadia-"+i,reserva_id:"r-"+i,fecha_ingreso:entrada,fecha_salida:salida,estado_estadia:"confirmada",tipo_estadia:"alojamiento",cabanas:{numero:f.cabana},reservas:{id:"r-"+i,cloudbeds_id:f.id,titular_nombre:f.titular,estado_reserva:"confirmada"}})):tabla==="vista_saldos_alojamiento_reserva"?filas.map((_,i)=>({reserva_id:"r-"+i,total_alojamiento:160000,pagado_alojamiento:guardados.has(i)?80000:0,saldo_alojamiento:guardados.has(i)?80000:160000})):[]})};return q;}};
        const documentos=[{archivo:"Reservas.xlsx",tipos:["reserva"],filtros:[],filas}];
        const modelo=await HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],cliente,null,documentos);
        await HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.montar(document.querySelector("#informe"),modelo,cliente);
    },tema);
}

(async () => {
    await new Promise(resolve => servidor.listen(0, "127.0.0.1", resolve));
    const origin = "http://127.0.0.1:"+servidor.address().port;
    const browser = await chromium.launch({ executablePath: process.env.HAIKU_BROWSER_PATH, args: ["--no-sandbox"] });
    try {
        for (const width of [1440, 360]) for (const tema of ["claro", "oscuro"]) {
            const movil = width < 600;
            const page = await browser.newPage({ viewport: { width, height: 760 }, hasTouch: movil, isMobile: movil });
            const errores = [];
            let cargas = 0;
            page.on("pageerror", error => errores.push(error.message));
            await page.route("**/*", route => {
                if (!route.request().url().startsWith(origin+"/")) return route.abort();
                if (new URL(route.request().url()).pathname === estilosInforme) cargas++;
                return route.continue();
            });
            await page.goto(origin+"/");
            await preparar(page, tema, movil);
            const informe = page.locator("[data-cloudbeds-informes]");
            const grupos = informe.locator(".haku-cloudbeds-informes__grupo");
            const grupo = grupos.first();
            const resumen = grupo.locator(":scope > summary");
            const pagos = grupo.locator(".haku-cloudbeds-informes__fila");
            const filtro = informe.getByRole("combobox", { name: "Resultado de comparación" });
            assert.equal(await grupos.count(), 20);
            assert.equal(await pagos.count(), 0, "las filas cerradas no se construyen al cargar");
            await resumen.press("Enter");
            assert.equal(await pagos.count(), 3);
            assert.equal(await grupo.locator(".haku-cloudbeds-informes__detalle").count(), 0);
            await pagos.first().locator(":scope > summary").press("Space");
            await pagos.first().getByRole("button", { name: "Incorporar pago", exact: true }).click();
            const revision = pagos.first().locator(".haku-cloudbeds-informes__revision-pago");
            assert.match(await revision.innerText(), /Saldo después CLP \$75\.000/);
            assert.equal(await revision.evaluate(e => getComputedStyle(e).backgroundColor),
                tema === "oscuro" ? "rgb(43, 38, 45)" : "rgb(250, 246, 243)");
            assert.equal(await revision.locator(".haku-cloudbeds-informes__pago-resumen").evaluate(e => getComputedStyle(e).display), movil ? "block" : "grid");
            const cambios = await grupo.evaluate(async e => {
                const contenedor = e.querySelector(".haku-cloudbeds-informes__grupo-pagos");
                const pago = contenedor.firstElementChild;
                const cambios = [];
                const medir = new MutationObserver(registros => cambios.push(...registros));
                medir.observe(contenedor, { childList: true, subtree: true });
                for (let i = 0; i < 4; i++) {
                    e.querySelector("summary").click();
                    await new Promise(resolve => requestAnimationFrame(resolve));
                }
                medir.disconnect();
                return { cambios: cambios.length, mismaFila: contenedor.firstElementChild === pago, abierto: e.open };
            });
            assert.deepEqual(cambios, { cambios: 0, mismaFila: true, abierto: true });
            await filtro.selectOption("dudas");
            assert.equal(await pagos.count(), 1);
            await filtro.selectOption("todos");
            assert.equal(await pagos.count(), 3);
            const confirmar = revision.getByRole("button", { name: "Confirmar pago", exact: true });
            await confirmar.click();
            assert.equal(await filtro.isDisabled(), true);
            await resumen.click();
            await page.evaluate(() => resolverPago());
            await page.waitForFunction(() => !document.querySelector("[data-cloudbeds-informes]").shadowRoot.querySelector("select").disabled);
            await resumen.click();
            await pagos.first().getByText("Pago incorporado en Proyecto H.", { exact: true }).first().waitFor();
            assert.equal(await confirmar.count(), 0);
            await pagos.first().getByRole("button", { name: "Ver reserva", exact: true }).click();
            assert.equal(await page.evaluate(() => operaciones.at(-1).seleccion.estadiaId), "e0");
            assert.equal(await page.evaluate(() => operaciones.length), 2);
            while (await informe.getByRole("button", { name: "Mostrar más" }).isVisible()) {
                await informe.getByRole("button", { name: "Mostrar más" }).click();
            }
            assert.equal(await grupos.count(), 44);
            const mensajes = page.locator("#mensajes");
            await mensajes.evaluate(e => { e.scrollTop = 0; });
            const rect = await mensajes.boundingBox();
            assert.ok(rect);
            await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
            await page.mouse.wheel(0, 650);
            await page.waitForFunction(() => document.querySelector("#mensajes").scrollTop > 0);
            await page.mouse.wheel(0, -900);
            await page.waitForFunction(() => document.querySelector("#mensajes").scrollTop === 0);
            assert.equal(await mensajes.evaluate(e => e.scrollWidth <= e.clientWidth + 1), true);
            await preparar(page, tema, movil);
            assert.equal(cargas, 1, "el estilo del informe se carga una vez por sesión");
            assert.deepEqual(errores, []);
            await prepararLote(page, tema);
            const filaConDiferencia = informe.locator("details").filter({hasText:"Titular dos"}).last();
            await filaConDiferencia.locator("summary").click();
            const valorDiferente = filaConDiferencia.getByText("CLP $80.000",{exact:true});
            assert.equal(await valorDiferente.evaluate(e=>getComputedStyle(e).color),
                tema === "oscuro" ? "rgb(240, 173, 191)" : "rgb(120, 38, 63)");
            const comparacionPendiente=filaConDiferencia.getByRole("table",{name:"Cambios entre Proyecto H y Cloudbeds"});
            assert.equal(await comparacionPendiente.isVisible(),true,"las reservas pendientes usan la misma tabla de cambios");
            assert.match(await comparacionPendiente.innerText(),/Pagado[\s\S]*CLP \$0[\s\S]*CLP \$80.000/);
            const incorporarSeleccion = informe.getByRole("button",{name:/^Revisar incorporación \(/});
            const seleccionarTodas = informe.getByRole("button",{name:"Seleccionar todas las diferencias",exact:true});
            const desmarcarTodas = informe.getByRole("button",{name:"Desmarcar todas",exact:true});
            const casillas = informe.getByRole("checkbox");
            const uno = informe.getByRole("checkbox",{name:/Titular uno/});
            const dos = informe.getByRole("checkbox",{name:/Titular dos/});
            const tres = informe.getByRole("checkbox",{name:/Titular tres/});
            const confirmarSeleccion = informe.getByRole("button",{name:/^Confirmar incorporación de/});
            const listasTab = informe.getByRole("button",{name:/^Listas ·/});
            const revisarTab = informe.getByRole("button",{name:/^Por revisar ·/});
            const todasTab = informe.getByRole("button",{name:/^Todas ·/});
            await listasTab.click();
            assert.equal(await casillas.count(),2,"el filtro Listas muestra sólo cambios preparados");
            await uno.check();
            await revisarTab.click();
            assert.equal(await casillas.count(),1);
            assert.equal(await dos.isVisible(),true);
            await todasTab.click();
            assert.equal(await uno.isChecked(),true,"la selección persiste al cambiar de pestaña");
            await desmarcarTodas.click();
            const primeraTarjeta = informe.locator(".haku-cloudbeds-informes__tarjeta-reserva").first();
            assert.equal(await primeraTarjeta.locator(".haku-cloudbeds-informes__indicador").count(),2);
            assert.equal(await primeraTarjeta.locator(".haku-cloudbeds-informes__indicador").first().isVisible(),true,"H y Libro se ven sin abrir detalles");
            const posiciones=await primeraTarjeta.evaluate(e=>{
                const nombre=e.querySelector(".haku-cloudbeds-informes__identidad").getBoundingClientRect();
                const [h,libro]=[...e.querySelectorAll(".haku-cloudbeds-informes__indicador")].map(x=>x.getBoundingClientRect());
                return {nombreX:nombre.x,hX:h.x,hBottom:h.bottom,libroTop:libro.top};
            });
            assert.ok(posiciones.hX>posiciones.nombreX,"las etiquetas están a la derecha del titular");
            assert.ok(posiciones.libroTop>=posiciones.hBottom,"Libro queda debajo de H");
            const caja = await informe.locator(".haku-cloudbeds-informes").evaluate(e=>({width:e.clientWidth,scroll:e.scrollWidth}));
            assert.ok(caja.scroll <= caja.width + 1,"el informe no desborda horizontalmente");
            if (process.env.HAKU_SELECTION_SHOTS) {
                fs.mkdirSync(process.env.HAKU_SELECTION_SHOTS,{recursive:true});
                await primeraTarjeta.scrollIntoViewIfNeeded();
                await page.screenshot({path:path.join(process.env.HAKU_SELECTION_SHOTS,`compacto-${width}-${tema}.png`)});
            }
            assert.equal(await casillas.count(),3);
            assert.equal(await incorporarSeleccion.isDisabled(),true,"no preselecciona reservas");
            assert.equal(await casillas.nth(1).getAttribute("aria-label"),await tres.getAttribute("aria-label"),"las reservas listas se muestran primero");
            assert.equal(await dos.isEnabled(),true,"una diferencia puede marcarse aunque necesite revisión");
            await dos.check();
            assert.equal(await dos.isChecked(),true);
            await incorporarSeleccion.click();
            const lote = informe.locator(".haku-cloudbeds-informes__lote");
            assert.match(await lote.innerText(),/requieren revisión antes de incorporarse/);
            assert.match(await lote.innerText(),/informe de transacciones/);
            assert.equal(await confirmarSeleccion.count(),0,"no se confirma un lote sin cambios listos");
            assert.equal(await page.evaluate(()=>escriturasLote.length),0);
            await desmarcarTodas.click();
            await seleccionarTodas.click();
            assert.equal(await uno.isChecked(),true);
            assert.equal(await dos.isChecked(),true);
            assert.equal(await tres.isChecked(),true);
            await tres.uncheck();
            assert.equal(await tres.evaluate(el=>el.closest("details").open),false,"seleccionar no abre el detalle");
            await incorporarSeleccion.click();
            assert.match(await lote.innerText(),/1 cambio con respaldo/);
            assert.match(await lote.innerText(),/1 reserva requiere revisión/);
            assert.match(await lote.innerText(),/Titular dos/);
            assert.doesNotMatch(await lote.innerText(),/Titular tres/);
            await dos.uncheck();
            assert.equal(await lote.isVisible(),false,"cambiar selección invalida la preparación anterior");
            await incorporarSeleccion.click();
            await confirmarSeleccion.click();
            await informe.getByText("1 cambio aplicado en Proyecto H.",{exact:true}).waitFor();
            assert.deepEqual(await page.evaluate(()=>escriturasLote[0].args.p_reservas.map(r=>r.cloudbeds_id)),["9000000000001"],"sólo se incorpora la reserva marcada y preparada");
            assert.match(await lote.innerText(),/Aplicado · Titular uno/);
            assert.doesNotMatch(await lote.innerText(),/Requiere revisión/,'el recibo final no conserva la lista anterior como si todos se hubieran aplicado');
            assert.equal(await incorporarSeleccion.isDisabled(),true);

            await prepararLote(page, tema);
            await seleccionarTodas.click();
            await informe.getByRole("combobox",{name:"Resultado de comparación"}).selectOption("coinciden");
            await informe.getByRole("combobox",{name:"Resultado de comparación"}).selectOption("todos");
            assert.equal(await uno.isChecked(),true);
            assert.equal(await dos.isChecked(),true);
            assert.equal(await tres.isChecked(),true);
            await incorporarSeleccion.click();
            assert.match(await lote.innerText(),/2 cambios con respaldo/);
            assert.match(await lote.innerText(),/1 reserva requiere revisión/);
            assert.equal(await page.evaluate(()=>escriturasLote.length),0);
            await confirmarSeleccion.click();
            await informe.getByText("2 cambios aplicados en Proyecto H.",{exact:true}).waitFor();
            const escrituras = await page.evaluate(()=>escriturasLote);
            assert.equal(escrituras.length,1);
            assert.equal(escrituras[0].nombre,"haiku_crear_lote_listado_cloudbeds_asistente_v2");
            assert.ok(escrituras[0].args.p_reservas.every(r => r.huespedes_total===2 && r.adultos===null && r.ninos===null));
            assert.deepEqual(escrituras[0].args.p_reservas.map(r=>r.cloudbeds_id),["9000000000001","9000000000003"]);
            assert.equal(await dos.isChecked(),true,"la selección pendiente se conserva después de aplicar el resto");
            assert.equal(await uno.isChecked(),false);
            assert.equal(await tres.isChecked(),false);
            assert.deepEqual(errores, []);

            await prepararLote(page, tema, 25);
            await seleccionarTodas.click();
            assert.equal(await casillas.count(),20);
            await informe.getByRole("button",{name:"Mostrar más",exact:true}).click();
            assert.equal(await casillas.count(),25);
            const ultima = informe.getByRole("checkbox",{name:/Titular extra 24/});
            assert.equal(await ultima.isChecked(),true,"seleccionar todas incluye las filas todavía no montadas");
            await desmarcarTodas.click();
            assert.equal(await informe.getByRole("checkbox",{checked:true}).count(),0);
            await ultima.check();
            await incorporarSeleccion.click();
            await confirmarSeleccion.click();
            await informe.getByText("1 cambio aplicado en Proyecto H.",{exact:true}).waitFor();
            assert.deepEqual(await page.evaluate(()=>escriturasLote[0].args.p_reservas.map(r=>r.cloudbeds_id)),["9000000000025"]);

            await prepararLote(page,tema,39,true);
            assert.equal(await casillas.count(),20);
            assert.match(await casillas.first().getAttribute("aria-label"),/Titular extra 38/,"la única incorporación disponible se muestra primero, aunque su origen sea la fila 39");
            await casillas.first().check();
            assert.equal(await casillas.first().isChecked(),true);
            await incorporarSeleccion.click();
            await confirmarSeleccion.click();
            await informe.getByText("1 cambio aplicado en Proyecto H.",{exact:true}).waitFor();
            assert.deepEqual(await page.evaluate(()=>escriturasLote[0].args.p_reservas.map(r=>r.cloudbeds_id)),["9000000000039"]);

            await prepararLote(page,tema);
            await uno.check();
            await incorporarSeleccion.click();
            await page.evaluate(()=>{window.haikuTienePermiso=()=>false;});
            await confirmarSeleccion.click();
            await lote.getByText(/Cambió una reserva o su respaldo/).waitFor();
            assert.equal(await page.evaluate(()=>escriturasLote.length),0,"revalida sesión, permisos y respaldo antes de escribir");
            if (process.env.HAKU_SELECTION_SHOTS) {
                await prepararLote(page,tema);
                await seleccionarTodas.click();
                await incorporarSeleccion.click();
                fs.mkdirSync(process.env.HAKU_SELECTION_SHOTS,{recursive:true});
                await page.screenshot({path:path.join(process.env.HAKU_SELECTION_SHOTS,`seleccion-${width}-${tema}.png`)});
            }
            await page.evaluate(async()=>{
                const fila={tipo:"reserva",resumenReservas:true,titular:"Gavin Braithwaite",cabana:6,cabanas:[6],id:"prueba-tarifa",entrada:"2026-12-16",salida:"2026-12-18",estado:"confirmada",total:295880,pagado:145249,saldo:150631,origenes:[],
                    proyecto:{estado:"dato_distinto",detalle:"Total distinto"},libro:{estado:"coincide",detalle:"Titular y fechas coinciden"},
                    propuestaReserva:{tipo:"tarifa",datos:{total_actual_esperado:320000,total_objetivo:295880}}};
                window.haikuTienePermiso=()=>true;
                await HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.montar(document.querySelector("#informe"),{filas:[fila],documentos:[],errores:[],hojas:[],proyectoDisponible:true});
            });
            const montos=informe.getByRole("table",{name:"Cambios entre Proyecto H y Cloudbeds"});
            const coincide=informe.locator(".haku-cloudbeds-informes__indicador.is-coincide");
            const colores=await coincide.evaluate(e=>({texto:getComputedStyle(e).color,fondo:getComputedStyle(e).backgroundColor}));
            assert.equal(colores.texto,tema==="oscuro"?"rgb(240, 173, 191)":"rgb(120, 38, 63)");
            assert.equal(colores.fondo,tema==="oscuro"?"rgb(64, 38, 49)":"rgb(243, 228, 233)");
            assert.equal(await montos.count(),0,"los montos no agrandan la tarjeta cerrada");
            assert.equal(await informe.getByText("Lista · Ajustar tarifa",{exact:true}).isVisible(),true);
            await informe.locator(".haku-cloudbeds-informes__tarjeta-reserva > summary").click();
            assert.equal(await montos.isVisible(),true,"la comparación de montos se conserva al abrir detalles");
            assert.equal(await informe.locator(".haku-cloudbeds-informes__detalle .haku-cloudbeds-informes__fuente").count(),0,"no hay cuadros que repiten la fuente o explican coincidencias");
            assert.equal(await informe.getByText("Titular y fechas coinciden",{exact:true}).count(),0,"las coincidencias se informan sólo en las etiquetas");
            assert.equal(await montos.locator("thead th").count(),2,"comparación concisa en dos columnas");
            assert.equal(await informe.locator(".haku-cloudbeds-informes__montos").count(),0,"no repite la comparación especial de tarifa");
            assert.equal(await informe.locator(".haku-cloudbeds-informes__respaldo").evaluate(e=>e.open),false,"el respaldo completo está plegado");
            const respaldo=informe.locator(".haku-cloudbeds-informes__respaldo");
            await respaldo.locator("summary").click();
            assert.equal(await respaldo.evaluate(e=>e.open),true,"el respaldo puede consultarse sin cerrar la tarjeta");
            await respaldo.locator("summary").click();
            assert.equal(await informe.getByText("Ver detalles",{exact:true}).count(),0,"no hay un botón de detalles adicional");
            await montos.click();
            assert.equal(await informe.locator(".haku-cloudbeds-informes__tarjeta-reserva").evaluate(e=>e.open),false,"tocar el cuerpo del detalle vuelve a minimizar");
            const tarjetaTarifa=informe.locator(".haku-cloudbeds-informes__tarjeta-reserva");
            await tarjetaTarifa.locator(":scope > summary").click();
            assert.equal(await tarjetaTarifa.evaluate(e=>e.open),true);
            await tarjetaTarifa.locator(":scope > summary").click();
            assert.equal(await tarjetaTarifa.evaluate(e=>e.open),false);
            await tarjetaTarifa.locator(":scope > summary").focus();
            await page.keyboard.press("Enter");
            assert.equal(await tarjetaTarifa.evaluate(e=>e.open),true,"el resumen conserva acceso por teclado");
            assert.match(await montos.innerText(),/Actual en Haku[\s\S]*Según Cloudbeds[\s\S]*320.000[\s\S]*295.880/);
            assert.equal(await informe.locator(".haku-cloudbeds-informes__tarjeta-reserva").evaluate(e=>e.open),true);
            if (process.env.HAKU_SELECTION_SHOTS) await page.screenshot({path:path.join(process.env.HAKU_SELECTION_SHOTS,`comparacion-${width}-${tema}.png`)});
            await incorporarSeleccion.hover();
            const contraste=await incorporarSeleccion.evaluate(e=>({color:getComputedStyle(e).color,fondo:getComputedStyle(e).backgroundColor}));
            assert.notEqual(contraste.color,contraste.fondo,"el botón conserva contraste al pasar el mouse");
            await page.evaluate(async()=>{
                const p={monto:10000,fecha:"2026-12-03",medio:null,concepto:"Late Check-out",origen:{hoja:"Dic26",celda:"G74:J74"},pendientes:["Medio sin especificar"]};
                const fila={tipo:"reserva",resumenReservas:true,titular:"Ignacio",cabana:10,cabanas:[10],id:"prueba-libro",entrada:"2026-12-02",salida:"2026-12-03",estado:"checked_out",origenes:[],
                    proyecto:{estado:"dato_distinto",diferencias:[{campo:"pagado",cloudbeds:"CLP $159.726",fuente:"CLP $149.726"}]},libro:{estado:"coincide",detalle:"Titular y fechas"},
                    comprobantesLibro:{comprobantes:[p],total:10000,coincidePagado:false,reservaLibro:{id:"libro-ignacio",titular:"Ignacio",fecha_checkin:"2026-12-02",fecha_checkout:"2026-12-03"}}};
                window.revisionesLibro=[];
                window.HAIKU_LIBRO_CONSULTAS.abrirPagosEstructurados=async(out,opciones)=>{window.revisionesLibro.push(opciones);out.textContent="Revisión vigente de pagos del Libro";};
                await HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.montar(document.querySelector("#informe"),{filas:[fila],documentos:[],errores:[],hojas:[],proyectoDisponible:true});
            });
            assert.equal(await informe.getByText("Comprobantes localizados en el Libro · Revisar detalle",{exact:true}).isVisible(),true);
            const tarjetaLibro=informe.locator(".haku-cloudbeds-informes__tarjeta-reserva");
            await tarjetaLibro.locator(":scope > summary").click();
            await informe.getByText("Comprobantes del Libro (1)",{exact:true}).click();
            assert.equal(await informe.getByText("Medio sin especificar",{exact:true}).first().isVisible(),true);
            assert.equal(await tarjetaLibro.evaluate(e=>e.open),true);
            assert.match(await tarjetaLibro.innerText(),/Late Check-out[\s\S]*Dic26/);
            assert.equal(await informe.getByRole("button",{name:"Revisar pagos del Libro",exact:true}).count(),0,"no abre otra preparación de pagos");
            await prepararPagosLote(page,tema);
            assert.equal(await informe.getByRole("button",{name:/^Listas · 2$/}).isVisible(),true);
            if(process.env.HAKU_SELECTION_SHOTS)await page.screenshot({path:path.join(process.env.HAKU_SELECTION_SHOTS,`pagos-preparados-${width}-${tema}.png`)});
            assert.ok(await page.evaluate(()=>preparacionesAutomaticas>0),"prepara automáticamente al analizar");
            assert.equal(await page.evaluate(()=>escriturasPagos.length),0,"no guarda al subir el documento");
            await seleccionarTodas.click();
            await incorporarSeleccion.click();
            assert.match(await lote.innerText(),/Pago[\s\S]*80.000[\s\S]*transferencia/);
            assert.match(await lote.innerText(),/Medio sin especificar/);
            assert.equal(await informe.getByRole("button",{name:"Revisar pagos del Libro",exact:true}).count(),0);
            await confirmarSeleccion.click();
            await informe.getByText("2 cambios aplicados en Proyecto H.",{exact:true}).waitFor();
            assert.deepEqual(await page.evaluate(()=>escriturasPagos),[["pago-libro-0","pago-libro-1"]],"una sola confirmación incorpora todos los pagos elegidos");
            assert.match(await lote.innerText(),/Aplicado · Pago Titular 1/);
            assert.equal(await informe.getByRole("button",{name:/^Listas · 0$/}).isVisible(),true,"los pagos incorporados dejan de ofrecerse");
            assert.equal(await page.locator(".haiku-asistente-preview").count(),0,"conserva todo dentro del informe original");
            await prepararPagosLote(page,tema);
            await informe.getByRole("checkbox",{name:/Pago Titular 2/}).check();
            await incorporarSeleccion.click();await confirmarSeleccion.click();
            await informe.getByText("1 cambio aplicado en Proyecto H.",{exact:true}).waitFor();
            assert.deepEqual(await page.evaluate(()=>escriturasPagos),[["pago-libro-1"]],"no incorpora las reservas sin seleccionar");
            await prepararPagosLote(page,tema);
            await seleccionarTodas.click();await incorporarSeleccion.click();
            await page.evaluate(()=>cambiarMontoLibro());
            await confirmarSeleccion.click();
            await lote.getByText(/Cambió una reserva o su respaldo/).waitFor();
            assert.equal(await page.evaluate(()=>escriturasPagos.length),0,"revalida los importes antes de escribir");
            assert.deepEqual(errores, []);
            await page.evaluate(async () => {
                const entrada="2026-12-24", salida="2026-12-26", titular="Amalia Robles";
                const filas = [5,4].map((personas,i)=>({
                    id:String(9700000000001+i), titular, tipo:"reserva", desdeListado:true, resumenReservas:true,
                    soloLectura:true, entrada,salida, estado:"confirmada", cabana:8+i,cabanas:[8+i],personas,
                    origenes:[{archivo:"Reservas.pdf",pagina:2,fila:i+1}]
                }));
                const reservas = filas.map(f=>({cabana:f.cabana, titular, adultos:3,ninos:1,fecha_checkin:entrada,
                    fecha_checkout:salida,geometria_inequivoca:true,estado_confirmacion:"confirmada_por_color"}));
                const libro = {hojas:[{hoja:"Dic26",cobertura:{geometria:true},fechas:[entrada,salida],reservas}]};
                const comparadas = HAIKU_CLOUDBEDS_INFORMES_V1.comparar(filas, {libro,proyecto:{disponible:true,reservas:[]}});
                await HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.montar(document.querySelector("#informe"), {
                    filas:comparadas, documentos:[], errores:[], hojas:["Dic26"], proyectoDisponible:true,
                    fuenteLibro:{generacion:1}, autor:"operador"
                });
            });
            await informe.getByRole("combobox", {name:"Resultado de comparación"}).selectOption("ocupacion");
            const conflicto = informe.locator(".haku-cloudbeds-informes__fila");
            assert.equal(await conflicto.count(),1);
            assert.match(await conflicto.locator("summary").innerText(), /Huéspedes · Libro 4 · Cloudbeds 5/);
            await conflicto.locator("summary").click();
            assert.equal(await informe.getByRole("checkbox").count(),0);
            assert.equal(await informe.getByRole("button",{name:/incorporar|confirmar/i}).count(),0);
            assert.ok(await conflicto.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
            assert.deepEqual(errores, []);
            await page.close();
            console.log("Cloudbeds · navegación comprobada a "+width+" px en tema "+tema);
        }
    } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => servidor.close());
