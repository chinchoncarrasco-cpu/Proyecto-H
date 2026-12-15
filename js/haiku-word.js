const css = document.createElement('link');
css.rel = 'stylesheet';
css.href = new URL('../css/haiku-word.css?v=1',import.meta.url);
document.head.append(css);

const permitidas = new Set('P DIV BR B STRONG I EM U UL OL LI H2'.split(' '));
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
    let linea = '';
    function salto(vacio=false) {
        if (linea || vacio) parrafos.push('<w:p>'+linea+'</w:p>');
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
        const bloque=['P','DIV','LI','H2','UL','OL'].includes(tag);
        if (bloque) salto();
        if(tag==='LI') texto(n.parentNode.nodeName==='OL' ? (Array.from(n.parentNode.children).indexOf(n)+1)+'. ' : '• ', '');
        const marca = {B:'<w:b/>',STRONG:'<w:b/>',I:'<w:i/>',EM:'<w:i/>',U:'<w:u w:val="single"/>',H2:'<w:b/><w:sz w:val="30"/>'}[tag] || '';
        for(const hijo of n.childNodes) recorrer(hijo,formato+marca);
        if(bloque) salto();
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

export function montar(host,cuenta,db,identidad) {
    host.className='hword';
    host.innerHTML=`
    <aside>
        <button type="button" class="fuente-primario" data-new>＋ Nuevo documento</button>
        <input type="search" placeholder="Buscar por título" aria-label="Buscar por título">
        <div class="hw-list"></div>
    </aside>
    <div class="hw-editor">
        <div class="hw-row">
            <input class="hw-title" aria-label="Título del documento" maxlength="140" placeholder="Documento sin título">
            <button type="button" data-save class="fuente-primario">Guardar</button>
            <button type="button" data-download>Descargar Word</button>
        </div>
        <div class="hw-tools" role="group" aria-label="Formato">
            <button type="button" data-cmd="bold" aria-label="Negrita" title="Negrita"><b>N</b></button>
            <button type="button" data-cmd="italic" aria-label="Cursiva" title="Cursiva"><i>C</i></button>
            <button type="button" data-cmd="underline" aria-label="Subrayado" title="Subrayado"><u>S</u></button>
            <button type="button" data-cmd="insertUnorderedList" aria-label="Viñetas" title="Viñetas">• Lista</button>
            <button type="button" data-cmd="insertOrderedList" aria-label="Numeración" title="Numeración">1. Lista</button>
            <span role="status"></span>
        </div>
        <div class="hw-paper" contenteditable="true" role="textbox" aria-label="Texto del documento" aria-multiline="true" lang="en" spellcheck="true"></div>
        <div class="hw-bottom"><span></span><button type="button" data-copy hidden>Guardar como copia</button><button type="button" data-remove hidden>Eliminar</button></div>
    </div>`;
    const el = s=>host.querySelector(s);
    const title=el('.hw-title'), paper=el('.hw-paper'), status=el('[role=status]');
    const search=el('input[type=search]'), list=el('.hw-list'), remove=el('[data-remove]'), copy=el('[data-copy]');
    let id, rev, dirty=false, timer, writing, version=0, disposed=false, loading=false, docs=[], request=0;
    const active=()=>!disposed && identidad()===cuenta;
    const table=()=>db.from('haiku_apuntes_word');
    const nombre=()=>title.value.trim()||'Documento sin título';
    const aviso=s=>{ if(active()) status.textContent=s; };
    function contar(){
        const n=paper.innerText.trim().match(/\S+/g)?.length||0;
        el('.hw-bottom span').textContent=n+(n===1?' palabra':' palabras');
    }
    function pintar(){
        list.replaceChildren();
        const term=search.value.trim().toLowerCase();
        for(const doc of docs.filter(d=>d.titulo.toLowerCase().includes(term))){
            const b=document.createElement('button');
            b.type='button';
            b.textContent=doc.titulo;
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
                const {data,error}=await table().select('id,titulo,actualizado').eq('propietario',cuenta)
                    .order('actualizado',{ascending:false}).order('id').range(start,start+99);
                if(!active()||stamp!==request)return;
                if(error)throw error;
                rows.push(...data);
                if(data.length<100)break;
            }
            docs=rows;
            pintar();
        }catch{
            if(active()&&stamp===request) list.textContent='No se pudo cargar la lista. Pulsa Mis Word para reintentar.';
        }
    }
    function mostrar(doc){
        id=doc?.id||crypto.randomUUID();
        rev=doc?.revision;
        title.value=doc?.titulo||'';
        paper.replaceChildren(...limpio(doc?.contenido||'').childNodes);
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
                    docs=[{id,titulo:row.titulo},...docs.filter(d=>d.id!==id)];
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
        if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='s'){e.preventDefault();el('[data-save]').click();}
    };
    for(const b of host.querySelectorAll('[data-cmd]')){
        b.onmousedown=e=>e.preventDefault();
        b.onclick=()=>{paper.focus();document.execCommand(b.dataset.cmd);};
    }
    el('[data-save]').onclick=()=>{if(!rev&&!dirty)cambio();void guardar();};
    el('[data-new]').onclick=()=>abrir();
    el('[data-download]').onclick=async()=>{
        try{await descargar(nombre(),paper.innerHTML);}catch{aviso('No se pudo descargar el Word.');}
    };
    copy.onclick=()=>{if(writing||loading)return;id=crypto.randomUUID();rev=null;remove.hidden=true;copy.hidden=true;title.value=('Copia de '+nombre()).slice(0,140);cambio();void guardar();};
    remove.onclick=async()=>{
        if(loading||!rev||!active()||!confirm('¿Eliminar «'+nombre()+'» de tu cuenta?'))return;
        bloquear(true);
        try{
            if(!await guardar()||!active())return;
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
    return {actualizar,cerrar(){
        disposed=true;clearTimeout(timer);
        window.removeEventListener('beforeunload',salir);
        document.removeEventListener('visibilitychange',pausa);
        host.onkeydown=null;
    }};
}
