const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = new URL('../css/haiku-word.css?v=7',import.meta.url);
document.head.append(css);

// Los dos bloques adicionales conservan su estilo al deshacer y guardar.
const estilos={p:'Texto normal',h5:'Título',h6:'Subtítulo',h1:'Encabezado 1',h2:'Encabezado 2',h3:'Encabezado 3',h4:'Encabezado 4'};
const profundidad={H5:1,H6:2,H1:1,H2:2,H3:3,H4:4};
const permitidas = new Set('P DIV BR B STRONG I EM U UL OL LI H1 H2 H3 H4 H5 H6'.split(' '));
function limpio(html) {
    const plantilla = document.createElement('template');
    plantilla.innerHTML = html;
    const salida = document.createElement('div');
    function copiar(origen, destino) {
        for (const item of origen.childNodes) {
            if (item.nodeType === 3) destino.append(item.data);
            else if (permitidas.has(item.nodeName)) {
                const el = document.createElement(item.localName);
                destino.append(el);
                copiar(item,el);
            } else if (item.nodeName === 'SPAN') copiar(item,destino);
        }
    }
    copiar(plantilla.content,salida);
    return salida;
}

async function descargar(titulo, html) {
    if (!window.JSZip) await import('./turnos-jszip.min.js');
    const zip = new window.JSZip();
    const xml = s => s.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
    const parrafos = [];
    let linea = '', nivel=0;
    function salto(vacio=false) {
        if (linea || vacio) parrafos.push('<w:p>'+(nivel?'<w:pPr><w:keepNext/><w:outlineLvl w:val="'+(nivel-1)+'"/></w:pPr>':'')+linea+'</w:p>');
        linea = '';
    }
    function texto(s,formato) {
        linea += '<w:r><w:rPr>'+formato+'</w:rPr><w:t xml:space="preserve">'+xml(s)+'</w:t></w:r>';
    }
    function recorrer(n,formato='') {
        const tag=n.nodeName;
        if (tag==='#text') {
            n.data.split('\n').forEach((s,i)=>{ if(i) salto(true); texto(s,formato); });
            return;
        }
        if (tag==='BR') return salto(true);
        const bloque=['P','DIV','LI','H1','H2','H3','H4','H5','H6','UL','OL'].includes(tag);
        if (bloque) salto();
        if(tag==='LI') texto(n.parentNode.nodeName==='OL' ? (Array.from(n.parentNode.children).indexOf(n)+1)+'. ' : '• ', '');
        const previo=nivel;
        if(profundidad[tag])nivel=profundidad[tag];
        const marca = tag==='H5'?'<w:b/><w:sz w:val="48"/>' : tag==='H6'?'<w:i/><w:sz w:val="36"/>' : nivel!==previo ? '<w:b/><w:sz w:val="'+[0,38,32,28,24][nivel]+'"/>' : {B:'<w:b/>',STRONG:'<w:b/>',I:'<w:i/>',EM:'<w:i/>',U:'<w:u w:val="single"/>'}[tag] || '';
        for(const hijo of n.childNodes) recorrer(hijo,formato+marca);
        if(bloque) salto();
        nivel=previo;
    }
    recorrer(limpio(html));
    zip.file('[Content_Types].xml','<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels','<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml','<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'+(parrafos.join('')||'<w:p/>')+'<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>');
    const archivo=await zip.generateAsync({type:'blob',compression:'DEFLATE',mimeType:'application/vnd.openxmlformats-officedocument.wordprocessingml.document'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(archivo);
    a.download=titulo.replace(/[^\p{L}\p{N} ._-]/gu,'_')+'.docx';
    a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),30000);
}

