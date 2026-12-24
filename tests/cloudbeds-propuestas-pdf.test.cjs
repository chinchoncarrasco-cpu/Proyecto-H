const {test} = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
require("../js/haiku-libro-semantica-v1.js");
const {propuestaEstadoPDF, comparar, preparar} = require("../js/haiku-cloudbeds-informes-v1.js");

// Datos ficticios. El PDF expresa un Full Day como una noche y el Libro
// y la ficha de Proyecto H lo representan con entrada y salida el mismo día.
function caso({full = true, ingreso = true} = {}) {
    const anterior = ingreso ? "confirmada" : "pendiente";
    const actual = ingreso ? "hospedada" : "confirmada";
    const titular = "Amalia Ríos", entrada = "2026-12-23", salida = "2026-12-24";
    const registro = "2026-12-16", cabana = 3;
    const fila = {
        tipo:"reserva", id:"9000000000021", titular, cabana, cabanas:[cabana], cantidadCabanas:1,
        entrada, salida, noches:1, personas:2, estado:actual, fullDay:false, multiple:false,
        desdeListado:true, resumenReservas:true, soloLectura:true, total:120000, pagado:120000, saldo:0,
        pdfCanal:{registro, emitido:Date.parse("2026-12-23T19:41:00Z")},
        origenes:[{pagina:3, fila:1},{pagina:7, fila:1}]
    };
    const celda = {
        id:"Dic26!CM5", coordenadas_origen:{hoja:"Dic26",celda:"CM5"},
        titular, cabana, fecha_checkin:entrada, fecha_checkout:full ? entrada : salida, fecha_ingreso_libro:registro,
        tipo_estadia:full ? "full_day" : "alojamiento", estado_operativo:"sin_checkin",
        estado_confirmacion:"confirmada_por_color", noches:full ? 0 : 1, adultos:2, ninos:null,
        geometria_inequivoca:true, analisis_titular:{estado:"identificado"}, servicios:[{tipo:"cortesía"}]
    };
    const estadia = {
        reservaId:"R", estadiaId:"E", titular:"Amalia Rios", cabana, entrada, salida:celda.fecha_checkout,
        estado:anterior, confirmacion:anterior, fullDay:full, huespedes_total:2, adultos:null, ninos:null
    };
    const proyecto = {disponible:true, reservas:[estadia]};
    const libro = {hojas:[{hoja:"Dic26", cobertura:{geometria:true}, fechas:[entrada,salida], reservas:[celda]}]};
    const comparacion = comparar(preparar([{filas:[fila]}]),{proyecto,libro});
    return {fila, anterior, actual, proyecto, libro, comparacion, celda, estadia};
}

test("Full Day confirmado permite proponer solo el ingreso de la ficha original, sin fechas del PDF ni pagos", () => {
    const datos = caso(), copia = structuredClone(datos);
    assert.deepEqual(propuestaEstadoPDF(datos),{estado:"hospedada", etiqueta:"Registrar ingreso", destino:{
        id:"E", reserva_id:"R", reservas:{titular_nombre:"Amalia Rios"}, cabanas:{numero:3},
        fecha_ingreso:"2026-12-23", fecha_salida:"2026-12-23"
    }});
    assert.deepEqual(datos,copia);
    assert.equal(datos.comparacion[0].propuestaReserva,null);
    datos.celda.estado_operativo = "hospedada";
    datos.estadia.cloudbedsId = datos.fila.id;
    assert.equal(propuestaEstadoPDF(datos).estado,"hospedada");
    // Aún es el día 23 en Santiago.
    datos.fila.pdfCanal.emitido = Date.parse("2026-12-24T02:59:59Z");
    datos.comparacion[0].pdfCanal.emitido = datos.fila.pdfCanal.emitido;
    assert.equal(propuestaEstadoPDF(datos).estado,"hospedada");
});

test("Una noche normal y una confirmación corroborada conservan la estadía y no dependen del abono", () => {
    const alojamiento = caso({full:false});
    assert.equal(propuestaEstadoPDF(alojamiento).destino.fecha_salida,"2026-12-24");
    const datos = caso({full:false,ingreso:false});
    const resultado = propuestaEstadoPDF(datos);
    assert.equal(resultado.estado,"confirmada");
    assert.equal(resultado.etiqueta,"Confirmar reserva");
    Object.assign(datos.fila,{pagado:0,saldo:120000});
    assert.deepEqual(propuestaEstadoPDF(datos),resultado);
    datos.celda.estado_confirmacion = "pendiente_por_color";
    assert.match(propuestaEstadoPDF(datos).motivo,/Libro/);
    datos.celda.estado_confirmacion = "confirmada_por_color";
    datos.estadia.estado = "confirmada";
    assert.match(propuestaEstadoPDF(datos).motivo,/Ya confirmada/);
});

test("Un grupo o una diferencia de ocupación se explica, aunque se haya confirmado y pagado en Cloudbeds", () => {
    const datos = caso({full:false,ingreso:false});
    datos.fila.personas = datos.comparacion[0].personas = 3;
    assert.match(propuestaEstadoPDF(datos).motivo,/huéspedes del Libro/);
    datos.celda.adultos = 3;
    assert.match(propuestaEstadoPDF(datos).motivo,/huéspedes de Proyecto H/);
    Object.assign(datos.fila,{multiple:true,cabanas:[3,7,8,9],cantidadCabanas:4});
    assert.match(propuestaEstadoPDF(datos).motivo,/grupo/);
});

