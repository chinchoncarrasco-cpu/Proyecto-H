const { test } = require("node:test");
const assert = require("node:assert/strict");
require("../js/haiku-libro-semantica-v1.js");
const api = require("../js/haiku-cloudbeds-informes-v1.js");

const entrada = "2026-12-24", salida = "2026-12-26";
const nombre = "Amalia Robles";
const fila = {tipo:"reserva", id:"9000000000001", cabana:8, cabanas:[8], personas:5,
    titular:nombre, entrada,salida, noches:2,estado:"confirmada", resumenReservas:true,desdeListado:true,
    total:120000, pagado:0, saldo:120000, devolucion:0, origenes:[{archivo:"ejemplo.xlsx", fila:2}]};
const estadia = {entrada,salida,titular:nombre,cabana:8,estado:"confirmada",estadiaId:"E",reservaId:"H"};
const libro = {cabana:8, fecha_checkin:entrada, fecha_checkout:salida, titular:nombre,
    estado_confirmacion:"confirmada_por_color", noches:2,geometria_inequivoca:true};
function comparar(r, celdas, proyecto=[]) {
    return api.comparar([r], {proyecto:{disponible:true,reservas:proyecto},
        libro:{hojas:[{hoja:"Dic26", cobertura:{geometria:true}, fechas:[entrada,salida],
            reservas:celdas.map(celda=>({...libro,...celda}))}]}})[0];
}
const ocupacion = r => r.diferencias?.find(d=>d.campo==="huéspedes");

test("Un adulto y los menores cuentan en el total. Una diferencia real sigue visible con cobro de Airbnb", () => {
    const r = comparar({...fila,canal:"Airbnb (API)",pagado:120000,saldo:0,cobraHotel:false},
        [{adultos:3,ninos:1}], [{...estadia,huespedes_total:5,adultos:0,ninos:0}]);
    assert.deepEqual(ocupacion(r.libro),{campo:"huéspedes",cloudbeds:"5",fuente:"4"});
    assert.equal(r.libro.estado,"dato_distinto");
    assert.equal(r.proyecto.estado,"coincide");
    assert.equal(r.cobroAirbnb,true);
    assert.equal(r.propuestaReserva,null);
});

test("Si los totales coinciden no importa que falte el detalle de edad. La creación mantiene esa distinción", () => {
    const tres = {...fila,personas:3};
    const r = comparar(tres,[{huespedes_total:3}],[{...estadia,adultos:2,ninos:1}]);
    assert.equal(r.libro.estado,"coincide");
    assert.equal(r.proyecto.estado,"coincide");
    for(const celdas of [[],[{huespedes_total:3,adultos:null,ninos:null}]]){
        const p = comparar(tres,celdas).propuestaReserva;
        assert.equal(p.tipo,"crear");
        assert.equal(p.datos.huespedes_total,3);
        assert.equal(p.datos.adultos,null);
        assert.equal(p.datos.ninos,null);
    }
    const conocida = comparar(tres,[{adultos:2,ninos:1}]).propuestaReserva;
    assert.equal(conocida.datos.adultos,2);
    assert.equal(conocida.datos.ninos,1);
    assert.equal(conocida.datos.huespedes_total,undefined);
});

test("Una diferencia de ocupación impide proponer alta o confirmación sin descartar otros cambios", () => {
    const otra = {huespedes_total:4};
    assert.equal(comparar(fila,[otra]).propuestaReserva,null);
    assert.equal(comparar(fila,[{huespedes_total:5,ocupacion_contradictoria:true}]).propuestaReserva,null);
    const r = comparar(fila,[{adultos:5}],[{...estadia,estado:"pendiente",huespedes_total:4}]);
    assert.deepEqual(r.proyecto.diferencias.map(d=>d.campo),["estado","huéspedes"]);
    assert.equal(r.propuestaReserva,null);
    assert.equal(comparar({...fila,fullDay:true},[{huespedes_total:5}]).propuestaReserva,null);
});

test("Identidad incierta, fechas distintas y ausencia de evidencia no se informan como discrepancias de personas", () => {
    for (const entradaLibro of [{}, {geometria_inequivoca:false,adultos:4}, {adultos:4, titular:"Inés Vergara"},
        {adultos:4,fecha_checkout:"2026-12-27"}, {huespedes_grupo:19}]) {
        assert.equal(ocupacion(comparar(fila,[entradaLibro]).libro),undefined);
    }
});

test("Un solo total de grupo, reparto local y discrepancia de la reserva completa", () => {
    const cabanas = [7,8,9,11];
    const grupo = {...fila,multiple:true,cabana:null,cabanas,cantidadCabanas:4,personas:19,noches:8};
    const celdas = cabanas.map(cabana=>({cabana,huespedes_grupo:19}));
    const ok = comparar(grupo,celdas);
    assert.equal(ocupacion(ok.libro),undefined);
    assert.equal(ok.libro.estado,"informativo");
    assert.ok(!ok.propuestaReserva);
    const revisar = comparar({...grupo,personas:18},celdas);
    assert.deepEqual(revisar.libro.diferencias,[{campo:"huéspedes",cloudbeds:"18",fuente:"19"}]);
    const dos = {...grupo,cabanas:[6,7],cantidadCabanas:2,personas:7,noches:4};
    const reparto = [{cabana:6,huespedes_grupo:7,huespedes_total:2},{cabana:7,huespedes_grupo:7,huespedes_total:5}];
    assert.equal(ocupacion(comparar(dos,reparto).libro),undefined);
    assert.equal(ocupacion(comparar(dos,[reparto[0],{...reparto[1],huespedes_total:6}]).libro).fuente,"Cifras incompatibles");
    const iguales = dos.cabanas.map(cabana=>({cabana,huespedes_total:2}));
    assert.equal(ocupacion(comparar(dos,iguales).libro).fuente,"4");
    assert.equal(ocupacion(comparar(dos,[iguales[0]]).libro),undefined);
});