const icons={
    sheet:'M6 2h8l5 5v15H5V2z M14 2v6h5 M9 12h6 M9 16h6',
    search:'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
    plus:'M12 5v14M5 12h14',
    save:'M4 3h13l4 4v14H3V3z M8 3v6h8V3 M7 21v-8h10v8',
    down:'M12 3v12m-5-5 5 5 5-5 M4 16v5h16v-5',
    undo:'M8 4 3 9l5 5 M4 9h10a6 6 0 0 1 0 12h-3',
    redo:'M16 4l5 5-5 5 M20 9H10a6 6 0 0 0 0 12h3',
    list:'M9 6h12M9 12h12M9 18h12 M3 6h1M3 12h1M3 18h1',
    numbers:'M10 6h11M10 12h11M10 18h11 M3 5l2-1v6M3 15q1-3 3-1t-3 6h4',
    trash:'M3 6h18M9 6V3h6v3 M6 6l1 15h10l1-15M10 10v7M14 10v7',
    full:'M3 9V3h6 M15 3h6v6 M21 15v6h-6 M9 21H3v-6',
    shrink:'M9 3v6H3 M15 3v6h6 M21 15h-6v6 M3 15h6v6',
    chevron:'M6 9l6 6 6-6',
    folder:'M2 6V4h8l2 3h10v13H2z M2 10h20'
};
const icon = name => `<svg aria-hidden="true" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[name]}"/></svg>`;
const tool = (cmd,label,content) => `<button type="button" data-cmd="${cmd}" aria-label="${label}" title="${label}">${content}</button>`;