test("No preparar cambios ante evidencia ambigua, estados incompatibles o una ficha que ya cambió", () => {
    for (const cambiar of [
        d => d.anterior = d.actual,
        d => d.actual = "checked_out",
        d => d.fila.soloLectura = false,
        d => d.fila.pdfCanal.registro = null,
        d => d.fila.pdfCanal.emitido += 86400000,
        d => d.fila.origenes.pop(),
        d => d.fila.noches = 2,
        d => d.comparacion[0].conflicto = true,
        d => d.comparacion[0].pdfCanal = {...d.fila.pdfCanal,emitido:d.fila.pdfCanal.emitido-1000},
        d => d.comparacion[0].repetida = true,
        d => d.comparacion.push({...d.fila,id:"9000000000022"}),
        d => d.comparacion.push({...d.fila,cabana:7}),
        d => d.libro.hojas[0].cobertura.geometria = false,
        d => d.libro.hojas[0].reservas.push({...d.celda}),
        d => d.celda.titular = "Amalia Vega",
        d => d.celda.fecha_ingreso_libro = "2026-12-17",
        d => d.celda.estado_operativo = "checked_out",
        d => d.celda.tipo_estadia = "alojamiento",
        d => d.celda.noches = 1,
        d => d.celda.geometria_inequivoca = false,
        d => d.celda.analisis_titular.estado = "duda",
        d => d.celda.reparto_grupo = {clave:"grupo"},
        d => d.celda.ocupacion_contradictoria = true,
        d => d.celda.continuidad_mensual_por_revisar = true,
        d => d.estadia.grupo_reserva_id = "G",
        d => d.estadia.cloudbedsId = "9000000000022",
        d => d.estadia.estado = "hospedada",
        d => d.estadia.estado = "checked_out",
        d => d.estadia.confirmacion = "no_show",
        d => d.estadia.checkin_realizado_en = "2026-12-23T11:11:00Z",
        d => d.estadia.checkout_realizado_en = "2026-12-23T15:00:00Z",
        d => d.estadia.fullDay = false,
        d => d.estadia.salida = d.fila.salida,
        d => d.estadia.titular = "Amalia Vega",
        d => d.estadia.cabana = 4,
        d => d.estadia.adultos = 1,
        d => d.estadia.ninos = -1,
        d => d.proyecto.disponible = false,
        d => d.proyecto.reservas.push({...d.estadia,estadiaId:"E2",cabana:8}),
        d => d.proyecto.reservas.push({...d.estadia,reservaId:"R2",estadiaId:"E2",titular:"Otro Titular"})
    ]) {
        const datos = caso();
        cambiar(datos);
        assert.equal(propuestaEstadoPDF(datos)?.destino,undefined,String(cambiar));
    }
});

// Integración aislada del lector, el adaptador del informe y las operaciones
// de Haku. Sólo se simulan la interfaz de la ficha, el Libro y Supabase.
function documentoPDF(f, anterior) {
    const sello = anterior ? "2026-12-23 16:51:00 UTC" : "2026-12-23 19:41:00 UTC";
    const cabeceras = [
        ["Check-In Date","Reservation Source","Reservation Origin","Reservation Number","Booked Room Types",
            "Primary Guest Full Name","Grand Total","Reservation Paid Amount","Reservation Balance Due",
            "Reservation Total Room Revenue","Reservation Room Nights","Reservation Guest Count"],
        ["Check-Out Date","Reservation Status","Third Party Confirmation Number","Booking Date Time - Property",
            "Booking Window","Hotel Collect Booking Flag","Rate Plans - Private Names","Rate Plans - Public Names",
            "Rate Plans - Channel Names","Cancel for Any Reason (CFAR)"]
    ];
    const estados = {pendiente:"Confirmation Pending", confirmada:"Confirmed", hospedada:"In-House"};
    const filas = [
        [f.entrada,"Web","-",f.id,"Cabaña Loft Clásico (3)",f.titular,"120000.0",
            anterior ? "0.0" : "120000.0",anterior ? "120000.0" : "0.0","100840.0","1","2"],
        [f.salida,estados[anterior || f.estado],"-",f.pdfCanal.registro+" 10:30:00","7","Yes","Base","Base","-","-"]
    ];
    const paginas = cabeceras.map((columnas,i) => {
        const items = [{x:0,y:594,str:"Page "+(i+1)+" / 2"}, {x:10,y:594,str:"Generated on: "+sello},
            {x:10,y:62,str:"Reservations by Reservation Source and Origin — columns "+(i ? "13–22" : "1–12")+" of 22"}];
        [columnas,filas[i]].forEach((valores,n) => valores.forEach((str,j) =>
            items.push({x:39+j*60,y:79+n*32,str})));
        return {items,height:612,width:792};
    });
    return require("../js/haiku-cloudbeds-informes-v1.js").parsearPDF(paginas,anterior ? "a.pdf" : "b.pdf");
}

