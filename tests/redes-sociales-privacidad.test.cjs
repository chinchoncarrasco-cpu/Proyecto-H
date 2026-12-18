const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('./fixtures/dialogos.cjs').vm;
const {parseHTML}=require('linkedom');
const C=require('../js/haiku-redes-core-v1');
const source=p=>fs.readFileSync(path.join(__dirname,'..',p),'utf8');
const tick=async()=>{for(let i=0;i<5;i++)await new Promise(r=>setImmediate(r));};
async function fixture(){
 const {window}=parseHTML('<html><body><section id="seccion-calendario"><div id="haiku-calendario-modo"><button data-calendar-mode="redes">Redes</button></div><div id="haiku-redes"></div></section></body></html>');
 const document=window.document,callbacks=[],timers=new Map();let timerId=0,shareResolve=null;
 Object.defineProperties(document,{
  visibilityState:{configurable:true,value:'visible'},
  hasFocus:{configurable:true,value:()=>true},
 });
 const storage=()=>{const data=new Map();return{getItem:k=>data.get(k)||null,setItem:(k,v)=>data.set(k,String(v)),removeItem:k=>data.delete(k)}};
 const createElement=document.createElement.bind(document);document.createElement=(name)=>{const el=createElement(name);if(name==='dialog'){el.open=false;el.showModal=()=>{el.open=true;el.setAttribute('open','');};el.close=()=>{el.open=false;el.removeAttribute('open');};}return el;};
 window.haikuSesion={auth:{id:'staff'}};window.HaikuRedesCore=C;window.confirm=()=>true;
 window.haikuSupabase={auth:{onAuthStateChange:cb=>callbacks.push(cb)},rpc:async(name,args)=>({data:name==='haiku_bloqueo_visual_estado'?{configurado:true}:{ok:args?.p_codigo==='1234'}})};
 window.HaikuRedesApi={create:()=>({load:async()=>({posts:[],assets:[]}),getShare:()=>shareResolve?new Promise(r=>shareResolve(r)):Promise.resolve(null)})};
 const context=vm.createContext({window,document,console:{info(){},error(){}},Date,Intl,URL,URLSearchParams,location:{href:'https://example.test/panel.html'},navigator:{},CustomEvent:window.CustomEvent,MutationObserver:window.MutationObserver,localStorage:storage(),sessionStorage:storage(),queueMicrotask,requestAnimationFrame:fn=>fn(),setTimeout:(fn,ms)=>{timers.set(++timerId,{fn,ms});return timerId;},clearTimeout:id=>timers.delete(id),fetch:async()=>({ok:true,json:async()=>({posts:[],months:[],campaigns:[],events:[],sources:[]})})});
 vm.runInContext(source('js/supabase-bloqueo-privacidad-v1.js'),context);
 vm.runInContext(source('js/haiku-redes-ui-v1.js'),context);
 for(const [id,t] of timers)if(t.ms===0){timers.delete(id);t.fn();}await tick();
 const click=selector=>{const el=document.querySelector(selector);assert.ok(el,selector);el.click();};
 click('[data-calendar-mode="redes"]');await tick();
 const dialog=document.querySelector('.hr-dialog'),overlay=document.querySelector('.haiku-privacidad-overlay');
 async function unlock(){document.querySelector('#haiku-privacidad-pin').value='1234';document.querySelector('#haiku-privacidad-form-pin').dispatchEvent(new window.Event('submit',{bubbles:true,cancelable:true}));await tick();}
 return{window,document,dialog,overlay,click,unlock,timers,callbacks,delayShare(fn){shareResolve=fn;}};
}
function visibilidad(f, estado) {
 Object.defineProperty(f.document, 'visibilityState', { configurable: true, value: estado });
 f.document.dispatchEvent(new f.window.Event('visibilitychange'));
}
test('el menú del navegador u otra ventana no interrumpen el panel visible ni inician el plazo del PIN', async () => {
 const f = await fixture();
 let foco = true;
 Object.defineProperty(f.document, 'hasFocus', { value: () => foco });
 const cambios = [];
 f.window.addEventListener('haiku:privacidad-cambio', e => cambios.push(e.detail.bloqueada));
 f.click('[data-action="new"]');
 const campo = f.dialog.querySelector('[name="title"]');
 campo.value = 'Borrador en curso';
 for (let i = 0; i < 3; i++) {
  foco = false;
  f.window.dispatchEvent(new f.window.Event('blur'));
  assert.equal(f.dialog.open, true);
  assert.equal(f.dialog.hasAttribute('inert'), false);
  assert.equal(f.overlay.hidden, true);
  assert.equal([...f.timers.values()].some(t => t.ms === 60030), false);
  foco = true;
  f.window.dispatchEvent(new f.window.Event('focus'));
 }
 assert.deepEqual(cambios, []);
 assert.equal(f.dialog.querySelector('[name="title"]').value, 'Borrador en curso');
});
test('Compartir cierra con X; ocultar la pestaña suspende la ventana y volver antes del minuto la restaura',async()=>{
 const f=await fixture();f.click('[data-action="share"]');await tick();assert.ok(f.dialog.open);
 f.click('[data-close]');assert.equal(f.dialog.open,false);
 f.click('[data-action="share"]');await tick();
 visibilidad(f,'hidden');assert.equal(f.dialog.open,false);assert.equal(f.overlay.hidden,false);assert.equal(f.dialog.hasAttribute('inert'),true);
 visibilidad(f,'visible');assert.ok(f.dialog.open);assert.equal(f.overlay.hidden,true);assert.equal(f.dialog.hasAttribute('inert'),false);
 f.click('[data-close]');assert.equal(f.dialog.open,false);
});
test('tras el minuto el PIN queda accesible; PIN erróneo no restaura el modal y el correcto sí',async()=>{
 const f=await fixture();f.click('[data-action="share"]');await tick();visibilidad(f,'hidden');
 const timeout=[...f.timers.values()].find(t=>t.ms===60030);assert.ok(timeout);timeout.fn();
 visibilidad(f,'visible');
 assert.equal(f.window.HAIKU_PRIVACIDAD.estado().modo,'pin');assert.equal(f.dialog.open,false);assert.equal(f.overlay.hasAttribute('inert'),false);assert.equal(f.document.querySelector('#haiku-privacidad-form-pin').hidden,false);
 f.document.querySelector('#haiku-privacidad-pin').value='9999';f.document.querySelector('#haiku-privacidad-form-pin').dispatchEvent(new f.window.Event('submit',{bubbles:true,cancelable:true}));await tick();assert.equal(f.dialog.open,false);assert.equal(f.overlay.hidden,false);
 await f.unlock();assert.equal(f.overlay.hidden,true);assert.ok(f.dialog.open);f.click('[data-close]');assert.equal(f.dialog.open,false);
});
test('ficha conserva texto sin guardar y una respuesta tardía no abre Compartir sobre el bloqueo',async()=>{
 const f=await fixture();f.click('[data-action="new"]');const field=f.dialog.querySelector('[name="title"]');field.value='Borrador pendiente';field.dispatchEvent(new f.window.Event('input',{bubbles:true}));
 f.window.HAIKU_PRIVACIDAD.bloquearAhora();assert.equal(f.dialog.open,false);await f.unlock();assert.equal(f.dialog.querySelector('[name="title"]').value,'Borrador pendiente');assert.ok(f.dialog.open);f.click('[data-close]');await tick();
 let resolve;f.delayShare(r=>{resolve=r;});f.click('[data-action="share"]');f.window.HAIKU_PRIVACIDAD.bloquearAhora();resolve(null);await tick();assert.equal(f.dialog.open,false);await f.unlock();assert.ok(f.dialog.open);
});
test('cerrar sesión con un diálogo suspendido no lo vuelve a abrir',async()=>{
 const f=await fixture();f.click('[data-action="share"]');await tick();f.window.HAIKU_PRIVACIDAD.bloquearAhora();
 f.window.haikuSesion=null;f.callbacks.forEach(cb=>cb('SIGNED_OUT',null));await tick();assert.equal(f.dialog.open,false);assert.equal(f.dialog.textContent,'');
});