const cabeceras = [
    ["Check-In Date","Reservation Source","Reservation Origin","Reservation Number","Booked Room Types",
        "Primary Guest Full Name","Grand Total","Reservation Paid Amount","Reservation Balance Due",
        "Reservation Total Room Revenue","Reservation Room Nights","Reservation Guest Count"],
    ["Check-Out Date","Reservation Status","Third Party Confirmation Number","Booking Date Time - Property",
        "Booking Window","Hotel Collect Booking Flag","Rate Plans - Private Names","Rate Plans - Public Names",
        "Rate Plans - Channel Names","Cancel for Any Reason (CFAR)"]
];
function pagina(numero,total,bloque,valores) {
    const items = [{x:0,y:594,str:"Page "+numero+" / "+total},{x:10,y:594,str:"Generated on: test"}];
    const nombre = "Reservations by Reservation Source and Origin";
    if (bloque === null) items.push({x:10,y:30,str:nombre});
    else {
        items.push({x:10,y:62,str:nombre+" — columns "+(bloque ? "13–22" : "1–12")+" of 22"});
        [cabeceras[bloque],...valores].forEach((celdas,i)=>celdas.forEach((v,j)=>
            v.split("|").forEach((str,k)=>items.push({x:39+j*60,y:79+i*32+k*9,str}))));
    }
    return {items,height:612,width:792};
}
test("El PDF horizontal empareja bloques con paginaciones distintas, excluye portada y solo permite comparar", () => {
    const cab = [entrada,"Web","-","9000000000001","Cabaña Dos|Ambientes (8)","Amalia|Robles","120000.0","0.0","120000.0","100840.0","2","5"];
    const otra = cab.map((v,j)=>({3:"9000000000002",4:"Cabaña Deluxe",11:"3"})[j]??v);
    const estado = [salida,"Confirmed","-","-","0","Yes","Base","Base","-","-"];
    const paginas = [pagina(1,4,null),pagina(2,4,0,[cab]),pagina(3,4,0,[otra]),pagina(4,4,1,[estado,estado])];
    assert.equal(api.esPDFReservasPorCanal(paginas), true);
    assert.equal(api.esPDFReservasPorCanal([paginas[0]]), false);
    const resultado = api.preparar([api.parsearPDF(paginas,"ejemplo.pdf")]);
    assert.equal(resultado.length,2);
    assert.deepEqual(resultado.map(x=>[x.cabana,x.personas,x.total]),[[8,5,120000],[5,3,120000]]);
    assert.equal(resultado[0].titular,nombre);
    assert.equal(resultado[0].soloLectura,true);
    assert.deepEqual(resultado[0].origenes.map(o=>o.pagina),[2,4]);
    assert.equal(ocupacion(comparar(resultado[0],[{adultos:3,ninos:1}]).libro).fuente,"4");
    assert.equal(comparar({...resultado[0],devolucion:0},[{adultos:5}]).propuestaReserva,null);
    for(const ultima of [pagina(4,4,1,[estado]),pagina(4,4,1,[[entrada,...estado.slice(1)],estado]),pagina(4,9,1,[estado,estado])]){
        assert.throws(()=>api.parsearPDF([...paginas.slice(0,3),ultima],"cortado.pdf"),/dos secciones/);
    }
});

test("Dos tramos con idéntica evidencia y estado distinto conservan la revisión, sin duplicar huéspedes ni unir pagos", () => {
    const cabanas = [1,4,6], ingreso = "2026-12-31", corte = "2027-01-01", egreso = "2027-01-02";
    const grupo = {...fila, entrada:ingreso, salida:egreso, multiple:true, cabana:null, cabanas,
        cantidadCabanas:3, personas:9,noches:6};
    const hojas = ["Dic26","Ene27"].map((hoja,i)=>({
        hoja, fechas:[i ? corte : ingreso], cobertura:{geometria:true},
        reservas:cabanas.map(cabana=>({
            id:hoja+"!C"+cabana, tipo_estadia:"alojamiento", titular:nombre,cabana,hoja,geometria_inequivoca:true,
            fecha_checkin:i ? corte : ingreso, fecha_checkout:i ? egreso : corte, noches:1,
            fechas_ocupadas:[i ? corte : ingreso], fecha_ingreso_libro:"2026-12-07",
            coordenadas_origen:{hoja,celda:"C"+cabana},texto_original:nombre+" // 7ADL 3KID",
            huespedes_grupo:10, reparto_grupo:{cabanas,conflicto:false},
            estado_confirmacion:i ? "pendiente_por_color" : "confirmada_por_color"
        }))
    }));
    const cruzar = () => api.comparar([grupo],{libro:{hojas},proyecto:{disponible:true,reservas:[]}})[0];
    const r = cruzar();
    assert.equal(r.continuidadLibroPendiente,true);
    assert.deepEqual(ocupacion(r.libro),{campo:"huéspedes",cloudbeds:"9",fuente:"10"});
    assert.ok(!r.propuestaReserva && !r.pagoIncorporable);
    hojas[1].reservas[1].texto_original+=" // Modificada";
    assert.equal(ocupacion(cruzar().libro),undefined);
    hojas[1].reservas.pop();
    assert.equal(ocupacion(cruzar().libro),undefined);
});

// Ejecuta el mismo analizar() del panel, con documentos sintéticos y lecturas
// locales. El cliente no ofrece RPC, actualizaciones ni operaciones de escritura.
function panelCotejo(cambios = {}, reloj = Date) {
    const fs = require("node:fs"), vm = require("node:vm");
    const r = {...libro, tipo_estadia:"alojamiento", id:"Dic26!C10", adultos:3, ninos:1,
        coordenadas_origen:{hoja:"Dic26",celda:"C10"}, ...cambios};
    const estado = {generacion:1,version:"copia-a",cargado:true};
    const hoja = {hoja:"Dic26",cobertura:{geometria:true},fechas:[entrada,salida],reservas:[r]};
    const eventos = new Map(), memoria = {avisos:0,actualizar(){this.avisos++;}};
    const window = {
        document:{currentScript:{src:"https://example.invalid/js/informes.js"}},
        fetch:async()=>({ok:true,text:async()=>""}), addEventListener:(e,f)=>eventos.set(e,f),
        HAIKU_CLOUDBEDS_INFORMES_V1:api, HAIKU_LIBRO_SEMANTICA:require("../js/haiku-libro-semantica-v1.js"),
        HAIKU_LIBRO_MEMORIA_V1:memoria,
        HAIKU_LIBRO_RESERVA_V1:{estado:()=>({...estado}),crearLectura:async()=>{
            const copia = {...estado};
            return {estado:()=>copia,listarHojas:()=>["Dic26"],consultarHojas:async()=>[hoja]};
        }},
        haikuSesion:{auth:{id:"cuenta-a"},usuario:{activo:true}}, haikuTienePermiso:p=>p==="reservas.ver"
    };
    vm.runInNewContext(fs.readFileSync(require.resolve("../js/supabase-asistente-cloudbeds-informes-v1.js"),"utf8"),
        {window, URL, AbortController, setTimeout, clearTimeout, Date:reloj});
    const cliente = {
        auth:{getSession:async()=>({data:{session:{user:{id:window.haikuSesion.auth.id}}}})},
        from:()=>({select(){return this;},gte(){return this;},lte(){return this;},in(){return this;},order(){return this;},
            range:async()=>({data:[]})})
    };
    const leer=(filas,archivos=[])=>window.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar(archivos,cliente,null,[{filas}]);
    return {r,estado,hoja,memoria,window,cliente,leer,eventos,cotejo:window.HAIKU_CLOUDBEDS_COTEJO_V1};
}