async function panelPDF({ingreso = true, editar = true, pagos = true, dos = false} = {}) {
    const {fila, anterior, libro, estadia} = caso({full:ingreso, ingreso});
    const fuente = {cargado:true, generacion:1, version:"a".repeat(64)};
    const reserva = {id:"R", cloudbeds_id:fila.id, titular_nombre:estadia.titular, estado_reserva:anterior, grupo_reserva_id:null};
    const e = {id:"E", reserva_id:"R", fecha_ingreso:estadia.entrada, fecha_salida:estadia.salida,
        estado_estadia:anterior, tipo_estadia:ingreso ? "full_day" : "alojamiento", cabanas:{numero:3},
        checkin_realizado_en:null, checkout_realizado_en:null, adultos:2, ninos:0, huespedes_total:2};
    const fichas = [{e,reserva}];
    if (dos) {
        const titular = "Andrea Castro";
        fichas.push({reserva:{...reserva,id:"R2",cloudbeds_id:"9000000000022",titular_nombre:titular,estado_reserva:"pendiente"},
            e:{...e,id:"E2",reserva_id:"R2",estado_estadia:"pendiente",tipo_estadia:"alojamiento",
                cabanas:{numero:4},fecha_salida:fila.salida}});
        libro.hojas[0].reservas.push({...libro.hojas[0].reservas[0],id:"Dic26!CM6",coordenadas_origen:{hoja:"Dic26",celda:"CM6"},
            cabana:4,titular,fecha_ingreso_libro:"2026-12-15",fecha_checkout:fila.salida,tipo_estadia:"alojamiento",noches:1});
    }
    const sesion = {auth:{id:"cuenta-a"},usuario:{activo:true}};
    const rol = {editar, pagos};
    const lecturas = {libro:0, ficha:0, h:0};
    const escrituras = [];
    const cliente = {
        auth:{getSession:async()=>({data:{session:{user:{id:sesion.auth.id}}}})},
        from(tabla) {
            return {select(){return this;},gte(){return this;},lte(){return this;},in(){return this;},order(){return this;},
                async range(){
                    const filas = tabla === "reserva_estadias" ? fichas.map(({e,reserva})=>({...e,reservas:reserva})) :
                        tabla === "reservas" ? fichas.map(({e,reserva})=>({...reserva,reserva_estadias:[e]})) : [];
                    if (tabla === "reserva_estadias") lecturas.h++;
                    return {data:structuredClone(filas)};
                }};
        },
        async rpc(nombre, args){
            escrituras.push({nombre,...structuredClone(args)});
            const registro = fichas.find(f=>f.reserva.id===args.p_reserva_id && f.e.id===args.p_estadia_id);
            registro.e.estado_estadia = registro.reserva.estado_reserva = args.p_estado;
            return {data:{ok:true,estado:args.p_estado}};
        }
    };
    class Reloj extends Date {
        static instante = Date.parse("2026-12-23T20:00:00Z");
        static now(){return this.instante;}
    }
    const window = {
        document:{currentScript:{src:"https://example.invalid/js/informes.js"}},
        fetch:async()=>({ok:true,text:async()=>""}), addEventListener(){},
        haikuSupabase:cliente, haikuSesion:sesion,
        haikuTienePermiso:p=>p === "reservas.ver" || p === "reservas.editar" && rol.editar || p === "pagos.ver" && rol.pagos,
        HAIKU_ASISTENTE_LENGUAJE_V1:{}, HAIKU_LIBRO_SEMANTICA:require("../js/haiku-libro-semantica-v1.js"),
        HAIKU_CLOUDBEDS_INFORMES_V1:require("../js/haiku-cloudbeds-informes-v1.js"),
        HAIKU_LIBRO_RESERVA_V1:{estado:()=>({...fuente}),crearLectura:async()=>{
            lecturas.libro++;
            const copia = {...fuente};
            return {estado:()=>copia, listarHojas:()=>["Dic26"], consultarHojas:async()=>structuredClone(libro.hojas)};
        }},
        haikuLeerFichaSupabaseV2:async id=>{
            const {reserva,e}=fichas.find(f=>f.reserva.id===id);
            lecturas.ficha++;
            return structuredClone({reserva,estadias:[{...e,cabana_numero:e.cabanas.numero}]});
        },
        HAIKU_RESERVA_ESTADO_MANUAL_V1:{
            actual:(_,estadia)=>estadia.estado_estadia,
            opciones:(_,estadia,permiso)=>["confirmada","hospedada"].map(valor=>({
                valor, actual:estadia.estado_estadia===valor, etiqueta:valor,
                motivo:permiso("reservas.editar") ? "" : "Sin permiso"
            })),
            esperado:ficha=>({estado_reserva:ficha.reserva.estado_reserva, estadias:ficha.estadias}),
            etiqueta:valor=>valor, aviso:()=>"Cambiar el estado de la estadía."
        }
    };
    const contexto = vm.createContext({window,URL,AbortController,setTimeout,clearTimeout,Date:Reloj});
    for(const archivo of ["supabase-asistente-operaciones-v1","supabase-asistente-cloudbeds-informes-v1"]) {
        vm.runInContext(fs.readFileSync(require.resolve("../js/"+archivo+".js"),"utf8"),contexto);
    }
    const cotejo = window.HAIKU_CLOUDBEDS_COTEJO_V1;
    const abrir = ()=>{
        const docs=[documentoPDF(fila,anterior),documentoPDF(fila)];
        if(dos)for(const [i,doc] of docs.entries()){
            const r=doc.filas[0];
            doc.filas.push({...r,id:fichas[1].reserva.cloudbeds_id,titular:fichas[1].reserva.titular_nombre,
                cabana:4,cabanas:[4],estado:i?"confirmada":"pendiente",pdfCanal:{...r.pdfCanal,registro:"2026-12-15"},
                origenes:r.origenes.map(o=>({...o,fila:2}))});
        }
        return window.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],cliente,null,docs);
    };
    const modelo = await abrir();
    const resumen = ()=>cotejo.resumenPDF(cotejo.novedadesPDF());
    return {window, cotejo, modelo, resumen, abrir, escrituras, e, reserva, fuente, rol, sesion, lecturas, Reloj, fichas,cliente};
}

