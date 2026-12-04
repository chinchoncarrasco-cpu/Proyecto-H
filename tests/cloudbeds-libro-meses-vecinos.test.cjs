const {test}=require('node:test');const assert=require('node:assert/strict');const fs=require('node:fs');const vm=require('node:vm');
const S=require('../js/haiku-libro-semantica-v1.js');
const src=fs.readFileSync(require.resolve('../js/supabase-asistente-cloudbeds-informes-v1.js'),'utf8');
const ini=src.indexOf('    async function cargarLibro('),fin=src.indexOf('    function permisos(',ini);
const cargar=vm.runInNewContext('('+src.slice(ini,fin).trim()+')',{root:{HAIKU_LIBRO_SEMANTICA:S},mesesDe:()=>new Set(['dic26']),informes:{normalizar:S.normalizar},lista:x=>Array.isArray(x)?x:[]});
const filas=[{cabana:9,titular:'Rodrigo Leiva',entrada:'2026-12-31',salida:'2027-01-02'}];
const reserva={id:'r1',tipo_estadia:'alojamiento',cabana:9,titular:'Rodrigo Leiva',fecha_checkin:'2026-12-31',fecha_checkout:'2027-01-01',noches:1,noches_texto:2,coordenadas_origen:{hoja:'Dic26'}};
test('consulta Ene27 aunque el informe inicial sólo seleccione Dic26',async()=>{
 const llamadas=[];const lector={listarHojas:()=>['Dic26','Ene27'],estado:()=>({generacion:1}),consultarHojas:async hojas=>{llamadas.push([...hojas]);return hojas.map(hoja=>({hoja,reservas:hoja==='Dic26'?[reserva]:[]}));}};
 const r=await cargar(filas, {crearLectura:async()=>lector},true);
 assert.deepEqual(llamadas,[['Dic26'],['Ene27']]);assert.equal(r.hojas.length,2);
});
test('si enero no se puede leer conserva diciembre para señalar continuidad pendiente',async()=>{
 const lector={listarHojas:()=>['Dic26','Ene27'],consultarHojas:async hojas=>{if(hojas.includes('Ene27'))throw Error('No disponible');return [{hoja:'Dic26',reservas:[reserva]}];}};
 const r=await cargar(filas,{crearLectura:async()=>lector},true);assert.equal(r.hojas.length,1);assert.equal(r.hojas[0].hoja,'Dic26');
});