test("El listado alerta por 4 frente a 5 antes del alta. Solo otro cotejo válido permite levantar el aviso", async () => {
    const {r, leer, cotejo, memoria, hoja} = panelCotejo();
    assert.equal(cotejo.consultar(r),null);
    await leer([{...fila,soloLectura:true}]);
    const alerta = cotejo.consultar(structuredClone(r));
    assert.equal(alerta.estado,"conflicto");
    assert.match(alerta.motivo,/Libro 4.*Cloudbeds 5/);
    assert.ok(!JSON.stringify(alerta).includes(nombre) && !JSON.stringify(alerta).includes(fila.id));
    assert.equal(memoria.avisos,1);
    for (const diferencias of [{titular:"Otros Datos"},{cabana:3},{fecha_checkout:"2026-12-27"},
        {adultos:4},{coordenadas_origen:{hoja:"Dic26",celda:"D10"}}]) {
        assert.equal(cotejo.consultar({...r,...diferencias}),null);
    }
    const coincide = {...fila,personas:4};
    for (const filas of [
        [fila], [{...coincide,tipo:"nota",desdeListado:false}], [{...coincide,id:"9000000000002"}],
        [{...coincide,estado:"no_show"}],[{...coincide,id:null}],[{...coincide,estado:"cancelada",tipo:"cancelacion"}],
        [{...coincide,personas:null}],[{...coincide,fullDay:true}],[{...coincide,titular:"Otras Personas"}],
        [coincide,coincide], [coincide, fila], [coincide,{...coincide,id:"9000000000002"}]
    ]) await leer(filas);
    await leer([coincide],[{file:{name:"cortado.xlsx",arrayBuffer:async()=>{throw Error("Incompleto");}}}]);
    hoja.cobertura.geometria = false;
    await leer([coincide]);
    assert.deepEqual(cotejo.consultar(r),alerta);
    assert.equal(cotejo.revision(),1);
    assert.equal(memoria.avisos,1);
    hoja.cobertura.geometria = true;
    await leer([coincide]);
    assert.equal(cotejo.consultar(r).estado,"coincide");
    assert.equal(memoria.avisos,2);
    assert.equal(cotejo.revision(),2);
});

test("Si difiere la salida el aviso compara fechas. El Full Day, grupos e identidades dudosas no generan alertas", async () => {
    const {r,leer,cotejo}=panelCotejo({fecha_checkout:"2026-12-27",noches:3});
    await leer([fila]);
    assert.equal(cotejo.consultar(r).estado,"conflicto");
    assert.match(cotejo.consultar(r).motivo,/Libro .*27-12-2026.*Cloudbeds .*26-12-2026/);
    for (const cambios of [{tipo_estadia:"full_day",fecha_checkout:entrada,noches:0},
        {huespedes_grupo:8},{geometria_inequivoca:false},{ocupacion_contradictoria:true},{titular:"Otra Persona"}]) {
        const p=panelCotejo(cambios);
        await p.leer([fila]);
        assert.equal(p.cotejo.consultar(p.r),null);
        assert.equal(p.memoria.avisos,0);
    }
});

test("Cotejos aislados por cuenta, autorización, generación y versión del Libro", async () => {
    for (const cambiar of [p=>p.estado.generacion++,p=>p.estado.version="copia-b",p=>p.window.haikuSesion.auth.id="b",
        p=>p.window.haikuTienePermiso=()=>false,p=>p.eventos.get("haiku:memoria-fin-sesion")(),
        p=>p.eventos.get("haiku:libro-cambio")()]) {
        const p=panelCotejo();
        await p.leer([fila]);
        assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
        cambiar(p);
        assert.equal(p.cotejo.consultar(p.r),null);
        assert.equal(p.cotejo.revision(),2);
    }
});

test("El listado horizontal leído por el panel solo aporta el cotejo de una alta con Proyecto H disponible", async () => {
    const cab=[entrada,"Web","-",fila.id,"Cabaña Dos|Ambientes (8)","Amalia|Robles","120000.0","0.0","120000.0","100840.0","2","5"];
    const estado=[salida,"Confirmed","-","-","0","Yes","Base","Base","-","-"];
    const {filas}=api.parsearPDF([pagina(1,3,null),pagina(2,3,0,[cab]),pagina(3,3,1,[estado])],"sintetico.pdf");
    const p=panelCotejo();
    const from=p.cliente.from;
    p.cliente.from=()=>{throw Error("Proyecto no disponible");};
    await p.leer(filas);
    assert.equal(p.cotejo.consultar(p.r),null);
    p.cliente.from=tabla=>({...from(), range:async()=>({data:tabla==="reserva_estadias"?[{
        id:"e",reserva_id:"r",fecha_ingreso:entrada,fecha_salida:salida,estado_estadia:"confirmada",
        cabanas:{numero:8},reservas:{id:"r",titular_nombre:nombre,cloudbeds_id:fila.id,estado_reserva:"confirmada"}
    }]:[]})});
    await p.leer(filas);
    assert.equal(p.cotejo.consultar(p.r),null);
    p.cliente.from=from;
    const informe=await p.leer(filas);
    assert.equal(informe.filas[0].propuestaReserva,null);
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
    assert.equal(p.memoria.avisos,1);
    const igual=panelCotejo({adultos:4});
    await igual.leer(filas);
    assert.equal(igual.cotejo.consultar(igual.r),null);
    assert.equal(igual.memoria.avisos,0);
    await p.leer([{...filas[0],personas:4}]);
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
    await p.leer([{...fila,personas:4,resumenReservas:undefined}]);
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
});

test("Una coincidencia queda invalidada ante referencias ambiguas, sin afectar a otras estadías o alertas", async () => {
    const igual={...fila,personas:4};
    const otra={...igual,id:"9000000000002"};
    for (const nuevas of [[igual,otra],[otra,igual],[igual,fila],[otra],
        [igual,{...otra,salida:"2026-12-27",noches:3}]]) {
        const p=panelCotejo();
        const siguiente={...p.r,fecha_checkin:"2026-12-28",fecha_checkout:"2026-12-30",
            coordenadas_origen:{hoja:"Dic26",celda:"K10"},id:"Dic26!K10"};
        p.hoja.reservas.push(siguiente);
        p.hoja.fechas.push(siguiente.fecha_checkin,siguiente.fecha_checkout);
        await p.leer([igual,{...igual,id:"9000000000003",entrada:siguiente.fecha_checkin,salida:siguiente.fecha_checkout}]);
        assert.equal(p.cotejo.consultar(p.r).estado,"coincide");
        await p.leer(nuevas);
        assert.equal(p.cotejo.consultar(p.r),null);
        assert.equal(p.cotejo.consultar(siguiente).estado,"coincide");
        assert.equal(p.memoria.avisos,2);
    }
    const p=panelCotejo();
    await p.leer([igual]);
    await p.leer([{...otra,personas:5}]);
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
    await p.leer([igual,otra]);
    await p.leer([igual]);
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
    await p.leer([otra]);
    assert.equal(p.cotejo.consultar(p.r).estado,"coincide");
});

test("Una consulta que llegó tarde no borra la discrepancia de una lectura posterior", async () => {
    const p=panelCotejo();
    let terminar;
    const pausa = new Promise(resolve=>{terminar=resolve;});
    const crear = p.window.HAIKU_LIBRO_RESERVA_V1.crearLectura;
    let primera=true;
    p.window.HAIKU_LIBRO_RESERVA_V1.crearLectura=async()=>{
        const copia=await crear();
        if(primera){primera=false;await pausa;}
        return copia;
    };
    const previa=p.leer([{...fila,personas:4}]);
    await p.leer([fila]);
    terminar();
    await previa;
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
    assert.equal(p.memoria.avisos,1);
});