test("El resumen de dos PDF solo informa. El lote escribe cada estado una vez sin aplicar abonos", async()=>{
    for (const ingreso of [true,false]) {
        const p = await panelPDF({ingreso});
        const estado = ingreso ? "hospedada" : "confirmada";
        const {filas,resumen} = p.resumen();
        assert.equal(filas.length,1);
        assert.match(resumen,/120\.000/);
        assert.equal(p.modelo.filas[0].propuestaReserva,null);
        assert.equal(filas[0].detalle.split(" · ")[0],ingreso ? "Ingreso registrado en Cloudbeds" : "Confirmada en Cloudbeds");
        assert.equal(filas[0].accion,undefined);
        assert.equal(filas[0].preparar,undefined);
        const opciones = p.cotejo.estadosParaLote();
        assert.equal(opciones.length,1);
        const [opcion] = opciones;
        const resumenLote=incluida=>p.cotejo.resumenPDF(p.cotejo.novedadesPDF(x=>x===incluida));
        assert.equal(resumenLote(opcion).filas[0].motivo,"Incluido en «Incorporar»");
        assert.equal(resumenLote({...opcion}).filas[0].motivo,undefined);
        assert.equal(opcion.etiqueta,ingreso ? "Registrar ingreso" : "Confirmar reserva");
        assert.equal(opcion.anterior,ingreso ? "confirmada" : "pendiente");
        assert.deepEqual(Object.keys(opcion).sort(),["anterior","destino","estado","etiqueta"]);
        assert.doesNotMatch(JSON.stringify(opcion),/pago|saldo|120000|pagado|total|abono/i);
        const destino = opcion.destino;
        for (const v of [opcion,destino,destino.reservas,destino.cabanas]) assert.ok(Object.isFrozen(v));
        const plan = await p.cotejo.prepararEstadosLote(opciones);
        assert.equal(plan.vigente(),true);
        assert.equal(p.escrituras.length,0);
        const envio = plan.guardar(0);
        await assert.rejects(plan.guardar(0));
        assert.match(await envio,/Estado guardado/);
        assert.deepEqual(p.lecturas,{h:2,libro:2,ficha:2});
        assert.equal(p.escrituras.length,1);
        const {p_esperado,...operacion} = p.escrituras[0];
        assert.deepEqual(operacion,{nombre:"haiku_cambiar_estado_reserva_manual_v1",
            p_reserva_id:"R",p_estadia_id:"E",p_estado:estado});
        assert.equal(p_esperado.estado_reserva, ingreso ? "confirmada" : "pendiente");
        assert.equal(p_esperado.estadias[0].id,"E");
        assert.equal(p_esperado.estadias[0].fecha_salida,ingreso ? "2026-12-23" : "2026-12-24");
        assert.equal(p.cotejo.estadosParaLote().length,0);
        await assert.rejects(p.cotejo.prepararEstadosLote(opciones));
        await p.cotejo.revalidarPDF(p.cliente);
        assert.equal(p.cotejo.estadosParaLote().length,0);
        assert.equal(p.escrituras.length,1);
    }
});

test("La copia visual no autoriza acciones. Ver pagos y editar reservas son permisos independientes",async()=>{
    const p = await panelPDF({pagos:false});
    assert.doesNotMatch(p.resumen().resumen,/120\.000/);
    assert.equal(p.cotejo.estadosParaLote().length,1);
    const copia = structuredClone(p.cotejo.novedadesPDF());
    assert.equal(p.cotejo.resumenPDF(copia).filas[0].preparar,undefined);
    const lectura = await panelPDF({editar:false});
    assert.equal(lectura.cotejo.estadosParaLote().length,0);
    assert.equal(lectura.escrituras.length,0);
});

test("Una propuesta preparada deja de ser válida al cambiar la cuenta, el informe, el Libro o la reserva", async()=>{
    for(const cambiar of [
        p=>p.sesion.auth.id="cuenta-b",
        p=>p.sesion.usuario.activo=false,
        p=>p.rol.editar=false,
        p=>p.rol.pagos=false,
        p=>p.fuente.generacion++,
        p=>p.Reloj.instante+=86400000,
        p=>p.abrir(),
        p=>p.e.estado_estadia="hospedada",
        p=>p.e.huespedes_total=3,
        p=>p.reserva.grupo_reserva_id="G",
        p=>p.reserva.titular_nombre="Otra persona",
        p=>{
            const leer = p.window.haikuLeerFichaSupabaseV2;
            p.window.haikuLeerFichaSupabaseV2 = async id=>{
                const ficha = await leer(id);
                ficha.reserva.estado_reserva = "cancelada";
                return ficha;
            };
        },
        p=>p.e.checkout_realizado_en="2026-12-23T18:00:00Z",
        p=>{
            // El servidor cambió después de consultar el informe y antes
            // de la lectura de la ficha que prepara la operación manual.
            const leer = p.window.haikuLeerFichaSupabaseV2;
            p.window.haikuLeerFichaSupabaseV2 = async id=>{
                const ficha = await leer(id);
                ficha.estadias[0].estado_estadia = "checked_out";
                return ficha;
            };
        }
    ]) {
        const p = await panelPDF();
        const propuesta = await p.cotejo.prepararEstadosLote(p.cotejo.estadosParaLote());
        await cambiar(p);
        await assert.rejects(propuesta.guardar(0),/cambi|comprobar|revisa|registrado|ocupaci|hu.sped/i,String(cambiar));
        assert.equal(p.escrituras.length,0,String(cambiar));
    }
});

