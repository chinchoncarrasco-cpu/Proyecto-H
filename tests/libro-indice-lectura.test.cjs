const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');

// Instrumentación sólo de test: expone el método privado y fija un Libro ya cargado.
// La implementación de consultas, worker y transacciones se ejecuta sin reemplazos.
function lector({pc=true, anterior=true, guardado=true}={}) {
    const transactions=[], requests=[], workers=[];
    const previous = {buffer: new Uint8Array([2]).buffer};
    const context = vm.createContext({ArrayBuffer, Uint8Array, structuredClone, URL, setTimeout, clearTimeout,
        document:{readyState:'loading',addEventListener(){},currentScript:{src:'https://example.test/js/lector.js?v=test'}},
        matchMedia:()=>({matches:pc}), addEventListener(){}, removeEventListener(){},
        indexedDB:{open(){
            const req={};
            queueMicrotask(()=>{
                req.result={close(){}, transaction(store,mode){
                    transactions.push({store,mode}); assert.equal(mode,'readonly');
                    const tx={objectStore(){return {get(key){
                        requests.push(key); const read={result:anterior?previous:undefined};
                        queueMicrotask(()=>tx.oncomplete()); return read;
                    },put(){throw Error('Prohibido escribir');},clear(){throw Error('Prohibido borrar');}};}};
                    return tx;
                }}; req.onsuccess();
            }); return req;
        }},
        Worker:class {
            constructor(url){this.url=url;workers.push(this);}
            postMessage(message){this.message=message;queueMicrotask(()=>this.onmessage({data:{ok:true,resultado:message.tipo==='semantica_lote'?
                message.nombresHojas.map(hoja=>({hoja,marca:new Uint8Array(message.buffer)[0]})):{nombres:['Sep26'],hojas:[]}}}));}
            terminate(){this.terminated=true;}
        }
    });
    context.window=context;
    const source=fs.readFileSync(path.join(__dirname,'../js/supabase-libro-reserva-v1.js'),'utf8');
    const hook=`
        archivoBuffer = new Uint8Array([1]).buffer;
        libroIndice = {SheetNames:['Sep26']};
        persistenciaConfirmada = ${guardado};
        window.consultaTest = consultarHoja;
        window.lecturaTest = crearLectura;
        window.cambioTest = () => { operacionLibro++; archivoBuffer = new Uint8Array([3]).buffer; cacheConsultas.clear(); };
    `;
    vm.runInContext(source.replace(/\}\)\(\);\s*$/,hook+'})();'),context);
    return {context,transactions,requests,workers};
}
test('índice anterior usa sólo readonly y el worker existente con copia del buffer',async()=>{
    const h=lector();const r=await h.context.consultaTest('','anterior','indice');
    assert.equal(r.nombres[0],'Sep26');assert.deepEqual(h.requests,['anterior']);
    assert.equal(h.transactions.length,1);assert.equal(h.workers[0].message.tipo,'indice');
    assert.equal(new Uint8Array(h.workers[0].message.buffer)[0],2);assert.ok(h.workers[0].terminated);
    await h.context.consultaTest('','anterior','indice');assert.equal(h.transactions.length,1);
});
test('sin anterior: índice devuelve null, semántica mantiene su error compatible',async()=>{
    const h=lector({anterior:false}); assert.equal(await h.context.consultaTest('','anterior','indice'),null);
    await assert.rejects(h.context.consultaTest('Sep26','anterior','semantica'),/Todavía no hay/);
    assert.equal(h.workers.length,0);
});
test('celular recupera el índice anterior con transacción readonly',async()=>{
    const h=lector({pc:false});await h.context.consultaTest('','anterior','indice');
    assert.equal(h.transactions.length,1);assert.equal(h.transactions[0].mode,'readonly');
    assert.equal(new Uint8Array(h.workers[0].message.buffer)[0],2);
    await h.context.consultaTest('','actual','indice');
    assert.equal(new Uint8Array(h.workers[1].message.buffer)[0],1);
});
test('PC y celular sin guardado confirmado no devuelven falsa línea base',async()=>{
    for(const pc of [true,false]){
        const h=lector({pc,guardado:false});await assert.rejects(h.context.consultaTest('','anterior','indice'),/no está guardado/);
        assert.equal(h.transactions.length,0);
    }
});
test('huellas mantiene sólo lectura, detección de primera carga y compatibilidad celular',async()=>{
    const h=lector();await h.context.consultaTest(['Sep26'],'anterior','huellas');
    assert.equal(h.transactions[0].mode,'readonly');assert.equal(h.workers[0].message.tipo,'huellas');
    assert.deepEqual(Array.from(h.workers[0].message.nombresHojas),['Sep26']);
    assert.equal(await lector({anterior:false}).context.consultaTest('','anterior','huellas'),null);
    const mobile=lector({pc:false});await mobile.context.consultaTest(['Sep26'],'anterior','huellas');
    assert.equal(mobile.transactions[0].mode,'readonly');assert.equal(new Uint8Array(mobile.workers[0].message.buffer)[0],2);
    assert.equal(await lector({pc:false,anterior:false}).context.consultaTest('','anterior','huellas'),null);
});
test('índice de nombres nuevo conserva ausencia de línea base y readonly',async()=>{
    const h=lector();await h.context.consultaTest('','anterior','indice_nombres');
    assert.equal(h.transactions[0].mode,'readonly');assert.equal(h.workers[0].message.tipo,'indice_nombres');
    assert.equal(await lector({anterior:false}).context.consultaTest('','anterior','indice_nombres'),null);
});
test('historial de cambios reutiliza el almacén local y no crea otra base ni tabla',()=>{
    const source=fs.readFileSync(path.join(__dirname,'../js/supabase-libro-reserva-v1.js'),'utf8');
    assert.match(source,/const CLAVE_CAMBIOS = "cambios_detectados"/);
    assert.match(source,/const clave = nombre => cuenta \? nombre \+ ":" \+ cuenta : nombre/);
    assert.match(source,/almacen\.get\(clave\(CLAVE_CAMBIOS\)\)/);
    assert.match(source,/almacen\.put\(registro, clave\(CLAVE_CAMBIOS\)\)/);
    assert.doesNotMatch(source,/almacen\.put\(registro, "cambios_detectados"\)/);
    assert.match(source,/leerCambiosDetectados/);assert.match(source,/guardarCambiosDetectados/);
    assert.equal((source.match(/indexedDB\.open\("haiku-libro-reserva-local"/g)||[]).length,1);
});

test('lotes de ambas versiones comparten caché sólo dentro de su instantánea; una carga nueva no recicla estados',async()=>{
 const h=lector(),lectura=await h.context.lecturaTest();
 const a=await lectura.consultarHojas(['Sep26'],'anterior'),b=await lectura.consultarHojas(['Sep26']);
 assert.equal(a[0].marca,2);assert.equal(b[0].marca,1);const total=h.workers.length;
 b[0].marca=99;assert.equal((await lectura.consultarHojas(['Sep26']))[0].marca,1);assert.equal(h.workers.length,total);
 h.context.cambioTest();const nueva=await h.context.lecturaTest();
 assert.equal((await nueva.consultarHojas(['Sep26']))[0].marca,3);
 assert.equal((await lectura.consultarHojas(['Sep26']))[0].marca,1);
});