test("La confirmación distinta impide proponer un alta y solo se despeja con evidencia completa",async()=>{
    for(const [delLibro,delInforme] of [["confirmada","pendiente"],["pendiente","confirmada"]]){
        const p=panelCotejo({estado_confirmacion:delLibro+"_por_color"});
        const f={...fila,personas:4,estado:delInforme};
        const modelo=await p.leer([f]);
        assert.equal(modelo.filas[0].propuestaReserva,null);
        const conflicto=p.cotejo.consultar(p.r);
        assert.equal(conflicto.estado,"conflicto");
        assert.ok(conflicto.motivo.includes("Libro "+delLibro));
        assert.ok(conflicto.motivo.includes("Cloudbeds "+delInforme));
        assert.equal(p.cotejo.consultar({...p.r,estado_confirmacion:delInforme+"_por_color"}),null);
        const acuerdo={...f,estado:delLibro};
        await p.leer([{...acuerdo,soloLectura:true}]);
        assert.equal(p.cotejo.consultar(p.r),conflicto);
        await p.leer([acuerdo]);
        assert.equal(p.cotejo.consultar(p.r).estado,"coincide");
    }
    const dos=panelCotejo();
    await dos.leer([{...fila,estado:"pendiente"}]);
    const aviso=dos.cotejo.consultar(dos.r);
    assert.match(aviso.motivo,/Libro 4.*Cloudbeds 5/);
    assert.match(aviso.motivo,/Libro confirmada.*Cloudbeds pendiente/);
});

function panelDeGrupo(reloj) {
    const cabanas=[6,7];
    const grupo={...fila,multiple:true,cabana:null,cabanas,cantidadCabanas:2,personas:7,noches:4,estado:"pendiente"};
    const p=panelCotejo({cabana:6,adultos:null,ninos:null,huespedes_total:2,huespedes_grupo:7,
        reparto_grupo:{clave:"grupo-ficticio",cabanas,conflicto:false}},reloj);
    const otra={...p.r,cabana:7,id:"Dic26!C11",coordenadas_origen:{hoja:"Dic26",celda:"C11"},huespedes_total:5};
    p.hoja.reservas.push(otra);
    return {...p,grupo,otra};
}

test("El estado del grupo se coteja una vez contra la suma de las cabañas con reparto verificado",async()=>{
    const p=panelDeGrupo();
    const {filas}=await p.leer([{...p.grupo,soloLectura:true}]);
    assert.equal(filas[0].libro.estado,"dato_distinto");
    assert.deepEqual(filas[0].libro.diferencias,[{campo:"estado",cloudbeds:"pendiente",fuente:"confirmada"}]);
    for (const r of p.hoja.reservas) {
        const alerta=p.cotejo.consultar(r);
        assert.equal(alerta.estado,"conflicto");
        assert.match(alerta.motivo,/Grupo.*6, 7.*Libro confirmada.*Cloudbeds pendiente/);
        assert.doesNotMatch(alerta.motivo,/Huéspedes distintos/);
        assert.equal(p.cotejo.consultar({...r,huespedes_grupo:null,reparto_grupo:null}),null);
    }
    const igual={...p.grupo,estado:"confirmada"};
    await p.leer([{...igual,soloLectura:true}]);
    assert.equal(p.cotejo.consultar(p.otra).estado,"conflicto");
    await p.leer([igual]);
    assert.equal(p.cotejo.consultar(p.r).estado,"coincide");
    assert.equal(p.cotejo.consultar(p.otra).estado,"coincide");
});
test("Un grupo incompleto, ambiguo o ya registrado nunca habilita un cotejo individual",async()=>{
    for(const alterar of [
        p=>p.hoja.reservas.pop(),
        p=>p.otra.titular="Otra Persona",
        p=>p.otra.estado_confirmacion="pendiente_por_color",
        p=>p.otra.reparto_grupo.conflicto=true,
        p=>p.otra.huespedes_total=4,
        p=>p.otra.huespedes_total=null,
        p=>p.otra.huespedes_grupo=8,
        p=>p.otra.geometria_inequivoca=false,
        p=>p.otra.fecha_checkout="2026-12-27",
        p=>p.otra.coordenadas_origen=p.r.coordenadas_origen,
        p=>p.cliente.from=()=>{throw Error("Sin acceso");},
        p=>{
            const from=p.cliente.from;
            p.cliente.from=t=>({...from(),range:async()=>({data:t==="reserva_estadias"?[{
                id:"e",reserva_id:"r",fecha_ingreso:entrada,fecha_salida:salida,estado_estadia:"confirmada",
                cabanas:{numero:7},reservas:{id:"r",titular_nombre:nombre,estado_reserva:"confirmada"}
            }]:[]})});
        }
    ]) {
        const p=panelDeGrupo();
        alterar(p);
        await p.leer([p.grupo]);
        for(const r of p.hoja.reservas) assert.equal(p.cotejo.consultar(r),null);
    }
});

test("El apellido duplicado en el informe del grupo solo permite advertir, nunca validar una identidad",async()=>{
    const p=panelDeGrupo();
    const repetido={...p.grupo,titular:nombre+" Robles"};
    await p.leer([{...repetido,soloLectura:true}]);
    for (const r of p.hoja.reservas) {
        const alerta=p.cotejo.consultar(r);
        assert.equal(alerta?.estado,"conflicto");
        assert.match(alerta.motivo,/Libro confirmada.*Cloudbeds pendiente/);
    }
    await p.leer([{...repetido,estado:"confirmada"}]);
    assert.equal(p.cotejo.consultar(p.r)?.estado,"conflicto");
    for(const alteracion of [
        {titular:nombre+" Rojas"}, {titular:nombre+" Robles Robles"}, {titular:"Robles Robles"},
        {personas:8}, {cabanas:[7,8]}, {estado:"confirmada"}
    ]) {
        const q=panelDeGrupo();
        await q.leer([{...repetido,...alteracion}]);
        assert.equal(q.cotejo.consultar(q.r),null);
    }
    const ambigua=panelDeGrupo();
    await ambigua.leer([repetido,{...ambigua.grupo,estado:"confirmada",id:"9000000000002"}]);
    for(const r of ambigua.hoja.reservas)assert.equal(ambigua.cotejo.consultar(r),null);
});

test("Sólo viajan a la memoria valores verificados por el comparador de informes",async()=>{
    const p=panelCotejo();
    await p.leer([{...fila,soloLectura:true,estado:'pendiente'}]);
    const d=p.cotejo.consultar(p.r);
    assert.deepEqual(structuredClone(d.detalle),{fuente:'pdf',personas:[4,5],confirmacion:['confirmada','pendiente']});
    const b=panelCotejo({fecha_checkout:'2026-12-27',noches:3});
    await b.leer([fila]);
    assert.deepEqual(structuredClone(b.cotejo.consultar(b.r).detalle),{fuente:'resumen',fechas:[entrada,salida]});
});

