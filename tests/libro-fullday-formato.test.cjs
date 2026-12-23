'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const S = require('../js/haiku-libro-semantica-v1.js');
const D = require('../js/haiku-libro-diferencias-v1.js');
const C = require('../js/haiku-libro-contexto-v1.js');

const tramo = (texto, rgb='FF0000') => ({texto, font:{color:{rgb}}});
const negro = texto => tramo(texto, '000000');
const celda = (...tramos) => {
    const runs=[negro('Emilia Ejemplo // 2 ADL // '), ...tramos];
    return {valor:runs.map(x=>x.texto).join(''),runs};
};
const leer = x => S.fuente(x, [], 'Emilia Ejemplo');

test('el rótulo partido no tapa una nota ni una deuda y conserva la evidencia de origen',()=>{
    for (const etiqueta of ['FULLDAY','Full Day','full day']) {
        for(let i=1;i<etiqueta.length;i++) {
            const c=celda(tramo(etiqueta.slice(0,i)),tramo(etiqueta.slice(i)+' // Dejar batas'),
                negro(' // '),tramo('Masaje pendiente','FFFF00'));
            const f=leer(c);
            assert.deepEqual(f.notas,['Dejar batas']);
            assert.deepEqual(f.pendientes,['Masaje pendiente']);
            assert.equal(f.estado,'sin_checkin');
            assert.equal(f.fragmentos.map(x=>x.texto).join(''),c.valor);
        }
    }
});

test('conserva una instrucción sobre Full Day y tramos independientes de texto similar',()=>{
    const c=celda(tramo('Consultar extensión Full Day'),negro(' // '),tramo('F'),negro(' // '),tramo('ULLDAY'));
    assert.deepEqual(leer(c).notas,['Consultar extensión Full Day','F','ULLDAY']);
    const incompleta=celda(tramo('F'),tramo('ULLDAY'));
    incompleta.valor+=' por confirmar';
    assert.deepEqual(leer(incompleta).notas,['F','ULLDAY']);
    assert.equal(leer(incompleta).estado,'no_determinado');
});

function copias(){
    const x=celda(tramo('F'),tramo('ULLDAY'),negro(' // '),tramo('Dejar batas'));
    const actual={id:'Oct26!C3',hoja:'Oct26',fecha_checkin:'2026-10-10',fecha_checkout:'2026-10-10',
        cabana:6,noches:0,titular:'Emilia Ejemplo',tipo_estadia:'full_day',texto_original:x.valor,
        formato:leer(x),notas_importantes:['Dejar batas','Nota adicional']};
    const previa=structuredClone(actual);
    previa.formato.notas=['F','ULLDAY','Dejar batas'];
    previa.notas_importantes=['F','ULLDAY','Dejar batas','Nota adicional'];
    return {previa,actual};
}
const hoja=r=>({hoja:r.hoja,cobertura:{geometria:true},fechas:[r.fecha_checkin],reservas:[r]});

test('la copia del lector anterior no inventa una retirada de notas al compararla',()=>{
    const {previa,actual}=copias(), original=structuredClone(previa);
    assert.deepEqual(S.consolidarEstadiasMensuales([previa]),[actual]);
    assert.equal(D.comparar([hoja(previa)],[hoja(actual)]).estado,'sin_cambios');
    assert.deepEqual(previa,original);
    previa.formato.fragmentos.pop();
    assert.equal(S.releerNotasFullDay(previa),previa);
});

test('al revalidar un aviso heredado, conserva las instrucciones de ambas versiones',async()=>{
    const {previa,actual}=copias();
    const cambio={campo:'notas_importantes',antes:previa.notas_importantes,ahora:[]};
    const item={tipo:'modificacion',id:'prueba',anterior:previa,actual:previa,cambios:[cambio]};
    const original=structuredClone(item);
    const libro={crearLectura:async()=>({listarHojas:()=>[actual.hoja],
        estado:()=>({generacion:2}),consultarHoja:async()=>hoja(actual)})};
    const [r]=await C.actualizarDesdeLibro([item],libro);
    assert.deepEqual(r.anterior.notas_importantes,['Dejar batas','Nota adicional']);
    assert.deepEqual(r.cambios[0].antes,r.anterior.notas_importantes);
    assert.deepEqual(r.cambios[0].ahora,actual.notas_importantes);
    assert.deepEqual(item,original);
});
