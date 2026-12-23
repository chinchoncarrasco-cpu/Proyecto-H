const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');

function bloque(archivo, inicio, fin) {
    const codigo = fs.readFileSync(path.join(__dirname,'..','js',archivo),'utf8');
    const desde = codigo.indexOf(inicio), hasta = codigo.indexOf(fin,desde);
    assert.ok(desde >= 0 && hasta > desde, archivo);
    return codigo.slice(desde,hasta);
}
const fuente = bloque('haiku-fuente-informativa-v1.js','function elementos(','function coincidencias(') +
    bloque('haiku-fuente-informativa-v1.js','async function borrar(','function ampliarDocumento(');
const word = bloque('haiku-word.js','remove.onclick=','function salir(');

// Ejecutamos el manejador real. El diálogo y los dos almacenes solo existen en memoria.
function preparar(accion) {
    const item = {usuario:'cuenta-1', id:'doc-1', titulo:'Prueba', revision:5, archivo:true};
    const mensajes = [], operaciones = [], filtro = {};
    let decidir;
    const dialogos = {confirmar(mensaje,opciones) {
        mensajes.push({mensaje,opciones});
        return new Promise(resolve => { decidir=resolve; });
    }};
    const c = vm.createContext({
        window:{HAIKU_DIALOGOS:dialogos}, usuario:item.usuario, identidad:()=>c.usuario,
        versionUsuario:0, seleccionado:item.id, filas:[item], modo:'documentos', canal:'whatsapp', respuestasIniciales:[],
        crypto:{randomUUID:()=>'marca'}, cargar:async()=>true, mostrarEstado(){}, sincronizarFuente(){},
        operar:async(modo,accion)=>accion({put:fila=>operaciones.push([modo,fila.usuario,fila.id,fila.revision,fila.eliminada])}),
        remove:{}, id:item.id, rev:item.revision, docs:[item], cuenta:item.usuario, active:()=>c.usuario===c.cuenta,
        nombre:()=>item.titulo, loading:false, version:0, bloquear:valor=>{c.loading=valor;},
        guardar:async()=>{operaciones.push('guardar');return true;}, mostrar(){}, actualizar:async()=>{}, aviso(){},
        table:()=>({
            delete(){operaciones.push('borrar'); return this;},
            eq(k,v){filtro[k]=v;return this;}, select(){return this;}, single:async()=>({error:null})
        })
    });
    vm.runInContext(accion==='Quitar'?fuente:word,c);
    return {c, mensajes, operaciones, filtro, decidir:valor=>decidir(valor),
        iniciar:()=>accion==='Quitar'?c.borrar(item):c.remove.onclick()};
}

test('Quitar conserva la opción de retirar una respuesta inicial que aún no existe en el almacén',async()=>{
    const h=preparar('Quitar');
    const original={id:'inicial',titulo:'/ejemplo',canal:'whatsapp'};
    Object.assign(h.c,{modo:'respuestas',respuestasIniciales:[original],seleccionado:original.id,filas:[]});
    const pendiente=h.c.borrar(original);
    h.decidir(true);
    await pendiente;
    assert.deepEqual(h.operaciones,[['readwrite','cuenta-1','inicial',undefined,true]]);
});

for (const accion of ['Quitar','Eliminar']) {
    for (const caso of ['cancelar','cambiar cuenta','cambiar documento','cambiar revisión','aceptar']) {
        test(accion+' espera la decisión y verifica el documento al '+caso,async()=>{
            const h = preparar(accion), pendiente = h.iniciar();
            const estado = await Promise.race([pendiente,new Promise(r=>setImmediate(()=>r('esperando')))]);
            assert.equal(estado,'esperando');
            assert.equal(h.mensajes.length,1);
            assert.match(h.mensajes[0].mensaje,/Prueba/);
            assert.equal(h.mensajes[0].opciones.accion,accion);
            assert.equal(h.mensajes[0].opciones.peligro,true);
            assert.deepEqual(h.operaciones,[]);
            if (caso==='cambiar cuenta') h.c.usuario='cuenta-2';
            if (caso==='cambiar documento') h.c.seleccionado=h.c.id='doc-2';
            if (caso==='cambiar revisión') {
                h.c.rev++;
                h.c.filas=[{...h.c.filas[0],revision:6}];
            }
            h.decidir(caso!=='cancelar');
            await pendiente;
            if (caso!=='aceptar') assert.deepEqual(h.operaciones,[]);
            else if (accion==='Quitar') assert.deepEqual(h.operaciones,[['readwrite','cuenta-1','doc-1',5,true]]);
            else {
                assert.deepEqual(h.operaciones,['guardar','borrar']);
                assert.deepEqual(h.filtro,{propietario:'cuenta-1',id:'doc-1',revision:5});
            }
        });
    }
}