const registro = "2026-12-21";
const emision = "2026-12-23 16:50:00 UTC";
const relojPDF = () => class extends Date {
    static instante = Date.parse("2026-12-23T17:00:00Z");
    static now(){return this.instante;}
};
function informeCanal({sello=emision,grupo=false,modificar=()=>{}}={}) {
    const cab=[entrada,"Web","-",fila.id,grupo?"Cabaña Loft Clásico 6, Cabaña Dos Ambientes (7)":"Cabaña Dos Ambientes (8)",
        grupo?"Amalia|Robles Robles":"Amalia|Robles","120000.0","0.0","120000.0","100840.0",grupo?"4":"2",grupo?"7":"4"];
    const estado=[salida,"Confirmed","-",registro+" 15:50:12","3","Yes","Base Rate","Base Rate","-","-"];
    const a=[cab], b=[estado];
    modificar(a,b);
    const paginas=[pagina(1,3,null),pagina(2,3,0,a),pagina(3,3,1,b)];
    for(const p of paginas)p.items[1].str="Generated on: "+sello;
    return api.parsearPDF(paginas,"ejemplo.pdf").filas;
}
test("El ingreso y los abonos de dos PDF se muestran aunque el Libro mantenga una diferencia de ocupación",async()=>{
    const reloj=relojPDF(), p=panelCotejo({fecha_ingreso_libro:registro,adultos:2},reloj);
    p.window.haikuTienePermiso=()=>true;
    const antes=informeCanal({modificar:(_,b)=>b[0][1]="Confirmation Pending"});
    const despues=informeCanal({sello:"2026-12-23 16:52:00 UTC",modificar:a=>{a[0][7]="60000.0";a[0][8]="60000.0";}});
    const primero=await p.leer(antes);
    assert.equal(p.cotejo.novedadesPDF(),null);
    const segundo=await p.leer(despues);
    const datos=p.cotejo.novedadesPDF();
    assert.deepEqual(structuredClone(datos.cambios),[{titular:nombre,cabanas:[8],entrada,
        estadoAnterior:"pendiente",estado:"confirmada",pago:60000,saldo:60000}]);
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
    assert.ok(!JSON.stringify(p.cotejo.consultar(p.r)).includes("60000"));
    for(const m of [primero,segundo]){
        assert.equal(m.filas[0].propuestaReserva,null);
        assert.equal(m.filas[0].soloLectura,true);
    }
    await p.leer(despues);
    await p.leer(antes);
    assert.deepEqual(p.cotejo.novedadesPDF(),datos);
    const ingreso=await p.leer(informeCanal({sello:"2026-12-23 16:55:00 UTC",modificar:(a,b)=>{
        b[0][1]="In-House";a[0][7]="120000.0";a[0][8]="0.0";
    }}));
    assert.equal(ingreso.filas[0].estado,"hospedada");
    const [cambio]=p.cotejo.novedadesPDF().cambios;
    assert.equal(cambio.pago,60000);
    assert.equal(cambio.saldo,0);
    assert.equal(cambio.estado,"hospedada");
    cambiarLibroPDF(p);
    await p.cotejo.revalidarPDF(p.cliente);
    assert.deepEqual(p.cotejo.novedadesPDF().cambios[0],cambio);
    p.window.haikuTienePermiso=k=>k==="reservas.ver";
    assert.equal(p.cotejo.novedadesPDF().cambios[0].pago,undefined);
    assert.equal(p.cotejo.novedadesPDF().cambios[0].saldo,undefined);
    p.eventos.get("haiku:memoria-fin-sesion")();
    assert.equal(p.cotejo.novedadesPDF(),null);
});

test("Dos adjuntos con las mismas reservas usan una sola edición activa y un solo abono por grupo",async()=>{
    const a=informeCanal({grupo:true}),b=informeCanal({grupo:true,sello:"2026-12-23 16:55:00 UTC",
        modificar:filas=>{filas[0][7]="30000.0";filas[0][8]="90000.0";}});
    for(const filas of [[a,b],[b,a]]){
        const reloj=relojPDF(),p=panelCotejo({},reloj);
        p.window.haikuTienePermiso=()=>true;
        p.hoja.reservas=[];
        const m=await p.window.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],p.cliente,null,filas.map(filas=>({filas})));
        assert.equal(m.filas.length,1);
        assert.equal(m.filas[0].pagado,30000);
        assert.equal(p.memoria.avisos,1);
        const datos=p.cotejo.novedadesPDF();
        assert.equal(datos.cambios.length,1);
        assert.deepEqual(Array.from(datos.cambios[0].cabanas),[6,7]);
        assert.equal(datos.cambios[0].pago,30000);
        assert.equal(datos.cambios[0].saldo,90000);
        reloj.instante=Date.parse("2026-12-24T03:00:01Z");
        assert.equal(p.cotejo.novedadesPDF(),null);
    }
});

test("No atribuir pagos por coincidencias ambiguas, saldo aislado, menor tarifa o un permiso que faltaba",async()=>{
    const a=informeCanal()[0],b={...a,pagado:120000,saldo:0};
    for(const filas of [[b,b],[{...b,id:"9000000000002"}],[{...b,titular:"Otro titular"}],
        [{...b,entrada:salida}],[{...b,cabanas:[9]}],[{...b,pdfCanal:{registro:null}}],
        [{...b,saldo:60000}],[{...b,pagado:0}],[{...b,total:60000,pagado:60000}]]){
        assert.deepEqual(api.cambiosEntrePDF([a],filas,true),[]);
    }
    assert.deepEqual(api.cambiosEntrePDF([a,a],[b],true),[]);
    const p=panelCotejo({},relojPDF());
    const original=await p.leer([a]);
    p.window.haikuTienePermiso=()=>true;
    const nuevo=await p.leer([{...b,pdfCanal:{...b.pdfCanal,emitido:a.pdfCanal.emitido+60000}}]);
    assert.ok(original.filas.length&&nuevo.filas.length);
    assert.equal(p.cotejo.novedadesPDF().cambios.length,0);
});