test('salir del mapa no cubre Haku mientras la pestaña esté visible', async () => {
 const f = await fixture();
 const section = f.document.createElement('section');
 section.id = 'seccion-mapa';
 const map = f.document.createElement('iframe');
 map.setAttribute('data-haiku-mapa-interno', '');
 section.append(map);
 f.document.body.append(section);
 let inside = true;
 Object.defineProperties(f.document, {
  visibilityState: { value: 'visible' },
  hasFocus: { value: () => inside },
  activeElement: { value: map },
 });
 f.window.dispatchEvent(new f.window.Event('blur'));
 for (const [id, timer] of f.timers) if (timer.ms === 0) {
  f.timers.delete(id);
  timer.fn();
 }
 assert.equal(f.overlay.hidden, true);
 inside = false;
 f.window.HAIKU_PRIVACIDAD.verificarFocoMapa();
 assert.equal(f.overlay.hidden, true);
 assert.equal([...f.timers.values()].some(t => t.ms === 60030), false);
 visibilidad(f, 'hidden');
 assert.equal(f.overlay.hidden, false);
 assert.equal(f.window.HAIKU_PRIVACIDAD.estado().modo, 'cortina');
});

test('un aviso tardío del mapa no vuelve a cubrir el panel después de recuperar el foco', async () => {
 const f = await fixture();
 const map = f.document.createElement('iframe');
 const section = f.document.createElement('section');
 section.id = 'seccion-mapa';
 map.setAttribute('data-haiku-mapa-interno', '');
 section.append(map);
 f.document.body.append(section);
 let focused = false;
 Object.defineProperties(f.document, {
  visibilityState: {value: 'visible'},
  hasFocus: {value: () => focused},
  activeElement: {value: f.document.body},
 });
 f.window.dispatchEvent(new f.window.Event('blur'));
 focused = true;
 f.window.dispatchEvent(new f.window.Event('focus'));
 f.window.HAIKU_PRIVACIDAD.verificarFocoMapa();
 for (const [id, timer] of f.timers) if (timer.ms === 0) {
  f.timers.delete(id);
  timer.fn();
 }
 assert.equal(f.overlay.hidden, true);
 assert.equal(f.window.HAIKU_PRIVACIDAD.estado().modo, 'oculto');
});