export function montar(host,cuenta,db,identidad,wordBtn) {
    host.className='hword';
    host.innerHTML=`
    <div class="hw-editor">
    <aside id="hw-docs" aria-label="Mis documentos" hidden>
        <div class="hw-heading">${icon('folder')} Mis documentos <span></span></div>
        <button type="button" class="fuente-primario" data-new>${icon('plus')} Nuevo documento</button>
        <label class="hw-search">${icon('search')}<input type="search" placeholder="Buscar por título" aria-label="Buscar por título"></label>
        <div class="hw-list"></div>
    </aside>
        <div class="hw-row">
            <div class="hw-name">${icon('sheet')}<input class="hw-title" aria-label="Título del documento" maxlength="140" placeholder="Documento sin título"></div>
            <button type="button" data-save title="Guardar (Ctrl + S)">${icon('save')} Guardar</button>
            <button type="button" data-download class="fuente-primario">${icon('down')} Descargar Word</button>
        </div>
        <div class="hw-tools" role="group" aria-label="Formato">
            ${tool('undo','Deshacer',icon('undo'))}
            ${tool('redo','Rehacer',icon('redo'))}
            <i class="hw-divider"></i>
            <button type="button" data-index aria-expanded="false" title="Índice de títulos y subtítulos">Índice</button>
            <button type="button" data-styles aria-controls="hw-styles" aria-expanded="false" title="Estilo de párrafo"><span>Texto normal</span>${icon('chevron')}</button>
            <div id="hw-styles" role="group" aria-label="Estilos de párrafo" hidden>
                ${Object.entries(estilos).map(([tag,label])=>`<button type="button" data-cmd="formatBlock" data-level="${tag}">${label}</button>`).join('')}
            </div>
            ${tool('bold','Negrita','<b>N</b>')}
            ${tool('italic','Cursiva','<i>C</i>')}
            ${tool('underline','Subrayado','<u>S</u>')}
            <i class="hw-divider"></i>
            ${tool('insertUnorderedList','Viñetas',icon('list'))}
            ${tool('insertOrderedList','Numeración',icon('numbers'))}
            <button type="button" data-full aria-label="Pantalla completa" title="Pantalla completa">${icon('full')}</button>
        </div>
        <div class="hw-work">
        <nav class="hw-index" aria-label="Índice del documento" hidden>
            <div><strong>Índice</strong><button type="button" data-close-index aria-label="Cerrar índice">×</button></div>
            <div class="hw-docname">${icon('sheet')}<strong></strong></div>
            <div class="hw-sections"></div>
        </nav>
        <div class="hw-desk"><div class="hw-paper" contenteditable="true" role="textbox" aria-label="Texto del documento" aria-multiline="true" lang="en" spellcheck="true"></div></div></div>
        <div class="hw-bottom"><span></span><span role="status"></span><button type="button" data-copy hidden>Guardar como copia</button><button type="button" data-remove hidden title="Eliminar documento" aria-label="Eliminar documento">${icon('trash')}</button></div>
    </div>`;
    const el = s=>host.querySelector(s);
    const title=el('.hw-title'), paper=el('.hw-paper'), status=el('[role=status]');
    const search=el('input[type=search]'), list=el('.hw-list'), remove=el('[data-remove]'), copy=el('[data-copy]');
    let id, rev, dirty=false, timer, writing, version=0, disposed=false, loading=false, docs=[], request=0;
    const active=()=>!disposed && identidad()===cuenta;
    const table=()=>db.from('haiku_apuntes_word');
    const nombre=()=>title.value.trim()||'Documento sin título';
    const aviso=s=>{ if(active()) status.textContent=s; };
    const indice=el('.hw-index'), secciones=el('.hw-sections'), indiceBtn=el('[data-index]');
    const desk=el('.hw-desk');
    let anclas=[],fijada=null;
    function marcar(actual){
        const anterior=secciones.querySelector('[aria-current]');
        if(anterior===actual)return;
        anterior?.removeAttribute('aria-current');
        if(!actual)return;
        actual.setAttribute('aria-current','location');
        const box=actual.getBoundingClientRect(),zona=secciones.getBoundingClientRect();
        if(box.top<zona.top)secciones.scrollTop+=box.top-zona.top;
        else if(box.bottom>zona.bottom)secciones.scrollTop+=box.bottom-zona.bottom;
    }
    function seguir(){
        if(indice.hidden||!anclas.length)return;
        if(fijada&&Math.abs(fijada.y-desk.scrollTop)<2)return;
        fijada=null;
        const limite=desk.getBoundingClientRect().top+40;
        let i=0,j=anclas.length;
        while(i<j){
            const medio=(i+j)>>1;
            if(anclas[medio].top()<=limite)i=medio+1;
            else j=medio;
        }
        marcar(anclas[Math.max(0,i-1)].b);
    }
    desk.onscroll=seguir;
    function actualizarIndice(){
        if(indice.hidden)return;
        el('.hw-docname strong').textContent=nombre();
        anclas=[];fijada=null;
        const items=document.createDocumentFragment();
        function agregar(nivel,texto,nodo,offset=0){
            const nombre=texto.replace(/^\s*#{1,4}\s+/,'').trim();
            if(!nombre)return;
            const b=document.createElement('button');
            b.type='button';
            b.dataset.depth=nivel;
            b.textContent=b.title=nombre;
            const top=()=>{
                if(nodo.nodeType===1)return nodo.getBoundingClientRect().top;
                const range=document.createRange();
                range.setStart(nodo,offset);range.collapse(true);
                return range.getClientRects()[0]?.top??nodo.parentElement.getBoundingClientRect().top;
            };
            anclas.push({b,top,nodo,offset});
            b.onclick=()=>{
                if(getComputedStyle(indice).position==='absolute')verIndice(false);
                paper.focus({preventScroll:true});
                const r=document.createRange();
                if(nodo.nodeType===1)r.selectNodeContents(nodo);else r.setStart(nodo,offset);
                r.collapse(true);
                const sel=document.getSelection();
                sel.removeAllRanges();sel.addRange(r);
                desk.scrollTop+=top()-desk.getBoundingClientRect().top-16;
                fijada={y:desk.scrollTop};marcar(b);
                reflejarFormato();
            };
            items.append(b);
        }
        // Los títulos pegados como texto se leen sin reescribir el documento.
        const walker=document.createTreeWalker(paper,NodeFilter.SHOW_ELEMENT|NodeFilter.SHOW_TEXT);
        for(let n=walker.nextNode();n;n=walker.nextNode()){
            if(profundidad[n.nodeName])agregar(profundidad[n.nodeName],n.textContent,n);
            else if(n.nodeType===3&&!n.parentElement.closest('h1,h2,h3,h4,h5,h6')){
                for(const m of n.data.matchAll(/^[ \t]*(#{1,4})[ \t]+(.+)$/gm)){
                    if(!m.index&&n.previousSibling&&!/^(BR|DIV|P|H[1-6]|UL|OL)$/.test(n.previousSibling.nodeName))continue;
                    agregar(m[1].length,m[2],n,m.index);
                }
            }
        }
        const scroll=secciones.scrollTop;
        secciones.replaceChildren(items);
        if(!secciones.childElementCount)secciones.textContent='Elige un título o encabezado en «Texto normal» para verlo aquí.';
        secciones.scrollTop=scroll;
        seguir();
    }
    function verIndice(on){
        indice.hidden=!on;
        indiceBtn.setAttribute('aria-expanded',String(on));
        actualizarIndice();
    }
    indiceBtn.onclick=()=>verIndice(indice.hidden);
    el('[data-close-index]').onclick=()=>{verIndice(false);indiceBtn.focus();};
    function contar(){
        actualizarIndice();
        const n=paper.innerText.trim().match(/\S+/g)?.length||0;
        el('.hw-bottom span').textContent=n+(n===1?' palabra':' palabras');
    }
    function pintar(){
        el('.hw-heading span').textContent=String(docs.length);
        list.replaceChildren();
        const term=search.value.trim().toLowerCase();
        for(const doc of docs.filter(d=>d.titulo.toLowerCase().includes(term))){
            const b=document.createElement('button');
            b.type='button';
            b.innerHTML=icon('sheet')+'<span><strong></strong><small></small></span>';
            b.querySelector('strong').textContent=doc.titulo;
            b.title=doc.titulo;
            b.querySelector('small').textContent=new Date(doc.actualizado).toLocaleString('es-CL',{
                day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',hourCycle:'h23',timeZone:'America/Santiago'
            });
            b.setAttribute('aria-current',String(doc.id===id));
            b.onclick=()=>abrir(doc.id);
            list.append(b);
        }
        if(!list.children.length) list.textContent=term?'Sin coincidencias':'Aquí aparecerán tus documentos.';
    }
    async function actualizar(){
        const stamp=++request;
        try{
            let rows=[];
            for(let start=0;;start+=100){
                const {data,error}=await table().select('id,titulo,actualizado,revision').eq('propietario',cuenta)
                    .order('actualizado',{ascending:false}).order('id').range(start,start+99);
                if(!active()||stamp!==request)return;
                if(error)throw error;
                rows.push(...data);
                if(data.length<100)break;
            }
            docs=rows;
            pintar();
            return true;
        }catch{
            if(active()&&stamp===request) list.textContent='No se pudo cargar la lista. Pulsa Mis Word para reintentar.';
        }
    }
    function mostrar(doc){
        id=doc?.id||crypto.randomUUID();
        rev=doc?.revision;
        title.value=doc?.titulo||'';
        paper.replaceChildren(...limpio(doc?.contenido||'').childNodes);
        el('.hw-desk').scrollTop=0;secciones.scrollTop=0;
        for(const b of host.querySelectorAll('[data-cmd]'))b.removeAttribute('aria-pressed');
        estiloActual('p');
        dirty=false;
        copy.hidden=true;
        remove.hidden=!rev;
        aviso(rev?'Guardado':'Guardado automático');
        pintar();contar();
    }
    function bloquear(on){
        loading=on;
        title.disabled=on;
        paper.contentEditable=String(!on);
        host.querySelectorAll('button').forEach(b=>b.disabled=on);
    }
    async function abrir(key){
        if(!active()||loading)return;
        ocultarMenu();
        bloquear(true);
        try{
            if(!await guardar()||!active())return;
            if(!key){mostrar();return;}
            aviso('Abriendo…');
            const {data,error}=await table().select('*').eq('propietario',cuenta).eq('id',key).single();
            if(error||!data)throw Error();
            if(active())mostrar(data);
        }catch{aviso('No se pudo abrir. Vuelve a intentarlo.');}
        finally{if(active()){bloquear(false);if(!key)title.focus();}}
    }
    async function guardar(){
        clearTimeout(timer);
        if(writing)return writing;
        if(!dirty || !active())return !dirty;
        writing=(async()=>{
            try{
                while(dirty && active()){
                    const stamp=version;
                    const row={titulo:nombre(),contenido:limpio(paper.innerHTML).innerHTML,revision:crypto.randomUUID(),actualizado:new Date().toISOString()};
                    aviso('Guardando…');
                    const op=rev ? table().update(row).eq('id',id).eq('propietario',cuenta).eq('revision',rev)
                        : table().insert({...row,id,propietario:cuenta});
                    const {data,error}=await op.select('id,revision').maybeSingle();
                    if(!active())return false;
                    if(error||!data){
                        copy.hidden=false;
                        aviso(!error||error.code==='23505'?'Hay otra versión. Guarda una copia.':'Sin guardar. Reintenta o descarga el Word.');
                        return false;
                    }
                    rev=data.revision;
                    dirty=version!==stamp;
                    remove.hidden=false;
                    copy.hidden=true;
                    ++request;
                    docs=[{id,titulo:row.titulo,actualizado:row.actualizado},...docs.filter(d=>d.id!==id)];
                    pintar();
                }
                aviso('Guardado');
                return !dirty;
            }catch{aviso('Sin guardar. Reintenta o descarga el Word.');return false;}
        })();
        try{return await writing;}finally{writing=null;}
    }
    function cambio(){
        if(loading||!active())return;
        dirty=true;version++;contar();
        aviso('Cambios pendientes');
        clearTimeout(timer);
        timer=setTimeout(guardar,950);
    }
    title.oninput=paper.oninput=cambio;
    paper.onpaste=e=>{e.preventDefault();document.execCommand('insertText',false,e.clipboardData.getData('text/plain'));};
    paper.ondrop=e=>e.preventDefault();
    search.oninput=pintar;
    host.onkeydown=e=>{
        if(e.key==='Escape'&&!indice.hidden){verIndice(false);indiceBtn.focus();}
        if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();el('[data-save]').click();}
    };
    const editor=el('.hw-editor'),full=el('[data-full]');
    function ajustar(){
        if(!editor.getClientRects().length || document.fullscreenElement===editor)return;
        const y=editor.getBoundingClientRect().top+window.scrollY;
        host.style.setProperty('--hw-height',Math.max(320,Math.floor(innerHeight-y-8))+'px');
    }
    const medidas=new ResizeObserver(ajustar);
    medidas.observe(host.parentElement);
    medidas.observe(editor);
    window.addEventListener('resize',ajustar);
    full.hidden=!document.fullscreenEnabled;
    function cambiarPantalla(){
        const grande=document.fullscreenElement===editor;
        ocultarMenu();
        if(grande)el('.hw-tools').prepend(side);
        else wordBtn.parentElement.append(side);
        full.title=grande?'Salir de pantalla completa (Esc)':'Pantalla completa';
        full.setAttribute('aria-label',full.title);
        full.innerHTML=icon(grande?'shrink':'full');
        ajustar();
    }
    document.addEventListener('fullscreenchange',cambiarPantalla);
    full.onclick=async()=>{
        try{
            if(document.fullscreenElement===editor)await document.exitFullscreen();
            else await editor.requestFullscreen();
        }catch{full.title='El navegador bloqueó la pantalla completa';}
    };
    const side=document.createElement('button'), menu=el('#hw-docs');
    side.type='button';
    side.dataset.side='';
    side.setAttribute('aria-controls',menu.id);
    side.setAttribute('aria-expanded','false');
    side.innerHTML=icon('folder')+' Mis documentos '+icon('chevron');
    wordBtn.parentElement.append(side);
    const selector=el('[data-styles]'), opciones=el('#hw-styles');
    function estiloActual(tag){
        selector.querySelector('span').textContent=estilos[tag]||estilos.p;
        for(const b of opciones.children)b.setAttribute('aria-pressed',String(b.dataset.level===(estilos[tag]?tag:'p')));
    }
    function cerrarEstilos(){
        opciones.hidden=true;
        selector.setAttribute('aria-expanded','false');
    }
    selector.onmousedown=e=>e.preventDefault();
    selector.onclick=e=>{
        if(!opciones.hidden)return cerrarEstilos();
        opciones.hidden=false;
        selector.setAttribute('aria-expanded','true');
        const caja=editor.getBoundingClientRect(),boton=selector.getBoundingClientRect();
        const y=boton.bottom-caja.top+3;
        opciones.style.left=Math.max(0,Math.min(boton.left-caja.left,editor.clientWidth-opciones.offsetWidth))+'px';
        opciones.style.top=y+'px';
        opciones.style.maxHeight=(editor.clientHeight-y-6)+'px';
        if(!e.detail)opciones.querySelector('[aria-pressed=true]')?.focus();
    };
    opciones.onkeydown=e=>{
        if(!['ArrowDown','ArrowUp'].includes(e.key))return;
        e.preventDefault();
        const botones=[...opciones.children];
        botones[(botones.indexOf(e.target)+(e.key==='ArrowDown'?1:-1)+botones.length)%botones.length].focus();
    };
    function ocultarMenu(){
        cerrarEstilos();
        menu.hidden=true;
        side.setAttribute('aria-expanded','false');
    }
    function ubicarMenu(){
        if(menu.hidden)return;
        const caja=editor.getBoundingClientRect(), boton=side.getBoundingClientRect();
        menu.style.left=Math.max(0,Math.min(boton.left-caja.left,editor.clientWidth-menu.offsetWidth))+'px';
        const y=Math.max(0,boton.bottom-caja.top+4);
        menu.style.top=y+'px';
        menu.style.maxHeight=Math.min(450,editor.clientHeight-y-4)+'px';
    }
    side.onclick=()=>{
        if(!menu.hidden)return ocultarMenu();
        menu.hidden=false;
        side.setAttribute('aria-expanded','true');
        search.value='';
        pintar();
        ubicarMenu();
        search.focus({preventScroll:true});
    };
    function fuera(e){
        if(!opciones.hidden&&!opciones.contains(e.target)&&!selector.contains(e.target))cerrarEstilos();
        if(!menu.hidden&&!menu.contains(e.target)&&!side.contains(e.target))ocultarMenu();
    }
    function escape(e){
        if(!opciones.hidden&&e.key==='Escape'){
            e.preventDefault();e.stopPropagation();cerrarEstilos();paper.focus();return;
        }
        if(!menu.hidden&&e.key==='Escape'){
            e.preventDefault();e.stopPropagation();ocultarMenu();side.focus();
        }
    }
    document.addEventListener('pointerdown',fuera,true);
    document.addEventListener('focusin',fuera,true);
    document.addEventListener('keydown',escape,true);
    window.addEventListener('resize',ubicarMenu);
    const tools=host.querySelectorAll('[data-cmd]');
    function reflejarFormato(){
        if(!paper.contains(document.getSelection()?.anchorNode))return;
        estiloActual(document.queryCommandValue('formatBlock').toLowerCase());
        if(!indice.hidden){
            const sel=document.getSelection();
            const entrada=anclas.findLast(a=>a.nodo.contains(sel.focusNode)&&(a.nodo!==sel.focusNode||a.offset<=sel.focusOffset));
            if(entrada){marcar(entrada.b);fijada={y:desk.scrollTop};}
        }
        for(const b of tools){
            const cmd=b.dataset.cmd;
            if(cmd==='redo'||cmd==='undo'||cmd==='formatBlock')continue;
            const activo=document.queryCommandState(cmd);
            b.setAttribute('aria-pressed',String(activo));
        }
    }
    document.addEventListener('selectionchange',reflejarFormato);
    for(const b of tools){
        b.onmousedown=e=>e.preventDefault();
        b.onclick=()=>{
            cerrarEstilos();
            paper.focus({preventScroll:true});
            const cmd=b.dataset.cmd;
            if(cmd==='formatBlock'){
                document.execCommand(cmd,false,b.dataset.level);
            }else document.execCommand(cmd);
            reflejarFormato();
        };
    }
    el('[data-save]').onclick=()=>{if(!rev&&!dirty)cambio();void guardar();};
    el('[data-new]').onclick=()=>abrir();
    el('[data-download]').onclick=async()=>{
        try{await descargar(nombre(),paper.innerHTML);}catch{aviso('No se pudo descargar el Word.');}
    };
    copy.onclick=()=>{if(writing||loading)return;id=crypto.randomUUID();rev=null;remove.hidden=true;copy.hidden=true;title.value=('Copia de '+nombre()).slice(0,140);cambio();void guardar();};
    remove.onclick=async()=>{
        if(loading||!rev||!active()||!window.HAIKU_DIALOGOS)return;
        const documento=id,revision=rev,edicion=version;
        if(!await window.HAIKU_DIALOGOS.confirmar('¿Eliminar «'+nombre()+'» de tu cuenta?',
            {contexto:'Mis Word',accion:'Eliminar',peligro:true}))return;
        if(!active()||loading||documento!==id)return;
        if(revision!==rev||edicion!==version){
            aviso('El documento cambió. Revísalo antes de eliminarlo.');
            return;
        }
        bloquear(true);
        try{
            if(!await guardar()||!active()||documento!==id)return;
            const {error}=await table().delete().eq('propietario',cuenta).eq('id',id).eq('revision',rev).select('id').single();
            if(error)throw error;
            if(active()){docs=docs.filter(d=>d.id!==id);mostrar();await actualizar();}
        }catch{aviso('No se pudo eliminar. Revisa la última versión.');}
        finally{if(active())bloquear(false);}
    };
    function salir(e){if(dirty){e.preventDefault();e.returnValue='';}}
    function pausa(){if(document.hidden && dirty)void guardar();}
    window.addEventListener('beforeunload',salir);
    document.addEventListener('visibilitychange',pausa);
    mostrar();void actualizar();
    async function refrescar(){
        if(!active()||loading||writing)return;
        const key=id,stamp=version;
        if(!await actualizar()||!active()||key!==id||!rev)return;
        const remote=docs.find(d=>d.id===key);
        if(remote?.revision===rev)return;
        if(dirty||writing||loading||stamp!==version)return;
        if(!remote){aviso('Documento eliminado en otro equipo. Guarda una copia si deseas conservarlo.');copy.hidden=false;return;}
        if(document.activeElement===paper || document.activeElement===title){
            aviso('Hay cambios en otro equipo. Sal del campo para actualizar.');return;
        }
        try{
            const {data,error}=await table().select('*').eq('propietario',cuenta).eq('id',key).single();
            if(error||!data)throw Error();
            if(active() && key===id && stamp===version && !dirty && !writing && !loading &&
                document.activeElement!==paper && document.activeElement!==title && data.revision===remote.revision) {
                mostrar(data);aviso('Actualizado desde tu cuenta');
            }
        }catch{aviso('No se pudo actualizar. Vuelve a intentar.');}
    }
    return {actualizar,refrescar,ocultarMenu,cerrar(){
        side.remove();
        document.removeEventListener('pointerdown',fuera,true);
        document.removeEventListener('focusin',fuera,true);
        document.removeEventListener('keydown',escape,true);
        window.removeEventListener('resize',ubicarMenu);
        document.removeEventListener('selectionchange',reflejarFormato);
        disposed=true;clearTimeout(timer);
        window.removeEventListener('beforeunload',salir);
        document.removeEventListener('visibilitychange',pausa);
        medidas.disconnect();
        window.removeEventListener('resize',ajustar);
        document.removeEventListener('fullscreenchange',cambiarPantalla);
        host.onkeydown=null;
    }};
}

