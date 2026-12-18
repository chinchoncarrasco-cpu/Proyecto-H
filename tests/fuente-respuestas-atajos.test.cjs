const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');
const source = fs.readFileSync(path.join(__dirname,'..','js','haiku-fuente-informativa-v1.js'),'utf8');

function bloque(inicio,fin) {
    const desde=source.indexOf(inicio),hasta=source.indexOf(fin,desde);
    assert.ok(desde>=0 && hasta>desde, inicio);
    return source.slice(desde,hasta);
}
class Control {
    constructor(tag, text='', clase='') {
        this.tag=tag; this.textContent=text; this.clase=clase; this.attrs={}; this.children=[]; this.listeners={};
        this.classes=new Set(clase.split(' ')); this.classList={add:x=>this.classes.add(x)};
    }
    setAttribute(k,v){this.attrs[k]=v;}
    append(...els){this.children.push(...els);}
    replaceChildren(){this.children=[];}
    addEventListener(k,f){(this.listeners[k]??=[]).push(f);}
    dispara(k,e){for(const f of this.listeners[k]??[])f(e);}
    click(){this.dispara('click',{});}
    focus(){}
    scrollIntoView(){}
    querySelector(sel){
        const hijos=this.children.flatMap(fila=>fila.children);
        if(sel==='button[aria-current="true"]')return hijos.find(x=>x.tag==='button'&&x.attrs['aria-current']==='true');
        throw new Error('Selector inesperado: '+sel);
    }
}
function arnes(){
    const filas=[
        {id:'promo',titulo:'/Promoparalafechaindicada',texto:'Promoción parala',canal:'whatsapp'},
        {id:'fecha',titulo:'/Paralafechaindicada',texto:'Fecha',canal:'whatsapp'},
        {id:'cantidad',titulo:'/Paralacantidad',texto:'Cantidad',canal:'whatsapp'},
        {id:'otro',titulo:'/Otro',texto:'parala',canal:'whatsapp'},
        {id:'meta',titulo:'/PáralaMeta',texto:'Otro canal',canal:'meta'},
        {id:'imagen',titulo:'/Imagen',imagen:true,canal:'whatsapp'},
        {id:'doc',titulo:'Guía de recepción.pdf',archivo:true,formato:'pdf'}
    ];
    const entrada=new Control('input'),lista=new Control('div'),resultados=new Control('div');
    entrada.value='';lista.hidden=false;
    const registro={texto:'',visor:null,estado:''};
    const contexto=vm.createContext({entrada,lista,resultados,filas,registro,
        formatos:{pdf:'PDF'},respuestasIniciales:[],requiereCuentaMovil:false,
        navegador:{},navigator:{clipboard:{async writeText(value){registro.texto=value;}}},
        mostrarEstado:t=>{registro.estado=t;},
        mostrarVisor:item=>{registro.visor=item?.titulo;},
        desplegar:abierto=>{lista.hidden=!abierto;},
        nodo:(tag,t,c)=>new Control(tag,t,c),
        boton:(t,accion,c)=>{const el=new Control('button',t,c);el.addEventListener('click',accion);return el;},
        window:{},document:{},matchMedia:()=>({matches:false})
    });
    vm.runInContext('let modo="respuestas", canal="whatsapp", seleccionado;'+
        bloque('const buscarTexto =','const mib =')+
        bloque('function elementos()','function descarga(')+
        bloque('function render(','function seleccionar(')+
        bloque("resultados.addEventListener('keydown'",'function cerrarResultados')+
        bloque('entrada.addEventListener("input", () => {','modos.forEach(btn => btn.addEventListener')+
        ';globalThis.canalNuevo=c=>{canal=c;modo="respuestas";seleccionado=undefined;};globalThis.documentos=()=>{modo="documentos";};',contexto);
    return {entrada,lista,registro,contexto, buscar(q){entrada.value=q;lista.hidden=false;entrada.dispara('input',{});},
        tecla(key,opts={}){const e={key,target:entrada,preventDefault(){this.cancelado=true;},...opts};resultados.dispara('keydown',e);return e;},
        nombres:()=>lista.children.filter(x=>x.clase==='fuente-fila').map(x=>x.children[0].textContent),
        activo:()=>lista.querySelector('button[aria-current="true"]')};
}
test('Busca títulos desde el comienzo, excluye coincidencias dentro del mensaje y admite la barra inicial',()=>{
    const h=arnes();
    for(const q of ['parala','/parala','PÁRALA']){
        h.buscar(q);assert.deepEqual(h.nombres(),['/Paralafechaindicada','/Paralacantidad']);
        assert.equal(h.activo().attrs['aria-label'],'Copiar /Paralafechaindicada');
        assert.ok(h.activo().classes.has('fuente-primario'));
    }
    h.buscar('lafecha');assert.deepEqual(h.nombres(),[]);assert.equal(h.activo(),undefined);
    h.buscar('promo');assert.deepEqual(h.nombres(),['/Promoparalafechaindicada']);
});
test('Enter copia el texto exacto, las flechas cambian la respuesta y escribir vuelve a la primera coincidencia',async()=>{
    const h=arnes();h.buscar('parala');
    assert.ok(h.tecla('Enter').cancelado);await new Promise(setImmediate);
    assert.equal(h.registro.texto,'Fecha');assert.equal(h.registro.estado,'Texto copiado.');
    h.tecla('ArrowDown');assert.equal(h.registro.visor,'/Paralacantidad');h.tecla('Enter');
    assert.equal(h.registro.texto,'Cantidad');
    h.buscar('/parala');h.tecla('Enter');assert.equal(h.registro.texto,'Fecha');
    h.tecla('ArrowDown');h.tecla('Enter',{repeat:true});assert.equal(h.registro.texto,'Fecha');
    h.tecla('Enter',{isComposing:true});assert.equal(h.registro.texto,'Fecha');
    h.buscar('inexistente');h.tecla('Enter');assert.equal(h.registro.texto,'Fecha');
    h.buscar('imagen');assert.equal(h.activo().textContent,'/Imagen');h.tecla('Enter');assert.equal(h.lista.hidden,true);
});
test('Conserva la separación entre canales y la búsqueda de documentos por contenido del nombre',()=>{
    const h=arnes();h.contexto.canalNuevo('meta');h.buscar('parala');
    assert.deepEqual(h.nombres(),['/PáralaMeta']);h.tecla('Enter');assert.equal(h.registro.texto,'Otro canal');
    h.contexto.documentos();h.buscar('recepción');assert.deepEqual(h.nombres(),['PDF · Guía de recepción.pdf']);
    h.tecla('Enter');assert.equal(h.registro.texto,'Otro canal');
});