test("El lote valida toda la selección una vez y respeta el orden elegido y las selecciones parciales",async()=>{
    const p = await panelPDF({dos:true});
    const ediciones = [];
    const rpc = p.cliente.rpc;
    Object.assign(p.window,{crypto:require("node:crypto").webcrypto,TextEncoder,
        HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1:{permisoMemoria:()=>true}});
    p.cliente.rpc=async(nombre,args)=>{
        if(nombre!=="haiku_libro_novedades_pdf_v1")return rpc(nombre,args);
        ediciones.push(structuredClone(args));
        return {data:{desde:null,hasta:null,cambios:[]}};
    };
    const [ingreso,confirmacion] = p.cotejo.estadosParaLote();
    assert.equal(confirmacion.estado,"confirmada");
    const opciones = [confirmacion,ingreso];
    const plan = await p.cotejo.prepararEstadosLote(opciones);
    opciones.reverse();
    assert.equal(p.escrituras.length,0);
    assert.deepEqual(p.lecturas,{h:2,libro:2,ficha:2});
    await assert.rejects(plan.guardar(2));
    await plan.guardar(0);
    assert.equal(plan.vigente(),true);
    assert.equal(p.cotejo.estadosParaLote()[0],ingreso);
    await plan.guardar(1);
    assert.deepEqual(p.lecturas,{h:2,libro:2,ficha:4});
    assert.deepEqual(ediciones,[{p_cuenta:"cuenta-a",p_ediciones:[]}]);
    assert.deepEqual(p.escrituras.map(e=>e.p_estadia_id),["E2","E"]);
    assert.equal(p.cotejo.estadosParaLote().length,0);

    const otra = await panelPDF({dos:true});
    const [a,b] = otra.cotejo.estadosParaLote();
    for(const seleccion of [[],[a,a],[structuredClone(a)],[a,b,ingreso]]) {
        await assert.rejects(otra.cotejo.prepararEstadosLote(seleccion));
    }
    const parcial = await otra.cotejo.prepararEstadosLote([b]);
    await parcial.guardar(0);
    assert.deepEqual(otra.escrituras.map(e=>e.p_estadia_id),["E2"]);
    assert.equal(otra.cotejo.estadosParaLote()[0],a);
});

test("Si otra ficha cambia, el lote se detiene antes de escribir. Un sondeo sin cambios conserva las referencias",async()=>{
    const p = await panelPDF({dos:true});
    const opciones = p.cotejo.estadosParaLote();
    await p.cotejo.revalidarPDF(p.cliente);
    assert.equal(p.cotejo.estadosParaLote()[0],opciones[0]);
    p.fichas[1].e.huespedes_total=4;
    await assert.rejects(p.cotejo.prepararEstadosLote(opciones));
    assert.equal(p.escrituras.length,0);
    assert.equal(p.cotejo.estadosParaLote().length,1);
    assert.match(p.resumen().filas[1].motivo,/huéspedes/);
    p.e.estado_estadia=p.reserva.estado_reserva="hospedada";
    await p.cotejo.revalidarPDF(p.cliente);
    assert.equal(p.cotejo.estadosParaLote().length,0);
    assert.match(p.resumen().filas[0].motivo,/ya registrado/);
});

test("Volver a comprobar recupera un ingreso antes excluido sin volver a adjuntar el PDF",async()=>{
    const p=await panelPDF();
    p.e.huespedes_total=3;
    await p.cotejo.revalidarPDF(p.cliente);
    assert.equal(p.cotejo.estadosParaLote().length,0);
    assert.match(p.resumen().filas[0].motivo,/huéspedes/);
    p.e.huespedes_total=2;
    await p.cotejo.revalidarPDF(p.cliente);
    const [opcion]=p.cotejo.estadosParaLote();
    assert.equal(opcion.estado,"hospedada");
    const datos=p.cotejo.novedadesPDF(o=>o===opcion);
    assert.equal(p.cotejo.resumenPDF(datos).filas[0].motivo,"Incluido en «Incorporar»");
    assert.equal(p.escrituras.length,0);
});

test("La burbuja explica un ingreso excluido por historial, permisos, carga del módulo o vínculo inválido",async()=>{
    const p=await panelPDF();
    const motivo=()=>p.cotejo.resumenPDF(p.cotejo.novedadesPDF(()=>false,()=>"Otra reserva en esa fecha.")).filas[0].motivo;
    assert.equal(motivo(),"Otra reserva en esa fecha.");
    p.rol.editar=false;
    assert.match(motivo(),/permiso/);
    p.rol.editar=true;
    const ops=p.window.HAIKU_ASISTENTE_OPERACIONES_SUPABASE_V1;
    delete p.window.HAIKU_ASISTENTE_OPERACIONES_SUPABASE_V1;
    assert.match(motivo(),/No se cargó/);
    assert.equal(p.cotejo.estadosParaLote().length,0);
    p.window.HAIKU_ASISTENTE_OPERACIONES_SUPABASE_V1=ops;
    p.reserva.titular_nombre="Otra Persona";
    await p.cotejo.revalidarPDF(p.cliente);
    assert.match(motivo(),/Proyecto H/);
    assert.equal(p.cotejo.estadosParaLote().length,0);
    assert.equal(p.escrituras.length,0);
});