test("PDF de hoy en Chile sirve como evidencia fechada, sin propuestas de escritura ni datos personales en la memoria",async()=>{
    const reloj=relojPDF(),p=panelCotejo({fecha_ingreso_libro:registro},reloj);
    const filas=informeCanal();
    const resultado=await p.leer(filas);
    assert.equal(resultado.filas[0].soloLectura,true);
    assert.equal(resultado.filas[0].propuestaReserva,null);
    assert.deepEqual(structuredClone(p.cotejo.consultar(p.r)),{estado:"coincide",pdf:true,leido:Date.parse("2026-12-23T16:50:00Z")});
    assert.equal(p.cotejo.consultar({...p.r,fecha_ingreso_libro:"2026-12-22"}),null);
    await p.leer(filas);
    assert.equal(p.memoria.avisos,1);
    await p.leer(informeCanal({sello:"2026-12-23 16:55:00 UTC"}));
    assert.equal(p.memoria.avisos,2);
    reloj.instante=Date.parse("2026-12-24T03:00:01Z");
    assert.equal(p.cotejo.consultar(p.r),null);
});
test("La fecha de emisión y la coincidencia de los dos bloques se comprueban antes de resolver",async()=>{
    for(const opciones of [
        {sello:"2026-12-23 02:59:59 UTC"},{sello:"2026-12-23 18:00:00 UTC"},{sello:"sin fecha"},
        {modificar:(_,b)=>b[0][4]="4"}, {modificar:(_,b)=>b[0][3]="-"},
        {modificar:(_,b)=>b[0][6]="Full Day"},
        {modificar:(a,b)=>{a.push(a[0].map((v,i)=>i===3?"999999999":i===4?"Cabaña Deluxe":v));b.push([...b[0]]);}},
        {modificar:(a,b)=>{a.push(a[0].map((v,i)=>i===3?"999999999":i===5?"Otro Titular":v));
            b.push(b[0].map((v,i)=>i===3?"2026-12-20 13:00:00":i===4?"4":v));}}
    ]) {
        const p=panelCotejo({fecha_ingreso_libro:registro},relojPDF());
        await p.leer(informeCanal(opciones));
        assert.notEqual(p.cotejo.consultar(p.r)?.estado,"coincide");
    }
});
test("Un PDF no acredita una ficha sin fecha de registro, con otro día o sin confirmación expresa",async()=>{
    for(const datos of [{},{fecha_ingreso_libro:"2026-12-22"},{fecha_ingreso_libro:registro,estado_confirmacion:null}]) {
        const p=panelCotejo(datos,relojPDF());
        await p.leer(informeCanal());
        assert.notEqual(p.cotejo.consultar(p.r)?.estado,"coincide");
    }
});
test("Volver a subir un PDF anterior a un conflicto de la pestaña no levanta la alerta",async()=>{
    const p=panelCotejo({fecha_ingreso_libro:registro},relojPDF());
    await p.leer(informeCanal());
    await p.leer([fila]);
    await p.leer(informeCanal());
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
});
test("El PDF acredita juntas las dos cabañas del grupo solo con registro, reparto y apellido corroborados",async()=>{
    for(const cambio of [null,p=>delete p.otra.fecha_ingreso_libro,p=>p.otra.fecha_ingreso_libro="2026-12-22",
        p=>p.otra.huespedes_total=3,p=>p.otra.reparto_grupo.implicito=true,p=>p.otra.titular="Otro Nombre",
        p=>p.otra.coordenadas_origen=p.r.coordenadas_origen,p=>p.otra.estado_confirmacion="pendiente_por_color"]){
        const p=panelDeGrupo(relojPDF());
        p.r.fecha_ingreso_libro=p.otra.fecha_ingreso_libro=registro;
        cambio?.(p);
        const {filas}=await p.leer(informeCanal({grupo:true}));
        assert.ok(!filas[0].propuestaReserva);
        for(const r of [p.r,p.otra])assert.equal(p.cotejo.consultar(r)?.estado==="coincide",!cambio);
    }
});
test("Una cabaña ausente del PDF no adquiere un alta ni pierde su conflicto previo",async()=>{
    const p=panelCotejo({fecha_ingreso_libro:registro},relojPDF());
    const soloGrupo=informeCanal({grupo:true});
    await p.leer(soloGrupo);
    assert.equal(p.cotejo.consultar(p.r).estado,"sin_fila");
    await p.leer([fila]);
    await p.leer(soloGrupo);
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
});

test("Un PDF más reciente invalida la coincidencia si cambia el titular, se cancela o aparece un solape",async()=>{
    for (const modificar of [
        a=>a[0][5]="Otro Nombre",(_,b)=>b[0][1]="Cancelled",(_,b)=>b[0][6]="Full Day",
        (a,b)=>{a.push(a[0].map((v,i)=>i===3?"9999900002":i===5?"Otro Nombre":v));b.push([...b[0]]);}
    ]){
        const p=panelCotejo({fecha_ingreso_libro:registro},relojPDF());
        await p.leer(informeCanal());
        assert.equal(p.cotejo.consultar(p.r).estado,"coincide");
        await p.leer(informeCanal({sello:"2026-12-23 16:55:00 UTC",modificar}));
        assert.notEqual(p.cotejo.consultar(p.r)?.estado,"coincide");
        await p.leer(informeCanal());
        assert.notEqual(p.cotejo.consultar(p.r)?.estado,"coincide");
    }
});
test("El orden de emisión de dos informes válidos prevalece sobre el orden de carga",async()=>{
    const pendiente=informeCanal({modificar:(_,b)=>b[0][1]="Confirmation Pending"});
    const confirmado=informeCanal({sello:"2026-12-23 16:56:00 UTC"});
    const p=panelCotejo({fecha_ingreso_libro:registro},relojPDF());
    await p.leer(pendiente);
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
    await p.leer(confirmado);
    assert.equal(p.cotejo.consultar(p.r).estado,"coincide");
    await p.leer(pendiente);
    assert.equal(p.cotejo.consultar(p.r).estado,"coincide");
});
test("Un solape activo en el Libro impide acreditar la ficha por PDF",async()=>{
    const p=panelCotejo({fecha_ingreso_libro:registro},relojPDF());
    p.hoja.reservas.push({...p.r,titular:"Otra Persona",id:"Dic26!D12",coordenadas_origen:{hoja:"Dic26",celda:"D12"}});
    await p.leer(informeCanal());
    assert.notEqual(p.cotejo.consultar(p.r)?.estado,"coincide");
});

test("Cambio de confirmación en el Libro con mascotas y sin desglose conserva la cifra del PDF solo como referencia",async()=>{
    const p=panelCotejo({fecha_ingreso_libro:registro,estado_operativo:"sin_checkin",
        estado_confirmacion:"confirmada_por_color",adultos:null,ninos:null,huespedes_total:null,
        mascotas:2,notas_importantes:["2MASCOTAS"],analisis_titular:{estado:"identificado"}},relojPDF());
    const filas=informeCanal({modificar:(a,b)=>{a[0][11]="2";b[0][1]="Confirmation Pending";}});
    const res=await p.leer(filas);
    const aviso=p.cotejo.consultar(p.r);
    assert.equal(aviso.estado,"conflicto");
    assert.match(aviso.motivo,/Libro confirmada · Cloudbeds pendiente/);
    assert.match(aviso.motivo,/2 huéspedes según PDF · 2 mascotas en el Libro/);
    assert.equal(aviso.totalSugerido,undefined);
    assert.deepEqual(structuredClone(aviso.detalle),{fuente:"pdf",confirmacion:["confirmada","pendiente"]});
    assert.equal(p.r.huespedes_total,null);
    assert.equal(res.filas[0].propuestaReserva,null);
    assert.equal(p.cotejo.estadosParaLote().length,0);
    const nuevo=informeCanal({sello:"2026-12-23 16:55:00 UTC",modificar:a=>{a[0][11]="2";}});
    await p.leer(nuevo);
    assert.equal(p.cotejo.consultar(p.r)?.totalSugerido,2);
    assert.equal(p.r.mascotas,2);
});

