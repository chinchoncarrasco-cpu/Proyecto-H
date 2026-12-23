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

async function panelPDF({ingreso = true, editar = true, pagos = true} = {}) {
    const {fila, anterior, libro, estadia} = caso({full:ingreso, ingreso});
    const fuente = {cargado:true, generacion:1, version:"a".repeat(64)};
    const reserva = {id:"R", cloudbeds_id:fila.id, titular_nombre:estadia.titular, estado_reserva:anterior, grupo_reserva_id:null};
    const e = {id:"E", reserva_id:"R", fecha_ingreso:estadia.entrada, fecha_salida:estadia.salida,
        estado_estadia:anterior, tipo_estadia:ingreso ? "full_day" : "alojamiento", cabanas:{numero:3},
        checkin_realizado_en:null, checkout_realizado_en:null, adultos:2, ninos:0, huespedes_total:2};
    const sesion = {auth:{id:"cuenta-a"},usuario:{activo:true}};
    const rol = {editar, pagos};
    const lecturas = {libro:0, ficha:0, h:0};
    const escrituras = [];
    const cliente = {
        auth:{getSession:async()=>({data:{session:{user:{id:sesion.auth.id}}}})},
        from(tabla) {
            return {select(){return this;},gte(){return this;},lte(){return this;},in(){return this;},order(){return this;},
                async range(){
                    const filas = tabla === "reserva_estadias" ? [{...e,reservas:reserva}] :
                        tabla === "reservas" ? [{...reserva,reserva_estadias:[e]}] : [];
                    if (tabla === "reserva_estadias") lecturas.h++;
                    return {data:structuredClone(filas)};
                }};
        },
        async rpc(nombre, args){
            escrituras.push({nombre,...structuredClone(args)});
            e.estado_estadia = reserva.estado_reserva = args.p_estado;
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
            assert.equal(id,reserva.id);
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
    const abrir = ()=>window.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],cliente,null,
        [documentoPDF(fila,anterior),documentoPDF(fila)]);
    const modelo = await abrir();
    const resumen = ()=>cotejo.resumenPDF(cotejo.novedadesPDF());
    return {window, cotejo, modelo, resumen, abrir, escrituras, e, reserva, fuente, rol, sesion, lecturas, Reloj};
}

test("Dos PDF abren una propuesta individual. Sólo la confirmación escribe estado una vez y nunca aplica el abono", async()=>{
    for (const ingreso of [true,false]) {
        const p = await panelPDF({ingreso});
        const estado = ingreso ? "hospedada" : "confirmada";
        const {filas,resumen} = p.resumen();
        assert.equal(filas.length,1);
        assert.match(resumen,/120\.000/);
        assert.equal(p.modelo.filas[0].propuestaReserva,null);
        assert.equal(filas[0].accion,ingreso ? "Registrar ingreso" : "Confirmar reserva");
        const propuesta = await filas[0].preparar();
        assert.match(propuesta.detalle,/Amalia Rios.*CAB 3/);
        assert.equal(p.escrituras.length,0);
        const envio = propuesta.guardar();
        await assert.rejects(propuesta.guardar());
        assert.match(await envio,/Estado guardado/);
        assert.deepEqual(p.lecturas,{h:3,libro:3,ficha:2});
        assert.equal(p.escrituras.length,1);
        const {p_esperado,...operacion} = p.escrituras[0];
        assert.deepEqual(operacion,{nombre:"haiku_cambiar_estado_reserva_manual_v1",
            p_reserva_id:"R",p_estadia_id:"E",p_estado:estado});
        assert.equal(p_esperado.estado_reserva, ingreso ? "confirmada" : "pendiente");
        assert.equal(p_esperado.estadias[0].id,"E");
        assert.equal(p_esperado.estadias[0].fecha_salida,ingreso ? "2026-12-23" : "2026-12-24");
        assert.equal(p.resumen().filas[0].preparar,undefined);
        await assert.rejects(filas[0].preparar());
        assert.equal(p.escrituras.length,1);
    }
});

test("La copia visual no autoriza acciones. Ver pagos y editar reservas son permisos independientes",async()=>{
    const p = await panelPDF({pagos:false});
    assert.doesNotMatch(p.resumen().resumen,/120\.000/);
    assert.equal(typeof p.resumen().filas[0].preparar,"function");
    const copia = structuredClone(p.cotejo.novedadesPDF());
    assert.equal(p.cotejo.resumenPDF(copia).filas[0].preparar,undefined);
    const lectura = await panelPDF({editar:false});
    assert.equal(lectura.resumen().filas[0].preparar,undefined);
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
        const propuesta = await p.resumen().filas[0].preparar();
        await cambiar(p);
        await assert.rejects(propuesta.guardar(),/cambi|comprobar|revisa|registrado/i,String(cambiar));
        assert.equal(p.escrituras.length,0,String(cambiar));
    }
});