test("El PDF veta una cancelación incompatible por ficha o por cabaña y entrada. Otro día no la decide",async()=>{
    const p = await panelPDF();
    const {destino} = p.cotejo.estadosParaLote()[0];
    const otra = {...destino,id:"inexistente",reserva_id:"otra",reservas:{titular_nombre:"Otra Persona"}};
    assert.equal(p.cotejo.permiteCancelacion(destino),false);
    assert.equal(p.cotejo.permiteCancelacion({...destino,cabanas:{numero:7},fecha_ingreso:"2026-12-30"}),false);
    assert.equal(p.cotejo.permiteCancelacion(otra),false);
    assert.equal(p.cotejo.permiteCancelacion({...otra,cabanas:{numero:7}}),true);
    p.Reloj.instante+=86400000;
    assert.equal(p.cotejo.permiteCancelacion(destino),true);
    assert.equal(p.escrituras.length,0);
});

test("Una edición más reciente en otro PC se limita a informar y suspende el lote local y las cancelaciones",async()=>{
    const p = await panelPDF();
    const [opcion] = p.cotejo.estadosParaLote();
    const plan = await p.cotejo.prepararEstadosLote([opcion]);
    const otra = {...opcion.destino,id:"E9",reserva_id:"R9",cabanas:{numero:9},reservas:{titular_nombre:"Otra Persona"}};
    assert.equal(p.cotejo.permiteCancelacion(otra),true);
    Object.assign(p.window,{crypto:require("node:crypto").webcrypto,TextEncoder,
        HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1:{permisoMemoria:()=>true}});
    const llamadas = [];
    p.cliente.rpc=async(nombre,args)=>{
        llamadas.push({nombre,...structuredClone(args)});
        return {data:{desde:Date.parse("2026-12-23T19:41:00Z"),hasta:Date.parse("2026-12-23T19:55:00Z"),
            cambios:[{entrada:"2026-12-23",cabanas:[3],estadoAnterior:"confirmada",estado:"hospedada"}]}};
    };
    await p.cotejo.revalidarPDF(p.cliente);
    assert.equal(p.cotejo.novedadesPDF().remoto,true);
    assert.equal(p.cotejo.estadosParaLote().length,0);
    assert.equal(p.cotejo.permiteCancelacion(otra),false);
    assert.equal(plan.vigente(),false);
    await assert.rejects(plan.guardar(0));
    assert.deepEqual(llamadas,[{nombre:"haiku_libro_novedades_pdf_v1",p_cuenta:"cuenta-a",p_ediciones:[]}]);
});

test("El lote no permite reenvíos entre dos previsualizaciones ni continuar si cambia la cuenta",async()=>{
    const p = await panelPDF({dos:true});
    const opciones = p.cotejo.estadosParaLote();
    const primero = await p.cotejo.prepararEstadosLote(opciones);
    const otro = await p.cotejo.prepararEstadosLote(opciones);
    const guardando = primero.guardar(0);
    await assert.rejects(otro.guardar(0));
    await guardando;
    assert.equal(otro.vigente(),false);
    assert.equal(primero.vigente(),true);
    p.cliente.auth.getSession = async()=>({data:{session:{user:{id:"cuenta-b"}}}});
    await assert.rejects(primero.guardar(1),/sesión/i);
    assert.equal(p.escrituras.length,1);
});

function retrasarEnvios(p) {
    Object.assign(p.window,{crypto:require("node:crypto").webcrypto,TextEncoder,
        HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1:{permisoMemoria:()=>true}});
    const pausas=[];
    const cuenta={desde:null,hasta:null,cambios:[]};
    p.cliente.rpc=async(nombre,args)=>{
        assert.equal(nombre,"haiku_libro_novedades_pdf_v1");
        if(args.p_ediciones.length) {
            const pausa=pausas.shift();
            pausa.iniciar();
            await pausa.espera;
            cuenta.hasta=Math.max(cuenta.hasta||0,args.p_ediciones.at(-1).emitido);
        }
        return {data:structuredClone(cuenta)};
    };
    return async modificar=>{
        const pausa={};
        pausa.espera=new Promise(resolve=>{pausa.liberar=resolve;});
        const inicio=new Promise(resolve=>{pausa.iniciar=resolve;});
        pausas.push(pausa);
        const ultimo=structuredClone(p.modelo.documentos[0]);
        modificar?.(ultimo.filas[0]);
        pausa.lectura=p.window.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],p.cliente,null,[ultimo]);
        await inicio;
        return pausa;
    };
}

test("Al reenviar el mismo PDF, Bubble espera las propuestas y recibe un único aviso sin recursión",async()=>{
    const p=await panelPDF();
    const anterior=p.cotejo.estadosParaLote()[0];
    const plan=await p.cotejo.prepararEstadosLote([anterior]);
    const revision=p.cotejo.revision();
    const pausar=retrasarEnvios(p),avisos=[];
    let recarga;
    p.window.HAIKU_LIBRO_MEMORIA_V1={actualizar(){
        avisos.push(p.cotejo.estadosParaLote().length);
        recarga=p.cotejo.revalidarPDF(p.cliente);
    }};
    const carga=await pausar();
    assert.equal(plan.vigente(),false);
    assert.equal(p.cotejo.estadosParaLote().length,0);
    assert.equal(p.cotejo.permiteCancelacion({...anterior.destino,id:"E9",reserva_id:"R9",fecha_ingreso:"2026-12-31"}),false);
    const lecturas=[];
    const burbuja=p.cotejo.revalidarPDF(p.cliente).then(()=>lecturas.push(p.cotejo.estadosParaLote().length));
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(lecturas,[]);
    assert.deepEqual(avisos,[]);
    carga.liberar();
    await carga.lectura;
    await Promise.all([burbuja,recarga]);
    assert.deepEqual(avisos,[1]);
    assert.deepEqual(lecturas,[1]);
    assert.ok(p.cotejo.revision()>revision);
    assert.equal(p.cotejo.estadosParaLote()[0].etiqueta,"Registrar ingreso");
    assert.notEqual(p.cotejo.estadosParaLote()[0],anterior);
    assert.equal(plan.vigente(),false);
    await assert.rejects(p.cotejo.prepararEstadosLote([anterior]));
    assert.equal(p.escrituras.length,0);
});

