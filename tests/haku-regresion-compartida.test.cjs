'use strict';
// Diagnóstico independiente. Solo usa ejemplos inventados y los módulos locales de Haku.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const vm = require('node:vm');
const js = nombre => path.resolve(__dirname, '..', 'js', nombre + '-v1.js');
const lector = require(js('haiku-libro-semantica'));
const canon = require(js('haiku-libro-pagos-canon'));
const reglas = require(js('haiku-libro-lenguaje-natural')).crearSemantica(lector, canon);
const informes = require(js('haiku-cloudbeds-informes'));
const persona = 'Emilia Ejemplo';
const color = (rojo=false) => ({rgb:rojo ? 'FFFF0000' : 'FF000000'});
const tramo = (texto, rojo=false, sz=16) => ({texto, font:{sz,color:color(rojo)}});
const rojo = (texto, size) => tramo(texto, true, size);
function leer(...fragmentos) {
    const runs = [tramo(persona + ' // '), ...fragmentos];
    const valor = runs.map(t=>t.texto).join('');
    const hoja = {
        celdas: [
            ...[10,11,12].map((dia,i)=>({r:1,c:2+4*i,valor:dia+' oct',fechaISO:'2026-10-'+dia})),
            {r:2,c:0,valor:'Cabaña 6'}, {r:2,c:2,valor,runs,estiloId:0},
            {r:24,c:2,valor:'Pagos de arriendos de hoy'}
        ],
        estilos:[{fill:{fgColor:{rgb:'FFB4A7D6'}},font:{color:color()}}],
        combinaciones:[{s:{r:2,c:2},e:{r:2,c:4}}]
    };
    const {reservas} = reglas.corregirResultado(canon.corregirResultado(lector.normalizarHoja(hoja,'Oct26')));
    assert.equal(reservas.length,1);
    const r = reservas[0];
    assert.equal(r.texto_original,valor);
    assert.equal(r.titular,persona);
    return r;
}
const rotulo = () => [tramo('2 ADL // '), rojo('F',17), rojo('ULLDAY',18)];
test('F1 · El cambio de tamaño dentro de FULLDAY conserva una estadía diurna sin notas falsas',()=>{
    const r = leer(...rotulo());
    assert.equal(r.tipo_estadia,'full_day');
    assert.equal(r.fecha_checkin,r.fecha_checkout);
    assert.deepEqual(r.notas_importantes,[]);
});
test('F2 · Conservar la instrucción real al lado del rótulo partido',()=>{
    const r = leer(...rotulo(),tramo(' // '),rojo('Dejar batas'));
    assert.equal(r.tipo_estadia,'full_day');
    assert.deepEqual(r.notas_importantes,['Dejar batas']);
});
test('F3 · Una instrucción en rojo sin cortes se conserva',()=>{
    const r = leer(tramo('2 ADL // FULLDAY // '),rojo('Dejar batas'));
    assert.equal(r.tipo_estadia,'full_day');
    assert.deepEqual(r.notas_importantes,['Dejar batas']);
});
test('P1 · Tres PAX no especifican edades',()=>{
    const r = leer(tramo('3 PAX'));
    assert.deepEqual([r.huespedes_total,r.adultos??null,r.ninos??null],[3,null,null]);
});
test('P2 · Dos noches no indican dos personas',()=>{
    const r = leer(tramo('2noches'));
    assert.equal(r.huespedes_total??null,null);
    assert.equal(r.adultos??null,null);
});
test('P3 · Un niño cuenta en el total',()=>{
    const r = leer(tramo('3 ADL + 1 niño'));
    assert.deepEqual([r.huespedes_total,r.adultos,r.ninos],[4,3,1]);
});
function ejemplo(personas,estado='confirmada') {
    const entrada='2026-10-10',salida='2026-10-12',cabana=6;
    const f = {id:'9000000001101',tipo:'reserva',cabana,cabanas:[cabana],entrada,salida,
        titular:persona,estado,personas,noches:2,resumenReservas:true,desdeListado:true,
        total:100000,pagado:0,saldo:100000,devolucion:0,origenes:[{archivo:'ficticio.xlsx',fila:1}]};
    const r = {cabana,titular:persona,fecha_checkin:entrada,fecha_checkout:salida,adultos:3,ninos:1,
        estado_confirmacion:'confirmada_por_color',geometria_inequivoca:true,noches:2};
    const libro = {hojas:[{hoja:'Oct26',cobertura:{geometria:true},fechas:[entrada,salida],reservas:[r]}]};
    return {f,r,libro};
}
function comparar(...args) {
    const {f,libro} = ejemplo(...args);
    return informes.comparar([f],{libro,proyecto:{disponible:true,reservas:[]}})[0];
}
test('C1 · Si se aporta un informe con cinco en lugar de cuatro, el comparador frena el alta',()=>{
    const r = comparar(5);
    assert.equal(r.libro.estado,'dato_distinto');
    assert.deepEqual(r.libro.diferencias.find(d=>d.campo==='huéspedes'),{campo:'huéspedes',cloudbeds:'5',fuente:'4'});
    assert.equal(r.propuestaReserva,null);
});
test('C2 · Si los totales coinciden, el comparador acepta el desglose del Libro',()=>{
    const r = comparar(4);
    assert.equal(r.libro.estado,'coincide');
    assert.equal(r.propuestaReserva?.tipo,'crear');
});
test('C3 · Distinguir el estado del informe del estado inferido por color',()=>{
    const r = comparar(4,'pendiente');
    assert.equal(r.libro.estado,'dato_distinto');
    assert.ok(r.libro.diferencias.some(d=>d.campo==='estado'));
});