test("Solo un PDF inequívoco del día sugiere un total sin edades y sin documento de escritura",async()=>{
    const sinPax={fecha_ingreso_libro:registro,estado_operativo:"sin_checkin",
        adultos:null,ninos:null,huespedes_total:null,analisis_titular:{estado:"identificado"}};
    const p=panelCotejo(sinPax,relojPDF());
    const res=await p.leer(informeCanal());
    assert.equal(res.filas[0].propuestaReserva,null);
    assert.deepEqual(structuredClone(p.cotejo.consultar(p.r)),{estado:"revisar",pdf:true,
        totalSugerido:4,leido:Date.parse("2026-12-23T16:50:00Z")});
    assert.equal(p.r.adultos,null);assert.equal(p.r.huespedes_total,null);
    const rev=p.cotejo.revision();
    await p.leer(informeCanal({modificar:a=>a[0][11]="2"}));
    assert.equal(p.cotejo.consultar(p.r)?.totalSugerido,2);
    assert.ok(p.cotejo.revision()>rev);
    const posterior=relojPDF();
    posterior.instante=Date.parse("2026-12-25T17:00:00Z");
    const anterior=panelCotejo(sinPax,posterior);
    await anterior.leer(informeCanal({sello:"2026-12-25 16:50:00 UTC"}));
    assert.equal(anterior.cotejo.consultar(anterior.r)?.totalSugerido,undefined);
    for(const cambio of [{adultos:1},{ninos:1},{huespedes_grupo:4},{estado_confirmacion:"pendiente_por_color"},
        {geometria_inequivoca:false},{ocupacion_contradictoria:true},{analisis_titular:{estado:"dudoso"}},
        {estado_operativo:"hospedada"},{fecha_ingreso_libro:"2026-12-22"},{resolucion_manual:{}},{advertencias:["Revisar"]}]){
        const b=panelCotejo({...sinPax,...cambio},relojPDF());
        await b.leer(informeCanal());
        assert.equal(b.cotejo.consultar(b.r)?.totalSugerido,undefined,JSON.stringify(cambio));
    }
    for(const informe of [informeCanal({sello:"2026-12-22 16:50:00 UTC"}),[fila],
        informeCanal({modificar:(a,b)=>{a.push([...a[0]]);b.push([...b[0]]);}})]){
        const b=panelCotejo(sinPax,relojPDF());
        await b.leer(informe);
        assert.equal(b.cotejo.consultar(b.r)?.totalSugerido,undefined);
    }
});

test("El PDF solo corrobora la salida del Libro y advierte si otra fila la contradice",async()=>{
    const datos={estado_operativo:"checked_out",fecha_ingreso_libro:registro};
    const salidaPDF=(cambiar=()=>{})=>informeCanal({modificar:(a,b)=>{b[0][1]="Checked Out";cambiar(a,b);}});
    const p=panelCotejo(datos,relojPDF());
    const res=await p.leer(salidaPDF());
    assert.equal(res.filas[0].propuestaReserva,null);
    assert.equal(p.cotejo.consultar(p.r)?.salidaVerificada,true);
    assert.equal(p.cotejo.consultar(p.r)?.estado,"revisar");
    await p.leer(informeCanal({sello:"2026-12-23 16:55:00 UTC"}));
    assert.ok(!p.cotejo.consultar(p.r)?.salidaVerificada);
    assert.equal(p.cotejo.consultar(p.r)?.salidaEnDuda,true);
    for(const cambiar of [a=>a[0][11]="5",a=>a[0][5]="Otra|Persona",(_,b)=>b[0][3]="2026-12-20 03:20:00"]){
        const otra=panelCotejo(datos,relojPDF());
        const lectura=await otra.leer(salidaPDF(cambiar));
        assert.ok(!otra.cotejo.consultar(otra.r)?.salidaVerificada);
        // El tercer archivo es inválido: la fecha de registro contradice
        // el plazo de reserva. No sirve como cotejo en ningún sentido.
        if(lectura.filas[0].pdfCanal)assert.equal(otra.cotejo.consultar(otra.r)?.salidaEnDuda,true);
        else assert.equal(otra.cotejo.consultar(otra.r),null);
    }
});

const sinPersonasPDF={fecha_ingreso_libro:registro,estado_operativo:"sin_checkin",adultos:null,ninos:null,
    huespedes_total:null,analisis_titular:{estado:"identificado"}};
function cambiarLibroPDF(p){
    p.eventos.get("haiku:libro-cambio")();
    p.estado.generacion++;
    p.estado.version="copia-"+p.estado.generacion;
    p.eventos.get("haiku:libro-vista-actualizada")({detail:{cargado:true}});
}
test("Drive renueva el Libro con el PDF abierto y la burbuja vuelve a cotejarlo sin reusar resultados", async()=>{
    const p=panelCotejo(sinPersonasPDF,relojPDF());
    const abierto=await p.leer(informeCanal());
    assert.equal(abierto.filas[0].propuestaReserva,null);
    assert.match(p.cotejo.fuentePDF(),/PDF de hoy · 13:50/);
    cambiarLibroPDF(p);
    assert.equal(p.cotejo.consultar(p.r),null);
    assert.match(p.cotejo.fuentePDF(),/sin verificar/);
    const libro=p.window.HAIKU_LIBRO_RESERVA_V1,crear=libro.crearLectura;
    let lecturas=0;
    libro.crearLectura=()=>{lecturas++;return crear()};
    const revisar=()=>p.cotejo.revalidarPDF(p.cliente);
    await Promise.all([revisar(),revisar()]);
    assert.equal(p.cotejo.consultar(p.r).totalSugerido,4);
    await revisar();
    assert.equal(lecturas,1);
    assert.equal(p.memoria.avisos,1);
    assert.equal(abierto.filas[0].propuestaReserva,null);
    cambiarLibroPDF(p);
    p.r.huespedes_total=3;
    await revisar();
    assert.equal(p.cotejo.consultar(p.r).estado,"conflicto");
    assert.equal(p.cotejo.consultar(p.r).totalSugerido,undefined);
    assert.match(p.cotejo.consultar(p.r).motivo,/Libro 3 · Cloudbeds 4/);
    assert.equal(abierto.filas[0].libro.estado,"coincide");
});

test("Una salida pierde su respaldo al cambiar la ficha y no se cierra al releer un informe",async()=>{
    const p=panelCotejo({estado_operativo:"checked_out",fecha_ingreso_libro:registro},relojPDF());
    const doc=await p.leer(informeCanal({modificar:(_,b)=>b[0][1]="Checked Out"}));
    for(const cambia of [false,true]){
        cambiarLibroPDF(p);
        if(cambia)p.r.estado_operativo="hospedada";
        await p.cotejo.revalidarPDF(p.cliente);
        assert.equal(!!p.cotejo.consultar(p.r)?.salidaVerificada,!cambia);
        assert.equal(doc.filas[0].propuestaReserva,null);
    }
});

test("La comprobación del PDF abierto se limita a la misma sesión, permisos y día en Chile",async()=>{
    for(const invalidar of [
        p=>p.eventos.get("haiku:memoria-fin-sesion")(),
        p=>p.window.haikuSesion.auth.id="otra",
        p=>p.window.haikuTienePermiso=()=>false,
        p=>p.eventos.get("haiku:libro-vista-actualizada")({detail:{cargado:false}}),
        (p,reloj)=>reloj.instante=Date.parse("2026-12-24T03:00:01Z")
    ]){
        const reloj=relojPDF(),p=panelCotejo(sinPersonasPDF,reloj);
        const doc=await p.leer(informeCanal());
        cambiarLibroPDF(p);
        invalidar(p,reloj);
        let intentos=0;
        p.window.HAIKU_LIBRO_RESERVA_V1.crearLectura=()=>{intentos++;throw Error("sin acceso")};
        await p.cotejo.revalidarPDF(p.cliente);
        assert.equal(intentos,0);
        assert.equal(p.cotejo.consultar(p.r),null);
        assert.equal(doc.filas.length,1);
    }
});