test("La comprobación sigue el reenvío más reciente aunque el anterior termine después y la hora sea idéntica",async()=>{
    const p=await panelPDF();
    const anterior=p.cotejo.estadosParaLote()[0];
    const pausar=retrasarEnvios(p);
    const avisos=[];
    p.window.HAIKU_LIBRO_MEMORIA_V1={actualizar(){avisos.push(p.cotejo.estadosParaLote().length);}};
    const primera=await pausar();
    const resultado=[];
    const lectura=p.cotejo.revalidarPDF(p.cliente).then(()=>resultado.push(p.cotejo.estadosParaLote().length));
    const segunda=await pausar(f=>{f.personas=3;});
    assert.deepEqual(resultado,[]);
    segunda.liberar();
    await segunda.lectura;
    await lectura;
    assert.deepEqual(resultado,[0]);
    primera.liberar();
    await primera.lectura;
    assert.deepEqual(avisos,[0]);
    assert.equal(p.cotejo.estadosParaLote().length,0);
    await assert.rejects(p.cotejo.prepararEstadosLote([anterior]));
    assert.equal(p.escrituras.length,0);
});

// Nueva ejecución del panel. Solo sobreviven la entrada del historial y
// sessionStorage. La cuenta de prueba no suministra novedades ni destinos.
async function pestanaPDF(){
    const p=await panelPDF({dos:true});
    const almacen=new Map();
    let login="sesion-1";
    delete p.cliente.rpc;
    p.cliente.auth.getSession=async()=>({data:{session:{user:{id:p.sesion.auth.id,last_sign_in_at:login}}}});
    Object.assign(p.window,{
        crypto:require("node:crypto").webcrypto,TextEncoder,TextDecoder,atob,btoa,
        HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1:{permisoMemoria:()=>true},
        performance:{getEntriesByType:()=>[{type:"reload"}]},
        history:{state:null,replaceState(s){this.state=structuredClone(s);}},
        sessionStorage:{getItem:k=>almacen.get(k),setItem:(k,v)=>almacen.set(k,v),removeItem:k=>almacen.delete(k)}
    });
    function reiniciar(){
        const contexto=vm.createContext({window:p.window,URL,AbortController,setTimeout,clearTimeout,Date:p.Reloj});
        for(const archivo of ["haiku-cloudbeds-sesion-v1","supabase-asistente-cloudbeds-informes-v1"]){
            vm.runInContext(fs.readFileSync(require.resolve("../js/"+archivo+".js"),"utf8"),contexto);
        }
        return p.window.HAIKU_CLOUDBEDS_COTEJO_V1;
    }
    const inicial=reiniciar();
    await p.abrir();
    assert.equal(inicial.estadosParaLote().length,2);
    assert.equal(almacen.size,1);
    return {...p,reiniciar,almacen,cambiarSesion(){login="sesion-2";}};
}

test("Recargar recupera el ingreso Full Day y la confirmación solo después de comprobar otra vez el Libro y H",async()=>{
    const p=await pestanaPDF();
    const [dato]=p.almacen.values();
    assert.ok(!dato.includes(p.reserva.titular_nombre)&&!dato.includes(p.reserva.cloudbeds_id));
    const [clave]=Object.values(p.window.history.state);
    assert.equal(clave.llave.extractable,false);
    const lecturas={...p.lecturas};
    let c=p.reiniciar();
    assert.equal(c.estadosParaLote().length,0);
    await Promise.all([c.revalidarPDF(p.cliente),c.revalidarPDF(p.cliente)]);
    assert.ok(p.lecturas.libro>lecturas.libro&&p.lecturas.h>lecturas.h);
    assert.match(c.fuentePDF(),/Libro \+ PDF de hoy/);
    assert.deepEqual(Array.from(c.estadosParaLote(),x=>x.etiqueta).sort(),["Confirmar reserva","Registrar ingreso"]);
    p.reserva.estado_reserva=p.e.estado_estadia="hospedada";
    c=p.reiniciar();
    await c.revalidarPDF(p.cliente);
    assert.deepEqual(Array.from(c.estadosParaLote(),x=>x.etiqueta),["Confirmar reserva"]);
    assert.equal(p.escrituras.length,0);
});

test("No recuperar un PDF de otra sesión, cuenta, día, permisos o con la lectura alterada",async()=>{
    for(const modificar of [p=>p.cambiarSesion(),p=>p.sesion.auth.id="cuenta-b",p=>p.Reloj.instante+=86400000,
        p=>p.rol.editar=false,p=>p.rol.pagos=false,p=>{for(const [k,v] of p.almacen)p.almacen.set(k,(v[0]==="A"?"B":"A")+v.slice(1));}]){
        const p=await pestanaPDF();
        modificar(p);
        const c=p.reiniciar();
        await c.revalidarPDF(p.cliente);
        assert.equal(c.estadosParaLote().length,0);
        assert.equal(p.almacen.size,0);
        assert.equal(p.escrituras.length,0);
    }
});