async function panel({movil=false,permiso=true,activo=true,informe=false}={}) {
    const document = {
        readyState:'complete',
        documentElement:{dataset:{hakuMobileAssistant:movil?'1':''}},
        getElementById(id) {
            if(id==='seccion-libro-reserva') return {dataset:{libroModo:informe?'informe-readonly':''}};
            if(id==='haiku-libro-reserva-fidelidad-v1') return {};
            if(id==='libro-reserva-quitar') return {addEventListener(){}};
            return null;
        }
    };
    const contexto = vm.createContext({
        document,URL,structuredClone,ArrayBuffer,Uint8Array,console,
        setTimeout, clearTimeout,
        CustomEvent:class {}, dispatchEvent(){}, addEventListener(){},
        MutationObserver:class {observe(){} disconnect(){}},
        haikuSesion:{auth:{id:'10000000-1111-4000-8000-000000000001'},usuario:{activo},roles:['administrador']},
        haikuTienePermiso:p=>permiso && p==='reservas.ver'
    });
    contexto.window = contexto;
    for (const nombre of ['supabase-libro-reserva','supabase-asistente-libro-actualizacion']){
        vm.runInContext(fs.readFileSync(js(nombre),'utf8'),contexto,{filename:nombre});
    }
    const libro = contexto.HAIKU_LIBRO_RESERVA_V1;
    await libro.listo();
    return {
        local:libro.memoriaPersistente,
        puedeConsultar:contexto.HAIKU_ASISTENTE_LIBRO_ACTUALIZACION_V1.permisoMemoria()
    };
}
test('M1 · La web habilita pendientes para la cuenta de prueba autorizada',async()=>{
    assert.equal((await panel()).puedeConsultar,true);
});
test('M2 · El asistente móvil dedicado evita la copia local del Libro',async()=>{
    assert.equal((await panel({movil:true})).local,false);
});
test('M3 · Con el mismo permiso, habilitar la consulta compartida en el asistente móvil',async()=>{
    const web = await panel(), movil = await panel({movil:true});
    assert.equal(web.puedeConsultar,true);
    assert.equal(movil.puedeConsultar,web.puedeConsultar);
});
test('M4 · Sin permiso de reservas o con una cuenta inactiva, mantener cerrada la consulta',async()=>{
    for(const movil of [false,true]){
        assert.equal((await panel({movil,permiso:false})).puedeConsultar,false);
        assert.equal((await panel({movil,activo:false})).puedeConsultar,false);
    }
});
test('M5 · El visor de solo lectura no accede a la memoria operativa',async()=>{
    assert.equal((await panel({informe:true})).puedeConsultar,false);
});