test('un toque recupera la cortina tras volver y respeta el bloqueo por PIN', async () => {
 const f = await fixture();
 let focused = false, visible = true;
 Object.defineProperties(f.document, {
  visibilityState: {get: () => visible ? 'visible' : 'hidden'},
  hasFocus: {value: () => focused},
 });
 const modo = () => f.window.HAIKU_PRIVACIDAD.estado().modo;
 visible = false;
 f.document.dispatchEvent(new f.window.Event('visibilitychange'));
 assert.equal(modo(), 'cortina');
 f.overlay.dispatchEvent(new f.window.Event('click'));
 assert.equal(modo(), 'cortina');
 focused = true;
 f.window.dispatchEvent(new f.window.Event('focus'));
 assert.equal(modo(), 'cortina');
 visible = true;
 f.overlay.dispatchEvent(new f.window.Event('click'));
 assert.equal(modo(), 'oculto');
 assert.equal(f.overlay.hidden, true);

 focused = false;
 visible = false;
 f.document.dispatchEvent(new f.window.Event('visibilitychange'));
 [...f.timers.values()].find(t => t.ms === 60030).fn();
 visible = true;
 focused = true;
 f.overlay.dispatchEvent(new f.window.Event('click'));
 assert.equal(modo(), 'pin');
 assert.equal(f.overlay.hidden, false);
});