test("Una relectura lenta no sustituye el PDF adjuntado después",async()=>{
    const p=panelCotejo(sinPersonasPDF,relojPDF());
    const previo=await p.leer(informeCanal());
    cambiarLibroPDF(p);
    let liberar;
    const libro=p.window.HAIKU_LIBRO_RESERVA_V1,crear=libro.crearLectura;
    const iniciado=new Promise(resolve=>{libro.crearLectura=()=>new Promise(ok=>{liberar=()=>ok(crear());resolve()})});
    const lenta=p.cotejo.revalidarPDF(p.cliente);
    await iniciado;
    libro.crearLectura=crear;
    await p.leer(informeCanal({sello:"2026-12-23 16:52:00 UTC",modificar:a=>a[0][11]="3"}));
    liberar();await lenta;
    assert.equal(previo.filas[0].personas,4);
    assert.equal(p.cotejo.consultar(p.r).totalSugerido,3);
    assert.match(p.cotejo.fuentePDF(),/13:52/);
});

test("Si al adjuntar otro PDF falla la lectura del Libro, se suspende la cifra anterior y se reintenta con el nuevo",async()=>{
    const p=panelCotejo(sinPersonasPDF,relojPDF());
    await p.leer(informeCanal());
    const libro=p.window.HAIKU_LIBRO_RESERVA_V1,crear=libro.crearLectura;
    libro.crearLectura=async()=>{throw Error("Libro ocupado")};
    const nuevo=await p.leer(informeCanal({sello:"2026-12-23 16:54:00 UTC",modificar:a=>a[0][11]="3"}));
    assert.equal(p.cotejo.consultar(p.r)?.totalSugerido,undefined);
    assert.match(p.cotejo.fuentePDF(),/sin verificar/);
    libro.crearLectura=crear;
    await p.cotejo.revalidarPDF(p.cliente);
    assert.equal(nuevo.filas[0].personas,3);
    assert.equal(p.cotejo.consultar(p.r).totalSugerido,3);
    assert.match(p.cotejo.fuentePDF(),/13:54/);
});

function equipoPDF(rpc,reloj=relojPDF()){
    const p=panelCotejo({fecha_ingreso_libro:registro,adultos:3},reloj);
    Object.assign(p.window,{crypto:require("node:crypto").webcrypto,TextEncoder,
        HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1:{permisoMemoria:()=>true},haikuTienePermiso:()=>true});
    p.cliente.rpc=rpc;
    return p;
}
test("Los adjuntos de dos PC se comparan por cuenta. Recuperar la burbuja no sube otra edición ni habilita un cambio remoto",async()=>{
    const enviadas=[],reloj=relojPDF();
    let ultima,datos={desde:null,hasta:null,cambios:[]};
    const rpc=async(nombre,args)=>{
        enviadas.push(structuredClone({nombre,...args}));
        for(const e of args.p_ediciones){
            const f=e.filas[0];
            datos={desde:datos.hasta,hasta:e.emitido,cambios:ultima?[{clave:f.clave,huella:f.huella,
                entrada:f.entrada,cabanas:f.cabanas,estadoAnterior:ultima.estado,estado:f.estado,
                pago:f.pagado-ultima.pagado,saldo:f.total-f.pagado}]:[]};
            ultima=f;
        }
        return {data:structuredClone(datos)};
    };
    const a=equipoPDF(rpc,reloj),b=equipoPDF(rpc,reloj);
    await a.leer(informeCanal({modificar:(_,b)=>b[0][1]="Confirmation Pending"}));
    assert.equal(a.cotejo.novedadesPDF(),null);
    await b.leer(informeCanal({sello:"2026-12-23 16:52:00 UTC",modificar:a=>{a[0][7]="60000.0";a[0][8]="60000.0";}}));
    assert.equal(enviadas.length,2);
    const [uno,dos]=enviadas.map(r=>r.p_ediciones[0].filas[0]);
    assert.match(uno.clave,/^[a-f0-9]{64}$/);
    assert.equal(uno.clave,dos.clave);
    assert.equal(uno.huella,dos.huella);
    assert.ok(enviadas.every(e=>e.nombre==="haiku_libro_novedades_pdf_v1"&&e.p_cuenta==="cuenta-a"));
    assert.doesNotMatch(JSON.stringify(enviadas),/Amalia|Robles|9000000000001|\.pdf|ejemplo|notas/i);
    const local=b.cotejo.novedadesPDF();
    assert.equal(local.cambios[0].pago,60000);
    await a.cotejo.revalidarPDF(a.cliente);
    const remoto=a.cotejo.novedadesPDF();
    assert.equal(remoto.remoto,true);
    assert.deepEqual(structuredClone(remoto.cambios),structuredClone(local.cambios));
    assert.match(a.cotejo.fuentePDF(),/tu cuenta/);
    assert.equal(a.cotejo.resumenPDF(remoto).filas[0].preparar,undefined);
    assert.equal(a.cotejo.consultar(a.r),null);
    const tercero=equipoPDF(rpc,reloj);
    await tercero.cotejo.revalidarPDF(tercero.cliente);
    assert.equal(tercero.cotejo.novedadesPDF().cambios[0].titular,nombre);
    assert.ok(enviadas.slice(2).every(e=>e.p_ediciones.length===0));
    tercero.window.haikuTienePermiso=p=>p!=="pagos.ver";
    assert.equal(tercero.cotejo.novedadesPDF().cambios[0].pago,undefined);
    tercero.window.haikuSesion.auth.id="cuenta-b";
    assert.equal(tercero.cotejo.novedadesPDF(),null);
    reloj.instante=Date.parse("2026-12-24T03:00:00Z");
    assert.equal(a.cotejo.novedadesPDF(),null);
    assert.equal(b.cotejo.novedadesPDF(),null);
});
test("Una caída de la memoria conserva el cotejo local y no filtra montos sin permiso. Se omiten filas ambiguas",async()=>{
    const envios=[];
    const p=equipoPDF(async(n,args)=>{envios.push(structuredClone(args.p_ediciones));throw Error("offline");});
    p.window.haikuTienePermiso=k=>k!=="pagos.ver";
    const anterior=informeCanal({modificar:(_,b)=>b[0][1]="Confirmation Pending"});
    const posterior=informeCanal({sello:"2026-12-23 16:52:00 UTC"});
    await p.leer(anterior);await p.leer(posterior);
    assert.equal(envios.length,2);
    assert.doesNotMatch(JSON.stringify(envios),/total|pagado|saldo/);
    assert.equal(p.cotejo.novedadesPDF().cambios[0].estado,"confirmada");
    const nuevo=equipoPDF(p.cliente.rpc);
    await nuevo.leer([anterior[0],structuredClone(anterior[0])]);
    assert.equal(envios.length,2);
});