// Un solo registro del PDF con los totales del grupo, en orden inverso a
// las celdas del Libro. Las edades y los importes no intervienen en el alta.
async function grupoNuevoPDF(cambio){
    const p=await panelPDF();
    p.fichas.length=0;
    const {fila,celda}=caso({full:false,ingreso:false});
    const filas=[{...fila,id:"9000000000090",estado:"confirmada",multiple:true,cabana:null,cabanas:[7,6],
        titular:celda.titular+" Ríos",cantidadCabanas:2,personas:7,noches:2}];
    const reservas=[6,7].map(n=>({...celda,id:"Dic26!CM"+(n+2),coordenadas_origen:{hoja:"Dic26",celda:"CM"+(n+2)},
        cabana:n,adultos:null,huespedes_total:n===6?2:5,huespedes_grupo:7,
        reparto_grupo:{clave:"grupo",cabanas:[6,7],implicito:false,conflicto:false}}));
    p.window.HAIKU_LIBRO_RESERVA_V1.crearLectura=async()=>({
        estado:()=>({...p.fuente}),listarHojas:()=>["Dic26"],
        consultarHojas:async()=>[{hoja:"Dic26",cobertura:{geometria:true},
            fechas:[fila.entrada,fila.salida],reservas:structuredClone(reservas)}]
    });
    p.window.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1={permisoMemoria:()=>true};
    const permiso=p.window.haikuTienePermiso;
    p.window.haikuTienePermiso=k=>k==="reservas.crear"?p.rol.crear!==false:permiso(k);
    cambio?.(filas,reservas,p);
    await p.window.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],p.cliente,null,[{filas}]);
    return {...p,reservas,verificar:(rs=reservas)=>p.cotejo.verificarGrupoNuevo(rs)};
}

test("Un PDF local vigente respalda una sola alta por el grupo exacto, incluso con apellido repetido",async()=>{
    for(const cambio of [null,(filas,rs)=>filas[0].titular=rs[0].titular]){
        const p=await grupoNuevoPDF(cambio);
        const [a,b]=p.reservas;
        assert.equal(p.verificar(),true);
        assert.equal(p.verificar([b,a]),true);
        for(const rs of [[],[a],[a,b,b],[a,a],[a,{...b,huespedes_total:3}],[a,{...b,titular:"Otra Persona"}],
            [a,{...b,reparto_grupo:{...b.reparto_grupo,implicito:true}}],
            [a,{...b,reparto_grupo:{...b.reparto_grupo,cabanas:[7,8]}}]])assert.equal(p.verificar(rs),false);
        p.rol.crear=false;
        assert.equal(p.verificar(),false);
        p.rol.crear=true;
        p.fuente.generacion++;
        assert.equal(p.verificar(),false);
        await p.cotejo.revalidarPDF(p.cliente);
        assert.equal(p.verificar(),true);
        p.sesion.auth.id="otra";
        assert.equal(p.verificar(),false);
        assert.equal(p.escrituras.length,0);
    }
});

test("Un grupo parcial, ambiguo, ya asociado o con una diferencia no queda acreditado por el PDF",async()=>{
    for(const cambio of [
        fs=>fs[0].estado="pendiente",fs=>fs[0].personas=6,fs=>fs[0].titular="Otra Persona",
        fs=>fs[0].salida="2026-12-27",fs=>fs[0].cabanas=[6,6],fs=>fs[0].cabanas=[6,8],
        fs=>fs.push(structuredClone(fs[0])),fs=>fs.push({...fs[0],id:"9000000000091",cabanas:[7,8]}),
        fs=>fs[0].pdfCanal.registro="2026-12-15",fs=>fs[0].soloLectura=false,
        (_,rs)=>rs[1].reparto_grupo.implicito=true,(_,rs)=>rs[1].huespedes_total=3,
        (_,rs)=>rs[1].estado_confirmacion="pendiente_por_color",(_,rs)=>rs[1].titular="Otra Persona",
        (fs,rs,p)=>{p.reserva.cloudbeds_id=fs[0].id;p.fichas.push({reserva:p.reserva,e:p.e});},
        (fs,rs,p)=>{p.e.cabanas.numero=6;p.fichas.push({reserva:p.reserva,e:p.e});}
    ]){
        const p=await grupoNuevoPDF(cambio);
        assert.equal(p.verificar(),false,String(cambio));
        assert.equal(p.escrituras.length,0);
    }
});

test("El día siguiente y un informe posterior de la cuenta invalidan el grupo de la pestaña",async()=>{
    const p=await grupoNuevoPDF();
    assert.equal(p.verificar(),true);
    p.Reloj.instante+=86400000;
    assert.equal(p.verificar(),false);
    const q=await grupoNuevoPDF();
    Object.assign(q.window,{crypto:require("node:crypto").webcrypto,TextEncoder});
    q.cliente.rpc=async nombre=>{
        assert.equal(nombre,"haiku_libro_novedades_pdf_v1");
        return {data:{desde:null,hasta:Date.parse("2026-12-23T19:55:00Z"),cambios:[]}};
    };
    await q.cotejo.revalidarPDF(q.cliente);
    assert.equal(q.verificar(),false);
});