// Comprobar la transición entre el análisis y la decisión que consulta Haku.
// Este cliente no permite guardar, enviar archivos ni conectarse a un servidor.
async function cotejar({cantidad=4,estado='confirmada',salida,soloLectura=false}={}) {
    const {f,r,libro} = ejemplo(cantidad,estado);
    f.soloLectura=soloLectura;
    r.tipo_estadia='alojamiento';
    r.coordenadas_origen={hoja:'Oct26',celda:'C3'};
    r.id='Oct26!C3';
    if(salida) {
        r.fecha_checkout=salida;
        r.noches=3;
        libro.hojas[0].fechas.push(salida);
    }
    const cuenta = {id:'prueba'};
    const fuente = () => ({version:'simulada',generacion:1,cargado:true});
    const lectura = {estado:fuente,listarHojas:()=>['Oct26'],consultarHojas:async()=>libro.hojas};
    const w = {
        document:{currentScript:{src:'https://example.invalid/archivo.js'}},
        fetch:async()=>({ok:true,text:async()=>''}),
        haikuSesion:{auth:cuenta,usuario:{activo:true}},haikuTienePermiso:k=>k==='reservas.ver',
        HAIKU_CLOUDBEDS_INFORMES_V1:informes,HAIKU_LIBRO_SEMANTICA:lector,
        HAIKU_LIBRO_RESERVA_V1:{estado:fuente,crearLectura:async()=>lectura}
    };
    const falso = {
        auth:{getSession:async()=>({data:{session:{user:cuenta}}})},
        from() {
            const peticion={range:async()=>({data:[]})};
            for(const k of ['select','in','gte','lte','order']) peticion[k]=()=>peticion;
            return peticion;
        }
    };
    vm.runInNewContext(fs.readFileSync(js('supabase-asistente-cloudbeds-informes'),'utf8'),{
        URL,window:w,AbortController,setTimeout,clearTimeout
    });
    const consulta = () => w.HAIKU_CLOUDBEDS_COTEJO_V1.consultar(r);
    assert.equal(consulta(),null);
    const modelo=await w.HAIKU_ASISTENTE_CLOUDBEDS_INFORMES_V1.analizar([],falso,null,[{filas:[f]}]);
    assert.equal(modelo.proyectoDisponible,true);
    assert.equal(modelo.errores.length,0);
    assert.equal(modelo.filas.length,1);
    return {detalle:modelo.filas[0].libro, aviso:consulta()};
}
test('C4 · Un informe de solo lectura puede advertir de una persona adicional',async()=>{
    const {aviso}=await cotejar({cantidad:5,soloLectura:true});
    assert.equal(aviso?.estado,'conflicto');
    assert.match(aviso.motivo,/Libro 4.*Cloudbeds 5/);
});
test('C5 · Cuando cambia la salida, el aviso identifica las fechas',async()=>{
    const {aviso}=await cotejar({salida:'2026-10-13',soloLectura:true});
    assert.equal(aviso?.estado,'conflicto');
    assert.match(aviso.motivo,/13-10-2026.*12-10-2026/);
});
test('C6 · La comparación de un informe completo con el mismo estado y ocupación es positiva',async()=>{
    assert.equal((await cotejar()).aviso?.estado,'coincide');
});
test('C7 · Una diferencia de confirmación no debe enviarse como coincidencia completa',async()=>{
    const {aviso,detalle}=await cotejar({estado:'pendiente'});
    assert.ok(detalle.diferencias.some(d=>d.campo==='estado'));
    assert.notEqual(aviso?.estado,'coincide');
});
test('C8 · Un listado de solo lectura que indica pendiente en vez de confirmada debe advertirlo',async()=>{
    const {aviso,detalle}=await cotejar({estado:'pendiente',soloLectura:true});
    assert.ok(detalle.diferencias.some(d=>d.campo==='estado'));
    assert.equal(aviso?.estado,'conflicto');
});
test('C9 · Un listado de solo lectura no basta para levantar una alerta anterior',async()=>{
    const {aviso}=await cotejar({soloLectura:true});
    assert.equal(aviso,null);
});
